// Sole writer is Teams Core. All transitions share the T3 start transaction lock.
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import {parseWorkflowTemplate,type WorkflowTemplateVersion} from "./executionAssignment.ts";
import {orderedWorkflowSteps} from "./task3Workflow.ts";
import { WorkContinuity, workHead } from "./workContinuity.ts";
import type { HandoffScope } from "./task3GitHandoff.ts";

export const transferSchema=`CREATE TABLE IF NOT EXISTS transfer_events(
  taskId TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY(taskId,version)
) STRICT;
CREATE TABLE IF NOT EXISTS transfer_approvals(
  taskId TEXT NOT NULL, version INTEGER NOT NULL, approval TEXT NOT NULL, result TEXT NOT NULL, proof TEXT NOT NULL,
  expires INTEGER NOT NULL, PRIMARY KEY(taskId,version)
) STRICT;`;
type Owner=HandoffScope["target"];
export type Step={id:string;completed:boolean;access:string};
export type StepResult={stepId:string;changed:boolean;checkpoint:string};
type Run={
  results?:StepResult[];
  verified?:{digest:string;policy:string;at:number;acceptedAt?:number};
  version:number; phase:"offered"|"received"|"claimed"|"review"|"cancelled"|"redirected";
  scope:HandoffScope; owner:Owner; evidence:string; checkpoint:string; current:string;
  workflow?:WorkflowTemplateVersion; steps:Step[]; cursor:number; initial:number; claim?:string; approval?:string;
  proof?:string; replacement?:Owner & {peerSha256:string};
};
export type Decision={taskId:string;version:number;proof:string} & (
  {action:"approve";approval:string;result:string}|{action:"cancel"}|{action:"redirect";target:Owner & {peerSha256:string}}|
  {action:"not-started";claim:string;checkpoint:string});
export type ResumeAction={action:"preview"}|{action:"verified";version:number;checkpoint:string;digest:string;policy:string}|{action:"claim";version:number;approval:string;checkpoint:string}|
  {action:"finish";version:number;claim:string;result:string};

function check(ok:unknown):asserts ok {if(!ok)throw Error("T3.5 stale or unconfirmed handoff");}
const hash=(x:unknown)=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const id=(x:unknown)=>typeof x==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(x);
const same=(a:Owner,b:Owner)=>a.host===b.host&&a.agent===b.agent;
function head(db:DatabaseSync,task:string){
  const row=db.prepare("SELECT body FROM continuity_heads JOIN continuity_events USING(project,seq,task) WHERE task=?").get(task);
  return row?JSON.parse(String(row.body)):null;
}
export function transferState(db:DatabaseSync,task:string):Run|undefined{
  const row=db.prepare("SELECT body FROM transfer_events WHERE taskId=? ORDER BY version DESC LIMIT 1").get(task);
  return row?JSON.parse(String(row.body)):undefined;
}
function save(db:DatabaseSync,r:Run){
  check(db.isTransaction);
  r.version++;
  db.prepare("INSERT INTO transfer_events VALUES(?,?,?,?)").run(r.scope.pin.taskId,r.version,JSON.stringify(r),Date.now());
}
function verify(db:DatabaseSync,s:HandoffScope){
  const p=s.pin;
  check(db.isTransaction && p.generation>0 && db.prepare(`SELECT 1 FROM developmentRequests r
    JOIN developmentExecutions e USING(taskId) WHERE r.phase='completed' AND r.state='closed'
    AND r.taskId=? AND r.project=? AND r.revision=? AND r.planningId=? AND r.authority=?
    AND e.draftId=? AND e.config=? AND e.approval=? AND e.generation=?`).get(
    p.taskId,p.project,p.revision,p.planningId,p.authority,p.draftId,p.config,p.approval,p.generation));
  return true;
}

// One authorized handoff only. The workflow can advance without changing
// owner and publication can close the assignment without another workflow event.
export function transferProgress(db:DatabaseSync,scope:HandoffScope,evidence:string){
  const {taskId,project}=scope.pin;
  const run=transferState(db,taskId);
  if(!run){
    verify(db,scope);
    return {phase:"waiting",version:0,completed:0,total:0};
  }
  check(run.evidence===evidence && isDeepStrictEqual(run.scope,scope));
  if(run.phase==="cancelled" || run.phase==="redirected")return summarizeTransfer(run);
  verify(db,scope);
  return summarizeTransfer(run,workHead(db,project,taskId));
}

export function summarizeTransfer(run:Run,work?:ReturnType<typeof workHead>){
  const {scope}=run;
  const state={version:run.version,completed:Math.max(0,run.cursor),total:run.steps.length};
  if(run.phase==="cancelled" || run.phase==="redirected")return {...state,phase:run.phase};
  check(work && work.revision===scope.pin.revision);
  if(run.phase==="offered"){
    check(work.phase==="ready" && work.epoch===scope.epoch && same(work,run.owner));
  }else{
    check(same(work,scope.target) && work.epoch===scope.epoch+1 &&
      (work.phase==="active" || (work.phase==="closed" && run.verified?.acceptedAt)));
  }
  const phase=work.phase==="closed"?"published":run.verified?.acceptedAt?"accepted":
    run.verified?"verified":run.phase;
  return {...state,phase,host:work.host,agent:work.agent};
}

export function transfer(db:DatabaseSync,core:WorkContinuity,scope:HandoffScope,owner:Owner,
    checkpoint:string,evidence:string,action:"offer"|"accept",steps:Step[]=[],peer?:string,workflow?:WorkflowTemplateVersion){
  verify(db,scope);
  check(hash(evidence)&&hash(checkpoint));
  const {pin,target,repositoryId,baseSha,allowedPaths}=scope;
  const {project,taskId,revision}=pin,key={project,taskId,revision};
  const prev=transferState(db,taskId), prior=head(db,taskId);
  let run=prev;
  if(!prev || prev.phase==="cancelled" || prev.phase==="redirected"){
    check(action==="offer");
    if(prev){
      check(prior && (prior.phase==="closed"||prior.phase==="uncertain") && same(owner,prev.owner));
      if(prev.replacement)check(same(prev.replacement,target)&&prev.replacement.peerSha256===peer);
    }
    const initial=steps.findIndex(s=>!s.completed);
    // Legacy reservations without a journal may be received or recalled only.
    check(!steps.length || (initial>0 && new Set(steps.map(s=>s.id)).size===steps.length &&
      steps.every((s,i)=>id(s.id)&&s.completed===(i<initial)&&["workspace-write","read-only"].includes(s.access))));
    if(workflow!==undefined){
      workflow=parseWorkflowTemplate(workflow);
      check(isDeepStrictEqual(orderedWorkflowSteps(workflow).map(s=>s.id),steps.map(s=>s.id)));
    }
    const legacy=!prev&&prior;
    const epoch=prev?prior.epoch:0, version=prev?prior.version:0;
    check(scope.epoch===epoch+1);
    if(legacy)check(db.prepare("SELECT 1 FROM continuity_events WHERE task=? AND operation=?").get(taskId,"hold-"+evidence));
    core.apply({...key,...owner,kind:prev?"reopen":"start",operation:"hold-"+evidence,version,epoch,
      repository:repositoryId,base:baseSha,writes:allowedPaths,resources:[]});
    core.apply({...key,...owner,kind:"handoff",operation:"give-"+evidence,version:version+1,epoch:scope.epoch,
      checkpoint,target,evidence});
    const accepted=head(db,taskId).phase==="active";
    run={scope,owner,evidence,checkpoint,current:checkpoint,workflow,steps,cursor:initial,initial,
      version:prev?.version??0,phase:accepted?"received":"offered"};
    save(db,run);
  }
  check(run && run.evidence===evidence && run.checkpoint===checkpoint && same(run.owner,owner) &&
    isDeepStrictEqual(run.scope,scope));
  // A file checkpoint alone cannot distinguish changed workflow inputs. Never
  // replay an offer against a different signed boundary or step policy.
  if(action==="offer")check(isDeepStrictEqual(run.steps,steps) && isDeepStrictEqual(run.workflow,workflow));
  if(action==="accept" && run.phase==="offered"){
    core.apply({...key,...target,kind:"accept",operation:"take-"+evidence,version:prior.version,
      epoch:scope.epoch,checkpoint,base:baseSha});
    run.phase="received";
    save(db,run);
  }
  return run.phase==="offered"?"awaiting-receipt":"transferred";
}

// Core-local operation after transport and checkout validation. Commit both
// continuity events together so no other worker can claim the intermediate state.
export function acceptReturn(db:DatabaseSync,core:WorkContinuity,taskId:string,version:number,
    previous:string,checkpoint:string,peer:string) {
  const r=transferState(db,taskId),last=head(db,taskId);
  check(r && r.version===version && r.phase==="received" && r.cursor>r.initial &&
    r.cursor<r.steps.length && r.current===previous && hash(checkpoint) && hash(peer));
  verify(db,r.scope);
  const owner=r.scope.target,target=r.owner,epoch=r.scope.epoch+1;
  check(last && last.phase==="active" && same(last,owner) && last.epoch===epoch);
  check(!db.prepare("SELECT 1 FROM transfer_approvals WHERE taskId=? AND version=? AND expires>?")
    .get(taskId,version,Date.now()));
  const scope={...r.scope,target,epoch};
  const {project,revision}=scope.pin;
  const evidence=createHash("sha256").update(JSON.stringify(
    ["negi-transfer/1",owner.host,owner.agent,checkpoint,peer])).digest("hex");
  const common={project,revision,taskId,epoch,checkpoint};
  core.apply({...common,...owner,kind:"handoff",operation:"give-"+evidence,
    version:last.version,target,evidence});
  core.apply({...common,...target,kind:"accept",operation:"take-"+evidence,
    version:last.version+1,base:scope.baseSha});
  // Keep the original initial cursor. Returning must not re-enable cancellation
  // or allow a previous grant/receipt to be replayed under the new owner.
  const updated:Run={scope,owner,checkpoint,current:checkpoint,evidence,version,phase:"received",
    results:r.results,workflow:r.workflow,initial:r.initial,cursor:r.cursor,steps:r.steps.map((s,i)=>({...s,completed:i<r.cursor}))};
  save(db,updated);
  return updated;
}

export function decideTransfer(db:DatabaseSync,core:WorkContinuity,d:Decision){
  const r=transferState(db,d.taskId);
  check(r&&r.version===d.version&&hash(d.proof));
  const redirected=r.phase==="redirected";
  check(!redirected || d.action==="cancel");
  verify(db,redirected?{...r.scope,pin:{...r.scope.pin,generation:r.scope.pin.generation+1}}:r.scope);
  if(d.action==="approve"){
    check(r.phase==="received"&&r.initial>0&&hash(d.approval)&&hash(d.result)&&
      (r.steps[r.cursor].access==="workspace-write"||d.result===r.current));
    const now=Date.now();
    const saved=db.prepare(`INSERT INTO transfer_approvals VALUES(?,?,?,?,?,?)
      ON CONFLICT(taskId,version) DO UPDATE SET approval=excluded.approval,result=excluded.result,proof=excluded.proof,
      expires=excluded.expires WHERE transfer_approvals.expires<=?`).run(
        d.taskId,r.version,d.approval,d.result,d.proof,now+300000,now);
    check(saved.changes===1);
    return r;
  }
  if(d.action==="not-started"){
    // Operator has independently confirmed no dispatch and fenced the old worker.
    check(r.phase==="claimed"&&d.claim===r.claim&&r.current===d.checkpoint);
    delete r.claim;
    delete r.approval;
    r.phase="received";
  }else{
    check((d.action==="cancel"||d.action==="redirect") &&
      (redirected||r.phase==="offered"||r.phase==="received")&&r.initial===r.cursor);
    const last=head(db,d.taskId),p=r.scope.pin;
    check(last && last.checkpoint===r.checkpoint);
    if(d.action==="redirect"){
      check(id(d.target.host)&&id(d.target.agent)&&hash(d.target.peerSha256)&&
        d.target.host!==r.owner.host&&!same(d.target,r.scope.target));
      r.replacement={host:d.target.host,agent:d.target.agent,peerSha256:d.target.peerSha256};
    }
    core.apply({project:p.project,taskId:p.taskId,revision:p.revision,host:last.host,agent:last.agent,
      version:last.version,epoch:last.epoch,operation:d.action+"-"+r.evidence,kind:d.action==="cancel"?"recall":"redirect",
      evidence:d.proof,checkpoint:r.checkpoint});
    db.prepare("UPDATE developmentExecutions SET generation=generation+1 WHERE taskId=?").run(d.taskId);
    if(d.action==="cancel")delete r.replacement;
    r.phase=d.action==="cancel"?"cancelled":"redirected";
  }
  r.proof=d.proof;
  save(db,r);
  return r;
}

// Release only the path reservation. Keep the original execution fenced and
// the accepted snapshot readable for publication reconciliation and undo.
export function finishPublication(db:DatabaseSync,core:WorkContinuity,authority:string,taskId:string,
    version:number,digest:string,commit:string){
  const r=transferState(db,taskId),h=head(db,taskId);
  check(r && r.phase==="review" && r.verified?.acceptedAt && r.verified.digest===digest &&
    r.scope.pin.authority===authority && r.version===version && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit));
  verify(db,r.scope);
  check(h && same(h,r.scope.target) && h.epoch===r.scope.epoch+1);
  const evidence=createHash("sha256").update(JSON.stringify([taskId,version,digest,commit])).digest("hex");
  if(h.phase==="closed"){
    check(db.prepare("SELECT 1 FROM continuity_events WHERE task=? AND operation=?").get(taskId,"published-"+evidence));
    return;
  }
  check(h.phase==="active");
  core.apply({kind:"close",taskId,project:r.scope.pin.project,revision:r.scope.pin.revision,...r.scope.target,
    epoch:h.epoch,version:h.version,operation:"published-"+evidence,checkpoint:r.current,evidence});
}

export function resumeTransfer(db:DatabaseSync,taskId:string,evidence:string,a:ResumeAction){
  const r=transferState(db,taskId);
  check(r&&r.evidence===evidence && r.initial>0 && ["received","claimed","review"].includes(r.phase));
  verify(db,r.scope);
  const h=head(db,taskId);
  const published=h?.phase==="closed" && r.phase==="review" && r.verified?.acceptedAt &&
    h.checkpoint===r.current && a.action==="preview";
  check((h?.phase==="active" || published) && same(h,r.scope.target)&&h.epoch===r.scope.epoch+1);
  if(a.action==="claim"){
    check(r.phase==="received"&&a.version===r.version&&a.checkpoint===r.current&&hash(a.approval));
    check(db.prepare("SELECT 1 FROM transfer_approvals WHERE taskId=? AND version=? AND approval=? AND expires>?")
      .get(taskId,r.version,a.approval,Date.now()));
    r.claim=randomBytes(32).toString("hex");
    r.approval=a.approval;
    r.phase="claimed";
    save(db,r);
    return {claim:r.claim,version:r.version};
  }
  if(a.action==="verified"){
    check(r.phase==="review" && r.workflow && !r.verified && r.version===a.version &&
      r.current===a.checkpoint && hash(a.digest) && hash(a.policy));
    r.verified={digest:a.digest,policy:a.policy,at:Date.now()};
    save(db,r);
  }else if(a.action==="finish"){
    check(hash(a.result)&&hash(a.claim)&&a.claim===r.claim);
    if(r.phase==="claimed"){
      check(db.prepare("SELECT 1 FROM transfer_approvals WHERE taskId=? AND version=? AND approval=? AND result=?")
        .get(taskId,r.version-1,r.approval!,a.result));
      check(a.version===r.version && (r.steps[r.cursor].access==="workspace-write"||r.current===a.result));
      (r.results??=[]).push({stepId:r.steps[r.cursor].id,changed:r.current!==a.result,checkpoint:a.result});
      r.current=a.result;
      r.cursor++;
      r.phase=r.cursor===r.steps.length?"review":"received";
      save(db,r);
    }else check(r.version===a.version+1 && r.current===a.result);
  }else check(a.action==="preview");
  // Pin the whole remaining workflow in the destination approval, including
  // steps beyond the next one. Do not send provider/account metadata.
  const workflowSha256=createHash("sha256").update(JSON.stringify([
    "negi-t35-workflow/1",r.scope.pin.config,r.scope.baseSha,r.checkpoint,
    r.steps.map(s=>[s.id,s.completed,s.access]),...(r.workflow?[r.workflow.hash]:[])
  ])).digest("hex");
  const workflow=r.workflow && parseWorkflowTemplate(r.workflow);
  return {phase:r.phase,version:r.version,checkpoint:r.current,epoch:h.epoch,workflowSha256,
    ...(r.verified?{verified:r.verified}:{}),
    ...(workflow?{workflow,results:r.results??[],access:r.steps.map(s=>s.access)}:{}),
    completed:r.steps.slice(0,r.cursor).map(s=>s.id),next:r.steps[r.cursor]??null};
}

/** Accept the exact snapshot reported by the pinned peer. No repository write or native T3 receipt. */
export function acceptTransferResult(db:DatabaseSync,authority:string,taskId:string,version:number,digest:string){
  const r=transferState(db,taskId);
  check(r && r.scope.pin.authority===authority && r.phase==="review" && r.version===version &&
    r.verified && !r.verified.acceptedAt && r.verified.digest===digest);
  resumeTransfer(db,taskId,r.evidence,{action:"preview"});
  r.verified.acceptedAt=Date.now();
  save(db,r);
  return {version:r.version,acceptedAt:r.verified.acceptedAt};
}

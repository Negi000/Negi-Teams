import {proposalApproval,reviewPath,type Proposal} from "./transferProposal.ts";
// The Core operator or a pinned destination can stage a review. Neither file contents nor
// absolute paths belong in the shared ledger or the management API.
import {createHash,randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {isDeepStrictEqual} from "node:util";
import {decideTransfer,resumeTransfer,transferState} from "./transferLedger.ts";
import type {WorkContinuity} from "./workContinuity.ts";
import type {previewResume} from "./task3Resume.ts";

export const reviewSchema=`
CREATE TABLE IF NOT EXISTS transfer_reviews(
  taskId TEXT PRIMARY KEY, version INTEGER NOT NULL, ticket TEXT UNIQUE NOT NULL,
  expires INTEGER NOT NULL, approval TEXT NOT NULL, result TEXT NOT NULL, metadata TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS transfer_decisions(
  proof TEXT PRIMARY KEY, ticket TEXT UNIQUE NOT NULL, body TEXT NOT NULL
) STRICT;`;

function check(ok:unknown):asserts ok {if(!ok)throw Error("Transfer review changed");}
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const digest=(s:unknown)=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
function grant(db:DatabaseSync,task:string,version:number){
  return db.prepare("SELECT expires FROM transfer_approvals WHERE taskId=? AND version=? AND expires>?")
    .get(task,version,Date.now());
}

export function stageReview(db:DatabaseSync,preview:Awaited<ReturnType<typeof previewResume>>){
  const {approval,summary:s}=preview;
  check(db.isTransaction && sha(JSON.stringify(s))===approval && digest(s.result) &&
    Number.isSafeInteger(s.expires) && s.expires>Date.now());
  const r=transferState(db,s.task);
  check(r && r.phase==="received" && !grant(db,s.task,r.version));
  const remote=resumeTransfer(db,s.task,r.evidence,{action:"preview"});
  check("next" in remote);
  const {pin,target,baseSha,allowedPaths}=r.scope;
  check(s.task===pin.taskId && s.config===pin.config && s.revision===pin.revision &&
    s.base===baseSha && isDeepStrictEqual(s.host,target) && isDeepStrictEqual(s.remote,remote));
  const {path,id,expected,replaceWith}=s.step;
  check(remote.next?.id===id && reviewPath.safeParse(path).success &&
    allowedPaths.some(p=>path===p||path.startsWith(p+"/")) && typeof expected==="string");
  if(replaceWith===undefined)check(s.result===r.current);
  else check(remote.next.access==="workspace-write" && typeof replaceWith==="string" &&
    replaceWith!==expected && s.result!==r.current);
  const metadata={path,before:sha(expected),after:replaceWith===undefined?null:sha(replaceWith)};
  return register(db,s.task,r.version,approval,s.result,metadata,s.expires);
}

function register(db:DatabaseSync,taskId:string,version:number,approval:string,result:string,
    metadata:Pick<Proposal,"path"|"before"|"after"> & {comparison?:string},deadline:number){
  const ticket=randomUUID(),expires=Math.min(Date.now()+300000,deadline);
  db.prepare("INSERT OR REPLACE INTO transfer_reviews VALUES(?,?,?,?,?,?,?)")
    .run(taskId,version,ticket,expires,approval,result,JSON.stringify(metadata));
  return {taskId,version,ticket,expires};
}

// A peer cannot replace an unexpired operator review, even for the same step.
// A retry after a lost reply returns the same deadline without renewing it.
export function requestReview(db:DatabaseSync,taskId:string,evidence:string,p:Proposal,expected:string){
  const r=transferState(db,taskId);
  check(db.isTransaction && r && r.phase==="received" && r.version===p.version &&
    p.expires>Date.now() && !grant(db,taskId,r.version));
  const remote=resumeTransfer(db,taskId,evidence,{action:"preview"});
  check("next" in remote);
  const {path,before,after}=p;
  check(remote.next && r.scope.allowedPaths.some(root=>path===root||path.startsWith(root+"/")));
  if(after===null)check(p.result===r.current);
  else check(remote.next.access==="workspace-write" && before!==after && p.result!==r.current);
  const approval=proposalApproval(taskId,remote,p);
  check(approval===expected);
  const existing=db.prepare("SELECT approval,expires FROM transfer_reviews WHERE taskId=? AND version=? AND expires>?")
    .get(taskId,p.version,Date.now());
  if(existing){
    check(existing.approval===approval);
    return {approval,expires:Number(existing.expires)};
  }
  const {expires}=register(db,taskId,p.version,approval,p.result,{path,before,after,comparison:sha(approval)},p.expires);
  return {approval,expires};
}

// A request and its approval share the same workflow version. Project only
// the state for that step. Never load the ticket, proof or proposal contents.
export function stepApprovalState(db:DatabaseSync,taskId:string,version:number){
  const row=db.prepare(`SELECT
    (SELECT expires FROM transfer_reviews WHERE taskId=? AND version=?) AS requested,
    (SELECT expires FROM transfer_approvals WHERE taskId=? AND version=?) AS granted`)
    .get(taskId,version,taskId,version)!;
  const now=Date.now();
  if(Number(row.granted)>now)return "granted";
  if(Number(row.requested)>now)return "requested";
  if(row.granted!==null || row.requested!==null)return "expired";
}

export function reviewStatus(db:DatabaseSync,taskId:string,authority:string){
  const r=transferState(db,taskId);
  if(!r || r.scope.pin.authority!==authority)return;
  const {version,phase,steps,cursor,scope}=r;
  const status={version,phase,...(r.verified?{verified:r.verified}:{}),from:r.owner,to:scope.target,completed:steps.slice(0,cursor).map(s=>s.id),
    next:steps[cursor]?.id??null,checkpoint:r.current};
  if(phase!=="received"||!r.initial)return status;
  const active=grant(db,taskId,version);
  if(active)return {...status,authorizedUntil:Number(active.expires)};
  const pending=db.prepare("SELECT ticket,expires,metadata FROM transfer_reviews WHERE taskId=? AND version=? AND expires>?")
    .get(taskId,version,Date.now());
  if(!pending)return status;
  const {path,before,after,comparison}=JSON.parse(String(pending.metadata));
  return {...status,review:{path,before,after,...(comparison?{comparison}:{}),ticket:pending.ticket,expires:pending.expires}};
}

export function authorizeReview(db:DatabaseSync,core:WorkContinuity,authority:string,
    input:{taskId:string;version:number;ticket:string} & ({approval:string}|{comparison:string})){
  const {taskId,version,ticket}=input;
  const r=transferState(db,taskId);
  check(db.isTransaction && r && r.scope.pin.authority===authority && r.version===version && r.phase==="received");
  const pending=db.prepare("SELECT * FROM transfer_reviews WHERE taskId=? AND version=? AND ticket=?")
    .get(taskId,version,ticket);
  check(pending && Number(pending.expires)>Date.now());
  const remote=resumeTransfer(db,taskId,r.evidence,{action:"preview"});
  check("next" in remote);
  const approval=String(pending.approval);
  if("comparison" in input){
    check(input.comparison===sha(approval)&&JSON.parse(String(pending.metadata)).comparison===input.comparison);
  }else check(input.approval===approval);
  const result=String(pending.result);
  const body=JSON.stringify({action:"resume-once",channel:"management",at:Date.now(),taskId,version,ticket,
    approval,result,authority,draft:r.scope.pin.draftId,target:r.scope.target,remote,metadata:JSON.parse(String(pending.metadata))});
  const proof=sha(body);
  decideTransfer(db,core,{action:"approve",taskId,version,approval,result,proof});
  db.prepare("UPDATE transfer_approvals SET expires=min(expires,?) WHERE taskId=? AND version=?")
    .run(pending.expires,taskId,version);
  db.prepare("INSERT INTO transfer_decisions VALUES(?,?,?)").run(proof,ticket,body);
  db.prepare("DELETE FROM transfer_reviews WHERE ticket=?").run(ticket);
  return {taskId,version,expires:pending.expires};
}

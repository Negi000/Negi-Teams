// Original execution completion in one immutable archive session. No PID probe,
// stored executable, live path, provider, writer, repair or operational lease.
import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {decodeProcessTreeExitEvidence,isProcessTreeIdentity,matchesProcessTreeReceipt,processTreeExitEvidenceLeaf,
  type ProcessTreeIdentity,type ProcessTreeReceipt} from "../master/windowsProcessTree.ts";
import {matchesVersionedTaskExecutionOwner,type VersionedTaskExecutionIdentity} from "./taskExecutionOwner.ts";
import type {VersionedTaskExecutionConfig} from "./taskExecutionConfig.ts";
import type {VersionedTaskSnapshot} from "./versionedTaskLedger.ts";
import type {ArchivedTaskProofReader} from "./archivedTaskProofs.ts";
import type {bindArchivedTaskScheduler} from "./archivedRuntimeScheduler.ts";
import type {ReadOnlyArchive} from "./storageArchiveSession.ts";

const capabilities={canExecute:false,canAccept:false,canApply:false,canRollback:false} as const;
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const sha=(value:unknown)=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const fields=(value:unknown,names:string[])=>Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).sort().join()===[...names].sort().join());
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Archived Task owner: "+reason);}
function json(bytes:Buffer) {const text=bytes.toString("utf8");check(Buffer.from(text).equals(bytes),"UTF-8 invalid");return JSON.parse(text);}
const leaves=["execution-owner.json","execution-children.jsonl","execution-finished.json","execution-guard.lock","execution-recovery.lock","execution-finished.json.pending"] as const;
type SchedulerProof=ReturnType<typeof bindArchivedTaskScheduler>;

/** Original fixed check order includes the host's final git diff --check.
 * Failed commands that provably did not start have no registered Job role. */
export function archivedTaskOwnerCheckRoles(config:VersionedTaskExecutionConfig,state:VersionedTaskSnapshot,artifact:unknown) {
  const row=artifact as Record<string,any>,outcome=state.verification?.outcome;
  check(outcome==="passed"||outcome==="failed","terminal fixed verification required");
  const commands=[...config.verification,{requirement:"git diff --check",program:"git",args:["diff","--check"],timeoutMs:30_000}];
  check(row&&row.runId===config.runId&&row.baseSha===config.binding.baseSha&&
    isDeepStrictEqual(row.requiredVerification,state.contract.verification)&&row.stoppedDuringVerification===false&&
    row.mechanicalChecksPassed===(outcome==="passed")&&row.humanAcceptance===null&&Array.isArray(row.checks)&&row.checks.length===commands.length,"original check plan differs");
  const roles=["implementer"];
  for(const [index,command]of commands.entries()) {
    const entry=row.checks[index];
    check(fields(entry,["requirement","program","args","passed","outputSha256","stderrSha256"])&&entry.requirement===command.requirement&&
      entry.program===command.program&&isDeepStrictEqual(entry.args,command.args)&&typeof entry.passed==="boolean","fixed check differs");
    if(entry.outputSha256===null&&entry.stderrSha256===null)check(entry.passed===false&&outcome==="failed","unstarted passing check");
    else {check(sha(entry.outputSha256)&&sha(entry.stderrSha256)&&(outcome!=="passed"||entry.passed===true),"check digests or outcome differ");roles.push(`verification-${index}`);}
  }
  check(isDeepStrictEqual(row.processOwnership,{directory:config.outputDir,scope:"Windows Job membership; external brokers are not contained"}),"original check process ownership differs");
  return roles;
}

/** Trusted component: config, Task state and scheduler must already have their
 * original human/configuration/HMAC evidence checked by the enclosing reader. */
export async function readArchivedTaskOwner(snapshot:ReadOnlyArchive,config:VersionedTaskExecutionConfig,configSha256:string,
  state:VersionedTaskSnapshot,proofs:ArchivedTaskProofReader,scheduler:SchedulerProof|null) {
  snapshot.assertActive();
  const records=new Map<string,Buffer|null>(),jobs:{role:string;receipt:ProcessTreeReceipt;sha256:string}[]=[];
  const result=(status:string,identity:VersionedTaskExecutionIdentity|null=null,requiredRoles:string[]=[],allRegisteredJobsEnded=false)=>
    Object.freeze({status,...capabilities,identity:identity?Object.freeze(identity):null,requiredRoles:Object.freeze(requiredRoles),
      allRegisteredJobsEnded,jobs:Object.freeze(jobs),ownerSha256:records.get(leaves[0])?hash(records.get(leaves[0])!):null,
      recordSha256:Object.freeze(Object.fromEntries([...records].map(([leaf,bytes])=>[leaf,bytes?hash(bytes):null])))});
  const read=async(path:string,limit:number)=>{
    snapshot.assertActive();const stat=await snapshot.stat(path);snapshot.assertActive();if(!stat)return null;
    check(stat.kind==="file"&&stat.size!==null&&stat.size<=limit,"record kind or capacity invalid");
    const bytes=await snapshot.readFile(path,limit);snapshot.assertActive();check(bytes.length===stat.size&&hash(bytes)===stat.sha256,"record bytes differ");return bytes;
  };
  for(const leaf of leaves)records.set(leaf,await read(join(config.outputDir,leaf),32_000));
  const ownerBytes=records.get(leaves[0]);
  if(!ownerBytes)return result("held_missing_task_owner");
  const owner=json(ownerBytes),attempt=state.attempts.at(-1),entry=scheduler?.entry;
  if(!attempt||state.attempts.length!==1||!entry?.claimKey)return result("held_task_owner_identity");
  const identity={runId:config.runId,configSha256,bindingHash:config.binding.hash,claimKey:entry.claimKey,attemptId:attempt.id,intentId:attempt.dispatch.intentId};
  if(!["negi-task-execution-owner/2","negi-task-execution-owner/3"].includes(owner.schema))return result("held_unknown_task_owner",identity);
  check(matchesVersionedTaskExecutionOwner(owner,identity),"owner differs from original Task/claim/attempt/intent");
  const childrenBytes=records.get(leaves[1]),text=childrenBytes?.toString("utf8")??"";
  check(!childrenBytes||Buffer.from(text).equals(childrenBytes)&&(!text||text.endsWith("\n")),"children UTF-8 or incomplete tail");
  const children=new Map<string,{pid:number|null;tree:ProcessTreeIdentity|null;receipt:ProcessTreeReceipt|null;exited:boolean}>(),ids=new Set<string>();
  let unsupported=false;
  const events=text.split("\n").filter(Boolean).map(line=>JSON.parse(line));
  for(const event of events) {
    check(event&&event.ownerId===owner.id&&typeof event.role==="string"&&event.role.length<=100,"child owner or role differs");
    if(!/^(?:implementer|verification-(?:[0-9]|10))$/.test(event.role)){unsupported=true;continue;}
    if(!["launch","started","exited"].includes(event.kind)){unsupported=true;continue;}
    const names=event.kind==="launch"?["ownerId","kind","role"]:["ownerId","kind","role","pid",...(event.tree?["tree"]:[])];
    check(fields(event,names),"child event fields invalid");
    if(event.kind!=="launch")check(Number.isSafeInteger(event.pid)&&event.pid>0,"child PID invalid");
    if(event.kind==="started"&&event.tree)check(isProcessTreeIdentity(event.tree)&&event.tree.rootPid===event.pid,"child tree identity differs");
    if(event.kind==="exited"&&event.tree) {
      const {activeProcesses:ignoredCount,rootCode:ignoredCode,at:ignoredAt,...identity}=event.tree;
      check(matchesProcessTreeReceipt(identity,event.tree)&&event.tree.rootPid===event.pid,"child exit receipt invalid");
    }
  }
  const finishedBytes=records.get(leaves[2]);
  if(finishedBytes) {
    const finished=json(finishedBytes);
    check(fields(finished,["ownerId","at"])&&finished.ownerId===owner.id&&typeof finished.at==="string"&&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(finished.at)&&finished.at.slice(0,4)!=="0000"&&Number.isFinite(Date.parse(finished.at))&&
      new Date(finished.at).toISOString()===finished.at&&JSON.stringify({ownerId:owner.id,at:finished.at})+"\n"===finishedBytes.toString("utf8"),"finished record differs");
  }
  if(unsupported)return result("held_unknown_task_children",identity);
  for(const event of events) {
    const child=children.get(event.role);
    if(event.kind==="launch"){check(!child,"duplicate child launch");children.set(event.role,{pid:null,tree:null,receipt:null,exited:false});}
    else if(event.kind==="started") {
      check(child&&child.pid===null,"child start transition invalid");
      if(event.tree){check(!ids.has(event.tree.id),"duplicate Job identity");ids.add(event.tree.id);}
      child!.pid=event.pid;child!.tree=event.tree??null;
    } else {
      check(child&&child.pid===event.pid&&!child.exited&&(child.tree?matchesProcessTreeReceipt(child.tree,event.tree):!event.tree),"child exit differs");
      // A legacy exit has no durable signed receipt; never promote it below.
      child!.receipt=event.tree??null;child!.exited=true;
    }
  }
  if(owner.schema!=="negi-task-execution-owner/3")return result("held_legacy_task_owner",identity);
  if(attempt.state!=="completed"||!state.verification||!["passed","failed"].includes(state.verification.outcome))
    return result("held_task_owner_terminal_evidence",identity);
  const receipt=await proofs.readTaskExecutionReceipt(state.verification.evidenceRef);snapshot.assertActive();
  check(receipt.action==="verification"&&typeof receipt.data.evidenceRef==="string","signed verification required");
  const artifactBytes=await snapshot.readArtifact(config.outputDir,receipt.data.evidenceRef);snapshot.assertActive();
  const artifact=json(artifactBytes),requiredRoles=archivedTaskOwnerCheckRoles(config,state,artifact);
  const requiredMatch=isDeepStrictEqual([...children.keys()].sort(),[...requiredRoles].sort());
  let missing=false,legacy=false,pending=false;
  for(const [role,child]of children) {
    if(!child.tree){missing=true;continue;}
    if(child.tree.schema!=="negi-windows-job/2"){legacy=true;continue;}
    const leaf=processTreeExitEvidenceLeaf(child.tree),root=join(config.outputDir,"process-trees");
    const raw=await read(join(root,leaf),64*1024);
    if(await snapshot.stat(join(root,leaf+".pending"))!==null)pending=true;snapshot.assertActive();
    if(!raw){missing=true;continue;}
    const proof=decodeProcessTreeExitEvidence(raw,child.tree);
    check(proof,"signed Job exit differs");
    if(role.startsWith("verification-")&&requiredRoles.includes(role)&&artifact.checks[Number(role.slice(13))].passed)
      check(proof.receipt.rootCode===0,"passing check has failed Job exit");
    if(child.receipt)check(isDeepStrictEqual(child.receipt,proof!.receipt),"child exit differs from signed Job receipt");
    else missing=true;
    jobs.push({role,receipt:proof!.receipt,sha256:proof!.sha256});
  }
  if(!requiredMatch)return result("held_task_owner_roles",identity,requiredRoles);
  if(legacy)return result("held_legacy_task_job",identity,requiredRoles);
  if(missing)return result("held_missing_task_job_exit",identity,requiredRoles);
  const guard=records.get(leaves[3]);
  if(pending||guard||records.get(leaves[4])||records.get(leaves[5])||!finishedBytes)
    return result("held_task_owner_publication",identity,requiredRoles,!pending);
  return result("authenticated_task_owner_finished",identity,requiredRoles,true);
}

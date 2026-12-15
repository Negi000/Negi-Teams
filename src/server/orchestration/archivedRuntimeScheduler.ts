// Immutable original index and scheduler evidence. No live scheduler, process
// probe, provider dispatch, writer, repair or operational capability.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isVersionedTaskCorrectionRestoreWork, reduceScheduler, versionedTaskScheduledWork, type SchedulerEvent, type SchedulerSnapshot } from "./scheduler.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import type { VersionedTaskEvent, VersionedTaskSnapshot } from "./versionedTaskLedger.ts";
import type { ArchivedRuntimeBytes, ArchivedRuntimeMetadata, ReadOnlyArchive } from "./storageArchiveSession.ts";

const capabilities = {canExecute:false,canAccept:false,canApply:false,canRollback:false} as const;
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Archived runtime scheduler: "+reason);}

/** Structural replay validates the entire known journal before returning a
 * hold for revision authority. It never promotes a reducer result to authority. */
export function replayArchivedSchedulerBytes(bytes:Buffer) {
  check(Buffer.isBuffer(bytes)&&bytes.length<=64_000_000,"byte capacity");
  const text=bytes.toString("utf8");
  check(Buffer.from(text).equals(bytes)&&(!text||text.endsWith("\n")),"UTF-8 or incomplete journal tail");
  const events:SchedulerEvent[]=[],keys=new Set<string>(),revisionWorkIds=new Set<string>(),correctionRestoreWorkIds=new Set<string>();let state:SchedulerSnapshot|null=null;
  for(const line of text.split("\n")) {
    if(!line)continue;
    const event=JSON.parse(line) as SchedulerEvent;
    check(events.length<100_000&&!keys.has(event.key),"event capacity or duplicate key");
    const next=reduceScheduler(state,event);
    for(const entry of next.entries)if(isVersionedTaskCorrectionRestoreWork(entry.work))correctionRestoreWorkIds.add(entry.work.id);
    if("schema" in event&&event.schema==="negi-scheduler-event/2"&&
      (event.action.type==="revalidate"||event.action.type==="abandon_revision_candidate")) {
      let target:string|null=event.action.workId;
      while(target) {
        revisionWorkIds.add(target);
        target=next.entries.find(row=>row.work.id===target)?.work.parentId??null;
      }
      if(event.action.type==="revalidate"&&event.action.validationWorkId)revisionWorkIds.add(event.action.validationWorkId);
    }
    state=next;keys.add(event.key);events.push(event);
  }
  return {state,events,revisionWorkIds:Object.freeze([...revisionWorkIds]),correctionRestoreWorkIds:Object.freeze([...correctionRestoreWorkIds])};
}

/** Called inside the same pinned archive session as the fixed Task inputs.
 * The read session authenticates original HMAC/head/namespace/native identity;
 * this layer binds its full scheduler bytes and replays the existing reducer. */
export async function readArchivedRuntimeScheduler(snapshot:ReadOnlyArchive,expectedSchedulerPath:string) {
  snapshot.assertActive();
  if(!snapshot.readRuntime)return Object.freeze({status:"held_runtime_reader" as const,...capabilities,
    runtime:null,schedulerState:null,events:[] as SchedulerEvent[],revisionWorkIds:Object.freeze([] as string[]),
    correctionRestoreWorkIds:Object.freeze([] as string[]),schedulerSha256:null});
  const setup=snapshot.units[0]?.logicalRoot;
  check(setup&&expectedSchedulerPath===join(setup,"scheduler.jsonl"),"original scheduler namespace differs");
  const raw:ArchivedRuntimeBytes=await snapshot.readRuntime();snapshot.assertActive();
  check(raw.context.schedulerPath===expectedSchedulerPath&&raw.context.turnRoot===join(setup,"task-state","master-turns"),"original runtime context differs");
  const bytes=Buffer.from(raw.bytes),{bytes:ignoredBytes,...metadata}=raw;
  const runtime:ArchivedRuntimeMetadata=structuredClone(metadata);
  if(raw.status==="held_legacy_storage"||raw.status==="held_missing_storage") {
    check(bytes.length===0&&raw.schedulerSha256===null,"unverified runtime contains scheduler bytes");
    return Object.freeze({status:"held_runtime_storage" as const,...capabilities,runtime,
      schedulerState:null,events:[] as SchedulerEvent[],revisionWorkIds:Object.freeze([] as string[]),
      correctionRestoreWorkIds:Object.freeze([] as string[]),schedulerSha256:null});
  }
  const schedulerSha256=createHash("sha256").update(bytes).digest("hex");
  check(bytes.length===raw.schedulerBytes&&schedulerSha256===raw.schedulerSha256,"original scheduler digest differs");
  const replayed=replayArchivedSchedulerBytes(bytes);snapshot.assertActive();
  const status=replayed.correctionRestoreWorkIds.length>0?"held_scheduler_correction_restore_authority" as const:
    raw.status!=="authenticated_indexed"?"held_runtime_storage" as const:"authenticated_runtime_scheduler" as const;
  return Object.freeze({status,...capabilities,runtime,schedulerState:replayed.state,
    events:Object.freeze(replayed.events),revisionWorkIds:replayed.revisionWorkIds,
    correctionRestoreWorkIds:replayed.correctionRestoreWorkIds,schedulerSha256});
}

/** A Task's terminal label must agree with the original signed scheduler
 * claim and fixed verification evidence. Owner exit is a separate requirement. */
export function bindArchivedTaskScheduler(proof:Awaited<ReturnType<typeof readArchivedRuntimeScheduler>>,
  config:VersionedTaskExecutionConfig,configSha256:string,state:VersionedTaskSnapshot,taskEvents:readonly VersionedTaskEvent[]) {
  const entry=proof.schedulerState?.entries.find(row=>row.work.id===config.runId)??null;
  if(entry)check(canonicalTaskBindingJson(entry.work)===canonicalTaskBindingJson(versionedTaskScheduledWork(config,configSha256)),"original Task work differs");
  let status:typeof proof.status|"authenticated_task_scheduler"|"held_task_scheduler_publication"|"held_task_scheduler_revision"|
    "held_scheduler_revision_authority"|"held_scheduler_correction_restore_authority"=proof.status;
  // Indexed bytes remain evidence even when publication is pending. Known
  // contradictions must reject before a storage or revision hold is returned.
  if(proof.schedulerSha256!==null) {
    if(!entry) {
      check(state.attempts.length===0,"dispatched Task lacks original scheduler work");
      if(proof.status==="authenticated_runtime_scheduler")status="held_task_scheduler_publication";
    } else if(state.attempts.length&&(!entry.claimKey||["queued","cancelled","blocked"].includes(entry.status))) {
      throw Error("Archived runtime scheduler: Task dispatch lacks original scheduler claim");
    } else if(state.verification?.outcome==="passed") {
      const lastAction=proof.events.filter(event=>"workId" in event.action&&event.action.workId===config.runId).at(-1)?.action;
      if(entry.status==="failed"&&lastAction?.type==="invalidate")status="held_task_scheduler_revision";
      else if(["running","needs_reconciliation"].includes(entry.status)) {
        if(proof.status==="authenticated_runtime_scheduler")status="held_task_scheduler_publication";
      }
      else {
        check(entry.status==="verified"&&entry.claimKey&&entry.evidenceRef===state.verification.evidenceRef,"original Task verification differs");
        if(proof.status==="authenticated_runtime_scheduler")status="authenticated_task_scheduler";
      }
    } else if(entry.status==="verified") {
      throw Error("Archived runtime scheduler: verified work lacks passing Task evidence");
    } else if(entry.status==="failed"&&state.status==="blocked") {
      const lastAttempt=state.attempts.at(-1),failure=taskEvents.filter(event=>event.action.type==="fail_attempt"&&event.action.attemptId===lastAttempt?.id).at(-1)?.action;
      const evidence=state.verification?.outcome==="failed"?state.verification.evidenceRef:failure?.type==="fail_attempt"?failure.evidenceRef:null;
      check(evidence&&entry.evidenceRef===evidence,"original Task failure evidence differs");
      if(proof.status==="authenticated_runtime_scheduler")status="authenticated_task_scheduler";
    } else if(proof.status==="authenticated_runtime_scheduler")status="held_task_scheduler_publication";
    if(proof.revisionWorkIds.includes(config.runId))status="held_scheduler_revision_authority";
  }
  if(proof.correctionRestoreWorkIds.length>0)status="held_scheduler_correction_restore_authority";
  return Object.freeze({...proof,status,entry});
}

// Historical evidence only. No current repository, PID, writer or provider.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { openArchivedTaskProofs } from "./archivedTaskProofs.ts";
import { isReviewRequestId, type TaskApplicationReceipt, type TaskApplicationUndoReceipt } from "./humanReviewProof.ts";
import { applicationPhaseId, readApplicationIntent, readCompletedApplicationResult, readReleasedApplication } from "./taskApplicationStore.ts";
import { applicationUndoPhaseId, readApplicationUndoIntent, readCompletedApplicationUndoResult, readReleasedApplicationUndo } from "./taskApplicationUndoStore.ts";
import type { TaskApplicationReadIO } from "./taskApplicationReadIO.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { parseVersionedGitResult, type VersionedTaskReviewManifest } from "./versionedTaskReview.ts";
import type { ReviewEvent } from "./reviewChain.ts";
import type { Task3WorktreeDelta } from "./task3WorktreeGit.ts";
import { processTreeExitEvidencePath, decodeProcessTreeExitEvidence } from "../master/windowsProcessTree.ts";

export const ARCHIVED_APPLICATION_BUDGET = Object.freeze({ maxNames:20_000, maxOperations:100, maxReads:4096, maxBytes:48_000_000 });
const caps = { canExecute:false, canAccept:false, canApply:false, canRollback:false } as const;
const hash = (bytes:Buffer|string) => createHash("sha256").update(bytes).digest("hex");
function check(value:unknown, reason:string):asserts value { if(!value) throw Error("Archived application: "+reason); }
class HeldApplication extends Error { constructor(readonly reason:string,readonly reference:string|null=null){super(reason);} }
type Signed<R>={receipt:R;evidenceRef:string};
type PhaseMap<R> = Map<string,Signed<R>>;
type Entry={operationId:string;application:"applied"|"rolled_back"|"held";undo:"not_requested"|"rolled_back"|"held";reasons:readonly string[]};
export interface ArchivedApplicationInput {
  config:VersionedTaskExecutionConfig; configSha256:string;
  /** Already authenticated by the original Task and Review reader. */
  manifest:VersionedTaskReviewManifest|null; reviewEvents:readonly ReviewEvent[];
}

export interface ArchivedTask3ApplicationInput {
  task3Id: string;
  runId: string; configSha256: string; bindingHash: string; baseSha: string;
  verificationRequirements: readonly string[];
  repository: () => Promise<string>;
  accepted: { resultRef: string; at: string; id: string; delta: readonly Task3WorktreeDelta[] } | null;
}

export async function readArchivedTaskApplications(snapshot:ReadOnlyArchive,input:ArchivedApplicationInput | ArchivedTask3ApplicationInput) {
  snapshot.assertActive();
  let reads=0,bytes=0;
  const sources=new Map<string,{path:string;sha256:string;bytes:number}>();
  const tick=()=>{snapshot.assertActive();if(++reads>ARCHIVED_APPLICATION_BUDGET.maxReads)throw new HeldApplication("held_application_budget");};
  const stat:ReadOnlyArchive["stat"]=async path=>{tick();return snapshot.stat(path);};
  const readFile=async(path:string,limit:number)=>{
    const info=await stat(path);
    if(info===null)throw new HeldApplication("held_missing_application_evidence",path);
    check(info.kind==="file"&&Number.isSafeInteger(info.size)&&info.size!>=0,"original file kind/size invalid");
    if(info.size!>limit||bytes+info.size!>ARCHIVED_APPLICATION_BUDGET.maxBytes)throw new HeldApplication("held_application_budget",path);
    tick();const value=await snapshot.readFile(path,limit);
    check(value.length===info.size&&hash(value)===info.sha256,"original file digest differs");
    bytes+=value.length;sources.set(path,{path,sha256:hash(value),bytes:value.length});return value;
  };
  const names=async(path:string)=>{const info=await stat(path);if(info===null)return [];
    check(info.kind==="directory","original catalog kind invalid");tick();const value=await snapshot.names(path);
    if(value.length>ARCHIVED_APPLICATION_BUDGET.maxNames)throw new HeldApplication("held_application_budget",path);
    check(new Set(value).size===value.length,"duplicate catalog name");return value;
  };
  const io:TaskApplicationReadIO={readFile,
    async assertDirectory(path){const info=await stat(path);if(info===null)throw new HeldApplication("held_missing_application_evidence",path);check(info.kind==="directory","original directory kind invalid");},
    async assertFileIdentity(path,identity){const info=await stat(path);if(info===null)throw new HeldApplication("held_missing_application_evidence",path);
      check(info.kind==="file","original progress kind invalid");
      if(!snapshot.assertOriginalFileIdentity)throw new HeldApplication("held_original_application_identity",path);
      tick();await snapshot.assertOriginalFileIdentity(path,identity);},
    async readExitEvidence(root,identity){const path=processTreeExitEvidencePath(root,identity),info=await stat(path);
      const pending=await stat(path+".pending");
      if(info===null)throw new HeldApplication("held_missing_application_job_exit",path);
      const decoded=decodeProcessTreeExitEvidence(await readFile(path,24_000),identity);check(decoded,"signed Job exit invalid");
      if(pending!==null)throw new HeldApplication("held_pending_application_job_exit",path);return decoded;},
  };
  const boundedSnapshot:ReadOnlyArchive={...snapshot,stat,readFile,names,assertActive:()=>snapshot.assertActive()};
  const entries:Entry[]=[];
  const result=(reasons:Iterable<string>)=>{snapshot.assertActive();const holds=[...new Set(reasons)].sort();return Object.freeze({
    mode:"archive_only" as const,authentication:"original_application_inputs_only" as const,
    status:holds.length?"held_application_history" as const:"authenticated_application_history" as const,
    ...caps,operationalState:null,entries:Object.freeze(entries),missingChecks:Object.freeze(holds),
    sources:Object.freeze([...sources.values()]),reads,bytes});};
  try {
    const task3 = "task3Id" in input ? input : null;
    const { runId, bindingHash, baseSha } = "task3Id" in input ? input :
      { runId: input.config.runId, bindingHash: input.config.binding.hash, baseSha: input.config.binding.baseSha };
    const requirements = "task3Id" in input ? input.verificationRequirements : input.config.verification.map(command=>command.requirement);
    const { configSha256 } = input;
    check(/^[a-zA-Z0-9._-]{1,100}$/.test(runId)&&/^[a-f0-9]{64}$/.test(configSha256),"Task identity invalid");
    const setup=snapshot.units.find(unit=>unit.id==="setup");check(setup,"original setup missing");
    const root=task3 ? join(setup.logicalRoot, "authoring", "task3-execution", "registration-proofs") : join(setup.logicalRoot,"reviews");
    if(await stat(root)===null)throw new HeldApplication("held_missing_application_catalog",root);
    if(await stat(join(root,"server-signing-key"))===null)throw new HeldApplication("held_missing_application_catalog",root);
    const original=await openArchivedTaskProofs(boundedSnapshot,root);
    const apps=new Map<string,PhaseMap<TaskApplicationReceipt>>(),undos=new Map<string,PhaseMap<TaskApplicationUndoReceipt>>();
    const ids=new Set<string>();
    for(const name of await names(root)) {
      if(!name.toLowerCase().startsWith("task-application-"))continue;
      const match=/^task-application-(undo-)?([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.json$/.exec(name);
      check(match,"unknown application receipt namespace");
      const saved=match[1]?await original.readTaskApplicationUndoReceiptById(match[2]):await original.readTaskApplicationReceiptById(match[2]);
      check(saved,"original catalog changed");const row=saved.receipt;
      if(row.runId!==runId)continue;
      check(row.configSha256===configSha256&&row.bindingHash===bindingHash,"catalog registration differs");
      check(isReviewRequestId(row.operationId)&&row.operationId===row.operationId.toLowerCase(),"operation identity invalid");
      if(row.action!=="native-recovery-authorization") {
        const expected=match[1]?applicationUndoPhaseId(row.operationId,row.action as Parameters<typeof applicationUndoPhaseId>[1]):applicationPhaseId(row.operationId,row.action);
        check(expected===row.id,"phase identity differs");
      }
      const catalog=match[1]?undos:apps;
      let phases=catalog.get(row.operationId);if(!phases){phases=new Map();(catalog as Map<string,Map<string,any>>).set(row.operationId,phases);}
      // Recovery authorizations are independently identified and may be repeated.
      const phase=row.action==="native-recovery-authorization"?row.action+":"+row.id:row.action;
      check(!phases.has(phase),"duplicate application phase");(phases as Map<string,any>).set(phase,saved);ids.add(row.operationId);
    }
    const reservations=join(root,"target-applications",runId);
    for(const id of await names(reservations)){check(isReviewRequestId(id)&&id===id.toLowerCase(),"operation reservation identity invalid");
      check((await stat(join(reservations,id)))?.kind==="directory","operation reservation kind invalid");ids.add(id);}
    if(task3)check([...ids].every(id=>id===task3.task3Id),"Task3 application operation differs");
    if(ids.size>ARCHIVED_APPLICATION_BUDGET.maxOperations)throw new HeldApplication("held_application_budget",reservations);
    // Authenticate every signed phase and cross-link before a missing earlier
    // phase can hold an operation. A hold must not hide a known mismatch.
    const links=(phases:Map<string,Signed<TaskApplicationReceipt|TaskApplicationUndoReceipt>>,undo:boolean)=>{
      for(const saved of phases.values()) {
        const row=saved.receipt;
        const requireLink=(field:string,phase:string)=>{if(!(field in row.data))return;
          const prior=phases.get(phase);if(prior)check(row.data[field]===prior.evidenceRef,"signed "+field+" differs");};
        if(row.action==="result")requireLink("intentRef","intent");
        if(row.action==="rollback-request")requireLink("intentRef","intent");
        if(row.action==="rollback-result")requireLink("requestRef","rollback-request");
        requireLink("nativeReadyRef","native-ready");
        if(["native-finish","native-recovery-intent","native-recovery-finish","native-recovery-authorization","released"].includes(row.action))requireLink("resultRef","result");
        if(row.action==="native-recovery-finish")requireLink("recoveryIntentRef","native-recovery-intent");
        if(row.action==="native-recovery-authorization")requireLink("authorityRef",row.data.mode==="barrier-release"?"native-recovery-finish":"native-recovery-intent");
        if(row.action==="released"){requireLink("nativeFinishRef","native-finish");requireLink("nativeRecoveryFinishRef","native-recovery-finish");}
        if(undo)check(!row.action.startsWith("rollback-"),"undo action domain invalid");
      }
    };
    for(const phases of apps.values())links(phases,false);for(const phases of undos.values())links(phases,true);
    const consumed=new Set<string>();
    const proofs={...original,
      async readTaskApplicationReceiptById(id:string){const saved=await original.readTaskApplicationReceiptById(id);if(saved)consumed.add("application:"+id);return saved;},
      async readTaskApplicationUndoReceiptById(id:string){const saved=await original.readTaskApplicationUndoReceiptById(id);if(saved)consumed.add("undo:"+id);return saved;},
    };
    const allHolds=new Set<string>();
    for(const operationId of [...ids].sort()) {
      const reasons=new Set<string>();let application:Entry["application"]="held",undo:Entry["undo"]="not_requested";
      const phases=apps.get(operationId)??new Map<string,Signed<TaskApplicationReceipt>>(),undoPhases=undos.get(operationId);
      for(const known of [phases,undoPhases])if(known){
        const recovery=[...known.values()].filter(saved=>saved.receipt.action.startsWith("native-recovery-"));
        check(!known.has("native-finish")||recovery.length===0,"mutually exclusive native completion branches");
        for(const saved of recovery)if(saved.receipt.action==="native-recovery-authorization")
          check(["resume-cleanup","observe-cleanup","barrier-release"].includes(saved.receipt.data.mode),"recovery authorization mode invalid");
      }
      const opRoot=join(reservations,operationId),undoRoot=join(opRoot,"undo");
      const undoStat=await stat(undoRoot);if(undoStat!==null)check(undoStat.kind==="directory","undo reservation kind invalid");
      if(undoPhases||undoStat!==null)undo="held";
      try {
        const intent=await readApplicationIntent(proofs,runId,operationId,io);
        if(!intent)throw new HeldApplication("held_missing_application_intent",opRoot);
        const capture=intent.manifest;
        check(capture.resultRevision===0&&capture.target.head===baseSha,"application differs from original Task result");
        const confirmationId=/^user:http-application:(.+)$/.exec(intent.receipt.data.confirmationRef)![1];
        const confirmation=await original.read(confirmationId);check(confirmation,"application confirmation missing");
        const cutoff=Date.parse(confirmation.at);check(Number.isFinite(cutoff)&&cutoff<=Date.parse(intent.receipt.at),"application decision order differs");
        if ("task3Id" in input) {
          const accepted = input.accepted;
          if (!accepted) throw new HeldApplication("held_missing_task3_acceptance", opRoot);
          check(capture.resultRef===accepted.resultRef&&capture.reviewId==="task3-checkout:"+input.task3Id&&
            capture.artifactSha256===accepted.resultRef.slice(-64)&&capture.acceptanceRef==="user:http-review:"+accepted.id&&
            Date.parse(accepted.at)<=cutoff,"Task3 application differs from the signed acceptance");
          check(capture.target.repository===await input.repository(),"Task3 application target differs from the original project");
          check(accepted.delta.length===capture.files.length&&accepted.delta.every((file,i)=>{
            const applied=capture.files[i];
            return applied.path===file.path&&(applied.before?.blob??null)===(file.before?.oid??null)&&
              (applied.before?.mode??null)===(file.before?.mode??null)&&(applied.after?.sha256??null)===(file.after?.sha256??null)&&
              (applied.after?.mode??null)===(file.after?.mode??null)&&(applied.after?.bytes??0)===(file.after?.size??0);
          }),"applied files differ from the original Task3 review");
        } else {
          const manifest=input.manifest;check(manifest&&manifest.runId===runId&&manifest.configSha256===configSha256&&
            manifest.bindingHash===bindingHash,"application has no authenticated Task result");
          check(capture.resultRef===manifest.resultRef&&capture.reviewId===manifest.review.id&&
            capture.artifactSha256===manifest.review.verifiedArtifactSha256,"application differs from original Task result");
          const sourceRef=/^(.*)#sha256=([a-f0-9]{64})$/.exec(manifest.resultRef);check(sourceRef,"Task result reference invalid");
          const source=await readFile(sourceRef[1],200_000);check(hash(source)===sourceRef[2],"Task result artifact differs");
          const gitResult=parseVersionedGitResult(JSON.parse(source.toString("utf8")).result);
          check(gitResult.baseSha===capture.target.head&&gitResult.files.length===capture.files.length&&gitResult.files.every((file,i)=>{
            const applied=capture.files[i];return applied.path===file.path&&(applied.after?.sha256??null)===file.sha256&&
              (applied.after?.bytes??0)===(file.newText===null?0:Buffer.byteLength(file.newText));}),"applied files differ from original result");
          let accepted:string|null=null,previous=-Infinity;
          for(const event of input.reviewEvents){const time=Date.parse(event.at);check(Number.isFinite(time)&&time>=previous,"Review decision order differs");previous=time;
            if(time>cutoff)continue;
            if(event.action.type==="accept")accepted=event.action.approvalRef;
            if(event.action.type==="revoke"||event.action.type==="revise")accepted=null;
          }
          check(accepted===capture.acceptanceRef,"application acceptance was not active at confirmation");
        }
        if(phases.has("rollback-request")||phases.has("rollback-result"))reasons.add("held_legacy_application_rollback");
        if(!phases.has("result"))throw new HeldApplication("held_missing_application_result",opRoot);
        const completed=await readCompletedApplicationResult(proofs,runId,operationId,io);
        const expected=[...requirements,"git diff --check"];
        if(completed.verification.outcome!=="not_run")check(JSON.stringify(completed.verification.checks.map((c:{requirement:string})=>c.requirement))===JSON.stringify(expected),"application fixed checks differ");
        if(!phases.has("released"))throw new HeldApplication("held_missing_application_release",opRoot);
        const history=await readReleasedApplication(proofs,runId,operationId,io);
        if(!intent.originalObjectState||!(history.released.receipt.data.nativeFinishRef||history.released.receipt.data.nativeRecoveryFinishRef))
          throw new HeldApplication("held_legacy_application_completion",opRoot);
        application=history.result.data.outcome as "applied"|"rolled_back";
        for(const leaf of await names(opRoot))if(leaf==="application.guard.json"||leaf.endsWith(".pending")||leaf.endsWith(".lock"))reasons.add("held_pending_application_storage");
        if(undo!=="not_requested"){
          if(!undoPhases?.has("intent"))throw new HeldApplication("held_missing_undo_intent",undoRoot);
          await readApplicationUndoIntent(proofs,runId,operationId,io);
          if(!undoPhases.has("result"))throw new HeldApplication("held_missing_undo_result",undoRoot);
          await readCompletedApplicationUndoResult(proofs,runId,operationId,io);
          if(!undoPhases.has("released"))throw new HeldApplication("held_missing_undo_release",undoRoot);
          const undone=await readReleasedApplicationUndo(proofs,runId,operationId,io);
          if(!(undone.released.receipt.data.nativeFinishRef||undone.released.receipt.data.nativeRecoveryFinishRef))throw new HeldApplication("held_legacy_undo_completion",undoRoot);
          undo="rolled_back";
          for(const leaf of await names(undoRoot))if(leaf==="application.guard.json"||leaf.endsWith(".pending")||leaf.endsWith(".lock"))reasons.add("held_pending_undo_storage");
        }
      }catch(error){if(!(error instanceof HeldApplication))throw error;reasons.add(error.reason);}
      for(const saved of phases.values())if(!consumed.has("application:"+saved.receipt.id))reasons.add("held_unlinked_application_phase");
      for(const saved of undoPhases?.values()??[])if(!consumed.has("undo:"+saved.receipt.id))reasons.add("held_unlinked_undo_phase");
      if(reasons.size){application="held";if(undo!=="not_requested")undo="held";for(const reason of reasons)allHolds.add(reason);}
      entries.push(Object.freeze({operationId,application,undo,reasons:Object.freeze([...reasons].sort())}));
    }
    return result(allHolds);
  }catch(error){if(!(error instanceof HeldApplication))throw error;return result([error.reason]);}
}

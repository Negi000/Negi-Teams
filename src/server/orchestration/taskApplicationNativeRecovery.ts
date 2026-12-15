// Private, bounded recovery of a signed terminal operation. Never starts the
// original writer, verification commands or model. Failures remain held;
// protection can already be absent after a lost barrier-release acknowledgement.
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {readdir} from "node:fs/promises";
import {HumanReviewProofStore} from "./humanReviewProof.ts";
import {applicationPhaseId,applicationPinnedFile,readCompletedApplicationResult,readReleasedApplication,observeApplication} from "./taskApplicationStore.ts";
import {applicationUndoPhaseId,applicationUndoInput,applicationUndoData,readCompletedApplicationUndoResult,observeApplicationUndo} from "./taskApplicationUndoStore.ts";
import {assertApplicationUndoHostState} from "./taskApplicationUndoPreview.ts";
import {reconcileTaskApplicationRelease,reconcileTaskApplicationUndoRelease} from "./taskApplicationReleaseRecovery.ts";
import {canonicalTaskBindingJson} from "./taskModelBinding.ts";
import {withTaskApplicationRecoveryNative,recoverySources,recoveryHash as hash,recoveryCheck as check,serializeRecoveryPacket,recoverySemanticId,type RecoveryAuthorization} from "./taskApplicationRecoveryNative.ts";
import {readVersionedReviewFile} from "./versionedTaskReview.ts";
import {collectRecoveryAuthorityReads,withoutRecoveryAuthorityReads} from "./taskApplicationAuthorityReads.ts";
import {collectApplicationRecoveryPhaseEvidence} from "./taskApplicationRecoveryPreview.ts";
import {applicationRecoveryAuthority,undoRecoveryAuthority,recoveryPacket,readRecoveryReceipt,requireRecoveryIntent,requireRecoveryFinish,requireRecoveryRelease,requireRecoveryAuthorization,validateRecoveryPlan,
 validateRecoveryCompletion,type RecoveryScope,type SignedRecoveryPlan} from "./taskApplicationRecoveryEvidence.ts";

const same=(a:unknown,b:unknown)=>canonicalTaskBindingJson(a)===canonicalTaskBindingJson(b);
async function authority(proofs:HumanReviewProofStore,runId:string,operationId:string,kind:RecoveryScope["kind"]) {
 if(kind==="application") {const history=await readCompletedApplicationResult(proofs,runId,operationId);return {...await applicationRecoveryAuthority(proofs,history),history}}
 const history=await readCompletedApplicationUndoResult(proofs,runId,operationId);
 return {...await undoRecoveryAuthority(proofs,history,applicationUndoInput(history.history),applicationUndoData(history.history)),history};
}
/** Host recovery implementation. Authenticated cleanup supplies a fresh
 * inspection; public apply/rollback capabilities remain false. */
export async function recoverTaskApplicationNative(proofs:HumanReviewProofStore,runId:string,operationId:string,kind:RecoveryScope["kind"],
 dependencies:{native?:typeof withTaskApplicationRecoveryNative;authorization?:RecoveryAuthorization;assertWritable?:()=>void}={}) {
 check(kind==="application"||kind==="undo","recovery kind invalid");
 const phase=kind==="application"?applicationPhaseId:applicationUndoPhaseId;
 const receipt=(name:"released"|"native-finish")=>kind==="application"?proofs.readTaskApplicationReceiptById(phase(operationId,name)):proofs.readTaskApplicationUndoReceiptById(phase(operationId,name));
 if(await receipt("released")) {
  if(kind==="application")await readReleasedApplication(proofs,runId,operationId);
  const saved=kind==="application"?await observeApplication(proofs,runId,operationId):await observeApplicationUndo(proofs,runId,operationId);
  check(saved.status!=="held","saved recovery chain unavailable");return saved;
 }
 if(await receipt("native-finish")) {
  check(!dependencies.authorization,"recovery now requires publication confirmation");
  return kind==="application"?reconcileTaskApplicationRelease(proofs,runId,operationId):reconcileTaskApplicationUndoRelease(proofs,runId,operationId);
 }
 recoverySemanticId(recoverySources());
 const seed=await authority(proofs,runId,operationId,kind);
 const identity={runId,configSha256:seed.scope.configSha256,bindingHash:seed.scope.bindingHash};
 let phaseBundle=await collectApplicationRecoveryPhaseEvidence(proofs,identity,operationId,kind);
 const initial=phaseBundle.value.original,{scope,base}=initial;
 const fresh=async()=>{
  const current=await authority(proofs,runId,operationId,kind);
  check(same(current.base,base)&&same(current.scope,scope),"original recovery authority changed");
  await withoutRecoveryAuthorityReads(()=>assertApplicationUndoHostState((kind==="application"?current.history:(current.history as any).history) as any,base.outcome==="applied"?"applied":"restored"));
 };
 const bridge=dependencies.native??withTaskApplicationRecoveryNative;let expected=dependencies.authorization;
 const native:typeof withTaskApplicationRecoveryNative=async(packet,authorize)=>{
  const current=expected;expected=undefined;
  if(current)check(current.inspection.packetSha256===hash(serializeRecoveryPacket(packet)),"human inspection packet changed");
  const evidence=phaseBundle.evidence;
  const result=await bridge(packet,async(ready,raw)=>{
   dependencies.assertWritable?.();
   const captured=await collectRecoveryAuthorityReads(proofs.root,()=>proofs.withTaskAuthority(async()=>{
   const approval=await authorize(ready,raw),intentRef=typeof approval==="string"?approval:approval.recoveryIntentRef;
   if(!current)return {recoveryIntentRef:intentRef};
   let authorizationRef=intentRef;
   if(packet.mode!=="cleanup") {
    check((await readdir(scope.root)).filter(leaf=>/^native-recovery-authorization-ready-[a-f0-9-]{36}\.json$/.test(leaf)).length<16,"authorization attempt limit reached");
    const id=randomUUID(),readyRef=await applicationPinnedFile(scope.root,`native-recovery-authorization-ready-${id}.json`,Buffer.from(raw));
    const input={runId,operationId,configSha256:scope.configSha256,bindingHash:scope.bindingHash,action:"native-recovery-authorization" as const,
     data:{resultRef:scope.resultRef,readyRef,authorityRef:packet.mode==="barrier-release"?packet.recovery!.cleanupFinishRef!:intentRef,mode:packet.mode}};
    const saved=kind==="application"?await proofs.createTaskApplicationReceipt(input,id):await proofs.createTaskApplicationUndoReceipt(input,id);authorizationRef=saved.evidenceRef;
   }
   await requireRecoveryAuthorization(proofs,scope,packet,raw,authorizationRef,intentRef);
   return {recoveryIntentRef:intentRef,authorizationRef};
   }));
   dependencies.assertWritable?.();
   return {...captured.value,phaseEvidence:{proofRoot:proofs.root,files:[...new Set([...evidence.files,...captured.evidence.files])].sort()}};
  },current,evidence);
  return result;
 };
 const publish=async(action:"native-recovery-intent"|"native-recovery-finish"|"released",data:Record<string,string>)=>{
  const input={runId,operationId,configSha256:scope.configSha256,bindingHash:scope.bindingHash,action,data};
  return kind==="application"?proofs.createTaskApplicationReceipt(input,applicationPhaseId(operationId,action)):proofs.createTaskApplicationUndoReceipt(input,applicationUndoPhaseId(operationId,action));
 };
 const saveAttempt=async(completion:Awaited<ReturnType<typeof native>>)=>{
  check((await readdir(scope.root)).filter(leaf=>/^native-recovery-attempt-[a-f0-9-]{36}\.json$/.test(leaf)).length<16,"recovery attempt limit reached");
  return applicationPinnedFile(scope.root,`native-recovery-attempt-${randomUUID()}.json`,Buffer.from(JSON.stringify(completion)+"\n"));
 };
 let intent=await readRecoveryReceipt(proofs,scope,"native-recovery-intent");
 if(!intent) {
  // CREATE_NEW plan reserves this operation before a second cleaner starts.
  // Acquire exact native Git/object pins before live Git reads: even a read
  // command may refresh index stat data in a clean restored checkout.
  const packet=recoveryPacket(base,"cleanup");
  let plan:SignedRecoveryPlan={schema:"negi-task-application-recovery-plan/1",runId,operationId,configSha256:scope.configSha256,
   bindingHash:scope.bindingHash,authoritySchema:base.authoritySchema,packetSha256:hash(serializeRecoveryPacket(packet)),sources:recoverySources()};
  const planBytes=Buffer.from(JSON.stringify(plan)+"\n");let planRef:string;
  try {const saved=await readVersionedReviewFile(join(scope.root,"native-recovery-plan.json"),128_000);const prior=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(saved));
   validateRecoveryPlan(prior,scope,base,recoverySources());plan=prior;planRef=join(scope.root,"native-recovery-plan.json")+"#sha256="+hash(saved)}
  catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;planRef=await applicationPinnedFile(scope.root,"native-recovery-plan.json",planBytes)}
  const completion=await native(packet,async(_ready,raw)=>{
   await fresh();const readyRef=await applicationPinnedFile(scope.root,"native-recovery-ready.json",Buffer.from(raw));
   const saved=await publish("native-recovery-intent",{resultRef:scope.resultRef,nativeReadyRef:base.nativeReadyRef,planRef,readyRef});
   await requireRecoveryIntent(proofs,scope,base);await fresh();return saved.evidenceRef;
  });
  intent=await readRecoveryReceipt(proofs,scope,"native-recovery-intent");check(intent,"cleanup intent lost");
  const linked=await requireRecoveryIntent(proofs,scope,base);check(completion.readyFrame===linked.readyFrame,"completion differs from signed cleanup ready");
  validateRecoveryCompletion(completion,packet,plan.sources,intent.evidenceRef);
  const completionRef=await saveAttempt(completion);
  await publish("native-recovery-finish",{resultRef:scope.resultRef,recoveryIntentRef:intent.evidenceRef,completionRef});
 } else if(!await readRecoveryReceipt(proofs,scope,"native-recovery-finish")) {
  // Observe a completed cleanup after lost ACK/unsigned completion. The fixed
  // helper requires both protections absent, full progress and old helper dead.
  const linked=await requireRecoveryIntent(proofs,scope,base);
  check(recoverySemanticId(linked.plan.sources)===recoverySemanticId(recoverySources()),"live recovery source upgrade unsupported");
  const progress=await readVersionedReviewFile(join(scope.root,"native-recovery.journal.jsonl"),64_000);
  const mode=progress.toString("utf8").trimEnd().split("\n").length===1?"resume-cleanup":"observe-cleanup";
  const packet=recoveryPacket(base,mode,{intentRef:linked.evidenceRef,ready:linked.ready,cleanupFinishRef:null});
  const completion=await native(packet,async()=>{await requireRecoveryIntent(proofs,scope,base);await fresh();return linked.evidenceRef});
  validateRecoveryCompletion(completion,packet,linked.plan.sources,linked.evidenceRef);
  const completionRef=await saveAttempt(completion);
  await publish("native-recovery-finish",{resultRef:scope.resultRef,recoveryIntentRef:linked.evidenceRef,completionRef});
 }
 const finish=await requireRecoveryFinish(proofs,scope,base);
 phaseBundle=await collectApplicationRecoveryPhaseEvidence(proofs,identity,operationId,kind);
 check(recoverySemanticId(finish.intent.plan.sources)===recoverySemanticId(recoverySources()),"live recovery source upgrade unsupported");
 const packet=recoveryPacket(base,"barrier-release",{intentRef:finish.intent.evidenceRef,ready:finish.intent.ready,cleanupFinishRef:finish.evidenceRef});
 const completion=await native(packet,async()=>{await requireRecoveryFinish(proofs,scope,base,finish.evidenceRef);await fresh();return finish.intent.evidenceRef});
 validateRecoveryCompletion(completion,packet,finish.intent.plan.sources,finish.intent.evidenceRef);
 const recoveryReleaseRef=await saveAttempt(completion);
 await requireRecoveryRelease(proofs,scope,base,finish.evidenceRef,recoveryReleaseRef);
 await publish("released",{resultRef:scope.resultRef,nativeRecoveryFinishRef:finish.evidenceRef,recoveryReleaseRef});
 const saved=kind==="application"?await observeApplication(proofs,runId,operationId):await observeApplicationUndo(proofs,runId,operationId);
 check(saved.status!=="held","recovery release publication unavailable");return saved;
}

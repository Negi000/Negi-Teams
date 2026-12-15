// Read-only eligibility for a human-confirmed terminal cleanup. No target
// paths, commands, artifact references or helper identity leave the host.
import {join} from "node:path";
import {HumanReviewProofStore} from "./humanReviewProof.ts";
import {applicationPhaseId,readCompletedApplicationResult} from "./taskApplicationStore.ts";
import {applicationUndoPhaseId,applicationUndoInput,applicationUndoData,readCompletedApplicationUndoResult} from "./taskApplicationUndoStore.ts";
import {applicationRecoveryAuthority,undoRecoveryAuthority,readRecoveryReceipt,requireRecoveryIntent,requireRecoveryFinish,recoveryPacket,validateRecoveryPlan} from "./taskApplicationRecoveryEvidence.ts";
import {recoverySources,recoverySemanticId,withTaskApplicationRecoveryInspection,recoveryCheck as check,recoveryInspectionPreviewHash} from "./taskApplicationRecoveryNative.ts";
import {readVersionedReviewFile} from "./versionedTaskReview.ts";
import {canonicalTaskBindingJson} from "./taskModelBinding.ts";
import {assertApplicationUndoHostState} from "./taskApplicationUndoPreview.ts";
import {collectRecoveryAuthorityReads} from "./taskApplicationAuthorityReads.ts";
type Identity={runId:string;configSha256:string;bindingHash:string};
const same=(a:unknown,b:unknown)=>canonicalTaskBindingJson(a)===canonicalTaskBindingJson(b);
async function authority(proofs:HumanReviewProofStore,identity:Identity,operationId:string,kind:"application"|"undo") {
 if(kind==="application") {const h=await readCompletedApplicationResult(proofs,identity.runId,operationId);return {...await applicationRecoveryAuthority(proofs,h),history:h}}
 const h=await readCompletedApplicationUndoResult(proofs,identity.runId,operationId);return {...await undoRecoveryAuthority(proofs,h,applicationUndoInput(h.history),applicationUndoData(h.history)),history:h};
}
export async function collectApplicationRecoveryPhaseEvidence(proofs:HumanReviewProofStore,identity:Identity,operationId:string,kind:"application"|"undo") {
 return collectRecoveryAuthorityReads(proofs.root,()=>proofs.withTaskAuthority(async()=>{
 recoverySemanticId(recoverySources());
 const original=await authority(proofs,identity,operationId,kind),{scope,base}=original;
 check(scope.configSha256===identity.configSha256&&scope.bindingHash===identity.bindingHash,"registered recovery configuration differs");
 const receipt=(name:"released"|"native-finish")=>kind==="application"?proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId,name)):proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId,name));
 check(!await receipt("released")&&!await receipt("native-finish"),"native cleanup is no longer required");
 let packet=recoveryPacket(base,"cleanup");
 const intent=await readRecoveryReceipt(proofs,scope,"native-recovery-intent");
 if(intent) {
  const linked=await requireRecoveryIntent(proofs,scope,base);
  check(recoverySemanticId(linked.plan.sources)===recoverySemanticId(recoverySources()),"recovery source upgrade unsupported");
  if(await readRecoveryReceipt(proofs,scope,"native-recovery-finish")) {
   const finish=await requireRecoveryFinish(proofs,scope,base);
   packet=recoveryPacket(base,"barrier-release",{intentRef:finish.intent.evidenceRef,ready:finish.intent.ready,cleanupFinishRef:finish.evidenceRef});
  } else {
   const progress=await readVersionedReviewFile(join(scope.root,"native-recovery.journal.jsonl"),64_000);
   packet=recoveryPacket(base,progress.toString("utf8").trimEnd().split("\n").length===1?"resume-cleanup":"observe-cleanup",
    {intentRef:linked.evidenceRef,ready:linked.ready,cleanupFinishRef:null});
  }
 } else {
  try {const plan=await readVersionedReviewFile(join(scope.root,"native-recovery-plan.json"),128_000);
   validateRecoveryPlan(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(plan)),scope,base,recoverySources());
  }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error}
 }
 return {original,packet};
 }));
}
export async function inspectTaskApplicationNativeRecovery(proofs:HumanReviewProofStore,identity:Identity,operationId:string,kind:"application"|"undo") {
 const {value:{original,packet},evidence}=await collectApplicationRecoveryPhaseEvidence(proofs,identity,operationId,kind),{base,scope}=original;
 const inspection=await withTaskApplicationRecoveryInspection(packet,async()=>{
  const fresh=await authority(proofs,identity,operationId,kind);
  check(same(fresh.base,base)&&same(fresh.scope,scope),"original inspection authority changed");
  await assertApplicationUndoHostState((kind==="application"?fresh.history:(fresh.history as any).history) as any,base.outcome==="applied"?"applied":"restored");
 },evidence);
 const previewSha256=recoveryInspectionPreviewHash(identity,operationId,kind,inspection);
 return {inspection,previewSha256,outcome:base.outcome};
}

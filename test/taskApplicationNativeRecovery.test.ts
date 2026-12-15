import test from "node:test";
import assert from "node:assert/strict";
import {recoverySemanticId,recoverySources,recoveryCompatibility,validateRecoveryReady,recoveryInspectionPreviewHash,RECOVERY_HELPER_SHA256,type RecoveryPacket} from "../src/server/orchestration/taskApplicationRecoveryNative.ts";
import {TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256,
 TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256,TASK_APPLICATION_NATIVE_LEGACY_UNDO_HELPER_SHA256,
 TASK_APPLICATION_NATIVE_HELPER_SHA256,TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256,type TaskApplicationNativeCheckpoint} from "../src/server/orchestration/taskApplicationNative.ts";
import {TASK_APPLICATION_INSPECTION_HELPER_SHA256} from "../src/server/orchestration/taskApplicationInspectionNative.ts";
import {TASK_OWNER_LIFECYCLE_HELPER_SHA256} from "../src/server/orchestration/taskOwnerLifecycle.ts";
import {HumanReviewProofStore} from "../src/server/orchestration/humanReviewProof.ts";
import {mkdtemp,rm,writeFile,readFile} from "node:fs/promises";
import {collectRecoveryAuthorityReads,withoutRecoveryAuthorityReads} from "../src/server/orchestration/taskApplicationAuthorityReads.ts";
import {readVersionedReviewFile} from "../src/server/orchestration/versionedTaskReview.ts";
import {tmpdir} from "node:os";
import {join,dirname,resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {validateRecoveryPlan,recoveryPacket,type RecoveryScope} from "../src/server/orchestration/taskApplicationRecoveryEvidence.ts";
import {recoveryHash,serializeRecoveryPacket,type RecoveryPlanInput} from "../src/server/orchestration/taskApplicationRecoveryNative.ts";

test("unknown future helper semantics cannot authenticate historical recovery",()=>{
 assert.equal(recoverySemanticId(recoverySources()),"terminal-cleanup/1");
 assert.equal(recoverySemanticId({ownerSha256:TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256,
  applicationSha256:TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256,recoverySha256:"f16057b4e0a920ef1c3fbd4ef4bf6f9f1cb75ee76aa9075cdfd1fc0c7c698561"}),"terminal-cleanup/1");
 assert.throws(()=>recoverySemanticId({...recoverySources(),recoverySha256:"e".repeat(64)}),/semantics unsupported/);
 assert.throws(()=>recoverySemanticId({...recoverySources(),ownerSha256:"e".repeat(64)}),/semantics unsupported/);
 assert.throws(()=>recoveryCompatibility({nativeSchema:"negi-task-application-native/3",sources:{ownerSha256:"e".repeat(64)}} as any),/semantics unsupported/);
});

test("native helper source pins match the fixed sources and preserve only reviewed legacy checkpoint tuples",async()=>{
 for(const [leaf,expected] of [["negi_task_owner_lifecycle.py",TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256],
  ["negi_task_application.py",TASK_APPLICATION_NATIVE_HELPER_SHA256],["negi_task_application_recover.py",RECOVERY_HELPER_SHA256],
  ["negi_task_application_undo.py",TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256],
  ["negi_task_application_inspect.py",TASK_APPLICATION_INSPECTION_HELPER_SHA256]] as const) {
  const source=(await readFile(new URL("../scripts/"+leaf,import.meta.url),"utf8")).replace(/\r\n/g,"\n");
  assert.equal(recoveryHash(source),expected,leaf+" must match the bridge's fixed pin");
  if(leaf==="negi_task_owner_lifecycle.py")assert.equal(recoveryHash(source),TASK_OWNER_LIFECYCLE_HELPER_SHA256,"owner publication must match the same fixed source");
 }
 for(const ownerSha256 of [TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256,TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256]) {
  for(const undo of [false,true]) {
   const checkpoint={nativeSchema:undo?"negi-task-application-undo-native/2":"negi-task-application-native/3",
    sources:{ownerSha256,applicationSha256:TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256,
     undoSha256:undo?TASK_APPLICATION_NATIVE_LEGACY_UNDO_HELPER_SHA256:null}} as TaskApplicationNativeCheckpoint;
   assert.equal(recoveryCompatibility(checkpoint),"object-evidence/1");
   const current={...checkpoint,sources:{ownerSha256,applicationSha256:TASK_APPLICATION_NATIVE_HELPER_SHA256,
    undoSha256:undo?TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256:null}};
   const previous={...checkpoint,sources:{ownerSha256,applicationSha256:"6a0c34603e52694422e3427ca075cc2823847417661618376d6511026469c7ec",
    undoSha256:undo?"cdb6fe0b8c9b06495f97d948b30ff7bc2c4d42011e905717dd97b35f6a554e4f":null}};
   const previousEscrow={...checkpoint,sources:{ownerSha256,applicationSha256:"6c6060c60b813c4ea88f609e0bee97ee19110430cc12f0bb8062a1f35669861e",
    undoSha256:undo?TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256:null}};
   for(const writer of [previous,current,previousEscrow]) {
    if(ownerSha256===TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256) assert.equal(recoveryCompatibility(writer),"object-evidence/1");
    else assert.throws(()=>recoveryCompatibility(writer),/semantics unsupported/);
   }
   assert.throws(()=>recoveryCompatibility({...checkpoint,sources:{...checkpoint.sources,applicationSha256:"e".repeat(64)}}),/semantics unsupported/);
   if(undo) assert.throws(()=>recoveryCompatibility({...current,sources:{...current.sources,undoSha256:TASK_APPLICATION_NATIVE_LEGACY_UNDO_HELPER_SHA256}}),/semantics unsupported/);
   assert.throws(()=>recoveryCompatibility({...checkpoint,sources:{...checkpoint.sources,undoSha256:undo?null:TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256}}),/semantics unsupported/);
  }
 }
 const legacy={ownerSha256:TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256,applicationSha256:TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256,recoverySha256:"64a548dd768d4b395dc3576dcafa9700f1f9a0f2bf0de7b2ae9780423bfedbfd"};
 assert.equal(recoverySemanticId(legacy),"terminal-cleanup/1");assert.equal(recoverySemanticId(recoverySources()),"terminal-cleanup/1");
 const previousEscrow={ownerSha256:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,
  applicationSha256:"6c6060c60b813c4ea88f609e0bee97ee19110430cc12f0bb8062a1f35669861e",recoverySha256:"2b6a964c1294c4fc199ebbc97e98a083b507fdfbb8a701f3edaccdacc615b444"};
 assert.equal(recoverySemanticId(previousEscrow),"terminal-cleanup/1");
 assert.throws(()=>recoverySemanticId({...previousEscrow,recoverySha256:RECOVERY_HELPER_SHA256}),/semantics unsupported/);
 assert.throws(()=>recoverySemanticId({...legacy,recoverySha256:RECOVERY_HELPER_SHA256}),/semantics unsupported/);
 assert.throws(()=>recoverySemanticId({...recoverySources(),recoverySha256:legacy.recoverySha256}),/semantics unsupported/);
});
test("authorized ready has a separate exact shape and preview identity ignores unrelated runtime fields",()=>{
 const operationId=randomUUID(),input={operationId,commonDirectory:resolve("fixture-git"),stateRoot:resolve("fixture-state")};
 const packet={schema:"negi-task-application-native-recovery/1",mode:"cleanup",recovery:null,input,
  checkpoint:{readyFrame:JSON.stringify({lease:{pid:1,startToken:"10"},helper:{pid:2,startToken:"20"}})}} as unknown as RecoveryPacket;
 const inspection={schema:"negi-task-application-recovery-inspection/1" as const,operationId,mode:"cleanup" as const,
  packetSha256:recoveryHash(serializeRecoveryPacket(packet)),captureSha256:"a".repeat(64),sources:recoverySources()};
 const identity={runId:"task-fixture",configSha256:"b".repeat(64),bindingHash:"c".repeat(64)};
 const previewSha256=recoveryInspectionPreviewHash(identity,operationId,"application",inspection);
 assert.equal(recoveryInspectionPreviewHash({...identity,resultRevision:1} as typeof identity,operationId,"application",inspection),previewSha256);
 const pin=(path:string)=>({path,identity:{dev:"1",ino:"2"},sha256:"d".repeat(64)});
 const ready={schema:"negi-task-application-native-recovery/1",phase:"ready",operationId,mode:"cleanup",packetSha256:inspection.packetSha256,
  original:[{pid:1,startToken:"10",state:"absent",observedStartToken:null},{pid:2,startToken:"20",state:"terminated",observedStartToken:"20"}],
  controller:{pid:3,startToken:"30"},helper:{pid:4,startToken:"40"},barrier:pin(join(input.commonDirectory,`negi-task-application-recovery-${operationId}.lock`)),
  progress:pin(join(input.stateRoot,"native-recovery.journal.jsonl"))};
 const authorization={schema:"negi-task-application-recovery-authorization/1",previewSha256,inspection};
 validateRecoveryReady(ready,packet);
 validateRecoveryReady({...ready,schema:"negi-task-application-native-recovery-ready/2",authorization},packet);
 assert.throws(()=>validateRecoveryReady({...ready,authorization},packet),/identity differs/);
 assert.throws(()=>validateRecoveryReady({...ready,schema:"negi-task-application-native-recovery-ready/2"},packet),/identity differs/);
 assert.throws(()=>validateRecoveryReady({...ready,schema:"negi-task-application-native-recovery-ready/2",authorization:{...authorization,inspection:{...inspection,mode:"barrier-release"}}},packet),/inspection binding differs/);
});
test("a reserved compact plan survives a reviewed compatible source upgrade while foreign authority is refused",()=>{
 const base={authoritySchema:"negi-task-application-recovery-authority/1",originalPacket:"fixture"} as RecoveryPlanInput;
 const scope:RecoveryScope={kind:"application",root:"fixture",runId:"task-proof",operationId:randomUUID(),configSha256:"a".repeat(64),bindingHash:"b".repeat(64),resultRef:"fixture"};
 const old=recoverySources(),next={...old,recoverySha256:"e".repeat(64)},plan={schema:"negi-task-application-recovery-plan/1",runId:scope.runId,operationId:scope.operationId,
  configSha256:scope.configSha256,bindingHash:scope.bindingHash,authoritySchema:base.authoritySchema,packetSha256:recoveryHash(serializeRecoveryPacket(recoveryPacket(base,"cleanup"))),sources:old};
 // A fixture catalog models an additional independently reviewed tuple.
 const catalog=(s:typeof old)=>{assert.ok(s.recoverySha256===old.recoverySha256||s.recoverySha256===next.recoverySha256);return "terminal-cleanup/1"};
 validateRecoveryPlan(plan,scope,base,next,catalog);assert.deepEqual(plan.sources,old);
 assert.throws(()=>validateRecoveryPlan({...plan,runId:"task-other"},scope,base,next,catalog),/plan differs/);
 assert.throws(()=>validateRecoveryPlan(plan,scope,{...base,originalPacket:"foreign"},next,catalog),/plan differs/);
 assert.throws(()=>validateRecoveryPlan(plan,scope,base,next,s=>s.recoverySha256),/upgrade incompatible/);
});
test("application and undo recovery receipts reject hybrid release and incomplete chain",async()=>{
 const root=await mkdtemp(join(tmpdir(),"negi-recovery-proof-"));
 try {
  const proofs=await HumanReviewProofStore.open(join(root,"proofs")),scope={runId:"task-proof",operationId:randomUUID(),configSha256:"a".repeat(64),bindingHash:"b".repeat(64)};
  for(const publish of [proofs.createTaskApplicationReceipt.bind(proofs),proofs.createTaskApplicationUndoReceipt.bind(proofs)]) {
   await assert.rejects(publish({...scope,action:"released",data:{resultRef:"result",nativeRecoveryFinishRef:"finish"}},randomUUID()));
   await assert.rejects(publish({...scope,action:"released",data:{resultRef:"result",nativeRecoveryFinishRef:"finish",recoveryReleaseRef:"release",nativeFinishRef:"normal"}},randomUUID()));
   await assert.rejects(publish({...scope,action:"native-recovery-intent",data:{resultRef:"result",nativeReadyRef:"old",planRef:"plan",readyRef:"ready",extra:"forged"}},randomUUID()));
   await assert.rejects(publish({...scope,action:"native-recovery-authorization",data:{resultRef:"result",readyRef:"ready",authorityRef:"authority",mode:"cleanup",previewSha256:"forged"}},randomUUID()));
   await assert.rejects(publish({...scope,action:"native-recovery-authorization",data:{resultRef:"result",readyRef:"ready",mode:"resume-cleanup"}},randomUUID()));
  }
 } finally {assert.equal(resolve(dirname(root)),resolve(tmpdir()));assert.match(root,/negi-recovery-proof-/);await rm(root,{recursive:true,force:true})}
});
test("concurrent authority inventories retain signed receipts and key and suspend only explicit live reads",async()=>{
 const root=await mkdtemp(join(tmpdir(),"negi-recovery-inventory-"));let completed=false;
 try {
  const stores=await Promise.all(["one","two"].map(leaf=>HumanReviewProofStore.open(join(root,leaf)))),outside=join(root,"live.txt");await writeFile(outside,"live");
  const receipts=await Promise.all(stores.map(proofs=>proofs.createTaskApplicationReceipt({runId:"task-fixture",operationId:randomUUID(),configSha256:"a".repeat(64),bindingHash:"b".repeat(64),
   action:"native-recovery-authorization",data:{resultRef:"result",readyRef:"ready",authorityRef:"intent",mode:"resume-cleanup"}},randomUUID())));
  const captures=await Promise.all(stores.map((proofs,i)=>collectRecoveryAuthorityReads(proofs.root,()=>proofs.withTaskAuthority(async()=>{
   const read=await proofs.readTaskApplicationReceiptById(receipts[i].receipt.id);assert.equal(read?.evidenceRef,receipts[i].evidenceRef);
   assert.equal((await withoutRecoveryAuthorityReads(()=>readVersionedReviewFile(outside,8))).toString(),"live");
   return read;
  }))));
  for(const [i,capture] of captures.entries()) {
   assert.equal(capture.evidence.files.length,2);assert.ok(capture.evidence.files.every(ref=>ref.startsWith(stores[i].root)));
   assert.ok(capture.evidence.files.some(ref=>ref.endsWith(receipts[i].evidenceRef.split("#sha256=")[1])));
   assert.ok(capture.evidence.files.some(ref=>ref.includes("server-signing-key#sha256=")));
  }
  await assert.rejects(collectRecoveryAuthorityReads(stores[0].root,()=>stores[1].readTaskApplicationReceiptById(receipts[1].receipt.id)),/outside proof store/);
  completed=true;
 } finally {if(completed){assert.equal(resolve(dirname(root)),resolve(tmpdir()));assert.match(root,/negi-recovery-inventory-/);await rm(root,{recursive:true,force:true})}else console.log("Preserved failed inventory fixture:",root)}
});

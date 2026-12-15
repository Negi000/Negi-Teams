import {liveTaskApplicationReadIO,type TaskApplicationReadIO,type TaskApplicationReadProofs} from "./taskApplicationReadIO.ts";
// Historical recovery readers. No process, protection removal or replay.
import {join,relative,isAbsolute} from "node:path";
import {canonicalTaskBindingJson} from "./taskModelBinding.ts";
import {RECOVERY_SCHEMA,recoveryCheck as check,recoveryFields as fields,recoveryHash as hash,validateRecoveryReady,serializeRecoveryPacket,recoverySemanticId,recoveryInspectionPreviewHash,
 type RecoveryPlanInput,type RecoveryPacket,type RecoveryReady,type RecoveryCompletion,type RecoveryMode} from "./taskApplicationRecoveryNative.ts";
export interface RecoveryScope {kind:"application"|"undo";root:string;runId:string;operationId:string;configSha256:string;bindingHash:string;resultRef:string}
export interface SignedRecoveryPlan {schema:"negi-task-application-recovery-plan/1";runId:string;operationId:string;configSha256:string;bindingHash:string;
 authoritySchema:"negi-task-application-recovery-authority/1";packetSha256:string;sources:RecoveryCompletion["sources"]}
const same=(a:unknown,b:unknown)=>canonicalTaskBindingJson(a)===canonicalTaskBindingJson(b);
export function recoveryPhaseId(kind:"application"|"undo",operationId:string,phase:"native-ready"|"native-finish"|"native-recovery-intent"|"native-recovery-finish") {
 const sha=hash((kind==="undo"?"negi-task-application-undo/1":"negi-task-application/1")+"\0"+operationId+"\0"+phase);
 return sha.slice(0,8)+"-"+sha.slice(8,12)+"-5"+sha.slice(13,16)+"-a"+sha.slice(17,20)+"-"+sha.slice(20,32);
}
export const recoveryPacket=(base:RecoveryPlanInput,mode:RecoveryMode,prior:RecoveryPacket["recovery"]=null):RecoveryPacket=>({schema:RECOVERY_SCHEMA,mode,recovery:prior,...base});
export function validateRecoveryPlan(plan:any,scope:RecoveryScope,expected:RecoveryPlanInput,
 compatibleWith?:RecoveryCompletion["sources"],semantics:(s:RecoveryCompletion["sources"])=>string=recoverySemanticId):asserts plan is SignedRecoveryPlan {
 check(fields(plan,["schema","runId","operationId","configSha256","bindingHash","authoritySchema","packetSha256","sources"])&&plan.schema==="negi-task-application-recovery-plan/1"&&plan.authoritySchema==="negi-task-application-recovery-authority/1"&&expected.authoritySchema===plan.authoritySchema&&plan.runId===scope.runId&&plan.operationId===scope.operationId&&plan.configSha256===scope.configSha256&&plan.bindingHash===scope.bindingHash&&plan.packetSha256===hash(serializeRecoveryPacket(recoveryPacket(expected,"cleanup"))),"signed recovery plan differs");
 check(fields(plan.sources,["ownerSha256","applicationSha256","recoverySha256"])&&Object.values(plan.sources).every(v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)),"recovery plan sources invalid");
 const semantic=semantics(plan.sources);if(compatibleWith)check(semantic===semantics(compatibleWith),"recovery plan upgrade incompatible");
}
export async function readRecoveryArtifact(root:string,ref:string,leaf?:string,limit=128_000,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
 const match=/^(.*)#sha256=([a-f0-9]{64})$/.exec(ref);check(match,"artifact ref invalid");
 const rel=relative(root,match[1]);check(rel!==""&&rel!==".."&&!rel.startsWith("..\\")&&!rel.startsWith("../")&&!isAbsolute(rel)&&(leaf===undefined||match[1]===join(root,leaf)),"artifact outside scope");
 const bytes=await io.readFile(match[1],limit);check(hash(bytes)===match[2],"artifact changed");return bytes;
}
const json=(b:Buffer)=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
export const readRecoveryReceipt=(proofs:TaskApplicationReadProofs,scope:RecoveryScope,phase:"native-recovery-intent"|"native-recovery-finish")=>scope.kind==="application"?
 proofs.readTaskApplicationReceiptById(recoveryPhaseId(scope.kind,scope.operationId,phase)):proofs.readTaskApplicationUndoReceiptById(recoveryPhaseId(scope.kind,scope.operationId,phase));
function assertScope(receipt:any,scope:RecoveryScope,action:string) {
 check(receipt&&receipt.action===action&&receipt.runId===scope.runId&&receipt.operationId===scope.operationId&&receipt.configSha256===scope.configSha256&&receipt.bindingHash===scope.bindingHash&&receipt.data.resultRef===scope.resultRef,"signed recovery scope differs");
}
export async function requireRecoveryIntent(proofs:TaskApplicationReadProofs,scope:RecoveryScope,expected:RecoveryPlanInput,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
 const signed=await readRecoveryReceipt(proofs,scope,"native-recovery-intent");assertScope(signed?.receipt,scope,"native-recovery-intent");check(signed,"recovery intent missing");
 const plan:SignedRecoveryPlan=json(await readRecoveryArtifact(scope.root,signed.receipt.data.planRef,"native-recovery-plan.json",128_000,io));
 validateRecoveryPlan(plan,scope,expected);check(signed.receipt.data.nativeReadyRef===expected.nativeReadyRef,"signed recovery original ready differs");
 const readyBytes=await readRecoveryArtifact(scope.root,signed.receipt.data.readyRef,"native-recovery-ready.json",128_000,io),ready:RecoveryReady=json(readyBytes);
 validateRecoveryReady(ready,recoveryPacket(expected,"cleanup"));
 validateHumanRecoveryReady(ready,scope);
 check(readyBytes.at(-1)===10&&readyBytes.indexOf(10)===readyBytes.length-1&&ready.barrier,"initial recovery ready invalid");
 return {...signed,plan,ready,readyFrame:readyBytes.toString("utf8")};
}
function validateHumanRecoveryReady(ready:RecoveryReady,scope:RecoveryScope) {
 if(ready.schema!=="negi-task-application-native-recovery-ready/2")return;
 const authorization=ready.authorization!;
 check(authorization.previewSha256===recoveryInspectionPreviewHash({runId:scope.runId,configSha256:scope.configSha256,bindingHash:scope.bindingHash},scope.operationId,scope.kind,authorization.inspection),"human recovery preview differs");
}
/** Resumed/observed cleanup and a UI-requested barrier release save their own
 * signed /2 ready before mutation. Initial cleanup uses its signed intent. */
export async function requireRecoveryAuthorization(proofs:TaskApplicationReadProofs,scope:RecoveryScope,packet:RecoveryPacket,readyFrame:string,authorizationRef:string,intentRef:string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
 const ready:RecoveryReady=JSON.parse(readyFrame);validateRecoveryReady(ready,packet);validateHumanRecoveryReady(ready,scope);
 check(ready.schema==="negi-task-application-native-recovery-ready/2","authorized ready unavailable");
 if(packet.mode==="cleanup") {
  const intent=await requireRecoveryIntent(proofs,scope,packet,io);
  check(authorizationRef===intentRef&&intent.evidenceRef===intentRef&&intent.readyFrame===readyFrame,"initial cleanup authorization differs");return;
 }
 const prefix=scope.kind==="application"?"task-application:":"task-application-undo:";
 const match=new RegExp("^"+prefix+"([a-f0-9-]{36})#sha256=[a-f0-9]{64}$").exec(authorizationRef);check(match,"phase authorization ref invalid");
 const signed=scope.kind==="application"?await proofs.readTaskApplicationReceiptById(match[1]):await proofs.readTaskApplicationUndoReceiptById(match[1]);
 assertScope(signed?.receipt,scope,"native-recovery-authorization");
 check(signed&&signed.evidenceRef===authorizationRef&&signed.receipt.data.mode===packet.mode&&signed.receipt.data.authorityRef===(packet.mode==="barrier-release"?packet.recovery!.cleanupFinishRef:intentRef),"phase authorization differs");
 check(/^native-recovery-authorization-ready-[a-f0-9-]{36}\.json$/.test(signed.receipt.data.readyRef.split("#sha256=")[0].split(/[\\/]/).at(-1)!),"phase ready artifact name differs");
 const raw=await readRecoveryArtifact(scope.root,signed.receipt.data.readyRef,undefined,128_000,io);
 check(raw.toString("utf8")===readyFrame&&raw.at(-1)===10&&raw.indexOf(10)===raw.length-1,"phase authorization ready bytes differ");
}
export function validateRecoveryCompletion(value:any,packet:RecoveryPacket,sources:RecoveryCompletion["sources"],intentRef:string):asserts value is RecoveryCompletion {
 check(fields(value,["schema","mode","packetSha256","sources","readyFrame","finishedFrame","stdoutSha256","stdoutBytes","childPid","exitCode"])&&value.schema==="negi-task-application-recovery-completion/1"&&value.exitCode===0&&value.mode===packet.mode&&value.packetSha256===hash(serializeRecoveryPacket(packet))&&fields(value.sources,["ownerSha256","applicationSha256","recoverySha256"])&&recoverySemanticId(value.sources)===recoverySemanticId(sources),"recovery completion identity differs");
 const parseFrame=(s:any)=>{check(typeof s==="string"&&Buffer.byteLength(s)<64_000&&s.endsWith("\n")&&s.indexOf("\n")===s.length-1,"completion frame invalid");return JSON.parse(s)};
 const ready=parseFrame(value.readyFrame);validateRecoveryReady(ready,packet);
 check(Number.isSafeInteger(value.childPid)&&value.childPid===ready.helper.pid&&ready.helper.pid!==ready.controller.pid,"completion child differs");
 if(packet.recovery)check(same(ready.progress,packet.recovery.ready.progress)&&(ready.barrier===null&&packet.mode==="barrier-release"||same(ready.barrier,packet.recovery.ready.barrier)),"completion barrier/prefix differs");
 const finished=parseFrame(value.finishedFrame);
 const authorized=ready.schema==="negi-task-application-native-recovery-ready/2";
 check(fields(finished,["schema","phase","operationId","packetSha256","readyFrameSha256","recoveryIntentRef","mode","progressSha256",...(authorized?["authorizationRef"]:[])])&&finished.schema===(authorized?"negi-task-application-native-recovery-finish/2":RECOVERY_SCHEMA)&&(!authorized||typeof finished.authorizationRef==="string"&&same(value.sources,ready.authorization!.inspection.sources))&&finished.phase==="finished"&&finished.operationId===packet.input.operationId&&finished.packetSha256===value.packetSha256&&finished.readyFrameSha256===hash(value.readyFrame)&&finished.recoveryIntentRef===intentRef&&finished.mode===packet.mode&&/^[a-f0-9]{64}$/.test(finished.progressSha256),"completion finish differs");
 const raw=value.readyFrame+value.finishedFrame;check(value.stdoutSha256===hash(raw)&&value.stdoutBytes===Buffer.byteLength(raw),"completion output differs");
}
async function completionArtifact(scope:RecoveryScope,ref:string,io:TaskApplicationReadIO) {
 const match=/^native-recovery-attempt-[a-f0-9-]{36}\.json$/.test(ref.split("#sha256=")[0].split(/[\\/]/).at(-1)!);
 check(match,"recovery attempt name differs");return json(await readRecoveryArtifact(scope.root,ref,undefined,128_000,io));
}
async function validateProgress(scope:RecoveryScope,initial:RecoveryReady,intentRef:string,completion:RecoveryCompletion,io:TaskApplicationReadIO) {
 const bytes=await io.readFile(join(scope.root,"native-recovery.journal.jsonl"),64_000),rows=bytes.toString("utf8").trimEnd().split("\n");
 const finish=JSON.parse(completion.finishedFrame);
 check(rows.length===3&&hash(rows[0]+"\n")===initial.progress.sha256&&hash(bytes)===finish.progressSha256,"recovery progress bytes differ");
 await io.assertFileIdentity(initial.progress.path,initial.progress.identity);
 const acquired=JSON.parse(rows[0]);check(fields(acquired,["schema","phase","operationId","packetSha256","barrier"])&&acquired.schema===RECOVERY_SCHEMA&&acquired.phase==="acquired"&&acquired.operationId===scope.operationId&&acquired.packetSha256===initial.packetSha256&&same(acquired.barrier,initial.barrier),"recovery acquisition differs");
 for(const [i,phase] of ["guard-removed","application-lock-removed"].entries())check(same(JSON.parse(rows[i+1]),{schema:RECOVERY_SCHEMA,phase,operationId:scope.operationId,recoveryIntentRef:intentRef}),"recovery progress linkage differs");
}

/** Immutable /1 recipe: field/list ordering and serialization are historical
 * authority. Never change this recipe; add a versioned builder for new shapes.
 * Call only with a freshly validated completed history. Readers below remain
 * read-only; this packet binds every immutable artifact the validator used. */
export async function applicationRecoveryAuthority(proofs:TaskApplicationReadProofs,h:any,io:TaskApplicationReadIO=liveTaskApplicationReadIO):Promise<{base:RecoveryPlanInput;scope:RecoveryScope}> {
 const {intent,result,postimage,terminalObjectState,verification}=h,{manifest}=intent,cp=intent.checkpoint;
 check(cp&&terminalObjectState&&verification,"terminal recovery checkpoint unavailable");
 const {recoveryCompatibility}=await import("./taskApplicationRecoveryNative.ts");
 const compatibility=recoveryCompatibility(cp),input={operationId:result.operationId,repository:manifest.target.repository,
  gitDirectory:manifest.target.gitDirectory,commonDirectory:manifest.target.commonDirectory,stateRoot:intent.root,gitPins:intent.gitPins,files:intent.files};
 const ready=await proofs.readTaskApplicationReceiptById(recoveryPhaseId("application",result.operationId,"native-ready"));
 check(ready&&ready.evidenceRef===intent.receipt.data.nativeReadyRef,"original ready signature missing");
 const bundle=json(await readRecoveryArtifact(intent.root,intent.receipt.data.bundleRef,undefined,10_000_000,io));
 const artifacts=[intent.receipt.data.manifestRef,intent.receipt.data.bundleRef,intent.originalObjectStateRef,ready.receipt.data.checkpointRef,
  result.data.journalRef,result.data.verificationRef,result.data.postimageRef,postimage.objectStateRef,
  ...bundle.files.flatMap((f:any)=>[f.beforeRef,f.afterRef]),...bundle.gitPins.map((p:any)=>p.reference),...verification.checks.map((c:any)=>c.exitRef)].filter((r:any):r is string=>typeof r==="string");
 const scope:RecoveryScope={kind:"application",root:intent.root,runId:manifest.runId,operationId:result.operationId,configSha256:manifest.configSha256,bindingHash:manifest.bindingHash,resultRef:h.signed.evidenceRef};
 return {scope,base:{authoritySchema:"negi-task-application-recovery-authority/1",compatibility,kind:"application",input,undo:null,originalPacket:JSON.stringify({schema:cp.nativeSchema,...input}),checkpoint:cp,
  nativeReadyRef:ready.evidenceRef,intentRef:intent.evidenceRef,resultRef:scope.resultRef,outcome:result.data.outcome,journalRef:result.data.journalRef,
  objectStateRef:postimage.objectStateRef,postimageRef:result.data.postimageRef,state:terminalObjectState,postimage,quarantine:null,artifacts:[...new Set(artifacts)]}};
}
export async function undoRecoveryAuthority(proofs:TaskApplicationReadProofs,h:any,input:RecoveryPlanInput["input"],undo:NonNullable<RecoveryPlanInput["undo"]>,io:TaskApplicationReadIO=liveTaskApplicationReadIO):Promise<{base:RecoveryPlanInput;scope:RecoveryScope}> {
 const cp=h.checkpoint,{manifest}=h.history.intent,original=await applicationRecoveryAuthority(proofs,h.history,io);
 check(cp,"undo recovery checkpoint unavailable");const {recoveryCompatibility}=await import("./taskApplicationRecoveryNative.ts");
 const compatibility=recoveryCompatibility(cp),ready=await proofs.readTaskApplicationUndoReceiptById(recoveryPhaseId("undo",input.operationId,"native-ready"));
 check(ready&&ready.evidenceRef===h.plan.nativeReadyRef,"undo ready signature missing");
 const data=h.result.receipt.data,scope:RecoveryScope={kind:"undo",root:h.root,runId:manifest.runId,operationId:input.operationId,
  configSha256:manifest.configSha256,bindingHash:manifest.bindingHash,resultRef:h.result.evidenceRef};
 const artifacts=[...original.base.artifacts,h.intent.receipt.data.planRef,h.plan.originalObjectStateRef,ready.receipt.data.checkpointRef,
  data.journalRef,data.objectStateRef,data.postimageRef,data.quarantineRef];
 const released=h.history.released.receipt.data;
 if(released.nativeFinishRef){const finish=await proofs.readTaskApplicationReceiptById(recoveryPhaseId("application",input.operationId,"native-finish"));check(finish&&finish.evidenceRef===released.nativeFinishRef,"original native finish missing");artifacts.push(finish.receipt.data.completionRef)}
 else if(released.nativeRecoveryFinishRef){const finish=await requireRecoveryRelease(proofs,original.scope,original.base,released.nativeRecoveryFinishRef,released.recoveryReleaseRef,io);
  artifacts.push(finish.finished.intent.receipt.data.planRef,finish.finished.intent.receipt.data.readyRef,finish.finished.receipt.data.completionRef,released.recoveryReleaseRef,
   join(h.history.intent.root,"native-recovery.journal.jsonl")+"#sha256="+JSON.parse(finish.completion.finishedFrame).progressSha256)}
 else throw Error("Native recovery: original native release unsupported");
 return {scope,base:{authoritySchema:"negi-task-application-recovery-authority/1",compatibility,kind:"undo",input,undo,originalPacket:JSON.stringify({schema:cp.nativeSchema,...input,...undo}),checkpoint:cp,
  nativeReadyRef:ready.evidenceRef,intentRef:h.intent.evidenceRef,resultRef:scope.resultRef,outcome:"rolled_back",journalRef:data.journalRef,objectStateRef:data.objectStateRef,
  postimageRef:data.postimageRef,state:h.state,postimage:h.postimage,quarantine:h.quarantine,artifacts:[...new Set(artifacts)]}};
}
export async function requireRecoveryFinish(proofs:TaskApplicationReadProofs,scope:RecoveryScope,expected:RecoveryPlanInput,evidenceRef?:string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
 const intent=await requireRecoveryIntent(proofs,scope,expected,io),finished=await readRecoveryReceipt(proofs,scope,"native-recovery-finish");
 assertScope(finished?.receipt,scope,"native-recovery-finish");check(finished&&(evidenceRef===undefined||finished.evidenceRef===evidenceRef)&&finished.receipt.data.recoveryIntentRef===intent.evidenceRef,"signed recovery finish unavailable");
 const completion:RecoveryCompletion=await completionArtifact(scope,finished.receipt.data.completionRef,io);
 check(completion.mode==="cleanup"||completion.mode==="resume-cleanup"||completion.mode==="observe-cleanup","cleanup observation mode differs");
 if(completion.mode==="cleanup")check(completion.readyFrame===intent.readyFrame,"completion differs from signed cleanup ready");
 const packet=recoveryPacket(expected,completion.mode,completion.mode==="cleanup"?null:{intentRef:intent.evidenceRef,ready:intent.ready,cleanupFinishRef:null});
 validateRecoveryCompletion(completion,packet,intent.plan.sources,intent.evidenceRef);
 const finishedFrame=JSON.parse(completion.finishedFrame);
 if(finishedFrame.schema==="negi-task-application-native-recovery-finish/2")await requireRecoveryAuthorization(proofs,scope,packet,completion.readyFrame,finishedFrame.authorizationRef,intent.evidenceRef,io);
 await validateProgress(scope,intent.ready,intent.evidenceRef,completion,io);
 return {...finished,intent,completion};
}
export async function requireRecoveryRelease(proofs:TaskApplicationReadProofs,scope:RecoveryScope,expected:RecoveryPlanInput,finishRef:string,releaseRef:string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
 const finished=await requireRecoveryFinish(proofs,scope,expected,finishRef,io),completion:RecoveryCompletion=await completionArtifact(scope,releaseRef,io);
 const packet=recoveryPacket(expected,"barrier-release",{intentRef:finished.intent.evidenceRef,ready:finished.intent.ready,cleanupFinishRef:finished.evidenceRef});
 validateRecoveryCompletion(completion,packet,finished.intent.plan.sources,finished.intent.evidenceRef);
 const frame=JSON.parse(completion.finishedFrame);
 if(frame.schema==="negi-task-application-native-recovery-finish/2")await requireRecoveryAuthorization(proofs,scope,packet,completion.readyFrame,frame.authorizationRef,finished.intent.evidenceRef,io);
 await validateProgress(scope,finished.intent.ready,finished.intent.evidenceRef,completion,io);
 return {finished,completion};
}

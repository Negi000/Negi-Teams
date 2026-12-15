// Fixed terminal recovery capability. Never replays a writer/check/provider.
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {lstat,readFile,realpath} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {isAbsolute,join,resolve} from "node:path";
import {masterStorageChildEnv} from "./masterStorageGuard.ts";
import {canonicalTaskBindingHash,canonicalTaskBindingJson} from "./taskModelBinding.ts";
import type {RecoveryPhaseEvidence} from "./taskApplicationAuthorityReads.ts";
import {TASK_APPLICATION_NATIVE_HELPER_SHA256,TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256,
 TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256,TASK_APPLICATION_NATIVE_LEGACY_UNDO_HELPER_SHA256,
 type TaskApplicationNativeCheckpoint,type TaskApplicationNativeInput,type TaskApplicationNativeUndoData} from "./taskApplicationNative.ts";
import type {TaskApplicationObjectState} from "./taskApplicationObjectEvidence.ts";

export const RECOVERY_SCHEMA="negi-task-application-native-recovery/1" as const;
export const RECOVERY_HELPER_SHA256="6b3947f6ce4f8daf0c4c3207595801dfbfd6797f7f743b471e55eed1b37b6924";
export const recoveryHash=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");
export type RecoveryMode="cleanup"|"resume-cleanup"|"observe-cleanup"|"barrier-release";
export interface RecoveryPin {path:string;identity:{dev:string;ino:string};sha256:string}
export interface RecoveryReady {
 schema:typeof RECOVERY_SCHEMA|"negi-task-application-native-recovery-ready/2";phase:"ready";operationId:string;packetSha256:string;mode:RecoveryMode;
 original:Array<{pid:number;startToken:string;state:"absent"|"terminated"|"reused";observedStartToken:string|null}>;
 controller:{pid:number;startToken:string};helper:{pid:number;startToken:string};barrier:RecoveryPin|null;progress:RecoveryPin;
 authorization?:RecoveryAuthorization;
}
export interface RecoveryPlanInput {
 authoritySchema:"negi-task-application-recovery-authority/1";
 compatibility:"object-evidence/1";kind:"application"|"undo";input:TaskApplicationNativeInput;undo:TaskApplicationNativeUndoData|null;
 originalPacket:string;checkpoint:TaskApplicationNativeCheckpoint;nativeReadyRef:string;intentRef:string;resultRef:string;
 outcome:"applied"|"rolled_back";journalRef:string;objectStateRef:string;postimageRef:string;state:TaskApplicationObjectState;
 postimage:any;quarantine:any;artifacts:string[];
}
export interface RecoveryPacket extends RecoveryPlanInput {schema:typeof RECOVERY_SCHEMA;mode:RecoveryMode;
 recovery:{intentRef:string;ready:RecoveryReady;cleanupFinishRef:string|null}|null}
export interface RecoveryCompletion {
 schema:"negi-task-application-recovery-completion/1";mode:RecoveryMode;packetSha256:string;
 sources:{ownerSha256:string;applicationSha256:string;recoverySha256:string};readyFrame:string;finishedFrame:string;
 stdoutSha256:string;stdoutBytes:number;childPid:number;exitCode:0;
}
// Native packet bytes occur once. The historical signed plan stores this hash,
// while the server reconstructs the exact packet from immutable artifact refs.
export function serializeRecoveryPacket(packet:RecoveryPacket) {
 const {input:unusedInput,undo:unusedUndo,...wire}=packet;return JSON.stringify(wire);
}
export const recoverySources=()=>({ownerSha256:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,applicationSha256:TASK_APPLICATION_NATIVE_HELPER_SHA256,recoverySha256:RECOVERY_HELPER_SHA256});
// Reviewed immutable semantic entries. Updating the helper requires appending
// a reviewed source tuple; compatible entries may observe/resume one another.
const recoverySemantics=[{id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e",
 applicationSha256:"0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5",
 recoverySha256:"f16057b4e0a920ef1c3fbd4ef4bf6f9f1cb75ee76aa9075cdfd1fc0c7c698561"}},
 {id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e",
 applicationSha256:"0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5",
 recoverySha256:"f090b5e50e0d7a5c303aa62895f1df3f4d41c202c9108c04538724a8d15d7939"}} ,{id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e",
 applicationSha256:"0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5",
 recoverySha256:"610c70f17178ddb065582139645dc291f0c47074ce0c697a8f1fb2f9ae23d0c7"}} ,{id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e",
 applicationSha256:"0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5",
 recoverySha256:"64a548dd768d4b395dc3576dcafa9700f1f9a0f2bf0de7b2ae9780423bfedbfd"}},
 {id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7",
 applicationSha256:"0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5",
 recoverySha256:"ae2ebf71cba5613baf72cfd25d30a812c80ad7e403e9f5eae2490f29b3e23e6d"}},
 {id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7",
 applicationSha256:"6a0c34603e52694422e3427ca075cc2823847417661618376d6511026469c7ec",recoverySha256:"a27dd43e9a7e546e44d9b590ab231256dddacb52e632cfe017befb83fbb45f7e"}},
 {id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7",
 applicationSha256:"6c6060c60b813c4ea88f609e0bee97ee19110430cc12f0bb8062a1f35669861e",recoverySha256:"2b6a964c1294c4fc199ebbc97e98a083b507fdfbb8a701f3edaccdacc615b444"}},
 {id:"terminal-cleanup/1",schema:RECOVERY_SCHEMA,sources:{
 ownerSha256:"d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7",
 applicationSha256:"d6a4c238d81fcb2b56c7f4e1dfb2709db183652c82a4266e2b48709b7a00765d",recoverySha256:"6b3947f6ce4f8daf0c4c3207595801dfbfd6797f7f743b471e55eed1b37b6924"}}] as const;
export function recoverySemanticId(sources:RecoveryCompletion["sources"]) {
 const entry=recoverySemantics.find(e=>e.schema===RECOVERY_SCHEMA&&Object.entries(e.sources).every(([key,value])=>sources[key as keyof typeof sources]===value));
 recoveryCheck(entry,"recovery helper semantics unsupported");return entry.id;
}
export function recoveryCheck(v:unknown,why:string):asserts v {if(!v)throw Error("Native recovery: "+why)}
export const recoveryFields=(v:any,keys:string[])=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join()===keys.slice().sort().join();
const token=(v:any)=>typeof v==="string"&&/^[1-9][0-9]{0,29}$/.test(v);
const sha=(v:any)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export function recoveryCompatibility(cp:TaskApplicationNativeCheckpoint) {
 // Immutable reviewed tuple. Append a reviewed entry when semantics change;
 // never execute an arbitrary historical writer source during recovery.
 const owners=[TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256,TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256];
 const tuples=[
  ...owners.map(owner=>({owner,application:TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256,undo:TASK_APPLICATION_NATIVE_LEGACY_UNDO_HELPER_SHA256})),
  {owner:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,application:"6a0c34603e52694422e3427ca075cc2823847417661618376d6511026469c7ec",undo:"cdb6fe0b8c9b06495f97d948b30ff7bc2c4d42011e905717dd97b35f6a554e4f"},
  {owner:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,application:"6c6060c60b813c4ea88f609e0bee97ee19110430cc12f0bb8062a1f35669861e",undo:"e5f113e64627a529a9de606a00fa6ac484223833c0d85b4766646bd223fecfbf"},
  {owner:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,application:"d6a4c238d81fcb2b56c7f4e1dfb2709db183652c82a4266e2b48709b7a00765d",undo:"e5f113e64627a529a9de606a00fa6ac484223833c0d85b4766646bd223fecfbf"},
 ];
 recoveryCheck(tuples.some(({owner,application,undo})=>cp.sources.ownerSha256===owner&&cp.sources.applicationSha256===application&&
  (cp.nativeSchema==="negi-task-application-native/3"&&cp.sources.undoSha256===null||
   cp.nativeSchema==="negi-task-application-undo-native/2"&&cp.sources.undoSha256===undo)),"writer semantics unsupported");
 return "object-evidence/1" as const;
}
export function validateRecoveryReady(value:any,packet:RecoveryPacket):asserts value is RecoveryReady {
 const old=JSON.parse(packet.checkpoint.readyFrame),op=packet.input.operationId;
 const authorized=value?.schema==="negi-task-application-native-recovery-ready/2";
 recoveryCheck(recoveryFields(value,["schema","phase","operationId","packetSha256","mode","original","controller","helper","barrier","progress",...(authorized?["authorization"]:[])])&&(value.schema===RECOVERY_SCHEMA||authorized)&&value.phase==="ready"&&value.operationId===op&&value.mode===packet.mode&&value.packetSha256===recoveryHash(serializeRecoveryPacket(packet)),"ready identity differs");
 if(authorized) {
  recoveryCheck(recoveryFields(value.authorization,["schema","previewSha256","inspection"])&&value.authorization.schema==="negi-task-application-recovery-authorization/1"&&sha(value.authorization.previewSha256),"ready authorization differs");
  validateRecoveryInspection(value.authorization.inspection,packet);
 }
 for(const process of [value.controller,value.helper])recoveryCheck(recoveryFields(process,["pid","startToken"])&&Number.isSafeInteger(process.pid)&&process.pid>0&&token(process.startToken),"ready process invalid");
 recoveryCheck(value.helper.pid!==value.controller.pid&&Array.isArray(value.original)&&value.original.length===2,"ready process linkage differs");
 for(const [i,expected] of [{pid:old.lease.pid,startToken:old.lease.startToken},old.helper].entries()) {
  const actual=value.original[i];recoveryCheck(recoveryFields(actual,["pid","startToken","state","observedStartToken"])&&actual.pid===expected.pid&&actual.startToken===expected.startToken&&
   (actual.state==="absent"&&actual.observedStartToken===null||actual.state==="terminated"&&actual.observedStartToken===expected.startToken||actual.state==="reused"&&token(actual.observedStartToken)&&actual.observedStartToken!==expected.startToken),"original process death differs");
 }
 for(const [kind,pin,path] of [["barrier",value.barrier,join(packet.input.commonDirectory,`negi-task-application-recovery-${op}.lock`)],["progress",value.progress,join(packet.input.stateRoot,"native-recovery.journal.jsonl")]] as const) {
  if(kind==="barrier"&&pin===null){recoveryCheck(packet.mode==="barrier-release","cleanup barrier missing");continue}
  recoveryCheck(recoveryFields(pin,["path","identity","sha256"])&&pin.path===path&&recoveryFields(pin.identity,["dev","ino"])&&Object.values(pin.identity).every(v=>typeof v==="string"&&/^(?:0|[1-9][0-9]{0,20})$/.test(v))&&sha(pin.sha256),"ready protection differs");
 }
}
async function snapshot(leaf:string,fingerprint:string,limit:number) {
 let path=fileURLToPath(new URL("../../../scripts/"+leaf,import.meta.url));
 try{await lstat(path)}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;path=fileURLToPath(new URL("../../../../scripts/"+leaf,import.meta.url))}
 const stat=await lstat(path);recoveryCheck(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<limit,"source unsafe");
 const source=(await readFile(path,"utf8")).replace(/\r\n/g,"\n");recoveryCheck(recoveryHash(source)===fingerprint,"source fingerprint differs");
 return {filename:path,source,sha256:fingerprint};
}
const bootstrap=String.raw`import json,sys,types,hashlib
def module(name,inherited=None):
 raw=sys.stdin.buffer.readline(300001)
 if not raw.endswith(b"\n") or len(raw)>300000: raise ValueError("source bound")
 row=json.loads(raw)
 if not isinstance(row,dict) or set(row)!={"filename","source","sha256"} or hashlib.sha256(row["source"].encode()).hexdigest()!=row["sha256"]: raise ValueError("source hash")
 value=types.ModuleType(name);value.__file__=row["filename"];sys.modules[name]=value
 if inherited:
  for key,item in inherited.__dict__.items():
   if key not in ("__name__","__file__","__package__","__spec__"):value.__dict__[key]=item
 exec(compile(row["source"],row["filename"],"exec"),value.__dict__,value.__dict__)
 value.__sourceSha256=row["sha256"]
 return value
owner=module("recovery_owner_snapshot")
application=module("recovery_application_snapshot",owner)
recovery=module("recovery_terminal_snapshot",application)
recovery.AUTHORIZED_SOURCE_TUPLE={"ownerSha256":owner.__sourceSha256,"applicationSha256":application.__sourceSha256,"recoverySha256":recovery.__sourceSha256}
raise SystemExit(recovery.main())
`;
export async function withTaskApplicationRecoveryNative(packet:RecoveryPacket,
 authorize:(ready:RecoveryReady,rawFrame:string)=>Promise<string|{recoveryIntentRef:string;authorizationRef?:string;phaseEvidence?:RecoveryPhaseEvidence}>,authorization?:RecoveryAuthorization,phaseEvidence?:RecoveryPhaseEvidence):Promise<RecoveryCompletion> {
 recoveryCheck(process.platform==="win32","Windows required");recoveryCompatibility(packet.checkpoint);
 if(authorization){validateRecoveryInspection(authorization.inspection,packet);recoveryCheck(canonicalTaskBindingJson(authorization.inspection.sources)===canonicalTaskBindingJson(recoverySources()),"live authorization sources differ")}
 for(const path of [packet.input.repository,packet.input.gitDirectory,packet.input.commonDirectory,packet.input.stateRoot]) {
  const stat=await lstat(path);recoveryCheck(isAbsolute(path)&&resolve(path)===path&&stat.isDirectory()&&!stat.isSymbolicLink()&&resolve(await realpath(path))===path,"root unsafe");
 }
 const sources=await Promise.all([snapshot("negi_task_owner_lifecycle.py",TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,100_000),snapshot("negi_task_application.py",TASK_APPLICATION_NATIVE_HELPER_SHA256,110_000),snapshot("negi_task_application_recover.py",RECOVERY_HELPER_SHA256,50_000)]);
 const body=serializeRecoveryPacket(packet)+"\n",sourceRows=sources.map(s=>JSON.stringify(s)+"\n").join("");
 // Original protocol <=48MB, plus JSON escaping and bounded terminal evidence.
 recoveryCheck(Buffer.byteLength(packet.originalPacket)<=48_000_000&&Buffer.byteLength(body)<=64_000_000&&Buffer.byteLength(sourceRows)<800_000,"input bound exceeded");
 const child=spawn("python",["-I","-B","-c",bootstrap],{stdio:["pipe","pipe","pipe"],windowsHide:true,env:masterStorageChildEnv(process.env)});
 let buffer=Buffer.alloc(0),fatal:Error|null=null,closed=false,size=0;const digest=createHash("sha256"),lines:Buffer[]=[];
 const waiting:Array<{resolve:(b:Buffer)=>void;reject:(e:Error)=>void}>=[];
 const fail=(e:Error)=>{fatal??=e;for(const w of waiting.splice(0))w.reject(e)};
 child.stdout.on("data",chunk=>{const bytes=Buffer.from(chunk);digest.update(bytes);size+=bytes.length;if(size>128_000){fail(Error("recovery output bound"));return}buffer=Buffer.concat([buffer,bytes]);
  for(;;){const end=buffer.indexOf(10);if(end<0)break;const line=buffer.subarray(0,end+1);buffer=buffer.subarray(end+1);const w=waiting.shift();if(w)w.resolve(line);else lines.push(line)}});
 let stderr=Buffer.alloc(0);
 child.stdout.on("error",fail);child.stdin.on("error",fail);child.stderr.on("data",chunk=>{if(stderr.length<8_000)stderr=Buffer.concat([stderr,Buffer.from(chunk)]).subarray(0,8_000)});
 const exited=new Promise<number|null>((res,rej)=>{child.once("error",e=>{fail(e);rej(e)});child.once("close",code=>{closed=true;const diagnostic=stderr.toString("utf8").trim();for(const w of waiting.splice(0))w.reject(Error("recovery helper closed"+(/^[A-Za-z0-9 :._-]{1,240}$/.test(diagnostic)?": "+diagnostic:"")));res(code)})});void exited.catch(()=>{});
 const next=()=>fatal?Promise.reject(fatal):lines.length?Promise.resolve(lines.shift()!):closed?Promise.reject(Error("recovery helper closed")):new Promise<Buffer>((res,rej)=>waiting.push({resolve:res,reject:rej}));
 const parse=(b:Buffer)=>{const text=new TextDecoder("utf-8",{fatal:true}).decode(b);recoveryCheck(Buffer.from(text).equals(b)&&text.endsWith("\n")&&text.indexOf("\n")===text.length-1,"frame encoding differs");return {text,value:JSON.parse(text)}};
 const write=(s:string)=>new Promise<void>((res,rej)=>child.stdin.write(s,e=>e?rej(e):res()));
 let authorized=false;
 const timer=setTimeout(()=>{if(!authorized){fail(Error("recovery acquisition deadline"));child.kill()}},60_000);
 try {
  if(phaseEvidence)validatePhaseEvidence(phaseEvidence);
  await write(sourceRows+JSON.stringify({schema:phaseEvidence?"negi-task-application-recovery-control/2":"negi-task-application-recovery-control/1",inspection:false,authorization:authorization??null,...(phaseEvidence?{phaseEvidence}:{})})+"\n"+body);const ready=parse(await next());validateRecoveryReady(ready.value,packet);
  recoveryCheck(canonicalTaskBindingJson(ready.value.authorization??null)===canonicalTaskBindingJson(authorization??null),"ready human authorization differs");
  recoveryCheck(ready.value.controller.pid===process.pid&&ready.value.helper.pid===child.pid,"direct processes differ");
  // The deadline covers acquisition only. Ready already owns durable pins;
  // slow signing/revalidation must not kill it into an unsigned orphan.
  clearTimeout(timer);
  const approval=await authorize(ready.value,ready.text),ref=typeof approval==="string"?approval:approval.recoveryIntentRef,prefix=packet.kind==="undo"?"task-application-undo:":"task-application:";
  recoveryCheck(new RegExp("^"+prefix+"[a-f0-9-]{36}#sha256=[a-f0-9]{64}$").test(ref),"release authority invalid");
  const authorizationRef=typeof approval==="string"?null:approval.authorizationRef??null;
  recoveryCheck(authorization?typeof authorizationRef==="string"&&new RegExp("^"+prefix+"[a-f0-9-]{36}#sha256=[a-f0-9]{64}$").test(authorizationRef):authorizationRef===null,"signed authorization differs");
  const releaseEvidence=typeof approval==="string"?undefined:approval.phaseEvidence;
  if(phaseEvidence){recoveryCheck(releaseEvidence&&releaseEvidence.proofRoot===phaseEvidence.proofRoot&&phaseEvidence.files.every(ref=>releaseEvidence.files.includes(ref)),"release evidence differs");validatePhaseEvidence(releaseEvidence);}
  else recoveryCheck(releaseEvidence===undefined,"unversioned release evidence");
  // Delivery may succeed even if write/stream observation fails. Never kill a
  // helper after entering this boundary: it may be between durable deletions.
  authorized=true;clearTimeout(timer);
  await write(JSON.stringify({schema:RECOVERY_SCHEMA,action:"release",readyFrameSha256:recoveryHash(ready.text),recoveryIntentRef:ref,...(authorization?{authorizationRef}:{}),...(phaseEvidence?{phaseEvidence:releaseEvidence}:{})})+"\n");child.stdin.end();
  const finished=parse(await next());recoveryCheck(recoveryFields(finished.value,["schema","phase","operationId","packetSha256","readyFrameSha256","recoveryIntentRef","mode","progressSha256",...(authorization?["authorizationRef"]:[])])&&finished.value.schema===(authorization?"negi-task-application-native-recovery-finish/2":RECOVERY_SCHEMA)&&(!authorization||finished.value.authorizationRef===authorizationRef)&&finished.value.phase==="finished"&&finished.value.operationId===packet.input.operationId&&finished.value.packetSha256===ready.value.packetSha256&&finished.value.readyFrameSha256===recoveryHash(ready.text)&&finished.value.recoveryIntentRef===ref&&finished.value.mode===packet.mode&&sha(finished.value.progressSha256),"finish differs");
  recoveryCheck(await exited===0&&!fatal&&buffer.length===0&&lines.length===0,"actual recovery exit/output unconfirmed");
  return {schema:"negi-task-application-recovery-completion/1",mode:packet.mode,packetSha256:ready.value.packetSha256,sources:recoverySources(),readyFrame:ready.text,finishedFrame:finished.text,stdoutSha256:digest.digest("hex"),stdoutBytes:size,childPid:child.pid!,exitCode:0};
 }finally{clearTimeout(timer);child.stdin.end();if(!authorized&&child.exitCode===null&&child.signalCode===null)child.kill();await exited.catch(()=>{})}
}

export const RECOVERY_INSPECTION_SCHEMA="negi-task-application-recovery-inspection/1" as const;
export interface RecoveryInspection {
 schema:typeof RECOVERY_INSPECTION_SCHEMA;operationId:string;mode:RecoveryMode;packetSha256:string;captureSha256:string;
 sources:RecoveryCompletion["sources"];
}
export interface RecoveryAuthorization {schema:"negi-task-application-recovery-authorization/1";previewSha256:string;inspection:RecoveryInspection}
function validatePhaseEvidence(value:RecoveryPhaseEvidence) {
 recoveryCheck(recoveryFields(value,["proofRoot","files"])&&isAbsolute(value.proofRoot)&&resolve(value.proofRoot)===value.proofRoot&&Array.isArray(value.files)&&value.files.length>0&&value.files.length<=512&&
  value.files.every(ref=>typeof ref==="string"&&ref.length<8192&&/^.+#sha256=[a-f0-9]{64}$/.test(ref))&&new Set(value.files.map(ref=>ref.toLowerCase())).size===value.files.length&&Buffer.byteLength(JSON.stringify(value))<4_000_000,"phase evidence invalid");
}
export const recoveryInspectionPreviewHash=(identity:{runId:string;configSha256:string;bindingHash:string},operationId:string,kind:"application"|"undo",inspection:RecoveryInspection)=>
 canonicalTaskBindingHash({schema:"negi-task-application-terminal-recovery-preview/1",runId:identity.runId,configSha256:identity.configSha256,bindingHash:identity.bindingHash,operationId,kind,inspection});
export function validateRecoveryInspection(value:any,packet:RecoveryPacket):asserts value is RecoveryInspection {
 recoveryCheck(recoveryFields(value,["schema","operationId","mode","packetSha256","captureSha256","sources"])&&value.schema===RECOVERY_INSPECTION_SCHEMA&&value.operationId===packet.input.operationId&&value.mode===packet.mode&&value.packetSha256===recoveryHash(serializeRecoveryPacket(packet))&&sha(value.captureSha256)&&recoveryFields(value.sources,["ownerSha256","applicationSha256","recoverySha256"]),"inspection binding differs");
 recoverySemanticId(value.sources);
}
/** Read-only native pins expire at actual helper exit. No plan, barrier,
 * progress, guard deletion or signed publication is created by this path. */
export async function withTaskApplicationRecoveryInspection(packet:RecoveryPacket,
 inspect:()=>Promise<void>,phaseEvidence?:RecoveryPhaseEvidence):Promise<RecoveryInspection> {
 recoveryCheck(process.platform==="win32","Windows required");recoveryCompatibility(packet.checkpoint);recoverySemanticId(recoverySources());
 for(const path of [packet.input.repository,packet.input.gitDirectory,packet.input.commonDirectory,packet.input.stateRoot]) {
  const stat=await lstat(path);recoveryCheck(isAbsolute(path)&&resolve(path)===path&&stat.isDirectory()&&!stat.isSymbolicLink()&&resolve(await realpath(path))===path,"root unsafe");
 }
 const sources=await Promise.all([snapshot("negi_task_owner_lifecycle.py",TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,100_000),snapshot("negi_task_application.py",TASK_APPLICATION_NATIVE_HELPER_SHA256,110_000),snapshot("negi_task_application_recover.py",RECOVERY_HELPER_SHA256,50_000)]);
 const body=serializeRecoveryPacket(packet)+"\n",sourceRows=sources.map(s=>JSON.stringify(s)+"\n").join("");
 recoveryCheck(Buffer.byteLength(packet.originalPacket)<=48_000_000&&Buffer.byteLength(body)<=64_000_000&&Buffer.byteLength(sourceRows)<800_000,"input bound exceeded");
 const child=spawn("python",["-I","-B","-c",bootstrap],{stdio:["pipe","pipe","pipe"],windowsHide:true,env:masterStorageChildEnv(process.env)});
 let output=Buffer.alloc(0),pending=Buffer.alloc(0),fatal:Error|null=null,closed=false;const rows:Buffer[]=[];
 const waiters:Array<{resolve:(b:Buffer)=>void;reject:(e:Error)=>void}>=[];
 const fail=(e:Error)=>{fatal??=e;for(const w of waiters.splice(0))w.reject(e)};
 child.stdout.on("data",chunk=>{const bytes=Buffer.from(chunk);if(output.length+bytes.length>64_000){fail(Error("inspection output bound"));return}output=Buffer.concat([output,bytes]);pending=Buffer.concat([pending,bytes]);
  for(;;){const end=pending.indexOf(10);if(end<0)break;const row=pending.subarray(0,end+1);pending=pending.subarray(end+1);const w=waiters.shift();if(w)w.resolve(row);else rows.push(row)}});
 child.stdin.on("error",fail);child.stdout.on("error",fail);child.stderr.on("data",()=>{});
 const exited=new Promise<number|null>((resolveExit,rejectExit)=>{child.once("error",e=>{fail(e);rejectExit(e)});child.once("close",code=>{closed=true;for(const w of waiters.splice(0))w.reject(Error("inspection helper closed"));resolveExit(code)})});void exited.catch(()=>{});
 const next=()=>fatal?Promise.reject(fatal):rows.length?Promise.resolve(rows.shift()!):closed?Promise.reject(Error("inspection helper closed")):new Promise<Buffer>((resolveRow,reject)=>waiters.push({resolve:resolveRow,reject}));
 const parse=(raw:Buffer)=>{const text=new TextDecoder("utf-8",{fatal:true}).decode(raw);recoveryCheck(Buffer.from(text).equals(raw)&&text.endsWith("\n")&&text.indexOf("\n")===text.length-1,"inspection frame invalid");return JSON.parse(text)};
 const write=(value:string)=>new Promise<void>((resolveWrite,reject)=>child.stdin.write(value,e=>e?reject(e):resolveWrite()));
 const timer=setTimeout(()=>{fail(Error("inspection acquisition deadline"));child.kill()},60_000);
 try {
  if(phaseEvidence)validatePhaseEvidence(phaseEvidence);
  await write(sourceRows+JSON.stringify({schema:phaseEvidence?"negi-task-application-recovery-control/2":"negi-task-application-recovery-control/1",inspection:true,authorization:null,...(phaseEvidence?{phaseEvidence}:{})})+"\n"+body);
  const raw=await next(),ready=parse(raw),packetSha256=recoveryHash(serializeRecoveryPacket(packet));
  recoveryCheck(recoveryFields(ready,["schema","phase","operationId","mode","packetSha256","captureSha256","controller","helper"])&&ready.schema===RECOVERY_INSPECTION_SCHEMA&&ready.phase==="ready"&&ready.operationId===packet.input.operationId&&ready.mode===packet.mode&&ready.packetSha256===packetSha256&&sha(ready.captureSha256),"inspection identity differs");
  for(const p of [ready.controller,ready.helper])recoveryCheck(recoveryFields(p,["pid","startToken"])&&Number.isSafeInteger(p.pid)&&p.pid>0&&token(p.startToken),"inspection process invalid");
  recoveryCheck(ready.controller.pid===process.pid&&ready.helper.pid===child.pid&&ready.helper.pid!==ready.controller.pid,"inspection direct process differs");
  clearTimeout(timer);await inspect();
  await write(JSON.stringify({schema:RECOVERY_INSPECTION_SCHEMA,action:"finish-inspection",readyFrameSha256:recoveryHash(raw)})+"\n");child.stdin.end();
  const finished=parse(await next());
  recoveryCheck(recoveryFields(finished,["schema","phase","operationId","mode","packetSha256","captureSha256","readyFrameSha256"])&&finished.schema===RECOVERY_INSPECTION_SCHEMA&&finished.phase==="finished"&&finished.operationId===ready.operationId&&finished.mode===ready.mode&&finished.packetSha256===packetSha256&&finished.captureSha256===ready.captureSha256&&finished.readyFrameSha256===recoveryHash(raw),"inspection finish differs");
  recoveryCheck(await exited===0&&!fatal&&pending.length===0&&rows.length===0,"inspection actual exit unconfirmed");
  return {schema:RECOVERY_INSPECTION_SCHEMA,operationId:ready.operationId,mode:ready.mode,packetSha256,captureSha256:ready.captureSha256,sources:recoverySources()};
 } finally {clearTimeout(timer);child.stdin.end();if(child.exitCode===null&&child.signalCode===null)child.kill();await exited.catch(()=>{})}
}

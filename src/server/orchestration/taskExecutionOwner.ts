// Durable ownership for the normal Task runner, outside model writable roots.
// A terminal provider turn alone does not prove the host's verification has ended.
import { randomUUID, createHash } from "node:crypto";
import { lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { captureWindowsProcessRecoveryIdentity, isWindowsProcessProbeIdentity, readProcessTreeExitEvidence, isProcessTreeIdentity, matchesProcessTreeReceipt, type ProcessTreeIdentity, type ProcessTreeReceipt, type WindowsProcessProbeIdentity } from "../master/windowsProcessTree.ts";

interface LegacyOwner { schema:"negi-task-execution-owner/1"; id:string; runId:string; configSha256:string;
  claimKey:string; pid:number; at:string }
export interface VersionedTaskExecutionIdentity {
  runId:string;
  configSha256:string;
  bindingHash:string;
  claimKey:string;
  attemptId:string;
  intentId:string;
}
export interface WindowsTaskOwnerProcessIdentity { platform:"windows"; pid:number; startToken:string }
type VersionedOwner=VersionedTaskExecutionIdentity & {id:string;pid:number;at:string} &
  ({schema:"negi-task-execution-owner/2"}|{schema:"negi-task-execution-owner/3";processIdentity:WindowsTaskOwnerProcessIdentity;processProbe:WindowsProcessProbeIdentity});
export interface LocalTaskRevisionExecutionIdentity {
  runId:string; configSha256:string; bindingHash:string; revision:number;
  validationWorkId:string; claimKey:string; requestRef:string;
}
interface LocalRevisionOwner extends LocalTaskRevisionExecutionIdentity {
  schema:"negi-task-revision-owner/1"; id:string; pid:number; at:string;
}
type Owner=LegacyOwner|VersionedOwner|LocalRevisionOwner;
type ExecutionRole="astra"|"sol"|"luna"|`verification-${number}`;
export type VersionedExecutionRole="implementer"|`verification-${number}`;
type AnyExecutionRole=ExecutionRole|VersionedExecutionRole;
type ChildEvent={kind:"launch";role:AnyExecutionRole}|{kind:"started";role:AnyExecutionRole;pid:number;tree?:ProcessTreeIdentity}|{kind:"exited";role:AnyExecutionRole;pid:number;tree?:ProcessTreeReceipt};
type OwnerFileHandle=Awaited<ReturnType<typeof open>>;
interface FileIdentity {dev:string;ino:string;nlink:string;size:string;mtimeNs:string;ctimeNs:string;mode:string}
interface RootAncestorIdentity {path:string;resolved:string;dev:string;ino:string;mode:string}
interface RootIdentity {resolved:string;dev:string;ino:string;mode:string;ancestors:RootAncestorIdentity[]}
interface OwnerSnapshot {root:RootIdentity;ownerBytes:Buffer;guardBytes:Buffer;ownerFile:FileIdentity;guardFile:FileIdentity}
interface OwnerState {
  root:string; owner:Owner; guard:OwnerFileHandle; versioned:boolean; localRevision:boolean;
  queue:Promise<void>; closed:boolean;
  children:Map<string,{pid:number|null;exited:boolean;tree?:ProcessTreeIdentity;receipt?:ProcessTreeReceipt}>;
  snapshot:OwnerSnapshot;
}
export interface OriginalVersionedTaskExecutionOwnerContext {
  readonly diagnosticOnly:true;
  readonly directory:string;
  readonly identity:Readonly<VersionedTaskExecutionIdentity>;
}
export interface TaskExecutionOwnerView {
  status:"missing"|"live"|"finished"|"dead"|"unknown";
  ownerId:string|null; pid:number|null; childPids:number[]; sha256:string;
  guardPresent:boolean;
  /** Job membership only: WMI/services and other brokers are not covered. */
  jobExit?:"none"|"confirmed"|"unconfirmed";
}
const digest=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const legacyRole=/^(?:astra|sol|luna|verification-(?:[0-9]|10))$/;
const versionedRole=/^(?:implementer|verification-(?:[0-9]|10))$/;
const isLegacyRole=(value:unknown):value is ExecutionRole=>typeof value==="string"&&legacyRole.test(value);
const isVersionedRole=(value:unknown):value is VersionedExecutionRole=>typeof value==="string"&&versionedRole.test(value);
const isVerificationRole=(value:unknown)=>typeof value==="string"&&/^verification-(?:[0-9]|10)$/.test(value);
const identityHash=/^[0-9a-f]{64}$/;
const identityText=(value:unknown):value is string=>typeof value==="string"&&value.length>0&&value.length<=4096&&![...value].some(c=>c==="\0"||c==="\r"||c==="\n");
export function isWindowsTaskOwnerProcessIdentity(value:unknown,pid:number):value is WindowsTaskOwnerProcessIdentity{
  if(!value||typeof value!=="object"||Object.keys(value).sort().join()!=="pid,platform,startToken")return false;
  const v=value as WindowsTaskOwnerProcessIdentity;
  return v.platform==="windows"&&Number.isSafeInteger(v.pid)&&v.pid>0&&v.pid===pid&&typeof v.startToken==="string"&&
    /^[1-9][0-9]{0,19}$/.test(v.startToken)&&BigInt(v.startToken)<(1n<<64n);
}
const isVersionedIdentity=(value:unknown):value is VersionedTaskExecutionIdentity=>{
  if(!value||typeof value!=="object"||Object.keys(value).length!==6)return false;
  const v=value as Record<string,unknown>;
  return identityText(v.runId)&&identityHash.test(typeof v.configSha256==="string"?v.configSha256:"")&&
    identityHash.test(typeof v.bindingHash==="string"?v.bindingHash:"")&&identityText(v.claimKey)&&
    identityText(v.attemptId)&&identityText(v.intentId);
};
const isLocalRevisionIdentity=(value:unknown):value is LocalTaskRevisionExecutionIdentity=>{
  if(!value||typeof value!=="object"||Object.keys(value).length!==7)return false;
  const v=value as LocalTaskRevisionExecutionIdentity;
  return typeof v.runId==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(v.runId)&&
    [v.configSha256,v.bindingHash].every(s=>typeof s==="string"&&identityHash.test(s))&&
    Number.isSafeInteger(v.revision)&&v.revision>=1&&v.revision<=99&&typeof v.validationWorkId==="string"&&
    new RegExp(`^${v.runId.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}:local-revision-${v.revision}(?:-check-(?:[1-9]|[1-9][0-9]))?$`).test(v.validationWorkId)&&
    identityText(v.claimKey)&&typeof v.requestRef==="string"&&/^task-revision:[a-f0-9-]{36}#sha256=[a-f0-9]{64}$/.test(v.requestRef);
};
async function bytes(path:string,limit=32000){
  try{const s=await lstat(path,{bigint:true});if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1n||s.size>BigInt(limit))throw Error("Task owner record unsafe");
    const f=await open(path,"r"),same=(v:typeof s)=>v.dev===s.dev&&v.ino===s.ino&&v.size===s.size&&v.nlink===s.nlink&&v.mtimeNs===s.mtimeNs&&v.ctimeNs===s.ctimeNs;
    try{if(!same(await f.stat({bigint:true})))throw Error("Task owner record replaced");
      const b=await f.readFile();if(b.length>limit||!same(await f.stat({bigint:true}))||!same(await lstat(path,{bigint:true})))throw Error("Task owner record changed");return b
    }finally{await f.close()}}
  catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return null;throw e}
}
const dead=(pid:number)=>{try{process.kill(pid,0);return false}catch(e){return (e as NodeJS.ErrnoException).code==="ESRCH"}};
async function writeNew(path:string,value:unknown){const f=await open(path,"wx",0o600);try{await f.writeFile(JSON.stringify(value)+"\n");await f.sync()}finally{await f.close()}}

type StatLike={dev:bigint|number;ino:bigint|number;nlink:bigint|number;size:bigint|number;mtimeNs:bigint|number;ctimeNs:bigint|number;mode:bigint|number};
const fileIdentity=(stat:StatLike):FileIdentity=>({dev:String(stat.dev),ino:String(stat.ino),nlink:String(stat.nlink),size:String(stat.size),mtimeNs:String(stat.mtimeNs),ctimeNs:String(stat.ctimeNs),mode:String(stat.mode)});
const sameFileIdentity=(a:FileIdentity,b:FileIdentity)=>a.dev===b.dev&&a.ino===b.ino&&a.nlink===b.nlink&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.mode===b.mode;
const sameRootIdentity=(a:RootIdentity,b:RootIdentity)=>a.resolved===b.resolved&&a.dev===b.dev&&a.ino===b.ino&&a.mode===b.mode&&
  a.ancestors.length===b.ancestors.length&&a.ancestors.every((item,index)=>{const other=b.ancestors[index];return item.path===other.path&&item.resolved===other.resolved&&item.dev===other.dev&&item.ino===other.ino&&item.mode===other.mode});
async function readRootIdentity(root:string):Promise<RootIdentity>{
  const ancestors:RootAncestorIdentity[]=[];let current=root;
  while(true){
    const resolved=await realpath(current),stat=await lstat(current,{bigint:true});
    if(resolved!==current||!stat.isDirectory()||stat.isSymbolicLink())throw Error("Task execution owner root identity invalid");
    const identity=fileIdentity(stat);ancestors.push({path:current,resolved,dev:identity.dev,ino:identity.ino,mode:identity.mode});
    const parent=dirname(current);if(parent===current)break;current=parent;
  }
  const leaf=ancestors[0];return {resolved:leaf.resolved,dev:leaf.dev,ino:leaf.ino,mode:leaf.mode,ancestors};
}
async function readFileIdentity(path:string):Promise<FileIdentity>{
  const stat=await lstat(path,{bigint:true});
  if(!stat.isFile()||stat.isSymbolicLink()||String(stat.nlink)!=="1")throw Error("Task execution owner file identity invalid");
  return fileIdentity(stat);
}
async function captureOwnerSnapshot(root:string,owner:Owner,guard:OwnerFileHandle):Promise<OwnerSnapshot>{
  const ownerBytes=Buffer.from(JSON.stringify(owner)+"\n"),guardBytes=Buffer.from(JSON.stringify(owner)+"\n");
  const ownerPath=join(root,"execution-owner.json"),guardPath=join(root,"execution-guard.lock");
  const ownerFile=await readFileIdentity(ownerPath),guardFile=await readFileIdentity(guardPath);
  const guardHandle=fileIdentity(await guard.stat({bigint:true}));
  if(!sameFileIdentity(guardFile,guardHandle))throw Error("Task execution owner guard identity changed");
  const ownerRead=await bytes(ownerPath),guardRead=await bytes(guardPath);
  if(!ownerRead?.equals(ownerBytes)||!guardRead?.equals(guardBytes))throw Error("Task execution owner record bytes changed");
  return {root:await readRootIdentity(root),ownerBytes,guardBytes,ownerFile,guardFile};
}
async function assertOriginalFile(path:string,expected:Buffer,identity:FileIdentity,label:string){
  const before=await readFileIdentity(path);if(!sameFileIdentity(before,identity))throw Error(`Original task owner ${label} identity changed`);
  const current=await bytes(path);if(!current||!current.equals(expected))throw Error(`Original task owner ${label} bytes changed`);
  const after=await readFileIdentity(path);if(!sameFileIdentity(after,before)||!sameFileIdentity(after,identity))throw Error(`Original task owner ${label} changed during inspection`);
}

const ownerConstructorToken=Symbol("TaskExecutionOwner");
const originalOwnerSet=new WeakSet<TaskExecutionOwner>();
const originalOwnerStates=new WeakMap<TaskExecutionOwner,OwnerState>();

export class TaskExecutionOwner {
  readonly root:string;
  #state:OwnerState;
  private constructor(token:typeof ownerConstructorToken,root:string,owner:Owner,guard:OwnerFileHandle,versioned:boolean,localRevision:boolean,snapshot:OwnerSnapshot){
    if(token!==ownerConstructorToken)throw Error("Task execution owner constructor is private");
    this.root=root;
    const state:OwnerState={root,owner,guard,versioned,localRevision,queue:Promise.resolve(),closed:false,children:new Map(),snapshot};
    this.#state=state;originalOwnerStates.set(this,state);originalOwnerSet.add(this);Object.freeze(this);
  }
  static async acquire(directory:string,runId:string,configSha256:string,claimKey:string){
    if(!runId||!claimKey||! /^[0-9a-f]{64}$/.test(configSha256))throw Error("Task execution identity invalid");
    await mkdir(directory,{recursive:true});if((await lstat(directory)).isSymbolicLink())throw Error("Task execution root cannot be a link");
    const root=await realpath(directory),owner:Owner={schema:"negi-task-execution-owner/1",id:randomUUID(),runId,configSha256,claimKey,pid:process.pid,at:new Date().toISOString()};
    const guard=await open(join(root,"execution-guard.lock"),"wx",0o600);
    try{await guard.writeFile(JSON.stringify(owner)+"\n");await guard.sync();await writeNew(join(root,"execution-owner.json"),owner);const snapshot=await captureOwnerSnapshot(root,owner,guard);return new TaskExecutionOwner(ownerConstructorToken,root,owner,guard,false,false,snapshot)}
    catch(e){await guard.close();await unlink(join(root,"execution-guard.lock"));throw e}
  }
  static async acquireVersioned(directory:string,identity:VersionedTaskExecutionIdentity){
    return this.acquireVersionedOwner(directory,identity,false);
  }
  /** New V2 executions retain the actual Windows process creation token. Old
   * owner/2 records remain readable and are never promoted by PID inspection. */
  static async acquireRecoverableVersioned(directory:string,identity:VersionedTaskExecutionIdentity){
    return this.acquireVersionedOwner(directory,identity,true);
  }
  private static async acquireVersionedOwner(directory:string,identity:VersionedTaskExecutionIdentity,recoverable:boolean){
    if(!isVersionedIdentity(identity))throw Error("Versioned task execution identity invalid");
    const pinned=structuredClone(identity);
    await mkdir(directory,{recursive:true});if((await lstat(directory)).isSymbolicLink())throw Error("Task execution root cannot be a link");
    const root=await realpath(directory);
    const recoveryIdentity=recoverable?await captureWindowsProcessRecoveryIdentity(join(root,"process-trees")):null;
    const processIdentity=recoveryIdentity?.processIdentity;
    if(processIdentity&&!isWindowsTaskOwnerProcessIdentity(processIdentity,process.pid))throw Error("Task owner process identity differs");
    const owner:VersionedOwner={...pinned,id:randomUUID(),pid:process.pid,at:new Date().toISOString(),
      ...(recoveryIdentity?{schema:"negi-task-execution-owner/3" as const,...recoveryIdentity}:{schema:"negi-task-execution-owner/2" as const})};
    const guard=await open(join(root,"execution-guard.lock"),"wx",0o600);
    try{await guard.writeFile(JSON.stringify(owner)+"\n");await guard.sync();await writeNew(join(root,"execution-owner.json"),owner);const snapshot=await captureOwnerSnapshot(root,owner,guard);return new TaskExecutionOwner(ownerConstructorToken,root,owner,guard,true,false,snapshot)}
    catch(e){await guard.close();await unlink(join(root,"execution-guard.lock"));throw e}
  }
  /** Mechanical validation has no model attempt or intent. Its owner binds the
   * original Task pins, signed request and actual scheduler child claim. */
  static async acquireLocalRevision(directory:string,identity:LocalTaskRevisionExecutionIdentity){
    if(!isLocalRevisionIdentity(identity))throw Error("Local revision execution identity invalid");
    const pinned=structuredClone(identity);
    await mkdir(directory,{recursive:true});if((await lstat(directory)).isSymbolicLink())throw Error("Task execution root cannot be a link");
    const root=await realpath(directory),owner:LocalRevisionOwner={...pinned,schema:"negi-task-revision-owner/1",id:randomUUID(),pid:process.pid,at:new Date().toISOString()};
    const guard=await open(join(root,"execution-guard.lock"),"wx",0o600);
    try{await guard.writeFile(JSON.stringify(owner)+"\n");await guard.sync();await writeNew(join(root,"execution-owner.json"),owner);const snapshot=await captureOwnerSnapshot(root,owner,guard);return new TaskExecutionOwner(ownerConstructorToken,root,owner,guard,false,true,snapshot)}
    catch(e){await guard.close();await unlink(join(root,"execution-guard.lock"));throw e}
  }
  #record(event:ChildEvent){
    const state=this.#state;if(state.closed)throw Error("Task execution owner is closed");
    const operation=state.queue.then(async()=>{const f=await open(join(state.root,"execution-children.jsonl"),"a",0o600);
      try{await f.writeFile(JSON.stringify({...event,ownerId:state.owner.id})+"\n");await f.sync()}finally{await f.close()}});
    state.queue=operation;return operation;
  }
  get processTreeRoot(){return join(this.#state.root,"process-trees")}
  async launching(role:AnyExecutionRole){
    const state=this.#state;
    if(typeof role!=="string"||!(state.localRevision?isVerificationRole:state.versioned?isVersionedRole:isLegacyRole)(role))throw Error("Task process role invalid");
    if(state.children.has(role))throw Error("Task provider already launched");
    // Reserve before yielding to the journal writer. A concurrent caller must
    // not pass the same admission check while the first launch is syncing.
    state.children.set(role,{pid:null,exited:false});
    await this.#record({kind:"launch",role});
  }
  async started(role:AnyExecutionRole,pid:number|null,tree?:ProcessTreeIdentity){
    const state=this.#state,child=state.children.get(role);if(!child||child.pid!==null||!Number.isSafeInteger(pid)||pid!<=0)throw Error("Task provider ownership incomplete");
    if(tree&&(!isProcessTreeIdentity(tree)||tree.rootPid!==pid))throw Error("Task process tree identity differs");
    await this.#record({kind:"started",role,pid:pid!,...(tree?{tree}: {})});child.pid=pid;child.tree=tree;
  }
  async exited(role:AnyExecutionRole,pid:number|null,tree?:ProcessTreeReceipt|null){
    const state=this.#state,child=state.children.get(role);if(!child||child.pid!==pid||pid===null||child.exited)throw Error("Task provider exit identity differs");
    if(child.tree&&!matchesProcessTreeReceipt(child.tree,tree))throw Error("Task process tree termination unconfirmed");
    if(!child.tree&&tree)throw Error("Task process tree was not registered before exit");
    if(child.tree?.schema==="negi-windows-job/2"){
      const proof=await readProcessTreeExitEvidence(join(state.root,"process-trees"),child.tree);
      if(!proof||!isDeepStrictEqual(proof.receipt,tree))throw Error("Task durable process exit evidence differs");
    }
    await this.#record({kind:"exited",role,pid,...(tree?{tree}: {})});child.exited=true;if(tree)child.receipt=tree;
  }
  async finish(){
    const state=this.#state;if(state.closed)throw Error("Task execution owner is closed");
    try {
      await this.#assertProcessesEnded();
      await writeNew(join(state.root,"execution-finished.json"),{ownerId:state.owner.id,at:new Date().toISOString()});
      await state.guard.close();state.closed=true;await unlink(join(state.root,"execution-guard.lock"));
    } catch(error) { await this.#hold();throw error; }
  }
  /** Gate scheduler settlement before its checkout/resource lease is released. */
  async assertProcessesEnded(){
    return this.#assertProcessesEnded();
  }
  #assertProcessesEnded(){
    const state=this.#state;if(state.closed)throw Error("Task execution owner is closed");return state.queue.then(async()=>{
    if([...state.children.values()].some(c=>c.pid===null||!c.exited))throw Error("Task providers have not all exited; preserve owner guard");
    for(const child of state.children.values())if(child.tree?.schema==="negi-windows-job/2"){
      const proof=await readProcessTreeExitEvidence(join(state.root,"process-trees"),child.tree);
      if(!proof||!isDeepStrictEqual(proof.receipt,child.receipt))throw Error("Task durable process exit evidence changed; preserve owner guard");
    }
    });
  }
  /** Close the handle without releasing an uncertain execution's durable guard. */
  async hold(){
    return this.#hold();
  }
  #hold(){
    const state=this.#state;if(!state.closed){state.closed=true;return state.guard.close()}
  }
}

type OwnerValidator=(value:unknown)=>value is Owner;
interface OwnerInspectionSpec {
  owner:OwnerValidator;
  role:(value:unknown)=>boolean;
  requiredRoles?:readonly string[];
}

async function inspectExecutionOwner(root:string,spec:OwnerInspectionSpec):Promise<TaskExecutionOwnerView>{
  const ownerBytes=await bytes(join(root,"execution-owner.json")),childBytes=await bytes(join(root,"execution-children.jsonl")),finishedBytes=await bytes(join(root,"execution-finished.json")),guardBytes=await bytes(join(root,"execution-guard.lock"));
  const sha256=digest(JSON.stringify([ownerBytes?.toString("base64")??null,childBytes?.toString("base64")??null,finishedBytes?.toString("base64")??null,guardBytes?.toString("base64")??null]));
  const view:TaskExecutionOwnerView={status:ownerBytes?"unknown":"missing",ownerId:null,pid:null,childPids:[],sha256,guardPresent:guardBytes!==null,jobExit:"none"};
  if(!ownerBytes)return view;
  try{
    const parsed=JSON.parse(ownerBytes.toString("utf8"));
    if(!spec.owner(parsed)||(guardBytes&&guardBytes.toString("utf8")!==ownerBytes.toString("utf8")))return view;
    const owner=parsed;
    view.ownerId=owner.id;view.pid=owner.pid;
    const children=new Map<string,{pid:number|null;exited:boolean;tree?:ProcessTreeIdentity;confirmed?:boolean}>();
    const text=childBytes?.toString("utf8")??"";if(text&&!text.endsWith("\n"))return view;
    for(const line of text.split("\n").filter(Boolean)){
      const e=JSON.parse(line) as ChildEvent&{ownerId:string};if(e.ownerId!==owner.id||!spec.role(e.role))return view;
      const c=children.get(e.role);
      if(e.kind==="launch"){if(c||Object.keys(e).length!==3)return view;children.set(e.role,{pid:null,exited:false})}
      else if(e.kind==="started"){if(!c||c.pid!==null||!Number.isSafeInteger(e.pid)||e.pid<=0||Object.keys(e).length!==(e.tree?5:4)||
        (e.tree&&(!isProcessTreeIdentity(e.tree)||e.tree.rootPid!==e.pid)))return view;c.pid=e.pid;c.tree=e.tree;view.childPids.push(e.pid)}
      else if(e.kind==="exited"){if(!c||c.pid!==e.pid||c.exited||Object.keys(e).length!==(e.tree?5:4)||
        (c.tree?!matchesProcessTreeReceipt(c.tree,e.tree):Boolean(e.tree)))return view;
        if(c.tree?.schema==="negi-windows-job/2"){
          const proof=await readProcessTreeExitEvidence(join(root,"process-trees"),c.tree);
          if(!proof||!isDeepStrictEqual(proof.receipt,e.tree))return view;
        }
        c.exited=true;c.confirmed=Boolean(c.tree&&e.tree)}
      else return view;
    }
    if([...children.values()].some(c=>c.pid===null))return view;
    if(spec.requiredRoles&&JSON.stringify([...children.keys()].sort())!==JSON.stringify([...spec.requiredRoles].sort()))return view;
    view.jobExit=children.size?[...children.values()].every(c=>c.confirmed)?"confirmed":"unconfirmed":"none";
    if(finishedBytes){const finished=JSON.parse(finishedBytes.toString("utf8"));
      if(finished.ownerId!==owner.id||!Number.isFinite(Date.parse(finished.at))||Object.keys(finished).length!==2||[...children.values()].some(c=>!c.exited))return view;
      view.status=guardBytes?(dead(owner.pid)?"dead":"live"):"finished";return view;
    }
    view.status=dead(owner.pid)&&[...children.values()].every(c=>c.exited||dead(c.pid!))?"dead":"live";return view;
  }catch{return view}
}

/** No process is started, killed or restarted by this inspection. PID reuse is held. */
export async function inspectTaskExecutionOwner(root:string,runId:string,configSha256:string,claimKey:string,
  requiredRoles?:readonly ExecutionRole[]):Promise<TaskExecutionOwnerView>{
  return inspectExecutionOwner(root,{
    owner:(value):value is Owner=>{
      const owner=value as LegacyOwner;
      return Boolean(owner&&typeof owner==="object"&&owner.schema==="negi-task-execution-owner/1"&&/^[0-9a-f-]{36}$/.test(owner.id)&&
        owner.runId===runId&&owner.configSha256===configSha256&&owner.claimKey===claimKey&&Number.isSafeInteger(owner.pid)&&owner.pid>0&&
        Number.isFinite(Date.parse(owner.at))&&Object.keys(owner).length===7);
    },
    role:isLegacyRole,
    requiredRoles,
  });
}

export const matchesVersionedTaskExecutionOwner=(value:unknown,identity:VersionedTaskExecutionIdentity):value is VersionedOwner=>{
  if(!isVersionedIdentity(identity)||!value||typeof value!=="object")return false;
  const owner=value as VersionedOwner;
  if(owner.schema!=="negi-task-execution-owner/2"&&owner.schema!=="negi-task-execution-owner/3")return false;
  if(Object.keys(owner).length!==(owner.schema==="negi-task-execution-owner/3"?12:10)||
    owner.schema==="negi-task-execution-owner/3"&&(!isWindowsTaskOwnerProcessIdentity(owner.processIdentity,owner.pid)||!isWindowsProcessProbeIdentity(owner.processProbe)))return false;
  return typeof owner.id==="string"&&/^[0-9a-f-]{36}$/.test(owner.id)&&identityText(owner.runId)&&
    typeof owner.configSha256==="string"&&identityHash.test(owner.configSha256)&&typeof owner.bindingHash==="string"&&identityHash.test(owner.bindingHash)&&
    identityText(owner.claimKey)&&identityText(owner.attemptId)&&identityText(owner.intentId)&&Number.isSafeInteger(owner.pid)&&owner.pid>0&&
    typeof owner.at==="string"&&Number.isFinite(Date.parse(owner.at))&&
    owner.runId===identity.runId&&owner.configSha256===identity.configSha256&&owner.bindingHash===identity.bindingHash&&
    owner.claimKey===identity.claimKey&&owner.attemptId===identity.attemptId&&owner.intentId===identity.intentId;
};

/** V2 inspection is pin-aware; V1 records deliberately remain unknown here. */
export async function inspectVersionedTaskExecutionOwner(root:string,identity:VersionedTaskExecutionIdentity,
  requiredRoles?:readonly VersionedExecutionRole[]):Promise<TaskExecutionOwnerView>{
  return inspectExecutionOwner(root,{owner:value=>matchesVersionedTaskExecutionOwner(value,identity),role:isVersionedRole,requiredRoles});
}

export async function inspectLocalTaskRevisionExecutionOwner(root:string,identity:LocalTaskRevisionExecutionIdentity,
  requiredRoles?:readonly `verification-${number}`[]):Promise<TaskExecutionOwnerView>{
  const pinned=structuredClone(identity);
  return inspectExecutionOwner(root,{owner:(value):value is LocalRevisionOwner=>{
    if(!isLocalRevisionIdentity(pinned)||!value||typeof value!=="object"||Object.keys(value).length!==11)return false;
    const v=value as LocalRevisionOwner;
    return v.schema==="negi-task-revision-owner/1"&&typeof v.id==="string"&&/^[a-f0-9-]{36}$/.test(v.id)&&
      Number.isSafeInteger(v.pid)&&v.pid>0&&typeof v.at==="string"&&Number.isFinite(Date.parse(v.at))&&
      Object.entries(pinned).every(([key,item])=>v[key as keyof LocalTaskRevisionExecutionIdentity]===item);
  },role:isVerificationRole,requiredRoles});
}

function originalVersionedState(owner:TaskExecutionOwner):OwnerState{
  if(!originalOwnerSet.has(owner))throw Error("Task execution owner is not an original instance");
  const state=originalOwnerStates.get(owner);
  if(!state||!state.versioned||(state.owner.schema!=="negi-task-execution-owner/2"&&state.owner.schema!=="negi-task-execution-owner/3"))
    throw Error("Task execution owner is not an original versioned owner");
  if(state.closed)throw Error("Original versioned task execution owner is closed");
  const implementers=[...state.children.entries()].filter(([role])=>role==="implementer");
  if(implementers.length!==1||implementers[0][1].exited)throw Error("Original versioned task execution owner requires exactly one active implementer");
  return state;
}

/** A diagnostic-only copy tied to the original in-memory owner. It carries no authority. */
export function readOriginalVersionedTaskExecutionOwner(owner:TaskExecutionOwner):OriginalVersionedTaskExecutionOwnerContext{
  if(arguments.length!==1)throw Error("Original versioned task execution owner inspection requires exactly one owner");
  const state=originalVersionedState(owner),record=state.owner as VersionedOwner;
  const identity=Object.freeze({runId:record.runId,configSha256:record.configSha256,bindingHash:record.bindingHash,
    claimKey:record.claimKey,attemptId:record.attemptId,intentId:record.intentId});
  return Object.freeze({diagnosticOnly:true as const,directory:state.root,identity});
}

async function assertOriginalOwnerFiles(state:OwnerState){
  await state.queue;if(state.closed)throw Error("Original versioned task execution owner is closed");
  const root=await readRootIdentity(state.root);if(!sameRootIdentity(root,state.snapshot.root))throw Error("Original task execution owner root identity changed");
  let guardHandle:FileIdentity;
  try{guardHandle=fileIdentity(await state.guard.stat({bigint:true}))}catch{throw Error("Original task execution owner guard is not live")}
  if(!sameFileIdentity(guardHandle,state.snapshot.guardFile))throw Error("Original task execution owner guard identity changed");
  await assertOriginalFile(join(state.root,"execution-owner.json"),state.snapshot.ownerBytes,state.snapshot.ownerFile,"record");
  await assertOriginalFile(join(state.root,"execution-guard.lock"),state.snapshot.guardBytes,state.snapshot.guardFile,"guard");
  if(state.closed)throw Error("Original versioned task execution owner is closed");
  const implementers=[...state.children.entries()].filter(([role])=>role==="implementer");
  if(implementers.length!==1||implementers[0][1].exited)throw Error("Original versioned task execution owner requires exactly one active implementer");
}

/** Validate the original live owner and its durable guard; this never mints authority from disk data. */
export async function assertOriginalVersionedTaskExecutionOwner(owner:TaskExecutionOwner):Promise<void>{
  if(arguments.length!==1)throw Error("Original versioned task execution owner assertion requires exactly one owner");
  const state=originalVersionedState(owner);await assertOriginalOwnerFiles(state);
}

/** Explicit reconciliation only. Never releases a live, unknown or reused owner. */
export async function releaseDeadTaskExecutionGuard(root:string,runId:string,configSha256:string,claimKey:string,expectedHash:string){
  const guard=await open(join(root,"execution-recovery.lock"),"wx",0o600);
  try{const current=await inspectTaskExecutionOwner(root,runId,configSha256,claimKey);
    if(current.sha256!==expectedHash||current.status!=="dead")throw Error("Task execution owner changed or is not proven dead");
    if(current.guardPresent)await unlink(join(root,"execution-guard.lock"));
  }finally{await guard.close();await unlink(join(root,"execution-recovery.lock"))}
}

/** Historical owner/2 compatibility only. Recoverable owner/3 requires native
 * proof-bound lifecycle recovery; this PID-only API cannot release it. */
export async function releaseDeadVersionedTaskExecutionGuard(root:string,identity:VersionedTaskExecutionIdentity,expectedHash:string){
  if(!isVersionedIdentity(identity)||!identityHash.test(expectedHash))throw Error("Versioned task execution identity or hash invalid");
  const guard=await open(join(root,"execution-recovery.lock"),"wx",0o600);
  try{const owner=await bytes(join(root,"execution-owner.json"));
    if(!owner||JSON.parse(owner.toString("utf8")).schema!=="negi-task-execution-owner/2")throw Error("Versioned owner requires native evidence recovery");
    const current=await inspectVersionedTaskExecutionOwner(root,identity);
    if(current.sha256!==expectedHash||current.status!=="dead")throw Error("Task execution owner changed or is not proven dead");
    if(current.guardPresent)await unlink(join(root,"execution-guard.lock"));
  }finally{await guard.close();await unlink(join(root,"execution-recovery.lock"))}
}

// Trusted host only. Source must be a stopped, exclusive T3 standalone
// checkout. The receiver supplies its own registration and trusted digests.
// No network, credential, staging, commit, execution or publication authority.
import { createHash } from "node:crypto";
import { mkdir, open, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DevelopmentPin } from "./developmentExecution.ts";
import { task3GitBaseTree, task3WorktreeDelta, readHandoffFile, checkHandoffPaths,
  captureTask3StandaloneGit, assertTask3StandaloneGitPinsUnchanged, createTask3StandaloneGit,
  type Task3GitTreeEntry } from "./task3WorktreeGit.ts";
import { task3PlannerBaseline } from "./task3PlannerBaseline.ts";

export type HandoffScope = {
  pin:DevelopmentPin; repositoryId:string; baseSha:string; epoch:number;
  target:{host:string;agent:string}; allowedPaths:string[];
};
type Workspace={repository:string;checkout:string};
type Change={path:string;before:string|null;after:string|null;size:number};
const maxBytes=16*1024*1024, maxPacket=24*1024*1024;
const hash=(data:string|Buffer)=>createHash("sha256").update(data).digest("hex");
function check(ok:unknown,reason:string):asserts ok {
  if(!ok)throw Error("T3.5 Git: "+reason);
}
function binding(s:HandoffScope) {
  const p=s.pin;
  check([s.epoch,p.generation,p.revision].every(n=>Number.isSafeInteger(n)&&n>0) &&
    [s.repositoryId,p.taskId,p.project,p.planningId,p.draftId,p.config,p.approval,p.authority,s.target.agent,s.target.host]
      .every(x=>typeof x==="string" && x.length>0 && x.length<=256) &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s.baseSha) &&
    Array.isArray(s.allowedPaths) && s.allowedPaths.length>0 && s.allowedPaths.every(x=>typeof x==="string"&&x.length),
    "registration missing");
  return hash(JSON.stringify(["negi-t35-binding/1",p.project,p.taskId,p.revision,p.planningId,p.authority,
    p.draftId,p.config,p.approval,p.generation,s.repositoryId,s.baseSha,s.epoch,s.target.host,s.target.agent,[...s.allowedPaths].sort()]));
}
function manifest(scope:HandoffScope,entries:Task3GitTreeEntry[],changes:Change[]) {
  check(Array.isArray(changes)&&changes.length<=100,"file count");
  const tree=new Map(entries.map(e=>[e.path,e]));
  let total=0;
  const files=changes.map(({path,before,after,size},i)=>{
    check(typeof path==="string" && (i===0 || changes[i-1].path<path) &&
      scope.allowedPaths.some(p=>path===p||path.startsWith(p+"/")),"scope or order");
    check(!/(^|\/)(?:\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.gitcredentials|\.git-credentials|node_modules|\.codex|\.claude|\.gemini|id_rsa|id_ed25519|credentials\.json|auth\.json|server-signing-key)(\/|$)|\.(?:key|p12|pem|pfx|sqlite|db)$|~/i.test(path),
      "private or nonportable path");
    const entry=tree.get(path);
    check((entry?.oid??null)===before && (!entry||entry.mode==="100644"),"base or executable");
    check(Number.isSafeInteger(size)&&size>=0&&(total+=size)<=maxBytes,"size");
    check(after===null ? before!==null&&size===0 : typeof after==="string"&&/^[0-9a-f]{64}$/.test(after),"content digest");
    return {path,before,after,size};
  });
  checkHandoffPaths(entries,files.map(f=>f.path));
  return {schema:"negi-t35-checkpoint/1",binding:binding(scope),baseSha:scope.baseSha,files};
}
async function scan(scope:HandoffScope,workspace:Workspace,entries:Task3GitTreeEntry[]) {
  const delta=await task3WorktreeDelta(workspace.checkout,entries,"self-contained-shallow");
  return manifest(scope,entries,delta.map(({path,before,after})=>{
    check(!after || after.mode==="100644" && after.sha256,"unsupported mode");
    return {path,before:before?.oid??null,after:after?.sha256??null,size:after?.size??0};
  }));
}

async function capture(scope:HandoffScope,workspace:Workspace,review?:string,checkClean=true) {
  const {baseSha}=scope, {repository,checkout}=workspace;
  binding(scope);
  if(checkClean)await task3PlannerBaseline(repository,baseSha);
  const pins=await captureTask3StandaloneGit(repository,checkout,baseSha);
  const entries=await task3GitBaseTree(repository,baseSha);
  const summary=await scan(scope,workspace,entries);
  const checkpoint=hash(JSON.stringify(summary));
  const contents:(string|null)[]=[];
  if(review!==undefined){
    check(checkpoint===review,"review changed");
    for(const f of summary.files)contents.push(f.after===null?null:
      (await readHandoffFile(checkout,f.path,f.size,f.after)).toString("base64"));
    check(hash(JSON.stringify(await scan(scope,workspace,entries)))===checkpoint,"source changed");
  }
  await assertTask3StandaloneGitPinsUnchanged(repository,checkout,baseSha,pins);
  if(checkClean)await task3PlannerBaseline(repository,baseSha);
  return {summary,checkpoint,contents};
}

// During application the target itself is intentionally dirty. Still pin
// the full base, isolated Git metadata and every returned byte.
export async function inspectCollectedSource(scope:HandoffScope,workspace:Workspace){
  return capture(structuredClone(scope),{...workspace},undefined,false);
}

export async function inspectGitHandoff(scope:HandoffScope,workspace:Workspace) {
  const {summary,checkpoint}=await capture(structuredClone(scope),{...workspace});
  return {summary,checkpoint};
}
// Recompute both owner bindings from ONE scan of the private return checkout.
// The caller derives both scopes from Core, never from packet metadata.
export async function inspectReturnedWork(previous:HandoffScope,returned:HandoffScope,workspace:Workspace) {
  const {summary,checkpoint}=await inspectGitHandoff(returned,workspace);
  return {checkpoint,previous:hash(JSON.stringify({...summary,binding:binding(previous)}))};
}

export async function exportGitHandoff(scope:HandoffScope,workspace:Workspace,approvedCheckpoint:string) {
  check(typeof approvedCheckpoint==="string"&&/^[0-9a-f]{64}$/.test(approvedCheckpoint),"review required");
  const {summary,contents}=await capture(structuredClone(scope),{...workspace},approvedCheckpoint);
  const bytes=Buffer.from(JSON.stringify({summary,contents}));
  check(bytes.length<=maxPacket,"packet size");
  return bytes;
}

export async function restoreGitHandoff(registration:HandoffScope,where:Workspace & {hooksRoot:string},
    expectedCheckpoint:string,packet:Buffer) {
  check(Buffer.isBuffer(packet)&&packet.length<=maxPacket,"packet size");
  const scope=structuredClone(registration),{repository,checkout,hooksRoot}=where;
  binding(scope);
  const bytes=Buffer.from(packet);
  const {summary,contents}=JSON.parse(bytes.toString("utf8"));
  check(hash(JSON.stringify(summary))===expectedCheckpoint && summary.binding===binding(scope),"checkpoint mismatch");
  await task3PlannerBaseline(repository,scope.baseSha);
  const entries=await task3GitBaseTree(repository,scope.baseSha);
  const verified=manifest(scope,entries,summary.files);
  check(Array.isArray(contents)&&contents.length===verified.files.length &&
    bytes.equals(Buffer.from(JSON.stringify({summary:verified,contents}))),"invalid envelope");
  // Validate every byte before creating anything on the recipient.
  const files=verified.files.map((f,i)=>{
    const encoded=contents[i];
    if(f.after===null){check(encoded===null,"deleted content");return null;}
    check(typeof encoded==="string","encoding");
    const data=Buffer.from(encoded,"base64");
    check(data.length===f.size&&data.toString("base64")===encoded&&hash(data)===f.after,"content mismatch");
    return data;
  });
  // The destination is a fresh host-owned quarantine, never a user's checkout.
  await createTask3StandaloneGit({repository,checkout,hooksRoot,baseSha:scope.baseSha,entries});
  for(const [i,f] of verified.files.entries()){
    const path=join(checkout,f.path),data=files[i];
    if(f.before!==null) await unlink(path);
    if(data===null)continue;
    await mkdir(dirname(path),{recursive:true});
    const handle=await open(path,"wx",0o600);
    try {await handle.writeFile(data);if(process.platform!=="win32") await handle.chmod(0o644);await handle.sync();} finally {await handle.close();}
  }
  const restored=await inspectGitHandoff(scope,{repository,checkout});
  check(restored.checkpoint===expectedCheckpoint,"restored tree differs");
  return {checkpoint:restored.checkpoint,files:files.length,executionAuthorized:false as const};
}

// Project the one reviewed replacement against the original tree, including a
// tracked file that had no delta yet. Apply the same path and size checks as export.
export async function projectResumeFile(scope:HandoffScope,workspace:Workspace,
    tree:Awaited<ReturnType<typeof inspectGitHandoff>>,path:string,expected:string,replacement?:string){
  const entries=await task3GitBaseTree(workspace.repository,scope.baseSha);
  const base=entries.find(entry=>entry.path===path);
  const original=tree.summary.files.find(file=>file.path===path);
  check(original?original.after===hash(expected):base,"file not in current checkout");
  const bytes=Buffer.from(replacement??expected);
  const change={path,before:base?.oid??null,after:hash(bytes),size:bytes.length};
  manifest(scope,entries,[change]);
  await readHandoffFile(workspace.checkout,path,Buffer.byteLength(expected),hash(expected));
  if(replacement===undefined)return tree.checkpoint;
  const oid=createHash(scope.baseSha.length===40?"sha1":"sha256")
    .update("blob "+bytes.length+"\0").update(bytes).digest("hex");
  const files=tree.summary.files.filter(f=>f.path!==path);
  if(oid!==base?.oid)files.push(change);
  files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return hash(JSON.stringify(manifest(scope,entries,files)));
}

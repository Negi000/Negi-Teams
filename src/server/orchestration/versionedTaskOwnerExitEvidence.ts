// Read-only mechanical recovery evidence. This never finishes a Task, releases
// a guard/lease, reruns a provider/check, or treats Job membership as a sandbox.
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inspectWindowsProcessIdentity, readProcessTreeExitEvidence, type ProcessTreeIdentity,
  type ProcessTreeReceipt } from "../master/windowsProcessTree.ts";
import { inspectVersionedTaskExecutionOwner, isWindowsTaskOwnerProcessIdentity,
  type VersionedTaskExecutionIdentity, type VersionedExecutionRole } from "./taskExecutionOwner.ts";

export interface VersionedTaskOwnerExitEvidence {
  status:"held"|"ended"|"finished";
  reason:"missing"|"legacy-owner"|"unsafe-record"|"roles-incomplete"|"termination-unconfirmed"|
    "owner-live"|"owner-reused"|"owner-unconfirmed"|"ownership-conflict"|"source-changed"|"complete";
  /** Only processes registered with this Windows Job supervisor are covered. */
  allRegisteredJobsEnded:boolean;
  ownerProcess:"live"|"dead"|"reused"|"unknown";
  ownerSha256:string|null;
  sourceSha256:string|null;
  guardPresent:boolean;
  recordedExitCount:number;
  requiredRoleCount:number;
  jobs:{role:VersionedExecutionRole;receipt:ProcessTreeReceipt;sha256:string;sourceSha256:string}[];
}
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const normalized=(value:string)=>process.platform==="win32"?value.toLowerCase():value;
const roles=/^(?:implementer|verification-(?:[0-9]|10))$/;
const leaves=["execution-owner.json","execution-children.jsonl","execution-finished.json","execution-guard.lock","execution-recovery.lock","execution-finished.json.pending"] as const;
const sameFile=(a:BigIntStats,b:BigIntStats)=>
  a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.nlink===b.nlink&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;

async function pinnedRecord(path:string){
  let before:BigIntStats;
  try{before=await lstat(path,{bigint:true})}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return null;throw error}
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>32_000n||
    normalized(await realpath(path))!==normalized(path))throw Error("Unsafe owner evidence");
  const file=await open(path,"r");
  try{
    if(!sameFile(before,await file.stat({bigint:true})))throw Error("Owner evidence replaced");
    const bytes=await file.readFile();
    if(bytes.length>32_000||!sameFile(before,await file.stat({bigint:true}))||!sameFile(before,await lstat(path,{bigint:true})))
      throw Error("Owner evidence changed");
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    return {text,source:{dev:String(before.dev),ino:String(before.ino),size:String(before.size),
      mtimeNs:String(before.mtimeNs),ctimeNs:String(before.ctimeNs),bytes:bytes.toString("base64")}};
  }finally{await file.close()}
}
async function source(root:string){
  const parent=await lstat(root,{bigint:true});
  if(!parent.isDirectory()||parent.isSymbolicLink()||normalized(await realpath(root))!==normalized(root))throw Error("Unsafe owner root");
  const files=await Promise.all(leaves.map(leaf=>pinnedRecord(join(root,leaf))));
  const after=await lstat(root,{bigint:true});
  if(parent.dev!==after.dev||parent.ino!==after.ino||normalized(await realpath(root))!==normalized(root))throw Error("Owner root changed");
  return {files,sha256:hash({parent:{dev:String(parent.dev),ino:String(parent.ino)},files:files.map(f=>f?.source??null)})};
}

/** requiredRoles must come from the original authenticated Task/check plan,
 * never from browser input. An ended view is evidence for a future native
 * lifecycle publisher; original Task/verification authority is still needed. */
export async function inspectVersionedTaskOwnerExitEvidence(root:string,identity:VersionedTaskExecutionIdentity,
  requiredRoles:readonly VersionedExecutionRole[]):Promise<VersionedTaskOwnerExitEvidence>{
  if(!isAbsolute(root)||requiredRoles.length<1||requiredRoles.length>12||!requiredRoles.includes("implementer")||
    requiredRoles.some(role=>!roles.test(role))||new Set(requiredRoles).size!==requiredRoles.length)throw Error("Original execution roles required");
  const pinned=structuredClone(identity),required=[...requiredRoles].sort(),canonical=resolve(root);
  const view:VersionedTaskOwnerExitEvidence={status:"held",reason:"unsafe-record",allRegisteredJobsEnded:false,ownerProcess:"unknown",
    ownerSha256:null,sourceSha256:null,guardPresent:false,recordedExitCount:0,requiredRoleCount:required.length,jobs:[]};
  try{
    const before=await source(canonical),[ownerRecord,childrenRecord,finishedRecord,guardRecord,recoveryLock,pendingFinished]=before.files;
    view.guardPresent=guardRecord!==null;
    if(!ownerRecord){view.reason="missing";return view}
    const owner=JSON.parse(ownerRecord.text);
    if(owner.schema!=="negi-task-execution-owner/3"){view.reason="legacy-owner";return view}
    const parsed=await inspectVersionedTaskExecutionOwner(canonical,pinned,required);
    if(parsed.status==="unknown"||parsed.status==="missing"||!isWindowsTaskOwnerProcessIdentity(owner.processIdentity,owner.pid))return view;
    view.ownerSha256=parsed.sha256;
    if(guardRecord&&guardRecord.text!==ownerRecord.text){view.reason="ownership-conflict";return view}
    if(recoveryLock||pendingFinished){view.reason="ownership-conflict";return view}
    const children=new Map<string,{tree?:ProcessTreeIdentity;receipt?:ProcessTreeReceipt}>();
    for(const line of (childrenRecord?.text??"").split("\n").filter(Boolean)){
      const event=JSON.parse(line);
      if(event.kind==="launch")children.set(event.role,{});
      else if(event.kind==="started")children.get(event.role)!.tree=event.tree;
      else if(event.kind==="exited"){children.get(event.role)!.receipt=event.tree;view.recordedExitCount++}
    }
    if(JSON.stringify([...children.keys()].sort())!==JSON.stringify(required)){view.reason="roles-incomplete";return view}
    const treeIds=new Set<string>();
    for(const role of required){
      const child=children.get(role)!;
      if(!child.tree||child.tree.schema!=="negi-windows-job/2"||treeIds.has(child.tree.id)){view.reason="termination-unconfirmed";return view}
      treeIds.add(child.tree.id);
      const evidence=await readProcessTreeExitEvidence(join(canonical,"process-trees"),child.tree);
      if(!evidence||!evidence.sourceSha256||child.receipt&&!isDeepStrictEqual(child.receipt,evidence.receipt)){
        view.reason="termination-unconfirmed";return view;
      }
      view.jobs.push({role:role as VersionedExecutionRole,receipt:evidence.receipt,sha256:evidence.sha256,sourceSha256:evidence.sourceSha256});
    }
    view.ownerProcess=await inspectWindowsProcessIdentity(join(canonical,"process-trees"),owner.processIdentity,owner.processProbe);
    for(const job of view.jobs){
      const evidence=await readProcessTreeExitEvidence(join(canonical,"process-trees"),children.get(job.role)!.tree!);
      if(!evidence||evidence.sha256!==job.sha256||evidence.sourceSha256!==job.sourceSha256){view.reason="source-changed";return view}
    }
    const after=await source(canonical);
    if(before.sha256!==after.sha256){view.reason="source-changed";return view}
    view.allRegisteredJobsEnded=true;
    view.sourceSha256=hash({owner:before.sha256,processIdentity:owner.processIdentity,ownerProcess:view.ownerProcess,jobs:view.jobs});
    if(finishedRecord&&!guardRecord&&parsed.status==="finished"){
      view.status="finished";view.reason="complete";return view;
    }
    if(!guardRecord){view.reason="ownership-conflict";return view}
    if(view.ownerProcess!=="dead"){
      view.reason=view.ownerProcess==="live"?"owner-live":view.ownerProcess==="reused"?"owner-reused":"owner-unconfirmed";return view;
    }
    view.status="ended";view.reason="complete";return view;
  }catch{return view}
}

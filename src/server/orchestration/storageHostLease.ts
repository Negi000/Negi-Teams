import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";

// A separate, persistent sibling lock covers an idle server as well as writes.
// Native handles belong to the server process and are released by OS process
// exit. Never delete the lock as a way to stop another host.
export function storageHostLeaseRoot(root:string){return root+".host-lifetime-v1";}
export async function canonicalSavedRoot(raw:string){
  if(!isAbsolute(raw)||raw.length>2048||/[\0\r\n]/.test(raw))throw Error("Absolute saved setup root required");
  const root=resolve(raw),parent=await realpath(dirname(root));
  if(parent!==dirname(root))throw Error("Saved setup parent alias rejected");
  try{
    const info=await lstat(root);
    if(!info.isDirectory()||info.isSymbolicLink()||await realpath(root)!==root)throw Error("Saved setup alias rejected");
  }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
  if(!basename(root))throw Error("Saved setup name required");
  return root;
}
export async function assertNotRestoredArchive(root:string){
  for(const path of [join(root,".negi-restored-archive.json"),join(root,".negi-backup.json"),root+".archive-only-v1.json"]){
    try{await lstat(path);}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")continue;throw error;}
    throw Error("復元した履歴保存領域です。通常起動には新しい保存世代への移行が必要です。");
  }
}
/** Exclusive across servers and stopped backup. Acquire before opening setup. */
export async function acquireStorageHostLease(raw:string){
  const root=await canonicalSavedRoot(raw);await assertNotRestoredArchive(root);
  let enter!:()=>void,fail!:(error:unknown)=>void,leave!:()=>void;
  const entered=new Promise<void>((accept,reject)=>{enter=accept;fail=reject;});
  const stopped=new Promise<void>(accept=>{leave=accept;});
  const done=withMasterStorageGuard(storageHostLeaseRoot(root),async()=>{
    await assertNotRestoredArchive(root);enter();await stopped;
  });
  void done.catch(fail);await entered;
  return {root,async release(){leave();await done;}};
}
export async function withStoppedSavedStorage<T>(raw:string,run:(root:string)=>Promise<T>){
  const root=await canonicalSavedRoot(raw);await assertNotRestoredArchive(root);
  return withMasterStorageGuard(storageHostLeaseRoot(root),async()=>{
    await assertNotRestoredArchive(root);return run(root);
  });
}

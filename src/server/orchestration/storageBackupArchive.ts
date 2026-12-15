import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { LocalProjectSetup } from "./projectSetup.ts";
import { LocalProjectConfiguration } from "./projectConfiguration.ts";
import { masterStorageChildEnv, masterStorageHelperSources, masterStorageTicket } from "./masterStorageGuard.ts";
import { canonicalSavedRoot, storageHostLeaseRoot, withStoppedSavedStorage } from "./storageHostLease.ts";
import { withReadOnlyArchive } from "./storageArchiveSession.ts";
import { readArchivedProjectConfiguration } from "./archivedProjectConfiguration.ts";

const digest=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");
const helperSha256="202b8d130cef4c2066aafa994e602362fe414ca0a0317fc9cc52857b4b4b5b05";
export interface BackupArchiveResult {
  schema:"negi-backup-result/1";action:"backup"|"verify"|"verify-restored"|"restore";path:string;sha256:string;mode:"archive_only";
  units:number;entries:number;sourceUnchanged?:true;canExecute?:false;canApply?:false;canRollback?:false;
  setupRoot?:string;placements?:Array<{id:string;logicalRoot:string;physicalRoot:string}>;
}
const bootstrap=`import json,sys,types
rows=json.loads(sys.stdin.buffer.readline(400001))
for row in rows:
    module=sys.modules["__main__"] if row["name"]=="negi_backup_archive" else types.ModuleType(row["name"])
    module.__file__=row["filename"]
    sys.modules[row["name"]]=module
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__)
`;
async function invoke(request:Record<string,unknown>):Promise<BackupArchiveResult>{
  let filename=fileURLToPath(new URL("../../../scripts/negi_backup_archive.py",import.meta.url));
  try{await lstat(filename);}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;filename=fileURLToPath(new URL("../../../../scripts/negi_backup_archive.py",import.meta.url));}
  const info=await lstat(filename),source=(await readFile(filename,"utf8")).replace(/\r\n/g,"\n");
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>100000||digest(source)!==helperSha256)throw Error("Backup helper source changed");
  const sources=JSON.stringify([...await masterStorageHelperSources(dirname(filename)),{name:"negi_backup_archive",filename,source}])+"\n";
  const input=JSON.stringify(request)+"\n";
  if(Buffer.byteLength(sources)>400000||Buffer.byteLength(input)>1000000)throw Error("Backup input limit");
  const output=await new Promise<string>((accept,reject)=>{
    const child=spawn("python",["-I","-B","-c",bootstrap],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:masterStorageChildEnv()});
    let stdout="",stderr="",size=0,failure:Error|null=null;
    child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");
    // 64 logical/physical UTF-8 root pairs can exceed 256KB within the
    // supported path bounds. Preserve the bounded placement response.
    child.stdout.on("data",(chunk:string)=>{size+=Buffer.byteLength(chunk);if(size>2000000){failure=Error("Backup output limit");child.kill();}else stdout+=chunk;});
    child.stderr.on("data",(chunk:string)=>{stderr=(stderr+chunk).slice(-2000);});
    child.on("error",error=>{failure=error;});child.stdin.on("error",error=>{failure??=error;});
    // Await actual close. A timeout is not proof of an uncommitted publication.
    child.on("close",code=>{if(failure||code!==0)reject(failure??Error(stderr.trim()||"Backup archive held"));else accept(stdout);});
    child.stdin.end(sources+input);
  });
  const row=JSON.parse(output) as BackupArchiveResult;
  if(JSON.stringify(row)+"\n"!==output||row.schema!=="negi-backup-result/1"||row.action!==request.action||row.mode!=="archive_only"||
     typeof row.path!=="string"||! /^[0-9a-f]{64}$/.test(row.sha256)||!Number.isSafeInteger(row.units)||row.units<1||row.units>64||
     !Number.isSafeInteger(row.entries)||row.entries<1||row.entries>20000)throw Error("Backup archive result invalid");
  if(row.action!=="backup"){
    if(row.sha256!==request.sha256||row.canExecute!==false||row.canApply!==false||row.canRollback!==false||
       !Array.isArray(row.placements)||row.placements.length!==row.units||row.placements[0]?.id!=="setup"||
       new Set(row.placements.map(p=>p.id)).size!==row.units||row.placements.some(p=>!p||Object.keys(p).sort().join()!=="id,logicalRoot,physicalRoot"||
       !/^(setup|vault-[0-9]{3})$/.test(p.id)||[p.logicalRoot,p.physicalRoot].some(path=>typeof path!=="string"||!isAbsolute(path)||[...path].length>2200||/[\0\r\n]/.test(path))))
      throw Error("Backup archive placement result invalid");
  }
  return row;
}

async function settingsAnchors(root:string){
  const paths=[join(root,"setup.json")];
  for(const directory of ["profile-approvals","configuration-approvals","configuration-revisions"]){
    const folder=join(root,directory);
    for(const name of (await readdir(folder)).sort())paths.push(join(folder,name));
  }
  return Promise.all(paths.map(async path=>{
    const info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>500000)throw Error("Saved settings anchor invalid");
    const bytes=await readFile(path);if(bytes.length>500000)throw Error("Saved settings anchor grew");
    return {path,sha256:digest(bytes)};
  }));
}

/** Called from a separate stopped-host CLI, never from a running server route. */
export async function backupSavedStorage(setupRoot:string,destination:string){
  const target=await newDestination(destination);
  assertSeparate(setupRoot,target);
  return withStoppedSavedStorage(setupRoot,async root=>{
    const before=await settingsAnchors(root),setup=await LocalProjectSetup.openExisting(root);
    const history=await (await LocalProjectConfiguration.openExisting(setup)).history();
    if(!history.length)throw Error("Signed saved configuration required for backup");
    const previews=history.flatMap(revision=>revision.projects.map(project=>project.preview));
    const vaults=[...new Set(previews.map(p=>p.settings.vault))].sort();
    const units=[{id:"setup",root},...vaults.map((vault,i)=>({id:`vault-${String(i+1).padStart(3,"0")}`,root:vault}))];
    for(const unit of units)assertSeparate(unit.root,target);
    const dependencies=[...new Map(previews.flatMap(preview=>[
      {kind:"repository",path:preview.settings.repository,baseSha:preview.baseSha},
      {kind:"model-program",path:preview.settings.executable},
      ...preview.settings.verification.map(v=>({kind:"verification-program",path:v.program})),
    ]).map(value=>[JSON.stringify(value),value])).values()];
    const after=await settingsAnchors(root);
    if(JSON.stringify(before)!==JSON.stringify(after))throw Error("Signed settings changed during backup inspection");
    const ticket=masterStorageTicket(storageHostLeaseRoot(root));if(!ticket)throw Error("Stopped-host lease missing");
    return withStoppedSavedStorage(target,()=>invoke({action:"backup",setupRoot:root,hostTicket:ticket,destination:target,units,anchors:before,dependencies}));
  });
}
function assertSeparate(first:string,second:string){
  const inside=(a:string,b:string)=>{const r=relative(a.toLowerCase(),b.toLowerCase());return !r||(!r.startsWith("..")&&!isAbsolute(r));};
  if(inside(first,second)||inside(second,first))throw Error("Backup/restore overlaps original source or archive");
}
async function newDestination(raw:string){
  const path=await canonicalSavedRoot(raw);
  try{await lstat(path);}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return path;throw error;}
  throw Error("Backup archive: destination exists; no overwrite");
}
export function verifyBackupArchive(archive:string,sha256:string){return invoke({action:"verify",archive,sha256});}
export async function restoreBackupArchive(archive:string,sha256:string,destination:string){
  const target=await newDestination(destination);assertSeparate(archive,target);
  const original=await verifyBackupArchive(archive,sha256);
  if(!original.placements?.length)throw Error("Verified archive placement missing");
  for(const unit of original.placements)assertSeparate(unit.logicalRoot,target);
  return withStoppedSavedStorage(target,()=>invoke({action:"restore",archive,sha256,destination:target}));
}

/** Original settings history only; the entire archive stays pinned until the
 * final verification and actual reader child close. No execution authority. */
export async function readRestoredSettings(archive:string,sha256:string){
  const history=await withReadOnlyArchive(archive,sha256,snapshot=>readArchivedProjectConfiguration(snapshot));
  return {mode:"archive_only" as const,history,canExecute:false as const,canApply:false as const,canRollback:false as const};
}

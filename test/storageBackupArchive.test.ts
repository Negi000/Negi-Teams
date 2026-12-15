import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { lstat, mkdir, readFile, readdir, rename, link, symlink, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { backupSavedStorage, verifyBackupArchive, restoreBackupArchive, readRestoredSettings } from "../src/server/orchestration/storageBackupArchive.ts";
import { acquireStorageHostLease, assertNotRestoredArchive } from "../src/server/orchestration/storageHostLease.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";

const windows={skip:process.platform!=="win32"},exec=promisify(execFile);
const sha=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
async function catalog(root:string){
  const rows:Array<{path:string;sha256:string|null}>=[];
  const scan=async(path:string,relative:string)=>{
    const info=await lstat(path);rows.push({path:relative,sha256:info.isFile()?sha(await readFile(path)):null});
    if(info.isDirectory())for(const name of (await readdir(path)).sort())await scan(join(path,name),relative?relative+"/"+name:name);
  };
  await scan(root,"");return rows;
}
async function heldDestination(root:string,run:()=>Promise<void>){
  const module=pathToFileURL(resolve("src/server/orchestration/storageHostLease.ts")).href;
  const child=spawn(process.execPath,["--import",import.meta.resolve("tsx"),"--input-type=module","-e",
    `import {acquireStorageHostLease} from ${JSON.stringify(module)};const lease=await acquireStorageHostLease(process.argv[1]);console.log('held');process.stdin.resume();await new Promise(r=>process.stdin.once('end',r));await lease.release();`,root],
    {windowsHide:true,stdio:["pipe","pipe","pipe"]});
  let output="",errors="";
  const closed=new Promise<number|null>((accept,reject)=>{child.once("close",accept);child.once("error",reject);});
  const ready=new Promise<void>((accept,reject)=>{
    child.stdout.on("data",chunk=>{output+=chunk;if(output==="held\n")accept();});
    child.stderr.on("data",chunk=>{errors=(errors+chunk).slice(-2000);});
    child.once("close",()=>reject(Error(errors||"Lease holder exited before ready")));child.once("error",reject);
  });
  const timer=setTimeout(()=>child.kill(),10000);
  try{await ready;clearTimeout(timer);await run();}
  finally{clearTimeout(timer);child.stdin.end();assert.equal(await closed,0,errors);}
}

test("stopped indexed archive preserves original signatures, bytes, empty folders, ADS and settings at another location",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const current=(await f.manager.current())!,preview=await f.manager.preview({kind:"upsert",settings:{...current.projects[0].preview.settings,title:"履歴版2"}},current.hash);
    await f.manager.save(preview.change,current.hash,preview.configuration.hash,randomUUID());
    await f.prepare();
    const authority=new MasterConversationAuthority({...f.registration,scheduler:new FileScheduler(f.registration.schedulerPath),stageStorage:"indexed",runtimeStorage:"indexed"});
    await authority.start({requestId:randomUUID(),masterId:f.registration.masterId,mode:"start",oldThreadId:null,cwd:f.repo,
      model:f.config.astra.model,effort:f.config.astra.effort,provider:"fixture",settingsSha256:preview.configuration.hash},async dispatched=>{
      await dispatched();return{threadId:"archive-synthetic-thread",requestedModel:f.config.astra.model,resolvedModel:f.config.astra.model,modelProvider:"fixture",rerouted:false};
    });
    const reviews=await HumanReviewProofStore.open(join(f.project.root,"reviews"));
    const id=randomUUID(),receipt=await reviews.create({id,action:"operation",caseId:"archive-fixture",runId:"signed-fixture",artifactSha256:"a".repeat(64),
      verificationRef:null,data:{domain:"archive-fixture",originalPath:join(f.project.root,"authoring","original.json")}});
    await mkdir(join(f.project.root,"retained-empty"));
    const evidence=join(f.project.root,"retained-evidence.json");await writeFile(evidence,"original evidence\n");
    await writeFile(evidence+":origin","original named stream\n");
    const before=await catalog(f.project.root),vaultBefore=await catalog(f.vault),history=await f.manager.history();
    const backup=await backupSavedStorage(f.project.root,join(f.root,"backup"));
    assert.equal(backup.sourceUnchanged,true);assert.equal(backup.mode,"archive_only");assert.equal(backup.units,2);
    assert.deepEqual(await catalog(f.project.root),before);assert.deepEqual(await catalog(f.vault),vaultBefore);
    assert.equal(await readFile(evidence+":origin","utf8"),"original named stream\n");
    await verifyBackupArchive(backup.path,backup.sha256);
    const restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"別の保存場所"));
    const archiveBefore=await catalog(restored.path);
    assert.equal(restored.canExecute,false);assert.equal(restored.canApply,false);assert.equal(restored.canRollback,false);
    const restoredSettings=await readRestoredSettings(restored.path,backup.sha256);
    assert.deepEqual(restoredSettings.history,history);assert.equal(restoredSettings.canExecute,false);
    assert.equal(await readFile(join(restored.setupRoot!,"retained-evidence.json")+":origin","utf8"),"original named stream\n");
    assert.deepEqual(await (await HumanReviewProofStore.openExisting(join(restored.setupRoot!,"reviews"))).read(id),receipt);
    for(const row of before.filter(r=>r.sha256))assert.equal(sha(await readFile(join(restored.setupRoot!,row.path))),row.sha256,row.path);
    assert.equal((await lstat(join(restored.setupRoot!,"retained-empty"))).isDirectory(),true);
    await assert.rejects(acquireStorageHostLease(restored.setupRoot!),/履歴保存領域/);
    // Copied index provenance is retained, never rewritten into a live identity.
    const copiedStage=new MasterConversationInventory({root:join(restored.setupRoot!,"task-state","master-conversations"),masterId:f.registration.masterId,
      recoveryContext:{turnRoot:join(restored.setupRoot!,"task-state","master-turns"),schedulerPath:join(restored.setupRoot!,"scheduler.jsonl")}});
    await assert.rejects(copiedStage.audit());
    const cli=await exec(process.execPath,["--import",import.meta.resolve("tsx"),resolve("scripts/negi-backup.mjs"),"settings",restored.path,backup.sha256],
      {windowsHide:true,maxBuffer:100000,env:process.env});
    assert.deepEqual(JSON.parse(cli.stdout).history,history);
    assert.deepEqual(await catalog(f.project.root),before);assert.deepEqual(await catalog(f.vault),vaultBefore);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
    // The archive settings reader must work when original paths are absent.
    const savedRoot=f.project.root+"-retained",savedVault=f.vault+"-retained",savedRepo=f.repo+"-retained";
    await rename(f.project.root,savedRoot);await rename(f.vault,savedVault);await rename(f.repo,savedRepo);
    try{assert.deepEqual((await readRestoredSettings(restored.path,backup.sha256)).history,history);}
    finally{await rename(savedRepo,f.repo);await rename(savedVault,f.vault);await rename(savedRoot,f.project.root);}
    assert.deepEqual(await catalog(restored.path),archiveBefore);
  }finally{await f.close();}
});

test("actual maintenance host holds the stopped-backup lease while idle and process exit releases it",windows,async()=>{
  const f=await indexedStartupFixture();let host:Awaited<ReturnType<typeof f.launch>>|undefined;
  try{
    host=await f.launch({mode:"indexed",maintenance:true});
    const destination=join(f.root,"blocked-backup");
    await assert.rejects(backupSavedStorage(f.project.root,destination),/保存処理|確認が必要/);
    await assert.rejects(lstat(destination),{code:"ENOENT"});
    assert.deepEqual(await host.messages(),[]);
    await host.stop();host=undefined;
    const saved=await backupSavedStorage(f.project.root,destination);
    assert.equal(saved.sourceUnchanged,true);
  }finally{await host?.stop();await f.close();}
});

test("destination lifetime lease blocks publication before an absent setup host can race archive markers",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const destination=join(f.root,"backup-destination"),before=await catalog(f.project.root);
    await heldDestination(destination,async()=>{
      await assert.rejects(backupSavedStorage(f.project.root,destination),/保存処理|確認が必要/);
      await assert.rejects(lstat(destination),{code:"ENOENT"});
    });
    assert.deepEqual(await catalog(f.project.root),before);
    const backup=await backupSavedStorage(f.project.root,destination),restored=join(f.root,"restore-destination");
    await heldDestination(restored,async()=>{
      await assert.rejects(restoreBackupArchive(backup.path,backup.sha256,restored),/保存処理|確認が必要/);
      await assert.rejects(lstat(restored),{code:"ENOENT"});
    });
    const result=await restoreBackupArchive(backup.path,backup.sha256,restored);
    for(const root of [backup.path,join(backup.path,"units","setup"),result.path,result.setupRoot!])
      await assert.rejects(acquireStorageHostLease(root),/履歴保存領域/);
    assert.deepEqual(await catalog(f.project.root),before);
  }finally{await f.close();}
});

test("trusted digest, full catalog and create-only destinations reject corrupt or aliased archives",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const backup=await backupSavedStorage(f.project.root,join(f.root,"backup")),file=join(backup.path,"units","setup","setup.json");
    await assert.rejects(verifyBackupArchive(backup.path,"0".repeat(64)),/manifest digest differs/);
    await assert.rejects(backupSavedStorage(f.project.root,backup.path),/destination exists/);
    await assert.rejects(restoreBackupArchive(backup.path,backup.sha256,backup.path),/destination exists/);
    await assert.rejects(restoreBackupArchive(backup.path,backup.sha256,join(f.project.root,"nested")),/overlaps original source/);
    const original=await readFile(file);await writeFile(file,Buffer.concat([original,Buffer.from(" ")]));
    const destination=join(f.root,"refused-restore");
    await assert.rejects(restoreBackupArchive(backup.path,backup.sha256,destination),/content\/catalog differs/);
    await assert.rejects(lstat(destination),{code:"ENOENT"});await writeFile(file,original);
    // write time is evidence too: an otherwise restored byte image is held.
    await assert.rejects(verifyBackupArchive(backup.path,backup.sha256),/content\/catalog differs/);
    const saved2=await backupSavedStorage(f.project.root,join(f.root,"backup2"));
    const alias=join(f.root,"hard-alias");await link(join(saved2.path,"units","setup","setup.json"),alias);
    await assert.rejects(verifyBackupArchive(saved2.path,saved2.sha256),/link count/);await unlink(alias);
    const extra=join(saved2.path,"unexpected.json");await writeFile(extra,"unexpected\n");
    await assert.rejects(verifyBackupArchive(saved2.path,saved2.sha256),/unexpected archive entry/);
  }finally{await f.close();}
});

test("linked sources and missing or invalid signed settings fail without creating authority or backup",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const linked=join(f.project.root,"external-link");await symlink(f.vault,linked,"junction");
    await assert.rejects(backupSavedStorage(f.project.root,join(f.root,"link-backup")),/link or unsupported entry/);await unlink(linked);
    const key=join(f.project.root,"profile-approvals","server-signing-key"),retained=key+".retained";await rename(key,retained);
    await assert.rejects(LocalProjectSetup.openExisting(f.project.root));await assert.rejects(lstat(key),{code:"ENOENT"});await rename(retained,key);
    const revisions=join(f.project.root,"configuration-revisions"),kept=revisions+"-retained";await rename(revisions,kept);
    await assert.rejects(LocalProjectConfiguration.openExisting(await LocalProjectSetup.openExisting(f.project.root)));
    await assert.rejects(lstat(revisions),{code:"ENOENT"});await rename(kept,revisions);
    const path=join(f.project.root,"setup.json"),raw=await readFile(path),row=JSON.parse(raw.toString());row.preview.settings.title="forged title";
    await writeFile(path,JSON.stringify(row));
    await assert.rejects(backupSavedStorage(f.project.root,join(f.root,"forged-backup")),/Signed setup configuration differs/);
    assert.deepEqual(await readFile(path),Buffer.from(JSON.stringify(row)));await writeFile(path,raw);
    await writeFile(join(f.project.root,".negi-restored-archive.json"),"broken marker");
    await assert.rejects(assertNotRestoredArchive(f.project.root),/履歴保存領域/);
  }finally{await f.close();}
});

import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, readdir, rename, writeFile, lstat, mkdir, rmdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { backupSavedStorage, restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { readArchiveConversations } from "../src/server/orchestration/storageArchiveHistory.ts";

const exec=promisify(execFile),windows={skip:process.platform!=="win32"};
async function hashes(root:string):Promise<Record<string,string|null>>{
  const result:Record<string,string|null>={};
  const scan=async(path:string,relative:string)=>{
    const info=await lstat(path);result[relative]=info.isFile()?createHash("sha256").update(await readFile(path)).digest("hex"):null;
    if(info.isDirectory())for(const child of await readdir(path))await scan(join(path,child),relative?relative+"/"+child:child);
  };await scan(root,"");return result;
}
async function started(f:Awaited<ReturnType<typeof indexedStartupFixture>>){
  await f.prepare();
  const authority=new MasterConversationAuthority({...f.registration,scheduler:new FileScheduler(f.registration.schedulerPath),stageStorage:"indexed",runtimeStorage:"indexed"});
  const requestId=randomUUID();
  await authority.start({requestId,masterId:f.registration.masterId,mode:"start",oldThreadId:null,cwd:f.repo,
    model:f.config.astra.model,effort:f.config.astra.effort,provider:"fixture",settingsSha256:(await f.manager.current())!.hash},async dispatched=>{
    await dispatched();return{threadId:"archive-history-thread",requestedModel:f.config.astra.model,resolvedModel:f.config.astra.model,modelProvider:"fixture",rerouted:false};
  });
  return{authority,requestId};
}

test("relocated signed conversation and terminal turn remain readable without original setup, Vault or repo",windows,async()=>{
  const f=await indexedStartupFixture();try{
    // Exercise a bootstrap that recorded an existing scheduler file identity.
    await writeFile(f.registration.schedulerPath,"",{flag:"a"});
    const {authority,requestId}=await started(f);
    const bootstrap=JSON.parse(await readFile(f.registration.root+".bootstrap-v1.json","utf8"));
    assert.ok(bootstrap.payload.scheduler.stamp);
    const lease=await authority.admitTurn({requestId:randomUUID(),cwd:f.repo,model:f.config.astra.model,effort:f.config.astra.effort,
      threadId:"archive-history-thread",text:"保存した依頼 🌟"},{resident:true});
    await lease.dispatching();await lease.bind("archive-history-turn");
    await lease.complete({turnId:"archive-history-turn",status:"completed",finalText:"保存した応答 🌟",contextInputTokens:1,contextWindow:100,lastUsage:null});
    const before=await hashes(f.project.root),vaultBefore=await hashes(f.vault),repoBefore=await hashes(f.repo);
    const backup=await backupSavedStorage(f.project.root,join(f.root,"history-backup"));
    const restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"history-restored")),archiveBefore=await hashes(restored.path);
    const roots=[f.project.root,f.vault,f.repo];
    for(const root of roots)await rename(root,root+"-unavailable");
    try{
      const result=await readArchiveConversations(restored.path,backup.sha256);
      assert.equal(result.canExecute,false);assert.equal(result.canApply,false);assert.equal(result.canRollback,false);
      assert.equal(result.runtime.state,"clean");assert.equal(result.conversations.total,1);
      assert.equal(result.operations.items[0].materialized,true);assert.equal(result.operations.items[0].state,"recorded");
      assert.equal((result.operations.items[0].record.request as Record<string,unknown>).requestId,requestId);
      assert.equal((result.conversations.items[0].current?.request as Record<string,unknown>).cwd,f.repo);
      assert.equal(result.turns.total,1);assert.equal(result.turns.items[0].state,"recorded");
      assert.equal(result.turns.items[0].request.text,"保存した依頼 🌟");assert.equal(result.turns.items[0].outcome?.finalText,"保存した応答 🌟");
      assert.equal(result.turns.items[0].request.cwd,f.repo);assert.equal(result.turns.items[0].provider?.turnId,"archive-history-turn");
      const empty=await readArchiveConversations(restored.path,backup.sha256,3);
      assert.deepEqual(empty.turns.items,[]);assert.deepEqual(empty.operations.items,[]);
      const cli=await exec(process.execPath,["--import",import.meta.resolve("tsx"),resolve("scripts/negi-backup.mjs"),"conversations",restored.path,backup.sha256],
        {windowsHide:true,maxBuffer:12000000});
      assert.deepEqual(JSON.parse(cli.stdout),result);
    }finally{for(const root of roots.reverse())await rename(root+"-unavailable",root);}
    assert.deepEqual(await hashes(restored.path),archiveBefore);
    const heldScheduler=join(f.root,"held-scheduler.jsonl");
    await rename(f.registration.schedulerPath,heldScheduler);
    try{
      const partial=await backupSavedStorage(f.project.root,join(f.root,"missing-scheduler-history")),partialBefore=await hashes(partial.path);
      const held=await readArchiveConversations(partial.path,partial.sha256);
      assert.equal(held.runtime.state,"pending");assert.equal(held.runtime.schedulerMaterialized,false);
      assert.ok(held.runtime.missing.includes("scheduler"));assert.equal(held.runtime.semanticState,"verified");
      assert.equal(held.turns.items[0].state,"pending");assert.equal(held.turns.items[0].materialized,false);
      assert.equal(held.turns.items[0].request.text,"保存した依頼 🌟");assert.equal(held.turns.items[0].outcome?.finalText,"保存した応答 🌟");
      assert.equal(held.canExecute,false);assert.deepEqual(await hashes(partial.path),partialBefore);
    }finally{await rename(heldScheduler,f.registration.schedulerPath);}
    // The signed DB intent survives a lost publication, including a wholly
    // missing turn directory. Display it as pending without creating files.
    const turnDir=join(f.registration.turnRoot,lease.workId),completed=join(f.registration.root,"masters",f.registration.masterId,requestId,"04-completed.json");
    const heldTurn=join(f.root,"held-turn"),heldStage=join(f.root,"held-stage.json");
    await rename(turnDir,heldTurn);await rename(completed,heldStage);
    try{
      const partial=await backupSavedStorage(f.project.root,join(f.root,"partial-history")),partialBefore=await hashes(partial.path);
      const held=await readArchiveConversations(partial.path,partial.sha256);
      assert.equal(held.conversations.items[0].state,"pending");assert.equal(held.conversations.items[0].current,null);
      assert.equal(held.operations.items[0].materialized,false);assert.equal(held.operations.items[0].state,"pending");
      assert.equal(held.turns.total,1);assert.equal(held.turns.items[0].state,"pending");
      assert.equal(held.turns.items[0].request.text,"保存した依頼 🌟");assert.equal(held.turns.items[0].outcome?.finalText,"保存した応答 🌟");
      assert.equal(held.turns.items[0].missing.length,4);assert.equal(held.canExecute,false);
      const laterMissing=await readArchiveConversations(partial.path,partial.sha256,0,3,3);
      assert.equal(laterMissing.turns.items[0].materialized,false);assert.equal(laterMissing.runtime.missing.length,1);
      assert.equal(laterMissing.runtime.missingOffset,3);assert.equal(laterMissing.conversations.items[0].missingOffset,3);
      assert.deepEqual(await hashes(partial.path),partialBefore);
    }finally{await rename(heldTurn,turnDir);await rename(heldStage,completed);}
    assert.deepEqual(await hashes(f.project.root),before);assert.deepEqual(await hashes(f.vault),vaultBefore);assert.deepEqual(await hashes(f.repo),repoBefore);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

test("trusted byte backup cannot authenticate a forged stage or repair a copied database journal",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const {requestId}=await started(f),folder=join(f.registration.root,"masters",f.registration.masterId,requestId);
    const path=join(folder,"04-completed.json"),raw=await readFile(path),row=JSON.parse(raw.toString());row.payload.request.model="forged-model";
    await writeFile(path,JSON.stringify(row)+"\n");
    const forged=await backupSavedStorage(f.project.root,join(f.root,"forged-history"));
    await assert.rejects(readArchiveConversations(forged.path,forged.sha256),/stage\/receipt bytes differ/);
    await writeFile(path,raw);
    const fence=f.registration.schedulerPath+".negi-storage-bootstrap.json",heldFence=join(f.root,"held-bootstrap.json");
    await rename(fence,heldFence);
    try{
      const incomplete=await backupSavedStorage(f.project.root,join(f.root,"missing-bootstrap"));
      await assert.rejects(readArchiveConversations(incomplete.path,incomplete.sha256),/missing or ambiguous archived reference/);
    }finally{await rename(heldFence,fence);}
    const journal=f.registration.root+".inventory.sqlite3-journal";await writeFile(journal,"unresolved database journal\n");
    const pending=await backupSavedStorage(f.project.root,join(f.root,"pending-history")),before=await hashes(pending.path);
    await assert.rejects(readArchiveConversations(pending.path,pending.sha256),/sidecar preserved/);
    assert.deepEqual(await hashes(pending.path),before);
    assert.equal(await readFile(journal,"utf8"),"unresolved database journal\n");
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

test("archive distinguishes stopped-before-send from published outcome awaiting settlement and rejects empty unindexed directories",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const {authority}=await started(f);
    const request=()=>({requestId:randomUUID(),cwd:f.repo,model:f.config.astra.model,effort:f.config.astra.effort,
      threadId:"archive-history-thread",text:"保存状態の区別"});
    const unsent=await authority.admitTurn(request(),{resident:true});await unsent.cancelBeforeDispatch();
    const incomplete=await authority.admitTurn(request(),{resident:true});await incomplete.dispatching();await incomplete.bind("pending-settle-turn");
    const append=FileScheduler.prototype.append;
    FileScheduler.prototype.append=async function(event,validate){
      if(event.action.type==="settle"&&event.action.workId===incomplete.workId)throw Error("fixture stops before scheduler settlement");
      return append.call(this,event,validate);
    };
    try{await assert.rejects(incomplete.complete({turnId:"pending-settle-turn",status:"completed",finalText:"応答は保存済み、確定待ち",
      contextInputTokens:null,contextWindow:null,lastUsage:null}),/fixture stops/);}finally{FileScheduler.prototype.append=append;}
    const backup=await backupSavedStorage(f.project.root,join(f.root,"settlement-history"));
    const result=await readArchiveConversations(backup.path,backup.sha256);
    const stopped=result.turns.items.find(row=>row.workId===unsent.workId)!,pending=result.turns.items.find(row=>row.workId===incomplete.workId)!;
    assert.equal(stopped.state,"not_sent");assert.equal(stopped.schedulerStatus,"failed");assert.equal(stopped.notSent?.reason,"Master stopped before turn/start");
    assert.equal(pending.state,"pending");assert.equal(pending.schedulerStatus,"running");assert.equal(pending.outcome?.finalText,"応答は保存済み、確定待ち");
    for(const [parent,prefix,message] of [[f.registration.turnRoot,"master-",/unindexed turn directory/],
      [join(f.registration.root,"masters",f.registration.masterId),"",/unindexed operation directory/]] as const){
      const empty=join(parent,prefix+randomUUID());await mkdir(empty);
      try{
        const extra=await backupSavedStorage(f.project.root,join(f.root,"extra-"+randomUUID()));
        await assert.rejects(readArchiveConversations(extra.path,extra.sha256),message);
      }finally{await rmdir(empty);}
    }
    const journal=new RuntimeJournalInventory(f.registration),scheduler=new FileScheduler(f.registration.schedulerPath,{journal:journal.schedulerJournal()});
    await scheduler.append({key:randomUUID(),at:new Date().toISOString(),action:{type:"submit",work:{id:"master-"+randomUUID(),parentId:null,
      dependencies:[],role:"astra",checkout:f.repo,checkoutMode:"read",resources:[],reserveUsd:0,
      masterOwner:{masterId:f.registration.masterId,requestSha256:"a".repeat(64)}}}});
    const orphan=await backupSavedStorage(f.project.root,join(f.root,"orphan-history"));
    // Even an empty display page authenticates every scheduler Master owner.
    await assert.rejects(readArchiveConversations(orphan.path,orphan.sha256,3),/orphan Master work/);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

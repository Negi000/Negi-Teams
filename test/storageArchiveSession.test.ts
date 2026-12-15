import assert from "node:assert/strict";
import { createHash,createHmac,randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat,mkdir,open,readFile,readdir,rename,unlink,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { backupSavedStorage,restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { withReadOnlyArchive,type ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { openArchivedTaskProofs,type ArchivedTaskProofReader } from "../src/server/orchestration/archivedTaskProofs.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { emptyModelRegistry,registerExecutionProfile,savedSetupCodexCatalog,setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding,resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import { plannerDraftId } from "../src/server/orchestration/taskPlannerDraft.ts";
import { taskExecutionConfigSha256,type VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../src/server/orchestration/taskExecutionPolicy.ts";
import { captureVersionedGitResult,captureVersionedTaskReview,pinVersionedVerifiedResult,readOriginalVersionedTaskReview,
  verifyVersionedTaskReview,type VersionedReviewReadIO } from "../src/server/orchestration/versionedTaskReview.ts";
import type { VersionedContractRef,VersionedTaskSnapshot } from "../src/server/orchestration/versionedTaskLedger.ts";

const windows={skip:process.platform!=="win32"},hash=(bytes:string|Buffer)=>createHash("sha256").update(bytes).digest("hex");
async function hashes(root:string){
  const rows:Record<string,string|null>={};
  async function scan(path:string,relative:string){const info=await lstat(path);rows[relative]=info.isFile()?hash(await readFile(path)):null;
    if(info.isDirectory())for(const name of(await readdir(path)).sort())await scan(join(path,name),relative?relative+"/"+name:name);}
  await scan(root,"");return rows;
}
function reviewIO(snapshot:ReadOnlyArchive):VersionedReviewReadIO {
  return {readFile:snapshot.readFile,readArtifact:snapshot.readArtifact,assertDirectory:async path=>{
    assert.equal((await snapshot.stat(path))?.kind,"directory");}};
}
// Component fixture: synthetic Task binding/state, original host receipt writers,
// real isolated Git and fixed Node/Git checks. No planner/worker/provider call.
async function reviewed(f:Awaited<ReturnType<typeof indexedStartupFixture>>){
  const root=join(f.project.root,"archive-review-fixture"),outputDir=join(root,"output");await mkdir(outputDir,{recursive:true});
  const proofs=await HumanReviewProofStore.open(join(root,"proofs"),2_000_000),accountRef="account-"+"a".repeat(64);
  const model=f.config.sol.model,effort=f.config.sol.effort,catalog=savedSetupCodexCatalog([{model,efforts:[effort],inputModalities:["text"]}],new Date().toISOString(),accountRef);
  let registry=registerExecutionProfile(emptyModelRegistry(),{id:"archive-profile",version:1,adapterId:catalog.adapterId,adapterVersion:catalog.adapterVersion,
    providerId:catalog.providerId,accountRef,model,effort,requiredInputModalities:["text"]},[catalog]);
  const profile=registry.profiles[0];
  for(const role of["coordinator","implementer"]as const)registry=setRoleBinding(registry,{scope:{kind:"global"},role,
    profileId:profile.id,profileVersion:profile.version,profileHash:profile.hash},["docs-project"]);
  const roles={coordinator:resolveTaskRolePin(registry,[catalog],{role:"coordinator",projectId:"docs-project"}),
    implementer:resolveTaskRolePin(registry,[catalog],{role:"implementer",projectId:"docs-project"})};
  const git=(args:string[])=>execFileSync("git",args,{cwd:f.repo,windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  const baseSha=git(["rev-parse","HEAD"]),context="original context",contextPath=join(root,"context.txt"),snapshotPath=join(root,"contract.json");
  await writeFile(contextPath,context);
  const binding=createFinalizedRunBinding({runId:"archive-review-run",projectId:"docs-project",taskClass:"code",permissionPolicy:CODE_TASK_PERMISSION_POLICY,
    configuration:{version:1,hash:"b".repeat(64)},roles,contractSha256:hash("original fixture contract"),contextSha256:hash(context),baseSha,
    planner:{masterId:"fixture-master",threadId:"fixture-planner-thread",turnId:"fixture-planner-turn",callId:"fixture-planner-call",
      workId:"master-00000000-0000-4000-8000-000000000001",settingsSha256:"c".repeat(64),turnRequestSha256:"d".repeat(64),profileHash:profile.hash}});
  const config:VersionedTaskExecutionConfig={schema:"negi-task-execution/2",runId:binding.runId,checkout:f.repo,vault:f.vault,snapshot:snapshotPath,
    outputDir,schedulerPath:join(root,"scheduler.jsonl"),binding,contextPack:{path:contextPath,sha256:hash(context)},
    adapterLaunch:{adapterId:catalog.adapterId,adapterVersion:catalog.adapterVersion,executable:process.execPath},
    resources:[],verification:f.config.verification,approvedPlan:{proofDirectory:proofs.root,requestId:randomUUID()}};
  const contract:VersionedContractRef={vaultId:"NT-ARCHIVE-COMPONENT",version:1,sha256:binding.contractSha256,project:binding.projectId,taskClass:"code",
    objective:"original fixture result",acceptance:["same original result"],baseSha,contextPack:config.contextPack,
    approvedPlan:{approvalRef:"user:http-task-plan:"+config.approvedPlan.requestId,threadId:binding.planner.threadId,turnId:binding.planner.turnId,callId:binding.planner.callId},
    scope:{in:["docs"],out:["other"],allowedPaths:["docs"]},verification:config.verification.map(item=>item.requirement),limits:{maxAttempts:1,timeLimitMinutes:1}};
  const snapshotBytes=JSON.stringify({schema:"negi-task-contract/2",contract})+"\n";await writeFile(snapshotPath,snapshotBytes);
  const configSha256=taskExecutionConfigSha256(config,hash(snapshotBytes));
  await writeFile(join(f.repo,"docs","archive-result.txt"),"original reviewed result 🌟\n");
  const result=await captureVersionedGitResult(f.repo);
  for(const item of config.verification)execFileSync(item.program,item.args,{windowsHide:true,stdio:"pipe"});git(["diff","--check"]);
  const evidencePath=join(outputDir,"verification.json"),evidence=JSON.stringify({runId:config.runId,baseSha,baseMatches:true,
    changedPaths:result.files.map(file=>file.path),outsideScope:[],requiredVerification:contract.verification,mechanicalChecksPassed:true,humanAcceptance:null,
    stoppedDuringVerification:false,checks:[...config.verification.map(item=>({...item,passed:true})),{requirement:"git diff --check",program:"git",args:["diff","--check"],passed:true}]})+"\n";
  await writeFile(evidencePath,evidence);
  const verification=await proofs.createTaskExecutionReceipt({runId:config.runId,configSha256,bindingHash:binding.hash,attemptId:"archive-attempt",intentId:"archive-intent",
    action:"verification",data:{outcome:"passed",evidenceRef:evidencePath+"#sha256="+hash(evidence)}});
  const state={runId:config.runId,configSha256,binding,contract,status:"verifying",attempts:[{id:"archive-attempt",state:"completed",dispatch:{intentId:"archive-intent"}}],
    verification:{outcome:"passed",evidenceRef:verification.evidenceRef}} as unknown as VersionedTaskSnapshot;
  await pinVersionedVerifiedResult(config,configSha256,state,result,verification.evidenceRef,proofs);
  const title="元のレビュー結果",manifest=await captureVersionedTaskReview(config,configSha256,title,state,proofs);
  const human=await proofs.createCommitted({id:randomUUID(),action:"operation",caseId:"original-operation",runId:config.runId,
    artifactSha256:binding.contractSha256,verificationRef:null,data:{domain:"archive-component",originalPath:snapshotPath}});
  const execution=await proofs.createTaskExecutionReceipt({runId:config.runId,configSha256,bindingHash:binding.hash,attemptId:"archive-attempt",intentId:"archive-intent",
    action:"thread",data:{threadId:"original-worker-thread"}});
  const revision=await proofs.createTaskResultRevisionReceipt({runId:config.runId,configSha256,bindingHash:binding.hash,revision:1,action:"adoption",
    data:{payloadRef:snapshotPath+"#sha256="+hash(snapshotBytes),authorityRef:"user:http-review:"+human.id}});
  const application=await proofs.createTaskApplicationReceipt({runId:config.runId,configSha256,bindingHash:binding.hash,operationId:randomUUID(),action:"intent",
    data:{manifestRef:"original-manifest",bundleRef:"original-bundle",confirmationRef:"original-confirmation",previewSha256:"e".repeat(64)}},randomUUID());
  const undo=await proofs.createTaskApplicationUndoReceipt({runId:config.runId,configSha256,bindingHash:binding.hash,operationId:application.receipt.operationId,action:"intent",
    data:{planRef:"original-plan",confirmationRef:"original-confirmation",previewSha256:"f".repeat(64)}},randomUUID());
  const plannerData={masterId:"archive-master",threadId:"archive-thread",turnId:"archive-turn",callId:"archive-call",workId:"archive-work",
    settingsSha256:"a".repeat(64),turnRequestSha256:"b".repeat(64),profileHash:"c".repeat(64),conversationRequestId:randomUUID(),conversationSha256:"d".repeat(64),
    requestRef:"original-request",providerRef:"original-provider",projectExecutionId:"docs-project",planSha256:"e".repeat(64),
    argumentsSha256:hash("{}"),argumentsJson:"{}",model,providerId:"openai",effort,accountRef,cwd:root,tool:"negi_propose_task"};
  const plannerRef=await proofs.createTaskPlannerReceipt(plannerData),planner=await proofs.readTaskPlannerReceipt(plannerRef),draftId=plannerDraftId(plannerData);
  const draft={schema:"negi-task-planner-draft/1",runId:`task-${draftId}`,projectId:"docs-project",projectExecutionId:"docs-project",
    configuration:{version:2,hash:"a".repeat(64)},baseSha:"b".repeat(40),rolesSha256:"c".repeat(64),
    rolesRef:join(root,"roles.json")+"#sha256="+"d".repeat(64),catalogsRef:join(root,"catalogs.json")+"#sha256="+"e".repeat(64),
    sources:Array.from({length:40},(_,i)=>({id:`source-${i}`,kind:"Spec",version:1,sha256:"f".repeat(64),path:"spec/"+"x".repeat(100)+i+".md"}))};
  const argumentsJson=JSON.stringify({long:'\\"'.repeat(2300)});
  const draftRef=await proofs.createTaskPlannerDraftReceipt({...plannerData,argumentsJson,argumentsSha256:hash(argumentsJson),draftJson:JSON.stringify(draft)}),
    draftReceipt=await proofs.readTaskPlannerReceipt(draftRef);
  assert.ok((await readFile(join(proofs.root,`task-planner-${draftId}.json`))).length>24_000);
  const largeHuman=await proofs.createCommitted({id:randomUUID(),action:"operation",caseId:"large-original-operation",runId:config.runId,
    artifactSha256:binding.contractSha256,verificationRef:null,data:{originalText:"x".repeat(30_000)}});
  return {config,configSha256,contract,state,proofs,title,manifest,human,execution,revision,application,undo,plannerRef,planner,draftId,draftRef,draftReceipt,largeHuman};
}

test("relocated archive reads original signed receipts and pinned Review without old roots or live Git",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const r=await reviewed(f),before=await hashes(f.project.root),vaultBefore=await hashes(f.vault),repoBefore=await hashes(f.repo);
    const backup=await backupSavedStorage(f.project.root,join(f.root,"proof-backup")),restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"proof-restored"));
    const archiveBefore=await hashes(restored.path),roots=[f.project.root,f.vault,f.repo];for(const root of roots)await rename(root,root+"-unavailable");
    let escaped:ArchivedTaskProofReader|undefined;
    try{
      await withReadOnlyArchive(restored.path,backup.sha256,async snapshot=>{
        assert.equal(snapshot.units[0].logicalRoot,f.project.root);assert.equal(snapshot.canExecute,false);
        const proofs=await openArchivedTaskProofs(snapshot,r.proofs.root);
        escaped=proofs;
        assert.equal("create"in proofs,false);assert.equal("withTaskAuthority"in proofs,false);
        const values=await Promise.all([proofs.read(r.human.id),proofs.readTaskExecutionReceipt(r.execution.evidenceRef),
          proofs.readTaskResultRevisionReceipt(r.revision.evidenceRef),proofs.readTaskApplicationReceipt(r.application.evidenceRef),proofs.readTaskApplicationUndoReceiptById(r.undo.receipt.id)]);
        assert.deepEqual(values,[r.human,r.execution.receipt,r.revision.receipt,r.application.receipt,r.undo]);
        assert.deepEqual(await proofs.readTaskExecutionReceiptById(r.execution.receipt.id),r.execution);
        assert.equal(await proofs.read(randomUUID()),null);
        assert.deepEqual(await proofs.readTaskPlannerReceipt(r.plannerRef),r.planner);
        assert.deepEqual(await proofs.readTaskPlannerReceipt(r.draftRef),r.draftReceipt);
        assert.deepEqual(await proofs.findTaskPlannerDraft(r.draftId),{receipt:r.draftReceipt,evidenceRef:r.draftRef});
        await assert.rejects(proofs.findTaskPlannerDraft(r.planner.id),/versioned planner draft required/);
        await assert.rejects(proofs.read(r.largeHuman.id),/exceeds bound/);
        assert.deepEqual(await (await openArchivedTaskProofs(snapshot,r.proofs.root,2_000_000)).read(r.largeHuman.id),r.largeHuman);
        const original=await readOriginalVersionedTaskReview(r.config,r.configSha256,r.title,r.contract,proofs,reviewIO(snapshot));
        assert.deepEqual(original.manifest,r.manifest);assert.equal(original.attemptId,"archive-attempt");
        await assert.rejects(verifyVersionedTaskReview(r.config,r.configSha256,r.title,r.state,proofs,true,reviewIO(snapshot)),/current checkout/);
        await assert.rejects(readOriginalVersionedTaskReview(r.config,r.configSha256,r.title,r.contract,proofs,{} as VersionedReviewReadIO),/complete readonly IO/);
      });
    }finally{for(const root of roots.reverse())await rename(root+"-unavailable",root);}
    await assert.rejects(escaped!.read(r.human.id),/expired/);
    await assert.rejects(escaped!.read("invalid-id"),/expired/);
    await assert.rejects(escaped!.readTaskPlannerReceipt(r.draftRef),/expired/);
    assert.deepEqual(await hashes(restored.path),archiveBefore);assert.deepEqual(await hashes(f.project.root),before);
    assert.deepEqual(await hashes(f.vault),vaultBefore);assert.deepEqual(await hashes(f.repo),repoBefore);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

test("archive session denies mutation throughout the callback, expires readers and releases pins on actual close",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const path=join(f.project.root,"pinned.txt");await writeFile(path,"original pinned bytes 🌟");
    const backup=await backupSavedStorage(f.project.root,join(f.root,"pinned-backup")),physical=join(backup.path,"units","setup","pinned.txt"),before=await hashes(backup.path);
    let escaped:ReadOnlyArchive|undefined;
    await withReadOnlyArchive(backup.path,backup.sha256,async snapshot=>{
      escaped=snapshot;assert.equal((await snapshot.readFile(path,1000)).toString(),"original pinned bytes 🌟");
      assert.ok((await snapshot.names(f.project.root)).includes("pinned.txt"));
      await assert.rejects(writeFile(physical,"forged"),/EPERM|EACCES|EBUSY/);await assert.rejects(unlink(physical),/EPERM|EACCES|EBUSY/);
    });
    await assert.rejects(escaped!.readFile(path,1000),/expired/);
    await assert.rejects(escaped!.names(f.project.root),/expired/);
    await assert.rejects(escaped!.stat(path),/expired/);
    await assert.rejects(escaped!.readArtifact(f.project.root,path+"#sha256="+hash("original pinned bytes 🌟")),/expired/);
    assert.throws(()=>escaped!.assertActive(),/expired/);
    const reopened=await open(physical,"r+");await reopened.close();
    await assert.rejects(withReadOnlyArchive(backup.path,backup.sha256,async()=>new Promise<never>(()=>{}),1000),/deadline/);
    const afterDeadline=await open(physical,"r+");await afterDeadline.close();
    let caught=false;try{await withReadOnlyArchive(backup.path,backup.sha256,async()=>{throw null;});}catch(error){caught=true;assert.equal(error,null);}assert.equal(caught,true);
    await assert.rejects(withReadOnlyArchive(backup.path,backup.sha256,snapshot=>snapshot.readFile(join(f.root,"server-config.json"),1000)),/missing or ambiguous/);
    assert.deepEqual(await hashes(backup.path),before);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

test("a trusted byte backup cannot authenticate a wrong receipt domain or a changed pinned Review",windows,async()=>{
  const f=await indexedStartupFixture();try{
    const r=await reviewed(f),path=join(r.proofs.root,`task-execution-${r.execution.receipt.id}.json`),original=await readFile(path);
    const envelope=JSON.parse(original.toString()),key=await readFile(join(r.proofs.root,"server-signing-key"));
    envelope.signature=createHmac("sha256",key).update(JSON.stringify(envelope.receipt)).digest("hex");
    const forged=Buffer.from(JSON.stringify(envelope)+"\n");await writeFile(path,forged);
    const wrong=await backupSavedStorage(f.project.root,join(f.root,"wrong-domain-backup")),before=await hashes(wrong.path);
    await assert.rejects(withReadOnlyArchive(wrong.path,wrong.sha256,async snapshot=>{
      const proofs=await openArchivedTaskProofs(snapshot,r.proofs.root);
      return proofs.readTaskExecutionReceipt(`task-execution:${r.execution.receipt.id}#sha256=${hash(forged)}`);
    }),/signature invalid/);
    assert.deepEqual(await hashes(wrong.path),before);await writeFile(path,original);
    const preview=join(r.config.outputDir,"review-result.md"),originalPreview=await readFile(preview);await writeFile(preview,"changed preview");
    const damaged=await backupSavedStorage(f.project.root,join(f.root,"changed-review-backup")),damagedBefore=await hashes(damaged.path);
    await assert.rejects(withReadOnlyArchive(damaged.path,damaged.sha256,async snapshot=>{
      const proofs=await openArchivedTaskProofs(snapshot,r.proofs.root);
      return readOriginalVersionedTaskReview(r.config,r.configSha256,r.title,r.contract,proofs,reviewIO(snapshot));
    }),/artifact digest differs/);
    assert.deepEqual(await hashes(damaged.path),damagedBefore);await writeFile(preview,originalPreview);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

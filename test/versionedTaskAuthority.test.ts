import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { access, link, lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";
import { setup, git } from "./helpers/taskAuthoringFixture.ts";
import { authorityFixture } from "./helpers/versionedTaskAuthorityFixture.ts";
import { HumanReviewProofStore, decodeHumanReviewReceipt } from "../src/server/orchestration/humanReviewProof.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { RuntimeModelGenerations } from "../src/server/orchestration/runtimeModelGenerations.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, canonicalTaskBindingJson } from "../src/server/orchestration/taskModelBinding.ts";
import { VersionedTaskAuthority, readPreparedTaskWorktree, assertPreparedTaskWorktreeUnchanged,
  claimPreparedTaskWorktree, releasePreparedTaskWorktreeClaim, assertPreparedTaskWorktreeClaimUnchanged,
  type PreparedTaskWorktree, type VersionedPlannerAuthorityRequest, type VersionedTaskApprovalInput } from "../src/server/orchestration/versionedTaskAuthority.ts";
import { versionedTaskApprovalScope, versionedTaskApprovalEvidence, StagedTaskAuthorityChangedError } from "../src/server/orchestration/versionedTaskApprovalEvidence.ts";
import { readTaskArtifactRef } from "../src/server/orchestration/taskExecutionReceipts.ts";
import { renderTaskContractMarkdown } from "../src/server/orchestration/taskAuthoring.ts";
import { retainTaskCompiler, stageTaskContract, publishStagedTaskContract, taskKnowledgeProofRef } from "../src/server/orchestration/taskContractStaging.ts";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import { taskExecutionConfigSha256 } from "../src/server/orchestration/taskExecutionConfig.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../src/server/orchestration/taskExecutionPolicy.ts";
import { runVersionedTask } from "../src/server/orchestration/versionedTaskRunner.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { VersionedFileTaskLedger, versionedTaskEvent } from "../src/server/orchestration/versionedTaskLedger.ts";
import type { VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import type { ProcessTreeIdentity } from "../src/server/master/windowsProcessTree.ts";
import { backupSavedStorage, restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { withReadOnlyArchive, type ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { readArchivedTaskApprovalInputs } from "../src/server/orchestration/archivedTaskApproval.ts";
import { readArchivedTaskFixedContract, readArchivedInventoryNoteBytes } from "../src/server/orchestration/archivedTaskContract.ts";
import { ARCHIVED_NOTE_BUDGET, type ArchivedNoteBytes } from "../src/server/orchestration/archivedTaskNoteSemantics.ts";
import { UnsupportedVaultNoteError } from "../src/server/orchestration/vaultNoteBytes.ts";
import { type TaskDependencyInventory } from "../src/server/orchestration/taskDependencyInventory.ts";
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const ref = async (path: string) => `${path}#sha256=${hash(await readFile(path))}`;

test("archive raw inventory proof budget bounds IO, bytes and duplicate missing rows",async()=>{
  for(const mode of ["small","missing","large"]){
    const bytes=Buffer.alloc(mode==="large"?2_000_000:1),sha256=hash(bytes),notes=new Map<string,ArchivedNoteBytes>();
    const rows=Array.from({length:100},(_,at)=>({id:`NOTE-${at}`,kind:"Pattern",version:1,path:`30_Patterns/${at}.md`,sha256}));
    let stats=0,reads=0;
    const result=await readArchivedInventoryNoteBytes([...rows,...rows],notes,{assertActive(){},fixed(){return undefined;},
      async stat(){stats++;return mode==="missing"?null:{kind:"file",sha256,size:bytes.length};},async read(){reads++;return bytes;}});
    assert.equal(stats,ARCHIVED_NOTE_BUDGET.maxInventoryRows);assert.equal(result.status,"held_proof_budget");
    assert.equal(reads,mode==="missing"?0:mode==="large"?4:ARCHIVED_NOTE_BUDGET.maxInventoryRows);
    assert.equal(notes.size,reads);assert.ok(result.extraBytes<=ARCHIVED_NOTE_BUDGET.maxInventoryBytes);
  }
  const bytes=Buffer.from("original"),row={id:"NOTE-001",kind:"Pattern",version:1,path:"30_Patterns/one.md",sha256:hash(bytes)};
  await assert.rejects(readArchivedInventoryNoteBytes([row],new Map(),{assertActive(){},fixed(){return undefined;},
    async stat(){return{kind:"file",sha256:row.sha256,size:bytes.length};},async read(){return Buffer.from("changed!");}}),/inventory note IO differs/);
});

async function byteCatalog(root:string){
  const result:Array<{path:string;sha256:string|null}>=[];
  const scan=async(path:string,name:string)=>{
    const info=await lstat(path);assert.ok(!info.isSymbolicLink());
    result.push({path:name,sha256:info.isFile()?hash(await readFile(path)):null});
    if(info.isDirectory())for(const child of(await readdir(path)).sort())await scan(join(path,child),name?`${name}/${child}`:child);
  };
  await scan(root,"");return result;
}

async function fixture(operation: (f: Awaited<ReturnType<typeof authorityFixture>>) => Promise<void>, legacy = false, knowledge = false, legacyContext?:string, inventory=true, unselected=false) {
  const old = await setup(); await old.tasks.close();
  try { await operation(await authorityFixture(old, legacy, knowledge,legacyContext,inventory,unselected)); } finally { await old.close(); }
}


for(const legacy of[false,true])test(`shared approval comparisons preserve ${legacy?"legacy":"staged Knowledge"} signed bytes without the original roots`,async()=>fixture(async f=>{
  await f.confirm();
  const history=await f.configuration.history(),options={setupRoot:f.local.root,proofRoot:f.proofs.root,
    ...(!legacy?{knowledgeProofDirectory:f.knowledgeRoot}:{})};
  const scope=versionedTaskApprovalScope(f.input,history,options,"retry"),
    receipt=await f.proofs.read(f.config.approvedPlan.requestId),inputBytes=await Promise.all(scope.refs.map(ref=>readTaskArtifactRef(scope.root,ref))),
    snapshotBytes=await readFile(f.config.snapshot),context=await readFile(f.config.contextPack.path),
    knowledgeProofRef=!legacy?await taskKnowledgeProofRef(f.knowledgeRoot):undefined;
  assert.ok(receipt);
  const staged=!legacy?await stageTaskContract(f.vault,f.input.stagedTaskRef!.split("#sha256=")[0]!,f.settings.project,f.config.approvedPlan.requestId,
    {compilerManifestRef:f.input.compilerManifestRef!,current:false,published:false,knowledgeSelectionRef:f.input.knowledgeSelectionRef!,knowledgeProofRef,historicalKnowledge:true,
      dependencyInventoryRef:f.input.dependencyInventoryRef}):null;
  const evidence={inputBytes,source:JSON.parse(inputBytes[0]!.toString("utf8")),staged,snapshotBytes,context,knowledgeProofRef};
  const roots=[f.local.root,f.vault,f.repo];for(const root of roots)await rename(root,root+"-unavailable");
  try{
    const original=versionedTaskApprovalScope(f.input,history,options,"retry"),value=versionedTaskApprovalEvidence(original,evidence);
    assert.deepEqual(value.candidate.data,receipt.data);assert.equal(value.candidate.previewSha256,canonicalTaskBindingHash(receipt.data));
    assert.equal(value.candidate.config.binding.roles.implementer.profile.model,f.model);
    assert.equal(value.candidate.config.binding.roles.implementer.profile.effort,f.effort);
    assert.equal(value.plannerRequest.evidenceRef,f.input.plannerEvidenceRef);assert.equal("create"in value.candidate,false);
    assert.throws(()=>versionedTaskApprovalScope(f.input,[],options),/original signed model configuration missing/);
    assert.throws(()=>versionedTaskApprovalScope(f.input,history,{...options,proofRoot:join(f.local.root,"other-proofs")}),/proof store differs/);
    assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,inputBytes:inputBytes.slice(1)}),/inventory differs/);
    const altered=[...inputBytes];altered[2]=Buffer.from("changed plan");
    assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,inputBytes:altered}),/input bytes differ/);
    assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,context:Buffer.from("changed context")}),/input bytes differ/);
    const invalidSnapshot=Buffer.from(JSON.stringify({schema:"negi-task-contract/2",contract:{...f.contract,objective:"changed"}}));
    assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,snapshotBytes:invalidSnapshot}),/snapshot differs/);
    if(staged){
      assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,staged:{...staged,authority:{...staged.authority,epoch:"0".repeat(64)}}}),StagedTaskAuthorityChangedError);
      assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,knowledgeProofRef:"wrong-key-reference"}),/original Knowledge key differs/);
      assert.throws(()=>versionedTaskApprovalEvidence(original,{...evidence,staged:null}),/staged evidence presence differs/);
    }else assert.throws(()=>versionedTaskApprovalScope(f.input,history,options,"new"),/retained compiler/);
  }finally{for(const root of roots.reverse())await rename(root+"-unavailable",root);}
  assert.deepEqual(await f.proofs.read(f.config.approvedPlan.requestId),receipt);
  for(let i=0;i<scope.refs.length;i++)assert.ok((await readTaskArtifactRef(scope.root,scope.refs[i]!)).equals(inputBytes[i]!));
},legacy,!legacy));

for(const {legacy,inventory,label} of[{legacy:false,inventory:true,label:"staged Knowledge"},
  {legacy:false,inventory:false,label:"staged without inventory"},{legacy:true,inventory:false,label:"legacy"}])
test(`archived original ${label} human approval and fixed inputs survive relocation without execution`,
  {skip:process.platform!=="win32"},async()=>fixture(async f=>{
    await f.confirm();
    let laterLesson:string|null=null;
    if(!legacy&&inventory){
      // Back up after current Knowledge has changed. The historical Task must
      // use its selected activation, even when the archive also has newer rows.
      await f.writeKnowledge(f.initialLesson,"deprecate");laterLesson=`NT-LESSON-${randomUUID()}`;
      await f.writeKnowledge(laterLesson,"candidate");await f.writeKnowledge(laterLesson,"activate");
    }
    const receipt=await f.proofs.read(f.config.approvedPlan.requestId);assert.ok(receipt);
    const scope=versionedTaskApprovalScope(f.input,await f.configuration.history(),{setupRoot:f.local.root,proofRoot:f.proofs.root},"replay");
    const originalBytes=await Promise.all(scope.refs.map(reference=>readTaskArtifactRef(scope.root,reference)));
    const snapshotBytes=await readFile(f.config.snapshot),context=await readFile(f.config.contextPack.path);
    const setupBefore=await byteCatalog(f.local.root),vaultBefore=await byteCatalog(f.vault),repoBefore=await byteCatalog(f.repo);
    const backup=await backupSavedStorage(f.local.root,join(f.root,"original-approval-backup"));
    const restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"relocated-approval"));
    const archiveBefore=await byteCatalog(restored.path);
    assert.deepEqual(await byteCatalog(f.local.root),setupBefore);
    assert.deepEqual(await byteCatalog(f.vault),vaultBefore);assert.deepEqual(await byteCatalog(f.repo),repoBefore);
    const moved:string[]=[];let escaped:ReadOnlyArchive|null=null;
    try{
      for(const path of[f.local.root,f.vault,f.repo]){
        assert.ok(resolve(path).startsWith(resolve(f.root)+sep));
        await rename(path,path+"-unavailable");moved.push(path);
      }
      await withReadOnlyArchive(restored.path,backup.sha256,async snapshot=>{
        escaped=snapshot;
        const fixed=await readArchivedTaskFixedContract(snapshot,f.config),value=fixed.approval;
        assert.deepEqual(fixed.contract,f.contract);assert.deepEqual(fixed.proposal,f.proposal);
        assert.equal(fixed.plan.text,"承認された文書を1件作る");
        assert.equal(fixed.authentication,"fixed_contract_inputs_only");assert.equal(fixed.semanticState,"held");
        assert.equal(fixed.missingChecks.includes("source_dependency_inventory"),!inventory);
        assert.equal(fixed.dependencyInventory?.status,inventory?"authenticated_producer_metadata":undefined);
        assert.equal(fixed.missingChecks.includes("source_inventory_parser_semantics"),false);
        assert.equal(fixed.missingChecks.includes("source_contract_context"),legacy);
        assert.equal(fixed.context.status,legacy?"held_manifest_missing":"authenticated_rendering");
        assert.equal(fixed.noteSemantics.status,legacy?"held_manifest_missing":"authenticated_note_contract_context");
        if(fixed.noteSemantics.status==="authenticated_note_contract_context"){
          assert.equal(fixed.noteSemantics.inventoryStatus,inventory?"authenticated_raw_metadata":"held");
          assert.equal(fixed.missingChecks.includes("compiler_semantics"),!inventory);
          assert.equal(fixed.compilerSemantics?.status,inventory?"authenticated_compiler_selection":"held_compiler_inventory_missing");
          assert.equal(fixed.knowledge?.status,"authenticated_historical_selection");
          assert.equal(fixed.missingChecks.includes("knowledge_selection"),false);
          if(fixed.knowledge?.status==="authenticated_historical_selection"){
            assert.ok(fixed.knowledge.lessons.some(row=>row.managed));
            assert.ok(fixed.knowledge.lessons.some(row=>!row.managed));
            assert.equal(fixed.knowledge.receiptIds.length,2);
            assert.ok(fixed.knowledge.lessons.some(row=>row.id===f.initialLesson));
            if(laterLesson)assert.equal(fixed.knowledge.lessons.some(row=>row.id===laterLesson),false);
          }
        }
        assert.equal(fixed.declaredSources.length,fixed.source.sourceNotes.length);
        assert.ok(fixed.declaredSources.some(row=>row.origin==="archived_vault"));
        if(!legacy){assert.ok(fixed.declaredSources.some(row=>row.origin==="staged_task"));
          assert.ok(fixed.contextSources.some(row=>row.origin==="fixed_knowledge"));
          const optional=fixed.contextSources.filter(row=>!fixed.declaredSources.some(required=>required.id===row.id));
          assert.ok(optional.some(row=>row.origin==="fixed_knowledge"));
          assert.ok(f.nestedLesson);assert.ok(fixed.contextSources.some(row=>row.id===f.nestedLesson!.id&&
            row.path===f.nestedLesson!.path&&row.origin==="fixed_knowledge"));}
        for(const capability of["canExecute","canAccept","canApply","canRollback"]as const)assert.equal(fixed[capability],false);
        assert.deepEqual(value.receipt,receipt);assert.deepEqual(value.data,receipt.data);
        assert.equal(value.previewSha256,canonicalTaskBindingHash(receipt.data));
        assert.equal(value.scope.config.binding.roles.implementer.profile.model,f.model);
        assert.equal(value.scope.config.binding.roles.implementer.profile.effort,f.effort);
        assert.equal(value.scope.input.plannerEvidenceRef,f.input.plannerEvidenceRef);
        assert.equal(value.scope.project.executionId,receipt.data.executionId);
        assert.ok(value.snapshotBytes.equals(snapshotBytes));assert.ok(value.context.equals(context));
        assert.equal(value.inputBytes.length,originalBytes.length);
        for(let i=0;i<originalBytes.length;i++)assert.ok(value.inputBytes[i]!.equals(originalBytes[i]!));
        assert.equal(value.authentication,"approval_inputs_only");assert.equal(value.semanticState,"held");
        assert.ok(value.missingChecks.includes("planner_origin"));assert.ok(value.missingChecks.includes("task_ledger_review"));
        for(const capability of["canExecute","canAccept","canApply","canRollback"]as const)assert.equal(value[capability],false);
        assert.equal("create"in value,false);assert.equal("connect"in value,false);
        assert.equal(value.compiler===null,legacy);
        if(!legacy&&inventory){
          // A mapped, correctly signed future implementation/schema exercises
          // the hold order. These simulated bytes do not alter the native archive.
          const futureModule=Buffer.from("# future Knowledge policy; never executed\n");
          const manifest=JSON.parse((await snapshot.readArtifact(value.scope.root,f.input.compilerManifestRef!,64_000)).toString());
          manifest.files.find((row:{name:string})=>row.name==="negi_knowledge.py").sha256=hash(futureModule);
          const futureManifest=Buffer.from(canonicalTaskBindingJson(manifest));
          const futureSelection=Buffer.from(JSON.stringify({schema:"negi-task-knowledge-selection/2",futureAdvice:[]}));
          const futureManifestRef=f.input.compilerManifestRef!.replace(/#sha256=.*/,`#sha256=${hash(futureManifest)}`);
          const futureSelectionRef=f.input.knowledgeSelectionRef!.replace(/#sha256=.*/,`#sha256=${hash(futureSelection)}`);
          const futureReceipt=structuredClone(receipt);
          futureReceipt.data.compilerManifestRef=futureManifestRef;futureReceipt.data.knowledgeSelectionRef=futureSelectionRef;
          const originalKey=await snapshot.readFile(join(f.proofs.root,"server-signing-key"),32);
          const futureEnvelope=Buffer.from(JSON.stringify({receipt:futureReceipt,
            signature:createHmac("sha256",originalKey).update(JSON.stringify(futureReceipt)).digest("hex")}));
          const futureArchive:ReadOnlyArchive={...snapshot,async readArtifact(root,reference,limit){
            if(reference===futureManifestRef)return futureManifest;
            if(reference===futureSelectionRef)return futureSelection;
            return snapshot.readArtifact(root,reference,limit);
          },async readFile(path,limit){
            if(path===join(f.proofs.root,`${f.config.approvedPlan.requestId}.json`))return futureEnvelope;
            if(path===join(value.scope.root,"compiler","negi_knowledge.py"))return futureModule;
            if(path===join(f.knowledgeRoot,"server-signing-key"))throw Error("unknown policy must not interpret current key layout");
            return snapshot.readFile(path,limit);
          }};
          const futureHeld=await readArchivedTaskFixedContract(futureArchive,f.config);
          assert.equal(futureHeld.authentication,"approval_inputs_only");assert.equal(futureHeld.source,null);
          assert.equal(futureHeld.knowledge?.status,"held_unknown_knowledge_policy");
          assert.deepEqual(futureHeld.approval.receipt,futureReceipt);
          assert.ok(futureHeld.approval.inputBytes.some(bytes=>bytes.equals(futureSelection)));
          assert.equal(futureHeld.canExecute,false);
          const unsupported:ReadOnlyArchive={...snapshot,async readArtifact(root,reference,limit){
            if(root===f.vault)throw new UnsupportedVaultNoteError("native decimal version exceeds supported 640 digits");
            return snapshot.readArtifact(root,reference,limit);
          }};
          const held=await readArchivedTaskFixedContract(unsupported,f.config);
          assert.equal(held.noteSemantics.status,"held_native_note_representation");
          assert.equal(held.authentication,"approval_inputs_only");assert.equal(held.source,null);
          assert.ok(held.missingChecks.includes("source_note_representation"));assert.deepEqual(held.approval.receipt,receipt);
          for(const capability of["canExecute","canAccept","canApply","canRollback"]as const)assert.equal(held[capability],false);
        }
        const bad=structuredClone(f.config);bad.verification[0]!.args.push("--different-approved-command");
        await assert.rejects(readArchivedTaskApprovalInputs(snapshot,bad),/original signed Task approval differs/);
        const proofPath=join(f.proofs.root,`${f.config.approvedPlan.requestId}.json`);
        const changedReceipt:ReadOnlyArchive={...snapshot,async readFile(path,limit){
          const bytes=await snapshot.readFile(path,limit);
          if(path!==proofPath)return bytes;
          const envelope=JSON.parse(bytes.toString("utf8"));envelope.receipt.caseId="different-task";
          return Buffer.from(JSON.stringify(envelope));
        }};
        await assert.rejects(readArchivedTaskApprovalInputs(changedReceipt,f.config));
        const changedKey:ReadOnlyArchive={...snapshot,async readFile(path,limit){
          const bytes=await snapshot.readFile(path,limit);
          return path===join(f.proofs.root,"server-signing-key")?Buffer.alloc(32,71):bytes;
        }};
        await assert.rejects(readArchivedTaskApprovalInputs(changedKey,f.config));
        const changedSource:ReadOnlyArchive={...snapshot,async readArtifact(root,reference,limit){
          const bytes=await snapshot.readArtifact(root,reference,limit);
          return root===f.vault?Buffer.concat([bytes,Buffer.from("\nchanged original source\n")]):bytes;
        }};
        await assert.rejects(readArchivedTaskFixedContract(changedSource,f.config),/Task Contract source changed/);
      });
      assert.ok(escaped);
      await assert.rejects(readArchivedTaskApprovalInputs(escaped,f.config),/reader expired/);
      await assert.rejects(readArchivedTaskFixedContract(escaped,f.config),/reader expired/);
      assert.deepEqual(await byteCatalog(restored.path),archiveBefore);
      assert.deepEqual(f.calls(),{astra:0,sol:0});
    }finally{for(const path of moved.reverse())await rename(path+"-unavailable",path);}
    assert.deepEqual(await f.proofs.read(f.config.approvedPlan.requestId),receipt);
    assert.deepEqual(await byteCatalog(f.local.root),setupBefore);assert.deepEqual(await byteCatalog(f.vault),vaultBefore);
    assert.deepEqual(await byteCatalog(f.repo),repoBefore);
  },legacy,!legacy,legacy?"旧本文の説明 <!-- manifest: {not a footer} --> 本文継続\n<!-- manifest: broken -->\n":undefined,inventory));

test("archived missing unselected original bytes stay held without substituting a later Vault note",{skip:process.platform!=="win32"},async()=>fixture(async f=>{
  await f.confirm();
  const path=join(f.vault,"30_Patterns","unselected.md"),original=await readFile(path);
  const inputScope=versionedTaskApprovalScope(f.input,await f.configuration.history(),{setupRoot:f.local.root,proofRoot:f.proofs.root},"replay");
  const raw=JSON.parse((await readTaskArtifactRef(inputScope.root,f.input.dependencyInventoryRef!)).toString());
  assert.ok(raw.currentRows.some((row:{id:string;sha256:string})=>row.id==="NT-UNSELECTED-ORIGINAL"&&row.sha256===hash(original)));
  await writeFile(path,Buffer.concat([original,Buffer.from("Later content, not original evidence.\n")]));
  const backup=await backupSavedStorage(f.local.root,join(f.root,"missing-original-backup"));
  const restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"missing-original-archive"));
  const before=await byteCatalog(restored.path),moved:string[]=[];
  try{
    for(const root of[f.local.root,f.vault,f.repo]){assert.ok(resolve(root).startsWith(resolve(f.root)+sep));await rename(root,root+"-unavailable");moved.push(root);}
    await withReadOnlyArchive(restored.path,backup.sha256,async snapshot=>{
      const result=await readArchivedTaskFixedContract(snapshot,f.config);
      assert.equal(result.context.status,"authenticated_rendering");
      assert.equal(result.noteSemantics.status,"authenticated_note_contract_context");
      if(result.noteSemantics.status!=="authenticated_note_contract_context")throw Error("unexpected hold");
      assert.equal(result.noteSemantics.inventoryStatus,"held");
      assert.ok(result.noteSemantics.missingOriginalRows.some(row=>row.includes("NT-UNSELECTED-ORIGINAL")));
      assert.ok(result.missingChecks.includes("source_inventory_parser_semantics"));
      assert.ok(!result.missingChecks.includes("source_contract_context"));
      assert.ok(result.missingChecks.includes("compiler_semantics"));
      assert.equal(result.compilerSemantics?.status,"held_compiler_original_bytes");
      if(result.compilerSemantics?.status==="held_compiler_original_bytes")
        assert.deepEqual(result.compilerSemantics.missingOriginalRows,result.noteSemantics.missingOriginalRows);
      for(const capability of["canExecute","canAccept","canApply","canRollback"]as const)assert.equal(result[capability],false);
    });
  }finally{for(const root of moved.reverse())await rename(root+"-unavailable",root);}
  assert.deepEqual(await byteCatalog(restored.path),before);assert.deepEqual(f.calls(),{astra:0,sol:0});
},false,false,undefined,true,true));

test("new signed dependency inventory rejects omissions and preserves replay after an optional sibling Task",async()=>fixture(async f=>{
  assert.ok(f.input.dependencyInventoryRef);const a=f.authority(),preview=await a.preview(f.input);
  const missing={...f.input};delete missing.dependencyInventoryRef;
  await assert.rejects(a.confirm(missing,preview.previewSha256),/requires original dependency inventory/);
  assert.equal(await f.proofs.read(f.config.approvedPlan.requestId),null);
  const path=f.input.dependencyInventoryRef.split("#sha256=")[0]!,stagingPath=f.input.stagingRef!.split("#sha256=")[0]!;
  const original=await readFile(path),originalStaging=await readFile(stagingPath);
  const unusedOriginal=(JSON.parse(original.toString()) as TaskDependencyInventory).currentRows.find(row=>row.kind==="Task"&&row.id!==`NT-TASK-${f.config.runId.slice(5)}`);
  assert.ok(unusedOriginal);
  try{
    const inventory:TaskDependencyInventory=JSON.parse(original.toString()),unused=inventory.currentRows.find(row=>row.kind==="Task"&&
      !inventory.contextSources.some(source=>source.id===row.id));assert.ok(unused);
    inventory.currentRows=inventory.currentRows.filter(row=>row.id!==unused.id);inventory.effectiveRows=inventory.effectiveRows.filter(row=>row.id!==unused.id);
    delete inventory.fences.sourcesBefore[unused.path];delete inventory.fences.sourcesAfter[unused.path];
    inventory.universeDigest=canonicalTaskBindingHash({currentRows:inventory.currentRows,effectiveRows:inventory.effectiveRows});
    const bytes=Buffer.from(canonicalTaskBindingJson(inventory));await writeFile(path,bytes);
    const authority=JSON.parse(originalStaging.toString());authority.inventorySha256=hash(bytes);
    authority.epoch=canonicalTaskBindingHash({processor:inventory.fences.processorBefore,content:(await readFile(f.config.contextPack.path)).toString(),
      snapshot:JSON.parse((await readFile(f.sourcePath)).toString()),project:inventory.task.project,role:inventory.task.role,query:inventory.task.query,
      task_class:inventory.task.taskClass,allow_private:inventory.task.allowPrivate,exclude_optional_tasks:inventory.task.excludeOptionalTasks,inventorySha256:hash(bytes)});
    await writeFile(stagingPath,JSON.stringify(authority));
    const forged={...f.input,dependencyInventoryRef:await ref(path),stagingRef:await ref(stagingPath)};
    await assert.rejects(a.preview(forged),/inventory|candidate|compiler/i);
    assert.equal(await f.proofs.read(f.config.approvedPlan.requestId),null);
  }finally{await writeFile(path,original);await writeFile(stagingPath,originalStaging);}
  await a.confirm(f.input,preview.previewSha256);await f.createCheckout();
  const proofPath=join(f.proofs.root,`${f.config.approvedPlan.requestId}.json`),proof=await readFile(proofPath);
  const ownId=`NT-TASK-${f.config.runId.slice(5)}`,ownPath=join(f.vault,"80_Tasks",`${ownId}.md`),own=await readFile(ownPath,"utf8");
  const siblingId=`NT-TASK-${randomUUID()}`;await writeFile(join(f.vault,"80_Tasks",`${siblingId}.md`),own.replaceAll(ownId,siblingId));
  const unusedPath=join(f.vault,unusedOriginal.path);await writeFile(unusedPath,(await readFile(unusedPath,"utf8"))+"\nUnrelated template edit\n");
  await a.load(f.config);await unlink(unusedPath);
  const after=await a.load(f.config);assert.equal(after.config.binding.hash,f.config.binding.hash);
  assert.deepEqual(await readFile(path),original);assert.deepEqual(await readFile(proofPath),proof);
  const source=JSON.parse((await readFile(f.sourcePath)).toString()),required=source.sourceNotes.find((row:{kind:string})=>row.kind==="Spec");assert.ok(required);
  const newRequiredId="NEW-REQUIRED-001",newRequiredPath=join(f.vault,"00_System",`${newRequiredId}.md`);
  const requiredText=(await readFile(join(f.vault,required.path),"utf8")).replaceAll(required.id,newRequiredId);
  await mkdir(join(f.vault,"00_System"),{recursive:true});
  await writeFile(newRequiredPath,requiredText.includes("required: true")?requiredText:requiredText.replace("---\n","---\nrequired: true\n"));
  await assert.rejects(a.load(f.config),/inventory|仕様|契約|required|source|context/i);
  assert.deepEqual(await readFile(path),original);assert.deepEqual(await readFile(proofPath),proof);assert.deepEqual(f.calls(),{astra:0,sol:0});
}));

test("signed Knowledge selection keeps historical reads after revocation and holds fresh execution without changing old evidence", async () => fixture(async f => {
  assert.ok(f.input.knowledgeSelectionRef);
  const a = await f.confirm(); await f.createCheckout();
  const connected = await a.connect(f.config), proofPath = join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`);
  const originalProof = await readFile(proofPath), originalContext = await readFile(f.config.contextPack.path);
  assert.match(originalContext.toString(), /非適用: 創作/); assert.match(originalContext.toString(), /反例:/);
  assert.equal(originalContext.toString().includes(f.knowledgeRoot), false);
  let calls = 0;
  await connected.admitExecution(async () => { calls++; });
  const future = `NT-LESSON-${randomUUID()}`;
  await f.writeKnowledge(future, "candidate"); await f.writeKnowledge(future, "activate");
  await a.load(f.config); await connected.admitExecution(async () => { calls++; });
  assert.deepEqual(await readFile(f.config.contextPack.path), originalContext);
  const rawActive = await readFile(join(f.config.vault, "40_Lessons", `${f.initialLesson}.md`));
  const deprecated = await f.writeKnowledge(f.initialLesson, "deprecate", false);
  assert.deepEqual(await readFile(join(f.config.vault, "40_Lessons", `${f.initialLesson}.md`)), rawActive, "pending revocation precedes Vault publication");
  await a.load(f.config);
  await assert.rejects(connected.admitExecution(async () => { calls++; }), /Knowledge固定選択|Lessonの適用条件/);
  assert.equal(calls, 2, "revoked selection prevents the operation before it runs");
  await writeFile(join(f.config.vault, "40_Lessons", `${f.initialLesson}.md`), deprecated);
  await connected.admit(async () => "historical metadata remains admitted");
  await a.withConnectedReplay(f.config, async value => { assert.equal(value.contract.vaultId, `NT-TASK-${f.config.runId.slice(5)}`); });
  assert.deepEqual(await readFile(proofPath), originalProof);
  const selectedPath = f.input.knowledgeSelectionRef.split("#sha256=")[0]!, selectedBytes = await readFile(selectedPath);
  await writeFile(selectedPath, Buffer.concat([selectedBytes, Buffer.from(" ")]));
  await assert.rejects(a.load(f.config), /Task artifact changed/);
  await writeFile(selectedPath, selectedBytes);
  const keyPath = join(f.knowledgeRoot, "server-signing-key"), keyBytes = await readFile(keyPath);
  await writeFile(keyPath, Buffer.alloc(32, 17));
  await assert.rejects(a.load(f.config), /original Knowledge key differs/);
  await writeFile(keyPath, keyBytes);
  await a.load(f.config); assert.deepEqual(await readFile(proofPath), originalProof);
}, false, true));

test("Knowledge current-state check closes provider admission after an operation while historical reading remains available", async () => fixture(async f => {
  const a = await f.confirm(); await f.createCheckout(); const connected = await a.connect(f.config);
  let calls = 0;
  await assert.rejects(connected.admitExecution(async () => { calls++; await f.writeKnowledge(f.initialLesson, "deprecate", false); return "unpromoted remote result"; }),
    /Knowledge固定選択|Lessonの適用条件/);
  assert.equal(calls, 1); await a.load(f.config);
}, false, true));

test("exact signed approval retry authenticates original Knowledge after revocation before Task publication", async () => fixture(async f => {
  const a = f.authority(), preview = await a.preview(f.input);
  const original = await a.confirm(f.input, preview.previewSha256);
  const proofPath = join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`), originalBytes = await readFile(proofPath);
  await f.writeKnowledge(f.initialLesson, "deprecate", false);
  assert.deepEqual(await a.confirm(f.input, preview.previewSha256), original);
  await assert.rejects(a.completeStaged(f.input, preview.previewSha256), /Knowledge固定選択|Lessonの適用条件/);
  await assert.rejects(access(f.config.checkout), { code: "ENOENT" });
  await assert.rejects(access(join(f.config.vault, "80_Tasks", `NT-TASK-${f.config.runId.slice(5)}.md`)), { code: "ENOENT" });
  assert.deepEqual(await readFile(proofPath), originalBytes);
}, false, true));

test("V2 concrete approval precedes checkout creation and connects original signed authority to the runner", async () => fixture(async f => {
  const a = await f.confirm(); await assert.rejects(access(f.config.checkout));
  await f.createCheckout(); const connected = await a.connect(f.config);
  assert.equal(connected.contract.project, "fixture"); assert.equal(f.config.binding.projectId, "docs-project");
  assert.equal(connected.contract.approvedPlan.approvalRef, `user:http-task-plan:${f.config.approvedPlan.requestId}`);
  const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true });
  const trace: string[] = [], at = new Date().toISOString();
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0, roleLimits: { workers: 1, planners: 1 } } });
  const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid, supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
  const state = await runVersionedTask({ versionedTasks: true, config: f.config, ...connected, scheduler, proofs: f.proofs, turnTimeoutMs: 180_000,
    launch: async () => { trace.push("launch"); return { pid: process.pid, treeIdentity: tree,
      client: { initialize: async () => {}, discoverModels: async () => f.models,
        readChatgptAccountReference: async fn => fn(f.rawAccount),
        startThread: async () => ({ threadId: "worker-thread", requestedModel: f.model, resolvedModel: f.model, modelProvider: "openai", rerouted: false, observedEffort: f.effort }),
        startTurn: async () => { await writeFile(join(f.config.checkout, "docs", "result.txt"), "Task result"); return "worker-turn"; },
        waitForTurn: async () => ({ turnId: "worker-turn", status: "completed", finalText: "Fixture result", lastUsage: null, contextInputTokens: null, contextWindow: null }),
        waitForTurnOperations: async () => ({ turnId: "worker-turn", status: "completed", finalText: "Fixture result", lastUsage: null, contextInputTokens: null, contextWindow: null }) },
      stop: async () => ({ code: 0, signal: null, error: null, stderrBytes: 0, treeReceipt: { ...tree, activeProcesses: 0, rootCode: 0, at } }) }; },
    verify: async () => { const path = join(f.config.outputDir, "fixed-check.json");
      await writeFile(path, JSON.stringify({ runId: f.config.runId, baseSha: f.config.binding.baseSha, baseMatches: true,
        changedPaths: ["docs/result.txt"], outsideScope: [], requiredVerification: f.contract.verification,
        stoppedDuringVerification: false, mechanicalChecksPassed: true, humanAcceptance: null,
        checks: [...f.config.verification.map(({ requirement, program, args }) => ({ requirement, program, args, passed: true })),
          { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }] }));
      return { outcome: "passed", evidenceRef: await ref(path) }; } });
  assert.equal(state.status, "ready_for_review", JSON.stringify(state)); assert.equal(state.acceptedBy, null); assert.deepEqual(trace, ["launch"]);
  await assert.rejects(runVersionedTask({ versionedTasks: true, config: f.config, ...connected, scheduler, proofs: f.proofs, turnTimeoutMs: 1000 }), /automatic retry/);
  assert.equal((await a.load(f.config)).configSha256, connected.configSha256);
}));
test("V2 approval and replay use the original registry revision after model defaults and execution version change", async () => fixture(async f => {
  const a = await f.confirm(); await f.createCheckout(); const original = await a.connect(f.config), oldHash = f.config.binding.hash;
  await f.apply({ kind: "register_profile", profile: { id: "shared", version: 2, adapterId: "codex-app-server", adapterVersion: "negi-codex-adapter.1",
    providerId: "openai", accountRef: f.config.binding.roles.implementer.profile.accountRef, model: f.model, effort: "medium", requiredInputModalities: ["text"] } });
  const current = (await f.configuration.current())!; if (current.schema !== "negi-project-configuration/2") throw Error("missing");
  const second = current.modelRegistry.profiles.find(p => p.version === 2)!;
  await f.apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role: "implementer", profileId: second.id, profileVersion: 2, profileHash: second.hash } });
  await f.apply({ kind: "upsert", settings: { ...f.settings, title: "Updated immutable execution version" } });
  const next = (await f.configuration.current())!;
  assert.notEqual(next.projects[0].executionId, f.config.binding.projectId);
  const reopened = f.authority(true, next.hash), connected = await reopened.connect(f.config);
  assert.equal(connected.contract.project, "fixture"); assert.equal(f.config.binding.hash, oldHash);
  assert.equal(f.config.binding.roles.implementer.profile.effort, f.effort);
  assert.deepEqual(await reopened.applicationTarget(f.config), { repository: f.repo, configSha256: connected.configSha256 });
  await connected.admit(async () => {});
  const saved = await reopened.load(f.config); await reopened.confirm(f.input, saved.previewSha256);
  await assert.rejects(original.admit(async () => { throw Error("must not run"); }), /設定を保存済み/);
}, true));
test("same authority admits the pinned old Task after compatible model generation activation", async () => fixture(async f => {
  await f.confirm(); await f.createCheckout();
  const boot=(await f.configuration.current())!; assert.equal(boot.schema,"negi-project-configuration/2");
  if(boot.schema!=="negi-project-configuration/2")throw Error("versioned configuration required");
  const catalog=savedSetupCodexCatalog(f.models,new Date().toISOString(),f.config.binding.roles.coordinator.profile.accountRef);
  const generations=new RuntimeModelGenerations({configuration:f.configuration,boot,
    coordinatorHash:f.config.binding.roles.coordinator.profile.hash,catalogs:()=>[catalog]});
  const authority=f.authority(true,f.bootHash,generations),connected=await authority.connect(f.config);
  const originalConfig=JSON.stringify(f.config),proofPath=join(f.proofs.root,`${f.config.approvedPlan.requestId}.json`),proof=await readFile(proofPath);
  await f.apply({kind:"register_profile",profile:{id:"shared",version:2,adapterId:catalog.adapterId,adapterVersion:catalog.adapterVersion,
    providerId:"openai",accountRef:catalog.accountRef,model:f.model,effort:"medium",requiredInputModalities:["text"]}});
  const registered=(await f.configuration.current())!;if(registered.schema!=="negi-project-configuration/2")throw Error("registry required");
  const next=registered.modelRegistry.profiles.find(p=>p.id==="shared"&&p.version===2)!;
  await f.apply({kind:"set_role_binding",binding:{scope:{kind:"global"},role:"implementer",profileId:next.id,profileVersion:next.version,profileHash:next.hash}});
  const saved=(await f.configuration.current())!;let operations=0;
  await assert.rejects(connected.admitExecution(async()=>{operations++}),/設定を保存済み/);
  assert.equal(operations,0);await generations.activate(saved.hash);
  await connected.admitExecution(async()=>{operations++});assert.equal(operations,1);
  let finishQueue!:()=>void,failQueue!:(error:unknown)=>void;
  const queued=new Promise<void>((accept,reject)=>{finishQueue=accept;failQueue=reject;});
  await generations.withCurrentTurn(async()=>{
    generations.deferAfterTurn(()=>{
      void connected.admitExecution(async()=>{operations++;}).then(finishQueue,failQueue);
    });
    assert.equal(operations,1);
  });
  await queued;assert.equal(operations,2,"queued old Task receives fresh admission after Master releases its generation");
  assert.equal((await authority.load(f.config)).config.binding.roles.implementer.profile.effort,f.effort);
  assert.deepEqual(await authority.applicationTarget(f.config),{repository:f.repo,configSha256:connected.configSha256});
  const retry=await authority.load(f.config);await authority.confirm(f.input,retry.previewSha256,async()=>{throw Error("retry must not sign again")});
  assert.equal(JSON.stringify(f.config),originalConfig);assert.ok((await readFile(proofPath)).equals(proof));
},true));

test("V2 registered startup loads original authority without a scheduler or current model defaults", async () => fixture(async f => {
  const a = await f.confirm(); await f.createCheckout(); const original = await a.connect(f.config);
  const root = join(f.local.root, "task-state", "versioned-tasks", f.config.runId), path = join(root, "registration.json");
  await mkdir(root, { recursive: true });
  const registration = { schema: "negi-task-service-registration/2", title: original.title,
    config: f.config, configSha256: original.configSha256 };
  const bytes = JSON.stringify(registration) + "\n", approvalPath = join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`);
  const approval = await readFile(approvalPath), bindingHash = f.config.binding.hash;
  await assert.rejects(a.loadRegistered(f.config.runId), /ENOENT/);
  await writeFile(path, bytes);
  await f.apply({ kind: "register_profile", profile: { id: "shared", version: 2, adapterId: "codex-app-server",
    adapterVersion: "negi-codex-adapter.1", providerId: "openai", accountRef: f.config.binding.roles.implementer.profile.accountRef,
    model: f.model, effort: "medium", requiredInputModalities: ["text"] } });
  const registered = (await f.configuration.current())!;
  if (registered.schema !== "negi-project-configuration/2") throw Error("registry missing");
  const profile = registered.modelRegistry.profiles.find(p => p.version === 2)!;
  await f.apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role: "implementer",
    profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
  const reopened = f.authority(true, (await f.configuration.current())!.hash);
  const loaded = await reopened.loadRegistered(f.config.runId);
  assert.deepEqual(loaded, { config: f.config, configSha256: original.configSha256, title: original.title, contract: original.contract });
  assert.equal(loaded.config.binding.hash, bindingHash);
  assert.equal(loaded.config.binding.roles.implementer.profile.effort, f.effort);
  await assert.rejects(access(f.config.schedulerPath));
  for (const invalid of ["../escape", "/absolute", "", "x".repeat(101)])
    await assert.rejects(reopened.loadRegistered(invalid), /registered run identity invalid/);
  for (const changed of [{ ...registration, title: "Replaced display title" },
    { ...registration, configSha256: "0".repeat(64) }, { ...registration, extra: true },
    { ...registration, config: { ...f.config, runId: "other-run" } }]) {
    await writeFile(path, JSON.stringify(changed));
    await assert.rejects(reopened.loadRegistered(f.config.runId));
  }
  await writeFile(path, bytes);
  const alias = join(root, "registration-alias.json"); await link(path, alias);
  try { await assert.rejects(reopened.loadRegistered(f.config.runId), /unsafe/); } finally { await unlink(alias); }
  const plannerPath = join(f.plannerProofs.root, `${f.plannerId}.json`), planner = await readFile(plannerPath);
  await writeFile(plannerPath, planner.toString("utf8").replace("fixture-planner-only", "tampered-planner-only"));
  try { await assert.rejects(reopened.loadRegistered(f.config.runId)); } finally { await writeFile(plannerPath, planner); }
  assert.deepEqual(await reopened.loadRegistered(f.config.runId), loaded);
  assert.equal(await readFile(path, "utf8"), bytes);
  assert.ok((await readFile(approvalPath)).equals(approval));
  await assert.rejects(access(f.config.schedulerPath));
}));
test("V2 writers stay off and require exact concrete preview and independent planner authority", async () => fixture(async f => {
  const a = f.authority(), preview = await a.preview(f.input);
  await assert.rejects(f.authority(false).confirm(f.input, preview.previewSha256), /writer is held/);
  await assert.rejects(a.confirm(f.input, "0".repeat(64)), /preview changed/);
  await assert.rejects(a.preview({ ...f.input, plannerEvidenceRef: randomUUID() }), /planner\/call authority/);
  await assert.rejects(access(join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`)));
  await writeFile(f.planPath, "changed after preview");
  const changed = { ...f.input, planRef: await ref(f.planPath) };
  await assert.rejects(a.confirm(changed, preview.previewSha256), /planner\/call authority|Planner proposal differs/);
}));
test("V2 original authority rejects unsigned and legacy receipts, tampered artifacts and signing-key replacement", async () => fixture(async f => {
  const a = f.authority();
  await assert.rejects(a.load(f.config), /ENOENT/);
  const legacyId = randomUUID(), legacy = structuredClone(f.config); legacy.approvedPlan.requestId = legacyId;
  await f.proofs.createCommitted({ id: legacyId, action: "operation", caseId: `task-plan:${legacy.runId}`, runId: legacy.runId,
    artifactSha256: legacy.binding.contractSha256, verificationRef: null, data: { domain: "task-authoring", config: JSON.stringify(legacy) } });
  await assert.rejects(a.load(legacy), /original signed Task approval differs/);
  const preview = await a.preview(f.input); await a.confirm(f.input, preview.previewSha256);
  await a.confirm(f.input, preview.previewSha256); // receipt-only crash/retry, still no checkout mutation
  await assert.rejects(access(f.config.checkout)); await f.createCheckout();
  await a.confirm(f.input, preview.previewSha256); // exact published receipt, never a second approval
  const keyPath = join(f.proofs.root, "server-signing-key"), key = await readFile(keyPath);
  await unlink(keyPath); await writeFile(keyPath, Buffer.alloc(32, 9));
  await assert.rejects(a.load(f.config), /key changed/);
  await writeFile(keyPath, key); // restore exact bytes only for the next independent tamper checks
  const receiptPath = join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`), receipt = await readFile(receiptPath);
  await writeFile(receiptPath, receipt.toString("utf8").replace("task-authoring-v2", "task-authoring-v1"));
  await assert.rejects(a.load(f.config), /signature/); await writeFile(receiptPath, receipt);
  const snapshot = await readFile(f.config.snapshot);
  const changed = JSON.parse(snapshot.toString("utf8")); changed.contract.acceptance = ["different acceptance"];
  await writeFile(f.config.snapshot, JSON.stringify(changed)); await assert.rejects(a.load(f.config), /snapshot differs/);
  await writeFile(f.config.snapshot, snapshot);
  const plan = await readFile(f.planPath); await writeFile(f.planPath, "substituted plan");
  await assert.rejects(a.load(f.config), /artifact changed/i); await writeFile(f.planPath, plan);
  const spec = await readFile(f.spec); await writeFile(f.spec, spec.toString("utf8") + "changed source\n");
  await assert.rejects(a.load(f.config), /source changed|authority changed/);
}));
for (const changed of ["Vault source", "Knowledge selection"] as const) {
  test(`V2 readonly compiler pair rejects changed ${changed} before returning authority`, async () => fixture(async f => {
    await f.confirm(); await f.createCheckout();
    const target = changed === "Vault source" ? f.spec : f.input.knowledgeSelectionRef!.split("#sha256=")[0]!;
    const original = await readFile(target); let mutate = true, entered = false;
    const reader = new VersionedTaskAuthority({ configuration: f.configuration, bootHash: f.bootHash, proofs: f.proofs,
      knowledgeProofDirectory: f.knowledgeRoot, verifyPlanner: async request => {
        const result = await f.verifyPlanner(request);
        if (mutate) { mutate = false; await writeFile(target, Buffer.concat([original, Buffer.from("\nchanged between compiler stages\n")])); }
        return result;
      } });
    try {
      await assert.rejects(reader.withConnectedReplay(f.config, async () => { entered = true; }), /Task source changed or context changed|Vault context or authority changed|artifact changed/i);
      assert.equal(entered, false, "a changed authentication must not expose its readonly connection");
    } finally { await writeFile(target, original); }
    assert.equal(await reader.withConnectedReplay(f.config, async () => true), true, "a new independent authentication can read the restored original");
  }, false, changed === "Knowledge selection"));
}

test("V2 preview binds complete original proposal bytes and rejects a different contract with the same plan", async () => fixture(async f => {
  const authority = f.authority(), preview = await authority.preview(f.input);
  assert.deepEqual(preview.proposal, f.proposal);
  const changed = structuredClone(f.proposal); changed.task.objective = "different objective with identical implementation plan";
  await writeFile(f.proposalPath, JSON.stringify(changed));
  await assert.rejects(authority.preview({ ...f.input, proposalRef: await ref(f.proposalPath) }), /Planner proposal differs/);
  await writeFile(f.proposalPath, JSON.stringify(f.proposal));
  const alteredTitle = structuredClone(f.proposal); alteredTitle.task.title = "different concrete preview title";
  await writeFile(f.proposalPath, JSON.stringify(alteredTitle));
  await assert.rejects(authority.preview({ ...f.input, proposalRef: await ref(f.proposalPath) }), /planner\/call authority/);
  await writeFile(f.proposalPath, JSON.stringify(f.proposal) + "\n");
  await assert.rejects(authority.preview({ ...f.input, proposalRef: await ref(f.proposalPath) }), /original proposal bytes/);
}));
test("archived oversized valid-HMAC human approval retains the native 24KB rejection", {skip:process.platform!=="win32"}, async () => fixture(async f => {
  const authority=await f.confirm(),id=f.config.approvedPlan.requestId,proofPath=join(f.proofs.root,`${id}.json`);
  const original=await readFile(proofPath),key=await readFile(join(f.proofs.root,"server-signing-key")),receipt=await f.proofs.read(id);
  assert.ok(receipt);assert.ok(original.length<24_001);
  // JSON whitespace preserves the original receipt and HMAC. Only the envelope
  // size changes, so an archive-only increase to 2MB would accept this fixture.
  const oversized=Buffer.concat([original,Buffer.alloc(24_001-original.length,0x20)]);
  assert.deepEqual(decodeHumanReviewReceipt(id,oversized,key,2_000_000),receipt);
  try{
    await writeFile(proofPath,oversized);
    await assert.rejects(authority.load(f.config),/Review receipt file is invalid/);
    const setupBefore=await byteCatalog(f.local.root),vaultBefore=await byteCatalog(f.vault),repoBefore=await byteCatalog(f.repo);
    const backup=await backupSavedStorage(f.local.root,join(f.root,"oversized-approval-backup"));
    const restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"oversized-approval-archive"));
    const archiveBefore=await byteCatalog(restored.path);
    await assert.rejects(withReadOnlyArchive(restored.path,backup.sha256,snapshot=>readArchivedTaskApprovalInputs(snapshot,f.config)),
      /Archived review receipt exceeds bound/);
    assert.deepEqual(await byteCatalog(restored.path),archiveBefore);
    assert.deepEqual(await byteCatalog(f.local.root),setupBefore);assert.deepEqual(await byteCatalog(f.vault),vaultBefore);
    assert.deepEqual(await byteCatalog(f.repo),repoBefore);assert.deepEqual(await readFile(proofPath),oversized);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await writeFile(proofPath,original);}
  assert.deepEqual(await f.proofs.read(id),receipt);
},true));

test("V2 signed authority checks full contract, adopted plan and event registration, including on replay", async () => fixture(async f => {
  const a = await f.confirm(); await f.createCheckout(); const connected = await a.connect(f.config);
  const identity = { runId: f.config.runId, configSha256: connected.configSha256, binding: f.config.binding };
  const event = versionedTaskEvent(identity, "create", new Date().toISOString(), { type: "create", configSha256: connected.configSha256,
    binding: f.config.binding, contract: connected.contract });
  assert.equal(await connected.verifyBinding({ event, state: null, events: [] }), true);
  const changed = structuredClone(event); if (changed.action.type !== "create") throw Error("missing");
  changed.action.contract.objective = "self-declared replacement";
  assert.equal(await connected.verifyBinding({ event: changed, state: null, events: [] }), false);
  const plan = versionedTaskEvent(identity, "plan", new Date().toISOString(), { type: "adopt_approved_plan", approvalRef: connected.contract.approvedPlan.approvalRef, outputRef: "invented" });
  assert.equal(await connected.verifyBinding({ event: plan, state: null, events: [] }), false);
}));
test("V2 append review closes two fresh authorities before writing and never borrows a readonly scope", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const connected = await authority.connect(f.config);
  const path = join(f.root, "append-review.jsonl"), identity = { runId: f.config.runId, configSha256: connected.configSha256, binding: f.config.binding };
  const ledger = new VersionedFileTaskLedger(path, { versionedTasks: true, verifyBinding: connected.verifyBinding,
    withBindingReplay: connected.withBindingReplay, withBindingAppendReview: connected.withBindingAppendReview });
  const create = versionedTaskEvent(identity, "create", new Date().toISOString(),
    { type: "create", configSha256: connected.configSha256, binding: f.config.binding, contract: connected.contract });
  let state = await ledger.append(create); const original = await readFile(path), load = authority.load.bind(authority);
  let loads = 0;
  authority.load = async config => { loads++; assert.deepEqual(await readFile(path), original); return load(config); };
  const plan = versionedTaskEvent(state, "plan", new Date().toISOString(), { type: "adopt_approved_plan",
    approvalRef: connected.contract.approvedPlan.approvalRef, outputRef: connected.plan.outputRef });
  try { state = await ledger.append(plan); } finally { authority.load = load; }
  assert.equal(loads, 2, "prefix replay and incoming event share only this append's opening and closing checks");
  const published = await readFile(path); assert.equal(published.toString().trim().split("\n").length, 2);
  const stop = versionedTaskEvent(state, "stop", new Date().toISOString(), { type: "stop", reason: "fixture" });
  await assert.rejects(connected.withBindingReplay(() => ledger.append(stop)), /outside a readonly or append scope/);
  await assert.rejects(authority.withConnectedReplay(f.config, () => ledger.append(stop)), /outside a readonly or append scope/);
  assert.deepEqual(await readFile(path), published);
  await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
}));

test("V2 closing append authority rejects changed inputs before any incoming bytes are written", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const connected = await authority.connect(f.config);
  const path = join(f.root, "append-review-held.jsonl"), identity = { runId: f.config.runId, configSha256: connected.configSha256, binding: f.config.binding };
  const ledger = new VersionedFileTaskLedger(path, { versionedTasks: true, verifyBinding: connected.verifyBinding,
    withBindingReplay: connected.withBindingReplay, withBindingAppendReview: connected.withBindingAppendReview });
  const state = await ledger.append(versionedTaskEvent(identity, "create", new Date().toISOString(),
    { type: "create", configSha256: connected.configSha256, binding: f.config.binding, contract: connected.contract }));
  const prefix = await readFile(path), plan = await readFile(f.planPath), load = authority.load.bind(authority);
  let calls = 0;
  authority.load = async config => { if (++calls === 2) await writeFile(f.planPath, "changed at append closing boundary"); return load(config); };
  try {
    await assert.rejects(ledger.append(versionedTaskEvent(state, "plan", new Date().toISOString(),
      { type: "adopt_approved_plan", approvalRef: connected.contract.approvedPlan.approvalRef, outputRef: connected.plan.outputRef })));
    assert.equal(calls, 2); assert.deepEqual(await readFile(path), prefix);
    await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
  } finally { authority.load = load; await writeFile(f.planPath, plan); }
}));

test("V2 append review expires detached binding checks and authenticates concurrent calls independently", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const connected = await authority.connect(f.config);
  const create = versionedTaskEvent({ runId: f.config.runId, configSha256: connected.configSha256, binding: f.config.binding },
    "create", new Date().toISOString(), { type: "create", configSha256: connected.configSha256, binding: f.config.binding, contract: connected.contract });
  const review = { event: create, state: null, events: [] };
  let release!: () => void, escaped!: Promise<boolean>;
  const gate = new Promise<void>(done => { release = done; });
  await connected.withBindingAppendReview(async () => {
    await connected.withBindingReplay(async () => {
      assert.equal(await connected.verifyBinding(review), true);
      escaped = (async () => { await gate; return connected.verifyBinding(review); })();
    });
    await assert.rejects(connected.withBindingAppendReview(async () => {}), /outside a readonly or append scope/);
  });
  const original = await readFile(f.planPath);
  try {
    await writeFile(f.planPath, "changed after append proof checks"); release(); await assert.rejects(escaped);
  } finally { release(); await writeFile(f.planPath, original); }
  let inside!: () => void, finish!: () => void;
  const entered = new Promise<void>(done => { inside = done; }), pending = new Promise<void>(done => { finish = done; });
  const first = connected.withBindingAppendReview(async () => { inside(); await pending; }); await entered;
  try {
    await writeFile(f.planPath, "changed while another append review is active");
    let second = false;
    await assert.rejects(connected.withBindingAppendReview(async () => { second = true; })); assert.equal(second, false);
    finish(); await assert.rejects(first);
  } finally { finish(); await writeFile(f.planPath, original); }
}));

test("V2 binding replay authenticates both boundaries, rejects changed sources and expires escaped callbacks", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout();
  const connected = await authority.connect(f.config), load = authority.load.bind(authority);
  let loads = 0;
  authority.load = async config => { loads++; return load(config); };
  const event = versionedTaskEvent({ runId: f.config.runId, configSha256: connected.configSha256, binding: f.config.binding },
    "create", new Date().toISOString(), { type: "create", configSha256: connected.configSha256, binding: f.config.binding, contract: connected.contract });
  const review = { event, state: null, events: [] };
  let release = () => {}, escaped!: Promise<boolean>;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await connected.withBindingReplay(async () => {
    for (let index = 0; index < 20; index++) assert.equal(await connected.verifyBinding(review), true);
    const forged = structuredClone(review); forged.event.taskBinding.configSha256 = "0".repeat(64);
    assert.equal(await connected.verifyBinding(forged), false);
    escaped = (async () => { await gate; return connected.verifyBinding(review); })();
  });
  assert.equal(loads, 2, "one replay must not recompile the same authority for every event");
  const plan = await readFile(f.planPath);
  await writeFile(f.planPath, "changed after the replay completed");
  release(); await assert.rejects(escaped); assert.equal(loads, 3);
  let entered = false;
  await assert.rejects(connected.withBindingReplay(async () => { entered = true; })); assert.equal(entered, false);
  await writeFile(f.planPath, plan);
  await assert.rejects(connected.withBindingReplay(async () => {
    assert.equal(await connected.verifyBinding(review), true);
    await writeFile(f.planPath, "changed during replay");
  }));
  await writeFile(f.planPath, plan);
  assert.equal(await connected.verifyBinding(review), true);
  const beforeFailure = loads;
  await assert.rejects(connected.withBindingReplay(async () => {
    await writeFile(f.planPath, "changed during a failed operation evidence check");
    throw Error("operation evidence failure");
  }));
  assert.equal(loads - beforeFailure, 2, "a failed evidence check must still close and authenticate the replay boundary");
  await writeFile(f.planPath, plan);
}));

test("V2 binding replay scopes do not share a cached authority across concurrent readers", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const connected = await authority.connect(f.config);
  let entered = () => {}, release = () => {};
  const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
  const first = connected.withBindingReplay(async () => { entered(); await gate; });
  await started;
  const plan = await readFile(f.planPath);
  try {
    await writeFile(f.planPath, "changed while another reader is inside its replay");
    let ran = false;
    await assert.rejects(connected.withBindingReplay(async () => { ran = true; }));
    assert.equal(ran, false);
    release(); await assert.rejects(first);
  } finally { release(); await writeFile(f.planPath, plan); }
}));

test("V2 authoring parent admits only the original prepared child and rechecks legacy markers", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout();
  const parent = join(f.configuration.setup.root, "worktrees"), digest = (await authority.load(f.config)).configSha256;
  const path = join(f.configuration.setup.root, "authoring", "runs", f.config.runId, "worktree-created.json");
  const expected = { schema:"negi-task-worktree/2", configSha256:digest, bindingHash:f.config.binding.hash, baseSha:f.config.binding.baseSha };
  // This legacy approval has no stagedTaskRef. Ordinary historical replay can
  // read it, but the authoring parent exemption still requires owned preparation.
  await assert.rejects(authority.verifyPreparedAuthoringWorktree(f.config,parent,digest), /authoring worktree marker/);
  await writeFile(path,JSON.stringify(expected)); const original = await readFile(path);
  assert.equal(await authority.verifyPreparedAuthoringWorktree(f.config,parent,digest),true);
  assert.equal(await authority.verifyPreparedAuthoringWorktree(f.config,f.config.checkout,digest),false);
  assert.equal(await authority.verifyPreparedAuthoringWorktree(f.config,f.configuration.setup.root,digest),false);
  await assert.rejects(authority.verifyPreparedAuthoringWorktree(f.config,parent,"0".repeat(64)), /digest changed/);
  const load = authority.load.bind(authority); let calls = 0;
  authority.load = async config => {
    const result = await load(config);
    if (++calls === 2) await writeFile(path,JSON.stringify({...expected,bindingHash:"0".repeat(64)}));
    return result;
  };
  try { await assert.rejects(authority.verifyPreparedAuthoringWorktree(f.config,parent,digest), /marker changed during authentication/); }
  finally { authority.load=load; await writeFile(path,original); }
  assert.deepEqual(await readFile(path),original);
  assert.equal(await authority.verifyPreparedAuthoringWorktree(f.config,parent,digest),true);
}, true));

test("V2 connected replay authenticates connection and journal as one read with two boundaries", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const initial = await authority.connect(f.config);
  const path = join(f.root, "connected-replay.jsonl");
  const event = versionedTaskEvent({ runId: f.config.runId, configSha256: initial.configSha256, binding: f.config.binding },
    "create", new Date().toISOString(), { type: "create", configSha256: initial.configSha256, binding: f.config.binding, contract: initial.contract });
  const writer = new VersionedFileTaskLedger(path, { versionedTasks: true, verifyBinding: initial.verifyBinding, withBindingReplay: initial.withBindingReplay });
  await writer.append(event); const originalBytes = await readFile(path), load = authority.load.bind(authority);
  let loads = 0; authority.load = async config => { loads++; return load(config); };
  const state = await authority.withConnectedReplay(f.config, async connected => {
    assert.equal(connected.configSha256, initial.configSha256);
    const reader = new VersionedFileTaskLedger(path, { versionedTasks: true, verifyBinding: connected.verifyBinding, withBindingReplay: connected.withBindingReplay });
    const saved = await reader.read(); assert.equal(saved.events.length, 1);
    const forged = structuredClone(saved.events[0]); forged.taskBinding.configSha256 = "0".repeat(64);
    assert.equal(await connected.verifyBinding({ event: forged, state: null, events: [] }), false);
    return saved.state;
  });
  assert.equal(state!.binding.hash, f.config.binding.hash); assert.equal(loads, 2);
  assert.deepEqual(await readFile(path), originalBytes);
  const plan = await readFile(f.planPath); let entered = false;
  await writeFile(f.planPath, "changed before next connected read");
  await assert.rejects(authority.withConnectedReplay(f.config, async () => { entered = true; })); assert.equal(entered, false);
  await writeFile(f.planPath, plan);
  const beforeFailure = loads;
  await assert.rejects(authority.withConnectedReplay(f.config, async () => {
    await writeFile(f.planPath, "changed during connected read"); throw Error("read evidence failed");
  }));
  assert.equal(loads - beforeFailure, 2); await writeFile(f.planPath, plan);
  assert.deepEqual(await readFile(path), originalBytes);
}));

test("V2 nested connected reads share only their enclosing read and expire independently", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout();
  const load = authority.load.bind(authority), plan = await readFile(f.planPath);
  let loads = 0; authority.load = async config => { loads++; return load(config); };
  let release!: () => void, escaped!: Promise<unknown>;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await authority.withConnectedReplay(f.config, async outer => {
    await authority.withConnectedReplay(f.config, async inner => {
      assert.equal(inner, outer);
      escaped = (async () => { await gate; return authority.withConnectedReplay(f.config, async () => "escaped"); })();
    });
    assert.equal(loads, 1, "nested readonly projections use the opening authority");
    await writeFile(f.planPath, "changed after nested connected read ended");
    release(); await assert.rejects(escaped);
    let entered = false;
    await assert.rejects(authority.withConnectedReplay({ ...f.config, runId: "foreign-run" }, async () => { entered = true; }));
    assert.equal(entered, false, "different config never inherits authority");
    // Ordinary connections used by writers stay fresh even inside a read.
    await assert.rejects(authority.connect(f.config));
    await writeFile(f.planPath, plan);
  });
  const before = loads;
  await assert.rejects(authority.withConnectedReplay(f.config, async () => {
    await authority.withConnectedReplay(f.config, async () => { await writeFile(f.planPath, "changed inside nested read"); });
  }));
  assert.equal(loads - before, 2, "the outer closing boundary still rejects source drift");
  await writeFile(f.planPath, plan);
  let finishChild!: () => void, detached!: Promise<unknown>;
  const childGate = new Promise<void>(resolve => { finishChild = resolve; });
  await authority.withConnectedReplay(f.config, async () => {
    // The child starts while the parent is active, but outlives that read.
    detached = authority.withConnectedReplay(f.config, async () => { await childGate; return "expired value"; });
  });
  await writeFile(f.planPath, "changed after parent connected read ended");
  const rejected = assert.rejects(detached, /enclosing readonly read expired/);
  finishChild(); await rejected;
  await writeFile(f.planPath, plan);
}));

test("V2 connected replay rechecks its prepared worktree marker after nested projection", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout();
  const path = join(f.configuration.setup.root, "authoring", "runs", f.config.runId, "worktree-created.json");
  const expected = { schema: "negi-task-worktree/2", configSha256: (await authority.load(f.config)).configSha256,
    bindingHash: f.config.binding.hash, baseSha: f.config.binding.baseSha };
  await writeFile(path, JSON.stringify(expected));
  await assert.rejects(authority.withConnectedReplay(f.config, async () => {
    await writeFile(path, JSON.stringify({ ...expected, baseSha: "0".repeat(40) }));
    await authority.withConnectedReplay(f.config, async () => "nested projection");
  }), /prepared worktree marker/);
  await writeFile(path, JSON.stringify(expected));
  assert.equal(await authority.withConnectedReplay(f.config, async () => "valid"), "valid");
}));

test("V2 connected replay expires nested escapes and never shares authority across concurrent calls", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const initial = await authority.connect(f.config);
  const event = versionedTaskEvent({ runId: f.config.runId, configSha256: initial.configSha256, binding: f.config.binding },
    "create", new Date().toISOString(), { type: "create", configSha256: initial.configSha256, binding: f.config.binding, contract: initial.contract });
  const review = { event, state: null, events: [] }, plan = await readFile(f.planPath);
  let escaped!: Promise<boolean>, release!: () => void;
  const gate = new Promise<void>(accept => { release = accept; });
  await authority.withConnectedReplay(f.config, async connected => {
    await connected.withBindingReplay(async () => { escaped = (async () => { await gate; return connected.verifyBinding(review); })(); });
    await writeFile(f.planPath, "changed after nested journal replay ended");
    release(); await assert.rejects(escaped); await writeFile(f.planPath, plan);
    assert.equal(await connected.verifyBinding(review), true);
  });
  let entered!: () => void, finish!: () => void;
  const inside = new Promise<void>(accept => { entered = accept; }), pending = new Promise<void>(accept => { finish = accept; });
  const first = authority.withConnectedReplay(f.config, async () => { entered(); await pending; }); await inside;
  try {
    await writeFile(f.planPath, "changed while another connected reader is active"); let second = false;
    await assert.rejects(authority.withConnectedReplay(f.config, async () => { second = true; })); assert.equal(second, false);
    finish(); await assert.rejects(first);
  } finally { finish(); await writeFile(f.planPath, plan); }
}));

test("V2 replay rejects Vault changes made during operation evidence verification without changing the journal", async () => fixture(async f => {
  const authority = await f.confirm(); await f.createCheckout(); const connected = await authority.connect(f.config);
  const spec = join(f.vault, "10_Projects", "spec.md"), original = await readFile(spec), path = join(f.root, "scope-replay.jsonl");
  let mutate = false;
  const ledger = new VersionedFileTaskLedger(path, { versionedTasks: true, verifyBinding: connected.verifyBinding,
    withBindingReplay: connected.withBindingReplay, verifyProviderIdentity: async () => {
      if (mutate) await writeFile(spec, Buffer.concat([original, Buffer.from("\nChanged during evidence verification\n")])); return true;
    } });
  let state = await ledger.append(versionedTaskEvent({ runId: f.config.runId, configSha256: connected.configSha256, binding: f.config.binding },
    "create", new Date().toISOString(), { type: "create", configSha256: connected.configSha256, binding: f.config.binding, contract: connected.contract }));
  const append = async (key: string, action: Parameters<typeof versionedTaskEvent>[3]) => {
    state = await ledger.append(versionedTaskEvent(state, key, new Date().toISOString(), action));
  };
  await append("plan", { type: "adopt_approved_plan", approvalRef: connected.contract.approvedPlan.approvalRef, outputRef: connected.plan.outputRef });
  await append("intent", { type: "dispatch_intent", attemptId: "attempt", requestSha256: "4".repeat(64) });
  await append("thread", { type: "bind_thread", attemptId: "attempt", threadId: "thread", responseSha256: "5".repeat(64), evidenceRef: "fixture-thread-proof" });
  const bytes = await readFile(path); mutate = true;
  try { await assert.rejects(ledger.read()); assert.deepEqual(await readFile(path), bytes); }
  finally { mutate = false; await writeFile(spec, original); }
  assert.equal((await ledger.read()).events.length, 4);
}));

test("V2 source authority rejects linked evidence, command substitution, wrong paths and namespace mismatch before signing", async () => fixture(async f => {
  const a = f.authority();
  await link(f.planPath, join(f.root, "plan-hardlink")); await assert.rejects(a.preview(f.input), /artifact unsafe/i);
  await unlink(join(f.root, "plan-hardlink"));
  const commands = structuredClone(f.input); commands.config.verification[0].args = ["--eval", "process.exit(0)"];
  await assert.rejects(a.preview(commands), /fixed checks/);
  const paths = structuredClone(f.input); paths.config.checkout = f.repo;
  await assert.rejects(a.preview(paths), /execution paths/);
  const snapshot = JSON.parse(await readFile(f.config.snapshot, "utf8")); snapshot.contract.project = "docs-project";
  await writeFile(f.config.snapshot, JSON.stringify(snapshot)); await assert.rejects(a.preview(f.input), /snapshot differs/);
  await assert.rejects(access(join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`)));
}));
test("V2 confirmation rechecks active Vault sources after the independent planner receipt verification", async () => fixture(async f => {
  const a = new VersionedTaskAuthority({ configuration: f.configuration, bootHash: f.bootHash, proofs: f.proofs, versionedTasks: true,
    verifyPlanner: async request => { const result = await f.verifyPlanner(request);
      await writeFile(f.spec, (await readFile(f.spec, "utf8")) + "source changed during planner verification\n"); return result; } });
  await assert.rejects(a.preview(f.input), /source changed|authority changed/);
  await assert.rejects(access(join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`)));
}));
test("V2 new approval preserves stale, dirty and pre-existing source/worktree state", async () => fixture(async f => {
  const a = f.authority(), preview = await a.preview(f.input);
  await writeFile(join(f.repo, "docs", "existing.txt"), "user work");
  await assert.rejects(a.confirm(f.input, preview.previewSha256), /base changed or source repository is dirty/);
  assert.equal(await readFile(join(f.repo, "docs", "existing.txt"), "utf8"), "user work");
  git(f.repo, ["add", "docs/existing.txt"]); git(f.repo, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "new base"]);
  await assert.rejects(a.confirm(f.input, preview.previewSha256), /base changed/);
  await f.createCheckout(); await assert.rejects(a.confirm(f.input, preview.previewSha256), /checkout already exists/);
  assert.equal(git(f.config.checkout, ["rev-parse", "HEAD"]), f.config.binding.baseSha);
  await assert.rejects(access(join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`)));
}));
test("V2 confirmation shares the legacy writer and human approval catalog capacity", async () => fixture(async f => {
  const a = f.authority(), preview = await a.preview(f.input), writer = join(f.local.root, "authoring", "writer.lock");
  await writeFile(writer, "existing writer");
  await assert.rejects(a.confirm(f.input, preview.previewSha256), /EEXIST/);
  assert.equal(await readFile(writer, "utf8"), "existing writer"); await unlink(writer);
  for (let i = 0; i < 100; i++) await f.proofs.create({ id: randomUUID(), action: "operation", caseId: "fixture-existing-approval", runId: String(i),
    artifactSha256: "a".repeat(64), verificationRef: null, data: { domain: "fixture-existing-human-approval" } });
  await assert.rejects(a.confirm(f.input, preview.previewSha256), /shared human approval catalog is full/);
  await assert.rejects(access(join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`))); await assert.rejects(access(writer));
}));
test("exact signed V2 retries remain read-only with leftover configuration and authoring writers", async () => fixture(async f => {
  const authority = f.authority(), preview = await authority.preview(f.input);
  const confirmed = await authority.confirm(f.input, preview.previewSha256);
  const writer = join(f.local.root, "authoring", "writer.lock"), configurationWriter = join(f.local.root, "configuration-writer.lock");
  await writeFile(writer, "preserve authoring writer"); await writeFile(configurationWriter, "preserve configuration writer");
  try {
    assert.deepEqual(await authority.confirm(f.input, preview.previewSha256), confirmed);
    await assert.rejects(authority.confirm(f.input, "0".repeat(64)), /existing concrete approval differs/);
    await assert.rejects(authority.confirm({ ...f.input, plannerEvidenceRef: "different" }, preview.previewSha256), /existing concrete approval differs/);
    assert.equal(await readFile(writer, "utf8"), "preserve authoring writer");
    assert.equal(await readFile(configurationWriter, "utf8"), "preserve configuration writer");
  } finally { await unlink(writer); await unlink(configurationWriter); }
}));
test("writer stat failure closes its handle and preserves the unknown lock for explicit recovery", async t => fixture(async f => {
  const probe = await open(join(f.local.root, "probe"), "wx"), prototype = Object.getPrototypeOf(probe);
  await probe.close();
  let captured: typeof probe | undefined;
  const mocked = t.mock.method(prototype, "stat", async function (this: typeof probe) { captured = this; throw Error("injected fstat failure"); });
  const writerAuthority = f.authority() as unknown as { withApprovalWriter<T>(operation: () => Promise<T>): Promise<T> };
  try { await assert.rejects(writerAuthority.withApprovalWriter(async () => assert.fail("must not publish")), /identity unavailable.*recovery/); }
  finally { mocked.mock.restore(); }
  assert.ok(captured); await assert.rejects(captured.stat(), /closed|EBADF/);
  const writer = join(f.local.root, "authoring", "writer.lock"); await access(writer);
  await assert.rejects(writerAuthority.withApprovalWriter(async () => {}), /EEXIST/);
  await unlink(writer);
}));


test("prepared runtime worktree requires original authority and signed preparation, with writer held", async () => fixture(async f => {
  const reader = f.authority(false);
  await assert.rejects(reader.prepareRuntimeWorktree(f.config));
  await f.confirm();
  await assert.rejects(reader.prepareRuntimeWorktree(f.config));
  await f.createCheckout();
  assert.equal(Reflect.get(reader, "options"), undefined);
  Reflect.set(reader, "options", { configuration: { setup: { root: join(f.root, "unapproved") } } });
  for (const name of ["loadApproved", "authenticate", "trace"])
    Reflect.set(reader, name, () => { throw Error("ordinary property must not replace private authority"); });
  const input = structuredClone(f.config), capability = await reader.prepareRuntimeWorktree(input);
  assert(Object.isFrozen(capability));
  assert.deepEqual(Object.keys(capability), ["schema"]);
  const data = readPreparedTaskWorktree(capability);
  assert.equal(data.checkout, f.config.checkout); assert.equal(data.bindingHash, f.config.binding.hash);
  assert.equal(data.configSha256, (await reader.load(f.config)).configSha256);
  assert.equal(data.executionEnabled, false); assert.equal(data.diagnosticOnly, true);
  input.checkout = join(f.local.root, "unapproved");
  await writeFile(join(f.config.checkout, "docs", "allowed-edit.txt"), "worktree edits do not change ownership\n");
  await assertPreparedTaskWorktreeUnchanged(capability);
  const other = await reader.prepareRuntimeWorktree(f.config), claim = claimPreparedTaskWorktree(capability);
  assert.throws(() => claimPreparedTaskWorktree(other), /already claimed/);
  assert.throws(() => releasePreparedTaskWorktreeClaim({ ...claim }), /original active/);
  await assert.rejects(assertPreparedTaskWorktreeClaimUnchanged(other, claim), /claim differs/);
  await assertPreparedTaskWorktreeClaimUnchanged(capability, claim);
  releasePreparedTaskWorktreeClaim(claim);
  const next = claimPreparedTaskWorktree(other); releasePreparedTaskWorktreeClaim(next);
  assert.throws(() => releasePreparedTaskWorktreeClaim(claim), /original active/);
  for (const forged of [{ ...capability }, new Proxy(capability, {}), JSON.parse(JSON.stringify(capability)), data, f.config, f.config.checkout]) {
    assert.throws(() => readPreparedTaskWorktree(forged as PreparedTaskWorktree), /original prepared/);
    await assert.rejects(assertPreparedTaskWorktreeUnchanged(forged as PreparedTaskWorktree), /original prepared/);
  }
  for (const fake of [Object.create(VersionedTaskAuthority.prototype), { ...reader }, new Proxy(reader, {})])
    await assert.rejects(Reflect.apply(reader.prepareRuntimeWorktree, fake, [f.config]), /original Task authority/);
  await assert.rejects(Reflect.apply(reader.prepareRuntimeWorktree, reader, [f.config, true]), /original Task authority/);
  assert.deepEqual(f.calls(), { astra: 0, sol: 0 });
}));

test("prepared runtime worktree invalidates on proof, marker, Git metadata, or physical checkout drift", async () => fixture(async f => {
  await f.confirm(); await f.createCheckout();
  const reader = f.authority(false), root = join(f.local.root, "authoring", "runs", f.config.runId);
  const gitDirectory = git(f.config.checkout, ["rev-parse", "--absolute-git-dir"]);
  const cases = [join(root, "worktree-created.json"), join(f.proofs.root, `${f.config.approvedPlan.requestId}.json`),
    f.planPath, join(f.config.checkout, ".git"), join(gitDirectory, "gitdir"), join(gitDirectory, "commondir"), join(gitDirectory, "HEAD")];
  const replaceBytes = async (path: string, bytes: Buffer | string) => {
    // Git marks .git hidden on Windows; opening r+ preserves its attributes.
    const file = await open(path, "r+");
    try { await file.truncate(0); await file.writeFile(bytes); } finally { await file.close(); }
  };
  for (const path of cases) {
    const capability = await reader.prepareRuntimeWorktree(f.config), bytes = await readFile(path);
    try {
      await replaceBytes(path, "changed ownership fixture\n");
      await assert.rejects(assertPreparedTaskWorktreeUnchanged(capability), /capability invalidated/);
    } finally { await replaceBytes(path, bytes); }
    await assert.rejects(assertPreparedTaskWorktreeUnchanged(capability), /original prepared/);
    assert.throws(() => readPreparedTaskWorktree(capability), /original prepared/);
  }
  const capability = await reader.prepareRuntimeWorktree(f.config), displaced = f.config.checkout + "-displaced";
  await rename(f.config.checkout, displaced);
  try {
    await mkdir(f.config.checkout);
    await assert.rejects(assertPreparedTaskWorktreeUnchanged(capability), /capability invalidated/);
    await assert.rejects(reader.prepareRuntimeWorktree(f.config));
  } finally { await (await import("node:fs/promises")).rmdir(f.config.checkout); await rename(displaced, f.config.checkout); }
  await assert.rejects(assertPreparedTaskWorktreeUnchanged(capability), /original prepared/);
  const fresh = await reader.prepareRuntimeWorktree(f.config); await assertPreparedTaskWorktreeUnchanged(fresh);
  const markerPath = join(root, "worktree-created.json"), marker = await readFile(markerPath);
  await unlink(markerPath);
  try { await assert.rejects(reader.prepareRuntimeWorktree(f.config), /marker/); }
  finally { await writeFile(markerPath, marker); }
  assert.deepEqual(f.calls(), { astra: 0, sol: 0 });
}));

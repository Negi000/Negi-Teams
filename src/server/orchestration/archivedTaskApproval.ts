import { createHash } from "node:crypto";
import { join } from "node:path";
import { readArchivedProjectConfiguration } from "./archivedProjectConfiguration.ts";
import { openArchivedTaskProofs } from "./archivedTaskProofs.ts";
import { readArchivedTaskCompilerInventory } from "./archivedTaskCompiler.ts";
import { supportsArchivedTaskKnowledgePolicy } from "./archivedTaskKnowledge.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { parseVersionedTaskExecutionConfig, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { versionedTaskApprovedInput, versionedTaskApprovalScope, versionedTaskApprovalCatalogs,
  versionedTaskApprovalKnowledge, versionedTaskApprovalCandidateData } from "./versionedTaskApprovalEvidence.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";

const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Archived Task approval: "+reason);}

/** Original human signature, signed model revision and fixed input bytes only.
 * All reads belong to one pinned archive session. No live authority, compiler,
 * Git, signing or publication operation is invoked. The result remains held
 * until independent source/context/planner/Knowledge/compiler/ledger checks
 * are composed; it cannot execute, accept, apply or undo a Task. */
export async function readArchivedTaskApprovalInputs(snapshot:ReadOnlyArchive,raw:VersionedTaskExecutionConfig){
  snapshot.assertActive();
  const config=parseVersionedTaskExecutionConfig(structuredClone(raw)),setup=snapshot.units[0];
  check(setup?.id==="setup","original setup unit missing");
  const setupRoot=setup.logicalRoot,proofRoot=join(setupRoot,"authoring","approvals");
  // Match the original Task human proof store's 24KB admission/read bound.
  const proofs=await openArchivedTaskProofs(snapshot,proofRoot);
  const receipt=await proofs.read(config.approvedPlan.requestId),input=versionedTaskApprovedInput(config,receipt);
  const history=await readArchivedProjectConfiguration(snapshot);
  const scope=versionedTaskApprovalScope(input,history,{setupRoot,proofRoot,knowledgeProofDirectory:join(setupRoot,"knowledge")},"replay");
  const inputBytes:Buffer[]=[];
  for(const reference of scope.refs){
    const limit=reference===input.planRef?16_000:reference===input.proposalRef?12_000:reference===input.stagedTaskRef?64_000:
      reference===input.dependencyInventoryRef?400_000:2_000_000;
    inputBytes.push(await snapshot.readArtifact(scope.root,reference,limit));
  }
  versionedTaskApprovalCatalogs(scope,inputBytes[1]!);
  check(/^[0-9a-f]{64}$/.test(receipt!.data.snapshotSha256??""),"original snapshot digest missing");
  const snapshotBytes=await snapshot.readArtifact(scope.root,`${config.snapshot}#sha256=${receipt!.data.snapshotSha256}`,2_000_000);
  const context=await snapshot.readArtifact(scope.root,`${config.contextPack.path}#sha256=${config.binding.contextSha256}`,2_000_000);
  const compiler=input.compilerManifestRef?await readArchivedTaskCompilerInventory(snapshot,scope.root,input.compilerManifestRef):null;
  let knowledgeProofRef:string|undefined;
  // A future saved implementation can use a different Knowledge schema/key
  // layout. Preserve its signed artifact without interpreting it here.
  if(input.knowledgeSelectionRef&&supportsArchivedTaskKnowledgePolicy(compiler)){
    const path=join(setupRoot,"knowledge","server-signing-key"),key=await snapshot.readFile(path,32);
    check(key.length===32,"original Knowledge key invalid");
    knowledgeProofRef=`${path}#sha256=${hash(key)}`;
    versionedTaskApprovalKnowledge(inputBytes.at(-1)!,knowledgeProofRef);
  }
  const data=versionedTaskApprovalCandidateData(scope,snapshotBytes);
  check(canonicalTaskBindingJson(receipt!.data)===canonicalTaskBindingJson(data),"signed approval inputs differ");
  const approvalPath=join(proofRoot,`${config.approvedPlan.requestId}.json`),approvalBytes=await snapshot.readFile(approvalPath,24_000);
  snapshot.assertActive();
  return Object.freeze({mode:"archive_only" as const,authentication:"approval_inputs_only" as const,semanticState:"held" as const,
    missingChecks:Object.freeze(["source_contract_context","source_dependency_inventory","planner_origin","knowledge_selection",
      "compiler_semantics","task_ledger_review"] as const),
    canExecute:false as const,canAccept:false as const,canApply:false as const,canRollback:false as const,
    scope,receipt:receipt!,approvalRef:`${approvalPath}#sha256=${hash(approvalBytes)}`,data,
    previewSha256:canonicalTaskBindingHash(data),inputBytes:Object.freeze(inputBytes),snapshotBytes,context,knowledgeProofRef,compiler});
}

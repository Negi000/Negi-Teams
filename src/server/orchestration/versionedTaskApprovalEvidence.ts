// Shared historical comparisons only. This module performs no filesystem,
// provider, Git, compiler or publication operation. Callers must authenticate
// configuration history, compiler/Knowledge/source semantics and planner origin
// independently before treating the resulting candidate as an approval.
import { createHash } from "node:crypto";
import { isAbsolute, join, relative, resolve } from "node:path";
import { providerCatalog, type ProviderCatalog } from "./modelRegistry.ts";
import type { ProjectConfiguration } from "./projectConfiguration.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson, verifyTaskRolePin } from "./taskModelBinding.ts";
import { parseVersionedTaskExecutionConfig, taskExecutionConfigSha256 } from "./taskExecutionConfig.ts";
import { resolveTaskExecutionPolicy } from "./taskExecutionPolicy.ts";
import { parseVersionedTaskContract, type VersionedContractRef } from "./versionedTaskLedger.ts";
import { assertVerificationCoverage } from "./vaultRunConfig.ts";
import { assertTaskPlannerProposal } from "./taskPlannerProposal.ts";
import type { stageTaskContract } from "./taskContractStaging.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import type { VersionedPlannerAuthorityRequest, VersionedTaskApprovalInput } from "./versionedTaskAuthority.ts";
import type { HumanReviewReceipt } from "./humanReviewProof.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { taskDependencyInventoryEvidence, TASK_DEPENDENCY_INVENTORY_LIMIT } from "./taskDependencyInventory.ts";

export type TaskApprovalMode="new"|"preparation"|"replay"|"confirmed"|"published"|"execution"|"retry";
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const same=(a:unknown,b:unknown)=>canonicalTaskBindingJson(a)===canonicalTaskBindingJson(b);
const normalized=(path:string)=>process.platform==="win32"?resolve(path).toLowerCase():resolve(path);
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Task binding authority: "+reason);}
/** A closed startup diagnosis. The original mismatch still refuses authority. */
export class StagedTaskAuthorityChangedError extends Error {
  constructor() { super("Task binding authority: staged Vault or compiler authority changed"); this.name = "StagedTaskAuthorityChangedError"; }
}
function within(root:string,path:string){const rel=relative(normalized(root),normalized(path));return !rel||!rel.startsWith("..")&&!isAbsolute(rel);}
function refPath(reference:string){
  const match=typeof reference==="string"&&/^(.+)#sha256=([a-f0-9]{64})$/.exec(reference);
  check(match&&isAbsolute(match[1]!)&&!/[\0\r\n]/.test(reference),"artifact reference invalid");return match[1]!;
}

export function versionedTaskApprovalScope(raw:VersionedTaskApprovalInput,history:readonly ProjectConfiguration[],
  options:{setupRoot:string;proofRoot:string;knowledgeProofDirectory?:string},mode:TaskApprovalMode="replay") {
  check(["new","preparation","replay","confirmed","published","execution","retry"].includes(mode),"approval mode invalid");
  const input=structuredClone(raw),config=parseVersionedTaskExecutionConfig(input.config),binding=config.binding;
  check(Object.keys(input).sort().join()===["catalogsRef","config","planRef","plannerEvidenceRef","proposalRef","sourceSnapshotRef",
    ...(input.stagedTaskRef!==undefined?["stagedTaskRef","stagingRef"]:[]),...(input.compilerManifestRef!==undefined?["compilerManifestRef"]:[]),
    ...(input.knowledgeSelectionRef!==undefined?["knowledgeSelectionRef"]:[]),...(input.dependencyInventoryRef!==undefined?["dependencyInventoryRef"]:[])].sort().join(),"approval fields invalid");
  if(input.stagedTaskRef!==undefined)check(typeof input.stagedTaskRef==="string"&&input.stagedTaskRef.length>0&&
    typeof input.stagingRef==="string"&&input.stagingRef.length>0,"staged artifact refs required");
  if(mode==="new")check(input.stagedTaskRef&&input.stagingRef&&input.compilerManifestRef,"new staged approval requires retained compiler and staged contract");
  if(mode==="new")check(input.dependencyInventoryRef,"new staged approval requires original dependency inventory");
  if(input.dependencyInventoryRef!==undefined)check(input.compilerManifestRef&&typeof input.dependencyInventoryRef==="string"&&
    input.dependencyInventoryRef.length>0&&input.dependencyInventoryRef.length<=4096&&!/[\0\r\n]/.test(input.dependencyInventoryRef),
    "dependency inventory requires retained compiler and bounded original ref");
  if(mode==="new"&&options.knowledgeProofDirectory)check(input.knowledgeSelectionRef,"new approval requires fixed Knowledge selection");
  if(input.knowledgeSelectionRef!==undefined)check(input.compilerManifestRef&&typeof input.knowledgeSelectionRef==="string"&&
    input.knowledgeSelectionRef.length>0&&input.knowledgeSelectionRef.length<=4096&&!/[\0\r\n]/.test(input.knowledgeSelectionRef),
    "Knowledge selection requires retained compiler and bounded original ref");
  if(input.compilerManifestRef!==undefined)check(input.stagedTaskRef&&typeof input.compilerManifestRef==="string"&&
    input.compilerManifestRef.length>0&&input.compilerManifestRef.length<=4096&&!/[\0\r\n]/.test(input.compilerManifestRef),
    "retained compiler requires staged contract and bounded manifest ref");
  check(typeof input.plannerEvidenceRef==="string"&&input.plannerEvidenceRef.length>0&&input.plannerEvidenceRef.length<=4096&&
    !/[\0\r\n]/.test(input.plannerEvidenceRef),"planner evidence required");
  const original=structuredClone(history.find(row=>row.version===binding.configuration.version&&row.hash===binding.configuration.hash));
  check(original?.schema==="negi-project-configuration/2","original signed model configuration missing");
  const project=original.projects.find(row=>row.id===binding.projectId);check(project,"registered project missing in original revision");
  const settings=project.preview.settings,root=join(options.setupRoot,"authoring","runs",config.runId),proofsRoot=join(options.setupRoot,"authoring","approvals");
  if(input.stagedTaskRef){
    for(const [reference,name]of[[input.stagedTaskRef,"task.md"],[input.stagingRef!,"staging.json"],[input.sourceSnapshotRef,"source.json"]])
      check(normalized(refPath(reference!))===normalized(join(root,name!)),"staged artifact path differs");
    check(normalized(config.contextPack.path)===normalized(join(root,"context.txt"))&&normalized(config.snapshot)===normalized(join(root,"contract.json")),"staged output path differs");
    if(input.compilerManifestRef)check(normalized(refPath(input.compilerManifestRef))===normalized(join(root,"compiler","manifest.json")),"retained compiler manifest path differs");
    if(input.knowledgeSelectionRef)check(normalized(refPath(input.knowledgeSelectionRef))===normalized(join(root,"knowledge.json")),"Knowledge selection path differs");
    if(input.dependencyInventoryRef)check(normalized(refPath(input.dependencyInventoryRef))===normalized(join(root,"dependency-inventory.json")),"dependency inventory path differs");
  }
  check(normalized(options.proofRoot)===normalized(proofsRoot)&&normalized(config.approvedPlan.proofDirectory)===normalized(proofsRoot),"original Task proof store differs");
  check(normalized(config.checkout)===normalized(join(options.setupRoot,"worktrees",config.runId))&&
    normalized(config.outputDir)===normalized(join(root,"output"))&&within(root,config.snapshot)&&within(root,config.contextPack.path)&&
    normalized(config.vault)===normalized(settings.vault)&&normalized(config.schedulerPath)===normalized(join(options.setupRoot,"scheduler.jsonl"))&&
    normalized(config.adapterLaunch.executable)===normalized(settings.executable),"registered execution paths differ");
  for(const writable of[settings.repository,config.vault])check(!within(writable,options.setupRoot)&&!within(options.setupRoot,writable),"authority overlaps writable source");
  resolveTaskExecutionPolicy(binding.permissionPolicy);
  check(config.resources.length===0&&same(config.verification,settings.verification),"registered fixed checks or resources differ");
  if(input.knowledgeSelectionRef)check(!options.knowledgeProofDirectory||normalized(options.knowledgeProofDirectory)===normalized(join(options.setupRoot,"knowledge")),"Knowledge root differs from saved setup");
  const refs=[input.sourceSnapshotRef,input.catalogsRef,input.planRef,input.proposalRef,
    ...(input.stagedTaskRef?[input.stagedTaskRef,input.stagingRef!]:[]),...(input.compilerManifestRef?[input.compilerManifestRef]:[]),
    ...(input.dependencyInventoryRef?[input.dependencyInventoryRef]:[]),...(input.knowledgeSelectionRef?[input.knowledgeSelectionRef]:[])];
  return {input,config,binding,original,project,settings,root,proofsRoot,refs};
}
export type TaskApprovalScope=ReturnType<typeof versionedTaskApprovalScope>;

/** Original human approval scope only. The caller authenticates the receipt's
 * signature and supplies all independent source/planner/ledger checks. */
export function versionedTaskApprovedInput(config:VersionedTaskExecutionConfig,receipt:HumanReviewReceipt|null):VersionedTaskApprovalInput{
  check(receipt && receipt.action === "operation" && receipt.caseId === `task-plan:${config.runId}` && receipt.runId === config.runId &&
    receipt.artifactSha256 === config.binding.contractSha256 && receipt.verificationRef === null &&
    receipt.data.domain === "task-authoring-v2" && receipt.data.config === JSON.stringify(config), "original signed Task approval differs");
  const data=receipt.data;
  return {config,sourceSnapshotRef:data.sourceSnapshotRef,catalogsRef:data.catalogsRef,
    planRef:data.planRef,proposalRef:data.proposalRef,plannerEvidenceRef:data.plannerEvidenceRef,
    ...(data.stagedTaskRef?{stagedTaskRef:data.stagedTaskRef,stagingRef:data.stagingRef}:{}),
    ...(data.compilerManifestRef!==undefined?{compilerManifestRef:data.compilerManifestRef}:{}),
    ...(data.knowledgeSelectionRef!==undefined?{knowledgeSelectionRef:data.knowledgeSelectionRef}:{}),
    ...(data.dependencyInventoryRef!==undefined?{dependencyInventoryRef:data.dependencyInventoryRef}:{})};
}

/** Candidate data bytes only; this function grants no Task authority. Keep
 * original property order so existing human receipts and preview hashes survive. */
export function versionedTaskApprovalCandidateData(scope:TaskApprovalScope,snapshotBytes:Buffer):Record<string,string>{
  check(Buffer.isBuffer(snapshotBytes)&&snapshotBytes.length<=2_000_000,"fixed snapshot bound invalid");
  const {input,config,project,settings}=scope;
  const configSha256=taskExecutionConfigSha256(config,hash(snapshotBytes));
  return {domain:"task-authoring-v2",config:JSON.stringify(config),configSha256,
    executionId:project.executionId,project:settings.project,snapshotSha256:hash(snapshotBytes),sourceSnapshotRef:input.sourceSnapshotRef,catalogsRef:input.catalogsRef,
    planRef:input.planRef,proposalRef:input.proposalRef,plannerEvidenceRef:input.plannerEvidenceRef,
    ...(input.stagedTaskRef?{stagedTaskRef:input.stagedTaskRef,stagingRef:input.stagingRef!}:{}),...(input.compilerManifestRef?{compilerManifestRef:input.compilerManifestRef}:{}),
    ...(input.knowledgeSelectionRef?{knowledgeSelectionRef:input.knowledgeSelectionRef}:{}),
    ...(input.dependencyInventoryRef?{dependencyInventoryRef:input.dependencyInventoryRef}:{})};
}

export function versionedTaskApprovalCatalogs(scope:TaskApprovalScope,bytes:Buffer):ProviderCatalog[]{
  const values:unknown=JSON.parse(bytes.toString("utf8"));check(Array.isArray(values)&&values.length>0&&values.length<=4,"catalog inventory invalid");
  const catalogs=values.map(value=>{
    check(value&&typeof value==="object"&&!Array.isArray(value),"catalog invalid");
    const {schema,hash:expected,...core}=value as ProviderCatalog,rebuilt=providerCatalog(core);
    check(schema===rebuilt.schema&&expected===rebuilt.hash&&same(value,rebuilt),"catalog bytes invalid");return rebuilt;
  });
  for(const role of["coordinator","implementer"]as const)check(verifyTaskRolePin(scope.binding.roles[role],scope.original.modelRegistry,catalogs,scope.binding.projectId),"role pin differs from original signed settings");
  return catalogs;
}

/** Compare the original key reference before running the retained compiler.
 * Full Knowledge signatures, selection semantics and revocation are separate. */
export function versionedTaskApprovalKnowledge(bytes:Buffer,knowledgeProofRef:string|undefined){
  const selected=JSON.parse(bytes.toString("utf8"));
  check(typeof knowledgeProofRef==="string"&&selected.proofRef===knowledgeProofRef,"original Knowledge key differs from saved setup");
}

export interface TaskApprovalFixedEvidence {
  inputBytes:readonly Buffer[];source:VaultTaskContract;snapshotBytes:Buffer;context:Buffer;knowledgeProofRef?:string;
}
function fixedApprovalInputs(scope:TaskApprovalScope,evidence:TaskApprovalFixedEvidence){
  const {input,config,binding,root,refs}=scope,{inputBytes,snapshotBytes,context}=evidence;
  check(inputBytes.length===refs.length,"approval input inventory differs");
  const fixed=(reference:string,bytes:Buffer)=>{
    const path=refPath(reference);check(Buffer.isBuffer(bytes)&&bytes.length<=2_000_000&&within(root,path)&&normalized(path)!==normalized(root)&&
      reference.slice(reference.lastIndexOf("#sha256=")+8)===hash(bytes),"approval input bytes differ");
  };
  for(let i=0;i<refs.length;i++)fixed(refs[i]!,inputBytes[i]!);
  check(Buffer.isBuffer(snapshotBytes)&&snapshotBytes.length<=2_000_000&&Buffer.isBuffer(context)&&context.length<=2_000_000,"fixed input bounds invalid");
  fixed(`${config.contextPack.path}#sha256=${binding.contextSha256}`,context);
  const catalogBytes=inputBytes[1]!;
  versionedTaskApprovalCatalogs(scope,catalogBytes);
  if(input.knowledgeSelectionRef)versionedTaskApprovalKnowledge(inputBytes.at(-1)!,evidence.knowledgeProofRef);
  if(input.dependencyInventoryRef)check(inputBytes[refs.indexOf(input.dependencyInventoryRef)]!.length<=TASK_DEPENDENCY_INVENTORY_LIMIT,"dependency inventory exceeds bound");
}

function fixedApprovalContract(scope:TaskApprovalScope,evidence:TaskApprovalFixedEvidence){
  const {input,config,binding,project,settings}=scope,{inputBytes,source,snapshotBytes,context}=evidence;
  const [, ,planBytes,proposalBytes]=inputBytes as readonly[Buffer,Buffer,Buffer,Buffer];
  const sourceBytes=inputBytes[0]!;
  check(source?.schemaVersion==="negi-task-contract/1"&&same(source,JSON.parse(sourceBytes.toString("utf8")))&&source.project===settings.project&&
    (source.taskClass===undefined||source.taskClass==="code"),"Vault namespace or Task class differs");
  const {schemaVersion:_schema,taskClass:_taskClass,...sourceContract}=source;
  const contract:VersionedContractRef=parseVersionedTaskContract({...sourceContract,taskClass:"code",contextPack:config.contextPack,
    approvedPlan:{approvalRef:`user:http-task-plan:${config.approvedPlan.requestId}`,threadId:binding.planner.threadId,turnId:binding.planner.turnId,callId:binding.planner.callId}},binding);
  check(contract.scope!.allowedPaths.every(path=>settings.allowedPaths.some(root=>path===root||path.startsWith(root+"/")))&&
    contract.limits!.maxAttempts<=settings.maxAttempts&&contract.limits!.timeLimitMinutes<=settings.timeLimitMinutes,"Task exceeds original registered scope or limits");
  assertVerificationCoverage(contract.verification!,config.verification);
  const envelope=JSON.parse(snapshotBytes.toString("utf8"));
  check(envelope&&Object.keys(envelope).sort().join()==="contract,schema"&&envelope.schema==="negi-task-contract/2"&&same(envelope.contract,contract),"snapshot differs from active Vault source and fixed binding");
  check(context.length>0&&planBytes.length>0&&planBytes.length<=16_000,"context or plan bounds invalid");
  const plan={text:planBytes.toString("utf8"),outputRef:input.planRef};
  check(Buffer.from(plan.text).equals(planBytes)&&plan.text.trim().length>0&&plan.text.length<=4000,"plan encoding or size invalid");
  check(proposalBytes.length<=12_000,"proposal exceeds bound");
  const proposal:unknown=JSON.parse(proposalBytes.toString("utf8"));check(Buffer.from(JSON.stringify(proposal)).equals(proposalBytes),"original proposal bytes required");
  assertTaskPlannerProposal(proposal,project.executionId,contract,plan.text);
  const data=versionedTaskApprovalCandidateData(scope,snapshotBytes),configSha256=data.configSha256!;
  const plannerRequest:VersionedPlannerAuthorityRequest={binding:structuredClone(binding),projectExecutionId:project.executionId,catalogsRef:input.catalogsRef,
    proposal:structuredClone(proposal),contract:structuredClone(contract),plan:structuredClone(plan),evidenceRef:input.plannerEvidenceRef};
  return {candidate:{repository:settings.repository,config,configSha256,contract,plan,proposal,data,previewSha256:canonicalTaskBindingHash(data)},plannerRequest};
}


/** Fixed input/contract/proposal comparisons, without source export, staged
 * compiler, context rendering, planner origin or ledger authority. Archive
 * callers must keep those independent semantic checks held. */
export function versionedTaskApprovalFixedContract(scope:TaskApprovalScope,evidence:TaskApprovalFixedEvidence){
  fixedApprovalInputs(scope,evidence);
  if(scope.input.stagedTaskRef)check(evidence.source.vaultId===`NT-TASK-${scope.config.runId.slice(5)}`,"staged Task identity differs");
  return fixedApprovalContract(scope,evidence);
}

/** Full live candidate comparisons still require the staged compiler result.
 * Human/config signatures and planner origin remain caller responsibilities. */
export function versionedTaskApprovalEvidence(scope:TaskApprovalScope,evidence:TaskApprovalFixedEvidence&{
  staged:Awaited<ReturnType<typeof stageTaskContract>>|null;
}){
  fixedApprovalInputs(scope,evidence);
  const {input,config}=scope,{inputBytes,source,staged,context}=evidence;
  check(Boolean(input.stagedTaskRef)===Boolean(staged),"staged evidence presence differs");
  if(staged){
    if (!same(staged.authority,JSON.parse(inputBytes[5]!.toString("utf8")))) throw new StagedTaskAuthorityChangedError();
    check(same(staged.source,source),"published source differs from staged contract");
    check(source.vaultId===`NT-TASK-${config.runId.slice(5)}`,"staged Task identity differs");
    check(Buffer.from(staged.context).equals(context),"context differs from staged mandatory sources");
    if(input.dependencyInventoryRef){
      const original=inputBytes[scope.refs.indexOf(input.dependencyInventoryRef)]!;
      check(staged.dependencyInventory&&Buffer.from(canonicalTaskBindingJson(staged.dependencyInventory)).equals(original),"original dependency inventory changed");
      taskDependencyInventoryEvidence(original,{source,context,authority:staged.authority,taskId:source.vaultId,project:source.project,taskClass:"code",
        compilerManifestRef:input.compilerManifestRef!,knowledgeProofRef:evidence.knowledgeProofRef,knowledgeSelectionRef:input.knowledgeSelectionRef});
    }else check(staged.authority.schema==="negi-task-staging-authority/1"&&!staged.dependencyInventory,"unsigned dependency inventory refused");
  }
  return fixedApprovalContract(scope,evidence);
}

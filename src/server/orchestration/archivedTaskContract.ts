import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { readArchivedTaskApprovalInputs } from "./archivedTaskApproval.ts";
import { readArchivedTaskPlanner } from "./archivedTaskPlanner.ts";
import { archivedTaskCompilerSemantics } from "./archivedTaskCompilerSemantics.ts";
import { archivedTaskKnowledgeSelection, supportsArchivedTaskKnowledgePolicy,
  type ArchivedKnowledgeContextSource } from "./archivedTaskKnowledge.ts";
import { readVaultTaskSourceEvidence, vaultTaskContextManifest, vaultTaskSourceNoteEvidence,
  vaultTaskSourcePath, hasVaultTaskContextManifest, type VaultTaskSource, type VaultTaskSourceInterpreter } from "./vaultTaskSourceEvidence.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { versionedTaskApprovalFixedContract } from "./versionedTaskApprovalEvidence.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { taskDependencyInventoryEvidence } from "./taskDependencyInventory.ts";
import { archivedTaskNoteSemantics, supportsArchivedTaskNotePolicy, ARCHIVED_NOTE_BUDGET, type ArchivedNoteBytes } from "./archivedTaskNoteSemantics.ts";
import { parseVaultNoteBytes, UnsupportedVaultNoteError } from "./vaultNoteBytes.ts";

const normalized=(path:string)=>process.platform==="win32"?resolve(path).toLowerCase():resolve(path);
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Archived Task contract: "+reason);}
function hash(bytes:Buffer){return createHash("sha256").update(bytes).digest("hex");}
const noteKey=(note:Pick<VaultTaskSource,"id"|"path"|"sha256">)=>JSON.stringify([note.id,note.path,note.sha256]);

/** Bounded extra universe proof. Missing/over-budget originals stay absent;
 * corrupt IO and expired sessions still throw. Selected context has priority. */
export async function readArchivedInventoryNoteBytes(rows:ReadonlyArray<VaultTaskSource>,notes:Map<string,ArchivedNoteBytes>,io:{
  assertActive():void;fixed(row:VaultTaskSource):Buffer|undefined;
  stat(row:VaultTaskSource):Promise<{kind:string;sha256:string|null;size:number|null}|null>;
  read(row:VaultTaskSource):Promise<Buffer>;
}){
  const seen=new Set<string>();let considered=0,deferred=0,extraBytes=0,totalBytes=[...notes.values()].reduce((sum,row)=>sum+row.bytes.length,0);
  for(const row of rows){
    io.assertActive();const key=noteKey(row);if(seen.has(key)||notes.has(key))continue;seen.add(key);
    if(considered>=ARCHIVED_NOTE_BUDGET.maxInventoryRows||notes.size>=ARCHIVED_NOTE_BUDGET.maxNotes){deferred++;continue;}
    considered++;let bytes=io.fixed(row);
    if(!bytes||hash(bytes)!==row.sha256){
      const info=await io.stat(row);io.assertActive();
      if(info?.kind!=="file"||info.sha256!==row.sha256||info.size===null||info.size>2_000_000)continue;
      if(extraBytes+info.size>ARCHIVED_NOTE_BUDGET.maxInventoryBytes||totalBytes+info.size>ARCHIVED_NOTE_BUDGET.maxBytes){deferred++;continue;}
      bytes=await io.read(row);io.assertActive();
      check(bytes.length===info.size&&hash(bytes)===row.sha256,"original inventory note IO differs");
    }
    if(extraBytes+bytes.length>ARCHIVED_NOTE_BUDGET.maxInventoryBytes||totalBytes+bytes.length>ARCHIVED_NOTE_BUDGET.maxBytes){deferred++;continue;}
    notes.set(key,{id:row.id,path:row.path,sha256:row.sha256,bytes});extraBytes+=bytes.length;totalBytes+=bytes.length;
  }
  io.assertActive();return Object.freeze({status:deferred?"held_proof_budget" as const:"within_budget" as const,
    considered,deferred,extraBytes,totalBytes});
}

/** Original signed fixed contract, declared bytes and supported raw-note/context
 * policy, planner origin, historical Knowledge and supported compiler selection.
 * Ledger authority remains held. Missing original universe bytes stay held. */
export async function readArchivedTaskFixedContract(snapshot:ReadOnlyArchive,raw:VersionedTaskExecutionConfig){
  snapshot.assertActive();
  const approval=await readArchivedTaskApprovalInputs(snapshot,raw);
  if(approval.scope.input.knowledgeSelectionRef&&!supportsArchivedTaskKnowledgePolicy(approval.compiler)){
    snapshot.assertActive();
    return Object.freeze({mode:"archive_only" as const,authentication:"approval_inputs_only" as const,semanticState:"held" as const,
      canExecute:false as const,canAccept:false as const,canApply:false as const,canRollback:false as const,approval,
      source:null,contract:null,plan:null,proposal:null,planner:null,
      knowledge:Object.freeze({status:"held_unknown_knowledge_policy" as const}),
      declaredSources:Object.freeze([]),contextSources:Object.freeze([]),
      context:Object.freeze({status:"held_unknown_knowledge_policy" as const,manifest:null}),dependencyInventory:null,rawInventoryBudget:null,
      noteSemantics:Object.freeze({status:"held_unknown_knowledge_policy" as const}),compilerSemantics:null,missingChecks:approval.missingChecks});
  }
  try {return await fixedContractInputs(snapshot,approval);}
  catch(error){
    if(!(error instanceof UnsupportedVaultNoteError))throw error;
    snapshot.assertActive();
    return Object.freeze({mode:"archive_only" as const,authentication:"approval_inputs_only" as const,semanticState:"held" as const,
      canExecute:false as const,canAccept:false as const,canApply:false as const,canRollback:false as const,approval,
      source:null,contract:null,plan:null,proposal:null,planner:null,knowledge:null,declaredSources:Object.freeze([]),contextSources:Object.freeze([]),
      context:Object.freeze({status:"held_native_note_representation" as const,manifest:null}),dependencyInventory:null,rawInventoryBudget:null,
      noteSemantics:Object.freeze({status:"held_native_note_representation" as const,reason:error.message}),compilerSemantics:null,
      missingChecks:Object.freeze([...approval.missingChecks,"source_note_representation" as const])});
  }
}
async function fixedContractInputs(snapshot:ReadOnlyArchive,approval:Awaited<ReturnType<typeof readArchivedTaskApprovalInputs>>){
  const {scope,inputBytes}=approval;
  const {config,input}=scope;
  const interpret:VaultTaskSourceInterpreter|undefined=supportsArchivedTaskNotePolicy(approval.compiler)?(note,bytes)=>{
    const parsed=parseVaultNoteBytes(bytes,note.path),p=parsed.properties;
    return {id:parsed.id,kind:p.kind,version:parsed.version,status:p.status,project:p.project,
      sensitivity:p.sensitivity,approvalRef:typeof p.approval_ref==="string"?p.approval_ref:null};
  }:undefined;
  check(snapshot.units.some(unit=>unit.id.startsWith("vault-")&&normalized(unit.logicalRoot)===normalized(config.vault)),
    "original Vault unit missing");
  const lessons:Array<{id:string;path:string;content:string}>=[];
  if(input.knowledgeSelectionRef){
    const bytes=inputBytes.at(-1)!;check(bytes.length<=400_000,"original Knowledge selection exceeds bound");
    const selection=JSON.parse(bytes.toString("utf8"));
    check(selection?.schema==="negi-task-knowledge-selection/1"&&selection.project===scope.settings.project&&
      selection.requestId===config.approvedPlan.requestId&&selection.taskId===`NT-TASK-${config.runId.slice(5)}`&&
      selection.proofRef===approval.knowledgeProofRef,"original Knowledge selection scope differs");
    check(Array.isArray(selection.lessons)&&selection.lessons.length<=200,"original Knowledge lesson inventory invalid");
    const ids=new Set<string>();
    for(const row of selection.lessons){
      check(row&&Object.keys(row).sort().join()==="content,id,path"&&typeof row.id==="string"&&
        vaultTaskSourcePath(row.path)&&row.path.startsWith("40_Lessons/")&&row.path.endsWith(".md")&&!row.path.includes("\0")&&
        typeof row.content==="string"&&Buffer.byteLength(row.content)<=2_000_000&&!ids.has(row.id.toLowerCase()),
        "original Knowledge lesson row invalid");
      ids.add(row.id.toLowerCase());lessons.push(row);
    }
  }
  const declaredSources:Array<{id:string;path:string;sha256:string;origin:"staged_task"|"fixed_knowledge"|"archived_vault"}>=[];
  const cache=new Map<string,{bytes:Buffer;origin:typeof declaredSources[number]["origin"]}>();
  const originalNotes=new Map<string,ArchivedNoteBytes>();
  let selectedBytes=0;
  const readNote=async(note:VaultTaskSource)=>{
    snapshot.assertActive();
    const key=noteKey(note),cached=cache.get(key);if(cached)return cached;
    if(originalNotes.size>=ARCHIVED_NOTE_BUDGET.maxNotes)throw new UnsupportedVaultNoteError("selected source note proof exceeds notes budget");
    let bytes:Buffer,origin:typeof declaredSources[number]["origin"];
    if(note.id===`NT-TASK-${config.runId.slice(5)}`&&input.stagedTaskRef){
      check(note.path===`80_Tasks/${note.id}.md`,"staged Task source path differs");
      bytes=inputBytes[4]!;origin="staged_task";
    }else if(note.kind==="Lesson"&&input.knowledgeSelectionRef){
      const row=lessons.find(row=>row.id===note.id&&row.path===note.path);
      check(row,"original selected Lesson bytes missing");bytes=Buffer.from(row.content,"utf8");origin="fixed_knowledge";
    }else{
      bytes=await snapshot.readArtifact(config.vault,`${join(config.vault,note.path)}#sha256=${note.sha256}`,2_000_000);
      origin="archived_vault";
    }
    snapshot.assertActive();
    selectedBytes+=bytes.length;
    if(selectedBytes>ARCHIVED_NOTE_BUDGET.maxBytes)throw new UnsupportedVaultNoteError("selected source note proof exceeds bytes budget");
    const value={bytes,origin};cache.set(key,value);originalNotes.set(key,{id:note.id,path:note.path,sha256:note.sha256,bytes});return value;
  };
  const source=await readVaultTaskSourceEvidence(inputBytes[0]!,async note=>{
    const {bytes,origin}=await readNote(note);
    declaredSources.push({id:note.id,path:note.path,sha256:hash(bytes),origin});return bytes;
  },interpret);
  const value=versionedTaskApprovalFixedContract(scope,{inputBytes,source,snapshotBytes:approval.snapshotBytes,
    context:approval.context,knowledgeProofRef:approval.knowledgeProofRef});
  check(canonicalTaskBindingJson(value.candidate.data)===canonicalTaskBindingJson(approval.receipt.data),"signed fixed contract differs");
  // Some old fixed inputs lack a compiler manifest. Preserve their signed
  // history, but do not call an absent Context Pack manifest valid.
  const text=approval.context.toString("utf8");
  check(Buffer.from(text,"utf8").equals(approval.context),"context is not UTF-8");
  const hasManifest=hasVaultTaskContextManifest(text);
  // V2 staging uses the pinned Task class as the compiler's explicit override;
  // an old source export can omit taskClass while its V2 context is still code.
  const context=hasManifest?{status:"source_coverage_only" as const,
    manifest:vaultTaskContextManifest(text,{...source,taskClass:scope.binding.taskClass},"sol")}:
    {status:"held_manifest_missing" as const,manifest:null};
  const contextSources:Array<{id:string;path:string;sha256:string;fidelity:"full"|"metadata";origin:typeof declaredSources[number]["origin"]}>=[];
  if(context.manifest){
    const ids=new Set<string>();
    for(const row of context.manifest.sources as Array<Record<string,unknown>>){
      check(row&&Object.keys(row).sort().join()==="fidelity,id,kind,path,sha256,version"&&
        typeof row.id==="string"&&row.id.length>0&&!ids.has(row.id.toLowerCase())&&typeof row.kind==="string"&&
        Number.isSafeInteger(row.version)&&Number(row.version)>0&&typeof row.sha256==="string"&&/^[0-9a-f]{64}$/.test(row.sha256)&&
        vaultTaskSourcePath(row.path)&&(row.fidelity==="full"||row.fidelity==="metadata"),"context source row invalid");
      ids.add(row.id.toLowerCase());
      const note={id:row.id,kind:row.kind,version:Number(row.version),sha256:row.sha256,path:row.path};
      const {bytes,origin}=await readNote(note);vaultTaskSourceNoteEvidence(note,bytes,source.project,interpret);
      contextSources.push({id:note.id,path:note.path,sha256:hash(bytes),fidelity:row.fidelity,origin});
    }
    if(input.knowledgeSelectionRef){
      const selection=JSON.parse(inputBytes.at(-1)!.toString("utf8"));
      check(canonicalTaskBindingJson(selection.contextIds)===canonicalTaskBindingJson(contextSources.map(row=>row.id)),
        "original Knowledge context order differs");
    }
  }
  const dependencyInventory=input.dependencyInventoryRef?taskDependencyInventoryEvidence(
    inputBytes[scope.refs.indexOf(input.dependencyInventoryRef)]!,{source,context:approval.context,
      authority:JSON.parse(inputBytes[5]!.toString("utf8")),taskId:source.vaultId,project:source.project,taskClass:scope.binding.taskClass,
      compilerManifestRef:input.compilerManifestRef!,knowledgeProofRef:approval.knowledgeProofRef,knowledgeSelectionRef:input.knowledgeSelectionRef},true):null;
  const inventoryAuthenticated=dependencyInventory?.status==="authenticated_producer_metadata";
  // An original candidate may have changed or disappeared before the backup.
  // Read its original bytes only when this pinned archive actually contains the
  // signed hash. A later file is never evidence for the old row. stat/read errors
  // (including invalid archive/session state) propagate, rather than being hidden.
  const rawInventoryBudget=inventoryAuthenticated&&supportsArchivedTaskNotePolicy(approval.compiler)?await readArchivedInventoryNoteBytes(
    [...dependencyInventory.inventory.currentRows,...dependencyInventory.inventory.effectiveRows],originalNotes,{
    assertActive:()=>snapshot.assertActive(),fixed:row=>{
      const fixed=row.id===`NT-TASK-${config.runId.slice(5)}`&&input.stagedTaskRef?inputBytes[4]:
        row.kind==="Lesson"?lessons.find(lesson=>lesson.id===row.id&&lesson.path===row.path)?.content:undefined;
      return typeof fixed==="string"?Buffer.from(fixed,"utf8"):fixed;
    },stat:row=>snapshot.stat(join(config.vault,row.path)),
    read:row=>snapshot.readArtifact(config.vault,`${join(config.vault,row.path)}#sha256=${row.sha256}`,2_000_000),
  }):null;
  const noteSemantics=hasManifest?archivedTaskNoteSemantics({compiler:approval.compiler,source,context:approval.context,
    taskClass:scope.binding.taskClass,notes:[...originalNotes.values()],
    inventory:inventoryAuthenticated?dependencyInventory.inventory:null}):{status:"held_manifest_missing" as const};
  const rendered=noteSemantics.status==="authenticated_note_contract_context";
  const rawInventory=rendered&&noteSemantics.inventoryStatus==="authenticated_raw_metadata";
  const planner=await readArchivedTaskPlanner(snapshot,value.plannerRequest,[scope.original]);
  const plannerAuthenticated=planner.status==="authenticated_planner_origin";
  const knowledgeRoot=join(snapshot.units[0]!.logicalRoot,"knowledge");
  const knowledge=archivedTaskKnowledgeSelection({compiler:approval.compiler,
    selection:input.knowledgeSelectionRef?inputBytes.at(-1)!:null,
    key:input.knowledgeSelectionRef&&supportsArchivedTaskKnowledgePolicy(approval.compiler)?
      await snapshot.readFile(join(knowledgeRoot,"server-signing-key"),32):null,
    proofRef:approval.knowledgeProofRef,proofRoot:knowledgeRoot,vaultRoot:config.vault,project:scope.settings.project,
    requestId:config.approvedPlan.requestId,taskId:`NT-TASK-${config.runId.slice(5)}`,taskClass:scope.binding.taskClass,
    contextSources:context.manifest?.sources as unknown as ArchivedKnowledgeContextSource[]??[]});
  const knowledgeAuthenticated=knowledge.status==="authenticated_historical_selection";
  const compilerSemantics=hasManifest?archivedTaskCompilerSemantics({compiler:approval.compiler,source,context:approval.context,
    taskClass:scope.binding.taskClass,notes:[...originalNotes.values()],
    inventory:inventoryAuthenticated?dependencyInventory.inventory:null,knowledge}):null;
  const compilerAuthenticated=compilerSemantics?.status==="authenticated_compiler_selection";
  const missingChecks=approval.missingChecks.filter(reason=>
    (reason!=="compiler_semantics"||!compilerAuthenticated)&&
    (reason!=="knowledge_selection"||!knowledgeAuthenticated)&&
    (reason!=="planner_origin"||!plannerAuthenticated)&&
    (reason!=="source_dependency_inventory"||!inventoryAuthenticated)&&
    (reason!=="source_contract_context"||!rendered));
  snapshot.assertActive();
  return Object.freeze({mode:"archive_only" as const,authentication:"fixed_contract_inputs_only" as const,semanticState:"held" as const,
    canExecute:false as const,canAccept:false as const,canApply:false as const,canRollback:false as const,
    approval,source,contract:value.candidate.contract,plan:value.candidate.plan,proposal:value.candidate.proposal,planner,knowledge,
    declaredSources:Object.freeze(declaredSources.map(row=>Object.freeze(row))),
    contextSources:Object.freeze(contextSources.map(row=>Object.freeze(row))),
    context:Object.freeze(rendered?{...context,status:"authenticated_rendering" as const}:context),dependencyInventory,rawInventoryBudget,noteSemantics,compilerSemantics,
    missingChecks:Object.freeze([...missingChecks,
      ...(inventoryAuthenticated&&!rawInventory?["source_inventory_parser_semantics" as const]:[]),
      ...(rendered&&noteSemantics.localReferences.length?["source_reference_targets" as const]:[]),
      ...hasManifest?[]:["context_manifest_missing" as const]])});
}

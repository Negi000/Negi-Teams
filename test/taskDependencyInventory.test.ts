import assert from "node:assert/strict";
import test from "node:test";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "../src/server/orchestration/taskModelBinding.ts";
import { taskDependencyInventoryEvidence, type TaskDependencyRow, type TaskDependencyInventory,
  type TaskDependencyInventoryBindings } from "../src/server/orchestration/taskDependencyInventory.ts";
import type { VaultTaskContract } from "../src/server/orchestration/vaultTaskContract.ts";

const h=(value:unknown)=>canonicalTaskBindingHash(value);
const taskId="NT-TASK-00000000-0000-0000-0000-000000000001";
function row(id:string,kind:string,path:string,extra:Partial<TaskDependencyRow>={}):TaskDependencyRow{
  return {id,kind,path,sha256:h(id),version:1,project:"test",scope:"project",status:"active",sensitivity:"local",required:false,
    dependsOn:[],taskClasses:[],sourceVersions:[],sourceRefs:["user:fixture"],approvalRef:null,taskClass:null,
    eligible:true,lessonApplies:true,...extra};
}
function fixture(){
  const current=[row("DEP-001","Pattern","30_Patterns/dependency.md"),row("OPT-001","Lesson","40_Lessons/optional.md"),
    row("REQ-001","Spec","00_System/required.md",{required:true}),
    row("OLD-001","Spec","90_Archive/old.md",{status:"deprecated",eligible:false}),
    row("PRV-001","Pattern","30_Patterns/private.md",{sensitivity:"private",eligible:false})].sort((a,b)=>a.id.toLowerCase()<b.id.toLowerCase()?-1:1);
  const own=row(taskId,"Task",`80_Tasks/${taskId}.md`,{dependsOn:["dep-001"],approvalRef:"user:fixture"});
  const effective=[...current,own].sort((a,b)=>a.id.toLowerCase()<b.id.toLowerCase()?-1:1);
  const descriptor=(r:TaskDependencyRow)=>({id:r.id,kind:r.kind,version:r.version,sha256:r.sha256,path:r.path});
  const closure=effective.filter(r=>["DEP-001","REQ-001",taskId].includes(r.id)).map(descriptor);
  const source:VaultTaskContract={schemaVersion:"negi-task-contract/1",vaultId:taskId,version:1,sha256:own.sha256,project:"test",
    objective:"implement fixture",baseSha:"1".repeat(40),scope:{in:["docs"],out:["other"],allowedPaths:["docs"]},
    acceptance:["done"],invariants:["preserve"],verification:["check"],escalation:["hold"],limits:{maxAttempts:1,timeLimitMinutes:10},sourceNotes:closure};
  const contextSources=effective.filter(r=>closure.some(c=>c.id===r.id)||r.id==="OPT-001").map(r=>({...descriptor(r),fidelity:"full"}));
  const context=Buffer.from(`Context\n<!-- manifest: ${JSON.stringify({compiler_version:"fixture",project:"test",role:"sol",task_class:"code",sources:contextSources})}; estimated_tokens=1 -->\n`);
  const hashes=Object.fromEntries(current.map(r=>[r.path,r.sha256])),permissions={directory:null,lessons:{"opt-001":true}};
  const inventory:TaskDependencyInventory={schema:"negi-task-dependency-inventory/1",representation:"producer_metadata",
    namespace:{directories:["00_System","10_Projects","20_Decisions","30_Patterns","40_Lessons","50_Policies","60_Evaluations","70_Feedback","80_Tasks","85_Derived","90_Archive"],
      extension:".md",parser:"negi-flat-properties/1",closure:"negi-required-closure/1"},
    task:{id:taskId,project:"test",taskClass:"code",role:"sol",query:source.objective,allowPrivate:false,excludeOptionalTasks:true,
      requiredIds:[taskId.toLowerCase()],historicalKnowledge:false},
    bindings:{compilerManifestRef:"E:\\original\\compiler\\manifest.json#sha256="+"2".repeat(64),knowledgeProofRef:null,knowledgeSelectionRef:null},
    currentRows:current,effectiveRows:effective,closure,contextSources,sourceSha256:h(source),contextSha256:"",universeDigest:"",closureDigest:h(closure),
    fences:{sourcesBefore:hashes,sourcesAfter:hashes,processorBefore:"3".repeat(64),processorAfter:"3".repeat(64),authorityBefore:permissions,authorityAfter:permissions}};
  // Context is a byte artifact; this digest intentionally is not a JSON hash.
  inventory.contextSha256=byteHash(context);
  const binding:TaskDependencyInventoryBindings={source,context,authority:{},taskId,project:"test",taskClass:"code",compilerManifestRef:inventory.bindings.compilerManifestRef};
  function encoded(){
    inventory.universeDigest=h({currentRows:inventory.currentRows,effectiveRows:inventory.effectiveRows});
    const raw=Buffer.from(canonicalTaskBindingJson(inventory));
    binding.authority={schema:"negi-task-staging-authority/2",inventorySha256:byteHash(raw),epoch:h({processor:inventory.fences.processorBefore,
      content:context.toString(),snapshot:source,project:"test",role:"sol",query:source.objective,task_class:"code",allow_private:false,
      exclude_optional_tasks:true,inventorySha256:byteHash(raw)})};return raw;
  }
  return {inventory,binding,encoded};
}
import { createHash } from "node:crypto";
const byteHash=(raw:Buffer)=>createHash("sha256").update(raw).digest("hex");

test("producer metadata inventory preserves full candidates and recomputes required closure with optional context",()=>{
  const f=fixture(),value=taskDependencyInventoryEvidence(f.encoded(),f.binding,true);
  assert.equal(value.status,"authenticated_producer_metadata");
  if(value.status!=="authenticated_producer_metadata")throw Error("unexpected hold");
  assert.equal(value.inventory.currentRows.length,5);assert.equal(value.inventory.effectiveRows.length,6);
  assert.equal(value.closure.length,3);assert.equal(value.inventory.contextSources.length,4);
});

test("optional producer dependencies keep Python scalar order for supplementary Unicode",()=>{
  const f=fixture();
  for(const rows of [f.inventory.currentRows,f.inventory.effectiveRows])rows.find(row=>row.id==="PRV-001")!.dependsOn=["\uE000","\u{10000}"];
  assert.equal(taskDependencyInventoryEvidence(f.encoded(),f.binding,true).status,"authenticated_producer_metadata");
  f.inventory.currentRows.find(row=>row.id==="PRV-001")!.dependsOn.reverse();
  assert.throws(()=>taskDependencyInventoryEvidence(f.encoded(),f.binding,true),/dependency keys are not canonical/);
});

test("producer metadata rejects Unicode path aliases using native casefold",()=>{
  const f=fixture(),aliases=[row("CASE-001","Pattern","30_Patterns/Straße.md"),row("CASE-002","Pattern","30_Patterns/STRASSE.md")];
  for(const rows of [f.inventory.currentRows,f.inventory.effectiveRows]){
    rows.push(...aliases);rows.sort((a,b)=>a.id.toLowerCase()<b.id.toLowerCase()?-1:1);
  }
  assert.throws(()=>taskDependencyInventoryEvidence(f.encoded(),f.binding,true),/candidate order or identity differs/);
});
test("producer metadata inventory rejects omitted required seed and removed dependency",()=>{
  for(const change of ["seed","dependency"]){const f=fixture();
    if(change==="seed"){
      f.inventory.effectiveRows.find(r=>r.id==="REQ-001")!.required=false;
    }else f.inventory.effectiveRows.find(r=>r.id===taskId)!.dependsOn=[];
    assert.throws(()=>taskDependencyInventoryEvidence(f.encoded(),f.binding),/closure differs|context source differs/);
  }
});
test("producer metadata inventory rejects private and foreign reached dependencies",()=>{
  for(const field of ["private","foreign"]){const f=fixture(),r=f.inventory.effectiveRows.find(r=>r.id==="DEP-001")!;
    if(field==="private")r.sensitivity="private";else r.project="another";
    r.eligible=false;
    assert.throws(()=>taskDependencyInventoryEvidence(f.encoded(),f.binding),/forbidden|context source differs/);
  }
});
test("producer metadata inventory rejects source, task, original epoch, fence and byte changes",()=>{
  const f=fixture(),original=f.encoded();
  assert.throws(()=>taskDependencyInventoryEvidence(Buffer.concat([original,Buffer.from("\n")]),f.binding),/canonical/);
  assert.throws(()=>taskDependencyInventoryEvidence(original,{...f.binding,taskId:"other"}),/Task/);
  assert.throws(()=>taskDependencyInventoryEvidence(original,{...f.binding,authority:{...(f.binding.authority as object),epoch:"0".repeat(64)}}),/epoch differs/);
  f.inventory.fences.sourcesAfter={};assert.throws(()=>taskDependencyInventoryEvidence(f.encoded(),f.binding),/fence differs/);
});
test("unknown historical parser stays held and is refused for live approval",()=>{
  const f=fixture();f.inventory.namespace.parser="future-parser/2";const raw=f.encoded();
  assert.equal(taskDependencyInventoryEvidence(raw,f.binding,true).status,"held_unknown_policy");
  assert.throws(()=>taskDependencyInventoryEvidence(raw,f.binding),/unsupported parser/);
});

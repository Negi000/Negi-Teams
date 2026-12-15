import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { archivedTaskCompilerSemantics, ARCHIVED_COMPILER_POLICY, type ArchivedCompilerSemanticsInput } from "../src/server/orchestration/archivedTaskCompilerSemantics.ts";
import type { ArchivedTaskCompilerInventory } from "../src/server/orchestration/archivedTaskCompiler.ts";
import type { TaskDependencyInventory, TaskDependencyRow } from "../src/server/orchestration/taskDependencyInventory.ts";
import type { VaultTaskContract } from "../src/server/orchestration/vaultTaskContract.ts";
import { parseVaultNoteBytes, pythonCasefold, renderVaultContextPack } from "../src/server/orchestration/vaultNoteBytes.ts";
const hash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("hex");
const taskId = "NT-TASK-COMPILER-FIXTURE";
function fixture(query = "find", summary = "find "+"😀".repeat(6500)) {
  const taskData = { objective: query, in_scope: ["文書"], out_of_scope: ["公開"], allowed_paths: ["docs/result.md"],
    invariants: ["既存成果を保護する"], acceptance: ["文書がある"], verification: ["固定検証"], escalation: ["変更時は停止"],
    base_sha: "a".repeat(40), max_attempts: 1, time_limit_minutes: 5 };
  const note = (id: string, kind: string, path: string, body: string, extra = "") => {
    const bytes = Buffer.from(`---\nid: ${id}\nkind: ${kind}\nproject: fixture\nscope: project\nstatus: active\nversion: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\n${extra}---\n${body}`);
    return { id, path, sha256: hash(bytes), bytes };
  };
  const rows = [note("REQ-001", "Spec", "00_System/required.md", "必須条件\n", "required: true\nroles:\n  - astra\n"),
    note(taskId, "Task", `80_Tasks/${taskId}.md`, "# Task\n```negi-task-contract\n"+JSON.stringify(taskData,null,2)+"\n```\n",
      "approval_ref: user:fixture\ntask_class: code\n"),
    note("DEP-001", "Pattern", "30_Patterns/dependency.md", "依存先全文\n", "summary: 依存先要約\n"),
    note("OPT-A", "Pattern", "30_Patterns/a.md", "追加本文は要約に含めない\n", `title: find\nsummary: ${summary}\ndepends_on:\n  - DEP-001\n`),
    note("OPT-B", "Pattern", "30_Patterns/b.md", "本文B\n", `summary: ${summary}\n`),
    note("OPT-C", "Pattern", "30_Patterns/c.md", "find\n", "roles:\n  - astra\n"),
    note("TASK-SIBLING", "Task", "80_Tasks/sibling.md", "find\n"),
    note("UNUSED-001", "Pattern", "30_Patterns/unused.md", "未選択資料\n")];
  const parsed = rows.map(row => parseVaultNoteBytes(row.bytes,row.path));
  const sourceRows = [parsed[1]!,parsed[0]!].map(note => ({ id:note.id,kind:note.properties.kind,version:note.version,path:note.path,sha256:note.sha256 }));
  const source: VaultTaskContract = { schemaVersion:"negi-task-contract/1",vaultId:taskId,version:1,sha256:rows[1]!.sha256,
    project:"fixture",taskClass:"code",objective:query,acceptance:taskData.acceptance,baseSha:taskData.base_sha,
    scope:{in:taskData.in_scope,out:taskData.out_of_scope,allowedPaths:taskData.allowed_paths},invariants:taskData.invariants,
    verification:taskData.verification,escalation:taskData.escalation,limits:{maxAttempts:1,timeLimitMinutes:5},sourceNotes:sourceRows };
  const context = Buffer.from(renderVaultContextPack([parsed[0]!,parsed[1]!,parsed[2]!,parsed[3]!],["REQ-001",taskId,"DEP-001"],
    {project:"fixture",role:"sol",query,taskClass:"code"}));
  const metadata = parsed.map(note => ({id:note.id,kind:note.properties.kind,version:note.version,path:note.path,sha256:note.sha256,
    project:"fixture",scope:"project",status:"active",sensitivity:"local",required:note.properties.required??false,
    dependsOn:[...new Set(note.properties.depends_on.map(pythonCasefold))].sort(),taskClasses:note.properties.task_classes,
    sourceVersions:note.properties.source_versions,sourceRefs:note.properties.source_refs,approvalRef:note.properties.approval_ref??null,
    taskClass:note.properties.task_class??null,eligible:true,lessonApplies:true })) as TaskDependencyRow[];
  // These pure cases assume the enclosing signed inventory/Knowledge evidence.
  // The relocation test separately exercises genuine native human/HMAC proofs.
  const inventory = { task:{id:taskId,project:"fixture",taskClass:"code",role:"sol",query,allowPrivate:false,
    excludeOptionalTasks:true,requiredIds:[taskId.toLowerCase()],historicalKnowledge:false},
    bindings:{knowledgeProofRef:null,knowledgeSelectionRef:null},
    currentRows:metadata.filter(row=>row.id!==taskId),effectiveRows:metadata,closure:sourceRows,
    contextSources:JSON.parse(/<!-- manifest: (\{[^\n]*\});/.exec(context.toString())![1]!).sources } as TaskDependencyInventory;
  const compiler = { runtime:{implementation:"cpython",cacheTag:"cpython-312",version:"3.12.0 fixture",optimize:0},
    files:Object.entries(ARCHIVED_COMPILER_POLICY.files).map(([name,sha256])=>({name,sha256})) } as ArchivedTaskCompilerInventory;
  const input:ArchivedCompilerSemanticsInput={compiler,source,context,taskClass:"code",notes:rows,inventory,knowledge:null};
  return {input,rows,parsed,metadata};
}
function replaceContext(f:ReturnType<typeof fixture>,ids:string[],mandatory:string[]) {
  f.input.context=Buffer.from(renderVaultContextPack(ids.map(id=>f.parsed.find(note=>note.id===id)!),mandatory,
    {project:"fixture",role:"sol",query:f.input.source.objective,taskClass:"code"}));
  f.input.inventory!.contextSources=JSON.parse(/<!-- manifest: (\{[^\n]*\});/.exec(f.input.context.toString())![1]!).sources;
}
function pin(f:ReturnType<typeof fixture>,ids:string[]) {
  const proofRef="original-key#sha256="+"a".repeat(64),selectionSha256="b".repeat(64);
  f.input.inventory!.bindings.knowledgeProofRef=proofRef;
  f.input.inventory!.bindings.knowledgeSelectionRef="original-selection#sha256="+selectionSha256;
  f.input.knowledge={status:"authenticated_historical_selection",proofRef,selectionSha256,contextIds:ids,lessons:[]} as unknown as NonNullable<ArchivedCompilerSemanticsInput["knowledge"]>;
}
function lesson(f:ReturnType<typeof fixture>,stale=false) {
  const id="LESSON-COMPILER",path="40_Lessons/conditional.md",digest=stale?"e".repeat(64):f.rows[0]!.sha256;
  const bytes=Buffer.from(`---\nid: ${id}\nkind: Lesson\nproject: fixture\nscope: project\nstatus: active\nversion: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\ntask_classes:\n  - code\nsource_versions:\n  - REQ-001@1:${digest}\n---\n条件付き資料の全文\n`);
  const row={id,path,sha256:hash(bytes),bytes},note=parseVaultNoteBytes(bytes,path);
  const metadata:TaskDependencyRow={id,path,sha256:row.sha256,kind:"Lesson",version:1,project:"fixture",scope:"project",status:"active",
    sensitivity:"local",required:false,dependsOn:[],taskClasses:["code"],sourceVersions:note.properties.source_versions,
    sourceRefs:["user:fixture"],approvalRef:null,taskClass:null,eligible:true,lessonApplies:!stale};
  f.rows.push(row);f.parsed.push(note);f.metadata.push(metadata);f.input.inventory!.currentRows.push(metadata);
  replaceContext(f,["DEP-001",taskId,"REQ-001","OPT-A",id],["DEP-001",taskId,"REQ-001"]);
  return row;
}
test("compiler policy pins all six current reviewed sources and holds unreviewed runtime/helper before parsing",async()=>{
  for(const [name,digest] of Object.entries(ARCHIVED_COMPILER_POLICY.files))
    assert.equal(hash(await readFile(new URL(`../scripts/${name}`,import.meta.url))),digest);
  const f=fixture();
  for(const compiler of [null,{...f.input.compiler!,runtime:{...f.input.compiler!.runtime,optimize:1}},
    {...f.input.compiler!,files:f.input.compiler!.files.map(row=>({...row,sha256:"0".repeat(64)}))}]){
    assert.equal(archivedTaskCompilerSemantics({...f.input,compiler,context:Buffer.from("opaque future bytes")}).status,"held_unknown_compiler_policy");
  }
});
test("ranking, role filtering, optional Task exclusion and dependency promotion use original codepoint budget",()=>{
  const f=fixture(),result=archivedTaskCompilerSemantics(f.input);
  assert.equal(result.status,"authenticated_compiler_selection");
  if(result.status!=="authenticated_compiler_selection")throw Error("unexpected hold");
  assert.equal(result.maxChars,14_000);assert.ok(f.input.context.toString().length>14_000);
  assert.deepEqual(result.mandatoryIds,["DEP-001",taskId,"REQ-001"]);
  assert.ok(result.selectedIds.includes("OPT-A"));assert.ok(!result.selectedIds.includes("OPT-B"));
  for(const capability of ["canExecute","canAccept","canApply","canRollback"] as const)assert.equal(result[capability],false);
});
test("a self-consistent rendered manifest cannot omit ranked candidates or promote the wrong optional row",()=>{
  for(const [ids,mandatory] of [
    [[taskId,"REQ-001"],[taskId,"REQ-001"]],
    [[taskId,"REQ-001","OPT-B"],[taskId,"REQ-001"]],
    [[taskId,"REQ-001","DEP-001","OPT-A"],[taskId,"REQ-001","DEP-001","OPT-A"]],
  ]){
    const f=fixture();replaceContext(f,ids!,mandatory!);
    assert.throws(()=>archivedTaskCompilerSemantics(f.input),/candidate\/ranking\/budget decisions differ/);
  }
});
test("original universe overlay and complete required closure reject correctly rehashed metadata omissions",()=>{
  const f=fixture();f.input.inventory!.effectiveRows=f.metadata.filter(row=>row.id!=="UNUSED-001");
  assert.throws(()=>archivedTaskCompilerSemantics(f.input),/effective universe differs/);
  const required=fixture(),row=required.rows[7]!;
  row.bytes=Buffer.from(row.bytes.toString().replace("---\n未選択資料","required: true\n---\n未選択資料"));
  row.sha256=hash(row.bytes); // required Pattern is malformed even before closure.
  assert.throws(()=>archivedTaskCompilerSemantics(required.input),/required|inventory metadata/);
  const invalid=fixture();invalid.input.inventory!.task.excludeOptionalTasks=false;
  assert.throws(()=>archivedTaskCompilerSemantics(invalid.input),/stage options differ/);
});
test("missing original universe bytes or inventory stay held and never use a later raw body",()=>{
  const f=fixture();assert.equal(archivedTaskCompilerSemantics({...f.input,inventory:null}).status,"held_compiler_inventory_missing");
  const missing=archivedTaskCompilerSemantics({...f.input,notes:f.rows.slice(0,7)});
  assert.equal(missing.status,"held_compiler_original_bytes");assert.equal(missing.missingOriginalRows.length,1);
  const wrong=fixture();wrong.rows[7]!.bytes=Buffer.concat([wrong.rows[7]!.bytes,Buffer.from("later body")]);
  assert.throws(()=>archivedTaskCompilerSemantics(wrong.input),/digest differs/);
});
test("authenticated pinned context limits optional candidates while keeping mandatory dependencies",()=>{
  const f=fixture();replaceContext(f,[taskId,"REQ-001"],[taskId,"REQ-001"]);
  pin(f,[taskId,"REQ-001"]);
  assert.equal(archivedTaskCompilerSemantics(f.input).status,"authenticated_compiler_selection");
  f.input.knowledge=null;assert.equal(archivedTaskCompilerSemantics(f.input).status,"held_compiler_knowledge");
});
test("required content over original budget is rejected without shrinking original requirements",()=>{
  const f=fixture("find","find"),row=f.rows[0]!;
  row.bytes=Buffer.concat([row.bytes,Buffer.from("x".repeat(14_001))]);row.sha256=hash(row.bytes);
  for(const rows of[f.input.inventory!.currentRows,f.input.inventory!.effectiveRows])rows.find(value=>value.id===row.id)!.sha256=row.sha256;
  f.input.source.sourceNotes.find(value=>value.id===row.id)!.sha256=row.sha256;
  f.parsed[0]=parseVaultNoteBytes(row.bytes,row.path);replaceContext(f,[taskId,"REQ-001"],[taskId,"REQ-001"]);
  assert.throws(()=>archivedTaskCompilerSemantics(f.input),/required pack exceeds original character bound/);
});
test("live Lesson source versions and historical Lesson replacement follow their original stage mode",()=>{
  const live=fixture();lesson(live);assert.equal(archivedTaskCompilerSemantics(live.input).status,"authenticated_compiler_selection");
  const stale=fixture();lesson(stale,true);
  assert.throws(()=>archivedTaskCompilerSemantics(stale.input),/candidate\/ranking\/budget decisions differ/);
  const historical=fixture(),row=lesson(historical,true);
  pin(historical,historical.input.inventory!.contextSources.map(value=>String(value.id)));
  historical.input.inventory!.task.historicalKnowledge=true;
  historical.metadata.find(value=>value.id===row.id)!.lessonApplies=true;
  if(historical.input.knowledge?.status!=="authenticated_historical_selection")throw Error("missing test authority");
  historical.input.knowledge={...historical.input.knowledge,lessons:[{id:row.id,path:row.path,sha256:row.sha256,managed:false,approvalRef:null}]};
  assert.equal(archivedTaskCompilerSemantics(historical.input).status,"authenticated_compiler_selection");
  historical.input.inventory!.task.historicalKnowledge=false;
  assert.throws(()=>archivedTaskCompilerSemantics(historical.input),/raw Lesson applicability differs/);
});
test("selection and source closure agree with trusted CPython 3.12 for Unicode queries, pins and native exclusions",t=>{
  const configured=process.env.NEGI_TEST_PYTHON_312;
  const candidates=configured?[{file:configured,args:[] as string[]}]:[
    ...(process.platform==="win32"?[{file:"py",args:["-3.12"]}]:[]),{file:"python3.12",args:[]},{file:"python",args:[]}];
  const python=candidates.find(candidate=>{
    try{return execFileSync(candidate.file,[...candidate.args,"-c","import sys;print(sys.implementation.name,sys.implementation.cache_tag,sys.version_info[:2])"],
      {encoding:"utf8",timeout:5000,windowsHide:true,stdio:["ignore","pipe","ignore"]}).trim()==="cpython cpython-312 (3, 12)";}catch{return false;}
  });
  if(!python){if(configured)throw Error("NEGI_TEST_PYTHON_312 must name CPython 3.12");t.skip("CPython 3.12 unavailable");return;}
  const cases=[fixture(),fixture("find\u001cFIND"),fixture("FiNd\u0085find"),fixture("find\ufeffFIND"),fixture("find"),fixture("find"),fixture(),fixture()];
  pin(cases[4]!,[taskId,"REQ-001"]);pin(cases[5]!,["DEP-001",taskId,"REQ-001","OPT-A"]);
  lesson(cases[6]!);
  const historic=cases[7]!,historicLesson=lesson(historic,true);
  historic.metadata.find(row=>row.id===historicLesson.id)!.lessonApplies=true;
  historic.input.inventory!.task.historicalKnowledge=true;
  pin(historic,historic.input.inventory!.contextSources.map(row=>String(row.id)));
  if(historic.input.knowledge?.status!=="authenticated_historical_selection")throw Error("missing test authority");
  historic.input.knowledge={...historic.input.knowledge,lessons:[{id:historicLesson.id,path:historicLesson.path,sha256:historicLesson.sha256,managed:false,approvalRef:null}]};
  const script=String.raw`
import json,sys
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/"scripts"))
import negi_vault as vault
import negi_task_contract as contracts
class Authority:
    def __init__(self,historical): self.historical=historical
    def allows(self,note): return True
out=[]
for case in json.load(sys.stdin):
    root=Path.cwd()/"synthetic-no-io-vault"
    notes={}
    for row in case["notes"]:
        note=vault.parse_note(row["content"].encode(),root/row["path"],row["path"])
        notes[note.id.casefold()]=note
    authority=Authority(case["historical"]) if case["pinned"] is not None else None
    source=contracts.export_contract(notes,case["taskId"],"fixture",task_class_override="code",knowledge_authority=authority)
    pack=vault.build_pack(notes,"fixture","sol",case["query"],[case["taskId"]],14000,
        task_class="code",exclude_optional_tasks=True,pinned_ids=case["pinned"],knowledge_authority=authority)
    out.append({"source":source,"context":pack})
print(json.dumps(out,ensure_ascii=False))
`;
  const outputs=JSON.parse(execFileSync(python.file,[...python.args,"-c",script],{encoding:"utf8",windowsHide:true,timeout:30_000,maxBuffer:2_000_000,
    input:JSON.stringify(cases.map(f=>({taskId,query:f.input.source.objective,historical:f.input.inventory!.task.historicalKnowledge,
      pinned:f.input.knowledge?.status==="authenticated_historical_selection"?f.input.knowledge.contextIds:null,
      notes:f.rows.map(row=>({path:row.path,content:row.bytes.toString()}))})))}));
  for(let at=0;at<cases.length;at++){
    const f=cases[at]!,output=outputs[at];assert.deepEqual(output.source,f.input.source);
    f.input.context=Buffer.from(output.context);f.input.inventory!.contextSources=JSON.parse(/<!-- manifest: (\{[^\n]*\});/.exec(output.context)![1]!).sources;
    assert.equal(archivedTaskCompilerSemantics(f.input).status,"authenticated_compiler_selection",`native case ${at}`);
  }
});

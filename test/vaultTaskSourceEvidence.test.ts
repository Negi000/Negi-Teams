import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { readVaultTaskSourceEvidence, vaultTaskContextManifest, hasVaultTaskContextManifest } from "../src/server/orchestration/vaultTaskSourceEvidence.ts";
import { parseVaultNoteBytes } from "../src/server/orchestration/vaultNoteBytes.ts";
import type { VaultTaskSourceInterpreter } from "../src/server/orchestration/vaultTaskSourceEvidence.ts";

const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
function fixture(){
  const note=(id:string,kind:string,extra="")=>Buffer.from(`---\nid: ${id}\nkind: ${kind}\nproject: fixture\nscope: project\nstatus: active\nversion: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\n${extra}---\nOriginal ${kind} body\n`);
  const spec=note("NT-SPEC-FIXTURE","Spec"),task=note("NT-TASK-FIXTURE","Task","approval_ref: user:fixture\n");
  const map=new Map([["10_Projects/spec.md",spec],["80_Tasks/task.md",task]]);
  const source={schemaVersion:"negi-task-contract/1",vaultId:"NT-TASK-FIXTURE",version:1,sha256:hash(task),project:"fixture",
    objective:"Keep original bytes",baseSha:"a".repeat(40),scope:{in:["docs"],out:["publishing"],allowedPaths:["docs"]},
    acceptance:["Document exists"],invariants:["Keep existing files"],verification:["Check"],escalation:["Stop"],
    limits:{maxAttempts:1,timeLimitMinutes:5},sourceNotes:[{id:"NT-SPEC-FIXTURE",kind:"Spec",version:1,sha256:hash(spec),path:"10_Projects/spec.md"},
      {id:"NT-TASK-FIXTURE",kind:"Task",version:1,sha256:hash(task),path:"80_Tasks/task.md"}]};
  const bytes=()=>Buffer.from(JSON.stringify(source));
  return {source,map,bytes};
}

const nativeMetadata:VaultTaskSourceInterpreter=(source,bytes)=>{
  const note=parseVaultNoteBytes(bytes,source.path),p=note.properties;
  return {id:note.id,kind:p.kind,version:note.version,status:p.status,project:p.project,
    sensitivity:p.sensitivity,approvalRef:typeof p.approval_ref==="string"?p.approval_ref:null};
};

test("supported native interpreter preserves numeric versions and delimiters without changing legacy checks",async()=>{
  for(const version of ["01","٠١"]){
    const f=fixture(),path="80_Tasks/task.md";
    const bytes=Buffer.from(f.map.get(path)!.toString().replace("version: 1",`version: ${version}`)
      .replace(/^---\n/,"\uFEFF\u2003---\u2028").replace("\n---\n","\n\u2003---\u2029"));
    f.map.set(path,bytes);f.source.sha256=hash(bytes);f.source.sourceNotes[1]!.sha256=hash(bytes);
    const read=async(row:{path:string})=>f.map.get(row.path)!;
    await assert.rejects(readVaultTaskSourceEvidence(f.bytes(),read),/source metadata changed/);
    assert.deepEqual(await readVaultTaskSourceEvidence(f.bytes(),read,nativeMetadata),f.source);
    await assert.rejects(readVaultTaskSourceEvidence(f.bytes(),async row=>row.path===path?Buffer.concat([bytes,Buffer.from("changed")]):read(row),nativeMetadata),/source changed/);
    for(const [before,after,pattern]of[
      ["project: fixture","project: another",/source project mismatch/],
      ["approval_ref: user:fixture","approval_ref: none",/active approved Task source missing/],
    ]as const){
      const changed=Buffer.from(bytes.toString().replace(before,after));f.map.set(path,changed);
      f.source.sha256=hash(changed);f.source.sourceNotes[1]!.sha256=hash(changed);
      await assert.rejects(readVaultTaskSourceEvidence(f.bytes(),read,nativeMetadata),pattern);
    }
  }
});

test("declared source comparison reads only supplied bytes and does not grant authority",async()=>{
  const f=fixture(),reads:string[]=[];
  const source=await readVaultTaskSourceEvidence(f.bytes(),async row=>{reads.push(row.path);return f.map.get(row.path)!;});
  assert.deepEqual(source,f.source);assert.deepEqual(reads,["10_Projects/spec.md","80_Tasks/task.md"]);
  assert.equal("canExecute"in source,false);assert.equal("create"in source,false);
});

test("declared source comparison rejects changed bytes, metadata and missing approved Task",async()=>{
  for(const [label,mutate,pattern]of[
    ["changed body",(bytes:Buffer)=>Buffer.concat([bytes,Buffer.from("changed")]),/source changed/],
    ["changed project",(bytes:Buffer)=>Buffer.from(bytes.toString().replace("project: fixture","project: another")),/source project mismatch/],
    ["unapproved Task",(bytes:Buffer)=>Buffer.from(bytes.toString().replace("approval_ref: user:fixture","approval_ref: none")),/active approved Task source missing/],
  ]as const){
    const f=fixture(),path="80_Tasks/task.md",changed=mutate(f.map.get(path)!);f.map.set(path,changed);
    if(label!=="changed body"){f.source.sha256=hash(changed);f.source.sourceNotes[1]!.sha256=hash(changed);}
    await assert.rejects(readVaultTaskSourceEvidence(f.bytes(),async row=>f.map.get(row.path)!),pattern,label);
  }
  const f=fixture();f.source.sourceNotes[0]!.id="different-id";
  await assert.rejects(readVaultTaskSourceEvidence(f.bytes(),async row=>f.map.get(row.path)!),/source metadata changed/);
});

test("declared source comparison rejects traversal and duplicate source identity before unsafe read",async()=>{
  const f=fixture();f.source.sourceNotes[0]!.path="../outside.md";let reads=0;
  await assert.rejects(readVaultTaskSourceEvidence(f.bytes(),async()=>{reads++;throw Error("must not read");}),/source manifest invalid/);
  assert.equal(reads,0);
  const duplicate=fixture();duplicate.source.sourceNotes.push({...duplicate.source.sourceNotes[0]!});
  await assert.rejects(readVaultTaskSourceEvidence(duplicate.bytes(),async row=>duplicate.map.get(row.path)!),/source manifest invalid/);
});

test("Context Pack coverage distinguishes required full sources from metadata or missing rows",async()=>{
  const f=fixture(),source=await readVaultTaskSourceEvidence(f.bytes(),async row=>f.map.get(row.path)!);
  const manifest={project:"fixture",role:"sol",task_class:null,compiler_version:"fixture",sources:source.sourceNotes.map(row=>({...row,fidelity:"full"}))};
  const text=()=>`Original context\n<!-- manifest: ${JSON.stringify(manifest)}; estimated_tokens=1 -->\n`;
  assert.deepEqual(vaultTaskContextManifest(text(),source,"sol"),manifest);
  assert.equal(hasVaultTaskContextManifest(text()),true);
  assert.equal(hasVaultTaskContextManifest("説明 <!-- manifest: {not JSON} --> 本文継続"),false);
  assert.equal(hasVaultTaskContextManifest("説明\n<!-- manifest: broken -->\n"),false);
  assert.throws(()=>vaultTaskContextManifest("説明\n<!-- manifest: broken -->\n",source,"sol"),/manifest invalid/);
  manifest.sources[0]!.fidelity="metadata";
  assert.throws(()=>vaultTaskContextManifest(text(),source,"sol"),/missing full required source/);
  manifest.sources.shift();assert.throws(()=>vaultTaskContextManifest(text(),source,"sol"),/missing full required source/);
  assert.throws(()=>vaultTaskContextManifest("No original manifest",source,"sol"),/manifest invalid/);
});

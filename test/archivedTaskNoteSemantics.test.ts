import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { archivedTaskNoteSemantics, ARCHIVED_NOTE_POLICY, ARCHIVED_NOTE_BUDGET, type ArchivedNoteSemanticsInput } from "../src/server/orchestration/archivedTaskNoteSemantics.ts";
import type { ArchivedTaskCompilerInventory } from "../src/server/orchestration/archivedTaskCompiler.ts";
import type { TaskDependencyInventory, TaskDependencyRow } from "../src/server/orchestration/taskDependencyInventory.ts";
import type { VaultTaskContract } from "../src/server/orchestration/vaultTaskContract.ts";
import { parseVaultNoteBytes, renderVaultContextPack } from "../src/server/orchestration/vaultNoteBytes.ts";
const hash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("hex");
const taskId = "NT-TASK-FIXTURE";
function fixture() {
  const taskData = { objective: "文書を更新する", in_scope: ["文書"], out_of_scope: ["公開"], allowed_paths: ["docs/result.md"],
    invariants: ["既存成果を保護する"], acceptance: ["文書がある"], verification: ["固定検証"], escalation: ["変更時は停止"],
    base_sha: "a".repeat(40), max_attempts: 1, time_limit_minutes: 5 };
  const note = (id: string, kind: string, path: string, body: string, extra = "") => {
    const raw = Buffer.from(`---\nid: ${id}\nkind: ${kind}\nproject: fixture\nscope: project\nstatus: active\nversion: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\n${extra}---\n${body}`);
    return { id, path, sha256: hash(raw), bytes: raw };
  };
  const rows = [note("REQ-001", "Spec", "00_System/必須.md", "必須条件\n", "required: true\n"),
    note(taskId, "Task", `80_Tasks/${taskId}.md`, "# Task\n```negi-task-contract\n" + JSON.stringify(taskData, null, 2) + "\n```\n", "approval_ref: user:fixture\ntask_class: code\n"),
    note("DEP-001", "Pattern", "30_Patterns/dependency.md", "任意資料の依存先全文\n", "summary: 依存先要約\n"),
    note("OPT-001", "Pattern", "30_Patterns/optional.md", "optional body must not appear\n", "summary: 任意の要約\ndepends_on:\n  - DEP-001\n"),
    note("LESSON-001", "Lesson", "40_Lessons/conditional.md", "条件付きLessonの全文\n", `task_classes:\n  - code\nsource_versions:\n  - REQ-001@1:${"b".repeat(64)}\n`),
    note("UNUSED-001", "Pattern", "30_Patterns/unused.md", "未選択資料\n")];
  const parsed = rows.map(row => parseVaultNoteBytes(row.bytes, row.path));
  const source: VaultTaskContract = { schemaVersion: "negi-task-contract/1", vaultId: taskId, version: 1, sha256: rows[1]!.sha256,
    project: "fixture", taskClass: "code", objective: taskData.objective, acceptance: taskData.acceptance, baseSha: taskData.base_sha,
    scope: { in: taskData.in_scope, out: taskData.out_of_scope, allowedPaths: taskData.allowed_paths }, invariants: taskData.invariants,
    verification: taskData.verification, escalation: taskData.escalation,
    limits: { maxAttempts: 1, timeLimitMinutes: 5 }, sourceNotes: [rows[1]!, rows[0]!].map(row => ({ id: row.id, kind: row.id === taskId ? "Task" : "Spec", version: 1, path: row.path, sha256: row.sha256 })) };
  const context = Buffer.from(renderVaultContextPack(parsed.slice(0, 5), ["REQ-001", taskId, "DEP-001"],
    { project: "fixture", role: "sol", query: source.objective, taskClass: "code" }));
  const metadata: TaskDependencyRow[] = rows.map((row, at) => ({ id: row.id, kind: ["Spec", "Task", "Pattern", "Pattern", "Lesson", "Pattern"][at]!,
    version: 1, path: row.path, sha256: row.sha256, project: "fixture", scope: "project", status: "active", sensitivity: "local",
    required: at === 0, dependsOn: at === 3 ? ["dep-001"] : [], taskClasses: at === 4 ? ["code"] : [],
    sourceVersions: at === 4 ? [`REQ-001@1:${"b".repeat(64)}`] : [], sourceRefs: ["user:fixture"],
    approvalRef: at === 1 ? "user:fixture" : null, taskClass: at === 1 ? "code" : null, eligible: true, lessonApplies: true }));
  // This pure fixture assumes enclosing metadata/HMAC authentication. The
  // native archive fixture separately exercises that production boundary.
  const inventory = { currentRows: metadata, effectiveRows: metadata } as TaskDependencyInventory;
  const compiler = { runtime: { implementation: "cpython", cacheTag: "cpython-312", version: "3.12.0 fixture", optimize: 0 },
    files: [{ name: "negi_vault.py", sha256: ARCHIVED_NOTE_POLICY.vaultSha256 },
      { name: "negi_task_contract.py", sha256: ARCHIVED_NOTE_POLICY.contractSha256 }] } as ArchivedTaskCompilerInventory;
  const input: ArchivedNoteSemanticsInput = { compiler, source, context, taskClass: "code", notes: rows, inventory };
  return { input, taskData, rows, metadata };
}
test("known archived policy identities match the current reviewed native byte sources", async () => {
  for (const [name, sha] of [["negi_vault.py", ARCHIVED_NOTE_POLICY.vaultSha256], ["negi_task_contract.py", ARCHIVED_NOTE_POLICY.contractSha256]])
    assert.equal(hash(await readFile(new URL(`../scripts/${name}`, import.meta.url))), sha);
});
test("original Task block and context render with promoted optional dependency and conditional Lesson", () => {
  const f = fixture(), result = archivedTaskNoteSemantics(f.input);
  assert.equal(result.status, "authenticated_note_contract_context");
  if (result.status !== "authenticated_note_contract_context") throw Error("unexpected hold");
  assert.equal(result.inventoryStatus, "authenticated_raw_metadata"); assert.equal(result.parsedNotes, 6);
  assert.equal(result.selectionStatus, "recorded_manifest_only"); assert.deepEqual(result.missingOriginalRows, []);
  assert.deepEqual(result.localReferences, []); assert.ok(f.input.context.includes("任意資料の依存先全文"));
  assert.ok(!f.input.context.includes("optional body must not appear"));
});
test("changed original body, raw contract and signed metadata cannot be hidden by unchanged source rows", () => {
  const f = fixture();
  assert.throws(() => archivedTaskNoteSemantics({ ...f.input, context: Buffer.from(f.input.context.toString().replace("必須条件", "違う条件")) }), /body rendering differs/);
  assert.throws(() => archivedTaskNoteSemantics({ ...f.input, source: { ...f.input.source, objective: "別の目的" } }), /raw Task export differs/);
  const inventory = structuredClone(f.input.inventory)!; inventory.effectiveRows[5]!.required = true;
  assert.throws(() => archivedTaskNoteSemantics({ ...f.input, inventory }), /parsed inventory metadata differs/);
  const notes = f.rows.map(row => ({ ...row, bytes: Buffer.from(row.bytes) })); notes[0]!.bytes = Buffer.concat([notes[0]!.bytes, Buffer.from("changed")]);
  assert.throws(() => archivedTaskNoteSemantics({ ...f.input, notes }), /digest differs/);
});
test("missing unselected original bytes and unknown retained policy remain distinct held evidence", () => {
  const f = fixture(), missing = archivedTaskNoteSemantics({ ...f.input, notes: f.rows.slice(0, 5) });
  assert.equal(missing.status, "authenticated_note_contract_context"); assert.equal(missing.inventoryStatus, "held");
  assert.equal(missing.missingOriginalRows.length, 1);
  for (const variant of [null, { ...f.input.compiler!, runtime: { ...f.input.compiler!.runtime, version: "3.14.0 future" } },
    { ...f.input.compiler!, files: f.input.compiler!.files.map(row => ({ ...row, sha256: "0".repeat(64) })) }]) {
    const held = archivedTaskNoteSemantics({ ...f.input, compiler: variant }); assert.equal(held.status, "held_unknown_note_policy");
  }
});
test("escaped duplicate Task JSON keys and duplicate contract blocks are rejected", () => {
  for (const duplicate of ["json", "block"]) {
    const f = fixture(), row = f.rows[1]!;
    const text = row.bytes.toString().replace("{\n", '{\n  "obje\\u0063tive": "文書を更新する",\n');
    row.bytes = Buffer.from(duplicate === "json" ? text : row.bytes.toString() + "```negi-task-contract\n{}\n```\n");
    row.sha256 = hash(row.bytes); f.input.source.sha256 = row.sha256;
    f.input.source.sourceNotes.find(source => source.id === taskId)!.sha256 = row.sha256;
    assert.throws(() => archivedTaskNoteSemantics(f.input), /duplicate Task JSON key|block count differs/);
  }
});
test("JSON float/exponent limits retain native integer rejection", () => {
  for (const number of ["1.0", "1e0"]) {
    const f = fixture(), row = f.rows[1]!;
    row.bytes = Buffer.from(row.bytes.toString().replace('"max_attempts": 1', `"max_attempts": ${number}`));
    row.sha256 = hash(row.bytes); f.input.source.sha256 = row.sha256;
    f.input.source.sourceNotes.find(source => source.id === taskId)!.sha256 = row.sha256;
    assert.throws(() => archivedTaskNoteSemantics(f.input), /native JSON integer/);
  }
});

test("unrepresented native decimals and raw proof capacity stay held",()=>{
  const f=fixture(),row=f.rows[5]!;
  row.bytes=Buffer.from(row.bytes.toString().replace("version: 1",`version: ${"0".repeat(640)}1`));row.sha256=hash(row.bytes);
  const held=archivedTaskNoteSemantics(f.input);
  assert.equal(held.status,"held_native_note_representation");
  assert.match(held.reason!,/640/);
  const many=fixture();many.input.notes=Array.from({length:ARCHIVED_NOTE_BUDGET.maxNotes+1},()=>many.rows[0]!);
  assert.equal(archivedTaskNoteSemantics(many.input).status,"held_note_proof_budget");
  const big=fixture();big.input.notes=[{...big.rows[0]!,bytes:Buffer.alloc(ARCHIVED_NOTE_BUDGET.maxBytes+1)}];
  assert.equal(archivedTaskNoteSemantics(big.input).status,"held_note_proof_budget");
});

test("available raw inventory metadata uses native Unicode dependency ordering",()=>{
  const f=fixture(),row=f.rows[5]!;
  row.bytes=Buffer.from(row.bytes.toString().replace("---\n未選択資料","depends_on:\n  - \u{10000}\n  - \uE000\n---\n未選択資料"));row.sha256=hash(row.bytes);
  for(const rows of [f.input.inventory!.currentRows,f.input.inventory!.effectiveRows]){
    rows[5]!.sha256=row.sha256;rows[5]!.dependsOn=["\uE000","\u{10000}"];
  }
  assert.equal(archivedTaskNoteSemantics(f.input).status,"authenticated_note_contract_context");
});

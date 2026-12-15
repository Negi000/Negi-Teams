import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { ARCHIVED_KNOWLEDGE_POLICY, archivedTaskKnowledgeSelection,
  type ArchivedTaskKnowledgeInput } from "../src/server/orchestration/archivedTaskKnowledge.ts";
import { ARCHIVED_NOTE_POLICY } from "../src/server/orchestration/archivedTaskNoteSemantics.ts";
import type { ArchivedTaskCompilerInventory } from "../src/server/orchestration/archivedTaskCompiler.ts";

const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const uuid = (at: number) => `00000000-0000-0000-0000-${String(at).padStart(12, "0")}`;
const noteId = `NT-LESSON-${uuid(1)}`, taskId = `NT-TASK-${uuid(2)}`;
const advice = "推奨: 出典を保存する。\n非適用: 創作。\n反例: 短い創作文。\n";
function note(status: string, version: number, receiptId?: string, id = noteId, body = advice) {
  return `---\nid: ${id}\nkind: Lesson\nproject: negi\nscope: project\nstatus: ${status}\nversion: ${version}\n` +
    "updated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - negi-knowledge:" + id +
    "\ntask_classes:\n  - code\nsource_versions:\n  - SPEC-ORIGINAL@1:" + "a".repeat(64) + "\nroles:\n  - sol\n" +
    (status === "active" ? `approval_ref: user:http-knowledge:${receiptId}\n` : "") + "---\n" + body;
}
function fixture() {
  const key = Buffer.from(Array.from({ length: 32 }, (_, at) => at));
  const proofRoot = join("E:\\original", "setup", "knowledge"), vaultRoot = "E:\\original\\Vault";
  const compiler = { runtime: { implementation: "cpython", cacheTag: "cpython-312", version: "3.12.0 fixture", optimize: 0 },
    files: [{ name: "negi_vault.py", sha256: ARCHIVED_NOTE_POLICY.vaultSha256 },
      { name: "negi_task_contract.py", sha256: ARCHIVED_NOTE_POLICY.contractSha256 },
      { name: "negi_knowledge.py", sha256: ARCHIVED_KNOWLEDGE_POLICY.knowledgeSha256 },
      { name: "negi_task_authoring_v2.py", sha256: ARCHIVED_KNOWLEDGE_POLICY.authoringSha256 }] } as ArchivedTaskCompilerInventory;
  const proofRef = `${join(proofRoot, "server-signing-key")}#sha256=${hash(key)}`;
  const candidate = note("candidate", 1), active = note("active", 2, uuid(4));
  const make = (id: string, op: string, content: string, previousSha256: string) => {
    const receipt = { schema: "negi-human-review/1", id, at: "2026-10-11T00:00:00.000Z", source: "authenticated-browser",
      action: "operation", caseId: "knowledge:" + noteId, runId: "original-review", artifactSha256: hash(content), verificationRef: null,
      data: { domain: "knowledge", op, vaultRoot, noteId, notePath: `40_Lessons/${noteId}.md`, project: "negi", previousSha256,
        content, fields: JSON.stringify({ title: "助言", taskClass: "code", recommendation: "出典を保存する", nonApplicability: "創作", counterexample: "創作文" }),
        origin: JSON.stringify({ caseId: "original-case", text: "元の指摘" }), inputHash: "b".repeat(64), reason: "" } };
    return { receipt, signature: createHmac("sha256", key).update(JSON.stringify(receipt)).digest("hex") };
  };
  const selection = { schema: "negi-task-knowledge-selection/1", project: "negi", requestId: uuid(2), taskId, proofRef,
    contextIds: [taskId, noteId], lessons: [{ id: noteId, path: `40_Lessons/${noteId}.md`, content: active }],
    receipts: [make(uuid(3), "candidate", candidate, "0".repeat(64)), make(uuid(4), "activate", active, hash(candidate))] };
  const input: ArchivedTaskKnowledgeInput = { compiler, selection: Buffer.from(JSON.stringify(selection)), key, proofRef, proofRoot, vaultRoot,
    project: "negi", requestId: uuid(2), taskId, taskClass: "code", contextSources: [
      { id: taskId, kind: "Task", path: `80_Tasks/${taskId}.md`, sha256: "c".repeat(64) },
      { id: noteId, kind: "Lesson", path: `40_Lessons/${noteId}.md`, sha256: hash(active) }] };
  const refresh = () => { input.selection = Buffer.from(JSON.stringify(selection)); };
  const resign = () => { for (const envelope of selection.receipts) envelope.signature =
    createHmac("sha256", key).update(JSON.stringify(envelope.receipt)).digest("hex"); refresh(); };
  return { input, selection, key, make, refresh, resign };
}

test("Knowledge policy is pinned to the reviewed original Python implementations", async () => {
  for (const [name, sha] of [["negi_knowledge.py", ARCHIVED_KNOWLEDGE_POLICY.knowledgeSha256],
    ["negi_task_authoring_v2.py", ARCHIVED_KNOWLEDGE_POLICY.authoringSha256]])
    assert.equal(hash(await readFile(new URL(`../scripts/${name}`, import.meta.url))), sha);
});

test("historical activation authenticates original advice, complete chain and exact pinned context without granting operations", () => {
  const f = fixture(), result = archivedTaskKnowledgeSelection(f.input);
  assert.equal(result.status, "authenticated_historical_selection");
  if (result.status !== "authenticated_historical_selection") throw Error("unexpected hold");
  assert.equal(result.selectionStatus, "pinned_context"); assert.equal(result.applicability, "original_activation_and_task_class");
  assert.equal(result.lessons[0]!.sha256, f.input.contextSources[1]!.sha256); assert.equal(result.lessons[0]!.managed, true);
  assert.deepEqual(result.receiptIds, [uuid(3), uuid(4)]);
  for (const capability of ["canExecute", "canAccept", "canApply", "canRollback"] as const) assert.equal(result[capability], false);
  // Reordering the preserved signed envelopes is legal: versions define the chain.
  f.selection.receipts.reverse(); f.refresh(); assert.equal(archivedTaskKnowledgeSelection(f.input).status, result.status);
  // The source_versions target intentionally has no current filesystem counterpart.
  // Historical authority checks activation and Task class, as the original reader does.
  assert.equal("create" in result, false); assert.equal("apply" in result, false);
});

test("modified signatures, incomplete histories and correctly signed invalid transitions cannot authorize archived advice", () => {
  const variants: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.selection.receipts[0]!.signature = "0".repeat(64); f.refresh(); },
    f => { f.selection.receipts[1]!.receipt.data.content += "Forged"; f.refresh(); },
    f => { f.selection.receipts.shift(); f.refresh(); },
    f => { f.selection.receipts.push(f.selection.receipts[0]!); f.refresh(); },
    f => { f.selection.receipts[1]!.receipt.data.previousSha256 = "d".repeat(64); f.resign(); },
    f => { f.selection.receipts[1]!.receipt.data.vaultRoot = "E:\\other\\Vault"; f.resign(); },
    f => { f.selection.receipts[1]!.receipt.data.origin = "{}"; f.resign(); },
    f => { f.selection.receipts[1]!.receipt.runId = "other-review"; f.resign(); },
    f => { const row = f.selection.receipts[1]!.receipt; row.data.content += "Changed advice"; row.artifactSha256 = hash(row.data.content); f.resign(); },
    f => { const row = f.selection.receipts[1]!.receipt; row.data.content = row.data.content.replace(`http-knowledge:${uuid(4)}`, `http-knowledge:${uuid(5)}`);
      row.artifactSha256 = hash(row.data.content); f.resign(); },
    f => { const row = f.selection.receipts[0]!.receipt; row.data.content = row.data.content.replace("version: 1", "version: 2");
      row.artifactSha256 = hash(row.data.content); f.selection.receipts[1]!.receipt.data.previousSha256 = row.artifactSha256; f.resign(); },
  ];
  for (const mutate of variants) { const f = fixture(); mutate(f); assert.throws(() => archivedTaskKnowledgeSelection(f.input)); }
});

test("original key, selected raw Lesson, Task classification and manifest bindings are independently required", () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.input.key = Buffer.alloc(32, 7); },
    (f: ReturnType<typeof fixture>) => { f.selection.lessons[0]!.content += "Changed selected advice"; f.refresh(); },
    (f: ReturnType<typeof fixture>) => { f.input.taskClass = "research"; },
    (f: ReturnType<typeof fixture>) => { f.selection.contextIds.reverse(); f.refresh(); },
    (f: ReturnType<typeof fixture>) => { f.selection.contextIds.push(noteId.toLowerCase()); f.refresh(); },
    (f: ReturnType<typeof fixture>) => { f.selection.lessons[0]!.path = "40_Lessons/elsewhere.md"; f.refresh(); },
    (f: ReturnType<typeof fixture>) => { f.input.contextSources[1]!.sha256 = "e".repeat(64); },
    (f: ReturnType<typeof fixture>) => { f.input.requestId = uuid(99); },
    (f: ReturnType<typeof fixture>) => { f.input.vaultRoot += "\\..\\Vault"; },
  ]) { const f = fixture(); mutate(f); assert.throws(() => archivedTaskKnowledgeSelection(f.input)); }
});

test("empty selection and unmanaged nested Lessons retain their original scope and never acquire later Knowledge", () => {
  const empty = fixture(); empty.selection.lessons = []; empty.selection.receipts = []; empty.selection.contextIds = [taskId];
  empty.input.contextSources = [empty.input.contextSources[0]!]; empty.refresh();
  assert.equal(archivedTaskKnowledgeSelection(empty.input).status, "authenticated_historical_selection");
  const f = fixture(), id = "UNMANAGED-ADVICE", path = "40_Lessons/共有 知識/補助.md";
  const content = `---\nid: ${id}\nkind: Lesson\nproject: negi\nscope: project\nstatus: active\nversion: 1\n` +
    "updated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\n---\n元の助言。\n";
  f.selection.receipts = []; f.selection.lessons = [{ id, path, content }]; f.selection.contextIds = [taskId, id];
  f.input.contextSources = [f.input.contextSources[0]!, { id, path, kind: "Lesson", sha256: hash(content) }]; f.refresh();
  const result = archivedTaskKnowledgeSelection(f.input); assert.equal(result.status, "authenticated_historical_selection");
  if (result.status === "authenticated_historical_selection") assert.equal(result.lessons[0]!.managed, false);
});

test("saved revocation rejects selection while missing or unknown historical implementations remain explicitly held", () => {
  const f = fixture(), active = f.selection.lessons[0]!.content;
  f.selection.receipts.push(f.make(uuid(5), "deprecate", note("deprecated", 3), hash(active))); f.refresh();
  assert.throws(() => archivedTaskKnowledgeSelection(f.input), /activation does not allow/);
  const original = fixture();
  assert.equal(archivedTaskKnowledgeSelection({ ...original.input, selection: null }).status, "held_knowledge_selection_missing");
  for (const compiler of [null, { ...original.input.compiler!, runtime: { ...original.input.compiler!.runtime, version: "3.14.0" } },
    { ...original.input.compiler!, files: original.input.compiler!.files.map(row => ({ ...row, sha256: "0".repeat(64) })) }]) {
    const held = archivedTaskKnowledgeSelection({ ...original.input, compiler }); assert.equal(held.status, "held_unknown_knowledge_policy");
    assert.equal(held.canExecute, false);
    assert.equal(archivedTaskKnowledgeSelection({ ...original.input, compiler, selection: Buffer.from("future opaque selection") }).status,
      "held_unknown_knowledge_policy");
  }
  const large = fixture(); large.input.selection = Buffer.alloc(400_001); assert.throws(() => archivedTaskKnowledgeSelection(large.input), /bound/);
});

test("exact Unicode Vault paths work while unretained Windows case mappings remain held", { skip: process.platform !== "win32" }, () => {
  const f = fixture(); f.input.vaultRoot = "E:\\共有\\Vault\\İ";
  for (const envelope of f.selection.receipts) envelope.receipt.data.vaultRoot = f.input.vaultRoot;
  f.resign(); assert.equal(archivedTaskKnowledgeSelection(f.input).status, "authenticated_historical_selection");
  for (const envelope of f.selection.receipts) envelope.receipt.data.vaultRoot = "e:/共有/vAuLt/İ";
  f.resign(); assert.equal(archivedTaskKnowledgeSelection(f.input).status, "authenticated_historical_selection");
  for (const envelope of f.selection.receipts) envelope.receipt.data.vaultRoot = "e:/共有/vAuLt/i\u0307";
  f.resign(); assert.equal(archivedTaskKnowledgeSelection(f.input).status, "held_knowledge_path_policy");
});

test("historical selection agrees with the trusted CPython 3.12 reader for activation, loss, corruption and revocation", t => {
  const configured = process.env.NEGI_TEST_PYTHON_312;
  const candidates = configured ? [{ file: configured, args: [] as string[] }] : [
    ...(process.platform === "win32" ? [{ file: "py", args: ["-3.12"] }] : []),
    { file: "python3.12", args: [] }, { file: "python", args: [] }, { file: "python3", args: [] }];
  const python = candidates.find(candidate => {
    try { return execFileSync(candidate.file, [...candidate.args, "-c",
      "import sys; print(sys.implementation.name,sys.implementation.cache_tag,sys.version_info[:2])"],
    { encoding: "utf8", timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim() === "cpython cpython-312 (3, 12)"; }
    catch { return false; }
  });
  if (!python) { if (configured) throw Error("NEGI_TEST_PYTHON_312 must name CPython 3.12");
    t.skip("CPython 3.12 unavailable; configure NEGI_TEST_PYTHON_312 for native parity"); return; }
  const cases = [fixture(), fixture(), fixture(), fixture(), fixture(), fixture(), fixture(), fixture()];
  cases[1]!.selection.receipts.shift(); cases[1]!.refresh();
  cases[2]!.selection.receipts[0]!.signature = "0".repeat(64); cases[2]!.refresh();
  cases[3]!.selection.receipts[1]!.receipt.data.previousSha256 = "e".repeat(64); cases[3]!.resign();
  cases[4]!.selection.lessons[0]!.content += "Changed original"; cases[4]!.refresh();
  cases[5]!.input.taskClass = "research";
  cases[6]!.selection.receipts.reverse(); cases[6]!.refresh();
  const last = cases[7]!; last.selection.receipts.push(last.make(uuid(5), "deprecate", note("deprecated", 3), hash(last.selection.lessons[0]!.content))); last.refresh();
  const expected = cases.map(f => { try { return archivedTaskKnowledgeSelection(f.input).status === "authenticated_historical_selection"; } catch { return false; } });
  const script = String.raw`
import hashlib, hmac, json, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path.cwd() / "scripts"))
import negi_task_authoring_v2 as authoring
import negi_knowledge as knowledge
import negi_vault as vault
def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
results = []
for case in json.load(sys.stdin):
    with tempfile.TemporaryDirectory() as directory:
        base = Path(directory); root = base / "Vault"; root.mkdir()
        proof = base / "knowledge"; proof.mkdir(); run = base / "run"; run.mkdir()
        key = bytes(range(32)); (proof / "server-signing-key").write_bytes(key)
        value = case["selection"]
        value["proofRef"] = str(proof / "server-signing-key") + "#sha256=" + hashlib.sha256(key).hexdigest()
        for envelope in value["receipts"]:
            valid = hmac.compare_digest(envelope["signature"], hmac.new(key, compact(envelope["receipt"]), hashlib.sha256).hexdigest())
            if envelope["receipt"]["data"]["vaultRoot"] == case["vaultRoot"]:
                envelope["receipt"]["data"]["vaultRoot"] = str(root)
            if valid:
                envelope["signature"] = hmac.new(key, compact(envelope["receipt"]), hashlib.sha256).hexdigest()
        raw = compact(value); path = run / "knowledge.json"; path.write_bytes(raw)
        reference = str(path) + "#sha256=" + hashlib.sha256(raw).hexdigest()
        try:
            selected, lessons = authoring.knowledge_selection(root, run / "task.md", value["project"], value["requestId"], value["taskId"], reference)
            authority = knowledge.KnowledgeAuthority(str(proof), root, envelopes=value["receipts"], proof_ref=value["proofRef"])
            sources = case["contextSources"]
            valid = selected["contextIds"] == [row["id"] for row in sources]
            valid = valid and {(row["id"],row["path"],row["sha256"]) for row in sources if row["kind"] == "Lesson"} == {(note.id,note.relative,note.sha256) for note in lessons}
            valid = valid and all(vault.lesson_applies(note, {}, case["taskClass"], value["project"], knowledge_authority=authority) for note in lessons)
            results.append(valid)
        except (vault.VaultError, ValueError, TypeError, KeyError):
            results.append(False)
print(json.dumps(results))
`;
  const actual = JSON.parse(execFileSync(python.file, [...python.args, "-c", script], { encoding: "utf8", windowsHide: true,
    timeout: 30_000, maxBuffer: 1_000_000, input: JSON.stringify(cases.map(f => ({ selection: f.selection,
      vaultRoot: f.input.vaultRoot, taskClass: f.input.taskClass, contextSources: f.input.contextSources }))) }));
  assert.deepEqual(actual, expected); assert.deepEqual(expected, [true, false, false, false, false, false, true, false]);
});

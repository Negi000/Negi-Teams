import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { applicationUndoData, applicationUndoInput, applicationUndoPhaseId, undoFilePlan, undoHash, undoOriginalRefs, validateUndoArtifacts,
  type ApplicationHistory, type TaskApplicationUndoPlan } from "../src/server/orchestration/taskApplicationUndoStore.ts";

test("undo receipts have a separate signature domain, immutable phases and exact result/release fields", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-undo-proof-")); let completed = false;
  try {
    const proofs = await HumanReviewProofStore.open(root), operationId = randomUUID();
    const scope = { runId: "task-fixture", operationId, configSha256: "a".repeat(64), bindingHash: "b".repeat(64) };
    const id = applicationUndoPhaseId(operationId, "intent");
    const input = { ...scope, action: "intent" as const, data: { planRef: "fixture-plan#sha256=" + "c".repeat(64),
      confirmationRef: "user:http-application-undo:" + randomUUID(), previewSha256: "d".repeat(64) } };
    const signed = await proofs.createTaskApplicationUndoReceipt(input, id);
    assert.deepEqual(await proofs.createTaskApplicationUndoReceipt(input, id), signed);
    assert.equal(await proofs.readTaskApplicationReceiptById(id), null);
    assert.equal((await HumanReviewProofStore.openExisting(root)).readTaskApplicationUndoReceiptById instanceof Function, true);
    await assert.rejects(proofs.createTaskApplicationUndoReceipt({ ...input, data: { ...input.data, previewSha256: "e".repeat(64) } }, id), /different evidence/);
    await assert.rejects(proofs.createTaskApplicationUndoReceipt({ ...scope, action: "result", data: { intentRef: signed.evidenceRef,
      journalRef: "journal", objectStateRef: "state", postimageRef: "postimage", quarantineRef: "quarantine", outcome: "applied" } }, applicationUndoPhaseId(operationId, "result")), /receipt invalid/);
    const path = join(root, `task-application-undo-${id}.json`), envelope = JSON.parse(await readFile(path, "utf8"));
    envelope.receipt.data.planRef = "different-plan";
    await writeFile(path, JSON.stringify(envelope) + "\n");
    await assert.rejects(proofs.readTaskApplicationUndoReceiptById(id), /signature invalid/);
    completed = true;
  } finally {
    assert.equal(resolve(dirname(root)), resolve(tmpdir())); assert.match(root, /negi-undo-proof-/);
    if (completed) await rm(root, { recursive: true, force: true });
  }
});

function evidence() {
  const operationId = randomUUID(), repository = resolve(tmpdir(), "undo-object-contract");
  const bytes = (text: string) => ({ bytes: Buffer.byteLength(text), sha256: undoHash(text), mode: "100644" });
  const manifest: any = { runId: "task-fixture", target: { repository }, files: [
    { path: "modify.txt", operation: "modify", before: bytes("old"), after: bytes("new") },
    { path: "add.txt", operation: "add", before: null, after: bytes("added") } ] };
  const object = (index: number, text: string) => ({ dev: "1", ino: String(index + 1), links: "1", creation: "123", write: "456", attributes: 32,
    bytes: Buffer.byteLength(text), sha256: undoHash(text), security: { information: 7, bytes: 20, sha256: undoHash("security") }, streams: [] });
  const before: any = { schema: "negi-task-application-object-state/1", phase: "before", operationId, repository,
    files: [{ path: "modify.txt", location: "target", backupName: null, object: object(0, "old") }, { path: "add.txt", location: null, backupName: null, object: null }] };
  const applied: any = { ...structuredClone(before), phase: "applied", files: [
    { path: "modify.txt", location: "target", backupName: null, object: object(0, "new") }, { path: "add.txt", location: "target", backupName: null, object: object(1, "added") }] };
  const postimage = { objectStateRef: "applied-ref", files: manifest.files.map((f: any) => ({ path: f.path, parents: [{ path: repository, dev: "1", ino: "3" }] })) };
  const history = { intent: { root: resolve(tmpdir(), "undo-proof-contract"), manifest, evidenceRef: "intent-ref", originalObjectState: before,
    originalObjectStateRef: "before-ref", gitPins: [], files: manifest.files.map((f: any) => ({ path: f.path,
      before: f.before ? Buffer.from("old").toString("base64") : null, after: Buffer.from(f.path === "modify.txt" ? "new" : "added").toString("base64") })) },
    terminalObjectState: applied, result: { operationId, runId: manifest.runId, data: { outcome: "applied" } }, signed: { evidenceRef: "result-ref" },
    released: { evidenceRef: "released-ref" }, postimage } as unknown as ApplicationHistory;
  const plan: TaskApplicationUndoPlan = { schema: "negi-task-application-undo-plan/1", runId: manifest.runId, operationId,
    previewSha256: "a".repeat(64), original: undoOriginalRefs(history), plan: undoFilePlan(history), native: { schema: "negi-task-application-undo-native/1",
      ownerSha256: "b".repeat(64), applicationSha256: "c".repeat(64), undoSha256: "d".repeat(64),
      packetSha256: undoHash(JSON.stringify({ schema: "negi-task-application-undo-native/1", ...applicationUndoInput(history), ...applicationUndoData(history) })) } };
  const schema = "negi-task-application-native-journal/1", rows: any[] = [
    { schema, phase: "acquired", operationId, files: 2 }, { schema, phase: "undo-bound", operationId, packetSha256: plan.native.packetSha256 } ];
  [...manifest.files].reverse().forEach((f: any, i: number) => {
    const obj = f.operation === "add" ? applied.files[1].object : before.files[0].object;
    rows.push({ schema, phase: "rollback-start", step: i + 1, path: f.path, operation: f.operation, beforeSha256: f.before?.sha256 ?? null, afterSha256: f.after.sha256 },
      { schema, phase: "rollback-done", step: i + 1, path: f.path, operation: f.operation, identity: { dev: obj.dev, ino: obj.ino }, sha256: obj.sha256 });
  });
  rows.push({ schema, phase: "outcome", operationId, outcome: "rolled_back" });
  const state = { ...structuredClone(before), phase: "rolled_back" };
  const quarantine = { schema: "negi-task-application-undo-quarantine/1", operationId, files: [{ path: "add.txt", name: "undo-added-2.bin", object: applied.files[1].object }] };
  const snapshot = { schema: "negi-task-application-undo-postimage/1", operationId, target: manifest.target,
    files: state.files.map((f: any) => ({ path: f.path, info: f.object ? { dev: f.object.dev, ino: f.object.ino, bytes: f.object.bytes, sha256: f.object.sha256 } : null,
      parents: postimage.files.find((p: any) => p.path === f.path).parents })) };
  const journal = (rows: any[]) => Buffer.from(rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  return { history, plan, rows, journal, state, quarantine, snapshot };
}

test("undo evidence rejects LastWrite drift, substituted quarantine, missing step, native packet and parent changes", () => {
  const f = evidence();
  const validate = (plan = f.plan, rows = f.rows, state = f.state, quarantine = f.quarantine, snapshot = f.snapshot) =>
    validateUndoArtifacts(f.history, plan, f.journal(rows), state, quarantine, snapshot);
  validate();
  const state = structuredClone(f.state); state.files[0].object.write = "789";
  assert.throws(() => validate(f.plan, f.rows, state), /original object differs/);
  const quarantine = structuredClone(f.quarantine); quarantine.files[0].object.ino = "999";
  assert.throws(() => validate(f.plan, f.rows, f.state, quarantine), /retained added object/);
  assert.throws(() => validate(f.plan, f.rows.slice(1)), /acquisition differs/);
  const plan = structuredClone(f.plan); plan.native.packetSha256 = "e".repeat(64);
  assert.throws(() => validate(plan), /native packet differs/);
  const snapshot = structuredClone(f.snapshot); snapshot.files[0].parents[0].ino = "999";
  assert.throws(() => validate(f.plan, f.rows, f.state, f.quarantine, snapshot), /postimage differs/);
});

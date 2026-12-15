import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HumanReviewProofStore, decodeSignedTaskReceipt } from "../src/server/orchestration/humanReviewProof.ts";
import { correctionRestorePhaseId } from "../src/server/orchestration/taskCorrectionRestoreReceipt.ts";

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const scope = () => ({ runId: `task-${randomUUID()}`, configSha256: "a".repeat(64), bindingHash: "b".repeat(64),
  requestId: randomUUID(), operationId: randomUUID() });

test("correction restore receipts retain their own signing domain and exact idempotent phase", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-correction-proof-")), proofs = await HumanReviewProofStore.open(root), fixed = scope();
  const id = correctionRestorePhaseId(fixed.operationId, "intent"), input = { ...fixed, action: "intent" as const,
    data: { planRef: "plan#sha256=" + "c".repeat(64), confirmationRef: "user:http-review:" + randomUUID(),
      nativeReadyRef: "task-application:" + randomUUID() + "#sha256=" + "d".repeat(64),
      nativeIntentRef: "task-application:" + randomUUID() + "#sha256=" + "e".repeat(64) } };
  const saved = await proofs.createTaskCorrectionRestoreReceipt(input, id);
  assert.deepEqual(await proofs.createTaskCorrectionRestoreReceipt(input, id), saved);
  assert.deepEqual(await proofs.readTaskCorrectionRestoreReceipt(saved.evidenceRef), saved.receipt);
  const existing = await HumanReviewProofStore.openExisting(root);
  assert.deepEqual(await existing.readTaskCorrectionRestoreReceipt(saved.evidenceRef), saved.receipt);
  assert.equal(await existing.readTaskApplicationReceiptById(id), null, "restoration never appears as accepted-result application");
  const bytes = await readFile(join(root, `task-correction-restore-${id}.json`)), key = await readFile(join(root, "server-signing-key"));
  assert.throws(() => decodeSignedTaskReceipt("application", `task-application:${id}#sha256=${hash(bytes)}`, bytes, key), /metadata invalid/);
  await assert.rejects(existing.createTaskCorrectionRestoreReceipt({ ...input, data: { ...input.data, planRef: "changed" } }, id), /different evidence/);
  await assert.rejects(existing.createTaskCorrectionRestoreReceipt({ ...fixed, action: "result", data: {
    intentRef: saved.evidenceRef, nativeResultRef: "native", postimageRef: "postimage", outcome: "held" } }, correctionRestorePhaseId(fixed.operationId, "result")), /receipt invalid/);
  assert.deepEqual(await readFile(join(root, `task-correction-restore-${id}.json`)), bytes);
});

test("scoped native transport is isolated and cannot be forged using its child disk key", { skip: process.platform !== "win32" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-correction-transport-")), secret = "fixture-private-host-authority-20261012";
  const parent = await HumanReviewProofStore.open(root, 24_000, { secret }), fixed = scope();
  const before = await readdir(root);
  await assert.rejects(parent.correctionRestoreTransport(fixed.runId, fixed.operationId), /ENOENT/);
  assert.deepEqual(await readdir(root), before, "read-only lookup does not create a transport authority");
  const child = await parent.correctionRestoreTransport(fixed.runId, fixed.operationId, true);
  assert.equal(child.root, join(parent.root, "correction-restore-transports", fixed.runId, fixed.operationId));
  const id = correctionRestorePhaseId(fixed.operationId, "native-ready"), data = { checkpointRef: "checkpoint#sha256=" + "c".repeat(64) };
  const input = { runId: fixed.runId, configSha256: fixed.configSha256, bindingHash: fixed.bindingHash,
    operationId: fixed.operationId, action: "native-ready" as const, data };
  const signed = await child.withTaskExecutionPublication(() => child.createTaskApplicationReceipt(input, id));
  assert.equal(await parent.readTaskApplicationReceiptById(id), null, "ordinary application catalog cannot discover transport envelopes");
  const reopened = await parent.correctionRestoreTransport(fixed.runId, fixed.operationId);
  assert.deepEqual(await reopened.readTaskApplicationReceipt(signed.evidenceRef), signed.receipt);
  const restoreId = correctionRestorePhaseId(fixed.operationId, "intent");
  const restoreInput = { ...fixed, action: "intent" as const, data: {
    planRef: "fixture-plan#sha256=" + "f".repeat(64), confirmationRef: "user:http-review:" + randomUUID(),
    nativeReadyRef: signed.evidenceRef, nativeIntentRef: "task-application:" + randomUUID() + "#sha256=" + "e".repeat(64) } };
  const restoredProof = await parent.withTaskExecutionPublication(() => parent.createTaskCorrectionRestoreReceipt(restoreInput, restoreId));
  assert.deepEqual(await parent.createTaskCorrectionRestoreReceipt(restoreInput, restoreId), restoredProof,
    "exact existing receipt is read-only and needs no publication guard");
  const parentRestart = await HumanReviewProofStore.openExisting(root, 24_000, { secret });
  assert.deepEqual(await parentRestart.readTaskCorrectionRestoreReceipt(restoredProof.evidenceRef), restoredProof.receipt);
  assert.equal(await parentRestart.readTaskApplicationReceiptById(restoreId), null);
  const other = await parent.correctionRestoreTransport(fixed.runId, randomUUID(), true);
  const original = await readFile(join(child.root, `task-application-${id}.json`));
  await writeFile(join(other.root, `task-application-${id}.json`), original);
  await assert.rejects(other.readTaskApplicationReceipt(signed.evidenceRef), /signature invalid/, "copied receipt cannot cross an operation scope");
  const withoutHostSecret = await HumanReviewProofStore.openExisting(root);
  const wrongChild = await withoutHostSecret.correctionRestoreTransport(fixed.runId, fixed.operationId);
  await assert.rejects(wrongChild.readTaskApplicationReceipt(signed.evidenceRef), /signature invalid/, "original host authority is required after restart");
  const forged = { receipt: { ...signed.receipt, data: { checkpointRef: "forged-checkpoint" } }, signature: "" };
  const childDiskKey = await readFile(join(child.root, "server-signing-key"));
  forged.signature = createHmac("sha256", childDiskKey).update(forged.receipt.schema + "\0").update(JSON.stringify(forged.receipt)).digest("hex");
  const bytes = Buffer.from(JSON.stringify(forged) + "\n");
  await writeFile(join(child.root, `task-application-${id}.json`), bytes);
  await assert.rejects(reopened.readTaskApplicationReceipt(`task-application:${id}#sha256=${hash(bytes)}`), /signature invalid/);
});

test("scoped native transport refuses unsafe scope and directory substitution", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-correction-scope-")), proofs = await HumanReviewProofStore.open(root), fixed = scope();
  await assert.rejects(proofs.correctionRestoreTransport("..", fixed.operationId, true), /scope invalid/);
  await assert.rejects(proofs.correctionRestoreTransport(fixed.runId, "..", true), /scope invalid/);
  const parent = join(root, "correction-restore-transports"); await mkdir(parent);
  await writeFile(join(parent, fixed.runId), "external file must remain");
  await assert.rejects(proofs.correctionRestoreTransport(fixed.runId, fixed.operationId, true), /directory alias/);
  assert.equal(await readFile(join(parent, fixed.runId), "utf8"), "external file must remain");
});

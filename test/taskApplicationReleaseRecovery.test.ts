import assert from "node:assert/strict";
import test from "node:test";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { applicationPhaseId, applicationPinnedFile } from "../src/server/orchestration/taskApplicationStore.ts";
import { applicationUndoPhaseId } from "../src/server/orchestration/taskApplicationUndoStore.ts";
import { applicationNativeCompletionExpectation, validateApplicationNativeCompletion, requireApplicationNativeCompletion } from "../src/server/orchestration/taskApplicationCompletionEvidence.ts";
import type { TaskApplicationNativeCompletion, TaskApplicationNativeInput } from "../src/server/orchestration/taskApplicationNative.ts";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

test("native completion rejects substituted packet, source, domain, terminal refs, exit and unfinished output", () => {
  const operationId = randomUUID(), root = resolve(tmpdir(), "completion-contract");
  const input: TaskApplicationNativeInput = { operationId, repository: join(root, "repo"), gitDirectory: join(root, "repo", ".git"),
    commonDirectory: join(root, "repo", ".git"), stateRoot: join(root, "state"), gitPins: [],
    files: [{ path: "a.txt", before: "b2xk", after: "bmV3" }] };
  const result = { outcome: "applied" as const, journalRef: join(input.stateRoot, "application.journal.jsonl") + "#sha256=" + hash("journal"),
    objectStateRef: join(input.stateRoot, "object-applied.json") + "#sha256=" + hash("objects") };
  const expected = applicationNativeCompletionExpectation(input, result);
  const valid: TaskApplicationNativeCompletion = { schema: "negi-task-application-native-completion/1", ...expected,
    finishedFrameSha256: hash(JSON.stringify({ schema: expected.nativeSchema, phase: "finished", operationId, journalRef: result.journalRef })),
    stdoutSha256: hash("synthetic frame evidence"), stdoutBytes: 10, parent: { pid: 100, startToken: "123" }, childPid: 200, exitCode: 0 };
  validateApplicationNativeCompletion(valid, expected);
  const invalid: unknown[] = [ { ...valid, packetSha256: hash("different packet") }, { ...valid, nativeSchema: "negi-task-application-undo-native/1" },
    { ...valid, sources: { ...valid.sources, applicationSha256: hash("different source") } }, { ...valid, journalRef: result.journalRef + "wrong" },
    { ...valid, outcome: "held" }, { ...valid, quarantineRef: "unexpected" }, { ...valid, objectStateRef: null },
    { ...valid, exitCode: 1 }, { ...valid, exitCode: null }, { ...valid, stdoutBytes: 0 }, { ...valid, stdoutBytes: 2_000_001 },
    { ...valid, stdoutSha256: null }, { ...valid, finishedFrameSha256: hash("extra frame") }, { ...valid, childPid: valid.parent.pid },
    { ...valid, parent: { ...valid.parent, startToken: "0" } }, { ...valid, unexpected: true } ];
  for (const value of invalid) assert.throws(() => validateApplicationNativeCompletion(value, expected), /completion/);
});

test("native-finish phases are immutable and domain separated; linked and legacy releases have exact fields", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-completion-proof-")); let completed = false;
  try {
    const proofs = await HumanReviewProofStore.open(root), operationId = randomUUID();
    const scope = { runId: "task-fixture", operationId, configSha256: "a".repeat(64), bindingHash: "b".repeat(64) };
    const data = { resultRef: "fixture-result#sha256=" + hash("result"), completionRef: "fixture-completion#sha256=" + hash("completion") };
    const application = await proofs.createTaskApplicationReceipt({ ...scope, action: "native-finish", data }, applicationPhaseId(operationId, "native-finish"));
    const undo = await proofs.createTaskApplicationUndoReceipt({ ...scope, action: "native-finish", data }, applicationUndoPhaseId(operationId, "native-finish"));
    assert.notEqual(application.evidenceRef, undo.evidenceRef);
    assert.equal(await proofs.readTaskApplicationUndoReceiptById(application.receipt.id), null);
    assert.equal(await proofs.readTaskApplicationReceiptById(undo.receipt.id), null);
    await assert.rejects(proofs.createTaskApplicationReceipt({ ...scope, action: "native-finish", data: { ...data, resultRef: "different" } }, application.receipt.id), /different evidence/);
    const linked = await proofs.createTaskApplicationReceipt({ ...scope, action: "released", data: { resultRef: data.resultRef, nativeFinishRef: application.evidenceRef } }, applicationPhaseId(operationId, "released"));
    assert.equal((await HumanReviewProofStore.openExisting(root)).readTaskApplicationReceiptById instanceof Function, true);
    assert.deepEqual((await proofs.readTaskApplicationReceiptById(linked.receipt.id))!.receipt.data, linked.receipt.data);
    for (const create of [proofs.createTaskApplicationReceipt.bind(proofs), proofs.createTaskApplicationUndoReceipt.bind(proofs)]) {
      await assert.rejects(create({ ...scope, action: "released", data: { resultRef: data.resultRef } }, randomUUID()), /requires native finish reference/);
    }
    const receipt = { ...scope, action: "released", data: { resultRef: data.resultRef }, schema: "negi-task-application-undo-receipt/1",
      id: applicationUndoPhaseId(operationId, "released"), at: "2026-10-09T00:00:00.000Z", source: "server-task-application-undo" };
    const signature = createHmac("sha256", await readFile(join(root, "server-signing-key"))).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
    await writeFile(join(root, `task-application-undo-${receipt.id}.json`), JSON.stringify({ receipt, signature }) + "\n", { flag: "wx" });
    assert.deepEqual((await proofs.readTaskApplicationUndoReceiptById(receipt.id))!.receipt, receipt);
    await assert.rejects(proofs.createTaskApplicationReceipt({ ...scope, action: "released", data: { resultRef: data.resultRef, nativeFinishRef: application.evidenceRef, extra: "no" } }, randomUUID()), /receipt invalid/);
    completed = true;
  } finally {
    assert.equal(resolve(dirname(root)), resolve(tmpdir())); assert.match(root, /negi-completion-proof-/);
    if (completed) await rm(root, { recursive: true, force: true });
  }
});

test("signed historical source tuple survives a newer build and malformed or cross-domain tuples stay held", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-completion-history-")); let completed = false;
  try {
    const proofs = await HumanReviewProofStore.open(root), operationId = randomUUID();
    const input: TaskApplicationNativeInput = { operationId, repository: join(root, "repo"), gitDirectory: join(root, "git"), commonDirectory: join(root, "git"),
      stateRoot: root, gitPins: [], files: [{ path: "a.txt", before: "b2xk", after: "bmV3" }] };
    const expected = applicationNativeCompletionExpectation(input, { outcome: "applied", journalRef: "journal", objectStateRef: "objects" });
    const scope = { kind: "application" as const, root, runId: "task-fixture", operationId, configSha256: "a".repeat(64), bindingHash: "b".repeat(64), resultRef: "signed-result" };
    const sources = { ownerSha256: hash("historical owner"), applicationSha256: hash("historical application"), undoSha256: null };
    const historical = { schema: "negi-task-application-native-completion/1" as const, ...expected, sources,
      finishedFrameSha256: hash(JSON.stringify({ schema: expected.nativeSchema, phase: "finished", operationId, journalRef: expected.journalRef })),
      stdoutSha256: hash("historical frames"), stdoutBytes: 10, parent: { pid: 100, startToken: "123" }, childPid: 200, exitCode: 0 as const };
    // Strict live validation still rejects a source tuple from another build.
    assert.throws(() => validateApplicationNativeCompletion(historical, expected), /source or terminal/);
    const completionRef = await applicationPinnedFile(root, "native-completion.json", Buffer.from(JSON.stringify(historical) + "\n"));
    const finished = await proofs.createTaskApplicationReceipt({ runId: scope.runId, operationId, configSha256: scope.configSha256, bindingHash: scope.bindingHash,
      action: "native-finish", data: { resultRef: scope.resultRef, completionRef } }, applicationPhaseId(operationId, "native-finish"));
    assert.equal((await requireApplicationNativeCompletion(proofs, scope, expected, finished.receipt.id)).evidenceRef, finished.evidenceRef);
    for (const bad of [{ ...historical, sources: { ...sources, ownerSha256: "unknown" } }, { ...historical, sources: { ...sources, undoSha256: hash("undo") } },
      { ...historical, sources: { ...sources, extra: true } }]) {
      assert.throws(() => validateApplicationNativeCompletion(bad, { ...expected, sources: bad.sources as any }), /source fields/);
    }
    completed = true;
  } finally {
    assert.equal(resolve(dirname(root)), resolve(tmpdir())); assert.match(root, /negi-completion-history-/);
    if (completed) await rm(root, { recursive: true, force: true });
  }
});

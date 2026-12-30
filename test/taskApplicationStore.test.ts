import { setTimeout as delay } from "node:timers/promises";
import { Task3ExecutionHost } from "../src/server/orchestration/task3ExecutionHost.ts";
import type { Task3ExecutionAuthority } from "../src/server/orchestration/task3ExecutionAuthority.ts";
import { releasedTask3BoardStage } from "../src/server/orchestration/taskApplicationActions.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { HumanReviewProofStore, type TaskApplicationReceipt } from "../src/server/orchestration/humanReviewProof.ts";
import { applicationPhaseId, applicationPinnedFile, applicationRootsSeparate, observeApplication,
  reserveApplication, saveApplicationIntent, readApplicationIntent, applicationOperationIds } from "../src/server/orchestration/taskApplicationStore.ts";
import { validateApplicationArtifacts } from "../src/server/orchestration/taskApplicationStore.ts";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import type { TaskApplicationManifest } from "../src/shared/taskApplication.ts";
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
/** Pre-feature signed bytes for compatibility tests; current production writers
 * must reject a new release without its native completion reference. */
async function writeLegacyApplicationRelease(proofs: HumanReviewProofStore,
  input: Omit<TaskApplicationReceipt, "schema" | "id" | "at" | "source">, id: string) {
  assert.equal(resolve(dirname(dirname(proofs.root))), resolve(tmpdir()));
  assert.match(dirname(proofs.root), /negi-app-store-/); assert.equal(input.action, "released");
  const receipt = { ...input, schema: "negi-task-application-receipt/1", id, at: "2026-10-09T00:00:00.000Z", source: "server-task-application" };
  const signature = createHmac("sha256", await readFile(join(proofs.root, "server-signing-key")))
    .update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
  await writeFile(join(proofs.root, `task-application-${id}.json`), JSON.stringify({ receipt, signature }) + "\n", { flag: "wx" });
}
async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const f = await setup();
  try { await run(f); } finally {
    assert.equal(resolve(dirname(f.root)), resolve(tmpdir())); assert.match(f.root, /negi-app-store-/);
    await rm(f.root, { recursive: true, force: true });
  }
}
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "negi-app-store-")), repository = join(root, "repo"), proofRoot = join(root, "proofs");
  await mkdir(repository); const proofs = await HumanReviewProofStore.open(proofRoot), operationId = randomUUID(), runId = "task-fixture";
  const { root: stateRoot } = await reserveApplication(proofs, runId, operationId);
  const manifest: TaskApplicationManifest = { schema: "negi-task-application-capture/1", runId, configSha256: "a".repeat(64), bindingHash: "b".repeat(64),
    resultRevision: 0, resultRef: "result#sha256=" + "c".repeat(64), reviewId: "task3-checkout:" + operationId, artifactSha256: "d".repeat(64),
    acceptanceRef: "user:http-review:" + randomUUID(), pathIdentitySha256: "e".repeat(64), target: { repository,
      gitDirectory: join(repository, ".git"), commonDirectory: join(repository, ".git"), head: "1".repeat(40), ref: "refs/heads/main",
      originalRefKnown: false, identitySha256: "2".repeat(64), gitStateSha256: "3".repeat(64) },
    files: [{ path: "a.txt", operation: "modify", before: { sha256: hash("before"), bytes: 6, mode: "100644", blob: "4".repeat(40) },
      after: { sha256: hash("after"), bytes: 5, mode: "100644" } }] };
  const capture = { manifest, previewSha256: canonicalTaskBindingHash(manifest), captured: [{ path: "a.txt", before: Buffer.from("before"), after: Buffer.from("after") }] };
  const confirmationId = randomUUID(), confirmation = { id: confirmationId, action: "task-apply" as const, caseId: manifest.reviewId, runId,
    artifactSha256: manifest.artifactSha256, verificationRef: null,
    data: { operationId, configSha256: manifest.configSha256, previewSha256: capture.previewSha256, acceptanceRef: manifest.acceptanceRef,
      repository, head: manifest.target.head, ref: manifest.target.ref! } };
  await proofs.createCommitted(confirmation);
  const gitPins = [{ path: join(repository, ".git/HEAD"), bytes: Buffer.from("ref: refs/heads/main\n").toString("base64") }];
  return { root, repository, proofs, operationId, runId, stateRoot, capture, confirmationId, confirmation, gitPins };
}

test("application intent binds separate human action, exact backups and Git pins; restart only reads", () => fixture(async f => {
  const signed = await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId);
  const before = await readdir(f.stateRoot), reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
  const saved = await readApplicationIntent(reopened, f.runId, f.operationId);
  assert.equal(saved!.evidenceRef, signed.evidenceRef); assert.equal(saved!.files[0].before, Buffer.from("before").toString("base64"));
  assert.deepEqual(saved!.gitPins, f.gitPins); assert.deepEqual(await readdir(f.stateRoot), before);
  assert.equal(saved!.originalObjectStateRef, null); assert.equal(saved!.originalObjectState, null);
  assert.equal((await reserveApplication(reopened, f.runId, f.operationId)).created, false);
  assert.equal((await observeApplication(reopened, f.runId, f.operationId)).status, "held");
}));

test("application evidence uses its own signature domain and immutable phase identity", () => fixture(async f => {
  const signed = await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId);
  const file = join(f.proofs.root, `task-application-${signed.receipt.id}.json`), envelope = JSON.parse(await readFile(file, "utf8"));
  const key = await readFile(join(f.proofs.root, "server-signing-key"));
  assert.notEqual(envelope.signature, createHmac("sha256", key).update(JSON.stringify(envelope.receipt)).digest("hex"));
  const { schema: _s, id: _i, at: _a, source: _o, ...input } = signed.receipt;
  assert.equal((await f.proofs.createTaskApplicationReceipt(input, signed.receipt.id)).evidenceRef, signed.evidenceRef);
  await assert.rejects(f.proofs.createTaskApplicationReceipt({ ...input, data: { ...input.data, previewSha256: "9".repeat(64) } }, signed.receipt.id), /different evidence/);
  envelope.receipt.data.previewSha256 = "9".repeat(64); const bytes = JSON.stringify(envelope) + "\n"; await writeFile(file, bytes);
  await assert.rejects(f.proofs.readTaskApplicationReceipt(`task-application:${signed.receipt.id}#sha256=${hash(bytes)}`), /signature invalid/);
}));

test("backup tampering and cross-action human acceptance cannot authorize application", () => fixture(async f => {
  const reviewId = randomUUID(); await f.proofs.createCommitted({ ...f.confirmation, id: reviewId, action: "accept" });
  await assert.rejects(saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, reviewId), /human application confirmation/);
  await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId);
  await writeFile(join(f.stateRoot, "before-0.bin"), "foreign content");
  await assert.rejects(readApplicationIntent(f.proofs, f.runId, f.operationId), /artifact changed/);
  assert.equal((await observeApplication(f.proofs, f.runId, f.operationId)).status, "held");
}));

function restoredArtifacts(f: Awaited<ReturnType<typeof setup>>) {
  const schema = "negi-task-application-native-journal/1", declaration = f.capture.manifest.files[0];
  const step = (phase: string, n: number) => ({ schema, phase, step: n, path: declaration.path, operation: declaration.operation,
    beforeSha256: declaration.before!.sha256, afterSha256: declaration.after!.sha256 });
  const rows = [{ schema, phase: "acquired", operationId: f.operationId, files: 1 }, step("apply-start", 1), step("rollback-start", 2),
    { schema, phase: "rollback-done", step: 2, path: declaration.path, operation: declaration.operation,
      identity: { dev: "1", ino: "2" }, sha256: declaration.before!.sha256 },
    { schema, phase: "outcome", operationId: f.operationId, outcome: "rolled_back", reason: "known flush failure" }];
  const journal = Buffer.from(rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  const verification = { schema: "negi-task-application-verification/1", operationId: f.operationId, outcome: "not_run", checks: [] };
  const postimage = { schema: "negi-task-application-postimage/1", operationId: f.operationId, side: "before", target: f.capture.manifest.target,
    files: [{ path: declaration.path, info: { dev: "1", ino: "2", sha256: declaration.before!.sha256, bytes: declaration.before!.bytes },
      parents: [{ path: f.repository, dev: "1", ino: "3" }] }] };
  return { journal, verification, postimage };
}

test("a signed restored result remains held until its exact release is signed", () => fixture(async f => {
  const intent = await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId);
  const artifacts = restoredArtifacts(f);
  const journalRef = await applicationPinnedFile(f.stateRoot, "journal.json", artifacts.journal);
  const verificationRef = await applicationPinnedFile(f.stateRoot, "verification.json", Buffer.from(JSON.stringify(artifacts.verification)));
  const postimageRef = await applicationPinnedFile(f.stateRoot, "postimage.json", Buffer.from(JSON.stringify(artifacts.postimage)));
  const scope = { runId: f.runId, operationId: f.operationId, configSha256: f.capture.manifest.configSha256, bindingHash: f.capture.manifest.bindingHash };
  const signed = await f.proofs.createTaskApplicationReceipt({ ...scope, action: "result", data: { intentRef: intent.evidenceRef,
    journalRef, verificationRef, postimageRef, outcome: "rolled_back" } }, applicationPhaseId(f.operationId, "result"));
  assert.equal((await observeApplication(f.proofs, f.runId, f.operationId)).status, "held");
  const board = () => releasedTask3BoardStage(f.proofs, f.operationId, scope.configSha256);
  assert.equal(await board(), undefined);
  await writeLegacyApplicationRelease(f.proofs, { ...scope, action: "released", data: { resultRef: signed.evidenceRef } }, applicationPhaseId(f.operationId, "released"));
  assert.equal((await observeApplication(f.proofs, f.runId, f.operationId)).status, "rolled_back");
  assert.equal(await board(), "rolled-back");
  let schedulerReads = 0;
  const host = new Task3ExecutionHost({ registrations: f.proofs } as Task3ExecutionAuthority,
    () => { schedulerReads++; throw Error("scheduler unavailable"); }, null, () => true);
  const stage = () => host.projectStage(f.operationId, scope.configSha256);
  try {
    assert.equal(stage(), "checking");
    for (let i = 0; i < 200 && stage() === "checking"; i++) await delay(25);
    assert.equal(stage(), "rolled-back");
    assert.equal(schedulerReads, 0);
  } finally { await host.close(); }
  await assert.rejects(releasedTask3BoardStage(f.proofs, f.operationId, "e".repeat(64)), /registration differs/);
  await mkdir(join(f.stateRoot, "undo"));
  assert.equal(await board(), undefined);
  await writeFile(join(f.stateRoot, "journal.json"), "changed\n");
  await assert.rejects(board());
  assert.equal((await observeApplication(f.proofs, f.runId, f.operationId)).status, "held");
}));

test("terminal artifacts require intent bytes, native steps and consistent verification", () => fixture(async f => {
  const { journal, verification, postimage } = restoredArtifacts(f);
  const validate = (j = journal, p = postimage, v: unknown = verification, outcome = "rolled_back") =>
    validateApplicationArtifacts(f.capture.manifest, f.operationId, outcome, j, p, v);
  validate(); // Interrupted apply is closed only by that file's completed restore.
  assert.throws(() => validate(Buffer.from("{}\n")), /journal acquisition/);
  assert.throws(() => validate(journal, { ...postimage, side: "after" }), /postimage identity/);
  assert.throws(() => validate(journal, { ...postimage, files: [{ ...postimage.files[0], info: { ...postimage.files[0].info, sha256: "f".repeat(64) } }] }), /postimage paths or bytes/);
  assert.throws(() => validate(journal, { ...postimage, files: [{ ...postimage.files[0], parents: [
    { path: join(f.repository, "sibling"), dev: "1", ino: "4" }, ...postimage.files[0].parents] }] }), /postimage parent sequence/);
  assert.throws(() => validate(journal, { ...postimage, files: [{ ...postimage.files[0], parents: [
    ...postimage.files[0].parents, ...postimage.files[0].parents] }] }), /postimage parent sequence/);
  const nestedPath = "nested/deep/a.txt", nestedManifest = structuredClone(f.capture.manifest);
  nestedManifest.files[0].path = nestedPath;
  const nestedJournal = Buffer.from(journal.toString().replaceAll('"a.txt"', JSON.stringify(nestedPath)));
  const nestedParents = [join(f.repository, "nested/deep"), join(f.repository, "nested"), f.repository]
    .map((path, index) => ({ path, dev: "1", ino: String(index + 3) }));
  const nestedPostimage = { ...postimage, files: [{ ...postimage.files[0], path: nestedPath, parents: nestedParents }] };
  validateApplicationArtifacts(nestedManifest, f.operationId, "rolled_back", nestedJournal, nestedPostimage, verification);
  for (const parents of [[nestedParents[2]], [nestedParents[0], nestedParents[2]], [...nestedParents].reverse()]) {
    assert.throws(() => validateApplicationArtifacts(nestedManifest, f.operationId, "rolled_back", nestedJournal,
      { ...nestedPostimage, files: [{ ...nestedPostimage.files[0], parents }] }, verification), /postimage parent sequence/);
  }
  assert.throws(() => validate(journal, postimage, { ...verification, outcome: "passed" }), /verification result/);
  assert.throws(() => validate(journal, postimage, { ...verification, outcome: "failed" }), /verification result/);
  assert.throws(() => validate(journal, postimage, { ...verification, checks: [{ passed: false }] }), /verification result/);
  const badTransition = Buffer.from(journal.toString().replace('"phase":"rollback-start","step":2', '"phase":"apply-start","step":2'));
  assert.throws(() => validate(badTransition), /journal step/);
}));

test("signatures and release cannot turn malformed terminal artifacts into a completed result", () => fixture(async f => {
  const intent = await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId);
  const journalRef = await applicationPinnedFile(f.stateRoot, "journal.json", Buffer.from("{}\n"));
  const verificationRef = await applicationPinnedFile(f.stateRoot, "verification.json", Buffer.from(JSON.stringify({ schema: "negi-task-application-verification/1", operationId: f.operationId, outcome: "passed", checks: [] })));
  const postimageRef = await applicationPinnedFile(f.stateRoot, "postimage.json", Buffer.from(JSON.stringify({ schema: "negi-task-application-postimage/1", operationId: f.operationId })));
  const scope = { runId: f.runId, operationId: f.operationId, configSha256: f.capture.manifest.configSha256, bindingHash: f.capture.manifest.bindingHash };
  const result = await f.proofs.createTaskApplicationReceipt({ ...scope, action: "result", data: { intentRef: intent.evidenceRef,
    journalRef, verificationRef, postimageRef, outcome: "applied" } }, applicationPhaseId(f.operationId, "result"));
  await writeLegacyApplicationRelease(f.proofs, { ...scope, action: "released", data: { resultRef: result.evidenceRef } }, applicationPhaseId(f.operationId, "released"));
  assert.equal((await observeApplication(f.proofs, f.runId, f.operationId)).status, "held");
}));

test("observation preserves incomplete reservations and does not create missing state", () => fixture(async f => {
  const unknown = randomUUID(); await reserveApplication(f.proofs, f.runId, unknown);
  const before = await readdir(f.proofs.root); assert.equal((await observeApplication(f.proofs, f.runId, unknown)).status, "held");
  assert.deepEqual(await applicationOperationIds(f.proofs, "absent-run"), []); assert.deepEqual(await readdir(f.proofs.root), before);
  assert.equal(applicationRootsSeparate(f.repository, f.repository), false);
  assert.equal(applicationRootsSeparate(f.repository, join(f.repository, "nested")), false);
  assert.equal(applicationRootsSeparate(f.repository, f.stateRoot), true);
}));

test("a private byte bundle mismatch cannot be signed and an unknown operation name stays held", () => fixture(async f => {
  const capture = { ...f.capture, captured: [{ ...f.capture.captured[0], before: Buffer.from("forged") }] };
  await assert.rejects(saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, capture, f.gitPins, f.confirmationId), /captured backup bytes differ/);
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "intent")), null);
  await mkdir(join(f.proofs.root, "target-applications", f.runId, "foreign-pending"));
  await assert.rejects(applicationOperationIds(f.proofs, f.runId), /unknown application namespace/);
}));

function objectState(f: Awaited<ReturnType<typeof setup>>, phase: "before" | "rolled_back") {
  const declared = f.capture.manifest.files[0];
  return { schema: "negi-task-application-object-state/1", operationId: f.operationId, repository: f.repository, phase,
    files: [{ path: declared.path, location: "target", backupName: null, object: { dev: "1", ino: "2", links: "1", creation: "100", write: "200",
      attributes: 32, bytes: declared.before!.bytes, sha256: declared.before!.sha256,
      security: { information: 7, bytes: 96, sha256: hash("fixture owner/group/DACL") },
      streams: [{ name: ":fixture:$DATA", bytes: 3, sha256: hash("ads") }] } }] };
}

test("new signed bundle/postimage retain object evidence across a fresh reader and detect tampering", () => fixture(async f => {
  const originalRef = await applicationPinnedFile(f.stateRoot, "object-before.json", Buffer.from(JSON.stringify(objectState(f, "before"))));
  const intent = await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId, originalRef);
  assert.equal(intent.bundle.schema, "negi-task-application-bundle/2");
  const reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
  assert.equal((await readApplicationIntent(reopened, f.runId, f.operationId))!.originalObjectStateRef, originalRef);
  const artifacts = restoredArtifacts(f);
  const objectStateRef = await applicationPinnedFile(f.stateRoot, "object-rolled-back.json", Buffer.from(JSON.stringify(objectState(f, "rolled_back"))));
  const snapshot = { ...artifacts.postimage, schema: "negi-task-application-postimage/2", originalObjectStateRef: originalRef, objectStateRef };
  const journalRef = await applicationPinnedFile(f.stateRoot, "journal.json", artifacts.journal);
  const verificationRef = await applicationPinnedFile(f.stateRoot, "verification.json", Buffer.from(JSON.stringify(artifacts.verification)));
  const postimageRef = await applicationPinnedFile(f.stateRoot, "postimage.json", Buffer.from(JSON.stringify(snapshot)));
  const scope = { runId: f.runId, operationId: f.operationId, configSha256: f.capture.manifest.configSha256, bindingHash: f.capture.manifest.bindingHash };
  const result = await f.proofs.createTaskApplicationReceipt({ ...scope, action: "result", data: {
    intentRef: intent.evidenceRef, journalRef, verificationRef, postimageRef, outcome: "rolled_back" } }, applicationPhaseId(f.operationId, "result"));
  await writeLegacyApplicationRelease(f.proofs, { ...scope, action: "released", data: { resultRef: result.evidenceRef } }, applicationPhaseId(f.operationId, "released"));
  assert.equal((await observeApplication(reopened, f.runId, f.operationId)).status, "rolled_back");
  assert.equal((await observeApplication(reopened, f.runId, f.operationId)).canRollback, false);
  const altered = objectState(f, "before"); altered.files[0].object.security.sha256 = hash("different ACL");
  await writeFile(join(f.stateRoot, "object-before.json"), JSON.stringify(altered));
  assert.equal((await observeApplication(reopened, f.runId, f.operationId)).status, "held");
  await assert.rejects(readApplicationIntent(reopened, f.runId, f.operationId), /artifact changed/);
}));

test("a new intent cannot lose its object evidence through a signed old postimage", () => fixture(async f => {
  const originalRef = await applicationPinnedFile(f.stateRoot, "object-before.json", Buffer.from(JSON.stringify(objectState(f, "before"))));
  const intent = await saveApplicationIntent(f.proofs, f.stateRoot, f.operationId, f.capture, f.gitPins, f.confirmationId, originalRef);
  const artifacts = restoredArtifacts(f);
  const journalRef = await applicationPinnedFile(f.stateRoot, "journal.json", artifacts.journal);
  const verificationRef = await applicationPinnedFile(f.stateRoot, "verification.json", Buffer.from(JSON.stringify(artifacts.verification)));
  const postimageRef = await applicationPinnedFile(f.stateRoot, "postimage.json", Buffer.from(JSON.stringify(artifacts.postimage)));
  const scope = { runId: f.runId, operationId: f.operationId, configSha256: f.capture.manifest.configSha256, bindingHash: f.capture.manifest.bindingHash };
  const result = await f.proofs.createTaskApplicationReceipt({ ...scope, action: "result", data: {
    intentRef: intent.evidenceRef, journalRef, verificationRef, postimageRef, outcome: "rolled_back" } }, applicationPhaseId(f.operationId, "result"));
  await writeLegacyApplicationRelease(f.proofs, { ...scope, action: "released", data: { resultRef: result.evidenceRef } }, applicationPhaseId(f.operationId, "released"));
  assert.equal((await observeApplication(f.proofs, f.runId, f.operationId)).status, "held");
}));

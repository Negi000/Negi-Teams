import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { link, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { readTaskArtifactRef } from "../src/server/orchestration/taskExecutionReceipts.ts";
import { readVersionedReviewFile } from "../src/server/orchestration/versionedTaskReview.ts";
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const input = { runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64), attemptId: "attempt", intentId: "intent",
  action: "thread" as const, data: { threadId: "thread-1" } };
async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "negi-task-receipts-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
test("server Task receipts replay with exact bytes, use separate signature domain, and reject tampering", async () => fixture(async root => {
  const store = await HumanReviewProofStore.open(root), value = await store.createTaskExecutionReceipt(input);
  assert.deepEqual(await (await HumanReviewProofStore.openExisting(root)).readTaskExecutionReceipt(value.evidenceRef), value.receipt);
  const file = join(root, "task-execution-" + value.receipt.id + ".json"), envelope = JSON.parse(await readFile(file, "utf8"));
  const key = await readFile(join(root, "server-signing-key"));
  assert.notEqual(envelope.signature, createHmac("sha256", key).update(JSON.stringify(envelope.receipt)).digest("hex"));
  envelope.receipt.data.threadId = "forged";
  const forged = JSON.stringify(envelope) + "\n"; await writeFile(file, forged);
  await assert.rejects(store.readTaskExecutionReceipt(value.evidenceRef), /bytes changed/);
  await assert.rejects(store.readTaskExecutionReceipt(`task-execution:${value.receipt.id}#sha256=${hash(forged)}`), /signature invalid/);
}));
test("Task receipt schema excludes raw account fields and legacy or changed signing keys", async () => fixture(async root => {
  const store = await HumanReviewProofStore.open(root);
  await assert.rejects(store.createTaskExecutionReceipt({ ...input, data: { ...input.data, rawAccountId: "private" } }), /invalid/);
  await assert.rejects(store.createTaskExecutionReceipt({ ...input, action: "settings", data: { email: "private@example.test" } }), /invalid/);
  const signed = await store.createTaskExecutionReceipt(input);
  assert.equal(await store.read(signed.receipt.id), null);
  assert.deepEqual((await readdir(root)).filter(name => /^[0-9a-f-]{36}\.json$/.test(name)), []);
  await writeFile(join(root, "server-signing-key"), Buffer.alloc(32, 9));
  await assert.rejects(store.readTaskExecutionReceipt(signed.evidenceRef), /key changed/);
  await assert.rejects(store.createTaskExecutionReceipt(input), /key changed/);
}));
test("Task artifacts require fixed digest, registered root and single link", async () => fixture(async root => {
  const file = join(root, "output.md"); await writeFile(file, "observed output");
  const ref = `${file}#sha256=${hash("observed output")}`;
  assert.equal((await readTaskArtifactRef(root, ref)).toString(), "observed output");
  await assert.rejects(readTaskArtifactRef(join(root, "missing"), ref));
  await writeFile(file, "changed"); await assert.rejects(readTaskArtifactRef(root, ref), /changed/);
  await writeFile(file, "observed output"); await link(file, join(root, "alias.md"));
  await assert.rejects(readTaskArtifactRef(root, ref), /unsafe/);
}));

test("artifact and Review readers reject distinct NTFS IDs that collide as Numbers", async t => fixture(async root => {
  const file = join(root, "collision.txt"), text = "unchanged signed bytes", ref = `${file}#sha256=${hash(text)}`;
  await writeFile(file, text);
  assert.equal((await readVersionedReviewFile(file, 10_000_000)).toString(), text);
  const base = 1n << 60n; assert.equal(Number(base), Number(base + 1n));
  const nativeStat = fs.lstat, nativeOpen = fs.open;
  const collision = <T extends { ino: bigint | number }>(stat: T, id: bigint) => new Proxy(stat, {
    get: (target, key, receiver) => key === "ino" ? typeof target.ino === "bigint" ? id : Number(id) : Reflect.get(target, key, receiver)
  });
  const statMock = t.mock.method(fs, "lstat", async (path: string, options?: { bigint?: boolean }) => {
    const stat = await nativeStat(path, options); return path === file ? collision(stat, base) : stat;
  });
  const openMock = t.mock.method(fs, "open", async (path: string, flags: string, mode?: number) => {
    const handle = await nativeOpen(path, flags, mode);
    if (path === file) { const original = handle.stat.bind(handle);
      handle.stat = (async (options?: { bigint?: boolean }) => collision(await original(options), base + 1n)) as typeof handle.stat; }
    return handle;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(readTaskArtifactRef(root, ref), /changed/);
    await assert.rejects(readVersionedReviewFile(file, 1000), /replaced/);
    assert.equal(await readFile(file, "utf8"), text);
  } finally { statMock.mock.restore(); openMock.mock.restore(); syncBuiltinESMExports(); }
}));
test("Task authority rechecks the signing key even when an operation throws after a side effect", async () => fixture(async root => {
  const store = await HumanReviewProofStore.open(root), keyPath = join(root, "server-signing-key"), key = await readFile(keyPath);
  await assert.rejects(store.withTaskAuthority(async () => { await writeFile(keyPath, Buffer.alloc(32, 7));
    throw Error("operation failed after side effect"); }), /key changed/);
  await writeFile(keyPath, key);
  await assert.rejects(store.withTaskAuthority(async () => { throw Error("original operation error"); }), /original operation error/);
}));
test("local revision receipts have a separate authority and never fabricate provider attempts", async () => fixture(async root => {
  const store = await HumanReviewProofStore.open(root);
  const input = { runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64), revision: 1,
    action: "adoption" as const, data: { payloadRef: "payload#sha256=" + "c".repeat(64), authorityRef: "user:http-review:fixture" } };
  const value = await store.createTaskResultRevisionReceipt(input), reopened = await HumanReviewProofStore.openExisting(root);
  assert.deepEqual(await reopened.readTaskResultRevisionReceipt(value.evidenceRef), value.receipt);
  assert.equal("attemptId" in value.receipt, false); assert.equal("intentId" in value.receipt, false);
  assert.equal(await reopened.read(value.receipt.id), null);
  await assert.rejects(reopened.readTaskExecutionReceipt(value.evidenceRef), /reference invalid/);
  await assert.rejects(store.createTaskResultRevisionReceipt({ ...input, attemptId: "invented" } as never), /invalid/);
  await assert.rejects(store.createTaskResultRevisionReceipt({ ...input, revision: 0 }), /invalid/);
  await assert.rejects(store.createTaskResultRevisionReceipt({ ...input, data: { ...input.data, rawAccountId: "private" } }), /invalid/);
  const path = join(root, `task-revision-${value.receipt.id}.json`), envelope = JSON.parse(await readFile(path, "utf8"));
  const key = await readFile(join(root, "server-signing-key"));
  assert.notEqual(envelope.signature, createHmac("sha256", key).update("negi-task-execution-receipt/1\0").update(JSON.stringify(envelope.receipt)).digest("hex"));
  envelope.receipt.data.payloadRef = "different#sha256=" + "d".repeat(64);
  const bytes = JSON.stringify(envelope) + "\n"; await writeFile(path, bytes);
  await assert.rejects(reopened.readTaskResultRevisionReceipt(value.evidenceRef), /bytes changed/);
  await assert.rejects(reopened.readTaskResultRevisionReceipt(`task-revision:${value.receipt.id}#sha256=${hash(bytes)}`), /signature invalid/);
}));

test("local validation phase publication is discoverable, exact and signed after restart", async () => fixture(async root => {
  const store = await HumanReviewProofStore.open(root), id = randomUUID();
  const input = { runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64), revision: 2,
    action: "validation-request" as const, data: { requestRef: "request#sha256=" + "c".repeat(64) } };
  assert.equal(await store.readTaskResultRevisionReceiptById(id), null);
  const [first, parallel] = await Promise.all([store.createTaskResultRevisionReceipt(input, id), store.createTaskResultRevisionReceipt(input, id)]);
  assert.deepEqual(parallel, first);
  const reopened = await HumanReviewProofStore.openExisting(root);
  assert.deepEqual(await reopened.readTaskResultRevisionReceiptById(id), first);
  assert.deepEqual(await reopened.createTaskResultRevisionReceipt(input, id), first);
  await assert.rejects(reopened.createTaskResultRevisionReceipt({ ...input, revision: 3 }, id), /different evidence/);
  await assert.rejects(reopened.createTaskResultRevisionReceipt({ ...input, action: "validation-start" }, randomUUID()), /invalid/);
  assert.equal(await reopened.read(id), null);
  const file = join(root, `task-revision-${id}.json`), value = JSON.parse(await readFile(file, "utf8"));
  value.receipt.revision = 3; await writeFile(file, JSON.stringify(value) + "\n");
  await assert.rejects(reopened.readTaskResultRevisionReceiptById(id), /signature invalid/);
  await assert.rejects(reopened.createTaskResultRevisionReceipt(input, id), /signature invalid/);
}));

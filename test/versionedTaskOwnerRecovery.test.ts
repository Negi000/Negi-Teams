import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { fixtureOptions } from "./fixtures/versionedTaskOwnerRecoveryHost.ts";
import { inspectOriginalTaskOwnerRecovery, publishOriginalTaskOwnerFinish } from "../src/server/orchestration/versionedTaskOwnerRecovery.ts";
import { publishNativeTaskOwner } from "../src/server/orchestration/taskOwnerLifecycle.ts";
import { inspectVersionedTaskExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";
import { schedulerCapacityUsage, versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "../src/server/orchestration/scheduler.ts";
import { readVersionedTask } from "../src/server/orchestration/versionedTaskRunner.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { VersionedTaskService } from "../src/server/orchestration/versionedTaskService.ts";
import type { VersionedTaskAuthority } from "../src/server/orchestration/versionedTaskAuthority.ts";

const exec = promisify(execFile), windows = process.platform === "win32";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function fixture(mode: string, run: (options: Awaited<ReturnType<typeof fixtureOptions>>, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "negi-owner-terminal-"));
  try {
    try { await exec(process.execPath, ["--import", "tsx", resolve("test/fixtures/versionedTaskOwnerRecoveryHost.ts"), "fixture-host", root, mode],
      { cwd: process.cwd(), windowsHide: true, timeout: 120_000, maxBuffer: 16_000 }); }
    catch (error) { if (!(mode === "unknown" && (error as { code?: number }).code === 2)) throw error; }
    await run(await fixtureOptions(root), root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
async function sources(root: string) {
  const result: Record<string, string> = {};
  for (const name of ["execution-owner.json", "execution-children.jsonl", "execution-guard.lock", "execution-finished.json", "run.jsonl"]) {
    try { result[name] = hash(await readFile(join(root, "output", name))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; result[name] = "missing"; }
  }
  result.counters = hash(await readFile(join(root, "counters.json")));
  return result;
}

test("deterministic Task execution publication discovers only exact signed phases", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-owner-phase-"));
  try {
    const store = await HumanReviewProofStore.open(root), id = randomUUID();
    const input = { runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64), attemptId: "attempt", intentId: "intent",
      action: "owner-finish" as const, data: { planRef: "fixture:plan", ownerSourceSha256: "c".repeat(64), terminalSha256: "d".repeat(64) } };
    assert.equal(await store.readTaskExecutionReceiptById(id), null);
    await writeFile(join(root, `task-execution-${id}.json.pending`), "unknown pending");
    assert.equal(await store.readTaskExecutionReceiptById(id), null);
    const first = await store.createTaskExecutionReceipt(input, id);
    assert.deepEqual(await store.createTaskExecutionReceipt(input, id), first);
    await assert.rejects(store.createTaskExecutionReceipt({ ...input, intentId: "changed" }, id), /different evidence/);
    assert.equal(await readFile(join(root, `task-execution-${id}.json.pending`), "utf8"), "unknown pending");
    await writeFile(join(root, `task-execution-${id}.json`), "damaged");
    await assert.rejects(store.readTaskExecutionReceiptById(id));
    await assert.rejects(store.createTaskExecutionReceipt(input, id));
    if (windows) {
      const protectedStore = await HumanReviewProofStore.open(join(root, "protected"), 24_000, { secret: "fixture-private-publication-authority" });
      const keyBefore = await readFile(join(protectedStore.root, "server-signing-key")), phaseId = randomUUID();
      const signed = await protectedStore.withTaskExecutionPublication(() => protectedStore.createTaskExecutionReceipt(input, phaseId));
      assert.deepEqual(await protectedStore.withTaskExecutionPublication(() => protectedStore.createTaskExecutionReceipt(input, phaseId)), signed);
      assert.deepEqual(await protectedStore.readTaskExecutionReceiptById(phaseId), signed);
      assert.deepEqual(await readFile(join(protectedStore.root, "server-signing-key")), keyBefore);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("native passed terminal publication preserves the active lease and exact retries do not rerun work", { skip: !windows }, async () => fixture("passed", async (options, root) => {
  const inspection = await inspectOriginalTaskOwnerRecovery(options);
  assert.equal(inspection.ownerStatus, "ended"); assert.equal(inspection.outcome, "verified"); assert.equal(inspection.requiredRoles.length, 3);
  const before = await sources(root), output = options.config.outputDir;
  const owner = JSON.parse(await readFile(join(output, "execution-owner.json"), "utf8"));
  const identity = Object.fromEntries(["runId", "configSha256", "bindingHash", "claimKey", "attemptId", "intentId"].map(key => [key, owner[key]])) as Parameters<typeof publishNativeTaskOwner>[1];
  await assert.rejects(publishNativeTaskOwner(output, identity, async () => {
    await assert.rejects(writeFile(join(output, "run.jsonl"), "changed"));
    await assert.rejects(rename(output, output + "-moved"));
    throw Error("fixture rejects native ACK");
  }, async () => assert.fail("rejected source cannot publish")), /fixture rejects/);
  assert.deepEqual(await sources(root), before);
  await assert.rejects(publishOriginalTaskOwnerFinish(options, "0".repeat(64)), /stale/);
  assert.deepEqual(await sources(root), before);
  const pending = join(output, "execution-finished.json.pending");
  await writeFile(pending, "unknown pending");
  assert.equal((await inspectOriginalTaskOwnerRecovery(options)).ownerStatus, "held");
  await assert.rejects(publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!));
  assert.equal(await readFile(pending, "utf8"), "unknown pending");
  assert.deepEqual(await sources(root), before); await unlink(pending);
  const verificationId = /^task-execution:([a-f0-9-]{36})#/.exec(inspection.evidenceRef)![1];
  const proofPath = join(options.proofs.root, `task-execution-${verificationId}.json`), proofBytes = await readFile(proofPath);
  await writeFile(proofPath, "tampered terminal receipt");
  await assert.rejects(inspectOriginalTaskOwnerRecovery(options));
  await assert.rejects(publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!));
  assert.deepEqual(await sources(root), before); await writeFile(proofPath, proofBytes);
  const authority = { approvalProofs: options.proofs, registration: async () => ({ title: "Native recovery fixture", configSha256: options.configSha256 }),
    connect: async () => options } as unknown as VersionedTaskAuthority;
  const participant = { authority, proofs: options.proofs, turnTimeoutMs: options.turnTimeoutMs,
    launch: async () => { assert.fail("recovery cannot launch provider"); }, verify: async () => { assert.fail("recovery cannot rerun checks"); } };
  const serviceRoot = join(root, "service");
  const disabled = await VersionedTaskService.open(serviceRoot, options.scheduler, participant, () => {}, () => {});
  await disabled.register(options.config);
  await assert.rejects(disabled.inspectOriginalOwnerFinish(options.config.runId, options.configSha256), /unavailable/);
  await assert.rejects(disabled.publishOriginalOwnerFinish(options.config.runId, options.configSha256, inspection.sourceSha256!), /unavailable/);
  await disabled.close();
  let releases = 0, notices = 0;
  const service = await VersionedTaskService.open(serviceRoot, options.scheduler, { ...participant, originalOwnerFinishPublication: "signed-terminal/1" },
    () => {}, () => { releases++; }, async () => { notices++; });
  let result: Awaited<ReturnType<typeof publishOriginalTaskOwnerFinish>>;
  try {
    assert.equal((await service.inspectOriginalOwnerFinish(options.config.runId, options.configSha256)).sourceSha256, inspection.sourceSha256);
    result = await service.publishOriginalOwnerFinish(options.config.runId, options.configSha256, inspection.sourceSha256!);
    assert.equal(releases, 0); assert.equal(notices, 0);
  } finally { await service.close(); }
  assert.equal(result.capacityReleased, false); assert.equal(result.schedulerMutationEnabled, false); assert.equal(result.outcome, "verified");
  assert.equal((await inspectVersionedTaskExecutionOwner(output, identity, inspection.requiredRoles)).status, "finished");
  const scheduler = (await options.scheduler.read()).state!;
  assert.equal(scheduler.entries[0].status, "running"); assert.equal(scheduler.entries[0].evidenceRef, null);
  assert.equal(schedulerCapacityUsage(scheduler).workers, 1);
  const after = await sources(root);
  for (const leaf of ["execution-owner.json", "execution-children.jsonl", "run.jsonl", "counters"]) assert.equal(after[leaf], before[leaf]);
  assert.equal(after["execution-guard.lock"], "missing"); assert.notEqual(after["execution-finished.json"], "missing");
  const schedulerBytes = await readFile(options.scheduler.path);
  const repeated = await publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!);
  assert.equal(repeated.capacityReleased, false); assert.equal(repeated.phaseRef, result.phaseRef);
  assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes); assert.deepEqual(await sources(root), after);
  assert.equal((await readVersionedTask(options)).state!.acceptedBy, null);
  assert.equal(options.config.binding.roles.implementer.profile.model, "future-fixture-model");
}));

test("failed checks resume a lost finished ACK while retaining the original scheduler claim", { skip: !windows }, async () => fixture("failed", async (options, root) => {
  const inspection = await inspectOriginalTaskOwnerRecovery(options), before = await sources(root);
  assert.equal(inspection.ownerStatus, "ended"); assert.equal(inspection.outcome, "failed");
  const read = options.scheduler.read.bind(options.scheduler), schedulerBytes = await readFile(options.scheduler.path);
  options.scheduler.read = async () => {
    const saved = await read();
    let finished = false;
    try { finished = (await stat(join(options.config.outputDir, "execution-finished.json"))).isFile(); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (finished) throw Error("fixture lost finished ACK");
    return saved;
  };
  await assert.rejects(publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!), /lost finished ACK/);
  options.scheduler.read = read;
  assert.equal((await stat(join(options.config.outputDir, "execution-finished.json"))).isFile(), true);
  await assert.rejects(stat(join(options.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
  assert.equal((await options.scheduler.read()).state!.entries[0].status, "running");
  const result = await publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!);
  assert.equal(result.capacityReleased, false); assert.equal((await options.scheduler.read()).state!.entries[0].status, "running");
  assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes);
  const after = await sources(root);
  for (const leaf of ["execution-owner.json", "execution-children.jsonl", "run.jsonl", "counters"]) assert.equal(after[leaf], before[leaf]);
}));

test("known no-turn publication preserves an unknown scheduler claim without another turn or check", { skip: !windows }, async () => fixture("no-turn", async (options, root) => {
  const work = versionedTaskScheduledWork(options.config, options.configSha256);
  await options.scheduler.append(versionedTaskSchedulerEvent(work, "fixture:unknown", new Date().toISOString(),
    { type: "unknown", workId: work.id, reason: "fixture restart" }));
  const inspection = await inspectOriginalTaskOwnerRecovery(options), before = await sources(root);
  assert.equal(inspection.ownerStatus, "ended"); assert.deepEqual(inspection.requiredRoles, ["implementer"]);
  const result = await publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!);
  assert.equal(result.capacityReleased, false); assert.equal(result.outcome, "failed");
  assert.equal((await options.scheduler.read()).state!.entries[0].status, "needs_reconciliation");
  assert.equal(schedulerCapacityUsage((await options.scheduler.read()).state!).workers, 1);
  assert.equal((await sources(root)).counters, before.counters);
  assert.deepEqual(JSON.parse(await readFile(join(root, "counters.json"), "utf8")), { launches: 1, turns: 0 });
  await assert.rejects(stat(join(options.config.outputDir, "verification.json")), { code: "ENOENT" });
}));

test("unknown terminal verification remains held without publishing finished or releasing capacity", { skip: !windows }, async () => fixture("unknown", async (options, root) => {
  const before = await sources(root), scheduler = await readFile(options.scheduler.path), artifacts = await readdir(join(options.config.outputDir, "artifacts"));
  await assert.rejects(inspectOriginalTaskOwnerRecovery(options), /signed fixed verification/);
  await assert.rejects(publishOriginalTaskOwnerFinish(options, "a".repeat(64)), /signed fixed verification/);
  assert.deepEqual(await sources(root), before); assert.deepEqual(await readFile(options.scheduler.path), scheduler);
  assert.deepEqual(await readdir(join(options.config.outputDir, "artifacts")), artifacts);
  assert.equal(schedulerCapacityUsage((await options.scheduler.read()).state!).workers, 1);
}));

test("unsigned crash-gap plans cannot poison finished timestamps or acquire a permanent signed phase", { skip: !windows }, async () => fixture("passed", async (options, root) => {
  const inspection = await inspectOriginalTaskOwnerRecovery(options), before = await sources(root), schedulerBytes = await readFile(options.scheduler.path);
  const create = options.proofs.createTaskExecutionReceipt.bind(options.proofs);
  let publications = 0;
  options.proofs.createTaskExecutionReceipt = async (...args) => {
    publications++; throw Error("fixture crash after plan before receipt");
  };
  await assert.rejects(publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!), /after plan before receipt/);
  options.proofs.createTaskExecutionReceipt = async (...args) => { publications++; return create(...args); };
  const artifacts = join(options.config.outputDir, "artifacts"), name = (await readdir(artifacts)).find(name => /^owner-finish-[a-f0-9-]{36}\.json$/.test(name))!;
  const path = join(artifacts, name), original = await readFile(path), plan = JSON.parse(original.toString("utf8")), id = name.slice(13, -5);
  assert.equal(await options.proofs.readTaskExecutionReceiptById(id), null);
  const ownerId = JSON.parse(plan.finishedText).ownerId;
  for (const at of ["20261010", "0000-01-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z"]) {
    await writeFile(path, JSON.stringify({ ...plan, finishedText: JSON.stringify({ ownerId, at }) + "\n" }) + "\n");
    await assert.rejects(publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!), /canonical UTC|original signed terminal/);
    assert.equal(publications, 1, "unsigned poison must be rejected before signature publication");
    assert.equal(await options.proofs.readTaskExecutionReceiptById(id), null);
    assert.deepEqual(await sources(root), before); assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes);
  }
  await writeFile(path, original);
  const result = await publishOriginalTaskOwnerFinish(options, inspection.sourceSha256!);
  assert.equal(result.capacityReleased, false); assert.equal(publications, 2);
  assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes);
}));

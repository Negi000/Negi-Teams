import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { fixtureOptions } from "./fixtures/versionedTaskOwnerRecoveryHost.ts";
import { inspectOriginalTaskOwnerRecovery, recoverOriginalTaskOwner } from "../src/server/orchestration/versionedTaskOwnerRecovery.ts";
import { publishNativeTaskOwner } from "../src/server/orchestration/taskOwnerLifecycle.ts";
import { inspectVersionedTaskExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";
import { schedulerCapacityUsage, versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "../src/server/orchestration/scheduler.ts";
import { readVersionedTask } from "../src/server/orchestration/versionedTaskRunner.ts";
import { VersionedTaskService } from "../src/server/orchestration/versionedTaskService.ts";
import { LocalReviewService } from "../src/server/orchestration/reviewService.ts";
import type { VersionedTaskAuthority } from "../src/server/orchestration/versionedTaskAuthority.ts";

const exec = promisify(execFile), windows = process.platform === "win32";
async function fixture(mode: string, run: (options: Awaited<ReturnType<typeof fixtureOptions>>, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "negi-owner-capacity-"));
  try {
    try { await exec(process.execPath, ["--import", "tsx", resolve("test/fixtures/versionedTaskOwnerRecoveryHost.ts"), "fixture-host", root, mode],
      { cwd: process.cwd(), windowsHide: true, timeout: 120_000, maxBuffer: 16_000 }); }
    catch (error) { if (!(mode === "unknown" && (error as { code?: number }).code === 2)) throw error; }
    await run(await fixtureOptions(root), root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
async function ownedSource(options: Awaited<ReturnType<typeof fixtureOptions>>) {
  const owner = JSON.parse(await readFile(join(options.config.outputDir, "execution-owner.json"), "utf8"));
  return { owner, identity: Object.fromEntries(["runId", "configSha256", "bindingHash", "claimKey", "attemptId", "intentId"].map(key => [key, owner[key]])) as Parameters<typeof publishNativeTaskOwner>[1] };
}
const reservations = ["execution-recovery.lock", "execution-finished.json.pending", "execution-guard.lock"];
async function assertReleased(root: string) {
  for (const leaf of reservations) await assert.rejects(readFile(join(root, leaf)), { code: "ENOENT" });
}

test("trusted original-owner recovery releases only the original slot and preserves model, output and acceptance", { skip: !windows }, async () => fixture("passed", async (options, root) => {
  const inspection = await inspectOriginalTaskOwnerRecovery(options), { identity } = await ownedSource(options);
  const runBytes = await readFile(join(options.config.outputDir, "run.jsonl")), counters = await readFile(join(root, "counters.json"));
  const participant = { authority: { approvalProofs: options.proofs, registration: async () => ({ title: "Capacity recovery", configSha256: options.configSha256 }),
    connect: async () => options } as unknown as VersionedTaskAuthority, proofs: options.proofs, turnTimeoutMs: options.turnTimeoutMs,
    launch: async () => assert.fail("no provider redispatch"), verify: async () => assert.fail("no checks rerun") };
  const disabled = await VersionedTaskService.open(join(root, "service"), options.scheduler, participant, () => {}, () => {});
  await disabled.register(options.config);
  await assert.rejects(disabled.recoverOriginalOwner(options.config.runId, options.configSha256, inspection.sourceSha256!), /unavailable/);
  await disabled.close();
  const reviews = await LocalReviewService.open({ storageRoot: join(root, "human-reviews"), writableRoots: [options.config.checkout], cases: [] });
  let releases = 0, notices = 0;
  const service = await VersionedTaskService.open(join(root, "service"), options.scheduler, { ...participant, reviews, originalOwnerRecovery: "parent-held/1" },
    () => {}, () => { releases++; }, async () => { notices++; });
  try {
    assert.equal((await service.inspectOriginalOwnerRecovery(options.config.runId, options.configSha256)).ownerStatus, "ended");
    const result = await service.recoverOriginalOwner(options.config.runId, options.configSha256, inspection.sourceSha256!);
    assert.equal(result.capacityReleased, true); assert.equal(result.schedulerChanged, true);
    assert.equal(releases, 1); assert.equal(notices, 1);
    const view = await service.snapshot(options.config.runId);
    assert.ok(view.reviewId);
    const review = await reviews.readState(view.reviewId);
    assert.equal(review.runId, options.config.runId);
    assert.equal(review.acceptance, null);
    assert.equal(review.artifacts.length, 1);
    const reviewLedger = JSON.parse(await readFile(join(options.config.outputDir, "review-manifest.json"), "utf8")).review.ledgerPath;
    const reviewBytes = await readFile(reviewLedger);
    await assertReleased(options.config.outputDir);
    assert.equal((await inspectVersionedTaskExecutionOwner(options.config.outputDir, identity, inspection.requiredRoles)).status, "finished");
    const schedulerBytes = await readFile(options.scheduler.path), repeat = await service.recoverOriginalOwner(options.config.runId, options.configSha256, inspection.sourceSha256!);
    assert.equal(repeat.schedulerChanged, false); assert.equal(repeat.phaseRef, result.phaseRef); assert.equal(releases, 2);
    assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes);
    assert.deepEqual(await readFile(reviewLedger), reviewBytes);
  } finally { await service.close(); }
  const state = (await readVersionedTask(options)).state!, scheduler = (await options.scheduler.read()).state!;
  assert.equal(state.acceptedBy, null); assert.deepEqual(state.binding, options.config.binding);
  assert.equal(scheduler.entries[0].status, "verified"); assert.equal(scheduler.entries[0].evidenceRef, inspection.evidenceRef);
  assert.equal(schedulerCapacityUsage(scheduler).workers, 0);
  assert.deepEqual(await readFile(join(options.config.outputDir, "run.jsonl")), runBytes);
  assert.deepEqual(await readFile(join(root, "counters.json")), counters);
}));

test("parent native pins and exact reservations survive publisher death between final validation and scheduler write", { skip: !windows }, async () => fixture("passed", async (options, root) => {
  const inspection = await inspectOriginalTaskOwnerRecovery(options), { owner, identity } = await ownedSource(options);
  const receipt = await options.proofs.readTaskExecutionReceipt(inspection.evidenceRef);
  const runBytes = await readFile(join(options.config.outputDir, "run.jsonl")), counters = await readFile(join(root, "counters.json"));
  const work = versionedTaskScheduledWork(options.config, options.configSha256);
  let barrier = false;
  await publishNativeTaskOwner(options.config.outputDir, identity, async (_source, _digest, assertHeld) => {
    assert.equal((await inspectOriginalTaskOwnerRecovery(options)).ownerStatus, "ended"); assertHeld();
    return JSON.stringify({ ownerId: owner.id, at: receipt.at }) + "\n";
  }, async (_finished, assertHeld, lease) => {
    assert.ok(lease);
    await options.scheduler.append(versionedTaskSchedulerEvent(work, `${work.id}:native-barrier`, receipt.at,
      { type: "settle", workId: work.id, outcome: "verified", evidenceRef: inspection.evidenceRef, actualCostUsd: null }), async () => {
      await lease.verify(); await lease.stopPublisher(); barrier = true;
      assertHeld(); await lease.verify();
      await assert.rejects(writeFile(join(options.config.outputDir, "run.jsonl"), "replaced after child death"));
      await assert.rejects(rename(options.config.outputDir, options.config.outputDir + "-moved"));
      await assert.rejects(rename(join(options.config.outputDir, "process-trees"), join(options.config.outputDir, "moved-trees")));
      for (const leaf of reservations) {
        await assert.rejects(writeFile(join(options.config.outputDir, leaf), "foreign CREATE_NEW", { flag: "wx" }));
        await assert.rejects(writeFile(join(options.config.outputDir, leaf), "foreign overwrite"));
        await assert.rejects(unlink(join(options.config.outputDir, leaf)));
      }
      return true;
    });
  }, { parentLease: true });
  assert.equal(barrier, true); assert.equal(schedulerCapacityUsage((await options.scheduler.read()).state!).workers, 0);
  await assertReleased(options.config.outputDir);
  assert.deepEqual(await readFile(join(options.config.outputDir, "run.jsonl")), runBytes);
  assert.deepEqual(await readFile(join(root, "counters.json")), counters);
}));

test("signed failed result reconciles after lost scheduler ACK without another provider or check", { skip: !windows }, async () => fixture("no-turn", async (options, root) => {
  const work = versionedTaskScheduledWork(options.config, options.configSha256);
  await options.scheduler.append(versionedTaskSchedulerEvent(work, `${work.id}:unknown`, new Date().toISOString(),
    { type: "unknown", workId: work.id, reason: "fixture lost owner finish" }));
  const inspection = await inspectOriginalTaskOwnerRecovery(options), counters = await readFile(join(root, "counters.json"));
  let wakes = 0;
  const service = await VersionedTaskService.open(join(root, "service"), options.scheduler, {
    authority: { approvalProofs: options.proofs, registration: async () => ({ title: "Lost ACK recovery", configSha256: options.configSha256 }),
      connect: async () => options } as unknown as VersionedTaskAuthority,
    proofs: options.proofs, turnTimeoutMs: options.turnTimeoutMs, originalOwnerRecovery: "parent-held/1",
    launch: async () => assert.fail("no provider redispatch"), verify: async () => assert.fail("no checks rerun"),
  }, () => {}, () => { wakes++; });
  await service.register(options.config);
  const append = options.scheduler.append.bind(options.scheduler);
  options.scheduler.append = async (...args) => { const result = await append(...args); if (["settle", "reconcile"].includes(args[0].action.type)) throw Error("lost scheduler ACK"); return result; };
  try {
    await assert.rejects(service.recoverOriginalOwner(options.config.runId, options.configSha256, inspection.sourceSha256!), /lost scheduler ACK/);
    assert.equal(wakes, 1);
    await assertReleased(options.config.outputDir);
    assert.equal(schedulerCapacityUsage((await options.scheduler.read()).state!).workers, 0);
    const bytes = await readFile(options.scheduler.path); options.scheduler.append = append;
    const recovered = await service.recoverOriginalOwner(options.config.runId, options.configSha256, inspection.sourceSha256!);
    assert.equal(recovered.outcome, "failed"); assert.equal(recovered.schedulerChanged, false);
    assert.equal(wakes, 2);
    assert.deepEqual(await readFile(options.scheduler.path), bytes);
    assert.deepEqual(await readFile(join(root, "counters.json")), counters);
    assert.equal((await readVersionedTask(options)).state!.acceptedBy, null);
    await assertReleased(options.config.outputDir);
  } finally { options.scheduler.append = append; await service.close(); }
}));

test("foreign recovery intent winning before reservation is preserved and cannot free the slot", { skip: !windows }, async () => fixture("passed", async (options) => {
  const inspection = await inspectOriginalTaskOwnerRecovery(options), { owner, identity } = await ownedSource(options);
  const receipt = await options.proofs.readTaskExecutionReceipt(inspection.evidenceRef), schedulerBytes = await readFile(options.scheduler.path);
  const guard = await readFile(join(options.config.outputDir, "execution-guard.lock"));
  await assert.rejects(publishNativeTaskOwner(options.config.outputDir, identity, async () => {
    await writeFile(join(options.config.outputDir, "execution-recovery.lock"), "foreign intent", { flag: "wx" });
    return JSON.stringify({ ownerId: owner.id, at: receipt.at }) + "\n";
  }, async () => assert.fail("foreign intent must hold before scheduler consumer"), { parentLease: true }));
  assert.equal(await readFile(join(options.config.outputDir, "execution-recovery.lock"), "utf8"), "foreign intent");
  assert.deepEqual(await readFile(join(options.config.outputDir, "execution-guard.lock")), guard);
  await assert.rejects(readFile(join(options.config.outputDir, "execution-finished.json")), { code: "ENOENT" });
  assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes);
  assert.equal(schedulerCapacityUsage((await options.scheduler.read()).state!).workers, 1);
}));

test("unknown original terminal is held without native mutation or capacity release", { skip: !windows }, async () => fixture("unknown", async (options, root) => {
  const schedulerBytes = await readFile(options.scheduler.path), names = await readdir(options.config.outputDir);
  const counters = await readFile(join(root, "counters.json"));
  await assert.rejects(recoverOriginalTaskOwner(options, "0".repeat(64)));
  assert.deepEqual(await readdir(options.config.outputDir), names);
  assert.deepEqual(await readFile(options.scheduler.path), schedulerBytes);
  assert.deepEqual(await readFile(join(root, "counters.json")), counters);
  assert.equal(schedulerCapacityUsage((await options.scheduler.read()).state!).workers, 1);
}));

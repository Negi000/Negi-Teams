import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileScheduler, type ScheduledWorkV1, type SchedulerAction,
  type SchedulerEvent } from "../src/server/orchestration/scheduler.ts";

function event(key: string, action: SchedulerAction): SchedulerEvent {
  return { key, at: "2026-10-16T00:00:00Z", action };
}
function work(id: string, checkout: string, overrides: Partial<ScheduledWorkV1> = {}): ScheduledWorkV1 {
  return { id, parentId: null, dependencies: [], role: "sol", checkout,
    checkoutMode: "write", resources: [], reserveUsd: 0, ...overrides };
}
async function withRoot(run: (root: string, schedulerPath: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "negi-scheduler-changes-v33-"));
  try { await run(root, join(root, "scheduler.jsonl")); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test("scheduler changes notify committed state and skip read, idempotent, rejected, and null paths", async () => {
  await withRoot(async (root, schedulerPath) => {
    const scheduler = new FileScheduler(schedulerPath);
    let notifications = 0;
    const observedStates: number[] = [];
    const pendingReads: Promise<void>[] = [];
    const detach = scheduler.subscribeChanges(() => {
      notifications++;
      pendingReads.push(scheduler.read().then(({ state }) => {
        observedStates.push(state?.entries.length ?? -1);
      }));
    });

    await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 2, planners: 1, workers: 1 });
    assert.equal(notifications, 1, "initial configure is durable");
    await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 2, planners: 1, workers: 1 });
    assert.equal(notifications, 1, "idempotent capacity is not a change");
    await scheduler.read();
    assert.equal(notifications, 1, "reads do not notify");

    const submit = event("submit-a", { type: "submit", work: work("a", join(root, "a")) });
    await scheduler.append(submit);
    assert.equal(notifications, 2, "submit is durable");
    await scheduler.append(submit);
    assert.equal(notifications, 2, "idempotent append is not a change");
    await assert.rejects(scheduler.append(event("reject", {
      type: "submit", work: work("a", join(root, "different"))
    })), /duplicate/);
    assert.equal(notifications, 2, "rejected append is not a change");

    await scheduler.append(event("submit-b", { type: "submit", work: work("b", join(root, "b")) }));
    assert.equal(notifications, 3);
    assert.ok(await scheduler.startNext("claim-a"));
    assert.equal(notifications, 4, "successful startNext notifies");
    assert.equal(await scheduler.tryClaim("b", "claim-b-null"), null);
    assert.equal(notifications, 4, "capacity miss does not notify");

    await Promise.all(pendingReads);
    assert.deepEqual([...observedStates].sort((left, right) => left - right), [0, 1, 2, 2],
      "listeners can observe committed state after publication");
    detach();
    await scheduler.append(event("settle-a", { type: "settle", workId: "a", outcome: "verified",
      evidenceRef: "test:settled", actualCostUsd: null }));
    assert.equal(notifications, 4, "detached listener is not called");
  });
});

test("duplicate subscriptions detach independently", async () => {
  await withRoot(async (_root, schedulerPath) => {
    const scheduler = new FileScheduler(schedulerPath);
    let notifications = 0;
    const listener = () => { notifications++; };
    const detachFirst = scheduler.subscribeChanges(listener);
    const detachSecond = scheduler.subscribeChanges(listener);

    await scheduler.ensureSubscriptionConfiguration();
    assert.equal(notifications, 2, "each subscription receives the durable change");
    detachFirst();
    await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 2, planners: 1, workers: 2 });
    assert.equal(notifications, 3, "one unsubscribe removes only one registration");
    detachSecond();
    await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 3, planners: 1, workers: 2 });
    assert.equal(notifications, 3, "the second unsubscribe removes the remaining registration");
  });
});

test("successful append lifecycle and atomic claim methods each notify", async () => {
  await withRoot(async (root, schedulerPath) => {
    const scheduler = new FileScheduler(schedulerPath);
    let notifications = 0;
    const detach = scheduler.subscribeChanges(() => { notifications++; });
    await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 2, planners: 1, workers: 1 });

    const pipeline = work("pipeline", join(root, "pipeline"), { execution: "astra_to_sol" });
    await scheduler.append(event("submit-pipeline", { type: "submit", work: pipeline }));
    assert.ok(await scheduler.tryClaim("pipeline", "pipeline-claim"));
    await scheduler.append(event("pipeline-plan", { type: "finish_planning", workId: "pipeline",
      planRef: "plan#sha256=" + "a".repeat(64), threadId: "thread", turnId: "turn" }));
    assert.ok(await scheduler.tryStartWorker("pipeline", "pipeline-worker"));
    await scheduler.append(event("pipeline-settle", { type: "settle", workId: "pipeline", outcome: "verified",
      evidenceRef: "test:pipeline", actualCostUsd: null }));

    await scheduler.append(event("submit-next", { type: "submit", work: work("next", join(root, "next")) }));
    assert.ok(await scheduler.startNext("next-claim"));
    assert.equal(notifications, 8, "configure, submit, claim, planning, worker, settle, submit, and startNext committed");
    assert.deepEqual((await scheduler.read()).state?.entries.map(entry => entry.status), ["verified", "running"]);
    detach();
  });
});

test("Windows case variants of a registered path share change hints", { skip: process.platform !== "win32" }, async () => {
  await withRoot(async (_root, schedulerPath) => {
    const writer = new FileScheduler(schedulerPath);
    const caseVariant = new FileScheduler(schedulerPath.toUpperCase());
    let writerNotifications = 0;
    let variantNotifications = 0;
    const detachWriter = writer.subscribeChanges(() => { writerNotifications++; });
    const detachVariant = caseVariant.subscribeChanges(() => { variantNotifications++; });
    await writer.ensureSubscriptionConfiguration();
    assert.equal(writerNotifications, 1);
    assert.equal(variantNotifications, 1, "case-insensitive paths share the notification bus");
    detachWriter();
    detachVariant();
  });
});

test("same registered path shares hints, different paths stay isolated, and listener failures are contained", async () => {
  await withRoot(async (root, schedulerPath) => {
    const samePath = new FileScheduler(schedulerPath);
    const peer = new FileScheduler(join(root, ".", "scheduler.jsonl"));
    const other = new FileScheduler(join(root, "other.jsonl"));
    let sameCount = 0;
    let peerCount = 0;
    let otherCount = 0;
    const detachSame = samePath.subscribeChanges(() => { sameCount++; });
    const detachPeer = peer.subscribeChanges(() => { peerCount++; });
    const detachOther = other.subscribeChanges(() => { otherCount++; });
    const detachThrowing = peer.subscribeChanges(() => { throw new Error("listener failure"); });
    let unhandled: unknown = null;
    const onUnhandled = (reason: unknown) => { unhandled = reason; };
    process.on("unhandledRejection", onUnhandled);
    const detachRejecting = peer.subscribeChanges(() => Promise.reject(new Error("async listener failure")) as unknown as void);
    try {
      await samePath.ensureSubscriptionConfiguration();
      assert.equal(sameCount, 1);
      assert.equal(peerCount, 1, "same normalized path shares notifications");
      assert.equal(otherCount, 0, "different path is isolated");

      await other.ensureSubscriptionConfiguration();
      assert.equal(sameCount, 1);
      assert.equal(peerCount, 1);
      assert.equal(otherCount, 1);

      detachSame();
      await peer.ensureSubscriptionConfiguration({ maxConcurrent: 2, planners: 1, workers: 2 });
      assert.equal(sameCount, 1, "unsubscribe removes only that listener");
      assert.equal(peerCount, 2, "other listeners still receive the durable change");
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(unhandled, null, "async listener rejection is consumed");
    } finally {
      detachSame(); detachPeer(); detachOther(); detachThrowing(); detachRejecting();
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

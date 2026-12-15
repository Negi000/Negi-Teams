import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { startOwnedScopeWatchdog } from "../src/server/master/ownedScopeWatchdog.ts";

for (const mode of ["sync", "async"] as const) {
  test(`an idle ${mode} scope failure disposes its owner once and stops refreshing`, { timeout: 2000 }, async () => {
    let checks = 0, disposals = 0;
    let disposed!: () => void;
    const done = new Promise<void>(resolve => { disposed = resolve; });
    const watch = startOwnedScopeWatchdog(() => {
      checks++;
      if (mode === "sync") throw Error("original pending expired before any await");
      return Promise.reject(Error("original admission revoked during refresh"));
    }, async () => { disposals++; disposed(); throw Error("termination remains unconfirmed"); }, 5);
    try {
      await Promise.race([done, delay(1000).then(() => assert.fail("owner was left live"))]);
      await delay(30);
      assert.equal(checks, 1); assert.equal(disposals, 1);
    } finally { watch.close(); }
  });
}

test("refreshes do not overlap, and an explicit owner close cannot be revived by an old rejection", { timeout: 2000 }, async () => {
  let started!: () => void, reject!: (error: Error) => void, calls = 0, disposals = 0;
  const began = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<void>((_resolve, no) => { reject = no; });
  const watch = startOwnedScopeWatchdog(() => { calls++; started(); return pending; }, () => { disposals++; }, 5);
  try {
    await Promise.race([began, delay(1000).then(() => assert.fail("watch did not start"))]);
    await delay(30); assert.equal(calls, 1);
    watch.close(); reject(Error("late scope failure after owned stop"));
    await delay(30); assert.equal(calls, 1); assert.equal(disposals, 0);
  } finally { watch.close(); }
});

test("a fresh owner observation restarts the watch interval and does not revive a closed watch", { timeout: 2000 }, async () => {
  let started!: (at: number) => void;
  const first = new Promise<number>(resolve => { started = resolve; });
  let calls = 0;
  const interval = 100;
  const watch = startOwnedScopeWatchdog(async () => { calls++; started(performance.now()); }, () => assert.fail("watch should remain healthy"), interval);
  try {
    await delay(65);
    assert.equal(calls, 0);
    const freshAt = performance.now();
    watch.rechecked();
    const watchedAt = await Promise.race([first, delay(1000).then(() => assert.fail("watch did not resume"))]);
    assert.ok(watchedAt - freshAt >= interval - 5, "a fresh owner check receives the full watch interval");
    watch.close(); watch.rechecked();
    await delay(2 * interval);
    assert.equal(calls, 1);
  } finally { watch.close(); }
});

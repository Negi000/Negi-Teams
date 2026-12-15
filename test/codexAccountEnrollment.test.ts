import assert from "node:assert/strict";
import { test } from "node:test";
import { CodexSubscriptionConnection, readManagedSubscriptionSource } from "../src/server/orchestration/codexSubscription.ts";
import { enrollManagedSubscriptionAccount, readManagedAccountEnrollment } from "../src/server/orchestration/codexAccountEnrollment.ts";

test("saved managed-source and enrollment JSON cannot start onboarding or recover account authority", async () => {
  const source = { schema: "negi-managed-subscription-source/1" as const };
  assert.throws(() => readManagedSubscriptionSource(source), /Original managed subscription source/);
  await assert.rejects(enrollManagedSubscriptionAccount(source), /Original managed subscription source/);
  await assert.rejects(enrollManagedSubscriptionAccount(source, true), /Original managed subscription source/);
  await assert.rejects(readManagedAccountEnrollment({ schema: "negi-managed-account-enrollment/1" }), /Original managed account enrollment/);
});

test("a protocol test transport cannot mint a real managed-source handoff even when it claims ChatGPT readiness", async () => {
  let opens = 0, calls = 0;
  const service = new CodexSubscriptionConnection({ executable: "unused", dataRoot: "D:\\synthetic-not-owned",
    openTransport: async () => { opens++; return { transport: { request: async () => { calls++; return {}; }, notify: () => {}, close: () => {} }, stop: async () => {} }; } });
  try {
    await assert.rejects(service.selectAccount(), /接続操作を完了できません/);
    await assert.rejects(service.restoreSavedAccount(), /接続操作を完了できません/);
    assert.equal(opens, 0); assert.equal(calls, 0); assert.equal(service.status().selectedAccount, undefined);
    assert.throws(() => service.selectedAccountEnrollment(), /not selected/);
  } finally { await service.stop(); }
});

test("stopping during connection startup drains the late process before stop completes", async () => {
  let release!: (connection: { transport: { request: () => Promise<unknown>; notify(): void; close(): void }; stop(): Promise<void> }) => void;
  let stopped = 0, requests = 0;
  const service = new CodexSubscriptionConnection({ executable: "unused", dataRoot: "D:\\synthetic-not-owned",
    openTransport: () => new Promise(resolve => { release = resolve; }) });
  const checking = service.check();
  const closing = service.stop();
  release({ transport: { request: async () => { requests++; return {}; }, notify() {}, close() {} }, stop: async () => { stopped++; } });
  await assert.rejects(checking);
  await closing;
  assert(stopped >= 1); assert.equal(requests, 0); assert.equal(service.status().phase, "closed");
});

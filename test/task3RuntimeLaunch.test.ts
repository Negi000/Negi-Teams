import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { task3SharedSchedulerFixture } from "./helpers/task3SharedSchedulerFixture.ts";
import { Task3StepScheduler, assertOriginalTask3StepAdmission } from "../src/server/orchestration/task3StepScheduling.ts";
import { Task3WorkflowService, type Task3WorkflowRuntime } from "../src/server/orchestration/task3WorkflowService.ts";
import { readOriginalTask3PendingStep } from "../src/server/orchestration/task3WorkflowJournal.ts";
import { Task3WorktreeAuthority, claimPreparedTask3Worktree, releasePreparedTask3WorktreeClaim } from "../src/server/orchestration/task3WorktreeAuthority.ts";
import { openProtectedAccountReferenceAuthority } from "../src/server/orchestration/protectedAccountReference.ts";
import { openSelectedAccountSource } from "../src/server/orchestration/selectedAccountSource.ts";
import { issueTask3RuntimeLaunchContext, readTask3RuntimeLaunchContext, consumeTask3RuntimeLaunch, closeTask3RuntimeLaunchContext,
  type Task3RuntimeLaunchContext, type Task3RuntimeLaunchInputs } from "../src/server/orchestration/task3RuntimeLaunch.ts";
import { schedulerCapacityUsage } from "../src/server/orchestration/scheduler.ts";
import { canonicalTaskBindingHash as hash } from "../src/server/orchestration/taskModelBinding.ts";
import type { Task3StepRequest } from "../src/server/orchestration/task3Workflow.ts";
import type { Task3WorkflowDispatch } from "../src/server/orchestration/task3WorkflowAdmission.ts";

function outcome(request: Task3StepRequest, status: "completed" | "interrupted" = "completed") {
  return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request), profileHash: request.binding.profile.hash,
    status, threadId: "synthetic-thread-" + request.stepId, turnId: "synthetic-turn", usage: null,
    outputs: request.role.outputs.map(name => ({ name, text: "synthetic " + name })) };
}
async function fixture(mode = "stable") {
  const f = await registeredTask3WorkflowFixture(mode), { scheduler } = await task3SharedSchedulerFixture(f);
  const worktrees = new Task3WorktreeAuthority(f.authority), worktree = await worktrees.prepare(f.id);
  const authorityRoot = join(f.root, "launch-account-authority"), sourceRoot = join(f.root, "launch-account-source");
  await mkdir(authorityRoot); await mkdir(sourceRoot); await mkdir(join(sourceRoot, "home")); await mkdir(join(sourceRoot, "runs"));
  await writeFile(join(authorityRoot, "server-signing-key"), Buffer.alloc(32, 0x61));
  const authPath = join(sourceRoot, "home", "auth.json"); await writeFile(authPath, "synthetic credential fixture only\n");
  const authority = await openProtectedAccountReferenceAuthority({ root: authorityRoot, secret: "synthetic-task3-launch-context-secret-not-a-provider-token",
    excludedRoots: [sourceRoot, f.repo, f.config.checkout] });
  await writeFile(join(sourceRoot, "selection.json"), JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "task3-launch-test", version: 1,
    referenceVersion: "protected-account-v1", authorityRef: authority.authorityRef, accountRef: f.profile.accountRef }) + "\n");
  const source = await openSelectedAccountSource({ root: sourceRoot, authority, excludedRoots: [authorityRoot, f.repo, f.config.checkout] });
  const admission = new Task3StepScheduler(f.authority, scheduler);
  const inputs = (dispatch: Task3WorkflowDispatch): Task3RuntimeLaunchInputs => {
    assert.ok(dispatch.admission);
    return { pending: dispatch.pending, admission: dispatch.admission, worktree, claim: claimPreparedTask3Worktree(worktree), source, authority };
  };
  return { ...f, scheduler, admission, worktrees, worktree, selectedSource: source, accountAuthority: authority, authPath, inputs,
    cleanup: async () => { await worktrees.close(); await f.close(); } };
}

test("Task3 launch consumes the original pending/slot/worktree/account once and revokes after the runtime callback", { timeout: 600_000 }, async () => {
  const f = await fixture(); let context!: Task3RuntimeLaunchContext, allocated = 0;
  const runtime: Task3WorkflowRuntime = { assertSupported: async () => {}, close: async () => {}, execute: async (request, _signal, dispatch) => {
    assert.ok(Object.isFrozen(dispatch)); assert.deepEqual(readOriginalTask3PendingStep(dispatch.pending).request, request);
    assert.throws(() => readOriginalTask3PendingStep({ ...dispatch.pending }), /original active/);
    await assert.rejects(assertOriginalTask3StepAdmission({ assertRequest: async () => {}, finish: async () => {}, unknown: async () => {} }, f.config, request), /original matching/);
    const inputs = f.inputs(dispatch);
    let worktreeReads = 0, sharedReads = 0;
    const inspect = f.worktrees.inspect, read = f.admission.scheduler.readRunningTask3;
    f.worktrees.inspect = async (...args) => { worktreeReads++; return inspect.apply(f.worktrees, args); };
    f.admission.scheduler.readRunningTask3 = async (...args) => { sharedReads++; return read.apply(f.admission.scheduler, args); };
    try {
      context = await issueTask3RuntimeLaunchContext(inputs);
      assert.deepEqual({ worktreeReads, sharedReads }, { worktreeReads: 1, sharedReads: 1 });
      const observed = readTask3RuntimeLaunchContext(context);
      assert.equal(observed.sourceRef, f.selectedSource.sourceRef); assert.equal(observed.profileHash, request.binding.profile.hash);
      assert.equal(observed.executionEnabled, false); assert.equal(observed.accountProvenanceVerified, false);
      const launch = consumeTask3RuntimeLaunch(context, async fixed => {
        allocated++; assert.equal(fixed.request.claimId, request.claimId); assert.equal(fixed.config.configSha256, f.config.configSha256);
        assert.equal(fixed.request.role.id, "document-author"); assert.ok(Object.isFrozen(fixed.contract.limits));
        assert.equal(observed.expiresAtUnixMs, Date.parse(observed.startedAt) + fixed.contract.limits.timeLimitMinutes * 60_000);
        assert.equal(fixed.contract.limits.timeLimitMinutes > 0, true); assert.ok(fixed.contextText.length > 0);
        return "synthetic allocation acknowledgement";
      });
      await assert.rejects(consumeTask3RuntimeLaunch(context, async () => assert.fail("duplicate allocation")), /already attempted/);
      assert.equal(await launch, "synthetic allocation acknowledgement");
      assert.deepEqual({ worktreeReads, sharedReads }, { worktreeReads: 3, sharedReads: 3 });
      await assert.rejects(issueTask3RuntimeLaunchContext(inputs), /already consumed/);
    } finally {
      f.worktrees.inspect = inspect; f.admission.scheduler.readRunningTask3 = read;
      releasePreparedTask3WorktreeClaim(inputs.claim);
    }
    return outcome(request);
  } };
  const service = new Task3WorkflowService(f.authority, runtime, () => {}, f.admission);
  try {
    assert.equal((await service.run(f.id)).phase, "awaiting-verification"); assert.equal(allocated, 1);
    assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
    assert.throws(() => readTask3RuntimeLaunchContext(context), /pending step/); closeTask3RuntimeLaunchContext(context);
    assert.equal(schedulerCapacityUsage((await f.admission.scheduler.read()).state!).global, 0);
  } finally { await service.close(); await f.cleanup(); }
});

test("Task3 unknown spawn acknowledgement retains the original shared slot and cannot reissue a launch", { timeout: 600_000 }, async () => {
  const f = await fixture(); let allocated = 0, claim: Task3RuntimeLaunchInputs["claim"] | null = null;
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async (_request, _signal, dispatch) => {
    const inputs = f.inputs(dispatch); claim = inputs.claim;
    const context = await issueTask3RuntimeLaunchContext(inputs);
    await assert.rejects(consumeTask3RuntimeLaunch(context, async () => { allocated++; throw Error("lost native spawn ACK"); }), /lost native/);
    await assert.rejects(consumeTask3RuntimeLaunch(context, async () => assert.fail("no resend")), /invalid/);
    await assert.rejects(issueTask3RuntimeLaunchContext(inputs), /already consumed/);
    throw Error("original launch unresolved");
  } }, () => {}, f.admission);
  try {
    await assert.rejects(service.run(f.id), /original launch unresolved/); assert.equal(allocated, 1);
    await assert.rejects(service.status(f.id), /shared Task3 admission unavailable/);
    assert.equal(schedulerCapacityUsage((await f.admission.scheduler.read()).state!).global, 1);
    await assert.rejects(service.run(f.id), /shared Task3 admission unavailable/); assert.equal(allocated, 1);
    const reader = new Task3WorkflowService(f.authority, {
      assertSupported: async () => assert.fail("retained original claim is status-only"),
      execute: async () => assert.fail("no new launch after lost ACK"), close: async () => {},
    }, () => {}, new Task3StepScheduler(f.authority, f.scheduler));
    try {
      assert.equal((await reader.status(f.id)).phase, "needs-reconciliation");
      assert.equal((await reader.run(f.id)).phase, "needs-reconciliation"); assert.equal(allocated, 1);
    } finally { await assert.rejects(reader.close()); }
  } finally { await assert.rejects(service.close()); if (claim) releasePreparedTask3WorktreeClaim(claim); await f.cleanup(); }
});

test("Task3 changed selected credential source rejects before the native allocation callback", { timeout: 600_000 }, async () => {
  const f = await fixture(); let allocated = 0;
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async (_request, _signal, dispatch) => {
    const inputs = f.inputs(dispatch);
    try {
      const context = await issueTask3RuntimeLaunchContext(inputs);
      await writeFile(f.authPath, "changed synthetic fixture credential\n");
      await assert.rejects(consumeTask3RuntimeLaunch(context, async () => { allocated++; }), /source|Source|unavailable|invalid/);
      assert.throws(() => readTask3RuntimeLaunchContext(context), /invalid/);
      throw Error("selected source changed before spawn");
    } finally { releasePreparedTask3WorktreeClaim(inputs.claim); }
  } }, () => {}, f.admission);
  try { await assert.rejects(service.run(f.id), /selected source changed/); assert.equal(allocated, 0); }
  finally { await assert.rejects(service.close()); await f.cleanup(); }
});

test("Task3 runner close revokes captured pending references before runtime close drains its callback", { timeout: 600_000 }, async () => {
  const f = await fixture(); let enter!: () => void, release!: () => void, allocated = 0;
  const entered = new Promise<void>(yes => { enter = yes; }), gate = new Promise<void>(yes => { release = yes; });
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => { release(); }, execute: async (request, signal, dispatch) => {
    const inputs = f.inputs(dispatch);
    try {
      const context = await issueTask3RuntimeLaunchContext(inputs); enter(); await gate;
      assert.equal(signal.aborted, true);
      await assert.rejects(consumeTask3RuntimeLaunch(context, async () => { allocated++; }), /pending step|closed/);
      closeTask3RuntimeLaunchContext(context); return outcome(request, "interrupted");
    } finally { releasePreparedTask3WorktreeClaim(inputs.claim); }
  } }, () => {}, f.admission);
  const running = service.run(f.id);
  try { await entered; await service.close(); assert.equal((await running).phase, "interrupted"); assert.equal(allocated, 0); }
  finally { release(); await Promise.allSettled([running, service.close()]); await f.cleanup(); }
});

test("Task3 observed expiry stays invalid after wall-clock rollback and does not allocate", { timeout: 600_000 }, async t => {
  const f = await fixture(); let allocated = 0;
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async (_request, _signal, dispatch) => {
    const inputs = f.inputs(dispatch);
    try {
      const context = await issueTask3RuntimeLaunchContext(inputs), fixed = readTask3RuntimeLaunchContext(context);
      const clock = t.mock.method(Date, "now", () => fixed.expiresAtUnixMs + 1);
      try { await assert.rejects(consumeTask3RuntimeLaunch(context, async () => { allocated++; }), /expired/); }
      finally { clock.mock.restore(); }
      assert.throws(() => readTask3RuntimeLaunchContext(context), /invalid/);
      await assert.rejects(issueTask3RuntimeLaunchContext(inputs), /already consumed/);
      throw Error("original workflow expired");
    } finally { releasePreparedTask3WorktreeClaim(inputs.claim); }
  } }, () => {}, f.admission);
  try { await assert.rejects(service.run(f.id), /original workflow expired/); assert.equal(allocated, 0); }
  finally { await assert.rejects(service.close()); await f.cleanup(); }
});

test("Task3 later roles retain the first signed workflow start and deadline", { timeout: 600_000 }, async () => {
  const f = await fixture("three-roles"), starts: string[] = [], deadlines: number[] = [];
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async (request, _signal, dispatch) => {
    const inputs = f.inputs(dispatch);
    try {
      const context = await issueTask3RuntimeLaunchContext(inputs), fixed = readTask3RuntimeLaunchContext(context);
      starts.push(fixed.startedAt); deadlines.push(fixed.expiresAtUnixMs); closeTask3RuntimeLaunchContext(context);
      return outcome(request);
    } finally { releasePreparedTask3WorktreeClaim(inputs.claim); }
  } }, () => {}, f.admission);
  try { assert.equal((await service.run(f.id)).phase, "awaiting-verification"); assert.equal(starts.length, 3);
    assert.equal(new Set(starts).size, 1); assert.equal(new Set(deadlines).size, 1); }
  finally { await service.close(); await f.cleanup(); }
});

test("Task3 launch issuer refuses data copies and accessor arguments without executing them", async () => {
  let read = false;
  const value = { pending: {}, admission: {}, worktree: {}, claim: {}, source: {}, authority: {} };
  Object.defineProperty(value, "pending", { enumerable: true, get: () => { read = true; return {}; } });
  await assert.rejects(issueTask3RuntimeLaunchContext(value as unknown as Task3RuntimeLaunchInputs), /exact original/); assert.equal(read, false);
  assert.throws(() => readTask3RuntimeLaunchContext({ schema: "negi-task3-runtime-launch-context/1" }), /original Task3/);
});

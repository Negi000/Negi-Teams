import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setup } from "./helpers/taskAuthoringFixture.ts";
import { authorityFixture } from "./helpers/versionedTaskAuthorityFixture.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { claimPreparedTaskWorktree, releasePreparedTaskWorktreeClaim,
  type PreparedTaskWorktreeClaim } from "../src/server/orchestration/versionedTaskAuthority.ts";
import { readOriginalVersionedTaskExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";
import { runVersionedTask, readTaskRuntimeLaunchContext, bindTaskRuntimeLaunchContext,
  assertTaskRuntimeLaunchContextUnchanged, assertTaskRuntimeLaunchConfiguredAccount,
  publishTaskRuntimeLaunchAdmission, assertTaskRuntimeLaunchAdmissionUnchanged, type TaskRuntimeLaunchContext,
  type VersionedTaskRunnerOptions } from "../src/server/orchestration/versionedTaskRunner.ts";
import type { TaskRuntimeAccountResult } from "../src/server/master/taskRuntimeFactory.ts";

async function fixture(operation: (task: Awaited<ReturnType<typeof authorityFixture>>,
  options: VersionedTaskRunnerOptions) => Promise<void>) {
  const old = await setup(); await old.tasks.close();
  try {
    const task = await authorityFixture(old, false);
    await task.confirm(); await task.createCheckout();
    const authority = task.authority(false), worktree = await authority.prepareRuntimeWorktree(task.config);
    const connected = await authority.connect(task.config);
    const scheduler = new FileScheduler(task.config.schedulerPath, { versionedTasks: true });
    await scheduler.append({ key: "configure", at: new Date().toISOString(),
      action: { type: "configure", maxConcurrent: 1, budgetUsd: 0, roleLimits: { workers: 1, planners: 1 } } });
    const options: VersionedTaskRunnerOptions = { ...connected, versionedTasks: true, config: task.config,
      scheduler, proofs: task.proofs, turnTimeoutMs: 300_000, preparedWorktree: worktree,
      launch: async () => { throw Error("fixture must install its explicit held launch participant"); } };
    await operation(task, options);
  } finally { await old.close(); }
}

test("runtime launch context originates in signed dispatch, binds once to its claim, and expires after the runner", async () => fixture(async (task, options) => {
  let called = 0, completed = false, escaped: TaskRuntimeLaunchContext | undefined;
  const worktree = options.preparedWorktree!;
  options.launch = async (owner, context) => {
    called++; assert(context); escaped = context;
    const data = readTaskRuntimeLaunchContext(context, worktree), original = readOriginalVersionedTaskExecutionOwner(owner);
    assert(Object.isFrozen(context)); assert(Object.isFrozen(data));
    assert.deepEqual(Object.keys(context), ["schema"]);
    for (const [key, value] of Object.entries(original.identity)) assert.equal(data[key as keyof typeof data], value);
    assert.match(data.requestSha256, /^[0-9a-f]{64}$/); assert.match(data.invocationSha256, /^[0-9a-f]{64}$/);
    assert.equal(data.executionEnabled, false); assert.equal(data.accountProvenanceVerified, false);
    const other = await task.authority(false).prepareRuntimeWorktree(task.config);
    for (const fake of [{ ...context }, new Proxy(context, {}), JSON.parse(JSON.stringify(context)), data])
      assert.throws(() => readTaskRuntimeLaunchContext(fake, worktree), /context invalid/);
    assert.throws(() => readTaskRuntimeLaunchContext(context, other), /context invalid/);
    const claim = claimPreparedTaskWorktree(worktree);
    try {
      await bindTaskRuntimeLaunchContext(context, worktree, claim);
      await assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim);
      const fakeResult = Object.freeze({ schema: "negi-task-runtime-account-result/1" }) as TaskRuntimeAccountResult;
      await assert.rejects(publishTaskRuntimeLaunchAdmission(context, worktree, claim, fakeResult), /original child is not registered/);
      await assertTaskRuntimeLaunchConfiguredAccount(context, worktree, claim,
        options.config.binding.roles.implementer.profile.accountRef);
      await assert.rejects(bindTaskRuntimeLaunchContext(context, worktree, claim), /already consumed/);
    } finally { releasePreparedTaskWorktreeClaim(claim); }
    const second = claimPreparedTaskWorktree(worktree);
    try { await assert.rejects(bindTaskRuntimeLaunchContext(context, worktree, second), /already consumed/); }
    finally { releasePreparedTaskWorktreeClaim(second); }
    completed = true;
    throw Error("owned fixture stops before provider launch, identity RPC or model work");
  };
  const state = await runVersionedTask(options);
  assert.equal(called, 1); assert.equal(completed, true); assert(escaped);
  assert.equal(state.status, "needs_reconciliation");
  assert.throws(() => readTaskRuntimeLaunchContext(escaped, worktree), /context invalid/);
  assert.deepEqual(task.calls(), { astra: 0, sol: 0 });
  assert.equal((await options.scheduler.read()).state?.entries[0]?.status, "needs_reconciliation");
}));

test("configured account mismatch permanently invalidates the original context without account or native IO", async () => fixture(async (task, options) => {
  const worktree = options.preparedWorktree!;
  let completed = false;
  options.launch = async (_owner, context) => {
    assert(context);
    const claim = claimPreparedTaskWorktree(worktree);
    try {
      await bindTaskRuntimeLaunchContext(context, worktree, claim);
      const configured = options.config.binding.roles.implementer.profile.accountRef;
      const wrong = configured === "account-" + "0".repeat(64) ? "account-" + "1".repeat(64) : "account-" + "0".repeat(64);
      await assert.rejects(assertTaskRuntimeLaunchConfiguredAccount(context, worktree, claim, wrong), /configured account differs/);
      assert.throws(() => readTaskRuntimeLaunchContext(context, worktree), /context invalid/);
      await assert.rejects(assertTaskRuntimeLaunchConfiguredAccount(context, worktree, claim, configured), /context invalid/);
      await assert.rejects(assertTaskRuntimeLaunchAdmissionUnchanged(context, worktree, claim,
        Object.freeze({ schema: "negi-task-runtime-account-result/1" }) as TaskRuntimeAccountResult, "evidence"), /context invalid/);
      completed = true;
    } finally { releasePreparedTaskWorktreeClaim(claim); }
    throw Error("held fixture: configured mismatch stops before native/account IO");
  };
  const state = await runVersionedTask(options);
  assert.equal(completed, true);
  assert.equal(state.status, "needs_reconciliation");
  assert.deepEqual(task.calls(), { astra: 0, sol: 0 });
}));

for (const mode of ["request", "request-receipt", "ledger", "scheduler", "owner-close"] as const)
  test(`runtime launch context invalidates on ${mode} change without backend or model IO`, async () => fixture(async (_task, options) => {
    const worktree = options.preparedWorktree!;
    let called = 0, completed = false;
    options.launch = async (owner, context) => {
      called++; assert(context);
      const data = readTaskRuntimeLaunchContext(context, worktree), claim = claimPreparedTaskWorktree(worktree);
      try {
        await bindTaskRuntimeLaunchContext(context, worktree, claim);
        if (mode === "owner-close") {
          await owner.hold();
          await assert.rejects(assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim), /invalidated/);
        } else {
          let path: string;
          if (mode === "ledger") path = join(options.config.outputDir, "run.jsonl");
          else if (mode === "scheduler") path = options.config.schedulerPath;
          else if (mode === "request") path = join(options.config.outputDir, "artifacts", `${data.attemptId}.request.json`);
          else {
            const request = JSON.parse(await readFile(join(options.config.outputDir, "artifacts", `${data.attemptId}.request.json`), "utf8"));
            // Exact original request receipt path, as encoded by the signing store.
            const match = /^task-execution:([a-f0-9-]{36})#sha256=/.exec(request.evidenceRef);
            assert(match); path = join(options.proofs.root, `task-execution-${match[1]}.json`);
          }
          const before = await readFile(path);
          try {
            await writeFile(path, "changed owned dispatch fixture\n");
            await assert.rejects(assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim), /invalidated/);
          } finally { await writeFile(path, before); }
        }
        assert.throws(() => readTaskRuntimeLaunchContext(context, worktree), /context invalid/);
        completed = true;
      } finally { releasePreparedTaskWorktreeClaim(claim); }
      throw Error("held fixture: no provider launch or retry");
    };
    const state = await runVersionedTask(options);
    assert.equal(called, 1); assert.equal(completed, true); assert.equal(state.status, "needs_reconciliation");
  }));

test("parsed launch-context data and unknown claims do not become original capabilities", async () => {
  const fake = { schema: "negi-task-runtime-launch-context/1" } as TaskRuntimeLaunchContext;
  assert.throws(() => readTaskRuntimeLaunchContext(fake, {} as never), /context invalid/);
  await assert.rejects(bindTaskRuntimeLaunchContext(fake, {} as never, {} as PreparedTaskWorktreeClaim), /context invalid/);
  await assert.rejects(assertTaskRuntimeLaunchContextUnchanged(fake, {} as never, {} as PreparedTaskWorktreeClaim), /context invalid/);
});

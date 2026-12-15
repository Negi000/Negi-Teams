import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setup } from "./helpers/taskAuthoringFixture.ts";
import { authorityFixture } from "./helpers/versionedTaskAuthorityFixture.ts";
import { VersionedTaskAuthority, assertPreparedTaskWorktreeUnchanged, claimPreparedTaskWorktree,
  releasePreparedTaskWorktreeClaim, readPreparedTaskWorktree, withPreparedTaskWorktreeRead,
  type PreparedTaskWorktree, type PreparedTaskWorktreeClaim } from "../src/server/orchestration/versionedTaskAuthority.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { assertTaskRuntimeLaunchContextUnchanged, bindTaskRuntimeLaunchContext, readTaskRuntimeLaunchContext,
  runVersionedTask, type VersionedTaskRunnerOptions } from "../src/server/orchestration/versionedTaskRunner.ts";

const windows = { skip: process.platform !== "win32", timeout: 300_000 };
async function fixture(operation: (f: {
  task: Awaited<ReturnType<typeof authorityFixture>>; authority: VersionedTaskAuthority;
  worktree: PreparedTaskWorktree; connected: Awaited<ReturnType<VersionedTaskAuthority["connect"]>>;
  count(): number; reset(): void;
}) => Promise<void>) {
  const old = await setup(); await old.tasks.close();
  try {
    const task = await authorityFixture(old, false); await task.confirm(); await task.createCheckout();
    let reads = 0;
    const authority = new VersionedTaskAuthority({ configuration: task.configuration, bootHash: task.bootHash, proofs: task.proofs,
      verifyPlanner: request => { reads++; return task.verifyPlanner(request); } });
    const worktree = await authority.prepareRuntimeWorktree(task.config), connected = await authority.connect(task.config);
    await operation({ task, authority, worktree, connected, count: () => reads, reset: () => { reads = 0; } });
  } finally { await old.close(); }
}

test("prepared read requires original capabilities and exact arity before a callback", async () => {
  let called = 0; const read = async () => { called++; };
  for (const fake of [{}, { schema: "negi-prepared-task-worktree/1" }, new Proxy({ schema: "negi-prepared-task-worktree/1" }, {})])
    await assert.rejects(withPreparedTaskWorktreeRead(fake as PreparedTaskWorktree, {} as PreparedTaskWorktreeClaim, read), /original prepared/);
  await assert.rejects(Reflect.apply(withPreparedTaskWorktreeRead, undefined, [{}, {}, read, {}]), /two original capabilities/);
  await assert.rejects(Reflect.apply(withPreparedTaskWorktreeRead, undefined, [{}, {}, {}]), /two original capabilities/);
  assert.equal(called, 0);
});

test("prepared read preserves full opening and closing while middle checks avoid approval recompilation", windows, async () => fixture(async f => {
  const claim = claimPreparedTaskWorktree(f.worktree);
  try {
    f.reset(); await assertPreparedTaskWorktreeUnchanged(f.worktree); const fullReads = f.count(); assert(fullReads > 0);
    f.reset();
    const result = await withPreparedTaskWorktreeRead(f.worktree, claim, async () => {
      assert.equal(f.count(), fullReads);
      for (let index = 0; index < 3; index++) await assertPreparedTaskWorktreeUnchanged(f.worktree);
      assert.equal(f.count(), fullReads); // Physical checks remain; approval reads belong to the brackets.
      return { sameResult: true };
    });
    assert.deepEqual(result, { sameResult: true }); assert.equal(f.count(), fullReads * 2);
    await assertPreparedTaskWorktreeUnchanged(f.worktree); assert.equal(f.count(), fullReads * 3);
  } finally { releasePreparedTaskWorktreeClaim(claim); }
}));

for (const target of ["HEAD", "authoring marker"]) test(`prepared middle check rejects temporary ${target} drift before restoration`, windows, async () => fixture(async f => {
  const claim = claimPreparedTaskWorktree(f.worktree);
  const marker = (await readFile(join(f.task.config.checkout, ".git"), "utf8")).trim(); assert(marker.startsWith("gitdir: "));
  const path = target === "HEAD" ? join(resolve(f.task.config.checkout, marker.slice(8)), "HEAD") :
    join(f.task.local.root, "authoring", "runs", f.task.config.runId, "worktree-created.json");
  const original = await readFile(path); let refusedInsideRead = false;
  try {
    await assert.rejects(withPreparedTaskWorktreeRead(f.worktree, claim, async () => {
      await writeFile(path, target === "HEAD" ? "f".repeat(40) + "\n" : "{}\n");
      try { await assertPreparedTaskWorktreeUnchanged(f.worktree); }
      catch (error) { refusedInsideRead = true; throw error; }
      finally { await writeFile(path, original); }
    }), /prepared worktree|prepared Task worktree/);
    assert.equal(refusedInsideRead, true); assert.deepEqual(await readFile(path), original);
    assert.throws(() => readPreparedTaskWorktree(f.worktree), /original prepared/);
    await assert.rejects(assertPreparedTaskWorktreeUnchanged(f.worktree), /original prepared/);
  } finally { releasePreparedTaskWorktreeClaim(claim); }
}));

test("prepared read closes on callback failure and does not expose a writer or admission scope", windows, async () => fixture(async f => {
  const claim = claimPreparedTaskWorktree(f.worktree); let writes = 0;
  try {
    f.reset(); await assertPreparedTaskWorktreeUnchanged(f.worktree); const fullReads = f.count(); f.reset();
    await assert.rejects(withPreparedTaskWorktreeRead(f.worktree, claim, async () => {
      await assert.rejects(f.connected.admitExecution(async () => { writes++; }), /prepared read scope must close/);
      await assert.rejects(f.connected.withBindingAppendReview(async () => { writes++; }), /prepared read scope must close/);
      throw Error("owned read callback failed");
    }), /owned read callback failed/);
    assert.equal(writes, 0); assert.equal(f.count(), fullReads * 2);
    await assertPreparedTaskWorktreeUnchanged(f.worktree); // Callback error alone does not poison intact physical authority.
  } finally { releasePreparedTaskWorktreeClaim(claim); }
}));

test("prepared read rejects different worktrees, reentry and escaped async continuations", windows, async () => fixture(async f => {
  const other = await f.authority.prepareRuntimeWorktree(f.task.config), claim = claimPreparedTaskWorktree(f.worktree);
  let resume!: () => void, escaped!: Promise<void>;
  const later = new Promise<void>(resolveLater => { resume = resolveLater; }); let invoked = 0;
  try {
    await withPreparedTaskWorktreeRead(f.worktree, claim, async () => {
      await assert.rejects(assertPreparedTaskWorktreeUnchanged(other), /scope.*worktree differs/);
      await assert.rejects(withPreparedTaskWorktreeRead(f.worktree, claim, async () => { invoked++; }), /scope cannot be reentered/);
      await assert.rejects(withPreparedTaskWorktreeRead(f.worktree, { ...claim }, async () => { invoked++; }), /original active prepared worktree claim/);
      escaped = later.then(async () => {
        await assertPreparedTaskWorktreeUnchanged(f.worktree);
        invoked++;
      });
    });
    const rejected = assert.rejects(escaped, /prepared read scope expired/); resume(); await rejected;
    assert.equal(invoked, 0); await assertPreparedTaskWorktreeUnchanged(f.worktree); await assertPreparedTaskWorktreeUnchanged(other);
  } finally { releasePreparedTaskWorktreeClaim(claim); }
}));

test("prepared read cannot return success after its exact physical claim is released", windows, async () => fixture(async f => {
  const claim = claimPreparedTaskWorktree(f.worktree);
  await assert.rejects(withPreparedTaskWorktreeRead(f.worktree, claim, async () => {
    releasePreparedTaskWorktreeClaim(claim);
    await assert.rejects(assertPreparedTaskWorktreeUnchanged(f.worktree), /original active prepared worktree claim/);
  }), /original active prepared worktree claim/);
  const next = claimPreparedTaskWorktree(f.worktree);
  try { await assertPreparedTaskWorktreeUnchanged(f.worktree); }
  finally { releasePreparedTaskWorktreeClaim(next); }
}));

test("provider renewal reentry invalidates the original runtime context before provider IO", windows, async () => fixture(async f => {
  const scheduler = new FileScheduler(f.task.config.schedulerPath, { versionedTasks: true });
  await scheduler.append({ key: "configure", at: new Date().toISOString(), action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
    roleLimits: { workers: 1, planners: 1 } } });
  let launched = 0, refused = false;
  const options: VersionedTaskRunnerOptions = { ...f.connected, versionedTasks: true, config: f.task.config, scheduler, proofs: f.task.proofs,
    turnTimeoutMs: 300_000, preparedWorktree: f.worktree, launch: async (_owner, context) => {
      launched++; assert(context); const claim = claimPreparedTaskWorktree(f.worktree);
      try {
        await bindTaskRuntimeLaunchContext(context, f.worktree, claim);
        await withPreparedTaskWorktreeRead(f.worktree, claim, async () => {
          await assert.rejects(assertTaskRuntimeLaunchContextUnchanged(context, f.worktree, claim), /context invalidated/); refused = true;
        });
        assert.throws(() => readTaskRuntimeLaunchContext(context, f.worktree), /context invalid/);
      } finally { releasePreparedTaskWorktreeClaim(claim); }
      throw Error("owned fixture refuses before native/provider/account IO");
    } };
  const state = await runVersionedTask(options);
  assert.equal(launched, 1); assert.equal(refused, true); assert.equal(state.status, "needs_reconciliation");
}));

test("prepared read remains one internal Runner composition and is absent from public runtime APIs", async () => {
  const root = resolve(import.meta.dirname, "../src"), found: string[] = [];
  async function scan(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) await scan(file);
      else if (entry.name.endsWith(".ts") && (await readFile(file, "utf8")).includes("withPreparedTaskWorktreeRead")) found.push(file);
    }
  }
  await scan(root);
  assert.deepEqual(found.sort(), [join(root, "server/orchestration/versionedTaskAuthority.ts"), join(root, "server/orchestration/versionedTaskRunner.ts")].sort());
  const runner = await readFile(join(root, "server/orchestration/versionedTaskRunner.ts"), "utf8");
  assert.equal((runner.match(/await withPreparedTaskWorktreeRead\(worktree, claim, state\.refresh\)/g) ?? []).length, 1);
  const factory = await readFile(join(root, "server/master/taskRuntimeFactory.ts"), "utf8");
  assert(!factory.includes("withPreparedTaskWorktreeRead"));
});

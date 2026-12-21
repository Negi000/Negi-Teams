import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { verifyConfiguredCheckout } from "../src/server/orchestration/checkoutVerification.ts";
import { TaskExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";
import { FileScheduler, schedulerCapacityUsage } from "../src/server/orchestration/scheduler.ts";
import { runScheduledVaultTask, type ScheduledVaultRunOptions } from "../src/server/orchestration/scheduledVaultRun.ts";
import { FileTaskLedger, type TaskSnapshot } from "../src/server/orchestration/singleTask.ts";

const linux = { skip: process.platform !== "linux", timeout: 120_000 };
const script = String.raw`
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const [dir, role] = process.argv.slice(1);
fs.appendFileSync(dir + "/starts", role + " " + process.pid + "\n");
if (role !== "leaf") {
  const child = spawn(process.execPath, ["-e", fs.readFileSync(dir + "/fixture", "utf8"),
    dir, role === "root" ? "middle" : "leaf"], { detached: true, stdio: "ignore" });
  child.unref();
}
setInterval(() => {
  if (role === "leaf") fs.writeFileSync(dir + "/alive", String(Date.now()));
  if (role === "root" && fs.existsSync(dir + "/finish")) process.exit(0);
}, 50);
`;

async function until(condition: () => boolean | Promise<boolean>) {
  const end = Date.now() + 35_000;
  while (!await condition()) {
    assert.ok(Date.now() < end, "fixture did not reach expected state");
    await wait(50);
  }
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "negi-linux-verify-"));
  const scheduler = new FileScheduler(join(dir, "scheduler.jsonl"));
  await scheduler.ensureSubscriptionConfiguration();
  const owners: TaskExecutionOwner[] = [];
  const controllers: AbortController[] = [];
  const jobs: Promise<TaskSnapshot>[] = [];
  async function register(id: string, code = script) {
    const cwd = join(dir, id), outputDir = join(dir, id + "-out");
    await mkdir(cwd); await mkdir(outputDir);
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git("init", "-q");
    await writeFile(join(cwd, "sample"), "base\n");
    git("add", "sample");
    git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
    const baseSha = git("rev-parse", "HEAD");
    await writeFile(join(cwd, "sample"), "after\n");
    await writeFile(join(outputDir, "fixture"), script);
    await scheduler.append({ key: "submit-" + id, at: new Date().toISOString(), action: { type: "submit",
      work: { id, checkout: cwd, parentId: null, dependencies: [], role: "sol", checkoutMode: "write",
        resources: [], reserveUsd: 0, execution: "direct" } } });
    const dispatchKey = id + ":dispatch", controller = new AbortController();
    const owner = await TaskExecutionOwner.acquire(outputDir, id, "a".repeat(64), dispatchKey);
    owners.push(owner); controllers.push(controller);
    // Inject the provider result only. Claim, verification, ownership and settlement are real.
    const start = () => {
      const job = runScheduledVaultTask({ scheduler, dispatchKey, signal: controller.signal,
        run: { runId: id, cwd, ledger: new FileTaskLedger(join(outputDir, "run.jsonl")) } as ScheduledVaultRunOptions["run"],
        beforeRelease: () => owner.assertProcessesEnded(),
        execute: async () => {
          const verification = await verifyConfiguredCheckout({ runId: id, checkout: cwd, outputDir, baseSha,
            processOwner: owner, allowedPaths: ["sample"], requiredVerification: ["fixture"],
            commands: [{ requirement: "fixture", program: process.execPath, args: ["-e", code, outputDir, "root"],
              timeoutMs: 60_000 }] }, controller.signal);
          return { attempts: [], status: verification.outcome === "passed" ? "ready_for_review" : "failed",
            verification } as unknown as TaskSnapshot;
        } });
      jobs.push(job);
      return job;
    };
    return { start, controller, outputDir, owner };
  }
  async function usage() {
    const snapshot = await new FileScheduler(scheduler.path).read();
    const { workers, unresolved } = schedulerCapacityUsage(snapshot.state!);
    return [workers, unresolved];
  }
  async function close() {
    for (const c of controllers) c.abort();
    await Promise.allSettled(jobs);
    for (const owner of owners) await owner.hold();
    await rm(dir, { recursive: true, force: true });
  }
  return { scheduler, register, usage, close };
}

test("Linux stops only A, reaps detached descendants and returns both worker slots exactly once", linux, async () => {
  const f = await fixture();
  try {
    const a = await f.register("a"), b = await f.register("b");
    const first = a.start(), second = b.start();
    const alive = (dir: string) => join(dir, "alive");
    const stopped = async (dir: string) => {
      const rows = (await readFile(join(dir, "starts"), "utf8")).trim().split("\n");
      assert.deepEqual(rows.map(row => row.split(" ")[0]), ["root", "middle", "leaf"]);
      for (const row of rows) assert.equal(existsSync("/proc/" + Number(row.split(" ")[1])), false);
    };
    await until(() => existsSync(alive(a.outputDir)) && existsSync(alive(b.outputDir)));
    assert.deepEqual(await f.usage(), [2, 0]);
    await assert.rejects(a.start(), /claim key already used|not queued/);
    a.controller.abort(); a.controller.abort();
    assert.equal((await first).verification?.outcome, "failed");
    await a.owner.finish();
    await stopped(a.outputDir);
    assert.deepEqual(await f.usage(), [1, 0]);
    const baseline = Date.now();
    await until(async () => Number(await readFile(alive(b.outputDir), "utf8")) > baseline);
    await writeFile(join(b.outputDir, "finish"), "");
    assert.equal((await second).verification?.outcome, "passed");
    await b.owner.finish();
    await stopped(b.outputDir);
    await assert.rejects(b.start(), /claim key already used|not queued/);
    assert.deepEqual(await f.usage(), [0, 0]);
    const { events } = await f.scheduler.read();
    for (const id of ["a", "b"]) {
      for (const type of ["claim", "settle"]) assert.equal(events.filter(({ action }) =>
        action.type === type && "workId" in action && action.workId === id).length, 1);
    }
    const c = await f.register("c"), d = await f.register("d");
    const reuse = [c.start(), d.start()];
    await until(() => existsSync(alive(c.outputDir)) && existsSync(alive(d.outputDir)));
    assert.deepEqual(await f.usage(), [2, 0]);
    for (const job of [c, d]) await writeFile(join(job.outputDir, "finish"), "");
    for (const result of await Promise.all(reuse)) assert.equal(result.verification?.outcome, "passed");
    for (const job of [c, d]) {
      await job.owner.finish();
      await stopped(job.outputDir);
    }
    assert.deepEqual(await f.usage(), [0, 0]);
  } finally { await f.close(); }
});

test("one owner admits a verification role once even during journal sync", linux, async () => {
  const f = await fixture();
  try {
    const { owner } = await f.register("race");
    const results = await Promise.allSettled([owner.launching("verification-0"), owner.launching("verification-0")]);
    assert.deepEqual(results.map(row => row.status), ["fulfilled", "rejected"]);
    await assert.rejects(owner.assertProcessesEnded(), /not all exited/);
  } finally { await f.close(); }
});

test("missing exit record retains the original guard and worker slot without replay", linux, async t => {
  const f = await fixture();
  try {
    const a = await f.register("lost", "process.exit(0)");
    t.mock.method(TaskExecutionOwner.prototype, "exited", async () => { throw Error("simulated receipt failure"); });
    await assert.rejects(a.start(), /not all exited/);
    await assert.rejects(a.start(), /claim key already used|not queued/);
    assert.deepEqual(await f.usage(), [1, 1]);
    assert.equal(existsSync(join(a.outputDir, "execution-guard.lock")), true);
    assert.equal(existsSync(join(a.outputDir, "verification.json")), false);
  } finally { await f.close(); }
});

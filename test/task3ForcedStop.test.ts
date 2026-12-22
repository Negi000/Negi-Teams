import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { WindowsProcessTree, readProcessTreeExitEvidence } from "../src/server/master/windowsProcessTree.ts";
import { Task3NativeTurn } from "../src/server/orchestration/task3NativeTurn.ts";
import { Task3StepScheduler } from "../src/server/orchestration/task3StepScheduling.ts";
import { Task3WorkflowService } from "../src/server/orchestration/task3WorkflowService.ts";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { task3SharedSchedulerFixture } from "./helpers/task3SharedSchedulerFixture.ts";

function alive(pid: number) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  try { process.kill(pid, 0); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return false; throw error; }
}

// Real Windows job and shared ledger. The provider never sends a terminal event.
test("Task3 forced stop drains only its Windows job and fences an unconfirmed turn", {
  skip: process.platform !== "win32", timeout: 300_000,
}, async () => {
  const f = await registeredTask3WorkflowFixture("native-generic-unknown");
  try {
    const { scheduler } = await task3SharedSchedulerFixture(f);
    const evidence = join(f.root, "forced-stop"), marker = join(f.root, "child.pid");
    const program = `const child = require("node:child_process").spawn(process.execPath,
      ["-e","setInterval(()=>{},1000)"], { detached:true, stdio:"ignore" });
      child.unref(); require("node:fs").writeFileSync(process.argv[1],String(child.pid));
      setInterval(()=>{},1000);`;
    const control = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore", windowsHide: true });
    const closed = once(control, "close");
    let tree: WindowsProcessTree | undefined, turn: Task3NativeTurn | undefined;
    let calls = 0, interrupts = 0, forced = 0, child = 0;
    let stopping: Promise<void> | undefined;
    const runner = new Task3WorkflowService(f.authority, {
      async assertSupported() {},
      async execute(request) {
        calls++;
        tree = await WindowsProcessTree.launch({ executable: process.execPath, args: ["-e", program, marker],
          cwd: f.root, trustedRoot: evidence, env: process.env });
        for (let i = 0; i < 250 && !child; i++) {
          child = Number(await readFile(marker, "utf8").catch(() => ""));
          if (!child) await delay(20);
        }
        assert.ok(alive(child) && alive(tree.identity.rootPid) && alive(control.pid!));
        turn = new Task3NativeTurn(request);
        turn.bindThread("test-thread"); turn.beginTurn(); turn.bindTurn("test-turn");
        runner.requestStop();
        runner.requestStop();
        return turn.completion;
      },
      requestInterrupt() {
        return turn!.requestInterrupt(async () => { interrupts++; }, () => {
          forced++;
          stopping = tree!.stop(15_000).then(() => {}).finally(() => turn!.close());
          void stopping.catch(() => {});
        }, 250);
      },
      async close() { await stopping; },
    }, () => {}, new Task3StepScheduler(f.authority, scheduler));
    try {
      await assert.rejects(runner.run(f.id));
      await stopping;
      assert.ok(tree);
      const proof = await readProcessTreeExitEvidence(evidence, tree.identity);
      assert.ok(proof);
      assert.equal(proof.receipt.rootCode, 143);
      assert.equal(proof.receipt.activeProcesses, 0);
      assert.ok(!alive(tree.identity.rootPid) && !alive(child) && alive(control.pid!));
      assert.deepEqual([calls, interrupts, forced], [1, 1, 1]);
      assert.equal((await scheduler.read()).state!.entries.filter(e => e.status === "needs_reconciliation").length, 1);
      await assert.rejects(runner.close(), /unresolved/);
      const reopened = new Task3WorkflowService(f.authority, {
        async assertSupported() { assert.fail("must not prepare another turn"); },
        async execute() { assert.fail("must not resend"); }, async close() {},
      }, () => {}, new Task3StepScheduler(f.authority, scheduler));
      try { assert.equal((await reopened.run(f.id)).phase, "needs-reconciliation"); }
      finally { await reopened.close().catch(error => assert.match(String(error), /unresolved/)); }
      console.log("Forced stop verified", proof.receipt.rootCode, proof.receipt.activeProcesses, proof.sha256);
    } finally {
      try { await tree?.stop(); }
      finally { control.kill(); await closed; await runner.close().catch(() => {}); }
    }
  } finally { await f.close(); }
});

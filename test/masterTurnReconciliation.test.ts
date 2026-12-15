import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scheduledMasterTurns } from "../src/server/orchestration/masterTurnAdmission.ts";
import { MasterTurnReconciler, type MasterProviderInspection, type MasterTurnInspectionRegistration } from "../src/server/orchestration/masterTurnReconciliation.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";

const accountRef = "account-" + "1".repeat(64);
async function fixture(run: (f: { source: MasterTurnInspectionRegistration; workId: string; root: string; cwd: string;
  provider: MasterProviderInspection; snapshot: () => Promise<string> }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "negi-master-inspect-")), root = join(dir, "turns"), cwd = join(dir, "checkout");
  await mkdir(cwd);
  const scheduler = new FileScheduler(join(dir, "scheduler.jsonl"));
  const lease = await scheduledMasterTurns({ root, masterId: "master", scheduler }).reserve({ cwd,
    model: "model-from-saved-profile", effort: "medium", threadId: "thread-a", text: "Retain my original request." });
  await lease.dispatching(); await lease.bind("turn-a"); await lease.unknown("fixture transport ended");
  const provider: MasterProviderInspection = { threadId: "thread-a", turnId: "turn-a", cwd, model: "model-from-saved-profile",
    providerId: "openai", accountRef, found: true, completeSearch: true, status: "interrupted",
    processSafety: { complete: true, itemCount: 2, itemTypes: ["agentMessage", "mcpToolCall"], sha256: "2".repeat(64), noExecutableItems: false } };
  const source: MasterTurnInspectionRegistration = { masterId: "master", turnRoot: root, cwd, scheduler,
    withStorage: run => run(), assertCurrent: async () => {}, configuredAccount: async () => accountRef,
    inspectProvider: async input => { assert.deepEqual(input, { threadId: "thread-a", turnId: "turn-a", cwd,
      model: provider.model, accountRef }); return provider; } };
  const snapshot = async () => JSON.stringify([await readFile(scheduler.path, "utf8"),
    await Promise.all((await readdir(join(root, lease.workId))).sort().map(async name => [name, await readFile(join(root, lease.workId, name), "utf8")])), await readdir(cwd)]);
  try { await run({ source, workId: lease.workId, root, cwd, provider, snapshot }); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test("interrupted exact-turn inspection preserves all request bytes and its scheduler claim", async () => {
  await fixture(async f => {
    const before = await f.snapshot(), service = new MasterTurnReconciler(f.source);
    const view = await service.inspect(f.workId);
    assert.equal(view.providerStatus, "interrupted"); assert.equal(view.configuredAccountMatched, true);
    assert.equal(view.itemInventory?.noExecutableItems, false); assert.equal(view.canClose, false);
    assert.equal(view.originalDispatchAccountVerified, false);
    assert.deepEqual(view.heldReasons, ["original-dispatch-account-unverified", "original-process-tree-unverified"]);
    assert.equal(view.schedulerSettled, false); assert.equal(view.executionStarted, false); assert.equal(view.automaticResend, false);
    assert.equal(JSON.stringify(view).includes("Retain my original request."), false);
    assert.equal(JSON.stringify(view).includes(f.cwd.replace(/\\/g, "\\\\")), false);
    assert.equal(await f.snapshot(), before);
    const again = await service.inspect(f.workId);
    assert.equal(again.localEvidenceSha256, view.localEvidenceSha256);
    assert.equal((await f.source.scheduler.read()).state!.entries[0]!.status, "needs_reconciliation");
  });
});

test("a current configured account is never retroactively treated as original dispatch identity", async () => {
  await fixture(async f => {
    f.provider.processSafety = { ...f.provider.processSafety, itemTypes: ["userMessage", "reasoning"], noExecutableItems: true };
    const view = await new MasterTurnReconciler(f.source).inspect(f.workId);
    assert.equal(view.itemInventory?.noExecutableItems, true); assert.equal(view.canClose, false);
    assert.equal(view.originalDispatchAccountVerified, false);
    assert.equal((await f.source.scheduler.read()).state!.entries[0]!.status, "needs_reconciliation");
  });
});

test("missing configured account prevents provider launch and retains the local identity", async () => {
  await fixture(async f => {
    f.source.configuredAccount = async () => null;
    f.source.inspectProvider = async () => { throw Error("must not launch"); };
    const view = await new MasterTurnReconciler(f.source).inspect(f.workId);
    assert.equal(view.providerStatus, null); assert.equal(view.configuredAccountMatched, false);
    assert.equal(view.heldReasons.includes("configured-account-unavailable"), true);
  });
});

test("account, thread, turn, model and passive-classification mismatches invalidate provider evidence", async () => {
  await fixture(async f => {
    for (const patch of [{ accountRef: "account-" + "3".repeat(64) }, { threadId: "foreign" }, { turnId: "foreign" },
      { model: "foreign" }, { processSafety: { ...f.provider.processSafety, noExecutableItems: true } },
      { processSafety: { ...f.provider.processSafety, itemCount: -1 } }]) {
      f.source.inspectProvider = async () => ({ ...f.provider, ...patch });
      const view = await new MasterTurnReconciler(f.source).inspect(f.workId);
      assert.equal(view.providerStatus, null); assert.equal(view.itemInventory, null);
      assert.equal(view.heldReasons.includes("provider-inspection-unavailable"), true);
    }
  });
});

test("partial inventory and a nonterminal turn stay explicitly held", async () => {
  await fixture(async f => {
    f.provider.status = "inProgress"; f.provider.processSafety.complete = false;
    const view = await new MasterTurnReconciler(f.source).inspect(f.workId);
    assert.equal(view.heldReasons.includes("provider-not-terminal"), true);
    assert.equal(view.heldReasons.includes("item-inventory-incomplete"), true);
    assert.equal(view.canClose, false);
  });
});

test("local provider record drift during remote inspection rejects the closing capture", async () => {
  await fixture(async f => {
    f.source.inspectProvider = async () => {
      await writeFile(join(f.root, f.workId, "provider.json"), JSON.stringify({ workId: f.workId, threadId: "thread-a", turnId: "foreign" }) + "\n");
      return f.provider;
    };
    await assert.rejects(new MasterTurnReconciler(f.source).inspect(f.workId), /local evidence changed/);
    assert.equal((await f.source.scheduler.read()).state!.entries[0]!.status, "needs_reconciliation");
  });
});

test("signed configuration changes during provider I/O are rejected without settling", async () => {
  await fixture(async f => {
    let changed = false;
    f.source.assertCurrent = async () => { if (changed) throw Error("configuration changed"); };
    f.source.inspectProvider = async () => { changed = true; return f.provider; };
    await assert.rejects(new MasterTurnReconciler(f.source).inspect(f.workId), /configuration changed/);
    assert.equal((await f.source.scheduler.read()).state!.entries[0]!.status, "needs_reconciliation");
  });
});

test("partial and replaced local artifacts are never used to release or relaunch a turn", async () => {
  await fixture(async f => {
    await writeFile(join(f.root, f.workId, "outcome.json"), "partial");
    await assert.rejects(new MasterTurnReconciler(f.source).inspect(f.workId));
    assert.equal((await f.source.scheduler.read()).state!.entries[0]!.status, "needs_reconciliation");
  });
});

test("registration copies callbacks and rejects path traversal before any inspection", async () => {
  await fixture(async f => {
    const service = new MasterTurnReconciler(f.source);
    f.source.turnRoot = f.cwd; f.source.inspectProvider = async () => { throw Error("retargeted"); };
    assert.equal((await service.inspect(f.workId)).providerStatus, "interrupted");
    await assert.rejects(service.inspect("../master-target"), /work identity/);
  });
});

test("checkout aliases cannot retarget a registered inspection", async () => {
  await fixture(async f => {
    const alias = join(f.root, "checkout-alias"); await symlink(f.cwd, alias, "junction");
    f.source.cwd = alias;
    await assert.rejects(new MasterTurnReconciler(f.source).inspect(f.workId), /linked directory|directory alias/);
  });
});

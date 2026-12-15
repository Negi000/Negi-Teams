import assert from "node:assert/strict";
import { test } from "node:test";
import { createMasterTurnProviderInspector, type MasterProviderInspectionDependencies } from "../src/server/orchestration/masterTurnProviderInspection.ts";
import type { SignedProcessTreeIdentity } from "../src/server/master/windowsProcessTree.ts";

const identity: SignedProcessTreeIdentity = { schema: "negi-windows-job/2", id: "00000000-0000-4000-8000-000000000000",
  rootPid: 11, supervisorPid: 12, helperSha256: "1".repeat(64), publicKey: "fixture-public-key" };
const receipt = { ...identity, activeProcesses: 0 as const, rootCode: 0, at: "2026-10-14T00:00:00.000Z" };
const accountRef = "account-" + "2".repeat(64);
const input = { threadId: "thread-a", turnId: "turn-a", cwd: process.cwd(), model: "model-from-profile", accountRef };
const options = { executable: process.execPath, treeRoot: process.cwd(), accountReference: async () => accountRef };

test("installed native metadata launch stays held before plugin/auth startup", async () => {
  await assert.rejects(createMasterTurnProviderInspector(options)(input), /isolated provider harness/);
});

test("metadata inspector uses only account and exact turn reads and requires signed inspector exit", async () => {
  const calls: string[] = [];
  const dependencies: MasterProviderInspectionDependencies = {
    launch: async (launch, root) => {
      assert.equal(root, options.treeRoot); assert.equal(launch.stderrLimitBytes, 0);
      assert.equal(launch.env?.OPENAI_API_KEY, undefined); assert.equal(launch.env?.CODEX_API_KEY, undefined);
      assert.equal(launch.args.includes('forced_login_method="chatgpt"'), true);
      return { treeIdentity: identity, stop: async () => { calls.push("stop"); return { code: 0, signal: null, error: null, stderrBytes: 0, treeReceipt: receipt }; },
        client: { initialize: async () => { calls.push("initialize"); }, readChatgptAccountReference: async () => { calls.push("account"); return accountRef; },
          inspectProviderTurnProcessSafety: async (threadId, turnId, expected) => {
            calls.push("turn-read"); assert.deepEqual([threadId, turnId, expected], [input.threadId, input.turnId, { cwd: input.cwd, modelProvider: "openai", model: input.model }]);
            return { threadId, turnId, found: true, status: "interrupted", pagesRead: 1, completeSearch: true, observedAtMs: 1, source: "thread/turns/list",
              processSafety: { source: "thread/items/list", complete: true, pagesRead: 1, itemCount: 0, itemTypes: [], sha256: "3".repeat(64), noExecutableItems: true } };
          } } };
    },
    readExitEvidence: async (_root, original) => { calls.push("signed-exit"); assert.deepEqual(original, identity);
      return { receipt, sha256: "4".repeat(64), sourceSha256: "5".repeat(64) }; },
  };
  const result = await createMasterTurnProviderInspector(options, dependencies)(input);
  assert.equal(result.status, "interrupted"); assert.equal(result.accountRef, accountRef);
  assert.deepEqual(calls, ["initialize", "account", "turn-read", "account", "stop", "signed-exit"]);
});

test("account changes, failed stop and missing signed process exit invalidate metadata", async () => {
  for (const fault of ["initial-account", "closing-account", "stop", "receipt"] as const) {
    let accounts = 0, reads = 0, stopped = 0;
    const dependencies: MasterProviderInspectionDependencies = {
      launch: async () => ({ treeIdentity: identity,
        stop: async () => { stopped++; return { code: 0, signal: null, error: fault === "stop" ? "exit unconfirmed" : null, stderrBytes: 0, treeReceipt: receipt }; },
        client: { initialize: async () => {}, readChatgptAccountReference: async () => {
          accounts++; return fault === "initial-account" || fault === "closing-account" && accounts > 1 ? "account-" + "6".repeat(64) : accountRef;
        }, inspectProviderTurnProcessSafety: async (threadId, turnId) => { reads++; return { threadId, turnId, found: true, status: "interrupted", pagesRead: 1,
          completeSearch: true, observedAtMs: 1, source: "thread/turns/list", processSafety: { source: "thread/items/list", complete: true, pagesRead: 1,
            itemCount: 0, itemTypes: [], sha256: "3".repeat(64), noExecutableItems: true } }; } } }),
      readExitEvidence: async () => fault === "receipt" ? null : { receipt, sha256: "4".repeat(64), sourceSha256: "5".repeat(64) },
    };
    await assert.rejects(createMasterTurnProviderInspector(options, dependencies)(input), /account|exit unconfirmed/);
    assert.equal(stopped, 1); if (fault === "initial-account") assert.equal(reads, 0);
  }
});

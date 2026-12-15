import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, createPublicKey, verify } from "node:crypto";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { task3SharedSchedulerFixture } from "./helpers/task3SharedSchedulerFixture.ts";
import { Task3StepScheduler } from "../src/server/orchestration/task3StepScheduling.ts";
import { Task3WorkflowService } from "../src/server/orchestration/task3WorkflowService.ts";
import { Task3WorktreeAuthority, claimPreparedTask3Worktree, releasePreparedTask3WorktreeClaim } from "../src/server/orchestration/task3WorktreeAuthority.ts";
import { openProtectedAccountReferenceAuthority } from "../src/server/orchestration/protectedAccountReference.ts";
import { openSelectedAccountSource } from "../src/server/orchestration/selectedAccountSource.ts";
import { issueTask3RuntimeLaunchContext, consumeTask3SignedNativeLaunch, consumeTask3RuntimeLaunch } from "../src/server/orchestration/task3RuntimeLaunch.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "../src/server/orchestration/taskModelBinding.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
async function fixture(mode: string) {
  const f = await registeredTask3WorkflowFixture(mode), { scheduler } = await task3SharedSchedulerFixture(f);
  const worktrees = new Task3WorktreeAuthority(f.authority), worktree = await worktrees.prepare(f.id);
  const root = join(f.root, "startup-authority"), sourceRoot = join(f.root, "startup-source");
  await mkdir(root); await mkdir(sourceRoot); await mkdir(join(sourceRoot, "home")); await mkdir(join(sourceRoot, "runs"));
  await writeFile(join(root, "server-signing-key"), Buffer.alloc(32, 0x62));
  await writeFile(join(sourceRoot, "home", "auth.json"), "synthetic startup fixture only\n");
  const authority = await openProtectedAccountReferenceAuthority({ root, secret: "synthetic-startup-fixture-not-an-account-token",
    excludedRoots: [sourceRoot, f.repo, f.config.checkout] });
  await writeFile(join(sourceRoot, "selection.json"), JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "startup-test", version: 1,
    referenceVersion: "protected-account-v1", authorityRef: authority.authorityRef, accountRef: f.profile.accountRef }) + "\n");
  const source = await openSelectedAccountSource({ root: sourceRoot, authority, excludedRoots: [root, f.repo, f.config.checkout] });
  return { ...f, worktrees, worktree, accountAuthority: authority, source, admission: new Task3StepScheduler(f.authority, scheduler),
    cleanup: async () => { await worktrees.close(); await f.close(); } };
}

test("original Task3 host signs the exact native startup policy once without exporting an issuer private key", { timeout: 600_000 }, async () => {
  const f = await fixture("native-startup"); let allocations = 0;
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async (request, _signal, dispatch) => {
    assert.ok(dispatch.admission);
    const claim = claimPreparedTask3Worktree(f.worktree);
    try {
      const context = await issueTask3RuntimeLaunchContext({ pending: dispatch.pending, admission: dispatch.admission, worktree: f.worktree,
        claim, source: f.source, authority: f.accountAuthority });
      await consumeTask3SignedNativeLaunch(context, async ({ original, encoding, startup }) => {
        allocations++;
        assert.ok(Object.isFrozen(startup));
        assert.deepEqual(Object.keys(startup).sort(), ["grantJson", "grantSha256", "issuerPublicKey", "launchId"]);
        const envelope = JSON.parse(startup.grantJson), payload = JSON.parse(envelope.payload);
        const key = createPublicKey({ key: Buffer.from("302a300506032b6570032100" + startup.issuerPublicKey, "hex"), format: "der", type: "spki" });
        assert.equal(verify(null, Buffer.from("negi-task3-signed-startup/1\n" + envelope.payload), key, Buffer.from(envelope.signature, "hex")), true);
        assert.equal(verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature, "hex")), false);
        assert.equal(startup.grantSha256, sha(startup.grantJson)); assert.equal(encoding.policySha256, sha(encoding.policyJson));
        assert.equal(payload.launchId, startup.launchId); assert.equal(payload.policySha256, encoding.policySha256);
        assert.equal(payload.requestSha256, hash(request)); assert.equal(payload.configSha256, f.config.configSha256);
        assert.equal(payload.contractSha256, f.config.contract.sha256); assert.equal(payload.contextSha256, f.config.context.sha256);
        assert.equal(payload.claimId, request.claimId); assert.equal(payload.accountRef, f.source.accountRef);
        assert.equal(payload.sourceRef, f.source.sourceRef); assert.equal(payload.authorityRef, f.accountAuthority.authorityRef);
        assert.equal(payload.notBeforeUnixMs, Date.parse(original.startedAt)); assert.equal(payload.expiresAtUnixMs, original.expiresAtUnixMs);
        assert.equal(encoding.policy.promptSha256, sha(encoding.turnInput.input[0].text));
        assert.ok(encoding.turnInput.input[0].text.includes(json(original.contract)));
        assert.ok(encoding.turnInput.input[0].text.includes(original.contextText));
        assert.ok(encoding.turnInput.input[0].text.includes(json(request)));
        assert.equal(original.executionEnabled, false); assert.equal(original.accountProvenanceVerified, false);
        if (process.env.NEGI_TASK3_STARTUP_VECTOR_OUTPUT) {
          await writeFile(process.env.NEGI_TASK3_STARTUP_VECTOR_OUTPUT, JSON.stringify({ policyJson: encoding.policyJson,
            policySha256: encoding.policySha256, ...startup, nowUnixMs: payload.notBeforeUnixMs + 1 }, null, 2) + "\n", { flag: "wx" });
        }
      });
      await assert.rejects(consumeTask3SignedNativeLaunch(context, async () => assert.fail("second signed launch")), /already attempted/);
      await assert.rejects(consumeTask3RuntimeLaunch(context, async () => assert.fail("cannot bypass signed attempt")), /already attempted/);
    } finally { releasePreparedTask3WorktreeClaim(claim); }
    return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request), profileHash: request.binding.profile.hash,
      status: "completed", threadId: "synthetic-startup-thread", turnId: "synthetic-startup-turn", usage: null,
      outputs: request.role.outputs.map(name => ({ name, text: "synthetic startup result" })) };
  } }, () => {}, f.admission);
  try { assert.equal((await service.run(f.id)).phase, "awaiting-verification"); assert.equal(allocations, 1);
    assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 }); }
  finally { await service.close(); await f.cleanup(); }
});

test("Task3 signed startup refuses copied context before a factory callback", async () => {
  let called = false;
  await assert.rejects(consumeTask3SignedNativeLaunch({ schema: "negi-task3-runtime-launch-context/1" }, async () => { called = true; }), /original Task3/);
  assert.equal(called, false);
});

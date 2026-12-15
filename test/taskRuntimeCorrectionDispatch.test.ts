import assert from "node:assert/strict";
import { test } from "node:test";
import { issueTaskRuntimeCorrectionLaunchContext, closeTaskRuntimeLaunchContext, assertTaskRuntimeLaunchExitRecorded } from "../src/server/orchestration/versionedTaskRunner.ts";
import { readOriginalTaskRuntimeCorrectionDispatch } from "../src/server/orchestration/versionedTaskModelCorrection.ts";
import { VersionedTaskService } from "../src/server/orchestration/versionedTaskService.ts";

test("correction issuer never promotes schemas, parsed requests or arbitrary callbacks into an original dispatch", async () => {
  let callbacks = 0;
  const fake = { schema: "negi-task-runtime-correction-dispatch/1", active: true, owner: {}, worktree: {},
    refresh: async () => { callbacks++; }, binding: { refresh: async () => { callbacks++; } } };
  for (const value of [fake, Object.freeze({ ...fake }), new Proxy(fake, {}), JSON.parse(JSON.stringify(fake)), { schema: "negi-task-model-correction-request/2" }]) {
    assert.throws(() => readOriginalTaskRuntimeCorrectionDispatch(value as never), /Original live correction dispatch/);
    await assert.rejects(issueTaskRuntimeCorrectionLaunchContext(value as never), /Original live correction dispatch/);
  }
  assert.equal(callbacks, 0);
  await assert.rejects(Reflect.apply(issueTaskRuntimeCorrectionLaunchContext, undefined, [fake, () => { callbacks++; }]), /one original dispatch/);
  assert.throws(() => Reflect.apply(readOriginalTaskRuntimeCorrectionDispatch, undefined, []), /one original capability/);
  assert.equal(callbacks, 0);
});

test("correction lifecycle cannot close or prove an exit from copied context data", () => {
  const fake = { schema: "negi-task-runtime-launch-context/1", exited: true, registered: true, tree: { identity: {} } };
  for (const value of [fake, { ...fake }, new Proxy(fake, {}), JSON.parse(JSON.stringify(fake))]) {
    assert.throws(() => closeTaskRuntimeLaunchContext(value as never), /Original Task runtime context/);
    assert.throws(() => assertTaskRuntimeLaunchExitRecorded(value as never, {} as never, process.pid, {} as never, {} as never), /context invalid/);
  }
  assert.throws(() => Reflect.apply(closeTaskRuntimeLaunchContext, undefined, [fake, true]), /one original context/);
  assert.throws(() => Reflect.apply(assertTaskRuntimeLaunchExitRecorded, undefined, [fake]), /five original-bound/);
});
test("service prepared composition refuses an ambiguous legacy launch before invoking host callbacks", () => {
  let invoked = 0; const proofs = {}, launch = async () => { invoked++; return {} as never; };
  const participant = { authority: { approvalProofs: proofs }, proofs, turnTimeoutMs: 1000, launchPrepared: launch };
  assert.throws(() => VersionedTaskService.assertParticipant({ ...participant, launch } as never), /prepared factory launch must be exclusive/);
  assert.throws(() => VersionedTaskService.assertParticipant({ ...participant, launchPrepared: {} } as never), /prepared factory launch must be exclusive/);
  assert.equal(invoked, 0);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { ExecutionSchedulingGate, EXECUTION_SCHEDULING_HELD_NOTE, type ExecutionScheduleOutcome } from "../src/server/orchestration/executionScheduling.ts";
import { setup, origin, requestOrigin } from "./helpers/taskAuthoringFixture.ts";

test("a held scheduling acknowledgement is sticky, observable and cannot be bypassed by rebinding", async () => {
  let calls = 0, held = 0, finish!: (outcome: ExecutionScheduleOutcome) => void;
  const gate = new ExecutionSchedulingGate(() => { held++; });
  const pending = new Promise<ExecutionScheduleOutcome>(resolve => { finish = resolve; });
  gate.bind(() => pending); const result = gate.schedule(() => { calls++; });
  assert.equal(gate.held, false); finish("held"); await result;
  assert.equal(gate.held, true); assert.equal(held, 1); assert.equal(calls, 0);
  gate.bind(operation => operation()); assert.equal(await gate.schedule(() => { calls++; }), "held");
  gate.hold(); assert.equal(held, 1); assert.equal(calls, 0);
});

test("legacy scheduling still invokes once and failures hold without retrying or exposing private errors", async () => {
  for (const failure of ["throw", "reject"] as const) {
    let calls = 0; const gate = new ExecutionSchedulingGate(() => { throw Error("private observer"); });
    gate.schedule(() => { calls++; }); assert.equal(calls, 1);
    gate.bind(() => { if (failure === "throw") throw Error("private scheduler"); return Promise.reject(Error("private scheduler")); });
    await gate.schedule(() => { calls++; }); await new Promise(resolve => setImmediate(resolve));
    assert.equal(gate.held, true); assert.equal(await gate.schedule(() => { calls++; }), "held"); assert.equal(calls, 1);
    assert(!EXECUTION_SCHEDULING_HELD_NOTE.includes("private"));
  }
});

test("the public legacy Task facade displays a scheduling hold after a known unsent Master reservation releases", { skip: process.platform !== "win32", timeout: 180_000 }, async () => {
  const f = await setup(); let heldNotifications = 0;
  try {
    f.tasks.bindConfigurationAdmission(operation => operation(), () => { heldNotifications++; return Promise.resolve("held"); });
    const admission = f.tasks.masterTurnAdmission("owned-scheduling-master");
    const lease = await admission.reserve({ cwd: f.config.checkout, model: f.config.astra.model, effort: "medium", threadId: "owned-unsent-thread", text: "owned unsent fixture" });
    await lease.cancelBeforeDispatch(); await new Promise(resolve => setImmediate(resolve));
    const view = await f.tasks.snapshot("template"); assert.equal(view.canStart, false);
    assert.equal(view.startHoldReason, EXECUTION_SCHEDULING_HELD_NOTE); assert.equal(view.live, false);
    assert.equal(view.attempts.length, 0); assert.deepEqual(f.calls(), { astra: 0, sol: 0 }); assert.equal(heldNotifications, 1);
    f.tasks.bindConfigurationAdmission(operation => operation(), operation => operation());
    assert.equal((await f.tasks.snapshot("template")).startHoldReason, EXECUTION_SCHEDULING_HELD_NOTE);
  } finally { await f.tasks.close(); } // Retain owned fixture evidence.
});

test("closing the public legacy facade before either scheduling outcome prevents a late callback from reviving work", { skip: process.platform !== "win32", timeout: 180_000 }, async () => {
  for (const outcome of ["invoked", "held"] as const) {
    const f = await setup(); let operation!: () => void, finish!: (outcome: ExecutionScheduleOutcome) => void;
    const pending = new Promise<ExecutionScheduleOutcome>(resolve => { finish = resolve; });
    try {
      f.tasks.bindConfigurationAdmission(run => run(), run => { operation = run; return pending; });
      const lease = await f.tasks.masterTurnAdmission("owned-closing-master").reserve({ cwd: f.config.checkout, model: f.config.astra.model,
        effort: "medium", threadId: "owned-closing-thread", text: "owned unsent closing fixture" });
      await lease.cancelBeforeDispatch(); assert.equal(typeof operation, "function");
      await f.tasks.close(); if (outcome === "invoked") operation(); finish(outcome);
      await pending; await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(f.calls(), { astra: 0, sol: 0 }); assert.equal((await f.tasks.snapshot("template")).attempts.length, 0);
    } finally { await f.tasks.close(); }
  }
});

test("a scheduling hold preserves an already active Task's stop action and completed result guidance", { skip: process.platform !== "win32", timeout: 180_000 }, async () => {
  let entered!: () => void, release!: () => void, finish!: (outcome: ExecutionScheduleOutcome) => void;
  const running = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  const acknowledgement = new Promise<ExecutionScheduleOutcome>(resolve => { finish = resolve; });
  const f = await setup(undefined, { thread: async () => { entered(); await waiting; } });
  try {
    const draft = await f.authoring.propose("docs-project", f.fields, origin);
    const approved = await f.authoring.finalize(draft.id, draft.hash, randomUUID());
    const initial = await f.tasks.snapshot(approved.runId!);
    f.tasks.bindConfigurationAdmission(run => run(), run => { run(); return acknowledgement; });
    await f.tasks.start(initial.id, initial.configSha256, randomUUID(), requestOrigin); await running;
    finish("held"); await acknowledgement; await new Promise(resolve => setImmediate(resolve));
    const active = await f.tasks.snapshot(initial.id);
    assert.equal(active.live, true); assert.equal(active.canStop, true); assert.equal(active.startHoldReason, undefined);
    release(); const deadline = Date.now() + 60_000; let result = await f.tasks.snapshot(initial.id);
    while (result.live || result.status === "queued") { assert(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 20)); result = await f.tasks.snapshot(initial.id); }
    assert.equal(result.status, "ready_for_review"); assert.equal(result.startHoldReason, undefined); assert.equal(result.verificationOutcome, "passed");
    assert.equal(result.canStart, false); assert.deepEqual(f.calls(), { astra: 0, sol: 1 });
    assert.equal((await f.tasks.snapshot("template")).startHoldReason, EXECUTION_SCHEDULING_HELD_NOTE);
  } finally { release(); finish("held"); await f.tasks.close(); }
});

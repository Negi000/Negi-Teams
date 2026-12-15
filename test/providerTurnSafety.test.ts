import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProviderSafetyNotice, providerTurnSafetyText } from "../src/server/master/providerTurnSafety.ts";
import { CodexAppServerClient, type AppServerClientConnectionHandlers } from "../src/server/master/appServerClient.ts";
const thread = "safety-thread", turn = "safety-turn", model = "owned-model";
const verification = () => ({ threadId: thread, turnId: turn, verifications: ["trustedAccessForCyber"] });
const buffering = () => ({ threadId: thread, turnId: turn, model, useCases: ["owned"], reasons: ["追加確認"], showBufferingUi: true, fasterModel: "other-model" });
type Emit = (method: string, params: unknown) => void;
async function fixture(early?: (emit: Emit) => void, throwNotice = false) {
  let handlers!: AppServerClientConnectionHandlers;
  const methods: string[] = [], notices: Array<{ method: string; params: unknown }> = [];
  const emit: Emit = (method, params) => handlers.onNotification(method, params);
  const client = CodexAppServerClient.fromConnection(value => {
    handlers = value;
    return { async request(method) {
      methods.push(method);
      if (method === "initialize") return { userAgent: "owned safety codec fixture" };
      if (method === "model/list") return { data: [{ model, supportedReasoningEfforts: [{ reasoningEffort: "medium" }], inputModalities: ["text"] }], nextCursor: null };
      if (method === "thread/start") return { thread: { id: thread }, model, modelProvider: "fixture" };
      assert.equal(method, "turn/start"); early?.(emit); return { turn: { id: turn } };
    }, notify() {}, respond() { assert.fail("no approval or account RPC from safety data"); }, rejectServerRequest() {},
    close(reason) { handlers.onClose(reason ?? Error("owned safety codec closed")); }, pendingCount: 0 };
  }, { onNotice: (method, params) => { notices.push({ method, params }); if (throwNotice && method.startsWith("model/")) throw Error("owned display failure"); } });
  await client.initialize(); await client.discoverModels(); await client.startThread({ cwd: "E:/owned", model, sandbox: "read-only" });
  const complete = () => {
    emit("item/completed", { threadId: thread, turnId: turn, item: { type: "agentMessage", phase: "final_answer", text: "owned answer" } });
    emit("turn/completed", { threadId: thread, turn: { id: turn, status: "completed" } });
  };
  return { client, emit, methods, notices, complete };
}

test("safety parser snapshots bounded immutable data and accepts only the reviewed verification enum", () => {
  const raw = buffering(), parsed = parseProviderSafetyNotice("model/safetyBuffering/updated", raw);
  raw.reasons[0] = "changed after parse";
  assert("buffering" in parsed); assert.equal(parsed.buffering.reasons[0], "追加確認");
  assert(Object.isFrozen(parsed) && Object.isFrozen(parsed.buffering) && Object.isFrozen(parsed.buffering.reasons));
  assert.throws(() => parseProviderSafetyNotice("model/verification", { ...verification(), verifications: ["unknown"] }));
  const repeated = parseProviderSafetyNotice("model/verification", { ...verification(), verifications: ["trustedAccessForCyber", "trustedAccessForCyber"] });
  assert("verifications" in repeated); assert.deepEqual(repeated.verifications, ["trustedAccessForCyber"]);
  assert(Object.isFrozen(repeated.verifications));
  assert.throws(() => parseProviderSafetyNotice("model/verification", { ...verification(), verifications: Array(33).fill("trustedAccessForCyber") }));
  const policy = parseProviderSafetyNotice("model/safetyBuffering/updated", { ...buffering(), reasons: ["policy-check"] });
  assert("buffering" in policy);
  const label = providerTurnSafetyText({ buffering: policy.buffering }, "model/safetyBuffering/updated")!;
  assert.match(label, /安全ポリシーの確認/); assert.match(label, /モデルからの情報/);
  assert.equal(policy.buffering.reasons[0], "policy-check");
  for (const raw of [{ ...buffering(), showBufferingUi: "true" }, { ...buffering(), reasons: Array(33).fill("many") },
    { ...buffering(), fasterModel: "bad\nmodel" }, { ...buffering(), threadId: null }, { ...buffering(), reasons: [1] }])
    assert.throws(() => parseProviderSafetyNotice("model/safetyBuffering/updated", raw));
});

test("pending safety binds the confirmed turn, deduplicates, copies values and never selects the suggested model", async () => {
  const raw = buffering();
  const f = await fixture(emit => { emit("model/verification", verification()); emit("model/safetyBuffering/updated", raw); raw.reasons[0] = "mutated pending caller"; });
  try {
    const id = await f.client.startTurn("explicit owned fixture", null), before = f.client.getObservation(id)!;
    assert.equal(before.status, "inProgress"); assert.equal(before.safety?.buffering?.reasons[0], "追加確認");
    assert.equal(f.notices.length, 2); assert.equal(f.client.currentThread?.resolvedModel, model);
    assert.equal(f.client.dispatchBlocked, false); assert.equal(f.client.activeTurn, id);
    (before.safety!.buffering!.reasons as string[])[0] = "changed returned copy";
    assert.equal(f.client.getObservation(id)?.safety?.buffering?.reasons[0], "追加確認");
    f.emit("model/safetyBuffering/updated", buffering()); assert.equal(f.notices.length, 2);
    f.complete(); const terminal = await f.client.waitForTurn(id, 1000);
    f.emit("model/safetyBuffering/updated", { ...buffering(), reasons: ["late changed"], showBufferingUi: false });
    assert.deepEqual(f.client.getObservation(id), terminal); assert.equal(f.client.activeTurn, null);
    assert.equal(f.client.dispatchBlocked, false); assert.equal((await f.client.waitForTurnOperations(id, 1000)).status, "completed");
    assert.equal(f.methods.filter(method => method === "turn/start").length, 1);
  } finally { f.client.close(); }
});

test("an invalid active safety notice rejects its waiter and blocks reuse without new provider requests", async () => {
  const f = await fixture();
  try {
    const id = await f.client.startTurn("explicit owned fixture", null), waiter = f.client.waitForTurn(id, 1000), count = f.methods.length;
    f.emit("model/verification", { ...verification(), verifications: ["unknown"] });
    await assert.rejects(waiter, /reconciliation/); assert.equal(f.client.dispatchBlocked, true);
    f.complete(); await assert.rejects(f.client.waitForTurn(id, 1000), /reconciliation/);
    await assert.rejects(f.client.waitForTurnOperations(id, 1000));
    await assert.rejects(f.client.startTurn("must not replay", null)); assert.equal(f.methods.length, count);
    assert.deepEqual(f.notices.filter(notice => notice.method.startsWith("model/")), []);
  } finally { f.client.close(); }
});

test("foreign thread safety cannot alter the selected turn and wrong same-thread turn poisons it", async () => {
  const f = await fixture();
  try {
    const id = await f.client.startTurn("explicit owned fixture", null), before = f.client.getObservation(id);
    f.emit("model/verification", { ...verification(), threadId: "foreign" });
    assert.deepEqual(f.client.getObservation(id), before); assert.equal(f.client.dispatchBlocked, false);
    f.emit("model/verification", { ...verification(), turnId: "foreign" });
    assert.equal(f.client.dispatchBlocked, true); assert.equal(f.notices.length, 0);
  } finally { f.client.close(); }
});

test("queued unknown turn cannot be substituted by a successful turn response", async () => {
  const f = await fixture(emit => emit("model/verification", { ...verification(), turnId: "foreign" }));
  try { await assert.rejects(f.client.startTurn("explicit owned fixture", null), /differs/); assert.equal(f.client.dispatchBlocked, true); assert.deepEqual(f.notices, []); }
  finally { f.client.close(); }
});

test("safety emitted before an early final frame survives exact response binding without reopening the terminal turn", async () => {
  const f = await fixture(emit => {
    emit("model/verification", verification());
    emit("model/safetyBuffering/updated", buffering());
    emit("item/completed", { threadId: thread, turnId: turn, item: { type: "agentMessage", phase: "final_answer", text: "early owned answer" } });
    emit("turn/completed", { threadId: thread, turn: { id: turn, status: "completed" } });
  });
  try {
    const id = await f.client.startTurn("explicit owned fixture", null), observed = await f.client.waitForTurn(id, 1000);
    assert.equal(observed.status, "completed"); assert.equal(observed.safety?.verifications?.[0], "trustedAccessForCyber");
    assert.equal(observed.safety?.buffering?.model, model); assert.equal(f.client.activeTurn, null); assert.equal(f.client.dispatchBlocked, false);
    assert.equal(f.notices.filter(notice => notice.method.startsWith("model/")).length, 2);
    f.emit("model/verification", { ...verification(), verifications: [] });
    assert.deepEqual(f.client.getObservation(id), observed);
  } finally { f.client.close(); }
});

test("pending safety budgets and a different reported model cannot grant continuation", async () => {
  const oversized = await fixture(emit => emit("model/verification", { ...verification(), verifications: Array(33).fill("trustedAccessForCyber") }));
  try { await assert.rejects(oversized.client.startTurn("explicit bounded verification fixture", null)); assert.equal(oversized.client.dispatchBlocked, true); assert.deepEqual(oversized.notices, []); }
  finally { oversized.client.close(); }
  const many = await fixture(emit => { for (let i = 0; i < 129; i++) emit("model/verification", verification()); });
  try { await assert.rejects(many.client.startTurn("explicit bounded fixture", null)); assert.equal(many.client.dispatchBlocked, true); assert.deepEqual(many.notices, []); }
  finally { many.client.close(); }
  const mismatch = await fixture(emit => emit("model/safetyBuffering/updated", { ...buffering(), model: "foreign-model" }));
  try { await assert.rejects(mismatch.client.startTurn("explicit model mismatch fixture", null)); assert.equal(mismatch.client.currentThread?.resolvedModel, model); assert.equal(mismatch.client.dispatchBlocked, true); }
  finally { mismatch.client.close(); }
});

test("a failed safety display observer cannot invalidate an otherwise confirmed turn", async () => {
  const f = await fixture(undefined, true);
  try {
    const id = await f.client.startTurn("explicit owned observer fixture", null);
    f.emit("model/verification", verification()); assert.equal(f.client.dispatchBlocked, false);
    f.complete(); assert.equal((await f.client.waitForTurn(id, 1000)).status, "completed");
    assert.equal(f.notices.filter(notice => notice.method.startsWith("model/")).length, 1);
    assert.equal(f.client.getObservation(id)?.safety?.verifications?.[0], "trustedAccessForCyber");
  } finally { f.client.close(); }
});

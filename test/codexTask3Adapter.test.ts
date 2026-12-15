import assert from "node:assert/strict";
import { test } from "node:test";
import { CodexTask3Adapter } from "../src/server/orchestration/codexTask3Adapter.ts";
import { encodeTask3NativeStep } from "../src/server/orchestration/task3NativePolicy.ts";
import { task3NativePolicyFixture as fixture, nativePolicyNow as now, nativePolicyPrompt as prompt } from "./helpers/task3NativePolicyFixture.ts";

function setup(options: Parameters<typeof fixture>[0] = {}) {
  const f = fixture({ parameters: { effort: "high" }, ...options });
  const encoded = encodeTask3NativeStep(f.config, f.request, prompt, now + 300_000, now);
  const calls: { method: string; params: unknown }[] = [];
  const policy = encoded.policy;
  const response: Record<string, unknown> = { thread: { id: "native-thread" }, model: policy.model, modelProvider: policy.providerId,
    cwd: policy.cwd, approvalPolicy: "on-request", approvalsReviewer: "user", reasoningEffort: policy.parameters.effort ?? null,
    sandbox: policy.filesystem === "read-only" ? { type: "readOnly", networkAccess: policy.network === "allowed" } :
      { type: "workspaceWrite", writableRoots: [], networkAccess: policy.network === "allowed", excludeTmpdirEnvVar: true, excludeSlashTmp: true } };
  let clock = now, reject: string | null = null, reply: unknown = { turn: { id: "native-turn" } };
  const adapter = new CodexTask3Adapter({ request: async (method, params) => {
    calls.push({ method, params }); if (reject === method) throw Error("lost acknowledgement");
    return method === "thread/start" ? response : reply;
  } }, f.config, f.request, prompt, now + 300_000, () => clock);
  const nativeObservation = { threadId: "native-thread", accountRef: policy.accountRef, policySha256: encoded.policySha256,
    filesystem: policy.filesystem, network: policy.network, tools: policy.tools };
  const observe = () => adapter.observeThread(nativeObservation);
  return { f, encoded, calls, response, adapter, observe, nativeObservation, advance: () => { clock += 300_000; },
    reject: (method: string) => { reject = method; }, reply: (value: unknown) => { reply = value; } };
}

test("Task3 adapter sends the full approved codec once, retaining arbitrary roles and parameters", async () => {
  const s = setup(), before = JSON.stringify(s.f);
  assert.equal(await s.adapter.startThread(), "native-thread");
  assert.deepEqual(s.calls[0], { method: "thread/start", params: s.encoded.threadParameters });
  const observed = s.observe(); assert.equal(observed.diagnosticOnly, true);
  assert.equal(observed.requestSha256, s.encoded.policy.requestSha256); assert.ok(Object.isFrozen(observed));
  assert.equal(await s.adapter.startTurn(), "native-turn");
  assert.deepEqual(s.calls[1], { method: "turn/start", params: { threadId: "native-thread", ...s.encoded.turnInput } });
  await assert.rejects(s.adapter.startThread(), /already attempted/);
  await assert.rejects(s.adapter.startTurn(), /already attempted/);
  assert.equal(s.calls.length, 2); assert.equal(JSON.stringify(s.f), before);
});

test("Task3 requires independently observed account and native policy before any turn", async () => {
  const s = setup(); await s.adapter.startThread();
  await assert.rejects(s.adapter.startTurn(), /unobserved/);
  for (const value of [
    { ...s.nativeObservation, accountRef: "account-" + "f".repeat(64) },
    { ...s.nativeObservation, threadId: "foreign-native-thread" },
    { ...s.nativeObservation, policySha256: "f".repeat(64) },
    { ...s.nativeObservation, filesystem: "read-only" as const },
    { ...s.nativeObservation, network: "allowed" as const },
    { ...s.nativeObservation, tools: [] },
  ]) { assert.throws(() => s.adapter.observeThread(value), /differs/); await assert.rejects(s.adapter.startTurn(), /unobserved/); }
  s.observe();
  assert.throws(() => s.adapter.observeThread({ ...s.nativeObservation, accountRef: "foreign" }), /differs/);
  await assert.rejects(s.adapter.startTurn(), /unobserved/);
  s.observe(); await s.adapter.startTurn(); assert.equal(s.calls.length, 2);
});

test("Task3 rejects every observed setting mismatch before sending a model turn", async () => {
  for (const [field, value] of Object.entries({ model: "other", modelProvider: "other", cwd: "D:\\foreign", approvalPolicy: "never",
    approvalsReviewer: "auto_review", reasoningEffort: "low", thread: { id: "bad\nidentity" },
    sandbox: { type: "dangerFullAccess" } })) {
    const s = setup(); s.response[field] = value;
    await assert.rejects(s.adapter.startThread(), /differ/); await assert.rejects(s.adapter.startTurn()); assert.equal(s.calls.length, 1, field);
  }
  for (const patch of [{ writableRoots: ["D:\\foreign"] }, { networkAccess: true }, { excludeTmpdirEnvVar: false },
    { excludeSlashTmp: false }, { extraAuthority: true }]) {
    const s = setup(); Object.assign(s.response.sandbox!, patch);
    await assert.rejects(s.adapter.startThread(), /sandbox/); assert.equal(s.calls.length, 1);
  }
});

test("Task3 read-only, text-only and network policies retain their exact sandbox and effort", async () => {
  for (const options of [{ access: "read-only" as const }, { access: "read-only" as const, policy: { network: "allowed" as const, tools: [] }, parameters: {}, definitions: [] }]) {
    const s = setup(options); await s.adapter.startThread(); s.observe(); await s.adapter.startTurn();
    assert.equal((s.calls[0]!.params as { sandbox: string }).sandbox, "read-only");
    assert.deepEqual(s.calls[1]!.params, { threadId: "native-thread", ...s.encoded.turnInput });
  }
});

test("Task3 native deny-path compatibility projection cannot substitute for effective read-only observation", async () => {
  const s = setup({ access: "read-only" });
  s.response.sandbox = { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true };
  await s.adapter.startThread();
  await assert.rejects(s.adapter.startTurn(), /unobserved/);
  assert.throws(() => s.adapter.observeThread({ ...s.nativeObservation, filesystem: "workspace-write" }), /differs/);
  s.observe(); await s.adapter.startTurn(); assert.equal(s.calls.length, 2);
});

test("Task3 lost thread/turn acknowledgements and malformed turn identity never resend", async () => {
  const thread = setup(); thread.reject("thread/start"); await assert.rejects(thread.adapter.startThread());
  await assert.rejects(thread.adapter.startThread()); assert.equal(thread.calls.length, 1);
  const turn = setup(); await turn.adapter.startThread(); turn.observe(); turn.reject("turn/start");
  await assert.rejects(turn.adapter.startTurn()); await assert.rejects(turn.adapter.startTurn()); assert.equal(turn.calls.length, 2);
  for (const value of [null, {}, { turn: { id: "" } }, { turn: { id: "bad\nidentity" } }]) {
    const s = setup(); await s.adapter.startThread(); s.observe(); s.reply(value);
    await assert.rejects(s.adapter.startTurn(), /identity/); await assert.rejects(s.adapter.startTurn()); assert.equal(s.calls.length, 2);
  }
});

test("Task3 expires before each dispatch and concurrent calls cannot duplicate requests", async () => {
  const s = setup(); const opening = s.adapter.startThread();
  await assert.rejects(s.adapter.startThread(), /already attempted/); await opening; s.observe();
  const sending = s.adapter.startTurn(); await assert.rejects(s.adapter.startTurn(), /already attempted/); await sending;
  assert.equal(s.calls.length, 2);
  const before = setup(); before.advance(); await assert.rejects(before.adapter.startThread(), /deadline/); assert.equal(before.calls.length, 0);
  const between = setup(); await between.adapter.startThread(); between.observe(); between.advance();
  await assert.rejects(between.adapter.startTurn(), /deadline/); assert.equal(between.calls.length, 1);
});

test("Task3 unsupported routes reject at construction without allocating a transport request", () => {
  const f = fixture({ adapterVersion: "negi-codex-adapter.1" }); let requests = 0;
  assert.throws(() => new CodexTask3Adapter({ request: async () => { requests++; } }, f.config, f.request, prompt, now + 1, () => now), /unsupported/);
  assert.equal(requests, 0);
});

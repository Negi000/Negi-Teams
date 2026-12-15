import assert from "node:assert/strict";
import test from "node:test";
import { PassThrough } from "node:stream";
import { CodexAppServerClient, type CodexThreadIdentity } from "../src/server/master/appServerClient.ts";
import { CodexTaskAdapter, codexTaskInvocationOptions } from "../src/server/orchestration/codexTaskAdapter.ts";
import { createProviderInvocation, createProviderTurnInvocation } from "../src/server/orchestration/providerInvocation.ts";
import { typedInvocationFixture, invocationPrompt, rehashInvocationValue } from "./helpers/providerInvocationFixture.ts";
import { sourcedAssignmentFixture } from "./helpers/sourcedExecutionAssignmentFixture.ts";

async function protocolFixture(f: ReturnType<typeof typedInvocationFixture>, observedEffort?: string | null,
  mutate?: (response: Record<string, unknown>) => void, loseAck?: "thread/start" | "turn/start") {
  const readable = new PassThrough(), writable = new PassThrough(), messages: Record<string, unknown>[] = [];
  let buffer = "";
  writable.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8"); let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const request = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1); messages.push(request);
      if (request.id === undefined || !request.method || request.method === loseAck) continue;
      let result: unknown;
      switch (request.method) {
        case "initialize": result = { userAgent: "fixture", codexHome: "fixture", platformFamily: "windows", platformOs: "windows" }; break;
        case "model/list": result = { data: [{ model: f.profile.model, inputModalities: ["text"], supportedReasoningEfforts:
          f.parameterSchema.definitions.flatMap(definition => definition.kind === "enum" && definition.name === "effort" ?
            definition.choices.map(reasoningEffort => ({ reasoningEffort, description: "fixture" })) : []) }], nextCursor: null }; break;
        case "thread/start": {
          const response: Record<string, unknown> = { cwd: f.request.cwd, model: f.profile.model, modelProvider: "openai",
            approvalPolicy: "on-request", approvalsReviewer: "user", sandbox: { type: "workspaceWrite", networkAccess: false,
              excludeTmpdirEnvVar: true, excludeSlashTmp: true, writableRoots: [f.request.cwd] },
            thread: { id: "thread-one", model: f.profile.model, modelProvider: "openai", cwd: f.request.cwd, ephemeral: false, turns: [] } };
          if (observedEffort !== undefined) { response.reasoningEffort = observedEffort; (response.thread as Record<string, unknown>).reasoningEffort = observedEffort; }
          mutate?.(response); result = response; break;
        }
        case "turn/start": result = { turn: { id: "turn-one", status: "inProgress" } }; break;
        default: throw Error("Unexpected fixture RPC: " + request.method);
      }
      readable.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\n");
    }
  });
  const client = new CodexAppServerClient(readable, writable, { transportTimeoutMs: 5000 });
  await client.initialize(); await client.discoverModels();
  return { client, messages, adapter: new CodexTaskAdapter(client) };
}
const params = (messages: Record<string, unknown>[], method: string) => messages.find(message => message.method === method)!.params as Record<string, unknown>;
test("complete settings source remains fixed through adapter thread and turn observation", async () => {
  const f = sourcedAssignmentFixture(), { hash: ignored, schema: ignoredSchema, parameterSchema: ignoredSchemaProjection,
    parameters: ignoredParameterProjection, ...scope } = f.request;
  const request = createProviderInvocation({ ...scope, binding: f.sourced }), p = await protocolFixture({ ...f, request });
  const original = structuredClone(request.binding);
  try {
    const thread = await p.adapter.startThread(request), observation = p.adapter.observeThread(f.profile.accountRef);
    assert.equal(observation.scope.bindingHash, f.sourced.hash); assert.equal(observation.requestHash, request.hash);
    assert.equal(await p.adapter.startTurn(createProviderTurnInvocation(request, thread.threadId), invocationPrompt), "turn-one");
    assert.equal(params(p.messages, "thread/start").model, f.profile.model);
    assert.equal(params(p.messages, "turn/start").threadId, thread.threadId);
    assert.deepEqual(request.binding, original);
    assert.deepEqual((request.binding as typeof f.sourced).settingsSource, f.source);
    assert.equal(p.messages.filter(message => message.method === "thread/start").length, 1);
    assert.equal(p.messages.filter(message => message.method === "turn/start").length, 1);
  } finally { p.client.close(); }
});
test("typed arbitrary role and model reach real client RPC with explicit settings and independent observation", async () => {
  const f = typedInvocationFixture({ parameters: { effort: "high" } }), p = await protocolFixture(f, "high");
  try {
    const thread = await p.adapter.startThread(f.request), observation = p.adapter.observeThread(f.profile.accountRef);
    assert.equal(observation.scope.roleId, "document-author"); assert.equal(observation.scope.stepId, "edit-document");
    assert.equal(observation.scope.profileHash, f.profile.hash); assert.equal(observation.scope.attemptId, f.request.attemptId);
    assert.deepEqual(observation.parameters.values.effort, { state: "reported", value: "high" });
    assert.equal(await p.adapter.startTurn(createProviderTurnInvocation(f.request, thread.threadId), invocationPrompt), "turn-one");
    const threadParams = params(p.messages, "thread/start"), turnParams = params(p.messages, "turn/start");
    assert.equal(threadParams.model, "provider-model-tomorrow"); assert.equal(threadParams.cwd, f.request.cwd);
    assert.equal((threadParams.config as Record<string, unknown>).model_reasoning_effort, "high");
    assert.equal(turnParams.effort, "high"); assert.equal(turnParams.threadId, thread.threadId);
    await assert.rejects(p.adapter.startTurn(createProviderTurnInvocation(f.request, thread.threadId), invocationPrompt), /already attempted/);
    assert.equal(p.messages.filter(message => message.method === "turn/start").length, 1);
  } finally { p.client.close(); }
});
test("optional effort is omitted from both RPCs and observed values never become requested defaults", async () => {
  for (const effort of [undefined, null, "low"]) {
    const f = typedInvocationFixture(), p = await protocolFixture(f, effort);
    try {
      const thread = await p.adapter.startThread(f.request), observed = p.adapter.observeThread(f.profile.accountRef);
      assert.deepEqual(observed.parameters.values.effort, effort === "low" ? { state: "reported", value: "low" } :
        { state: "unreported", reason: "provider-value-not-reported" });
      await p.adapter.startTurn(createProviderTurnInvocation(f.request, thread.threadId), invocationPrompt);
      assert.equal(Object.hasOwn(params(p.messages, "thread/start").config as Record<string, unknown>, "model_reasoning_effort"), false);
      assert.equal(Object.hasOwn(params(p.messages, "turn/start"), "effort"), false); assert.deepEqual(f.request.parameters, {});
    } finally { p.client.close(); }
  }
});
test("no-effort schema sends neither field and unexpected provider effort stops before a turn", async () => {
  for (const actual of [undefined, "low"]) {
    const f = typedInvocationFixture({ definitions: [] }), p = await protocolFixture(f, actual);
    try {
      if (actual === "low") {
        await assert.rejects(p.adapter.startThread(f.request), /unexpected effort|different effective settings/);
        await assert.rejects(p.adapter.startTurn(createProviderTurnInvocation(f.request, "thread-one"), invocationPrompt), /unavailable/);
        assert.equal(p.messages.filter(message => message.method === "turn/start").length, 0);
      } else {
        await p.adapter.startThread(f.request); assert.deepEqual(p.adapter.observeThread(f.profile.accountRef).parameters.values, {});
        await p.adapter.startTurn(createProviderTurnInvocation(f.request, "thread-one"), invocationPrompt);
        assert.equal(Object.hasOwn(params(p.messages, "turn/start"), "effort"), false);
      }
      assert.equal(Object.hasOwn(params(p.messages, "thread/start").config as Record<string, unknown>, "model_reasoning_effort"), false);
    } finally { p.client.close(); }
  }
});
test("unsupported parameter codecs, provider routes and policies are refused before provider IO", async () => {
  const cases = [typedInvocationFixture({ definitions: [{ name: "temperature", kind: "number", required: false, minimum: 0, maximum: 1 }] }),
    typedInvocationFixture({ definitions: [{ name: "effort", kind: "boolean", required: false }] }),
    typedInvocationFixture({ providerId: "provider-next" }), typedInvocationFixture({ adapterVersion: "adapter-next" }),
    typedInvocationFixture({ policy: { network: "allowed" } }), typedInvocationFixture({ policy: { tools: ["terminal"] } }),
    typedInvocationFixture({ policy: { version: 2 } }), typedInvocationFixture({ access: "read-only" })];
  for (const f of cases) {
    let calls = 0; const adapter = new CodexTaskAdapter({ startThread: async () => { calls++; throw Error("must not call"); },
      startTurn: async () => { calls++; throw Error("must not call"); } });
    assert.throws(() => codexTaskInvocationOptions(f.request), /unsupported; no fallback/);
    await assert.rejects(adapter.startThread(f.request), /unsupported; no fallback/); assert.equal(calls, 0);
  }
});
test("missing or changed explicit provider settings and changed route prevent dispatch without another thread attempt", async () => {
  for (const actual of [undefined, null, "low", "high"]) {
    const f = typedInvocationFixture({ parameters: { effort: "high" } });
    const p = await protocolFixture(f, actual, actual === "high" ? response => { response.model = "rerouted-model"; } : undefined);
    try {
      await assert.rejects(p.adapter.startThread(f.request), /effective settings|route differs/);
      await assert.rejects(p.adapter.startThread(f.request), /already attempted/);
      await assert.rejects(p.adapter.startTurn(createProviderTurnInvocation(f.request, "thread-one"), invocationPrompt), /unavailable/);
      assert.equal(p.messages.filter(message => message.method === "thread/start").length, 1);
      assert.equal(p.messages.filter(message => message.method === "turn/start").length, 0);
    } finally { p.client.close(); }
  }
});
test("fresh account observation and exact prompt, parent, thread and attempt are required before a turn", async () => {
  const f = typedInvocationFixture(), p = await protocolFixture(f, "low");
  try {
    await p.adapter.startThread(f.request); const turn = createProviderTurnInvocation(f.request, "thread-one");
    await assert.rejects(p.adapter.startTurn(turn, invocationPrompt), /unavailable/);
    p.adapter.observeThread(f.profile.accountRef);
    assert.throws(() => p.adapter.observeThread("account-" + "b".repeat(64)), /account differs/);
    await assert.rejects(p.adapter.startTurn(turn, invocationPrompt), /unavailable/);
    p.adapter.observeThread(f.profile.accountRef);
    for (const request of [createProviderTurnInvocation(f.request, "thread-other"),
      rehashInvocationValue({ ...turn, operation: { kind: "turn-start" as const, threadId: "thread-one", parentRequestHash: "9".repeat(64) } }),
      rehashInvocationValue({ ...turn, attemptId: "attempt-other" })])
      await assert.rejects(p.adapter.startTurn(request, invocationPrompt), /parent or thread|scope differs/);
    await assert.rejects(p.adapter.startTurn(turn, "changed prompt"), /prompt differs/);
    assert.equal(p.messages.filter(message => message.method === "turn/start").length, 0);
    await p.adapter.startTurn(turn, invocationPrompt);
  } finally { p.client.close(); }
});
test("thread and turn ACK loss hold the attempt and never resend concurrent or later calls", async () => {
  for (const operation of ["thread/start", "turn/start"] as const) {
    const f = typedInvocationFixture(), p = await protocolFixture(f, undefined, undefined, operation);
    try {
      if (operation === "turn/start") { await p.adapter.startThread(f.request); p.adapter.observeThread(f.profile.accountRef); }
      const turn = createProviderTurnInvocation(f.request, "thread-one"), start = () => operation === "thread/start" ?
        p.adapter.startThread(f.request) : p.adapter.startTurn(turn, invocationPrompt);
      const first = start(); const rejected = assert.rejects(first, /ACK lost/);
      await assert.rejects(start(), /already attempted/);
      p.client.close(Error("ACK lost")); await rejected;
      await assert.rejects(start(), /already attempted/);
      assert.equal(p.messages.filter(message => message.method === operation).length, 1);
    } finally { p.client.close(); }
  }
});
test("injected clients cannot return an invalid thread identity or bypass adapter observation checks", async () => {
  const f = typedInvocationFixture({ parameters: { effort: "high" } });
  for (const change of [{ threadId: 42 }, { requestedModel: "other" }, { observedEffort: null }]) {
    let calls = 0; const adapter = new CodexTaskAdapter({ startThread: async () => ({ threadId: "thread-one", requestedModel: f.profile.model,
      resolvedModel: f.profile.model, modelProvider: "openai", rerouted: false, observedEffort: "high", ...change } as CodexThreadIdentity),
    startTurn: async () => { calls++; return "turn-one"; } });
    await assert.rejects(adapter.startThread(f.request), /identity or route|not observed/);
    await assert.rejects(adapter.startTurn(createProviderTurnInvocation(f.request, "thread-one"), invocationPrompt), /unavailable/); assert.equal(calls, 0);
  }
});

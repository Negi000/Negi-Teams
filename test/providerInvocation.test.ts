import assert from "node:assert/strict";
import test from "node:test";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import type { TaskExecutionReceipt } from "../src/server/orchestration/humanReviewProof.ts";
import { createProviderInvocation, parseProviderInvocation, createProviderTurnInvocation, createProviderThreadObservation,
  parseProviderThreadObservation, legacyProviderInvocationDispatch, assertLegacyProviderInvocationEvidence,
  type ProviderInvocation, type ProviderThreadObservation } from "../src/server/orchestration/providerInvocation.ts";
import { typedInvocationFixture, legacyInvocationFixture, rehashInvocationValue } from "./helpers/providerInvocationFixture.ts";

const settings = (request: ProviderInvocation, effort: string | null = "high") => {
  const f = request.binding.schema === "negi-finalized-run-binding/1" ? request.binding.roles.implementer.profile : request.binding.roles[0].binding.profile;
  return { threadId: "thread-one", providerId: f.providerId, model: f.model, accountRef: f.accountRef,
    parameters: { schema: "negi-parameter-observation/1" as const, values: {
      effort: effort === null ? { state: "unreported" as const, reason: "provider-value-not-reported" } : { state: "reported" as const, value: effort }
    } } };
};
test("invocation fixes arbitrary role, step, model and full input versions without reading current defaults", () => {
  const f = typedInvocationFixture({ parameters: { effort: "high" } }), bytes = JSON.stringify(f.request);
  assert.deepEqual(parseProviderInvocation(JSON.parse(bytes)), f.request);
  assert.equal(f.request.roleId, "document-author"); assert.equal(f.request.stepId, "edit-document");
  const next = typedInvocationFixture({ parameters: { effort: "low" } }); assert.notEqual(f.request.hash, next.request.hash);
  f.profile.parameters.effort = "low"; assert.equal(JSON.stringify(f.request), bytes);
  const turn = createProviderTurnInvocation(f.request, "thread-one");
  assert.deepEqual(turn.operation, { kind: "turn-start", threadId: "thread-one", parentRequestHash: f.request.hash });
  assert.deepEqual(turn.parameters, { effort: "high" }); assert.deepEqual(turn.binding, f.request.binding);
  assert.throws(() => createProviderTurnInvocation(turn, "thread-other"), /parent must/);
  const { schema: ignored, hash: ignoredHash, parameterSchema: ignoredSchema, parameters: ignoredParameters, ...input } = f.request;
  for (const change of [{ roleId: "implementer" }, { stepId: null }, { stepId: "other" }, { cwd: "relative" }])
    assert.throws(() => createProviderInvocation({ ...input, ...change }), /step or role|absolute checkout/);
});
test("request parsers refuse future schemas, changed pins and independent parameter projections even with a recomputed hash", () => {
  const { request } = typedInvocationFixture({ parameters: { effort: "high" } });
  for (const change of [{ schema: "negi-provider-invocation/9" }, { configSha256: "9".repeat(64) },
    { parameters: { effort: "low" } }, { parameterSchema: { ...request.parameterSchema, version: 2 } },
    { binding: { ...request.binding, schema: "negi-execution-assignment/9" } }])
    assert.throws(() => parseProviderInvocation({ ...request, ...change }), /held|differs/);
  assert.throws(() => parseProviderInvocation(rehashInvocationValue({ ...request, parameters: { effort: "low" } })), /projection differs/);
});
test("observed optional values stay independent while explicit values require a matching provider report", () => {
  const optional = typedInvocationFixture().request;
  assert.deepEqual(optional.parameters, {});
  const actual = createProviderThreadObservation(optional, settings(optional, "low"));
  assert.deepEqual(actual.parameters.values.effort, { state: "reported", value: "low" });
  assert.deepEqual(createProviderThreadObservation(optional, settings(optional, null)).parameters.values.effort,
    { state: "unreported", reason: "provider-value-not-reported" });
  const explicit = typedInvocationFixture({ parameters: { effort: "high" } }).request;
  for (const value of [null, "low"]) assert.throws(() => createProviderThreadObservation(explicit, settings(explicit, value)), /not observed or differs/);
  for (const change of [{ model: "other" }, { providerId: "other" }, { accountRef: "account-other" }])
    assert.throws(() => createProviderThreadObservation(explicit, { ...settings(explicit), ...change }), /route or account differs/);
});
test("thread observations cannot cross requests, attempts, roles or thread operation boundaries", () => {
  const { request } = typedInvocationFixture(), observed = createProviderThreadObservation(request, settings(request));
  assert.deepEqual(parseProviderThreadObservation(observed, request), observed);
  for (const change of [{ scope: { ...observed.scope, attemptId: "other" } }, { requestHash: "9".repeat(64) },
    { source: "request" }, { threadId: "other" }])
    assert.throws(() => parseProviderThreadObservation({ ...observed, ...change }, request), /held|differs/);
  assert.throws(() => parseProviderThreadObservation(rehashInvocationValue({ ...observed, scope: { ...observed.scope, roleId: "other" } }), request), /scope or hash differs/);
  assert.throws(() => createProviderThreadObservation(createProviderTurnInvocation(request, "thread-one"), settings(request)), /thread observation/);
});
test("invocation inputs reject accessor hooks, sparse data and excess budgets before normalization", () => {
  const { request } = typedInvocationFixture(); let hooks = 0;
  const getter = { ...request }; Object.defineProperty(getter, "binding", { enumerable: true, get: () => { hooks++; return request.binding; } });
  assert.throws(() => parseProviderInvocation(getter)); assert.equal(hooks, 0);
  assert.throws(() => parseProviderInvocation(Object.assign(Object.create({ inherited: true }), request)), /plain/);
  const sparse = structuredClone(request); sparse.parameterSchema.definitions = new Array(1);
  assert.throws(() => parseProviderInvocation(sparse));
  assert.throws(() => parseProviderInvocation({ ...request, intentId: "x".repeat(1_048_577) }), /capacity exceeded/);
});
test("legacy projection and receipt comparisons preserve old dispatch bytes and refuse foreign scope or typed proof borrowing", () => {
  const { request, profile } = legacyInvocationFixture(), dispatch = legacyProviderInvocationDispatch(request);
  assert.deepEqual(dispatch.thread.task, { providerId: "openai", effort: "high" });
  assert.equal(dispatch.bindingHash, request.binding.hash); assert.equal(dispatch.turn.promptSha256, request.promptSha256);
  const observed = createProviderThreadObservation(request, settings(request));
  const receipt = (action: TaskExecutionReceipt["action"], data: unknown) => ({ runId: request.binding.runId,
    configSha256: request.configSha256, bindingHash: request.binding.hash, attemptId: request.attemptId, intentId: request.intentId,
    action, data } as TaskExecutionReceipt); // Content comparison only; authentication is tested with the real proof store in runner tests.
  const receipts = { request: receipt("request", { requestSha256: canonicalTaskBindingHash(dispatch),
    permissionPolicySha256: request.binding.schema === "negi-finalized-run-binding/1" ? request.binding.permissionPolicy.sha256 : "" }), thread: receipt("thread", { threadId: observed.threadId }),
    settings: receipt("settings", { providerId: profile.providerId, model: profile.model, effort: "high", accountRef: profile.accountRef }) };
  assert.doesNotThrow(() => assertLegacyProviderInvocationEvidence(request, observed, receipts));
  for (const change of [{ attemptId: "other" }, { action: "settings" as const }, { data: { threadId: "other" } }])
    assert.throws(() => assertLegacyProviderInvocationEvidence(request, observed, { ...receipts, thread: { ...receipts.thread, ...change } }), /scope differs|thread proof differs/);
  assert.throws(() => assertLegacyProviderInvocationEvidence(request, observed, { ...receipts,
    settings: { ...receipts.settings, data: { ...receipts.settings.data, effort: "low" } } }), /settings proof differs/);
  const typed = typedInvocationFixture().request, typedObserved = createProviderThreadObservation(typed, settings(typed));
  assert.throws(() => legacyProviderInvocationDispatch(typed), /cannot borrow/);
  assert.throws(() => assertLegacyProviderInvocationEvidence(typed, typedObserved, receipts), /cannot borrow/);
  assert.throws(() => assertLegacyProviderInvocationEvidence(request, typedObserved as ProviderThreadObservation, receipts), /differs/);
});

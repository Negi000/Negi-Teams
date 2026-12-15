import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { canonicalTaskBindingHash as hash } from "../src/server/orchestration/taskModelBinding.ts";
import { assertTask3NativeConfiguration, encodeTask3NativeStep, projectTask3NativeTools } from "../src/server/orchestration/task3NativePolicy.ts";
import { Task3Authoring } from "../src/server/orchestration/task3Authoring.ts";
import { task3StepRequest, type Task3StepOutcome } from "../src/server/orchestration/task3Workflow.ts";
import { task3NativePolicyFixture as fixture, nativePolicyNow as now, nativePolicyPrompt as prompt } from "./helpers/task3NativePolicyFixture.ts";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";

const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
function encode(f: ReturnType<typeof fixture>, deadline = now + 300_000) { return encodeTask3NativeStep(f.config, f.request, prompt, deadline, now); }

test("native /3 data pins arbitrary role/step, complete profile/account/policy and UTF8 instruction/prompt hashes", () => {
  const f = fixture({ parameters: { effort: "high" } }), before = JSON.stringify(f), result = encode(f);
  assert.equal(f.request.role.id, "document-author"); assert.equal(result.policy.roleId, f.request.role.id);
  assert.equal(result.policy.stepId, "edit-document"); assert.equal(result.policy.roleDefinitionHash, f.request.role.hash);
  assert.equal(result.policy.profileHash, f.profile.hash); assert.equal(result.policy.bindingHash, f.request.binding.hash);
  assert.equal(result.policy.accountRef, f.profile.accountRef); assert.equal(result.policy.policyHash, f.request.policy.hash);
  assert.equal(result.policy.requestSha256, hash(f.request)); assert.equal(result.policy.instructionsSha256, digest(f.request.role.instructions));
  assert.equal(result.policy.promptSha256, digest(prompt)); assert.equal(result.policySha256, digest(result.policyJson));
  assert.deepEqual(JSON.parse(result.policyJson), result.policy); assert.equal(JSON.stringify(f), before);
  assert.equal(result.threadParameters.model, f.profile.model); assert.equal(result.threadParameters.config.model_reasoning_effort, "high");
  assert.equal(result.threadParameters.baseInstructions, f.role.instructions); assert.equal(result.turnInput.input[0].text, prompt);
  assert.equal(result.turnInput.effort, "high"); assert.ok(Object.isFrozen(result.policy.parameters));
});

test("read-only role narrows a broader project policy; native tool ceiling and network are explicit", () => {
  const read = encode(fixture({ access: "read-only" }));
  assert.equal(read.policy.filesystem, "read-only"); assert.equal(read.threadParameters.sandbox, "read-only");
  assert.deepEqual(read.policy.tools, ["exec_command", "view_image", "write_stdin"]);
  assert.equal(read.threadParameters.config.sandbox_workspace_write.network_access, false);
  const write = encode(fixture({ policy: { network: "allowed" } }));
  assert.equal(write.policy.filesystem, "workspace-write"); assert.equal(write.policy.network, "allowed");
  assert.deepEqual(write.policy.tools, ["apply_patch", "exec_command", "view_image", "write_stdin"]);
  assert.equal(write.threadParameters.config.sandbox_workspace_write.network_access, true);
  const textOnly = encode(fixture({ access: "read-only", definitions: [], parameters: {}, policy: { tools: [] } }));
  assert.deepEqual(textOnly.policy.tools, []); assert.deepEqual(textOnly.policy.parameters, {});
  assert.equal(Object.hasOwn(textOnly.threadParameters.config, "model_reasoning_effort"), false);
  assert.equal(Object.hasOwn(textOnly.turnInput, "effort"), false);
  assert.deepEqual(encode(fixture({ access: "read-only", policy: { tools: ["view_image"] } })).policy.tools, ["view_image"]);
});

test("unsupported adapter/provider/parameter/tool routes reject without a legacy fallback", () => {
  for (const options of [
    { adapterVersion: "negi-codex-adapter.1" }, { adapterId: "other-adapter" }, { providerId: "other-provider" },
    { definitions: [{ name: "verbosity", kind: "enum" as const, required: false, choices: ["high"] }], parameters: { verbosity: "high" } },
    { access: "read-only" as const, policy: { tools: ["apply_patch"] } },
    { policy: { tools: ["provider-native", "view_image"] } }, { policy: { tools: ["future-tool"] } },
  ]) assert.throws(() => encode(fixture(options)), /unsupported|no fallback/);
});

test("approved explicit patch tool is available to the writer and absent from the downstream reader", { timeout: 180_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("native-startup", undefined, {
    model: "fixture-task3-model", efforts: ["medium"], effort: "medium", timeLimitMinutes: 5,
    reviewAfterEdit: true, tools: ["apply_patch"],
  });
  try {
    assert.equal(assertTask3NativeConfiguration(f.config).length, 2);
    const authoring = await Task3Authoring.open({ configuration: f.configuration, planner: f.provenance, assertWritable: () => {} });
    const view = await authoring.status(f.id);
    assert.deepEqual(view.policy?.tools, ["apply_patch"]);
    const requests = new Map<string, Task3StepOutcome>();
    const write = task3StepRequest(f.config, "edit-document", requests);
    requests.set(write.stepId, { schema: "negi-task3-step-outcome/1", claimId: write.claimId, requestSha256: hash(write),
      profileHash: write.binding.profile.hash, status: "completed", threadId: "thread", turnId: "turn",
      outputs: [{ name: "diff", text: "synthetic result" }], usage: null });
    const read = task3StepRequest(f.config, "review-document", requests);
    const policies = [write, read].map(request => encodeTask3NativeStep(f.config, request, prompt, now + 1, now).policy);
    assert.deepEqual(policies.map(({ filesystem, tools }) => ({ filesystem, tools })), [
      { filesystem: "workspace-write", tools: ["apply_patch"] }, { filesystem: "read-only", tools: [] },
    ]);
    assert.deepEqual(view.workflow?.steps.map(step => [step.id, step.effectiveTools]), policies.map(policy => [policy.stepId, policy.tools]));
    const assignment = structuredClone(f.config.assignment);
    const reviewer = assignment.roles.find(role => role.definition.id === read.role.id)!;
    assignment.workflow.steps = assignment.workflow.steps.filter(step => step.id === read.stepId);
    assert.equal(projectTask3NativeTools(assignment, reviewer), undefined);
  } finally { await f.close(); }
});

test("request/profile/cwd/context substitutions and stale deadlines cannot change the fixed encoding", () => {
  const f = fixture();
  for (const mutate of [
    (r: typeof f.request) => { r.binding.profile.model = "other-model"; },
    (r: typeof f.request) => { r.binding.profile.accountRef = "account-" + "b".repeat(64); },
    (r: typeof f.request) => { r.effectiveFilesystem = "read-only"; },
    (r: typeof f.request) => { r.stepId = "other-step"; },
    (r: typeof f.request) => { r.context.sha256 = "f".repeat(64); },
    (r: typeof f.request) => { r.cwd += "\\..\\private"; },
    (r: typeof f.request) => { r.predecessors.push({ stepId: "foreign-step", outcomeSha256: "f".repeat(64), outputs: [] }); },
  ]) {
    const request = structuredClone(f.request); mutate(request);
    assert.throws(() => encodeTask3NativeStep(f.config, request, prompt, now + 300_000, now));
  }
  for (const deadline of [now, now - 1, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => encode(f, deadline), /deadline/);
  assert.throws(() => encodeTask3NativeStep(f.config, f.request, "", now + 1, now), /prompt/);
});

test("native codec rejects Windows aliases, control paths and invalid Unicode before producing wire bytes", () => {
  function relocated(checkout: string) {
    const f = fixture(), { configSha256: ignored, ...body } = f.config;
    void ignored;
    const core = { ...body, checkout }, config = { ...core, configSha256: hash(core) };
    return { config, request: task3StepRequest(config, f.request.stepId, new Map()) };
  }
  const good = relocated("D:\\native-codec\\資料");
  assert.equal(encodeTask3NativeStep(good.config, good.request, prompt, now + 1, now).policy.cwd, good.config.checkout);
  for (const checkout of [
    "d:\\native-codec\\task", "D:\\native-codec\\TASK~1", "D:\\CONIN$\\task", "D:\\CONOUT$.txt\\task",
    "D:\\native-codec\\\u0085task", "D:\\native-codec\\\ud800task", "D:\\native-codec\\" + "x".repeat(2048),
  ]) assert.throws(() => {
    const f = relocated(checkout);
    encodeTask3NativeStep(f.config, f.request, prompt, now + 1, now);
  });
  const f = fixture();
  assert.throws(() => encodeTask3NativeStep(f.config, f.request, "invalid-\ud800", now + 1, now), /prompt/);
});

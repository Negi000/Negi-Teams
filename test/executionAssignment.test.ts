import assert from "node:assert/strict";
import test from "node:test";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import { parseTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import { createParameterSchema, createTypedProviderCatalog, createTypedExecutionProfile } from "../src/server/orchestration/providerExecutionContract.ts";
import { createRoleDefinition, createWorkflowTemplate, createExecutionPolicy, createExecutionRoleBinding,
  createExecutionAssignment, parseExecutionAssignment, parseRoleDefinition, parseWorkflowTemplate, parseExecutionPolicy,
  assertExecutionAssignmentCatalogs, type AssignmentScope, type RoleDefinitionVersion, type ExecutionAssignmentInput,
  type AssignmentBindingSources, type SettingVersionRef } from "../src/server/orchestration/executionAssignment.ts";

const ref = (value: SettingVersionRef): SettingVersionRef => ({ id: value.id, version: value.version, hash: value.hash });
const rehash = <T extends { hash: string }>(value: T): T => {
  const { hash: ignored, ...core } = value; return { ...value, hash: canonicalTaskBindingHash(core) };
};
function fixture() {
  const none = createParameterSchema({ id: "no-parameters", version: 1, definitions: [] });
  const parameters = createParameterSchema({ id: "writing-parameters", version: 1, definitions: [
    { name: "effort", kind: "enum", required: false, choices: ["high", "low"] },
    { name: "temperature", kind: "number", required: false, minimum: 0, maximum: 1 }
  ] });
  const capabilities = ["interrupt", "thread-inspection", "thread-resume", "workspace-write", "read-only-tool-isolation"];
  const catalog = createTypedProviderCatalog({ adapterId: "synthetic-adapter", adapterVersion: "1", providerId: "synthetic-provider",
    accountRef: "account-" + "a".repeat(64), accountIdentity: "verified", observedAt: "2026-10-12T00:00:00.000Z",
    models: [
      { model: "model-next-planner", inputModalities: ["text"], executionCapabilities: capabilities, parameterSchema: none },
      { model: "model-next-A", inputModalities: ["text"], executionCapabilities: capabilities, parameterSchema: parameters },
      { model: "model-next-B", inputModalities: ["text"], executionCapabilities: capabilities, parameterSchema: parameters }
    ] });
  const identity = { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef: catalog.accountRef,
    requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] };
  const plannerProfile = createTypedExecutionProfile({ ...identity, id: "planner", version: 1, model: "model-next-planner", parameters: {} }, catalog);
  const a = createTypedExecutionProfile({ ...identity, id: "writer", version: 1, model: "model-next-A", parameters: {} }, catalog);
  const b = createTypedExecutionProfile({ ...identity, id: "writer", version: 2, model: "model-next-B", parameters: { effort: "high", temperature: 0 } }, catalog);
  const planner = createRoleDefinition({ id: "project-planner", version: 1, title: "計画担当", instructions: "依頼と出典から作業を計画する。",
    inputs: ["request"], outputs: ["plan"], requiredInputModalities: ["text"], requiredCapabilities: ["thread-resume"], access: "read-only" });
  const writer = createRoleDefinition({ id: "document-editor", version: 1, title: "文書担当", instructions: "契約内の文書を編集する。",
    inputs: ["plan"], outputs: ["diff"], requiredInputModalities: ["text"], requiredCapabilities: ["workspace-write"], access: "workspace-write" });
  const bind = (definition: RoleDefinitionVersion, scope: AssignmentScope, profile = a, id = scope.kind + "-" + definition.id, version = 1) =>
    createExecutionRoleBinding({ id, version, role: ref(definition), scope, profile });
  const sources: AssignmentBindingSources = { global: [bind(planner, { kind: "global" }, plannerProfile), bind(writer, { kind: "global" })], project: [], task: [] };
  const policy = createExecutionPolicy({ id: "local-writing", version: 1, filesystem: "workspace-write", network: "denied", tools: ["terminal", "browser"],
    verificationRequirements: ["fixed-check"], humanReview: "required" });
  const workflow = createWorkflowTemplate({ id: "one-editor", version: 1, title: "一担当で編集", steps: [{ id: "edit", role: ref(writer), dependsOn: [], contextFrom: [] }] });
  const input: ExecutionAssignmentInput = { runId: "task-new", projectId: "project-one", configuration: { version: 1, hash: "1".repeat(64) },
    roleDefinitions: [planner, writer], workflow, policy, contractSha256: "2".repeat(64), contextSha256: "3".repeat(64), baseSha: "4".repeat(40),
    planner: { role: ref(planner), masterId: "project-master", threadId: "planner-thread", turnId: "planner-turn", callId: "proposal-call",
      workId: "master-11111111-1111-4111-8111-111111111111", settingsSha256: "5".repeat(64), turnRequestSha256: "6".repeat(64),
      profileHash: plannerProfile.hash, evidenceRef: "receipt-" + "7".repeat(64) } };
  return { catalog, identity, plannerProfile, a, b, planner, writer, bind, sources, input };
}
const selected = (assignment: ReturnType<typeof createExecutionAssignment>, id: string) => assignment.roles.find(role => role.definition.id === id)!;

test("arbitrary roles resolve Task > project > global while other projects and Tasks stay independent", () => {
  const f = fixture();
  f.sources.project.push(f.bind(f.writer, { kind: "project", projectId: f.input.projectId }));
  f.sources.project.push(f.bind(f.writer, { kind: "project", projectId: "other-project" }, f.b));
  f.sources.task.push(f.bind(f.writer, { kind: "task", projectId: f.input.projectId, runId: "other-task" }, f.b));
  const project = createExecutionAssignment(f.input, f.sources, [f.catalog]);
  assert.equal(selected(project, f.writer.id).binding.scope.kind, "project");
  f.sources.task.push(f.bind(f.writer, { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, f.b));
  const task = createExecutionAssignment(f.input, f.sources, [f.catalog]);
  assert.equal(selected(task, f.writer.id).binding.profile.model, "model-next-B");
  assert.equal(selected(task, f.writer.id).binding.scope.kind, "task");
  assert.deepEqual(parseExecutionAssignment(project), project);
  assert.equal(selected(project, f.writer.id).binding.profile.model, "model-next-A");
  f.sources.project[0]!.profile.parameters.effort = "low";
  assert.equal(selected(project, f.writer.id).binding.profile.parameters.effort, undefined);
});

test("stale highest-priority bindings, ambiguity and planner substitution never fall back to lower defaults", () => {
  const f = fixture(), task = f.bind(f.writer, { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, f.b);
  f.sources.task.push(rehash({ ...task, role: { ...task.role, version: 2 } }));
  assert.throws(() => createExecutionAssignment(f.input, f.sources, [f.catalog]), /binding role version differs/);
  f.sources.task = [task, { ...task }];
  assert.throws(() => createExecutionAssignment(f.input, f.sources, [f.catalog]), /ambiguous/);
  f.sources.task = [f.bind(f.planner, { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, f.b)];
  assert.throws(() => createExecutionAssignment(f.input, f.sources, [f.catalog]), /planner profile/);
  f.sources.task = [f.bind(f.writer, { kind: "global" })];
  assert.throws(() => createExecutionAssignment(f.input, f.sources, [f.catalog]), /source scope/);
});

test("model, role/workflow, combined and policy changes preserve the independent immutable settings", () => {
  const f = fixture(), original = createExecutionAssignment(f.input, f.sources, [f.catalog]), bytes = JSON.stringify(original);
  const switchedSources = { ...f.sources, task: [f.bind(f.writer, { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, f.b)] };
  const model = createExecutionAssignment(f.input, switchedSources, [f.catalog]);
  assert.equal(model.workflow.hash, original.workflow.hash); assert.equal(model.policy.hash, original.policy.hash);
  assert.equal(selected(model, f.writer.id).definition.hash, selected(original, f.writer.id).definition.hash);
  const { schema: ignored, hash: ignoredHash, ...writerInput } = f.writer;
  const newWriter = createRoleDefinition({ ...writerInput, version: 2, instructions: "参照を確認してから文書を編集する。" });
  const workflow = createWorkflowTemplate({ id: f.input.workflow.id, version: 2, title: "確認して編集", steps: [
    { id: "inspect", role: ref(newWriter), dependsOn: [], contextFrom: [] },
    { id: "edit", role: ref(newWriter), dependsOn: ["inspect"], contextFrom: ["inspect"] }
  ] });
  const roleInput = { ...f.input, roleDefinitions: [f.planner, newWriter], workflow };
  const roleSources = { ...f.sources, global: [f.sources.global[0]!, f.bind(newWriter, { kind: "global" })] };
  const role = createExecutionAssignment(roleInput, roleSources, [f.catalog]);
  assert.equal(selected(role, newWriter.id).binding.profile.hash, f.a.hash); assert.equal(role.policy.hash, original.policy.hash);
  const combined = createExecutionAssignment(roleInput, { ...roleSources, task: [f.bind(newWriter, { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, f.b)] }, [f.catalog]);
  assert.equal(combined.workflow.hash, role.workflow.hash); assert.equal(selected(combined, newWriter.id).binding.profile.hash, f.b.hash);
  const { schema: policySchema, hash: policyHash, ...policyInput } = f.input.policy;
  const policy = createExecutionAssignment({ ...f.input, policy: createExecutionPolicy({ ...policyInput, version: 2, network: "allowed" }) }, f.sources, [f.catalog]);
  assert.equal(policy.workflow.hash, original.workflow.hash); assert.equal(selected(policy, f.writer.id).binding.hash, selected(original, f.writer.id).binding.hash);
  assert.notEqual(policy.policy.hash, original.policy.hash); assert.equal(JSON.stringify(original), bytes);
});

test("model capability cannot grant write permission or remove required verification and human review", () => {
  const f = fixture(), { schema: ignored, hash: ignoredHash, ...policy } = f.input.policy;
  for (const change of [{ filesystem: "read-only" as const }, { verificationRequirements: [] }, { humanReview: "not-required" as const }])
    assert.throws(() => createExecutionAssignment({ ...f.input, policy: createExecutionPolicy({ ...policy, ...change }) }, f.sources, [f.catalog]), /write access|fixed verification/);
  const readonlyCatalog = createTypedProviderCatalog({ adapterId: "synthetic-adapter", adapterVersion: "1", providerId: "synthetic-provider",
    accountRef: f.catalog.accountRef, accountIdentity: "verified", observedAt: f.catalog.observedAt,
    models: [{ model: "readonly-model", inputModalities: ["text"], executionCapabilities: ["interrupt"], parameterSchema: f.a.parameterSchema }] });
  const profile = createTypedExecutionProfile({ ...f.identity, id: "readonly-profile", version: 1, model: "readonly-model", parameters: {} }, readonlyCatalog);
  assert.throws(() => createExecutionAssignment(f.input, { ...f.sources, task: [f.bind(f.writer, { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, profile)] }, [f.catalog, readonlyCatalog]), /execution capability/);
  const { schema: catalogSchema, hash: catalogHash, ...catalogInput } = f.catalog;
  const routeCatalog = createTypedProviderCatalog({ ...catalogInput, accountIdentity: "route-only" });
  const routeProfile = createTypedExecutionProfile({ ...f.identity, id: "route-profile", version: 1, model: "model-next-A", parameters: {} }, routeCatalog);
  assert.throws(() => createExecutionAssignment(f.input, { ...f.sources, task: [f.bind(f.writer,
    { kind: "task", projectId: f.input.projectId, runId: f.input.runId }, routeProfile)] }, [f.catalog, routeCatalog]), /verified account/);
});

test("workflow refuses cycles, missing/future context and incompatible role version pins", () => {
  const f = fixture(), one = { id: "one", role: ref(f.writer), dependsOn: [] as string[], contextFrom: [] as string[] };
  for (const steps of [[{ ...one, dependsOn: ["missing"] }], [{ ...one, dependsOn: ["one"] }], [{ ...one, contextFrom: ["one"] }],
    [one, { ...one }], [one, { id: "two", role: ref(f.writer), dependsOn: ["one"], contextFrom: ["missing"] }],
    [{ ...one, dependsOn: ["two"] }, { ...one, id: "two", dependsOn: ["one"] }]])
    assert.throws(() => createWorkflowTemplate({ id: "bad-workflow", version: 1, title: "bad", steps }));
  const invalid = createWorkflowTemplate({ id: "stale-workflow", version: 1, title: "stale", steps: [{ ...one, role: { ...one.role, version: 2 } }] });
  assert.throws(() => createExecutionAssignment({ ...f.input, workflow: invalid }, f.sources, [f.catalog]), /workflow role version/);
});

test("complete setting bodies and all pins are canonical, detached and tamper evident", () => {
  const f = fixture(), assignment = createExecutionAssignment(f.input, f.sources, [f.catalog]);
  const reordered = Object.fromEntries(Object.entries(assignment).reverse());
  assert.deepEqual(parseExecutionAssignment(reordered), assignment);
  for (const change of [{ policy: { ...assignment.policy, network: "allowed" } },
    { workflow: { ...assignment.workflow, steps: [] } }, { contextSha256: "0".repeat(64) },
    { roles: [...assignment.roles].reverse(), hash: "0".repeat(64) }, { planner: { ...assignment.planner, profileHash: f.b.hash } },
    { configuration: { ...assignment.configuration, version: 2 } }, { extra: true }, { schema: "negi-execution-assignment/2" }])
    assert.throws(() => parseExecutionAssignment({ ...assignment, ...change }));
  assertExecutionAssignmentCatalogs(assignment, [f.catalog]);
  assert.throws(() => assertExecutionAssignmentCatalogs(assignment, []));
  assert.throws(() => assertExecutionAssignmentCatalogs(assignment, Array.from({ length: assignment.roles.length + 1 }, () => f.catalog)), /list size/);
  const { schema: ignored, hash: ignoredHash, ...catalogInput } = f.catalog;
  const future = createTypedProviderCatalog({ ...catalogInput, observedAt: "2026-10-13T00:00:00.000Z" });
  assert.throws(() => assertExecutionAssignmentCatalogs(assignment, [future]), /original catalog missing/);
  assert.deepEqual(parseExecutionAssignment(assignment), assignment);
  assert.throws(() => parseTaskExecutionConfig(assignment), /legacy execution is held/);
});

test("setting parsers reject non-JSON objects, getters, sparse lists and extra fields", () => {
  const f = fixture();
  for (const [value, parser] of [[f.writer, parseRoleDefinition], [f.input.workflow, parseWorkflowTemplate], [f.input.policy, parseExecutionPolicy]] as const) {
    assert.throws(() => parser({ ...value, extra: true }));
    assert.throws(() => parser(Object.create(value)));
    let touched = false;
    const malicious = { ...value }; Object.defineProperty(malicious, "id", { enumerable: true, get() { touched = true; return "getter"; } });
    assert.throws(() => parser(malicious)); assert.equal(touched, false);
  }
  const { schema: ignored, hash: ignoredHash, ...input } = f.writer;
  const sparse = new Array<string>(1);
  assert.throws(() => createRoleDefinition({ ...input, inputs: sparse }), /dense data list/);
  const extra = ["request"]; Object.assign(extra, { hidden: "value" });
  assert.throws(() => createRoleDefinition({ ...input, inputs: extra }), /dense data list/);
});

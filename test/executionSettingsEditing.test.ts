import assert from "node:assert/strict";
import { test } from "node:test";
import { typedInvocationFixture } from "./helpers/providerInvocationFixture.ts";
import {
  composeExecutionSettingsEdit,
  type ExecutionSettingsEdit,
} from "../src/server/orchestration/executionSettingsEditing.ts";
import {
  resolveExecutionSettings,
  assertExecutionSettingsHistory,
  assertExecutionSettingsPublication,
  type ExecutionSettings,
} from "../src/server/orchestration/executionSettings.ts";

const ref = (value: { id: string; version: number; hash: string }) => ({ id: value.id, version: value.version, hash: value.hash });

function roleEdit(role: ReturnType<typeof typedInvocationFixture>["role"], instructions = role.instructions) {
  return {
    id: role.id, title: role.title, instructions, inputs: [...role.inputs], outputs: [...role.outputs],
  requiredInputModalities: [...role.requiredInputModalities], requiredCapabilities: [...role.requiredCapabilities], access: role.access,
  };
}

function profileEdit(profile: ReturnType<typeof typedInvocationFixture>["profile"], catalogHash: string, parameters = profile.parameters) {
  return {
    id: profile.id, catalogHash, model: profile.model, parameters: { ...parameters },
    requiredInputModalities: [...profile.requiredInputModalities], requiredCapabilities: [...profile.requiredCapabilities],
  };
}

function workflowEdit(f: ReturnType<typeof typedInvocationFixture>, title = f.assignment.workflow.title, stepId = f.assignment.workflow.steps[0].id) {
  return {
    id: f.assignment.workflow.id,
    title,
    steps: [{ id: stepId, roleId: f.role.id, dependsOn: [], contextFrom: [] }],
  };
}

function policyEdit(f: ReturnType<typeof typedInvocationFixture>) {
  return {
    id: f.assignment.policy.id, filesystem: f.assignment.policy.filesystem, network: f.assignment.policy.network,
    tools: [...f.assignment.policy.tools], verificationRequirements: [...f.assignment.policy.verificationRequirements],
    humanReview: f.assignment.policy.humanReview,
  };
}

function initialDraft(f: ReturnType<typeof typedInvocationFixture>, scope: ExecutionSettingsEdit["scope"] = { kind: "global" }): ExecutionSettingsEdit {
  return {
    scope, plannerRoleId: f.role.id,
    roles: [{ kind: "edit", value: roleEdit(f.role) }],
    profiles: [{ kind: "edit", value: profileEdit(f.profile, f.catalog.hash) }],
    assignments: [{ roleId: f.role.id, profileId: f.profile.id }],
    workflow: { kind: "edit", value: workflowEdit(f) },
    policy: { kind: "edit", value: policyEdit(f) },
  };
}

function savedDraft(f: ReturnType<typeof typedInvocationFixture>, settings: ExecutionSettings, scope: ExecutionSettingsEdit["scope"] = { kind: "global" }): ExecutionSettingsEdit {
  return {
    scope, plannerRoleId: f.role.id,
    roles: [{ kind: "saved", ref: ref(f.role) }],
    profiles: [{ kind: "saved", ref: ref(f.profile) }],
    assignments: [{ roleId: f.role.id, profileId: f.profile.id }],
    workflow: { kind: "saved", ref: ref(settings.workflows[0]) },
    policy: { kind: "saved", ref: ref(settings.policies[0]) },
  };
}

test("initial global composer creates a complete verified settings snapshot", () => {
  const f = typedInvocationFixture();
  const settings = composeExecutionSettingsEdit(null, initialDraft(f), [f.catalog]);
  assert.equal(settings.version, 1);
  assert.equal(settings.selections.length, 1);
  assert.equal(settings.selections[0].scope.kind, "global");
  assert.equal(settings.roles.length, 1);
  assert.equal(settings.profiles.length, 1);
  assert.equal(settings.bindings.length, 1);
  assert.deepEqual(resolveExecutionSettings(settings, "project-next").planner, ref(f.role));
  assertExecutionSettingsPublication(null, settings, [f.catalog]);
});

test("editing role, workflow and model appends versions while preserving prior content", () => {
  const f = typedInvocationFixture();
  const original = composeExecutionSettingsEdit(null, initialDraft(f), [f.catalog]);
  const identical = composeExecutionSettingsEdit(original, initialDraft(f), []);
  assert.equal(identical.roles.length, original.roles.length);
  assert.equal(identical.profiles.length, original.profiles.length);
  assert.equal(identical.workflows.length, original.workflows.length);
  assert.equal(identical.policies.length, original.policies.length);
  const changed = composeExecutionSettingsEdit(original, {
    ...initialDraft(f),
    roles: [{ kind: "edit", value: roleEdit(f.role, "別の手順で同じ文書を確認する。") }],
    profiles: [{ kind: "edit", value: profileEdit(f.profile, f.catalog.hash, { effort: "low" }) }],
    workflow: { kind: "edit", value: workflowEdit(f, "新版の仕事順序", "edit-new") },
  }, [f.catalog]);
  assert.equal(changed.version, 2);
  assert.deepEqual(changed.catalogs, original.catalogs);
  assert.deepEqual(changed.roles[0], original.roles[0]);
  assert.deepEqual(changed.profiles[0], original.profiles[0]);
  assert.deepEqual(changed.workflows[0], original.workflows[0]);
  assert.equal(changed.roles.length, 2);
  assert.equal(changed.profiles.length, 2);
  assert.equal(changed.workflows.length, 2);
  assert.equal(changed.bindings.length, 2);
  assert.equal(changed.bindings[1].id, original.bindings[0].id);
  assert.equal(changed.bindings[1].version, 2);
  assertExecutionSettingsHistory(original, changed);
  assertExecutionSettingsPublication(original, changed, [f.catalog]);
});

test("saved references support offline rollback without creating definitions", () => {
  const f = typedInvocationFixture();
  const original = composeExecutionSettingsEdit(null, initialDraft(f), [f.catalog]);
  const changed = composeExecutionSettingsEdit(original, {
    ...initialDraft(f),
    profiles: [{ kind: "edit", value: profileEdit(f.profile, f.catalog.hash, { effort: "low" }) }],
  }, [f.catalog]);
  const restored = composeExecutionSettingsEdit(changed, savedDraft(f, original), []);
  assert.equal(restored.profiles.length, changed.profiles.length);
  assert.equal(restored.selectedBindings[0].version, original.selectedBindings[0].version);
  assert.equal(restored.selections[0].workflow.hash, original.selections[0].workflow.hash);
  assert.equal(restored.selections[0].policy.hash, original.selections[0].policy.hash);
  assertExecutionSettingsPublication(changed, restored, []);
});

test("project override replaces only project selection and assignment", () => {
  const f = typedInvocationFixture();
  const global = composeExecutionSettingsEdit(null, initialDraft(f), [f.catalog]);
  const project = composeExecutionSettingsEdit(global, savedDraft(f, global, { kind: "project", projectId: "project-next" }), []);
  assert.equal(project.selections.length, 2);
  assert.deepEqual(project.selections.find(selection => selection.scope.kind === "global"), global.selections[0]);
  assert.equal(project.bindings.length, 2);
  assert.equal(project.selectedBindings.length, 2);
  assert.equal(resolveExecutionSettings(project, "project-next").sources.project.length, 1);
  assert.equal(resolveExecutionSettings(project, "other-project").sources.global.length, 1);
});

test("strict draft, dependency, assignment, and observation errors are rejected", () => {
  const f = typedInvocationFixture();
  const unknownAssignment = initialDraft(f);
  unknownAssignment.assignments = [{ roleId: "unknown-role", profileId: f.profile.id }];
  assert.throws(() => composeExecutionSettingsEdit(null, unknownAssignment, [f.catalog]), /assignment role/);

  const unobserved = initialDraft(f);
  unobserved.profiles = [{ kind: "edit", value: profileEdit(f.profile, "9".repeat(64)) }];
  assert.throws(() => composeExecutionSettingsEdit(null, unobserved, [f.catalog]), /observed catalog/);

  const cycle = initialDraft(f);
  cycle.workflow = { kind: "edit", value: {
    ...workflowEdit(f),
    steps: [{ id: "a", roleId: f.role.id, dependsOn: ["b"], contextFrom: [] }, { id: "b", roleId: f.role.id, dependsOn: ["a"], contextFrom: [] }],
  } };
  assert.throws(() => composeExecutionSettingsEdit(null, cycle, [f.catalog]), /workflow cycle/);

  const extra = initialDraft(f) as unknown as Record<string, unknown>;
  extra.extra = true;
  assert.throws(() => composeExecutionSettingsEdit(null, extra as unknown as ExecutionSettingsEdit, [f.catalog]), /fields invalid/);

  const projectWithoutBaseline = initialDraft(f, { kind: "project", projectId: "project-next" });
  assert.throws(() => composeExecutionSettingsEdit(null, projectWithoutBaseline, [f.catalog]), /global baseline/);
});

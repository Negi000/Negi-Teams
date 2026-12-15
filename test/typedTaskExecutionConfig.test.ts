import assert from "node:assert/strict";
import { test } from "node:test";
import { join, resolve } from "node:path";
import {
  createTypedExecutionCatalog,
  createTypedTaskExecutionConfig,
  parseTypedTaskExecutionConfig,
  typedTaskExecutionConfigSha256,
} from "../src/server/orchestration/typedTaskExecutionConfig.ts";
import { createParameterSchema, createTypedExecutionProfile, createTypedProviderCatalog } from "../src/server/orchestration/providerExecutionContract.ts";
import {
  createExecutionPolicy,
  createExecutionRoleBinding,
  createRoleDefinition,
  createWorkflowTemplate,
  type SettingVersionRef,
} from "../src/server/orchestration/executionAssignment.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { createSourcedExecutionAssignment } from "../src/server/orchestration/sourcedExecutionAssignment.ts";

const root = resolve("typed-config-fixture");
const sha = (char: string) => char.repeat(64);
const ref = (value: { id: string; version: number; hash: string }): SettingVersionRef => ({
  id: value.id, version: value.version, hash: value.hash,
});

function fixture() {
  const parameterSchema = createParameterSchema({ id: "parameters-any-adapter", version: 1, definitions: [] });
  const catalog = createTypedProviderCatalog({
    adapterId: "adapter-independent-zeta", adapterVersion: "v9.7", providerId: "provider-unlisted-q",
    accountRef: "account-" + "a".repeat(64), accountIdentity: "verified", observedAt: "2026-10-13T00:00:00.000Z",
    models: ["planner-model-free", "author-model-free", "review-model-free", "project-model-free", "task-model-free"]
      .map(model => ({ model, inputModalities: ["text"],
        executionCapabilities: ["thread-inspection", "thread-resume", "workspace-write", "read-only-tool-isolation"],
        parameterSchema })),
  });
  const profile = (id: string, model: string, requiredCapabilities: string[] = []) => createTypedExecutionProfile({
    id, version: 1, adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion,
    providerId: catalog.providerId, accountRef: catalog.accountRef, model,
    requiredInputModalities: ["text"], requiredCapabilities, parameters: {},
  }, catalog);
  const planner = createRoleDefinition({ id: "role-planner-zeta", version: 1, title: "Planning role",
    instructions: "Prepare the approved work plan.", inputs: ["request"], outputs: ["plan"],
    requiredInputModalities: ["text"], requiredCapabilities: ["thread-inspection"], access: "read-only" });
  const author = createRoleDefinition({ id: "role-author-zeta", version: 1, title: "Authoring role",
    instructions: "Edit only the approved files.", inputs: ["plan"], outputs: ["diff"],
    requiredInputModalities: ["text"], requiredCapabilities: ["workspace-write"], access: "workspace-write" });
  const reviewer = createRoleDefinition({ id: "role-review-zeta", version: 1, title: "Review role",
    instructions: "Check the resulting diff.", inputs: ["diff"], outputs: ["review"],
    requiredInputModalities: ["text"], requiredCapabilities: ["read-only-tool-isolation"], access: "read-only" });
  const workflow = createWorkflowTemplate({ id: "workflow-three-step-zeta", version: 1, title: "Plan, author, review", steps: [
    { id: "step-plan-zeta", role: ref(planner), dependsOn: [], contextFrom: [] },
    { id: "step-author-zeta", role: ref(author), dependsOn: ["step-plan-zeta"], contextFrom: ["step-plan-zeta"] },
    { id: "step-review-zeta", role: ref(reviewer), dependsOn: ["step-author-zeta"], contextFrom: ["step-author-zeta"] },
  ]});
  const policy = createExecutionPolicy({ id: "policy-zeta", version: 1, filesystem: "workspace-write", network: "denied",
    tools: ["provider-native"], verificationRequirements: ["fixed-check"], humanReview: "required" });
  const plannerProfile = profile("profile-planner-zeta", "planner-model-free", ["thread-inspection"]);
  const globalAuthorProfile = profile("profile-author-global-zeta", "author-model-free", ["workspace-write"]);
  const projectAuthorProfile = profile("profile-author-project-zeta", "project-model-free", ["workspace-write"]);
  const taskAuthorProfile = profile("profile-author-task-zeta", "task-model-free", ["workspace-write"]);
  const reviewerProfile = profile("profile-review-zeta", "review-model-free", ["read-only-tool-isolation"]);
  const global = { kind: "global" as const };
  const project = { kind: "project" as const, projectId: "project-zeta" };
  const bindings = [
    createExecutionRoleBinding({ id: "binding-planner-global-zeta", version: 1, scope: global, role: ref(planner), profile: plannerProfile }),
    createExecutionRoleBinding({ id: "binding-author-global-zeta", version: 1, scope: global, role: ref(author), profile: globalAuthorProfile }),
    createExecutionRoleBinding({ id: "binding-author-project-zeta", version: 1, scope: project, role: ref(author), profile: projectAuthorProfile }),
    createExecutionRoleBinding({ id: "binding-review-global-zeta", version: 1, scope: global, role: ref(reviewer), profile: reviewerProfile }),
  ];
  const settings = createExecutionSettings({
    version: 1, previousSettingsHash: null, roles: [planner, author, reviewer], workflows: [workflow],
    profiles: [plannerProfile, globalAuthorProfile, projectAuthorProfile, taskAuthorProfile, reviewerProfile],
    bindings, policies: [policy], catalogs: [catalog], selectedBindings: bindings.map(binding => ref(binding)),
    selections: [
      { scope: { kind: "global" }, planner: ref(planner), workflow: ref(workflow), policy: ref(policy) },
      { scope: project, planner: ref(planner), workflow: ref(workflow), policy: ref(policy) },
    ],
  });
  const assignment = createSourcedExecutionAssignment({
    runId: "task-zeta", projectId: "project-zeta", configuration: { version: 12, hash: sha("c") },
    contractSha256: sha("d"), contextSha256: sha("e"), baseSha: "f".repeat(40),
    planner: { role: ref(planner), masterId: "master-zeta", threadId: "planner-thread-zeta", turnId: "turn-zeta",
      callId: "call-zeta", workId: "master-22222222-2222-4222-8222-222222222222", settingsSha256: sha("1"),
      turnRequestSha256: sha("2"), profileHash: plannerProfile.hash, evidenceRef: "planner-proof-zeta" },
  }, {
    source: { requestId: "22222222-2222-4222-8222-222222222222", configuration: { version: 12, hash: sha("c") },
      previewSha256: sha("6"), settingsHash: settings.hash }, settings,
  }, [{ role: ref(author), profile: ref(taskAuthorProfile) }]);
  const catalogSource = createTypedExecutionCatalog({ path: join(root, "catalog.snapshot.json"), catalogs: [catalog] });
  const config = createTypedTaskExecutionConfig({
    runId: assignment.runId, projectId: assignment.projectId,
    checkout: join(root, "checkout"), vault: join(root, "vault"), snapshot: join(root, "contract.snapshot.json"),
    outputDir: join(root, "output"), schedulerPath: join(root, "scheduler.jsonl"), assignment, catalog: catalogSource,
    contract: { path: join(root, "contract.md"), sha256: assignment.contractSha256 },
    context: { path: join(root, "context.txt"), sha256: assignment.contextSha256 },
    approvedPlan: { proofDirectory: join(root, "approvals"), path: join(root, "approvals", "plan.txt"),
      requestId: "33333333-3333-4333-8333-333333333333", sha256: sha("7") },
  });
  return { catalog: catalogSource, settings, saved: { source: {
    requestId: "22222222-2222-4222-8222-222222222222", configuration: { version: 12, hash: sha("c") },
    previewSha256: sha("6"), settingsHash: settings.hash }, settings }, assignment, config,
    profiles: { plannerProfile, globalAuthorProfile, projectAuthorProfile, taskAuthorProfile } };
}

test("/3 config retains arbitrary multi-role assignment, source, overrides, and catalog without defaults", () => {
  const f = fixture(), parsed = parseTypedTaskExecutionConfig(f.config);
  assert.equal(parsed.schema, "negi-task-execution/3");
  assert.deepEqual(parsed, f.config);
  assert.equal(parsed.assignment.roles.length, 3);
  assert.equal(parsed.assignment.workflow.steps.length, 3);
  assert.deepEqual(parsed.assignment.taskOverrides, [{ role: ref(parsed.assignment.roles.find(row => row.definition.id === "role-author-zeta")!.definition),
    profile: ref(f.profiles.taskAuthorProfile) }]);
  assert.equal(parsed.assignment.settingsSource.settingsHash, f.settings.hash);
  assert.equal(parsed.assignment.roles.find(row => row.definition.id === "role-author-zeta")!.binding.scope.kind, "task");
  assert.equal(parsed.assignment.roles.find(row => row.definition.id === "role-review-zeta")!.binding.scope.kind, "global");
  assert.equal(parsed.assignment.roles.find(row => row.definition.id === "role-author-zeta")!.binding.profile.model, "task-model-free");
  const assignmentInput = {
    runId: "task-project-zeta", projectId: "project-zeta", configuration: f.assignment.configuration,
    contractSha256: f.assignment.contractSha256, contextSha256: f.assignment.contextSha256, baseSha: f.assignment.baseSha,
    planner: f.assignment.planner,
  };
  const projectAssignment = createSourcedExecutionAssignment(assignmentInput, f.saved);
  assert.equal(projectAssignment.roles.find(row => row.definition.id === "role-author-zeta")!.binding.scope.kind, "project");
  assert.equal(projectAssignment.roles.find(row => row.definition.id === "role-author-zeta")!.binding.profile.model, "project-model-free");
  const globalAssignment = createSourcedExecutionAssignment({ ...assignmentInput, runId: "task-global-zeta", projectId: "project-other" }, f.saved);
  assert.equal(globalAssignment.roles.find(row => row.definition.id === "role-author-zeta")!.binding.scope.kind, "global");
  assert.equal(globalAssignment.roles.find(row => row.definition.id === "role-author-zeta")!.binding.profile.model, "author-model-free");
  assert.equal(parsed.catalog.snapshot.catalogs[0].adapterId, "adapter-independent-zeta");
  assert.equal(parsed.catalog.snapshot.catalogs[0].providerId, "provider-unlisted-q");
  assert.equal(parsed.catalog.snapshot.catalogs[0].models.some(model => model.model === "planner-model-free"), true);
  assert.equal("implementer" in parsed.assignment.roles, false);
  assert.equal(JSON.stringify(parsed).includes("OpenAI"), false);
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.catalog.snapshot.catalogs), true);
  try { (parsed as unknown as { projectId: string }).projectId = "changed"; } catch { /* frozen in strict callers */ }
  try { (parsed.assignment.roles[0].definition as { title: string }).title = "changed"; } catch { /* frozen in strict callers */ }
  assert.equal(parsed.projectId, "project-zeta");
  assert.equal(parsed.assignment.roles[0].definition.title, "Authoring role");
  const tampered = structuredClone(parsed);
  (tampered.assignment.roles[0].definition as { title: string }).title = "changed";
  assert.throws(() => parseTypedTaskExecutionConfig(tampered));
});

test("/3 digest is exact and rejects catalog, reference, path, and config mismatches", () => {
  const f = fixture();
  assert.equal(f.config.configSha256, typedTaskExecutionConfigSha256(f.config));
  assert.equal(parseTypedTaskExecutionConfig(JSON.parse(JSON.stringify(f.config)), f.config.configSha256).configSha256, f.config.configSha256);
  for (const value of [
    { ...f.config, configSha256: sha("0") },
    { ...f.config, contract: { ...f.config.contract, sha256: sha("0") } },
    { ...f.config, context: { ...f.config.context, path: "relative/context.txt" } },
    { ...f.config, catalog: { ...f.config.catalog, reference: { ...f.config.catalog.reference, sha256: sha("0") } } },
    { ...f.config, catalog: { ...f.config.catalog, snapshot: { ...f.config.catalog.snapshot, catalogs: [] } } },
    { ...f.config, approvedPlan: { ...f.config.approvedPlan, requestId: "not-a-uuid" } },
  ]) assert.throws(() => parseTypedTaskExecutionConfig(value));
  assert.throws(() => parseTypedTaskExecutionConfig(f.config, sha("9")), /external config digest/);
});

test("factory clones bytes and replay never re-resolves later settings", () => {
  const f = fixture(), config = f.config, assignmentHash = config.assignment.hash, sourceHash = config.assignment.settingsSource.settingsHash;
  const { schema: ignoredSchema, state: ignoredState, hash: ignoredHash, ...settingsInput } = f.settings;
  void ignoredSchema; void ignoredState; void ignoredHash;
  const laterSettings = createExecutionSettings({ ...settingsInput, version: 2, previousSettingsHash: f.settings.hash,
    selectedBindings: f.settings.selectedBindings.slice().reverse() });
  assert.notEqual(laterSettings.hash, f.settings.hash);
  assert.equal(parseTypedTaskExecutionConfig(config).assignment.hash, assignmentHash);
  assert.equal(parseTypedTaskExecutionConfig(config).assignment.settingsSource.settingsHash, sourceHash);
  assert.equal(parseTypedTaskExecutionConfig(config).assignment.settingsSource.settingsHash, f.settings.hash);
  const sourceAssignment = f.assignment as { roles: Array<{ definition: { id: string }; binding: { profile: { model: string } } }> };
  const sourcePlanner = sourceAssignment.roles.find(role => role.definition.id === "role-planner-zeta")!;
  sourcePlanner.binding.profile.model = "mutated-after-factory";
  assert.equal(config.assignment.roles.find(role => role.definition.id === "role-planner-zeta")!.binding.profile.model, "planner-model-free");
  assert.equal(config.configSha256, typedTaskExecutionConfigSha256(config));
});

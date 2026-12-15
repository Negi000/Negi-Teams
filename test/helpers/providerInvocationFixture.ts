import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createParameterSchema, createTypedProviderCatalog, createTypedExecutionProfile,
  type ParameterDefinition, type Primitive } from "../../src/server/orchestration/providerExecutionContract.ts";
import { createRoleDefinition, createWorkflowTemplate, createExecutionPolicy, createExecutionRoleBinding,
  createExecutionAssignment, type ExecutionPolicyInput } from "../../src/server/orchestration/executionAssignment.ts";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../../src/server/orchestration/modelRegistry.ts";
import { canonicalTaskBindingHash, createFinalizedRunBinding, resolveTaskRolePin } from "../../src/server/orchestration/taskModelBinding.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../../src/server/orchestration/taskExecutionPolicy.ts";
import { createProviderInvocation } from "../../src/server/orchestration/providerInvocation.ts";

export const invocationPrompt = "Edit only the approved document and report the diff.";
export const invocationDigest = (value: string) => createHash("sha256").update(value).digest("hex");
export const rehashInvocationValue = <T extends { hash: string }>(value: T): T => {
  const { hash: ignored, ...core } = value; return { ...value, hash: canonicalTaskBindingHash(core) };
};
const ref = (value: { id: string; version: number; hash: string }) => ({ id: value.id, version: value.version, hash: value.hash });
const invocationScope = { configSha256: "8".repeat(64), attemptId: "attempt-one", intentId: "task-next:dispatch",
  cwd: resolve(tmpdir(), "negi-invocation-codec-fixture"), planSha256: invocationDigest("approved plan"),
  promptSha256: invocationDigest(invocationPrompt), operation: { kind: "thread-start" as const } };
export function typedInvocationFixture(options: { definitions?: ParameterDefinition[]; parameters?: Record<string, Primitive>;
  providerId?: string; adapterId?: string; adapterVersion?: string; access?: "read-only" | "workspace-write";
  policy?: Partial<ExecutionPolicyInput> } = {}) {
  const parameterSchema = createParameterSchema({ id: "future-model-parameters", version: 1, definitions: options.definitions ?? [
    { name: "effort", kind: "enum", required: false, choices: ["high", "low"] }
  ] });
  const catalog = createTypedProviderCatalog({ adapterId: options.adapterId ?? "codex-app-server",
    adapterVersion: options.adapterVersion ?? "negi-codex-adapter.1", providerId: options.providerId ?? "openai",
    accountRef: "account-" + "a".repeat(64), accountIdentity: "verified", observedAt: "2026-10-12T00:00:00.000Z",
    models: [{ model: "provider-model-tomorrow", inputModalities: ["text"],
      executionCapabilities: ["interrupt", "thread-resume", "workspace-write", "read-only-tool-isolation"], parameterSchema }] });
  const profile = createTypedExecutionProfile({ id: "author-model", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef: catalog.accountRef,
    model: catalog.models[0].model, parameters: options.parameters ?? {}, requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] }, catalog);
  const role = createRoleDefinition({ id: "document-author", version: 1, title: "文書担当", instructions: "承認された文書を編集する。",
    inputs: ["request"], outputs: ["diff"], requiredInputModalities: ["text"], requiredCapabilities: ["workspace-write"], access: options.access ?? "workspace-write" });
  const workflow = createWorkflowTemplate({ id: "document-editing", version: 1, title: "文書編集", steps: [
    { id: "edit-document", role: ref(role), dependsOn: [], contextFrom: [] }
  ] });
  const policy = createExecutionPolicy({ id: CODE_TASK_PERMISSION_POLICY.id, version: 1, filesystem: "workspace-write", network: "denied",
    tools: ["provider-native"], verificationRequirements: ["fixed-check"], humanReview: "required", ...options.policy });
  const roleBinding = createExecutionRoleBinding({ id: "global-author", version: 1, role: ref(role), scope: { kind: "global" }, profile });
  const assignment = createExecutionAssignment({ runId: "task-next", projectId: "project-next", configuration: { version: 1, hash: "1".repeat(64) },
    roleDefinitions: [role], workflow, policy, contractSha256: "2".repeat(64), contextSha256: "3".repeat(64), baseSha: "4".repeat(40),
    planner: { role: ref(role), masterId: "master-next", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
      workId: "master-11111111-1111-4111-8111-111111111111", settingsSha256: "5".repeat(64), turnRequestSha256: "6".repeat(64),
      profileHash: profile.hash, evidenceRef: "fixture-proof-" + "7".repeat(64) }
  }, { global: [roleBinding], project: [], task: [] }, [catalog]);
  const request = createProviderInvocation({ ...invocationScope, binding: assignment, roleId: role.id, stepId: workflow.steps[0].id });
  return { request, assignment, role, profile, catalog, parameterSchema };
}
export function legacyInvocationFixture() {
  const accountRef = "account-" + "a".repeat(64), catalog = savedSetupCodexCatalog([
    { model: "legacy-model-tomorrow", efforts: ["high", "low"], inputModalities: ["text"] }
  ], "2026-10-12T00:00:00.000Z", accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "legacy-model", version: 1,
    adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, providerId: catalog.providerId,
    accountRef, model: catalog.models[0].model, effort: "high", requiredInputModalities: ["text"] }, [catalog]);
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, {
    scope: { kind: "global" }, role, profileId: registry.profiles[0].id, profileVersion: 1, profileHash: registry.profiles[0].hash
  }, ["project-next"]);
  const roles = { coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "project-next" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "project-next" }) };
  const binding = createFinalizedRunBinding({ runId: "task-next", projectId: "project-next", taskClass: "code",
    permissionPolicy: CODE_TASK_PERMISSION_POLICY, configuration: { version: 1, hash: "1".repeat(64) }, roles,
    contractSha256: "2".repeat(64), contextSha256: "3".repeat(64), baseSha: "4".repeat(40),
    planner: { masterId: "master-next", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
      workId: "master-11111111-1111-4111-8111-111111111111", settingsSha256: "5".repeat(64), turnRequestSha256: "6".repeat(64), profileHash: roles.coordinator.profile.hash } });
  return { request: createProviderInvocation({ ...invocationScope, binding, roleId: "implementer", stepId: null }), profile: registry.profiles[0] };
}

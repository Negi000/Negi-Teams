// Pure semantic composer for the Material 3 execution-settings editor.
//
// This module accepts only editor data and already-authenticated catalog
// observations.  It performs no provider, filesystem, planner, or publication
// I/O.  The caller remains responsible for saving the returned snapshot.
import { isDeepStrictEqual } from "node:util";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { TASK3_PLANNER_CODEC } from "./codexExecutionCatalog.ts";
import { TASK3_NATIVE_CODEC } from "./task3NativePolicy.ts";
import {
  assertExecutionContractDataBudget,
  createTypedExecutionProfile,
  parseTypedProviderCatalog,
  type Primitive,
  type TypedExecutionProfile,
  type TypedProviderCatalog,
} from "./providerExecutionContract.ts";
import {
  createExecutionPolicy,
  createExecutionRoleBinding,
  createRoleDefinition,
  createWorkflowTemplate,
  type ExecutionPolicyInput,
  type ExecutionPolicyVersion,
  type ExecutionRoleBindingVersion,
  type RoleDefinitionInput,
  type RoleDefinitionVersion,
  type SettingVersionRef,
  type WorkflowTemplateVersion,
} from "./executionAssignment.ts";
import {
  assertExecutionSettingsHistory,
  assertExecutionSettingsPublication,
  createExecutionSettings,
  parseExecutionSettings,
  type ExecutionSettings,
} from "./executionSettings.ts";

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const DIGEST = /^[0-9a-f]{64}$/;

export type VersionlessRoleDefinitionInput = Omit<RoleDefinitionInput, "version">;
export type VersionlessExecutionPolicyInput = Omit<ExecutionPolicyInput, "version">;

export interface WorkflowStepEdit {
  id: string;
  roleId: string;
  dependsOn: string[];
  contextFrom: string[];
}

export interface WorkflowEditInput {
  id: string;
  title: string;
  steps: WorkflowStepEdit[];
}

export interface ProfileEditInput {
  id: string;
  catalogHash: string;
  model: string;
  parameters: Record<string, Primitive>;
  requiredInputModalities: string[];
  requiredCapabilities: string[];
}

export type DefinitionChoice<T> =
  | { kind: "saved"; ref: SettingVersionRef }
  | { kind: "edit"; value: T };
export type ProfileChoice = DefinitionChoice<ProfileEditInput>;
export type RoleChoice = DefinitionChoice<VersionlessRoleDefinitionInput>;
export type WorkflowChoice = DefinitionChoice<WorkflowEditInput>;
export type PolicyChoice = DefinitionChoice<VersionlessExecutionPolicyInput>;
export type ExecutionProfileEditInput = ProfileEditInput;
export type WorkflowTemplateEditInput = WorkflowEditInput;

export interface ExecutionSettingsEdit {
  scope: { kind: "global" } | { kind: "project"; projectId: string };
  plannerRoleId: string;
  roles: RoleChoice[];
  profiles: ProfileChoice[];
  assignments: { roleId: string; profileId: string }[];
  workflow: WorkflowChoice;
  policy: PolicyChoice;
}
export type ExecutionSettingsDraft = ExecutionSettingsEdit;

function task3StarterModel(catalog: TypedProviderCatalog, capability: string, preferredModel?: string) {
  const candidates = catalog.models.flatMap(model => {
    const [effort] = model.parameterSchema.definitions;
    if (!model.inputModalities.includes("text") || !model.executionCapabilities.includes(capability) ||
      (capability === "interrupt" && model.executionCapabilities.includes("workspace-write")) ||
      model.parameterSchema.definitions.length !== 1 || effort?.name !== "effort" || effort.kind !== "enum" || !effort.choices.length) return [];
    return [{ model: model.model, effort: effort.choices.includes("medium") ? "medium" : effort.choices[0]! }];
  });
  return candidates.find(item => item.model === preferredModel) ?? candidates.find(item => item.effort === "medium") ?? candidates[0];
}

function task3StarterPair(verified: readonly TypedProviderCatalog[]) {
  const matching = (catalog: TypedProviderCatalog, codec: typeof TASK3_PLANNER_CODEC | typeof TASK3_NATIVE_CODEC) =>
    catalog.adapterId === codec.adapterId && catalog.adapterVersion === codec.adapterVersion && catalog.providerId === codec.providerId;
  for (const planner of verified) {
    if (!matching(planner, TASK3_PLANNER_CODEC)) continue;
    const planModel = task3StarterModel(planner, "interrupt");
    if (!planModel) continue;
    for (const worker of verified) {
      if (!matching(worker, TASK3_NATIVE_CODEC) || worker.accountRef !== planner.accountRef) continue;
      const workModel = task3StarterModel(worker, "workspace-write", planModel.model);
      if (workModel) return { planner, planModel, worker, workModel };
    }
  }
  return undefined;
}

/** Suggestions for a new editor only. Publication still requires live catalogs and review. */
export function initialExecutionSettingsDraft(catalogs: readonly TypedProviderCatalog[]) {
  const verified = catalogs.filter(catalog => catalog.accountIdentity === "verified");
  const pair = task3StarterPair(verified);
  const fallback = verified[0];
  const profile = (id: string, catalog: TypedProviderCatalog | undefined, model: string | undefined,
    parameters: ProfileEditInput["parameters"], requiredCapabilities: string[]): ProfileChoice =>
    ({ kind: "edit", value: { id, catalogHash: catalog?.hash ?? "", model: model ?? "", parameters, requiredInputModalities: ["text"], requiredCapabilities } });
  const draft: ExecutionSettingsEdit = {
    scope: { kind: "global" }, plannerRoleId: "planner",
    roles: [
      { kind: "edit", value: { id: "planner", title: "計画担当", instructions: "依頼を調査し、目的と確認方法を含む計画を作成してください。",
        inputs: ["request"], outputs: ["plan"], requiredInputModalities: ["text"], requiredCapabilities: [], access: "read-only" } },
      { kind: "edit", value: { id: "editor", title: "実装担当", instructions: "確認した計画に従って編集し、変更内容と検証結果を報告してください。",
        inputs: ["request", "plan"], outputs: ["diff", "verification"], requiredInputModalities: ["text"], requiredCapabilities: [], access: "workspace-write" } },
    ],
    profiles: pair ? [profile("planner-model", pair.planner, pair.planModel.model, { effort: pair.planModel.effort }, ["interrupt"]),
      profile("editor-model", pair.worker, pair.workModel.model, { effort: pair.workModel.effort }, ["workspace-write"])] :
      [profile("default-profile", fallback, fallback?.models[0]?.model, {}, [])],
    assignments: [{ roleId: "planner", profileId: pair ? "planner-model" : "default-profile" },
      { roleId: "editor", profileId: pair ? "editor-model" : "default-profile" }],
    workflow: { kind: "edit", value: { id: "default-workflow", title: "編集と検証", steps: [{ id: "edit", roleId: "editor", dependsOn: [], contextFrom: [] }] } },
    policy: { kind: "edit", value: { id: "default-policy", filesystem: "workspace-write", network: "denied", tools: ["provider-native"],
      verificationRequirements: ["fixed-check"], humanReview: "required" } },
  };
  return { draft, task3Ready: Boolean(pair) };
}

// These aliases make the editor contract easy to consume from code that uses
// the longer family-specific names while retaining one canonical union type.
export type RoleDefinitionChoice = RoleChoice;
export type WorkflowTemplateChoice = WorkflowChoice;
export type ExecutionPolicyChoice = PolicyChoice;
export type ExecutionProfileChoice = ProfileChoice;

function fail(message: string): never {
  throw new Error(`Execution settings editing: ${message}`);
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) fail(message);
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${name} must be a plain object`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(`${name} must be a plain object`);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail(`${name} has unsupported symbol fields`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) fail(`${name} fields must be data properties`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(row: Record<string, unknown>, expected: readonly string[], name: string): void {
  const actual = Reflect.ownKeys(row);
  if (actual.some(key => typeof key !== "string")) fail(`${name} has unsupported symbol fields`);
  const actualStrings = (actual as string[]).sort();
  const wanted = [...expected].sort();
  if (actualStrings.length !== wanted.length || actualStrings.some((key, index) => key !== wanted[index]))
    fail(`${name} fields invalid`);
}

function denseArray(value: unknown, name: string, minimum: number, maximum: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length < minimum || value.length > maximum)
    fail(`${name} list size or type invalid`);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes("length") || keys.some(key => {
    if (key === "length") return false;
    return typeof key !== "string" || !/^\d+$/.test(key) || Number(key) >= value.length;
  })) fail(`${name} must be a dense data list`);
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) fail(`${name} must be a dense data list`);
  }
  return value;
}

function token(value: unknown, name: string): string {
  if (typeof value !== "string" || !TOKEN.test(value)) fail(`${name} invalid`);
  return value;
}

function digest(value: unknown, name: string): string {
  if (typeof value !== "string" || !DIGEST.test(value)) fail(`${name} must be a lowercase SHA-256`);
  return value;
}

function positiveVersion(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100_000) fail(`${name} invalid`);
  return Number(value);
}

function parseRef(value: unknown, name: string): SettingVersionRef {
  const row = record(value, name);
  exactKeys(row, ["id", "version", "hash"], name);
  return { id: token(row.id, `${name}.id`), version: positiveVersion(row.version, `${name}.version`), hash: digest(row.hash, `${name}.hash`) };
}

function sameRef(a: SettingVersionRef, b: SettingVersionRef): boolean {
  return a.id === b.id && a.version === b.version && a.hash === b.hash;
}

function scopeKey(scope: ExecutionSettingsEdit["scope"]): string {
  return scope.kind === "global" ? "global" : `project:${scope.projectId}`;
}

function scopeKeyOfBinding(scope: ExecutionRoleBindingVersion["scope"]): string {
  return scope.kind === "global" ? "global" : `project:${scope.projectId}`;
}

function parseScope(value: unknown): ExecutionSettingsEdit["scope"] {
  const row = record(value, "scope");
  if (row.kind === "global") {
    exactKeys(row, ["kind"], "scope");
    return { kind: "global" };
  }
  exactKeys(row, ["kind", "projectId"], "scope");
  check(row.kind === "project", "scope kind invalid");
  return { kind: "project", projectId: token(row.projectId, "scope.projectId") };
}

function parseStringList(value: unknown, name: string): string[] {
  const values = denseArray(value, name, 0, 256).map((entry, index) => token(entry, `${name}[${index}]`));
  check(new Set(values).size === values.length, `${name} contains duplicate values`);
  return values;
}

function parseRoleEdit(value: unknown): VersionlessRoleDefinitionInput {
  const row = record(value, "role edit");
  exactKeys(row, ["id", "title", "instructions", "inputs", "outputs", "requiredInputModalities", "requiredCapabilities", "access"], "role edit");
  check(row.access === "read-only" || row.access === "workspace-write", "role edit access invalid");
  return {
    id: token(row.id, "role edit.id"),
    title: row.title as string,
    instructions: row.instructions as string,
    inputs: parseStringList(row.inputs, "role edit.inputs"),
    outputs: parseStringList(row.outputs, "role edit.outputs"),
    requiredInputModalities: parseStringList(row.requiredInputModalities, "role edit.requiredInputModalities"),
    requiredCapabilities: parseStringList(row.requiredCapabilities, "role edit.requiredCapabilities"),
    access: row.access,
  };
}

function parsePolicyEdit(value: unknown): VersionlessExecutionPolicyInput {
  const row = record(value, "policy edit");
  exactKeys(row, ["id", "filesystem", "network", "tools", "verificationRequirements", "humanReview"], "policy edit");
  check(row.filesystem === "read-only" || row.filesystem === "workspace-write", "policy edit filesystem invalid");
  check(row.network === "denied" || row.network === "allowed", "policy edit network invalid");
  check(row.humanReview === "required" || row.humanReview === "not-required", "policy edit humanReview invalid");
  return {
    id: token(row.id, "policy edit.id"),
    filesystem: row.filesystem,
    network: row.network,
    tools: parseStringList(row.tools, "policy edit.tools"),
    verificationRequirements: parseStringList(row.verificationRequirements, "policy edit.verificationRequirements"),
    humanReview: row.humanReview,
  };
}

function parseWorkflowEdit(value: unknown): WorkflowEditInput {
  const row = record(value, "workflow edit");
  exactKeys(row, ["id", "title", "steps"], "workflow edit");
  const steps = denseArray(row.steps, "workflow edit.steps", 1, 32).map((value, index) => {
    const step = record(value, `workflow edit.steps[${index}]`);
    exactKeys(step, ["id", "roleId", "dependsOn", "contextFrom"], `workflow edit.steps[${index}]`);
    return {
      id: token(step.id, `workflow edit.steps[${index}].id`),
      roleId: token(step.roleId, `workflow edit.steps[${index}].roleId`),
      dependsOn: parseStringList(step.dependsOn, `workflow edit.steps[${index}].dependsOn`),
      contextFrom: parseStringList(step.contextFrom, `workflow edit.steps[${index}].contextFrom`),
    };
  });
  check(new Set(steps.map(step => step.id)).size === steps.length, "workflow edit has duplicate step id");
  return { id: token(row.id, "workflow edit.id"), title: row.title as string, steps };
}

function parseProfileEdit(value: unknown): ProfileEditInput {
  const row = record(value, "profile edit");
  exactKeys(row, ["id", "catalogHash", "model", "parameters", "requiredInputModalities", "requiredCapabilities"], "profile edit");
  const parameters = record(row.parameters, "profile edit.parameters") as Record<string, Primitive>;
  return {
    id: token(row.id, "profile edit.id"),
    catalogHash: digest(row.catalogHash, "profile edit.catalogHash"),
    model: row.model as string,
    parameters,
    requiredInputModalities: parseStringList(row.requiredInputModalities, "profile edit.requiredInputModalities"),
    requiredCapabilities: parseStringList(row.requiredCapabilities, "profile edit.requiredCapabilities"),
  };
}

function parseChoice<T>(value: unknown, name: string, parseValue: (value: unknown) => T): DefinitionChoice<T> {
  const row = record(value, name);
  if (row.kind === "saved") {
    exactKeys(row, ["kind", "ref"], name);
    return { kind: "saved", ref: parseRef(row.ref, `${name}.ref`) };
  }
  exactKeys(row, ["kind", "value"], name);
  check(row.kind === "edit", `${name}.kind invalid`);
  return { kind: "edit", value: parseValue(row.value) };
}

interface ParsedDraft {
  scope: ExecutionSettingsEdit["scope"];
  plannerRoleId: string;
  roles: RoleChoice[];
  profiles: ProfileChoice[];
  assignments: { roleId: string; profileId: string }[];
  workflow: WorkflowChoice;
  policy: PolicyChoice;
}

function parseDraft(value: unknown): ParsedDraft {
  assertExecutionContractDataBudget(value);
  const row = record(value, "execution settings draft");
  exactKeys(row, ["scope", "plannerRoleId", "roles", "profiles", "assignments", "workflow", "policy"], "execution settings draft");
  const roles = denseArray(row.roles, "draft.roles", 1, 32).map(value =>
    parseChoice(value, "draft.roles[]", parseRoleEdit));
  const profiles = denseArray(row.profiles, "draft.profiles", 1, 128).map(value =>
    parseChoice(value, "draft.profiles[]", parseProfileEdit));
  const assignments = denseArray(row.assignments, "draft.assignments", 1, 32).map((value, index) => {
    const assignment = record(value, `draft.assignments[${index}]`);
    exactKeys(assignment, ["roleId", "profileId"], `draft.assignments[${index}]`);
    return { roleId: token(assignment.roleId, `draft.assignments[${index}].roleId`), profileId: token(assignment.profileId, `draft.assignments[${index}].profileId`) };
  });
  check(new Set(roles.map(choice => choice.kind === "saved" ? choice.ref.id : choice.value.id)).size === roles.length,
    "draft roles contain duplicate id");
  check(new Set(profiles.map(choice => choice.kind === "saved" ? choice.ref.id : choice.value.id)).size === profiles.length,
    "draft profiles contain duplicate id");
  check(new Set(assignments.map(assignment => assignment.roleId)).size === assignments.length,
    "draft assignments contain duplicate role id");
  return {
    scope: parseScope(row.scope), plannerRoleId: token(row.plannerRoleId, "draft.plannerRoleId"),
    roles, profiles, assignments,
    workflow: parseChoice(row.workflow, "draft.workflow", parseWorkflowEdit),
    policy: parseChoice(row.policy, "draft.policy", parsePolicyEdit),
  };
}

function exactVersion<T extends { id: string; version: number; hash: string }>(rows: readonly T[], wanted: SettingVersionRef, name: string): T {
  const found = rows.find(row => sameRef(row, wanted));
  check(found, `${name} reference is unknown`);
  return found;
}

function maxVersion<T extends { id: string; version: number }>(rows: readonly T[], id: string): number {
  return rows.reduce((maximum, row) => row.id === id ? Math.max(maximum, row.version) : maximum, 0);
}

function withoutVersionAndHash<T extends { version: number; hash: string }>(value: T): Omit<T, "version" | "hash"> {
  const { version: _version, hash: _hash, ...core } = value;
  return core as Omit<T, "version" | "hash">;
}

function sameDefinition<T extends { version: number; hash: string }>(a: T, b: T): boolean {
  return isDeepStrictEqual(withoutVersionAndHash(a), withoutVersionAndHash(b));
}

function reuseDefinition<T extends { id: string; version: number; hash: string }>(rows: readonly T[], candidate: T): T | undefined {
  return rows.filter(row => row.id === candidate.id && sameDefinition(row, candidate))
    .sort((a, b) => b.version - a.version)[0];
}

function refOf(value: { id: string; version: number; hash: string }): SettingVersionRef {
  return { id: value.id, version: value.version, hash: value.hash };
}

function resolveRoleChoice(choice: RoleChoice, previous: ExecutionSettings | null): RoleDefinitionVersion {
  if (choice.kind === "saved") {
    check(previous !== null, "saved role requires a previous settings snapshot");
    return exactVersion(previous.roles, choice.ref, "saved role");
  }
  const version = maxVersion(previous?.roles ?? [], choice.value.id) + 1;
  const candidate = createRoleDefinition({ ...choice.value, version });
  const reused = reuseDefinition(previous?.roles ?? [], candidate);
  return reused ?? candidate;
}

function resolvePolicyChoice(choice: PolicyChoice, previous: ExecutionSettings | null): ExecutionPolicyVersion {
  if (choice.kind === "saved") {
    check(previous !== null, "saved policy requires a previous settings snapshot");
    return exactVersion(previous.policies, choice.ref, "saved policy");
  }
  const version = maxVersion(previous?.policies ?? [], choice.value.id) + 1;
  const candidate = createExecutionPolicy({ ...choice.value, version });
  const reused = reuseDefinition(previous?.policies ?? [], candidate);
  return reused ?? candidate;
}

function resolveWorkflowChoice(choice: WorkflowChoice, roles: readonly RoleDefinitionVersion[], previous: ExecutionSettings | null): WorkflowTemplateVersion {
  const roleById = new Map(roles.map(role => [role.id, role]));
  if (choice.kind === "saved") {
    check(previous !== null, "saved workflow requires a previous settings snapshot");
    const workflow = exactVersion(previous.workflows, choice.ref, "saved workflow");
    for (const step of workflow.steps) {
      const role = roleById.get(step.role.id);
      check(role && sameRef(refOf(role), step.role), "saved workflow role does not resolve to the selected role");
    }
    return workflow;
  }
  const steps = choice.value.steps.map(step => {
    const role = roleById.get(step.roleId);
    check(role, `workflow role ${step.roleId} is not selected`);
    return { id: step.id, role: refOf(role), dependsOn: step.dependsOn, contextFrom: step.contextFrom };
  });
  const version = maxVersion(previous?.workflows ?? [], choice.value.id) + 1;
  const candidate = createWorkflowTemplate({ id: choice.value.id, title: choice.value.title, version, steps });
  const reused = reuseDefinition(previous?.workflows ?? [], candidate);
  return reused ?? candidate;
}

function findCatalog(byHash: Map<string, TypedProviderCatalog>, hash: string): TypedProviderCatalog | undefined {
  return byHash.get(hash);
}

function resolveProfileChoice(choice: ProfileChoice, previous: ExecutionSettings | null,
  observedByHash: Map<string, TypedProviderCatalog>): TypedExecutionProfile {
  if (choice.kind === "saved") {
    check(previous !== null, "saved profile requires a previous settings snapshot");
    return exactVersion(previous.profiles, choice.ref, "saved profile");
  }

  // A semantic match is deliberately checked against an existing profile
  // before requiring a current observation.  This is the offline rollback
  // path: selecting the same profile again must not manufacture a version.
  // Running the factory against the historical catalog also validates the
  // draft parameter values before deciding that it is the same definition.
  const historicalCatalog = previous?.catalogs.find(catalog => catalog.hash === choice.value.catalogHash);
  if (historicalCatalog) {
    const historicalCandidate = createTypedExecutionProfile({
      id: choice.value.id,
      version: maxVersion(previous?.profiles ?? [], choice.value.id) + 1,
      adapterId: historicalCatalog.adapterId,
      adapterVersion: historicalCatalog.adapterVersion,
      providerId: historicalCatalog.providerId,
      accountRef: historicalCatalog.accountRef,
      model: choice.value.model,
      parameters: choice.value.parameters,
      requiredInputModalities: choice.value.requiredInputModalities,
      requiredCapabilities: choice.value.requiredCapabilities,
    }, historicalCatalog);
    const existing = reuseDefinition(previous?.profiles ?? [], historicalCandidate);
    if (existing) return existing;
  }

  const observed = findCatalog(observedByHash, choice.value.catalogHash);
  check(observed, "edited profile catalog is not an observed catalog");
  check(observed.accountIdentity === "verified", "edited profile requires a verified catalog observation");
  const version = maxVersion(previous?.profiles ?? [], choice.value.id) + 1;
  const candidate = createTypedExecutionProfile({
    id: choice.value.id,
    version,
    adapterId: observed.adapterId,
    adapterVersion: observed.adapterVersion,
    providerId: observed.providerId,
    accountRef: observed.accountRef,
    model: choice.value.model,
    parameters: choice.value.parameters,
    requiredInputModalities: choice.value.requiredInputModalities,
    requiredCapabilities: choice.value.requiredCapabilities,
  }, observed);
  const reused = reuseDefinition(previous?.profiles ?? [], candidate);
  return reused ?? candidate;
}

function bindingStableId(scope: ExecutionSettingsEdit["scope"], roleId: string): string {
  return `binding-${canonicalTaskBindingHash({ scope, roleId })}`;
}

function bindingMatches(binding: ExecutionRoleBindingVersion, scope: ExecutionSettingsEdit["scope"], role: RoleDefinitionVersion,
  profile: TypedExecutionProfile): boolean {
  return scopeKeyOfBinding(binding.scope) === scopeKey(scope) && sameRef(binding.role, refOf(role)) &&
    binding.profile.hash === profile.hash && isDeepStrictEqual(binding.profile, profile);
}

function selectedBindingForScope(previous: ExecutionSettings, scope: ExecutionSettingsEdit["scope"], roleId: string): ExecutionRoleBindingVersion | undefined {
  const bindings = new Map(previous.bindings.map(binding => [JSON.stringify(refOf(binding)), binding]));
  return previous.selectedBindings.map(selected => bindings.get(JSON.stringify(selected)))
    .find(binding => binding && scopeKeyOfBinding(binding.scope) === scopeKey(scope) && binding.role.id === roleId);
}

function resolveBinding(scope: ExecutionSettingsEdit["scope"], role: RoleDefinitionVersion, profile: TypedExecutionProfile,
  previous: ExecutionSettings | null, allBindings: readonly ExecutionRoleBindingVersion[]): ExecutionRoleBindingVersion {
  const prior = previous?.bindings.filter(binding => scopeKeyOfBinding(binding.scope) === scopeKey(scope) && binding.role.id === role.id) ?? [];
  const reused = prior.filter(binding => bindingMatches(binding, scope, role, profile)).sort((a, b) => b.version - a.version)[0];
  if (reused) return reused;
  const selected = previous && selectedBindingForScope(previous, scope, role.id);
  const latest = [...prior].sort((a, b) => b.version - a.version)[0];
  const id = selected?.id ?? latest?.id ?? bindingStableId(scope, role.id);
  const candidate = createExecutionRoleBinding({
    id,
    version: maxVersion(allBindings, id) + 1,
    scope,
    role: refOf(role),
    profile,
  });
  return candidate;
}

function assertAssignments(draft: ParsedDraft, roles: readonly RoleDefinitionVersion[], profiles: readonly TypedExecutionProfile[]): Map<string, TypedExecutionProfile> {
  const roleIds = new Set(roles.map(role => role.id));
  const profileById = new Map(profiles.map(profile => [profile.id, profile]));
  check(draft.assignments.length === roles.length, "role-profile assignments are incomplete or have extra entries");
  for (const assignment of draft.assignments) {
    check(roleIds.has(assignment.roleId), `assignment role ${assignment.roleId} is unknown`);
    check(profileById.has(assignment.profileId), `assignment profile ${assignment.profileId} is unknown`);
  }
  check(new Set(draft.assignments.map(assignment => assignment.roleId)).size === roleIds.size,
    "role-profile assignments do not cover every selected role");
  return profileById;
}

function assertCapabilities(roles: readonly RoleDefinitionVersion[], profiles: Map<string, TypedExecutionProfile>,
  assignments: readonly { roleId: string; profileId: string }[], policy: ExecutionPolicyVersion): void {
  for (const assignment of assignments) {
    const role = roles.find(candidate => candidate.id === assignment.roleId)!;
    const profile = profiles.get(assignment.profileId)!;
    check(role.requiredInputModalities.every(modality => profile.capabilityEvidence.inputModalities.includes(modality)),
      `profile for role ${role.id} lacks a required input modality`);
    check(role.requiredCapabilities.every(capability => profile.capabilityEvidence.executionCapabilities.includes(capability)),
      `profile for role ${role.id} lacks a required capability`);
    if (role.access === "workspace-write") {
      check(policy.filesystem === "workspace-write" && profile.capabilityEvidence.executionCapabilities.includes("workspace-write"),
        `workspace-write role ${role.id} exceeds policy or profile capability`);
      check(policy.verificationRequirements.length > 0 && policy.humanReview === "required",
        `workspace-write role ${role.id} requires verification and human review`);
    }
  }
}

function catalogMap(catalogs: readonly TypedProviderCatalog[]): Map<string, TypedProviderCatalog> {
  assertExecutionContractDataBudget(catalogs);
  const parsed = denseArray(catalogs, "catalog observations", 0, 1024).map(value => parseTypedProviderCatalog(value));
  const byHash = new Map<string, TypedProviderCatalog>();
  for (const catalog of parsed) {
    check(!byHash.has(catalog.hash), "catalog observations contain a duplicate hash");
    byHash.set(catalog.hash, catalog);
  }
  return byHash;
}

/** Compose the next immutable settings snapshot from one complete editor draft. */
export function composeExecutionSettingsEdit(previous: ExecutionSettings | null, draft: ExecutionSettingsEdit,
  catalogs: readonly TypedProviderCatalog[]): ExecutionSettings {
  const before = previous === null ? null : parseExecutionSettings(previous);
  const parsed = parseDraft(draft);
  const observedByHash = catalogMap(catalogs);

  if (before === null) check(parsed.scope.kind === "global", "the initial project selection requires a global baseline");
  if (parsed.scope.kind === "project") {
    check(before !== null, "a project selection requires a global baseline");
    check(before.selections.some(selection => selection.scope.kind === "global"), "a project selection requires a global baseline");
  }

  const roles = parsed.roles.map(choice => resolveRoleChoice(choice, before));
  const profiles = parsed.profiles.map(choice => resolveProfileChoice(choice, before, observedByHash));
  const profileById = assertAssignments(parsed, roles, profiles);
  const workflow = resolveWorkflowChoice(parsed.workflow, roles, before);
  const policy = resolvePolicyChoice(parsed.policy, before);
  const planner = roles.find(role => role.id === parsed.plannerRoleId);
  check(planner, "planner role is not selected");
  assertCapabilities(roles, profileById, parsed.assignments, policy);

  const allBindings = [...(before?.bindings ?? [])];
  const targetBindings = new Map<string, ExecutionRoleBindingVersion>();
  for (const assignment of parsed.assignments) {
    const role = roles.find(candidate => candidate.id === assignment.roleId)!;
    const profile = profileById.get(assignment.profileId)!;
    const binding = resolveBinding(parsed.scope, role, profile, before, allBindings);
    if (!allBindings.some(candidate => candidate.hash === binding.hash)) allBindings.push(binding);
    targetBindings.set(role.id, binding);
  }

  const previousBindingByRef = new Map((before?.bindings ?? []).map(binding => [JSON.stringify(refOf(binding)), binding]));
  const selectedBindings = (before?.selectedBindings ?? []).filter(selected => {
    const binding = previousBindingByRef.get(JSON.stringify(selected));
    return !binding || scopeKeyOfBinding(binding.scope) !== scopeKey(parsed.scope);
  });
  for (const binding of targetBindings.values()) selectedBindings.push(refOf(binding));

  const selection = {
    scope: parsed.scope,
    planner: refOf(planner),
    workflow: refOf(workflow),
    policy: refOf(policy),
  };
  const selections = [...(before?.selections ?? []).filter(existing => scopeKey(existing.scope) !== scopeKey(parsed.scope)), selection];

  const profileCatalogs = profiles.map(profile => {
    const existing = before?.catalogs.find(catalog => catalog.hash === profile.catalogHash);
    if (existing) return existing;
    const observed = observedByHash.get(profile.catalogHash);
    check(observed, "profile catalog is not available in current observations");
    return observed;
  });
  const catalogsByHash = new Map<string, TypedProviderCatalog>();
  for (const catalog of [...(before?.catalogs ?? []), ...profileCatalogs]) catalogsByHash.set(catalog.hash, catalog);

  const next = createExecutionSettings({
    version: (before?.version ?? 0) + 1,
    previousSettingsHash: before?.hash ?? null,
    roles: [...(before?.roles ?? []), ...roles.filter(role => !(before?.roles ?? []).some(old => old.hash === role.hash))],
    workflows: [...(before?.workflows ?? []), ...([workflow].filter(value => !(before?.workflows ?? []).some(old => old.hash === value.hash)))],
    profiles: [...(before?.profiles ?? []), ...profiles.filter(profile => !(before?.profiles ?? []).some(old => old.hash === profile.hash))],
    bindings: allBindings,
    policies: [...(before?.policies ?? []), ...([policy].filter(value => !(before?.policies ?? []).some(old => old.hash === value.hash)))],
    catalogs: [...catalogsByHash.values()],
    selectedBindings,
    selections,
  });
  assertExecutionSettingsHistory(before, next);
  assertExecutionSettingsPublication(before, next, [...observedByHash.values()]);
  return next;
}

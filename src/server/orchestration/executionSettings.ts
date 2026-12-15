// Complete immutable settings saved by the human configuration publisher.
// Parsing/resolution grants no planner, Task, provider or execution authority.
import { isDeepStrictEqual } from "node:util";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { assertExecutionContractDataBudget, assertTypedExecutionProfileTrustedCatalog,
  parseTypedExecutionProfile, parseTypedProviderCatalog, type TypedExecutionProfile,
  type TypedProviderCatalog } from "./providerExecutionContract.ts";
import { parseRoleDefinition, parseWorkflowTemplate, parseExecutionPolicy, parseExecutionRoleBinding,
  type SettingVersionRef, type RoleDefinitionVersion, type WorkflowTemplateVersion,
  type ExecutionPolicyVersion, type ExecutionRoleBindingVersion, type AssignmentBindingSources } from "./executionAssignment.ts";

export interface ExecutionSettingsSelection {
  scope: { kind: "global" } | { kind: "project"; projectId: string };
  planner: SettingVersionRef; workflow: SettingVersionRef; policy: SettingVersionRef;
}
export interface ExecutionSettingsInput {
  version: number; previousSettingsHash: string | null; roles: RoleDefinitionVersion[]; workflows: WorkflowTemplateVersion[];
  profiles: TypedExecutionProfile[]; bindings: ExecutionRoleBindingVersion[];
  policies: ExecutionPolicyVersion[]; catalogs: TypedProviderCatalog[];
  selectedBindings: SettingVersionRef[]; selections: ExecutionSettingsSelection[];
}
export interface ExecutionSettings extends ExecutionSettingsInput {
  schema: "negi-execution-settings/1"; state: "staged"; hash: string;
}
const fields = ["version", "previousSettingsHash", "roles", "workflows", "profiles", "bindings", "policies", "catalogs", "selectedBindings", "selections"];
export const EXECUTION_SETTINGS_MAX_BYTES = 320_000;
const token = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Execution settings: " + message); }
function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), "object required"); return value as Record<string, unknown>;
}
function keys(row: Record<string, unknown>, wanted: string[]) {
  check(Object.keys(row).sort().join() === [...wanted].sort().join(), "fields invalid");
}
function list(value: unknown, minimum = 0, maximum = 128): unknown[] {
  check(Array.isArray(value) && value.length >= minimum && value.length <= maximum, "list size invalid"); return value;
}
function ref(value: unknown): SettingVersionRef {
  const row = object(value); keys(row, ["id", "version", "hash"]);
  check(typeof row.id === "string" && token.test(row.id) && Number.isSafeInteger(row.version) && Number(row.version) >= 1 &&
    Number(row.version) <= 100000 && typeof row.hash === "string" && /^[0-9a-f]{64}$/.test(row.hash), "reference invalid");
  return { id: row.id, version: Number(row.version), hash: row.hash };
}
function same(a: SettingVersionRef, b: SettingVersionRef) { return a.id === b.id && a.version === b.version && a.hash === b.hash; }
function compare(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0; }
function versions<T extends SettingVersionRef>(raw: unknown, parse: (value: unknown) => T, maximum = 128): T[] {
  const rows = list(raw, 1, maximum).map(parse).sort((a, b) => compare(a.id, b.id) || a.version - b.version);
  const latest = new Map<string, number>();
  for (const row of rows) {
    check(row.version === (latest.get(row.id) ?? 0) + 1, "definition history has a gap or duplicate"); latest.set(row.id, row.version);
  }
  return rows;
}
function exact<T extends SettingVersionRef>(rows: T[], wanted: SettingVersionRef): T {
  const found = rows.find(row => same(row, wanted)); check(found, "exact definition missing"); return found;
}
function scopeKey(scope: ExecutionSettingsSelection["scope"]) { return scope.kind === "global" ? "global" : "project:" + scope.projectId; }
function selection(value: unknown): ExecutionSettingsSelection {
  const row = object(value); keys(row, ["scope", "planner", "workflow", "policy"]); const scope = object(row.scope);
  let parsed: ExecutionSettingsSelection["scope"];
  if (scope.kind === "global") { keys(scope, ["kind"]); parsed = { kind: "global" }; }
  else { keys(scope, ["kind", "projectId"]); check(scope.kind === "project" && typeof scope.projectId === "string" && token.test(scope.projectId), "scope invalid");
    parsed = { kind: "project", projectId: scope.projectId }; }
  return { scope: parsed, planner: ref(row.planner), workflow: ref(row.workflow), policy: ref(row.policy) };
}
function core(value: unknown): Omit<ExecutionSettings, "hash"> {
  assertExecutionContractDataBudget(value);
  const row = object(value); keys(row, fields);
  check(Number.isSafeInteger(row.version) && Number(row.version) >= 1 && Number(row.version) <= 100000, "version invalid");
  check(row.previousSettingsHash === null || typeof row.previousSettingsHash === "string" && /^[0-9a-f]{64}$/.test(row.previousSettingsHash), "previous settings hash invalid");
  const roles = versions(row.roles, parseRoleDefinition), workflows = versions(row.workflows, parseWorkflowTemplate, 64),
    profiles = versions(row.profiles, parseTypedExecutionProfile), bindings = versions(row.bindings, parseExecutionRoleBinding, 256),
    policies = versions(row.policies, parseExecutionPolicy, 64);
  const catalogs = list(row.catalogs, 1).map(parseTypedProviderCatalog).sort((a, b) => compare(a.hash, b.hash));
  check(new Set(catalogs.map(c => c.hash)).size === catalogs.length, "duplicate catalog");
  for (const profile of profiles) {
    const catalog = catalogs.find(c => c.hash === profile.catalogHash); check(catalog, "original catalog missing");
    assertTypedExecutionProfileTrustedCatalog(profile, catalog); check(catalog.accountIdentity === "verified", "verified account required");
  }
  for (const binding of bindings) {
    check(binding.scope.kind !== "task", "Task binding cannot be a saved default");
    exact(roles, binding.role); check(isDeepStrictEqual(exact(profiles, binding.profile), binding.profile), "binding profile differs");
  }
  for (const workflow of workflows) for (const step of workflow.steps) exact(roles, step.role);
  const selectedBindings = list(row.selectedBindings, 1, 256).map(ref).sort((a, b) => compare(a.id, b.id) || a.version - b.version);
  const active = selectedBindings.map(wanted => exact(bindings, wanted));
  check(new Set(active.map(b => JSON.stringify([b.scope, b.role.id]))).size === active.length, "ambiguous selected binding");
  const selections = list(row.selections, 1, 21).map(selection).sort((a, b) => compare(scopeKey(a.scope), scopeKey(b.scope)));
  check(new Set(selections.map(s => scopeKey(s.scope))).size === selections.length, "duplicate selection scope");
  for (const selected of selections) { exact(roles, selected.planner); exact(workflows, selected.workflow); exact(policies, selected.policy); }
  const result = { schema: "negi-execution-settings/1" as const, state: "staged" as const, version: Number(row.version), roles, workflows,
    previousSettingsHash: row.previousSettingsHash as string | null, profiles, bindings, policies, catalogs, selectedBindings, selections };
  check(Buffer.byteLength(JSON.stringify(result), "utf8") + 74 <= EXECUTION_SETTINGS_MAX_BYTES, "snapshot exceeds byte bound");
  assertExecutionContractDataBudget(result); return result;
}
export function createExecutionSettings(input: ExecutionSettingsInput): ExecutionSettings {
  const parsed = core(input),result={ ...parsed, hash: canonicalTaskBindingHash(parsed) };
  assertExecutionContractDataBudget(result);return result;
}
export function parseExecutionSettings(value: unknown): ExecutionSettings {
  assertExecutionContractDataBudget(value);
  const row = object(value); keys(row, ["schema", "state", ...fields, "hash"]);
  check(row.schema === "negi-execution-settings/1" && row.state === "staged", "schema or state unsupported");
  const { schema: ignoredSchema, state: ignoredState, hash, ...input } = row;
  const parsed = core(input); check(canonicalTaskBindingHash(parsed) === hash, "hash differs"); return { ...parsed, hash: String(hash) };
}
/** Append definitions; change only the explicit selected references. Returning
 * to an older choice appends a new snapshot and retains all prior definitions. */
export function assertExecutionSettingsHistory(previous: ExecutionSettings | null, next: ExecutionSettings): void {
  const after = parseExecutionSettings(next), before = previous ? parseExecutionSettings(previous) : null;
  check(after.version === (before?.version ?? 0) + 1, "snapshot history has a gap");
  check(after.previousSettingsHash === (before?.hash ?? null), "previous settings hash differs");
  if (before) for (const key of ["roles", "workflows", "profiles", "bindings", "policies", "catalogs"] as const)
    for (const old of before[key]) check(after[key].some(item => item.hash === old.hash && isDeepStrictEqual(item, old)), "immutable definition removed or rewritten");
}
/** Only the publisher can authenticate these observations. New profiles and
 * catalogs must match its current observations; restored pins work offline. */
export function assertExecutionSettingsPublication(previous: ExecutionSettings | null, next: ExecutionSettings,
  observations: readonly TypedProviderCatalog[]): void {
  assertExecutionSettingsHistory(previous, next);
  const observed = observations.map(parseTypedProviderCatalog);
  for (const catalog of next.catalogs) if (!previous?.catalogs.some(c => c.hash === catalog.hash))
    check(observed.some(c => isDeepStrictEqual(c, catalog)), "new catalog has no trusted observation");
  for (const profile of next.profiles) if (!previous?.profiles.some(p => p.hash === profile.hash)) {
    const catalog = observed.find(c => c.hash === profile.catalogHash); check(catalog, "new profile has no current catalog");
    assertTypedExecutionProfileTrustedCatalog(profile, catalog);
  }
}
/** Saved defaults contain no Task override and no planner receipt. A future
 * Task participant must authenticate its planner and obtain fresh admission. */
export function resolveExecutionSettings(settings: ExecutionSettings, projectId: string) {
  const parsed = parseExecutionSettings(settings); check(token.test(projectId), "project identity invalid");
  const selected = parsed.selections.find(s => s.scope.kind === "project" && s.scope.projectId === projectId) ??
    parsed.selections.find(s => s.scope.kind === "global"); check(selected, "project has no selection");
  const workflow = exact(parsed.workflows, selected.workflow), policy = exact(parsed.policies, selected.policy);
  const refs = new Map(workflow.steps.map(step => [step.role.id, step.role]));
  for (const step of workflow.steps) check(same(refs.get(step.role.id)!, step.role), "workflow uses different versions of one role");
  if (refs.has(selected.planner.id)) check(same(refs.get(selected.planner.id)!, selected.planner), "planner role version differs");
  refs.set(selected.planner.id, selected.planner);
  const active = parsed.selectedBindings.map(wanted => exact(parsed.bindings, wanted)), roles = [...refs.values()].map(wanted => exact(parsed.roles, wanted));
  const sources: AssignmentBindingSources = { global: [], project: [], task: [] };
  for (const role of roles) {
    const binding = active.find(b => b.role.id === role.id && b.scope.kind === "project" && b.scope.projectId === projectId) ??
      active.find(b => b.role.id === role.id && b.scope.kind === "global"); check(binding, "role has no selected binding");
    check(same(binding.role, role), "selected binding role version differs");
    const capability = binding.profile.capabilityEvidence;
    check(role.requiredInputModalities.every(m => capability.inputModalities.includes(m)) &&
      role.requiredCapabilities.every(c => capability.executionCapabilities.includes(c)), "role capability missing");
    if (role.access === "workspace-write") check(policy.filesystem === "workspace-write" && capability.executionCapabilities.includes("workspace-write") &&
      policy.verificationRequirements.length > 0 && policy.humanReview === "required", "writer policy or capability missing");
    if (binding.scope.kind === "global") sources.global.push(binding); else sources.project.push(binding);
  }
  const used = new Set([...sources.global, ...sources.project].map(b => b.profile.catalogHash));
  return { settingsHash: parsed.hash, state: "staged" as const, planner: selected.planner, roleDefinitions: roles, workflow, policy,
    sources, catalogs: parsed.catalogs.filter(c => used.has(c.hash)) };
}
export function assertExecutionSettingsProjects(settings: ExecutionSettings, projectIds: string[], activeProjectIds: string[] = projectIds): void {
  const parsed = parseExecutionSettings(settings);
  for (const binding of parsed.bindings) if (binding.scope.kind === "project") check(projectIds.includes(binding.scope.projectId), "binding project missing");
  for (const selected of parsed.selections) {
    if (selected.scope.kind === "project") check(projectIds.includes(selected.scope.projectId), "selection project missing");
  }
  for(const id of activeProjectIds){check(projectIds.includes(id),"active project missing from history");resolveExecutionSettings(parsed,id);}
}

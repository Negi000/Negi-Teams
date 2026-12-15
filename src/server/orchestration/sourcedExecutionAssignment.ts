// A fixed assignment includes its complete authenticated settings source.
// Parsing does not authenticate that source or grant execution authority.
import { isDeepStrictEqual } from "node:util";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { createExecutionAssignment, parseExecutionAssignment, createExecutionRoleBinding,
  type ExecutionAssignment, type AssignmentPlannerProvenance, type SettingVersionRef } from "./executionAssignment.ts";
import { parseExecutionSettings, resolveExecutionSettings } from "./executionSettings.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";

export type ExecutionSettingsSource = SavedExecutionSettings["source"];
export interface TaskExecutionOverride { role: SettingVersionRef; profile: SettingVersionRef }
export interface SourcedAssignmentInput {
  runId: string; projectId: string; configuration: { version: number; hash: string };
  contractSha256: string; contextSha256: string; baseSha: string; planner: AssignmentPlannerProvenance;
}
export interface SourcedExecutionAssignment extends Omit<ExecutionAssignment, "schema" | "hash"> {
  schema: "negi-execution-assignment/2";
  settingsSource: ExecutionSettingsSource;
  taskOverrides: TaskExecutionOverride[];
  hash: string;
}
const baseFields = ["runId", "projectId", "configuration", "roles", "workflow", "policy", "contractSha256", "contextSha256", "baseSha", "planner"];
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Sourced assignment: " + message); }
function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), "object required"); return value as Record<string, unknown>;
}
function keys(row: Record<string, unknown>, expected: string[]) { check(Object.keys(row).sort().join() === [...expected].sort().join(), "fields invalid"); }
function digest(value: unknown): string { check(typeof value === "string" && /^[0-9a-f]{64}$/.test(value), "hash invalid"); return value; }
function version(value: unknown): number { check(Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 100000, "version invalid"); return Number(value); }
function ref(value: unknown): SettingVersionRef {
  const row = object(value); keys(row, ["id", "version", "hash"]);
  check(typeof row.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(row.id), "reference identity invalid");
  return { id: row.id, version: version(row.version), hash: digest(row.hash) };
}
function identityRef(value: SettingVersionRef): SettingVersionRef { return { id: value.id, version: value.version, hash: value.hash }; }
export function parseExecutionSettingsSource(value: unknown): ExecutionSettingsSource {
  assertExecutionContractDataBudget(value);
  const row = object(value); keys(row, ["requestId", "configuration", "previewSha256", "settingsHash"]);
  check(typeof row.requestId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(row.requestId), "publication request invalid");
  const configuration = object(row.configuration); keys(configuration, ["version", "hash"]);
  return { requestId: row.requestId, configuration: { version: version(configuration.version), hash: digest(configuration.hash) },
    previewSha256: digest(row.previewSha256), settingsHash: digest(row.settingsHash) };
}
function overrides(value: unknown): TaskExecutionOverride[] {
  check(Array.isArray(value) && value.length <= 32, "override count invalid");
  const parsed = value.map(item => { const row = object(item); keys(row, ["role", "profile"]); return { role: ref(row.role), profile: ref(row.profile) }; })
    .sort((a, b) => a.role.id < b.role.id ? -1 : a.role.id > b.role.id ? 1 : 0);
  check(new Set(parsed.map(item => item.role.id)).size === parsed.length, "duplicate Task override"); return parsed;
}
function core(assignment: ExecutionAssignment, source: ExecutionSettingsSource, selected: TaskExecutionOverride[]): Omit<SourcedExecutionAssignment, "hash"> {
  const { schema: ignoredSchema, hash: ignoredHash, ...body } = assignment;
  check(source.configuration.version <= assignment.configuration.version &&
    (source.configuration.version !== assignment.configuration.version || source.configuration.hash === assignment.configuration.hash), "settings source is newer or differs at the same revision");
  for (const selectedRole of selected) {
    const role = assignment.roles.find(row => row.definition.id === selectedRole.role.id);
    check(role && isDeepStrictEqual(identityRef(role.definition), selectedRole.role) && isDeepStrictEqual(identityRef(role.binding.profile), selectedRole.profile) &&
      role.binding.scope.kind === "task", "Task override differs from fixed binding");
  }
  check(assignment.roles.filter(row => row.binding.scope.kind === "task").length === selected.length, "unrecorded Task override");
  return { schema: "negi-execution-assignment/2", ...body, settingsSource: source, taskOverrides: selected };
}
export function parseSourcedExecutionAssignment(value: unknown): SourcedExecutionAssignment {
  assertExecutionContractDataBudget(value);
  const row = object(value); keys(row, ["schema", ...baseFields, "settingsSource", "taskOverrides", "hash"]);
  check(row.schema === "negi-execution-assignment/2", "schema unsupported");
  const original = { schema: "negi-execution-assignment/1", ...Object.fromEntries(baseFields.map(key => [key, row[key]])) };
  const assignment = parseExecutionAssignment({ ...original, hash: canonicalTaskBindingHash(original) });
  const result = core(assignment, parseExecutionSettingsSource(row.settingsSource), overrides(row.taskOverrides));
  check(canonicalTaskBindingHash(result) === digest(row.hash), "content hash differs");
  const output = { ...result, hash: String(row.hash) }; assertExecutionContractDataBudget(output); return output;
}
/** Caller must obtain saved from an authenticated publication under admission.
 * Task overrides can only select complete profiles present in that snapshot. */
export function createSourcedExecutionAssignment(input: SourcedAssignmentInput, saved: SavedExecutionSettings,
  taskOverrides: TaskExecutionOverride[] = []): SourcedExecutionAssignment {
  assertExecutionContractDataBudget([input, saved, taskOverrides]);
  keys(object(input), ["runId", "projectId", "configuration", "contractSha256", "contextSha256", "baseSha", "planner"]);
  keys(object(saved), ["source", "settings"]);
  const source = parseExecutionSettingsSource(saved.source), settings = parseExecutionSettings(saved.settings);
  check(settings.hash === source.settingsHash, "snapshot differs from source");
  const resolved = resolveExecutionSettings(settings, input.projectId), selected = overrides(taskOverrides);
  for (const choice of selected) {
    const role = resolved.roleDefinitions.find(row => row.id === choice.role.id);
    const profile = settings.profiles.find(row => row.id === choice.profile.id && row.version === choice.profile.version && row.hash === choice.profile.hash);
    check(role && isDeepStrictEqual(identityRef(role), choice.role) && profile, "override role or profile missing from original snapshot");
    resolved.sources.task.push(createExecutionRoleBinding({ id: "task-" + canonicalTaskBindingHash({ runId: input.runId, role: choice.role, source }).slice(0, 64),
      version: 1, scope: { kind: "task", runId: input.runId, projectId: input.projectId }, role: choice.role, profile }));
  }
  const replaced = new Set(selected.map(choice => choice.role.id));
  const used = new Set([...resolved.sources.global, ...resolved.sources.project].filter(binding => !replaced.has(binding.role.id))
    .concat(resolved.sources.task).map(binding => binding.profile.catalogHash));
  const assignment = createExecutionAssignment({ ...input, roleDefinitions: resolved.roleDefinitions, workflow: resolved.workflow, policy: resolved.policy },
    resolved.sources, settings.catalogs.filter(catalog => used.has(catalog.hash)));
  const result = core(assignment, source, selected), output = { ...result, hash: canonicalTaskBindingHash(result) };
  assertExecutionContractDataBudget(output); return output;
}
/** This comparison grants no authority: saved must already be authenticated. */
export function assertSourcedAssignmentSavedSettings(assignment: SourcedExecutionAssignment, saved: SavedExecutionSettings): void {
  const pinned = parseSourcedExecutionAssignment(assignment);
  check(isDeepStrictEqual(pinned.settingsSource, parseExecutionSettingsSource(saved.source)), "complete publication source differs");
  const rebuilt = createSourcedExecutionAssignment({ runId: pinned.runId, projectId: pinned.projectId, configuration: pinned.configuration,
    contractSha256: pinned.contractSha256, contextSha256: pinned.contextSha256, baseSha: pinned.baseSha, planner: pinned.planner }, saved, pinned.taskOverrides);
  check(isDeepStrictEqual(pinned, rebuilt), "assignment differs from original saved choices");
}

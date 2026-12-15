// Immutable Task model pins. This module validates a finalized structural
// binding; it does not authenticate the caller or publish execution authority.
// The caller must authenticate the origin, project configuration, permission
// policy and context, then resolve each pin from trusted catalogs before
// creating a run. The Task writer remains held until all participants support
// this schema and its fixed binding.
import { createHash } from "node:crypto";
import {
  parseModelRegistry,
  parseExecutionProfile,
  assertExecutionProfileTrustedCatalog,
  resolveRoleProfile,
  type ExecutionProfileVersion,
  type ModelRegistry,
  type ProviderCatalog,
  type RoleBinding,
} from "./modelRegistry.ts";

export const FINALIZED_RUN_BINDING_SCHEMA = "negi-finalized-run-binding/1" as const;
const TASK_OVERRIDE_SCHEMA = "negi-task-role-override/1" as const;
const TASK_ROLES = ["coordinator", "implementer"] as const;
const SELECTION_SOURCES = ["global", "project", "task"] as const;
export type TaskRole = typeof TASK_ROLES[number];
export type SelectionSource = typeof SELECTION_SOURCES[number];

export interface TaskRolePin {
  role: TaskRole;
  selectionSource: SelectionSource;
  bindingHash: string;
  profile: ExecutionProfileVersion;
}

export interface PlannerModelProvenance {
  masterId: string;
  threadId: string;
  turnId: string;
  callId: string;
  workId: string;
  settingsSha256: string;
  turnRequestSha256: string;
  profileHash: string;
}

export interface FinalizedRunBinding {
  schema: typeof FINALIZED_RUN_BINDING_SCHEMA;
  runId: string;
  projectId: string;
  taskClass: "code";
  permissionPolicy: { id: string; sha256: string };
  configuration: { version: number; hash: string };
  roles: { coordinator: TaskRolePin; implementer: TaskRolePin };
  contractSha256: string;
  contextSha256: string;
  baseSha: string;
  planner: PlannerModelProvenance;
  hash: string;
}

export interface ResolveTaskRolePinInput {
  role: TaskRole;
  projectId: string;
  override?: Pick<RoleBinding, "profileId" | "profileVersion" | "profileHash">;
}

const FINALIZED_CORE_KEYS = ["runId", "projectId", "taskClass", "permissionPolicy", "configuration", "roles",
  "contractSha256", "contextSha256", "baseSha", "planner"];
const FINALIZED_KEYS = ["schema", ...FINALIZED_CORE_KEYS, "hash"];
const ROLE_PIN_KEYS = ["role", "selectionSource", "bindingHash", "profile"];
const PLANNER_KEYS = ["masterId", "threadId", "turnId", "callId", "workId", "settingsSha256", "turnRequestSha256", "profileHash"];
const PERMISSION_POLICY_KEYS = ["id", "sha256"];
const CONFIGURATION_KEYS = ["version", "hash"];
const SHA256 = /^[0-9a-f]{64}$/;
const GIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ACCOUNT_PSEUDONYM = /^account-[0-9a-f]{64}$/;
const WORK_ID = /^master-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const SAFE_ID = /^[^\0\r\n]{1,200}$/;

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be an object`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[], name: string): void {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index]))
    throw new Error(`${name} fields invalid`);
}

function boundedToken(value: unknown, name: string): string {
  if (typeof value !== "string" || !TOKEN.test(value)) throw new Error(`${name} invalid`);
  return value;
}

function safeId(value: unknown, name: string): string {
  if (typeof value !== "string" || !SAFE_ID.test(value)) throw new Error(`${name} invalid`);
  return value;
}

function sha256(value: unknown, name: string): string {
  if (typeof value !== "string" || !SHA256.test(value)) throw new Error(`${name} must be a lowercase SHA-256`);
  return value;
}

function gitSha(value: unknown): string {
  if (typeof value !== "string" || !GIT_SHA.test(value)) throw new Error("baseSha invalid");
  return value;
}

function positiveVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100_000)
    throw new Error("configuration version invalid");
  return Number(value);
}

/** Stable JSON for the binding and for selected RoleBinding digests. */
export function canonicalTaskBindingJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Canonical JSON number invalid");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalTaskBindingJson).join(",")}]`;
  if (typeof value === "object") {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row).sort().map(key => `${JSON.stringify(key)}:${canonicalTaskBindingJson(row[key])}`).join(",")}}`;
  }
  throw new Error("Canonical JSON value invalid");
}

export function canonicalTaskBindingHash(value: unknown): string {
  return createHash("sha256").update(canonicalTaskBindingJson(value)).digest("hex");
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function parseProfile(value: unknown): ExecutionProfileVersion {
  // The shared profile parser is the single validator for the complete profile
  // shape, capability evidence and profile hash. No profile rules are copied
  // into this module.
  return parseExecutionProfile(value);
}

function assertRoleProfile(profile: ExecutionProfileVersion, role: TaskRole): void {
  if (!ACCOUNT_PSEUDONYM.test(profile.accountRef) || profile.capabilityEvidence.accountIdentity !== "verified")
    throw new Error("Task role profile requires a verified local account pseudonym");
  if (!profile.requiredInputModalities.includes("text") || !profile.capabilityEvidence.inputModalities.includes("text"))
    throw new Error("Task role profile requires text input");
  if (role === "implementer" && !profile.capabilityEvidence.executionCapabilities.includes("workspace-write"))
    throw new Error("Implementer profile requires workspace-write capability evidence");
  if (role === "coordinator" &&
      (!profile.capabilityEvidence.executionCapabilities.includes("thread-inspection") ||
       !profile.capabilityEvidence.executionCapabilities.includes("thread-resume")))
    throw new Error("Coordinator profile requires thread inspection and resume capability evidence");
}

function parseRolePin(value: unknown, expectedRole?: TaskRole): TaskRolePin {
  const row = record(value, "Task role pin");
  exactKeys(row, ROLE_PIN_KEYS, "Task role pin");
  if (!TASK_ROLES.includes(row.role as TaskRole) || (expectedRole && row.role !== expectedRole))
    throw new Error("Task role pin role invalid");
  if (!SELECTION_SOURCES.includes(row.selectionSource as SelectionSource)) throw new Error("Task role pin source invalid");
  const bindingHash = sha256(row.bindingHash, "Task role bindingHash");
  const profile = parseProfile(row.profile);
  assertRoleProfile(profile, row.role as TaskRole);
  return { role: row.role as TaskRole, selectionSource: row.selectionSource as SelectionSource, bindingHash, profile };
}

function parsePermissionPolicy(value: unknown): { id: string; sha256: string } {
  const row = record(value, "permissionPolicy");
  exactKeys(row, PERMISSION_POLICY_KEYS, "permissionPolicy");
  return { id: boundedToken(row.id, "permissionPolicy id"), sha256: sha256(row.sha256, "permissionPolicy sha256") };
}

function parseConfiguration(value: unknown): { version: number; hash: string } {
  const row = record(value, "configuration");
  exactKeys(row, CONFIGURATION_KEYS, "configuration");
  return { version: positiveVersion(row.version), hash: sha256(row.hash, "configuration hash") };
}

function parsePlanner(value: unknown): PlannerModelProvenance {
  const row = record(value, "planner");
  exactKeys(row, PLANNER_KEYS, "planner");
  if (typeof row.workId !== "string" || !WORK_ID.test(row.workId)) throw new Error("planner workId invalid");
  return {
    masterId: safeId(row.masterId, "planner masterId"),
    threadId: safeId(row.threadId, "planner threadId"),
    turnId: safeId(row.turnId, "planner turnId"),
    callId: safeId(row.callId, "planner callId"),
    workId: row.workId,
    settingsSha256: sha256(row.settingsSha256, "planner settingsSha256"),
    turnRequestSha256: sha256(row.turnRequestSha256, "planner turnRequestSha256"),
    profileHash: sha256(row.profileHash, "planner profileHash"),
  };
}

function normalizeCore(value: unknown): Omit<FinalizedRunBinding, "schema" | "hash"> {
  const row = record(value, "Finalized run binding");
  exactKeys(row, FINALIZED_CORE_KEYS, "Finalized run binding");
  const runId = boundedToken(row.runId, "runId");
  const projectId = boundedToken(row.projectId, "projectId");
  if (row.taskClass !== "code") throw new Error("Unsupported Task class");
  const permissionPolicy = parsePermissionPolicy(row.permissionPolicy);
  const configuration = parseConfiguration(row.configuration);
  const roles = record(row.roles, "roles");
  exactKeys(roles, ["coordinator", "implementer"], "roles");
  const coordinator = parseRolePin(roles.coordinator, "coordinator");
  const implementer = parseRolePin(roles.implementer, "implementer");
  const planner = parsePlanner(row.planner);
  if (planner.profileHash !== coordinator.profile.hash) throw new Error("Planner profile does not match coordinator profile");
  return {
    runId,
    projectId,
    taskClass: "code",
    permissionPolicy,
    configuration,
    roles: { coordinator, implementer },
    contractSha256: sha256(row.contractSha256, "contractSha256"),
    contextSha256: sha256(row.contextSha256, "contextSha256"),
    baseSha: gitSha(row.baseSha),
    planner,
  };
}

export function createFinalizedRunBinding(input: Omit<FinalizedRunBinding, "schema" | "hash">): FinalizedRunBinding {
  const core = normalizeCore(input);
  return clone({ schema: FINALIZED_RUN_BINDING_SCHEMA, ...core, hash: canonicalTaskBindingHash({ schema: FINALIZED_RUN_BINDING_SCHEMA, ...core }) });
}

export function parseFinalizedRunBinding(value: unknown): FinalizedRunBinding {
  const row = record(value, "Finalized run binding");
  exactKeys(row, FINALIZED_KEYS, "Finalized run binding");
  if (row.schema !== FINALIZED_RUN_BINDING_SCHEMA) throw new Error("Finalized run binding schema invalid");
  const { schema: _schema, hash: expected, ...rawCore } = row;
  const core = normalizeCore(rawCore);
  if (typeof expected !== "string" || !SHA256.test(expected) ||
      canonicalTaskBindingHash({ schema: FINALIZED_RUN_BINDING_SCHEMA, ...core }) !== expected)
    throw new Error("Finalized run binding hash differs");
  return clone({ schema: FINALIZED_RUN_BINDING_SCHEMA, ...core, hash: expected });
}

function parseOverride(value: unknown): Pick<RoleBinding, "profileId" | "profileVersion" | "profileHash"> {
  const row = record(value, "Task role override");
  exactKeys(row, ["profileId", "profileVersion", "profileHash"], "Task role override");
  return {
    profileId: boundedToken(row.profileId, "Task role override profileId"),
    profileVersion: positiveVersion(row.profileVersion),
    profileHash: sha256(row.profileHash, "Task role override profileHash"),
  };
}

function requirements(role: TaskRole): { inputModalities: string[]; executionCapabilities: ("thread-inspection" | "thread-resume" | "workspace-write")[] } {
  return role === "implementer"
    ? { inputModalities: ["text"], executionCapabilities: ["workspace-write"] }
    : { inputModalities: ["text"], executionCapabilities: ["thread-inspection", "thread-resume"] };
}

function bindingKey(binding: RoleBinding): string {
  return canonicalTaskBindingHash(binding);
}

function taskOverrideRecord(input: ResolveTaskRolePinInput, override: Pick<RoleBinding, "profileId" | "profileVersion" | "profileHash">) {
  // A Task override has no RoleBinding scope. Giving it its own schema makes
  // its digest distinct from a global or project binding digest.
  return {
    schema: TASK_OVERRIDE_SCHEMA,
    projectId: input.projectId,
    role: input.role,
    profileId: override.profileId,
    profileVersion: override.profileVersion,
    profileHash: override.profileHash,
  } as const;
}

export function resolveTaskRolePin(registry: ModelRegistry, catalogs: readonly ProviderCatalog[], input: ResolveTaskRolePinInput): TaskRolePin {
  if (!Array.isArray(catalogs)) throw new Error("Trusted catalogs required");
  if (!TASK_ROLES.includes(input.role) || !TOKEN.test(input.projectId)) throw new Error("Task role selection invalid");
  const current = parseModelRegistry(registry);
  const override = input.override === undefined ? undefined : parseOverride(input.override);
  const selected = override === undefined
    ? current.bindings.find(binding => binding.role === input.role && binding.scope.kind === "project" && binding.scope.projectId === input.projectId) ??
      current.bindings.find(binding => binding.role === input.role && binding.scope.kind === "global")
    : undefined;
  if (override === undefined && !selected && current.bindings.some(binding => binding.role === input.role && binding.scope.kind === "resident"))
    throw new Error("Resident role binding is not supported for Task pins");
  const profile = resolveRoleProfile(current, input.role, input.projectId, catalogs, requirements(input.role), override);
  assertRoleProfile(profile, input.role);
  const selectionSource: SelectionSource = override !== undefined ? "task" : selected?.scope.kind === "project" ? "project" : "global";
  const bindingHash = override !== undefined ? canonicalTaskBindingHash(taskOverrideRecord(input, override)) : bindingKey(selected!);
  return clone({ role: input.role, selectionSource, bindingHash, profile });
}

function trustedProfilePin(pin: TaskRolePin, catalogs: readonly ProviderCatalog[]): void {
  assertExecutionProfileTrustedCatalog(pin.profile, catalogs, requirements(pin.role));
}

/**
 * Verify the selected source and complete pin against its original signed
 * registry revision and a trusted catalog. Do not pass today's registry when
 * replaying an old run. Catalog-only profile checks have a separate API below.
 */
export function verifyTaskRolePin(pin: unknown, registry: ModelRegistry, catalogs: readonly ProviderCatalog[], projectId: string): boolean {
  try {
    const raw = record(pin, "Task role pin");
    const parsed = parseRolePin(raw, raw.role as TaskRole);
    const expected = resolveTaskRolePin(registry, catalogs, { role: parsed.role, projectId,
      ...(parsed.selectionSource === "task" ? { override: { profileId: parsed.profile.id,
        profileVersion: parsed.profile.version, profileHash: parsed.profile.hash } } : {}) });
    return canonicalTaskBindingJson(parsed) === canonicalTaskBindingJson(expected);
  } catch {
    return false;
  }
}

export function assertTaskRolePinTrustedCatalog(pin: unknown, catalogs: readonly ProviderCatalog[]): TaskRolePin {
  const raw = record(pin, "Task role pin");
  const parsed = parseRolePin(raw, raw.role as TaskRole);
  trustedProfilePin(parsed, catalogs);
  return clone(parsed);
}

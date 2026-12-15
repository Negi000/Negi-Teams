// Versioned execution settings, not execution authority. The signed project
// configuration owns publication; this module performs no I/O or dispatch.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { CodexModelCapability } from "../master/appServerClient.ts";

export const LOGICAL_ROLES = ["coordinator", "implementer", "researcher", "reviewer", "assessor"] as const;
export type LogicalRole = typeof LOGICAL_ROLES[number];
export const EXECUTION_CAPABILITIES = ["interrupt", "thread-inspection", "thread-resume",
  "workspace-write", "read-only-tool-isolation", "structured-assessment"] as const;
export type ExecutionCapability = typeof EXECUTION_CAPABILITIES[number];
export interface ProviderCatalog {
  schema: "negi-provider-catalog/1";
  adapterId: string;
  adapterVersion: string;
  providerId: string;
  accountRef: string;
  accountIdentity: "verified" | "route-only";
  observedAt: string;
  executionCapabilities: ExecutionCapability[];
  models: CodexModelCapability[];
  hash: string;
}
export interface ExecutionProfileInput {
  id: string;
  version: number;
  adapterId: string;
  adapterVersion: string;
  providerId: string;
  accountRef: string;
  model: string;
  effort: string | null;
  requiredInputModalities: string[];
}
export interface ExecutionProfileVersion extends ExecutionProfileInput {
  schema: "negi-execution-profile/1";
  catalogHash: string;
  capabilityHash: string;
  capabilityEvidence: {accountIdentity:"verified"|"route-only";efforts:string[];inputModalities:string[];executionCapabilities:ExecutionCapability[]};
  hash: string;
}
export type BindingScope = { kind: "global" } | { kind: "project"; projectId: string } |
  { kind: "resident"; residentId: string };
export interface RoleBinding {
  scope: BindingScope;
  role: LogicalRole;
  profileId: string;
  profileVersion: number;
  profileHash: string;
}
export interface ModelRegistry {
  schema: "negi-model-registry/1";
  profiles: ExecutionProfileVersion[];
  bindings: RoleBinding[];
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const token = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value);
const modelId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(value);
const sha = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Model settings must be an object");
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: string[]) {
  if (Object.keys(value).sort().join() !== [...expected].sort().join()) throw Error("Model settings fields invalid");
}
function strings(value: unknown, maximum: number): string[] {
  if (!Array.isArray(value) || value.length > maximum || !value.every(token) || new Set(value).size !== value.length)
    throw Error("Model capability list invalid");
  return [...value].sort();
}
function version(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100000) throw Error("Profile version invalid");
  return Number(value);
}
const PROFILE_KEYS = ["id", "version", "adapterId", "adapterVersion", "providerId", "accountRef", "model", "effort", "requiredInputModalities"];
function profileInput(value: unknown): ExecutionProfileInput {
  const row = object(value); keys(row, PROFILE_KEYS);
  if (![row.id, row.adapterId, row.adapterVersion, row.providerId, row.accountRef].every(token) || !modelId(row.model) ||
      row.effort !== null && !token(row.effort)) throw Error("Execution profile identity invalid");
  const requiredInputModalities = strings(row.requiredInputModalities, 16);
  if (!requiredInputModalities.length) throw Error("Profile input modalities required");
  return { id: row.id as string, version: version(row.version), adapterId: row.adapterId as string,
    adapterVersion: row.adapterVersion as string, providerId: row.providerId as string, accountRef: row.accountRef as string,
    model: row.model as string, effort: row.effort as string | null, requiredInputModalities };
}
/** Validate a standalone immutable pin. Registry history is checked separately. */
export function parseExecutionProfile(value: unknown): ExecutionProfileVersion {
  const row = object(value); keys(row, ["schema", ...PROFILE_KEYS, "catalogHash", "capabilityHash", "capabilityEvidence", "hash"]);
  if (row.schema !== "negi-execution-profile/1" || !sha(row.catalogHash) || !sha(row.capabilityHash) || !sha(row.hash)) throw Error("Profile proof invalid");
  const { schema: _schema, catalogHash, capabilityHash, capabilityEvidence: rawEvidence, hash: expected, ...rawInput } = row;
  const input=profileInput(rawInput),capabilityEvidence=parseCapabilityEvidence(rawEvidence);
  if(capabilityDigest(input,capabilityEvidence)!==capabilityHash)throw Error("Profile capability evidence differs");
  const core = { schema: "negi-execution-profile/1" as const, ...input, catalogHash, capabilityHash, capabilityEvidence };
  if (digest(core) !== expected) throw Error("Execution profile hash differs");
  return { ...core, hash: expected };
}
function scope(value: unknown): BindingScope {
  const row = object(value);
  if (row.kind === "global") { keys(row, ["kind"]); return { kind: "global" }; }
  if (row.kind === "project" && token(row.projectId)) { keys(row, ["kind", "projectId"]); return { kind: "project", projectId: row.projectId }; }
  if (row.kind === "resident" && token(row.residentId)) { keys(row, ["kind", "residentId"]); return { kind: "resident", residentId: row.residentId }; }
  throw Error("Role binding scope invalid");
}
const bindingKey = (binding: Pick<RoleBinding, "scope" | "role">) => JSON.stringify([binding.scope, binding.role]);
function binding(value: unknown): RoleBinding {
  const row = object(value); keys(row, ["scope", "role", "profileId", "profileVersion", "profileHash"]);
  if (!LOGICAL_ROLES.includes(row.role as LogicalRole) || !token(row.profileId) || !sha(row.profileHash)) throw Error("Role binding invalid");
  const resolvedScope = scope(row.scope);
  if (resolvedScope.kind === "resident" && row.role !== "coordinator") throw Error("Resident binding must name the coordinator");
  return { scope: resolvedScope, role: row.role as LogicalRole, profileId: row.profileId,
    profileVersion: version(row.profileVersion), profileHash: row.profileHash };
}
export function emptyModelRegistry(): ModelRegistry { return { schema: "negi-model-registry/1", profiles: [], bindings: [] }; }

/** Replaying a signed snapshot must not depend on today's account catalog. */
export function parseModelRegistry(value: unknown): ModelRegistry {
  const row = object(value); keys(row, ["schema", "profiles", "bindings"]);
  if (row.schema !== "negi-model-registry/1" || !Array.isArray(row.profiles) || row.profiles.length > 128 ||
      !Array.isArray(row.bindings) || row.bindings.length > 110) throw Error("Model registry size or schema invalid");
  const profiles = row.profiles.map(parseExecutionProfile).sort((a, b) => compare(a.id, b.id) || a.version - b.version);
  const bindings = row.bindings.map(binding).sort((a, b) => compare(bindingKey(a), bindingKey(b)));
  if (new Set(profiles.map(p => `${p.id}@${p.version}`)).size !== profiles.length ||
      new Set(bindings.map(bindingKey)).size !== bindings.length) throw Error("Model registry identity repeated");
  const latest = new Map<string, number>();
  for (const p of profiles) {
    if (p.version !== (latest.get(p.id) ?? 0) + 1) throw Error("Profile history has a gap");
    latest.set(p.id, p.version);
  }
  for (const b of bindings) if (!profiles.some(p => p.id === b.profileId && p.version === b.profileVersion && p.hash === b.profileHash))
    throw Error("Role binding profile missing or changed");
  return { schema: "negi-model-registry/1", profiles, bindings };
}
export function assertModelRegistryHistory(previous: ModelRegistry, next: ModelRegistry) {
  const before = parseModelRegistry(previous), after = parseModelRegistry(next);
  assertRetainedModelProfiles(before, after);
}

/** Use only after both registries have passed the canonical registry parser. */
export function assertRetainedModelProfiles(before: ModelRegistry, after: ModelRegistry) {
  const retained = new Map(after.profiles.map(profile => [`${profile.id}@${profile.version}`, profile]));
  for (const profile of before.profiles) if (!isDeepStrictEqual(profile, retained.get(`${profile.id}@${profile.version}`)))
    throw Error("Registered execution profile was removed or rewritten");
}

/** Only a trusted adapter supplies this data; browser/model input is not a catalog. */
export function providerCatalog(input: Omit<ProviderCatalog, "schema" | "hash">): ProviderCatalog {
  if (![input.adapterId, input.adapterVersion, input.providerId, input.accountRef].every(token) ||
      !["verified","route-only"].includes(input.accountIdentity) ||
      typeof input.observedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.observedAt) ||
      !Number.isFinite(Date.parse(input.observedAt)) || !Array.isArray(input.models) || !input.models.length || input.models.length > 1000)
    throw Error("Provider catalog identity invalid");
  const executionCapabilities = strings(input.executionCapabilities, EXECUTION_CAPABILITIES.length) as ExecutionCapability[];
  if (executionCapabilities.some(c => !EXECUTION_CAPABILITIES.includes(c))) throw Error("Adapter capability unknown");
  const models = input.models.map(m => {
    if (!modelId(m.model)) throw Error("Catalog model identity invalid");
    return { model: m.model, efforts: strings(m.efforts, 32), inputModalities: strings(m.inputModalities, 16) };
  }).sort((a, b) => compare(a.model, b.model));
  if (new Set(models.map(m => m.model)).size !== models.length) throw Error("Catalog model repeated");
  const core = { schema: "negi-provider-catalog/1" as const, adapterId: input.adapterId, adapterVersion: input.adapterVersion,
    providerId: input.providerId, accountRef: input.accountRef, accountIdentity:input.accountIdentity,observedAt: input.observedAt, executionCapabilities, models };
  return { ...core, hash: digest(core) };
}
export function savedSetupCodexCatalog(models: CodexModelCapability[], observedAt: string, accountRef?: string|null): ProviderCatalog {
  // Native read-only research is still held by researchToolPolicy. Do not claim
  // tool isolation because the provider reports a read-only file sandbox.
  if(accountRef!==null&&accountRef!==undefined&&!/^account-[0-9a-f]{64}$/.test(accountRef))throw Error("Account reference must be a local pseudonym");
  return providerCatalog({ adapterId: "codex-app-server", adapterVersion: "negi-codex-adapter.1", providerId: "openai",
    accountRef: accountRef??"saved-setup-chatgpt",accountIdentity:accountRef?"verified":"route-only", observedAt, models,
    executionCapabilities: ["interrupt", "thread-inspection", "thread-resume", "workspace-write"] });
}
function matchingCatalog(profile: ExecutionProfileInput, catalogs: readonly ProviderCatalog[]): ProviderCatalog {
  const matches = catalogs.filter(c => c.adapterId === profile.adapterId && c.adapterVersion === profile.adapterVersion &&
    c.providerId === profile.providerId && c.accountRef === profile.accountRef);
  if (matches.length !== 1) throw Error("Profile route has no unique trusted catalog");
  const catalog = matches[0], { schema: _schema, hash: expected, ...input } = catalog;
  if (catalog.schema !== "negi-provider-catalog/1" || providerCatalog(input).hash !== expected) throw Error("Provider catalog changed");
  const model = catalog.models.find(m => m.model === profile.model);
  if (!model || (profile.effort === null ? model.efforts.length !== 0 : !model.efforts.includes(profile.effort)) ||
      profile.requiredInputModalities.some(m => !model.inputModalities.includes(m))) throw Error("Requested model, effort or input unavailable");
  return catalog;
}
function parseCapabilityEvidence(value:unknown):ExecutionProfileVersion["capabilityEvidence"]{
  const row=object(value);keys(row,["accountIdentity","efforts","inputModalities","executionCapabilities"]);
  if(row.accountIdentity!=="verified"&&row.accountIdentity!=="route-only")throw Error("Account identity evidence invalid");
  const executionCapabilities=strings(row.executionCapabilities,EXECUTION_CAPABILITIES.length) as ExecutionCapability[];
  if(executionCapabilities.some(c=>!EXECUTION_CAPABILITIES.includes(c)))throw Error("Adapter capability unknown");
  return {accountIdentity:row.accountIdentity,efforts:strings(row.efforts,32),inputModalities:strings(row.inputModalities,16),executionCapabilities};
}
function capabilityEvidence(catalog:ProviderCatalog,model:string):ExecutionProfileVersion["capabilityEvidence"]{
  const selected=catalog.models.find(m=>m.model===model);if(!selected)throw Error("Catalog model missing");
  return parseCapabilityEvidence({accountIdentity:catalog.accountIdentity,efforts:selected.efforts,inputModalities:selected.inputModalities,
    executionCapabilities:catalog.executionCapabilities});
}
function capabilityDigest(profile:ExecutionProfileInput,evidence:ExecutionProfileVersion["capabilityEvidence"]){
  return digest({adapterId:profile.adapterId,adapterVersion:profile.adapterVersion,providerId:profile.providerId,accountRef:profile.accountRef,
    model:profile.model,evidence});
}
export function registerExecutionProfile(registry: ModelRegistry, value: unknown, catalogs: readonly ProviderCatalog[]): ModelRegistry {
  const current = parseModelRegistry(registry), input = profileInput(value), catalog = matchingCatalog(input, catalogs);
  const evidence=capabilityEvidence(catalog,input.model);
  const core = { schema: "negi-execution-profile/1" as const, ...input, catalogHash: catalog.hash,
    capabilityHash:capabilityDigest(input,evidence),capabilityEvidence:evidence };
  const profile = { ...core, hash: digest(core) };
  return parseModelRegistry({ ...current, profiles: [...current.profiles, profile] });
}
export function setRoleBinding(registry: ModelRegistry, value: unknown, projectIds: readonly string[]): ModelRegistry {
  const current = parseModelRegistry(registry), next = binding(value);
  if(next.scope.kind==="resident")throw Error("Resident binding requires the registered CR-04 authority");
  if (next.scope.kind === "project" && !projectIds.includes(next.scope.projectId)) throw Error("Binding project missing");
  return parseModelRegistry({ ...current, bindings: [...current.bindings.filter(b => bindingKey(b) !== bindingKey(next)), next] });
}
export interface ProfileRequirements { inputModalities: string[]; executionCapabilities: ExecutionCapability[] }
/** Server-owned requirements, never permissions supplied by a profile or role. */
export function resolveRoleProfile(registry: ModelRegistry, role: LogicalRole, projectId: string,
  catalogs: readonly ProviderCatalog[], requirements: ProfileRequirements, override?: Pick<RoleBinding, "profileId" | "profileVersion" | "profileHash">): ExecutionProfileVersion {
  if (!LOGICAL_ROLES.includes(role) || !token(projectId)) throw Error("Role selection invalid");
  const current = parseModelRegistry(registry);
  const selected = override ?? current.bindings.find(b => b.role === role && b.scope.kind === "project" && b.scope.projectId === projectId) ??
    current.bindings.find(b => b.role === role && b.scope.kind === "global");
  const profile = selected && current.profiles.find(p => p.id === selected.profileId && p.version === selected.profileVersion && p.hash === selected.profileHash);
  if (!profile) throw Error("No exact profile binding for role");
  return assertExecutionProfileTrustedCatalog(profile, catalogs, requirements);
}
/** Catalog checks for an already fixed profile do not fabricate a new registry. */
export function assertExecutionProfileTrustedCatalog(value: unknown, catalogs: readonly ProviderCatalog[],
  requirements: ProfileRequirements): ExecutionProfileVersion {
  const profile = parseExecutionProfile(value);
  const catalog = matchingCatalog(profile, catalogs), model = catalog.models.find(m => m.model === profile.model)!;
  if(profile.capabilityEvidence.accountIdentity!=="verified"||catalog.accountIdentity!=="verified")throw Error("Profile requires verified account identity before execution");
  if(capabilityDigest(profile,capabilityEvidence(catalog,profile.model))!==profile.capabilityHash)throw Error("Profile capabilities or account evidence changed");
  if (strings(requirements.inputModalities, 16).some(m => !model.inputModalities.includes(m)) ||
      requirements.executionCapabilities.some(c => !EXECUTION_CAPABILITIES.includes(c) || !catalog.executionCapabilities.includes(c)))
    throw Error("Profile adapter cannot enforce Task requirements");
  return structuredClone(profile);
}

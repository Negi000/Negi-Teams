// Provider-neutral, immutable catalog/profile data contracts.
//
// This module deliberately performs no provider I/O, dispatch, authentication,
// or permission decisions. A catalog is an observation supplied by a trusted
// caller; its contents are hashed so a caller can later compare the original
// observation with another supplied observation.
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";

export const PARAMETER_SCHEMA = "negi-parameter-schema/1" as const;
export const PROVIDER_CATALOG_SCHEMA = "negi-provider-catalog/2" as const;
export const EXECUTION_PROFILE_SCHEMA = "negi-execution-profile/2" as const;
export const PARAMETER_OBSERVATION_SCHEMA = "negi-parameter-observation/1" as const;

export type Primitive = string | number | boolean;
export type ParameterDefinition =
  | { name: string; required: boolean; kind: "boolean" }
  | { name: string; required: boolean; kind: "integer" | "number"; minimum: number; maximum: number }
  | { name: string; required: boolean; kind: "string"; maximumLength: number }
  | { name: string; required: boolean; kind: "enum"; choices: string[] };

export interface ParameterSchemaVersion {
  schema: typeof PARAMETER_SCHEMA;
  id: string;
  version: number;
  definitions: ParameterDefinition[];
  hash: string;
}

export interface TypedProviderModel {
  model: string;
  inputModalities: string[];
  executionCapabilities: string[];
  parameterSchema: ParameterSchemaVersion;
}

export interface TypedProviderCatalog {
  schema: typeof PROVIDER_CATALOG_SCHEMA;
  adapterId: string;
  adapterVersion: string;
  providerId: string;
  accountRef: string;
  accountIdentity: "verified" | "route-only";
  observedAt: string;
  models: TypedProviderModel[];
  hash: string;
}

export interface CapabilityEvidence {
  accountIdentity: "verified" | "route-only";
  inputModalities: string[];
  executionCapabilities: string[];
}

export interface TypedExecutionProfile {
  schema: typeof EXECUTION_PROFILE_SCHEMA;
  id: string;
  version: number;
  adapterId: string;
  adapterVersion: string;
  providerId: string;
  accountRef: string;
  model: string;
  requiredInputModalities: string[];
  requiredCapabilities: string[];
  parameterSchema: ParameterSchemaVersion;
  parameters: Record<string, Primitive>;
  parametersHash: string;
  catalogHash: string;
  capabilityEvidence: CapabilityEvidence;
  capabilityHash: string;
  hash: string;
}

export type ParameterSchemaInput = Omit<ParameterSchemaVersion, "schema" | "hash">;
export type TypedProviderCatalogInput = Omit<TypedProviderCatalog, "schema" | "hash">;
export type TypedExecutionProfileInput = Omit<TypedExecutionProfile,
  "schema" | "parameterSchema" | "parametersHash" | "catalogHash" |
  "capabilityEvidence" | "capabilityHash" | "hash">;

export type ParameterState =
  | { state: "unsupported" }
  | { state: "supported-but-unspecified" }
  | { state: "specified"; value: Primitive };

export type ParameterObservationValue =
  | { state: "reported"; value: Primitive }
  | { state: "unreported"; reason: string };

export interface ParameterObservation {
  schema: typeof PARAMETER_OBSERVATION_SCHEMA;
  values: Record<string, ParameterObservationValue>;
}

const DIGEST = /^[0-9a-f]{64}$/;
const ACCOUNT_REF = /^account-[0-9a-f]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const PARAMETER_NAME = /^[A-Za-z_][A-Za-z0-9._-]{0,99}$/;
// Keep this aligned with the legacy model identifier grammar while allowing
// provider-qualified names such as provider/model:v1.
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const CANONICAL_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const MAX_DEFINITIONS = 256;
const MAX_CHOICES = 256;
const MAX_MODELS = 1024;
const MAX_MODALITIES = 64;
const MAX_CAPABILITIES = 64;
const MAX_REASON_LENGTH = 128;
const MAX_STRING_LENGTH = 65_536;
const MAX_NUMBER_BOUND = Number.MAX_SAFE_INTEGER;

// Limits apply to the expanded document, including repeated references. A
// small object graph must not amplify into an unbounded normalized catalog.
export const EXECUTION_CONTRACT_DATA_LIMITS = Object.freeze({
  nodes: 60_000, textCodeUnits: 1_048_576, definitions: 4096, choices: 16_384, depth: 32,
});

/** Preflight before cloning/hashing. This grants no trust or authority. */
export function assertExecutionContractDataBudget(value: unknown): void {
  const limits = EXECUTION_CONTRACT_DATA_LIMITS;
  const active = new WeakSet<object>();
  let nodes = 0, text = 0, definitions = 0, choices = 0;
  function addText(length: number): void {
    text += length;
    if (text > limits.textCodeUnits) fail("aggregate text capacity exceeded");
  }
  function visit(entry: unknown, depth: number): void {
    if (++nodes > limits.nodes || depth > limits.depth) fail("aggregate data capacity exceeded");
    if (typeof entry === "string") { addText(entry.length); return; }
    if (!entry || typeof entry !== "object") return;
    if (active.has(entry)) fail("cyclic data capacity invalid");
    active.add(entry);
    try {
      if (Array.isArray(entry)) {
        for (const child of denseArray(entry, "Contract data", MAX_MODELS)) visit(child, depth + 1);
      } else {
        const row = plainRecord(entry, "Contract data");
        const keys = Object.keys(row);
        if (keys.length > MAX_DEFINITIONS) fail("aggregate field capacity exceeded");
        for (const key of keys) {
          addText(key.length);
          const child = row[key];
          if (Array.isArray(child) && key === "definitions") {
            definitions += child.length;
            if (definitions > limits.definitions) fail("aggregate definition capacity exceeded");
          }
          if (Array.isArray(child) && key === "choices") {
            choices += child.length;
            if (choices > limits.choices) fail("aggregate choice capacity exceeded");
          }
          visit(child, depth + 1);
        }
      }
    } finally { active.delete(entry); }
  }
  visit(value, 0);
}

const PARAMETER_INPUT_FIELDS = ["id", "version", "definitions"] as const;
const PARAMETER_FIELDS = ["schema", ...PARAMETER_INPUT_FIELDS, "hash"] as const;
const CATALOG_INPUT_FIELDS = ["adapterId", "adapterVersion", "providerId", "accountRef", "accountIdentity", "observedAt", "models"] as const;
const CATALOG_FIELDS = ["schema", ...CATALOG_INPUT_FIELDS, "hash"] as const;
const MODEL_FIELDS = ["model", "inputModalities", "executionCapabilities", "parameterSchema"] as const;
const PROFILE_INPUT_FIELDS = ["id", "version", "adapterId", "adapterVersion", "providerId", "accountRef", "model",
  "requiredInputModalities", "requiredCapabilities", "parameters"] as const;
const PROFILE_FIELDS = ["schema", ...PROFILE_INPUT_FIELDS.slice(0, 7), "requiredInputModalities", "requiredCapabilities",
  "parameterSchema", "parameters", "parametersHash", "catalogHash", "capabilityEvidence", "capabilityHash", "hash"] as const;
const EVIDENCE_FIELDS = ["accountIdentity", "inputModalities", "executionCapabilities"] as const;
const OBSERVATION_FIELDS = ["schema", "values"] as const;

function fail(message: string): never {
  throw new Error(`Provider execution contract: ${message}`);
}

function plainRecord(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${name} must be a plain object`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(`${name} must be a plain object`);
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== "string")) fail(`${name} has unsupported symbol fields`);
  for (const key of keys) {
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

function denseArray(value: unknown, name: string, maximum: number, minimum = 0): unknown[] {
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
  return value as unknown[];
}

function token(value: unknown, name: string): string {
  if (typeof value !== "string" || !TOKEN.test(value)) fail(`${name} invalid`);
  return value;
}

function parameterName(value: unknown, name: string): string {
  if (typeof value !== "string" || !PARAMETER_NAME.test(value)) fail(`${name} invalid`);
  return value;
}

function modelId(value: unknown, name: string): string {
  if (typeof value !== "string" || !MODEL_ID.test(value)) fail(`${name} invalid`);
  return value;
}

function accountRef(value: unknown): string {
  if (typeof value !== "string" || !ACCOUNT_REF.test(value)) fail("accountRef must be a local pseudonym");
  return value;
}

function digest(value: unknown, name: string): string {
  if (typeof value !== "string" || !DIGEST.test(value)) fail(`${name} must be a lowercase SHA-256`);
  return value;
}

function version(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100_000) fail(`${name} invalid`);
  return Number(value);
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > MAX_NUMBER_BOUND) fail(`${name} invalid`);
  // JSON canonicalization turns negative zero into zero. Normalize it before
  // hashing so the returned object and its digest describe the same value.
  return Object.is(value, -0) ? 0 : value;
}

function canonicalUtc(value: unknown): string {
  if (typeof value !== "string" || !CANONICAL_UTC.test(value)) fail("observedAt must be canonical UTC");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) fail("observedAt must be canonical UTC");
  return value;
}

function safeText(value: unknown, name: string, maximum: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > maximum || (!allowEmpty && value.length === 0) || CONTROL.test(value))
    fail(`${name} invalid`);
  return value;
}

function sortedUniqueStrings(value: unknown, name: string, maximum: number, minimum = 0): string[] {
  const values = denseArray(value, name, maximum, minimum).map((entry, index) => token(entry, `${name}[${index}]`));
  if (new Set(values).size !== values.length) fail(`${name} contains duplicate values`);
  return [...values].sort();
}

function sortedUniqueText(value: unknown, name: string, maximum: number, minimum = 0): string[] {
  const values = denseArray(value, name, maximum, minimum).map((entry, index) =>
    safeText(entry, `${name}[${index}]`, 200));
  if (new Set(values).size !== values.length) fail(`${name} contains duplicate values`);
  return [...values].sort();
}

function parameterDefinition(value: unknown): ParameterDefinition {
  const row = plainRecord(value, "Parameter definition");
  if (row.kind === "boolean") {
    exactKeys(row, ["name", "required", "kind"], "Boolean parameter definition");
    if (typeof row.required !== "boolean") fail("Parameter definition required flag invalid");
    return { name: parameterName(row.name, "Parameter definition name"), required: row.required, kind: "boolean" };
  }
  if (row.kind === "integer" || row.kind === "number") {
    exactKeys(row, ["name", "required", "kind", "minimum", "maximum"], "Numeric parameter definition");
    if (typeof row.required !== "boolean") fail("Parameter definition required flag invalid");
    const minimum = finiteNumber(row.minimum, "Parameter definition minimum");
    const maximum = finiteNumber(row.maximum, "Parameter definition maximum");
    if (minimum > maximum) fail("Parameter definition range invalid");
    if (row.kind === "integer" && (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum)))
      fail("Integer parameter bounds must be safe integers");
    return { name: parameterName(row.name, "Parameter definition name"), required: row.required,
      kind: row.kind, minimum, maximum };
  }
  if (row.kind === "string") {
    exactKeys(row, ["name", "required", "kind", "maximumLength"], "String parameter definition");
    if (typeof row.required !== "boolean") fail("Parameter definition required flag invalid");
    const maximumLength = versionOrZero(row.maximumLength, "Parameter definition maximumLength", MAX_STRING_LENGTH);
    return { name: parameterName(row.name, "Parameter definition name"), required: row.required, kind: "string", maximumLength };
  }
  if (row.kind === "enum") {
    exactKeys(row, ["name", "required", "kind", "choices"], "Enum parameter definition");
    if (typeof row.required !== "boolean") fail("Parameter definition required flag invalid");
    const choices = sortedUniqueText(row.choices, "Parameter definition choices", MAX_CHOICES, 1);
    return { name: parameterName(row.name, "Parameter definition name"), required: row.required, kind: "enum", choices };
  }
  fail("Parameter definition kind invalid");
}

function versionOrZero(value: unknown, name: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > maximum) fail(`${name} invalid`);
  return Object.is(value, -0) ? 0 : Number(value);
}

function parameterSchemaCore(value: unknown, includeSchema: boolean): Omit<ParameterSchemaVersion, "hash"> {
  assertExecutionContractDataBudget(value);
  const row = plainRecord(value, "Parameter schema");
  exactKeys(row, includeSchema ? PARAMETER_FIELDS.slice(0, -1) : PARAMETER_INPUT_FIELDS, "Parameter schema");
  if (includeSchema && row.schema !== PARAMETER_SCHEMA) fail("Parameter schema schema invalid");
  const definitions = denseArray(row.definitions, "Parameter schema definitions", MAX_DEFINITIONS).map(parameterDefinition)
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  if (new Set(definitions.map(definition => definition.name)).size !== definitions.length)
    fail("Parameter schema definitions contain duplicate names");
  return { schema: PARAMETER_SCHEMA, id: token(row.id, "Parameter schema id"), version: version(row.version, "Parameter schema version"), definitions };
}

function withHash<T extends object>(core: T): T & { hash: string } {
  assertExecutionContractDataBudget(core);
  const result = { ...core, hash: canonicalTaskBindingHash(core) };
  assertExecutionContractDataBudget(result);
  return result;
}

export function createParameterSchema(input: ParameterSchemaInput): ParameterSchemaVersion {
  const core = parameterSchemaCore(input, false);
  return withHash(core);
}

export function parseParameterSchema(value: unknown): ParameterSchemaVersion {
  const row = plainRecord(value, "Parameter schema");
  exactKeys(row, PARAMETER_FIELDS, "Parameter schema");
  if (row.schema !== PARAMETER_SCHEMA) fail("Parameter schema schema invalid");
  const { hash: _hash, ...rawCore } = row;
  const core = parameterSchemaCore(rawCore, true);
  const expected = digest(row.hash, "Parameter schema hash");
  if (canonicalTaskBindingHash(core) !== expected) fail("Parameter schema hash differs");
  return { ...core, hash: expected };
}

function validateParameterValue(definition: ParameterDefinition, value: unknown, name: string): Primitive {
  if (definition.kind === "boolean") {
    if (typeof value !== "boolean") fail(`${name} must be boolean`);
    return value;
  }
  if (definition.kind === "integer") {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < definition.minimum || value > definition.maximum)
      fail(`${name} must be an integer in range`);
    return finiteNumber(value, name);
  }
  if (definition.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < definition.minimum || value > definition.maximum)
      fail(`${name} must be a number in range`);
    return finiteNumber(value, name);
  }
  if (definition.kind === "string") {
    if (typeof value !== "string" || value.length > definition.maximumLength) fail(`${name} must be a bounded string`);
    return value;
  }
  if (definition.kind === "enum") {
    if (typeof value !== "string" || !definition.choices.includes(value)) fail(`${name} must be one of the declared choices`);
    return value;
  }
  return fail(`${name} parameter kind unsupported`);
}

function parameterMap(value: unknown, schema: ParameterSchemaVersion): Record<string, Primitive> {
  const row = plainRecord(value, "Profile parameters");
  const definitions = new Map(schema.definitions.map(definition => [definition.name, definition]));
  const keys = Object.keys(row).sort();
  if (keys.some(name => !definitions.has(name))) fail("Profile parameters contain an unknown name");
  for (const definition of schema.definitions) {
    const present = Object.prototype.hasOwnProperty.call(row, definition.name);
    if (!present) {
      if (definition.required) fail(`Required parameter ${definition.name} is missing`);
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(row, definition.name);
    if (!descriptor || !("value" in descriptor)) fail("Profile parameter fields must be data properties");
  }
  // Define own data properties even for provider parameter names such as
  // __proto__. Assignment through Object.prototype's setter can lose a value.
  return Object.fromEntries(keys.map(name => [name, validateParameterValue(definitions.get(name)!, row[name], `Parameter ${name}`)]));
}

function normalizeEvidence(value: unknown): CapabilityEvidence {
  const row = plainRecord(value, "Capability evidence");
  exactKeys(row, EVIDENCE_FIELDS, "Capability evidence");
  if (row.accountIdentity !== "verified" && row.accountIdentity !== "route-only") fail("Capability evidence account identity invalid");
  return { accountIdentity: row.accountIdentity,
    inputModalities: sortedUniqueStrings(row.inputModalities, "Capability evidence input modalities", MAX_MODALITIES),
    executionCapabilities: sortedUniqueStrings(row.executionCapabilities, "Capability evidence execution capabilities", MAX_CAPABILITIES) };
}

function evidenceForModel(catalog: TypedProviderCatalog, model: TypedProviderModel): CapabilityEvidence {
  return { accountIdentity: catalog.accountIdentity, inputModalities: [...model.inputModalities],
    executionCapabilities: [...model.executionCapabilities] };
}

function catalogModel(value: unknown): TypedProviderModel {
  const row = plainRecord(value, "Provider catalog model");
  exactKeys(row, MODEL_FIELDS, "Provider catalog model");
  return { model: modelId(row.model, "Provider catalog model id"),
    inputModalities: sortedUniqueStrings(row.inputModalities, "Provider catalog model input modalities", MAX_MODALITIES),
    executionCapabilities: sortedUniqueStrings(row.executionCapabilities, "Provider catalog model execution capabilities", MAX_CAPABILITIES),
    parameterSchema: parseParameterSchema(row.parameterSchema) };
}

function catalogCore(value: unknown, includeSchema: boolean): Omit<TypedProviderCatalog, "hash"> {
  assertExecutionContractDataBudget(value);
  const row = plainRecord(value, "Provider catalog");
  exactKeys(row, includeSchema ? CATALOG_FIELDS.slice(0, -1) : CATALOG_INPUT_FIELDS, "Provider catalog");
  if (includeSchema && row.schema !== PROVIDER_CATALOG_SCHEMA) fail("Provider catalog schema invalid");
  const models = denseArray(row.models, "Provider catalog models", MAX_MODELS, 1).map(catalogModel)
    .sort((a, b) => a.model < b.model ? -1 : a.model > b.model ? 1 : 0);
  if (new Set(models.map(model => model.model)).size !== models.length) fail("Provider catalog model repeated");
  return { schema: PROVIDER_CATALOG_SCHEMA, adapterId: token(row.adapterId, "Provider catalog adapterId"),
    adapterVersion: token(row.adapterVersion, "Provider catalog adapterVersion"), providerId: token(row.providerId, "Provider catalog providerId"),
    accountRef: accountRef(row.accountRef), accountIdentity: row.accountIdentity === "verified" || row.accountIdentity === "route-only"
      ? row.accountIdentity : fail("Provider catalog account identity invalid"), observedAt: canonicalUtc(row.observedAt), models };
}

export function createTypedProviderCatalog(input: TypedProviderCatalogInput): TypedProviderCatalog {
  const core = catalogCore(input, false);
  return withHash(core);
}

export function parseTypedProviderCatalog(value: unknown): TypedProviderCatalog {
  const row = plainRecord(value, "Provider catalog");
  exactKeys(row, CATALOG_FIELDS, "Provider catalog");
  if (row.schema !== PROVIDER_CATALOG_SCHEMA) fail("Provider catalog schema invalid");
  const { hash: _hash, ...rawCore } = row;
  const core = catalogCore(rawCore, true);
  const expected = digest(row.hash, "Provider catalog hash");
  if (canonicalTaskBindingHash(core) !== expected) fail("Provider catalog hash differs");
  return { ...core, hash: expected };
}

function profileRequest(value: unknown): {
  id: string; version: number; adapterId: string; adapterVersion: string; providerId: string; accountRef: string; model: string;
  requiredInputModalities: string[]; requiredCapabilities: string[]; parameters: unknown;
} {
  const row = plainRecord(value, "Typed execution profile input");
  exactKeys(row, PROFILE_INPUT_FIELDS, "Typed execution profile input");
  return { id: token(row.id, "Profile id"), version: version(row.version, "Profile version"),
    adapterId: token(row.adapterId, "Profile adapterId"), adapterVersion: token(row.adapterVersion, "Profile adapterVersion"),
    providerId: token(row.providerId, "Profile providerId"), accountRef: accountRef(row.accountRef), model: modelId(row.model, "Profile model"),
    requiredInputModalities: sortedUniqueStrings(row.requiredInputModalities, "Profile required input modalities", MAX_MODALITIES),
    requiredCapabilities: sortedUniqueStrings(row.requiredCapabilities, "Profile required capabilities", MAX_CAPABILITIES), parameters: row.parameters };
}

function profileEvidenceHash(input: Pick<TypedExecutionProfile, "adapterId" | "adapterVersion" | "providerId" | "accountRef" | "model">,
  capabilityEvidence: CapabilityEvidence): string {
  return canonicalTaskBindingHash({ schema: "negi-capability-evidence/1", adapterId: input.adapterId,
    adapterVersion: input.adapterVersion, providerId: input.providerId, accountRef: input.accountRef,
    model: input.model, capabilityEvidence });
}

function profileParametersHash(parameterSchema: ParameterSchemaVersion, parameters: Record<string, Primitive>): string {
  return canonicalTaskBindingHash({ schema: "negi-parameter-selection/1", parameterSchema, parameters });
}

function assertRequirements(requiredInputModalities: string[], requiredCapabilities: string[], evidence: CapabilityEvidence): void {
  if (requiredInputModalities.some(modality => !evidence.inputModalities.includes(modality)))
    fail("Profile input modality requirement is unavailable");
  if (requiredCapabilities.some(capability => !evidence.executionCapabilities.includes(capability)))
    fail("Profile execution capability requirement is unavailable");
}

export function createTypedExecutionProfile(input: TypedExecutionProfileInput, catalog: TypedProviderCatalog): TypedExecutionProfile {
  assertExecutionContractDataBudget([input, catalog]);
  const request = profileRequest(input);
  const observedCatalog = parseTypedProviderCatalog(catalog);
  const selected = observedCatalog.models.find(model => model.model === request.model);
  if (!selected) fail("Profile model is absent from provider catalog");
  if (request.adapterId !== observedCatalog.adapterId || request.adapterVersion !== observedCatalog.adapterVersion ||
      request.providerId !== observedCatalog.providerId || request.accountRef !== observedCatalog.accountRef)
    fail("Profile provider route differs from provider catalog");
  const schema = parseParameterSchema(selected.parameterSchema);
  const parameters = parameterMap(request.parameters, schema);
  const evidence = evidenceForModel(observedCatalog, selected);
  assertRequirements(request.requiredInputModalities, request.requiredCapabilities, evidence);
  const core: Omit<TypedExecutionProfile, "hash"> = { schema: EXECUTION_PROFILE_SCHEMA, id: request.id, version: request.version,
    adapterId: request.adapterId, adapterVersion: request.adapterVersion, providerId: request.providerId, accountRef: request.accountRef,
    model: request.model, requiredInputModalities: request.requiredInputModalities, requiredCapabilities: request.requiredCapabilities,
    parameterSchema: schema, parameters, parametersHash: profileParametersHash(schema, parameters), catalogHash: observedCatalog.hash,
    capabilityEvidence: evidence, capabilityHash: profileEvidenceHash(request, evidence) };
  return withHash(core);
}

function profileCore(value: unknown, includeSchema: boolean): Omit<TypedExecutionProfile, "hash"> {
  assertExecutionContractDataBudget(value);
  const row = plainRecord(value, "Typed execution profile");
  exactKeys(row, includeSchema ? PROFILE_FIELDS.slice(0, -1) : PROFILE_INPUT_FIELDS, "Typed execution profile");
  if (includeSchema && row.schema !== EXECUTION_PROFILE_SCHEMA) fail("Typed execution profile schema invalid");
  const request = profileRequest(includeSchema ? {
    id: row.id, version: row.version, adapterId: row.adapterId, adapterVersion: row.adapterVersion, providerId: row.providerId,
    accountRef: row.accountRef, model: row.model, requiredInputModalities: row.requiredInputModalities,
    requiredCapabilities: row.requiredCapabilities, parameters: row.parameters,
  } : value);
  const parameterSchema = parseParameterSchema(row.parameterSchema);
  const parameters = parameterMap(request.parameters, parameterSchema);
  const capabilityEvidence = normalizeEvidence(row.capabilityEvidence);
  assertRequirements(request.requiredInputModalities, request.requiredCapabilities, capabilityEvidence);
  const parametersHash = digest(row.parametersHash, "Profile parametersHash");
  const catalogHash = digest(row.catalogHash, "Profile catalogHash");
  const capabilityHash = digest(row.capabilityHash, "Profile capabilityHash");
  if (profileParametersHash(parameterSchema, parameters) !== parametersHash) fail("Profile parameters hash differs");
  if (profileEvidenceHash(request, capabilityEvidence) !== capabilityHash) fail("Profile capability evidence hash differs");
  return { schema: EXECUTION_PROFILE_SCHEMA, id: request.id, version: request.version, adapterId: request.adapterId,
    adapterVersion: request.adapterVersion, providerId: request.providerId, accountRef: request.accountRef, model: request.model,
    requiredInputModalities: request.requiredInputModalities, requiredCapabilities: request.requiredCapabilities, parameterSchema,
    parameters, parametersHash, catalogHash, capabilityEvidence, capabilityHash };
}

export function parseTypedExecutionProfile(value: unknown): TypedExecutionProfile {
  const row = plainRecord(value, "Typed execution profile");
  exactKeys(row, PROFILE_FIELDS, "Typed execution profile");
  if (row.schema !== EXECUTION_PROFILE_SCHEMA) fail("Typed execution profile schema invalid");
  const { hash: _hash, ...rawCore } = row;
  const core = profileCore(rawCore, true);
  const expected = digest(row.hash, "Profile hash");
  if (canonicalTaskBindingHash(core) !== expected) fail("Typed execution profile hash differs");
  return { ...core, hash: expected };
}

/** Compare a fixed profile with the exact catalog observation it was created from. */
export function assertTypedExecutionProfileTrustedCatalog(profile: TypedExecutionProfile, catalog: TypedProviderCatalog): TypedExecutionProfile {
  const fixed = parseTypedExecutionProfile(profile);
  const trusted = parseTypedProviderCatalog(catalog);
  if (fixed.catalogHash !== trusted.hash) fail("Profile catalog hash differs from trusted catalog");
  if (fixed.adapterId !== trusted.adapterId || fixed.adapterVersion !== trusted.adapterVersion ||
      fixed.providerId !== trusted.providerId || fixed.accountRef !== trusted.accountRef)
    fail("Profile provider route differs from trusted catalog");
  const selected = trusted.models.find(model => model.model === fixed.model);
  if (!selected) fail("Profile model is absent from trusted catalog");
  const expectedSchema = parseParameterSchema(selected.parameterSchema);
  if (canonicalTaskBindingHash(fixed.parameterSchema) !== canonicalTaskBindingHash(expectedSchema))
    fail("Profile parameter schema differs from trusted catalog");
  const expectedEvidence = evidenceForModel(trusted, selected);
  if (canonicalTaskBindingHash(fixed.capabilityEvidence) !== canonicalTaskBindingHash(expectedEvidence))
    fail("Profile capability evidence differs from trusted catalog");
  assertRequirements(fixed.requiredInputModalities, fixed.requiredCapabilities, expectedEvidence);
  return structuredClone(fixed);
}

export function parameterState(profile: TypedExecutionProfile, name: string): ParameterState {
  const fixed = parseTypedExecutionProfile(profile);
  if (typeof name !== "string") fail("Parameter name invalid");
  const definition = fixed.parameterSchema.definitions.find(candidate => candidate.name === name);
  if (!definition) return { state: "unsupported" };
  if (!Object.prototype.hasOwnProperty.call(fixed.parameters, name)) return { state: "supported-but-unspecified" };
  return { state: "specified", value: fixed.parameters[name] };
}

function observationReason(value: unknown): string {
  return safeText(value, "Parameter observation reason", MAX_REASON_LENGTH);
}

export function parseParameterObservation(value: unknown, schema: ParameterSchemaVersion): ParameterObservation {
  assertExecutionContractDataBudget([value, schema]);
  const parsedSchema = parseParameterSchema(schema);
  const row = plainRecord(value, "Parameter observation");
  exactKeys(row, OBSERVATION_FIELDS, "Parameter observation");
  if (row.schema !== PARAMETER_OBSERVATION_SCHEMA) fail("Parameter observation schema invalid");
  const valuesRow = plainRecord(row.values, "Parameter observation values");
  const names = parsedSchema.definitions.map(definition => definition.name);
  exactKeys(valuesRow, names, "Parameter observation values");
  const definitions = new Map(parsedSchema.definitions.map(definition => [definition.name, definition]));
  const entries = names.map((name): [string, ParameterObservationValue] => {
    const entry = plainRecord(valuesRow[name], `Parameter observation ${name}`);
    if (entry.state === "reported") {
      exactKeys(entry, ["state", "value"], `Parameter observation ${name}`);
      return [name, { state: "reported", value: validateParameterValue(definitions.get(name)!, entry.value, `Observed parameter ${name}`) }];
    } else if (entry.state === "unreported") {
      exactKeys(entry, ["state", "reason"], `Parameter observation ${name}`);
      return [name, { state: "unreported", reason: observationReason(entry.reason) }];
    } else fail(`Parameter observation ${name} state invalid`);
  });
  return { schema: PARAMETER_OBSERVATION_SCHEMA, values: Object.fromEntries(entries) };
}

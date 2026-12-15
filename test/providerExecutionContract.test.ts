import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertExecutionContractDataBudget,
  EXECUTION_CONTRACT_DATA_LIMITS,
  assertTypedExecutionProfileTrustedCatalog,
  createParameterSchema,
  createTypedExecutionProfile,
  createTypedProviderCatalog,
  parameterState,
  parseParameterObservation,
  parseParameterSchema,
  parseTypedExecutionProfile,
  parseTypedProviderCatalog,
  type ParameterSchemaVersion,
  type TypedProviderCatalog,
} from "../src/server/orchestration/providerExecutionContract.ts";

const accountRef = `account-${"a".repeat(64)}`;
const emptySchema = (): ParameterSchemaVersion => createParameterSchema({ id: "no-parameters", version: 1, definitions: [] });

function schema(): ParameterSchemaVersion {
  return createParameterSchema({ id: "typed-parameters", version: 1, definitions: [
    { name: "label", required: false, kind: "string", maximumLength: 8 },
    { name: "enabled", required: false, kind: "boolean" },
    { name: "count", required: false, kind: "integer", minimum: 0, maximum: 4 },
    { name: "ratio", required: true, kind: "number", minimum: 0, maximum: 1 },
    { name: "mode", required: false, kind: "enum", choices: ["slow", "fast"] },
  ] });
}

function catalog(parameterSchema = schema()): TypedProviderCatalog {
  return createTypedProviderCatalog({ adapterId: "fixture-adapter", adapterVersion: "2", providerId: "fixture-provider",
    accountRef, accountIdentity: "verified", observedAt: "2026-10-12T00:00:00.000Z", models: [
      { model: "fixture/model:v2", inputModalities: ["image", "text"], executionCapabilities: ["workspace-write", "thread-resume"], parameterSchema },
    ] });
}

function catalogInput(value: TypedProviderCatalog, overrides: Partial<TypedProviderCatalog> = {}) {
  const { schema: _schema, hash: _hash, ...core } = value;
  return { ...core, ...overrides };
}

function profileInput(catalogValue: TypedProviderCatalog, parameters: Record<string, string | number | boolean> = { ratio: 0.5 }) {
  return { id: "profile-a", version: 1, adapterId: catalogValue.adapterId, adapterVersion: catalogValue.adapterVersion,
    providerId: catalogValue.providerId, accountRef: catalogValue.accountRef, model: "fixture/model:v2",
    requiredInputModalities: ["text"], requiredCapabilities: ["thread-resume"], parameters } as const;
}

test("schemas and catalogs sort set-like values, reject duplicates, and detach nested input", () => {
  const parameterSchema = createParameterSchema({ id: "ordering", version: 1, definitions: [
    { name: "zeta", required: false, kind: "enum", choices: ["z", "a"] },
    { name: "alpha", required: false, kind: "boolean" },
  ] });
  assert.deepEqual(parameterSchema.definitions.map(definition => definition.name), ["alpha", "zeta"]);
  assert.deepEqual((parameterSchema.definitions[1] as { choices: string[] }).choices, ["a", "z"]);

  const models = [{ model: "z/model:2", inputModalities: ["text", "image"], executionCapabilities: ["write", "read"], parameterSchema },
    { model: "a/model", inputModalities: ["text"], executionCapabilities: [], parameterSchema: emptySchema() }];
  const value = createTypedProviderCatalog({ adapterId: "adapter", adapterVersion: "1", providerId: "provider", accountRef,
    accountIdentity: "route-only", observedAt: "2026-10-12T00:00:00.000Z", models });
  assert.deepEqual(value.models.map(model => model.model), ["a/model", "z/model:2"]);
  assert.deepEqual(value.models[1].inputModalities, ["image", "text"]);
  models[0].inputModalities.push("mutated");
  parameterSchema.definitions.push({ name: "mutated", required: false, kind: "boolean" });
  assert.deepEqual(value.models[1].inputModalities, ["image", "text"]);
  assert.equal(value.models[1].parameterSchema.definitions.some(definition => definition.name === "mutated"), false);

  const reordered = JSON.parse(JSON.stringify(value, (key, entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.entries(entry).reverse());
  }));
  assert.deepEqual(parseTypedProviderCatalog(reordered), value);
  assert.throws(() => createTypedProviderCatalog(catalogInput(value, { models: [...value.models, value.models[0]] })), /repeated|duplicate/);
});

test("empty parameter schemas and optional false, zero, and empty values remain absent or specified", () => {
  const noEffortCatalog = createTypedProviderCatalog({ adapterId: "adapter", adapterVersion: "1", providerId: "provider", accountRef,
    accountIdentity: "verified", observedAt: "2026-10-12T00:00:00.000Z", models: [{ model: "provider/model:v1",
      inputModalities: ["text"], executionCapabilities: [], parameterSchema: emptySchema() }] });
  const noEffortProfile = createTypedExecutionProfile({ ...profileInput(noEffortCatalog, {}), model: "provider/model:v1",
    requiredCapabilities: [] }, noEffortCatalog);
  assert.deepEqual(noEffortProfile.parameters, {});
  assert.equal(Object.prototype.hasOwnProperty.call(noEffortProfile.parameters, "effort"), false);
  assert.deepEqual(parameterState(noEffortProfile, "effort"), { state: "unsupported" });

  const fullCatalog = catalog();
  const fullProfile = createTypedExecutionProfile(profileInput(fullCatalog, { ratio: 0, enabled: false, label: "", count: 0 }), fullCatalog);
  assert.deepEqual(parameterState(fullProfile, "mode"), { state: "supported-but-unspecified" });
  assert.deepEqual(parameterState(fullProfile, "ratio"), { state: "specified", value: 0 });
  assert.deepEqual(parameterState(fullProfile, "enabled"), { state: "specified", value: false });
  assert.deepEqual(parameterState(fullProfile, "label"), { state: "specified", value: "" });
});

test("profile parsing pins parameter, capability, catalog, and complete profile hashes", () => {
  const observed = catalog();
  const profile = createTypedExecutionProfile(profileInput(observed, { ratio: 0.25, mode: "fast" }), observed);
  assert.deepEqual(parseTypedExecutionProfile(profile), profile);
  assert.deepEqual(assertTypedExecutionProfileTrustedCatalog(profile, observed), profile);

  for (const field of ["parametersHash", "catalogHash", "capabilityHash", "hash"] as const) {
    const changed = structuredClone(profile);
    changed[field] = "0".repeat(64);
    assert.throws(() => parseTypedExecutionProfile(changed), /hash differs|lowercase SHA-256/);
  }
  const changedEvidence = structuredClone(profile);
  changedEvidence.capabilityEvidence.inputModalities.push("audio");
  assert.throws(() => parseTypedExecutionProfile(changedEvidence), /capability evidence hash|profile hash differs/);

  const laterCatalog = createTypedProviderCatalog(catalogInput(observed, { observedAt: "2026-10-12T00:00:01.000Z" }));
  assert.throws(() => assertTypedExecutionProfileTrustedCatalog(profile, laterCatalog), /catalog hash/);
  const substituted = createTypedProviderCatalog(catalogInput(observed, { providerId: "other-provider" }));
  assert.throws(() => assertTypedExecutionProfileTrustedCatalog(profile, substituted), /catalog hash|route/);
  const substitutedModel = createTypedProviderCatalog(catalogInput(observed, { models: [{ ...observed.models[0], model: "other/model" }] }));
  assert.throws(() => assertTypedExecutionProfileTrustedCatalog(profile, substitutedModel), /catalog hash|model/);
});

test("required, type, range, unknown, duplicate, malformed identity, and non-finite values fail", () => {
  const observed = catalog();
  assert.throws(() => createTypedExecutionProfile(profileInput(observed, {}), observed), /Required parameter ratio/);
  assert.throws(() => createTypedExecutionProfile(profileInput(observed, { ratio: 0.5, unknown: true }), observed), /unknown/);
  assert.throws(() => createTypedExecutionProfile(profileInput(observed, { ratio: 2 }), observed), /range/);
  assert.throws(() => createTypedExecutionProfile(profileInput(observed, { ratio: "0.5" }), observed), /number/);
  assert.throws(() => createTypedExecutionProfile(profileInput(observed, { ratio: Number.NaN }), observed), /number|primitive/);
  assert.throws(() => createParameterSchema({ id: "duplicate", version: 1, definitions: [
    { name: "x", required: false, kind: "boolean" }, { name: "x", required: false, kind: "boolean" },
  ] }), /duplicate/);
  assert.throws(() => createParameterSchema({ id: "range", version: 1, definitions: [
    { name: "x", required: false, kind: "number", minimum: Number.POSITIVE_INFINITY, maximum: 1 },
  ] }), /invalid/);
  assert.throws(() => createTypedProviderCatalog({ adapterId: "adapter", adapterVersion: "1", providerId: "provider",
    accountRef: "not-an-account", accountIdentity: "verified", observedAt: "2026-10-12T00:00:00.000Z", models: [{ model: "x",
      inputModalities: [], executionCapabilities: [], parameterSchema: emptySchema() }] }), /account/);
  assert.throws(() => createTypedProviderCatalog({ adapterId: "adapter", adapterVersion: "1", providerId: "provider", accountRef,
    accountIdentity: "verified", observedAt: "2026-10-12T00:00:00Z", models: [{ model: "x", inputModalities: [], executionCapabilities: [], parameterSchema: emptySchema() }] }), /UTC/);
  assert.throws(() => createTypedProviderCatalog({ adapterId: "adapter", adapterVersion: "1", providerId: "provider", accountRef,
    accountIdentity: "verified", observedAt: "2026-10-12T00:00:00.000Z", models: [] }), /size|empty/);
});

test("plain dense data and exact observation keys are required; observations validate independently", () => {
  const observed = catalog();
  const profile = createTypedExecutionProfile(profileInput(observed, { ratio: 0 }), observed);
  const sparse = [] as unknown[]; sparse.length = 1;
  assert.throws(() => createTypedProviderCatalog(catalogInput(observed, { models: sparse as never })), /dense/);
  const getter = [{ model: "other", inputModalities: [], executionCapabilities: [], parameterSchema: emptySchema() }];
  Object.defineProperty(getter[0], "model", { enumerable: true, get: () => "other" });
  assert.throws(() => createTypedProviderCatalog(catalogInput(observed, { models: getter as never })), /data properties/);
  const symbols = structuredClone(observed) as TypedProviderCatalog & Record<symbol, unknown>;
  symbols[Symbol("extra")] = true;
  assert.throws(() => parseTypedProviderCatalog(symbols), /symbol/);

  const parameterSchema = schema();
  const observation = parseParameterObservation({ schema: "negi-parameter-observation/1", values: {
    count: { state: "reported", value: 0 }, enabled: { state: "reported", value: false },
    label: { state: "reported", value: "" }, mode: { state: "unreported", reason: "not-reported" },
    ratio: { state: "unreported", reason: "unavailable" },
  } }, parameterSchema);
  assert.deepEqual(observation.values.count, { state: "reported", value: 0 });
  assert.deepEqual(observation.values.mode, { state: "unreported", reason: "not-reported" });
  assert.throws(() => parseParameterObservation({ schema: "negi-parameter-observation/1", values: {
    count: { state: "reported", value: 0 }, enabled: { state: "reported", value: false }, label: { state: "reported", value: "" },
    mode: { state: "unreported", reason: "not-reported" }, ratio: { state: "reported", value: 2 },
  } }, parameterSchema), /range/);
  assert.throws(() => parseParameterObservation({ schema: "negi-parameter-observation/1", values: {
    count: { state: "reported", value: 0 }, enabled: { state: "reported", value: false }, label: { state: "reported", value: "" },
    mode: { state: "unreported", reason: "not-reported" },
  } }, parameterSchema), /fields invalid/);
  assert.equal(profile.parameters.ratio, 0);
});

test("prototype-like provider parameter names remain own data properties in request and observation", () => {
  const parameterSchema = createParameterSchema({ id: "provider-property-names", version: 1,
    definitions: [{ name: "__proto__", required: true, kind: "boolean" }] });
  const observed = catalog(parameterSchema);
  const parameters = JSON.parse('{"__proto__":false}');
  const profile = createTypedExecutionProfile(profileInput(observed, parameters), observed);
  assert.equal(Object.getPrototypeOf(profile.parameters), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(profile.parameters, "__proto__"));
  assert.deepEqual(parameterState(profile, "__proto__"), { state: "specified", value: false });
  assert.deepEqual(parseTypedExecutionProfile(profile), profile);
  const observation = parseParameterObservation({ schema: "negi-parameter-observation/1",
    values: JSON.parse('{"__proto__":{"state":"reported","value":false}}') }, parameterSchema);
  assert.equal(Object.getPrototypeOf(observation.values), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(observation.values, "__proto__"));
  assert.deepEqual(observation.values.__proto__, { state: "reported", value: false });
});

test("negative zero string bounds have the same canonical value before and after JSON persistence", () => {
  const make = (maximumLength: number) => createParameterSchema({ id: "zero-bound", version: 1,
    definitions: [{ name: "empty", kind: "string", required: false, maximumLength }] });
  const negative = make(-0), positive = make(0);
  assert.deepEqual(negative, positive);
  assert.equal(Object.is((negative.definitions[0] as { maximumLength: number }).maximumLength, -0), false);
  assert.deepEqual(parseParameterSchema(JSON.parse(JSON.stringify(negative))), negative);
});

test("catalog aggregate limits count expanded shared definitions and choices before normalization", () => {
  const base = catalogInput(catalog());
  const booleanSchema = createParameterSchema({ id: "many-definitions", version: 1,
    definitions: Array.from({ length: 256 }, (_, i) => ({ name: `p${i}`, kind: "boolean" as const, required: false })) });
  const model = (i: number, parameterSchema: ParameterSchemaVersion) => ({ model: `model-${i}`,
    inputModalities: ["text"], executionCapabilities: [], parameterSchema });
  const definitionsAtLimit = Array.from({ length: 16 }, (_, i) => model(i, booleanSchema));
  const acceptedDefinitions = createTypedProviderCatalog({ ...base, models: definitionsAtLimit });
  assert.deepEqual(parseTypedProviderCatalog(JSON.parse(JSON.stringify(acceptedDefinitions))), acceptedDefinitions);
  const one = createParameterSchema({ id: "one-definition", version: 1,
    definitions: [{ name: "p0", kind: "boolean", required: false }] });
  assert.throws(() => createTypedProviderCatalog({ ...base, models: [...definitionsAtLimit, model(16, one)] }), /definition capacity/);
  assert.throws(() => parseTypedProviderCatalog({ ...acceptedDefinitions, models: [...definitionsAtLimit, model(16, one)] }), /definition capacity/);

  const choices = Array.from({ length: 256 }, (_, i) => `choice-${i}`);
  const enumSchema = createParameterSchema({ id: "many-choices", version: 1,
    definitions: [{ name: "choice", kind: "enum", required: false, choices }] });
  const choicesAtLimit = Array.from({ length: 64 }, (_, i) => model(i, enumSchema));
  assert.doesNotThrow(() => createTypedProviderCatalog({ ...base, models: choicesAtLimit }));
  const oneChoice = createParameterSchema({ id: "one-choice", version: 1,
    definitions: [{ name: "choice", kind: "enum", required: false, choices: ["one"] }] });
  assert.throws(() => createTypedProviderCatalog({ ...base, models: [...choicesAtLimit, model(64, oneChoice)] }), /choice capacity/);
});

test("whole input budgets bound text, nodes, depth and cycles without deduplicating shared references", () => {
  const { textCodeUnits, nodes, depth } = EXECUTION_CONTRACT_DATA_LIMITS;
  const textAtLimit = Array.from({ length: 256 }, () => "x".repeat(textCodeUnits / 256));
  assert.doesNotThrow(() => assertExecutionContractDataBudget(textAtLimit));
  assert.throws(() => assertExecutionContractDataBudget([...textAtLimit, "x"]), /text capacity/);
  const shared = Array.from({ length: 1000 }, () => false);
  const nodesAtLimit = [...Array.from({ length: 59 }, () => shared), Array.from({ length: nodes - 59_061 }, () => false)];
  assert.doesNotThrow(() => assertExecutionContractDataBudget(nodesAtLimit));
  nodesAtLimit[59].push(false);
  assert.throws(() => assertExecutionContractDataBudget(nodesAtLimit), /data capacity/);
  let nested: unknown = false;
  for (let i = 0; i < depth; i++) nested = [nested];
  assert.doesNotThrow(() => assertExecutionContractDataBudget(nested));
  assert.throws(() => assertExecutionContractDataBudget([nested]), /data capacity/);
  const cyclic: unknown[] = []; cyclic.push(cyclic);
  assert.throws(() => assertExecutionContractDataBudget(cyclic), /cyclic/);
});

// Typed Task execution configuration candidate for R3.
//
// This module is deliberately a pure boundary. It parses the complete saved
// assignment and its catalog snapshot, but it does not read paths, verify
// human or planner proofs, publish a Task, start a provider, or resolve any
// current settings. A later runtime participant may consume this immutable
// value after it performs those independent checks.
import { isAbsolute } from "node:path";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { assertExecutionAssignmentCatalogs, parseExecutionAssignment } from "./executionAssignment.ts";
import { assertExecutionContractDataBudget, parseTypedProviderCatalog, type TypedProviderCatalog } from "./providerExecutionContract.ts";
import { parseSourcedExecutionAssignment, type SourcedExecutionAssignment } from "./sourcedExecutionAssignment.ts";

const SCHEMA = "negi-task-execution/3" as const;
const CATALOG_SCHEMA = "negi-typed-execution-catalog/1" as const;
const SHA256 = /^[0-9a-f]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface TypedExecutionArtifactReference {
  path: string;
  sha256: string;
}

export interface TypedApprovedPlanReference {
  proofDirectory: string;
  path: string;
  requestId: string;
  sha256: string;
}

export interface TypedExecutionCatalog {
  reference: TypedExecutionArtifactReference;
  snapshot: {
    schema: typeof CATALOG_SCHEMA;
    catalogs: readonly TypedProviderCatalog[];
    sha256: string;
  };
}

export interface TypedTaskExecutionConfigInput {
  runId: string;
  projectId: string;
  checkout: string;
  vault: string;
  snapshot: string;
  outputDir: string;
  schedulerPath: string;
  assignment: SourcedExecutionAssignment;
  catalog: TypedExecutionCatalog;
  contract: TypedExecutionArtifactReference;
  context: TypedExecutionArtifactReference;
  approvedPlan: TypedApprovedPlanReference;
}

export interface TypedTaskExecutionConfig extends Omit<TypedTaskExecutionConfigInput, "assignment" | "catalog"> {
  schema: typeof SCHEMA;
  assignment: SourcedExecutionAssignment;
  catalog: TypedExecutionCatalog;
  configSha256: string;
}

type ConfigCore = Omit<TypedTaskExecutionConfig, "configSha256">;
/** Complete review subject before the independent approval receipt exists.
 * Both receipt-dependent fields are excluded to avoid an indirect hash cycle. */
export type TypedTaskExecutionSubject = Omit<ConfigCore, "approvedPlan">;
export type TypedTaskExecutionSubjectInput = Omit<TypedTaskExecutionConfigInput, "approvedPlan">;

function fail(message: string): never { throw Error("Typed Task execution config: " + message); }
function check(value: unknown, message: string): asserts value { if (!value) fail(message); }

function record(value: unknown, message: string): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value), `${message} object required`);
  const row = value as Record<string, unknown>;
  check(Object.getPrototypeOf(row) === Object.prototype || Object.getPrototypeOf(row) === null,
    `${message} plain object required`);
  check(Reflect.ownKeys(row).every(key => typeof key === "string" &&
    Object.getOwnPropertyDescriptor(row, key)?.enumerable &&
    "value" in Object.getOwnPropertyDescriptor(row, key)!), `${message} data fields required`);
  return row;
}

function exactKeys(row: Record<string, unknown>, expected: readonly string[], message: string): void {
  const actual = Object.keys(row).sort(), wanted = [...expected].sort();
  check(actual.length === wanted.length && actual.every((key, index) => key === wanted[index]), `${message} fields invalid`);
}

function denseList(value: unknown, message: string, minimum = 0, maximum = 128): unknown[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    value.length >= minimum && value.length <= maximum, `${message} list invalid`);
  const list = value as unknown[];
  check(Reflect.ownKeys(list).length === list.length + 1 &&
    Array.from({ length: list.length }, (_, index) => Object.getOwnPropertyDescriptor(list, String(index)))
      .every(descriptor => descriptor?.enumerable && "value" in descriptor), `${message} dense list invalid`);
  return list;
}

function digest(value: unknown, message: string): string {
  check(typeof value === "string" && SHA256.test(value), `${message} must be a lowercase SHA-256`);
  return value;
}

function token(value: unknown, message: string): string {
  check(typeof value === "string" && TOKEN.test(value), `${message} invalid`); return value;
}

function absolutePath(value: unknown, message: string): string {
  check(typeof value === "string" && isAbsolute(value) && value.length <= 2048 && !/[\0\r\n]/.test(value),
    `${message} must be an absolute path`);
  return value;
}

function artifact(value: unknown, message: string): TypedExecutionArtifactReference {
  const row = record(value, message); exactKeys(row, ["path", "sha256"], message);
  return { path: absolutePath(row.path, `${message}.path`), sha256: digest(row.sha256, `${message}.sha256`) };
}

function approvedPlan(value: unknown): TypedApprovedPlanReference {
  const row = record(value, "approvedPlan");
  exactKeys(row, ["proofDirectory", "path", "requestId", "sha256"], "approvedPlan");
  check(UUID.test(String(row.requestId)), "approvedPlan.requestId invalid");
  return {
    proofDirectory: absolutePath(row.proofDirectory, "approvedPlan.proofDirectory"),
    path: absolutePath(row.path, "approvedPlan.path"),
    requestId: String(row.requestId),
    sha256: digest(row.sha256, "approvedPlan.sha256"),
  };
}

function cloneAndFreeze<T>(value: T): T {
  const cloned = structuredClone(value);
  const seen = new WeakSet<object>();
  const freeze = (current: unknown): void => {
    if (!current || typeof current !== "object" || seen.has(current)) return;
    seen.add(current);
    for (const child of Object.values(current as Record<string, unknown>)) freeze(child);
    Object.freeze(current);
  };
  freeze(cloned);
  return cloned;
}

function parsedCatalogs(value: unknown): TypedProviderCatalog[] {
  const rows = denseList(value, "catalog snapshot", 1, 256).map(parseTypedProviderCatalog)
    .sort((left, right) => left.hash < right.hash ? -1 : left.hash > right.hash ? 1 : 0);
  check(new Set(rows.map(row => row.hash)).size === rows.length, "catalog snapshot contains a duplicate");
  return rows;
}

function catalogSnapshotCore(catalogs: readonly TypedProviderCatalog[]) {
  return { schema: CATALOG_SCHEMA, catalogs: catalogs.map(catalog => structuredClone(catalog)) };
}

function parseCatalog(value: unknown): TypedExecutionCatalog {
  const row = record(value, "catalog"); exactKeys(row, ["reference", "snapshot"], "catalog");
  const reference = artifact(row.reference, "catalog.reference");
  const snapshotRow = record(row.snapshot, "catalog.snapshot");
  exactKeys(snapshotRow, ["schema", "catalogs", "sha256"], "catalog.snapshot");
  check(snapshotRow.schema === CATALOG_SCHEMA, "catalog snapshot schema unsupported");
  const catalogs = parsedCatalogs(snapshotRow.catalogs);
  const core = catalogSnapshotCore(catalogs), snapshotSha256 = digest(snapshotRow.sha256, "catalog.snapshot.sha256");
  check(canonicalTaskBindingHash(core) === snapshotSha256, "catalog snapshot digest differs");
  check(reference.sha256 === snapshotSha256, "catalog reference differs from its snapshot");
  return { reference, snapshot: { ...core, catalogs, sha256: snapshotSha256 } };
}

function subjectCore(value: unknown): TypedTaskExecutionSubject {
  assertExecutionContractDataBudget(value);
  const row = record(value, "config");
  exactKeys(row, ["schema", "runId", "projectId", "checkout", "vault", "snapshot", "outputDir", "schedulerPath",
    "assignment", "catalog", "contract", "context"], "config");
  check(row.schema === SCHEMA, "schema unsupported");
  const assignment = parseSourcedExecutionAssignment(row.assignment);
  const runId = token(row.runId, "runId"), projectId = token(row.projectId, "projectId");
  check(assignment.runId === runId && assignment.projectId === projectId, "assignment identity differs");
  const catalog = parseCatalog(row.catalog);
  const assignmentCore = { schema: "negi-execution-assignment/1" as const, runId: assignment.runId,
    projectId: assignment.projectId, configuration: assignment.configuration, roles: assignment.roles,
    workflow: assignment.workflow, policy: assignment.policy, contractSha256: assignment.contractSha256,
    contextSha256: assignment.contextSha256, baseSha: assignment.baseSha, planner: assignment.planner };
  assertExecutionAssignmentCatalogs(parseExecutionAssignment({ ...assignmentCore,
    hash: canonicalTaskBindingHash(assignmentCore) }), catalog.snapshot.catalogs as TypedProviderCatalog[]);
  const contract = artifact(row.contract, "contract"), context = artifact(row.context, "context");
  check(contract.sha256 === assignment.contractSha256, "contract reference differs from assignment");
  check(context.sha256 === assignment.contextSha256, "context reference differs from assignment");
  const result: TypedTaskExecutionSubject = {
    schema: SCHEMA, runId, projectId,
    checkout: absolutePath(row.checkout, "checkout"), vault: absolutePath(row.vault, "vault"),
    snapshot: absolutePath(row.snapshot, "snapshot"), outputDir: absolutePath(row.outputDir, "outputDir"),
    schedulerPath: absolutePath(row.schedulerPath, "schedulerPath"), assignment, catalog, contract, context,
  };
  assertExecutionContractDataBudget(result); return result;
}

function configCore(value: unknown): ConfigCore {
  assertExecutionContractDataBudget(value);
  const row = record(value, "config");
  exactKeys(row, ["schema", "runId", "projectId", "checkout", "vault", "snapshot", "outputDir", "schedulerPath",
    "assignment", "catalog", "contract", "context", "approvedPlan"], "config");
  return { ...subjectCore(Object.fromEntries(Object.entries(row).filter(([key]) => key !== "approvedPlan"))),
    approvedPlan: approvedPlan(row.approvedPlan) };
}

export function createTypedTaskExecutionSubject(input: TypedTaskExecutionSubjectInput): TypedTaskExecutionSubject {
  assertExecutionContractDataBudget(input);
  return cloneAndFreeze(subjectCore({ ...input, schema: SCHEMA }));
}

export function parseTypedTaskExecutionSubject(value: unknown): TypedTaskExecutionSubject {
  return cloneAndFreeze(subjectCore(value));
}

function configDigest(core: ConfigCore): string { return canonicalTaskBindingHash(core); }

/** Build a catalog snapshot/reference from one immutable set of typed catalogs.
 * The reference hash is the canonical snapshot hash; a future authenticated
 * reader may additionally verify the referenced file bytes before dispatch. */
export function createTypedExecutionCatalog(input: { path: string; catalogs: readonly TypedProviderCatalog[] }): TypedExecutionCatalog {
  assertExecutionContractDataBudget(input);
  const catalogs = parsedCatalogs(input.catalogs), core = catalogSnapshotCore(catalogs), sha256 = canonicalTaskBindingHash(core);
  const result: TypedExecutionCatalog = { reference: { path: absolutePath(input.path, "catalog.reference.path"), sha256 },
    snapshot: { ...core, catalogs, sha256 } };
  assertExecutionContractDataBudget(result); return cloneAndFreeze(result);
}

export function createTypedTaskExecutionConfig(input: TypedTaskExecutionConfigInput): TypedTaskExecutionConfig {
  assertExecutionContractDataBudget(input);
  const assignment = parseSourcedExecutionAssignment(input.assignment), catalog = parseCatalog(input.catalog);
  const core = configCore({ schema: SCHEMA, runId: input.runId, projectId: input.projectId,
    checkout: input.checkout, vault: input.vault, snapshot: input.snapshot, outputDir: input.outputDir,
    schedulerPath: input.schedulerPath, assignment, catalog, contract: input.contract, context: input.context,
    approvedPlan: input.approvedPlan });
  const result = { ...core, configSha256: configDigest(core) };
  assertExecutionContractDataBudget(result); return cloneAndFreeze(result);
}

/** Parse a complete /3 config. No settings history or current defaults are read.
 * expectedSha256 is an optional external envelope check for a caller that
 * stores the digest beside the config bytes. */
export function parseTypedTaskExecutionConfig(value: unknown, expectedSha256?: string): TypedTaskExecutionConfig {
  assertExecutionContractDataBudget(value);
  const row = record(value, "config");
  exactKeys(row, ["schema", "runId", "projectId", "checkout", "vault", "snapshot", "outputDir", "schedulerPath",
    "assignment", "catalog", "contract", "context", "approvedPlan", "configSha256"], "config");
  const core = configCore(Object.fromEntries(Object.entries(row).filter(([key]) => key !== "configSha256")));
  const configSha256 = digest(row.configSha256, "configSha256");
  check(configDigest(core) === configSha256, "config digest differs");
  if (expectedSha256 !== undefined) check(configSha256 === digest(expectedSha256, "expected config digest"), "external config digest differs");
  return cloneAndFreeze({ ...core, configSha256 });
}

/** Canonical digest for the full immutable /3 config, excluding its digest
 * field itself. Parsing first keeps callers from hashing unvalidated bytes. */
export function typedTaskExecutionConfigSha256(value: TypedTaskExecutionConfig): string {
  const { configSha256: ignoredConfigSha256, ...core } = parseTypedTaskExecutionConfig(value);
  void ignoredConfigSha256;
  return configDigest(core);
}

export const typedTaskExecutionConfigDigest = typedTaskExecutionConfigSha256;

// Canonical provider calls over an already authenticated fixed binding. These
// functions grant no authority and never load current defaults or perform I/O.
import { isAbsolute } from "node:path";
import { parseExecutionProfile, type ExecutionProfileVersion } from "./modelRegistry.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson, parseFinalizedRunBinding, type FinalizedRunBinding } from "./taskModelBinding.ts";
import { parseExecutionAssignment, type ExecutionAssignment } from "./executionAssignment.ts";
import { parseSourcedExecutionAssignment, type SourcedExecutionAssignment } from "./sourcedExecutionAssignment.ts";
import { assertExecutionContractDataBudget, createParameterSchema, parseParameterSchema, parseParameterObservation,
  type ParameterSchemaVersion, type ParameterObservation, type Primitive, type TypedExecutionProfile } from "./providerExecutionContract.ts";
import { resolveTaskExecutionPolicy } from "./taskExecutionPolicy.ts";
import type { TaskExecutionReceipt } from "./humanReviewProof.ts";

export type ProviderInvocationBinding = FinalizedRunBinding | ExecutionAssignment | SourcedExecutionAssignment;
export type ProviderInvocationProfile = ExecutionProfileVersion | TypedExecutionProfile;
export type ProviderInvocationOperation = { kind: "thread-start" } |
  { kind: "turn-start"; threadId: string; parentRequestHash: string };
export interface ProviderInvocationInput {
  binding: ProviderInvocationBinding;
  configSha256: string; attemptId: string; intentId: string;
  roleId: string; stepId: string | null; cwd: string;
  planSha256: string; promptSha256: string; operation: ProviderInvocationOperation;
}
export interface ProviderInvocation extends ProviderInvocationInput {
  schema: "negi-provider-invocation/1";
  parameterSchema: ParameterSchemaVersion; parameters: Record<string, Primitive>; hash: string;
}
export interface ProviderObservationScope {
  runId: string; configSha256: string; bindingHash: string; attemptId: string; intentId: string;
  roleId: string; stepId: string | null; profileHash: string;
}
export interface ProviderThreadSettings {
  threadId: string; providerId: string; model: string; accountRef: string; parameters: ParameterObservation;
}
export interface ProviderThreadObservation extends ProviderThreadSettings {
  schema: "negi-provider-thread-observation/1"; source: "thread/start";
  requestHash: string; scope: ProviderObservationScope; hash: string;
}
const inputFields = ["binding", "configSha256", "attemptId", "intentId", "roleId", "stepId", "cwd", "planSha256", "promptSha256", "operation"];
const same = (left: unknown, right: unknown) => canonicalTaskBindingJson(left) === canonicalTaskBindingJson(right);
function check(condition: unknown, message: string): asserts condition { if (!condition) throw Error("Provider invocation: " + message); }
function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), "plain object required");
  check(Reflect.ownKeys(value).every(key => typeof key === "string" &&
    Object.getOwnPropertyDescriptor(value, key)?.enumerable && "value" in Object.getOwnPropertyDescriptor(value, key)!), "data fields required");
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: string[]): void {
  const actual = Object.keys(value).sort(), wanted = [...expected].sort();
  check(actual.length === wanted.length && actual.every((key, i) => key === wanted[i]), "fields invalid");
}
function label(value: unknown, maximum = 200): string {
  check(typeof value === "string" && value.length > 0 && value.length <= maximum && !/[\0\r\n]/.test(value), "identity invalid"); return value;
}
function digest(value: unknown): string { check(typeof value === "string" && /^[0-9a-f]{64}$/.test(value), "hash invalid"); return value; }
function stamped<T extends object>(core: T): T & { hash: string } {
  assertExecutionContractDataBudget(core);
  const result = { ...core, hash: canonicalTaskBindingHash(core) };
  assertExecutionContractDataBudget(result); return result;
}
function binding(value: unknown): ProviderInvocationBinding {
  const row = record(value);
  if (row.schema === "negi-finalized-run-binding/1") return parseFinalizedRunBinding(row);
  if (row.schema === "negi-execution-assignment/1") return parseExecutionAssignment(row);
  if (row.schema === "negi-execution-assignment/2") return parseSourcedExecutionAssignment(row);
  throw Error("Provider invocation: binding schema held; no fallback");
}
function selectedProfile(source: ProviderInvocationBinding, roleId: string, stepId: string | null): ProviderInvocationProfile {
  if (source.schema === "negi-finalized-run-binding/1") {
    check(roleId === "implementer" && stepId === null, "legacy execution role or step differs");
    return parseExecutionProfile(source.roles.implementer.profile);
  }
  const step = source.workflow.steps.find(step => step.id === stepId);
  check(step && step.role.id === roleId, "workflow step or role differs");
  const role = source.roles.find(role => role.definition.id === roleId);
  check(role && role.binding.profile.capabilityEvidence.accountIdentity === "verified", "role profile unavailable");
  return role.binding.profile;
}
function requestedParameters(profile: ProviderInvocationProfile): { parameterSchema: ParameterSchemaVersion; parameters: Record<string, Primitive> } {
  if (profile.schema === "negi-execution-profile/2") return {
    parameterSchema: parseParameterSchema(profile.parameterSchema), parameters: structuredClone(profile.parameters),
  };
  const efforts = profile.capabilityEvidence.efforts;
  check(profile.effort === null ? efforts.length === 0 : efforts.includes(profile.effort), "legacy effort capability differs");
  return { parameterSchema: createParameterSchema({ id: "legacy-codex-effort", version: 1,
    definitions: efforts.length ? [{ name: "effort", kind: "enum", required: false, choices: efforts }] : [] }),
    parameters: profile.effort === null ? {} : { effort: profile.effort } };
}
function core(value: unknown): Omit<ProviderInvocation, "hash"> {
  const row = record(value); keys(row, inputFields);
  const source = binding(row.binding), roleId = label(row.roleId, 100), stepId = row.stepId === null ? null : label(row.stepId, 100);
  const cwd = label(row.cwd, 2048); check(isAbsolute(cwd), "absolute checkout required");
  const op = record(row.operation); let operation: ProviderInvocationOperation;
  if (op.kind === "thread-start") { keys(op, ["kind"]); operation = { kind: "thread-start" }; }
  else {
    keys(op, ["kind", "threadId", "parentRequestHash"]); check(op.kind === "turn-start", "operation unsupported");
    operation = { kind: "turn-start", threadId: label(op.threadId), parentRequestHash: digest(op.parentRequestHash) };
  }
  return { schema: "negi-provider-invocation/1", binding: source, configSha256: digest(row.configSha256),
    attemptId: label(row.attemptId), intentId: label(row.intentId, 4096), roleId, stepId, cwd,
    planSha256: digest(row.planSha256), promptSha256: digest(row.promptSha256), operation,
    ...requestedParameters(selectedProfile(source, roleId, stepId)) };
}
export function createProviderInvocation(input: ProviderInvocationInput): ProviderInvocation {
  assertExecutionContractDataBudget(input); return stamped(core(input));
}
export function parseProviderInvocation(value: unknown): ProviderInvocation {
  assertExecutionContractDataBudget(value);
  const row = record(value); keys(row, ["schema", ...inputFields, "parameterSchema", "parameters", "hash"]);
  check(row.schema === "negi-provider-invocation/1", "request schema held");
  const input = Object.fromEntries(inputFields.map(key => [key, row[key]])), normalized = core(input);
  check(same(normalized.parameterSchema, row.parameterSchema) && same(normalized.parameters, row.parameters), "parameter projection differs from fixed profile");
  check(canonicalTaskBindingHash(normalized) === digest(row.hash), "request hash differs");
  return { ...normalized, hash: row.hash } as ProviderInvocation;
}
export function providerInvocationProfile(value: ProviderInvocation): ProviderInvocationProfile {
  const request = parseProviderInvocation(value); return selectedProfile(request.binding, request.roleId, request.stepId);
}
export function createProviderTurnInvocation(value: ProviderInvocation, threadId: string): ProviderInvocation {
  const request = parseProviderInvocation(value); check(request.operation.kind === "thread-start", "parent must be a thread request");
  const { schema: ignored, parameterSchema: ignoredSchema, parameters: ignoredParameters, hash: ignoredHash, ...input } = request;
  return createProviderInvocation({ ...input, operation: { kind: "turn-start", threadId, parentRequestHash: request.hash } });
}
function observationScope(request: ProviderInvocation): ProviderObservationScope {
  return { runId: request.binding.runId, configSha256: request.configSha256, bindingHash: request.binding.hash,
    attemptId: request.attemptId, intentId: request.intentId, roleId: request.roleId, stepId: request.stepId,
    profileHash: selectedProfile(request.binding, request.roleId, request.stepId).hash };
}
export function createProviderThreadObservation(value: ProviderInvocation, settings: ProviderThreadSettings): ProviderThreadObservation {
  assertExecutionContractDataBudget(settings);
  const request = parseProviderInvocation(value); check(request.operation.kind === "thread-start", "thread observation needs its thread request");
  const row = record(settings); keys(row, ["threadId", "providerId", "model", "accountRef", "parameters"]);
  const profile = selectedProfile(request.binding, request.roleId, request.stepId);
  check(row.providerId === profile.providerId && row.model === profile.model && row.accountRef === profile.accountRef, "observed route or account differs");
  const parameters = parseParameterObservation(row.parameters, request.parameterSchema);
  for (const [name, selected] of Object.entries(request.parameters)) {
    const actual = parameters.values[name];
    check(actual?.state === "reported" && same(actual.value, selected), "specified parameter not observed or differs");
  }
  return stamped({ schema: "negi-provider-thread-observation/1" as const, source: "thread/start" as const,
    requestHash: request.hash, scope: observationScope(request), threadId: label(row.threadId),
    providerId: profile.providerId, model: profile.model, accountRef: profile.accountRef, parameters });
}
export function parseProviderThreadObservation(value: unknown, request: ProviderInvocation): ProviderThreadObservation {
  assertExecutionContractDataBudget(value); const row = record(value);
  keys(row, ["schema", "source", "requestHash", "scope", "threadId", "providerId", "model", "accountRef", "parameters", "hash"]);
  check(row.schema === "negi-provider-thread-observation/1" && row.source === "thread/start", "observation schema or source held");
  const normalized = createProviderThreadObservation(request, { threadId: row.threadId, providerId: row.providerId,
    model: row.model, accountRef: row.accountRef, parameters: row.parameters } as ProviderThreadSettings);
  check(same(normalized.scope, row.scope) && normalized.requestHash === row.requestHash && normalized.hash === row.hash, "observation scope or hash differs");
  return normalized;
}
/** Projection for already authenticated old V2 request receipts. New assignment
 * evidence needs its own publication authority; it cannot borrow V2 receipts. */
export function legacyProviderInvocationDispatch(value: ProviderInvocation) {
  const request = parseProviderInvocation(value), source = request.binding;
  check(source.schema === "negi-finalized-run-binding/1", "typed assignment cannot borrow legacy dispatch proof");
  const profile = source.roles.implementer.profile, policy = resolveTaskExecutionPolicy(source.permissionPolicy);
  return { schema: "negi-task-dispatch/1", configSha256: request.configSha256, bindingHash: source.hash, permissionPolicy: policy,
    thread: { cwd: request.cwd, model: profile.model, sandbox: policy.sandbox, task: { providerId: profile.providerId, effort: profile.effort } },
    turn: { promptSha256: request.promptSha256, effort: profile.effort }, planSha256: request.planSha256 };
}
/** Comparisons only. The caller must authenticate all three original receipts
 * with the signing store before supplying them; content hashes are not trust. */
export function assertLegacyProviderInvocationEvidence(value: ProviderInvocation, observed: ProviderThreadObservation,
  receipts: { request: TaskExecutionReceipt; thread: TaskExecutionReceipt; settings: TaskExecutionReceipt }): void {
  const request = parseProviderInvocation(value), observation = parseProviderThreadObservation(observed, request), source = request.binding;
  check(source.schema === "negi-finalized-run-binding/1", "typed assignment cannot borrow legacy receipts");
  for (const [action, receipt] of Object.entries(receipts)) check(receipt.action === action && receipt.runId === source.runId &&
    receipt.configSha256 === request.configSha256 && receipt.bindingHash === source.hash &&
    receipt.attemptId === request.attemptId && receipt.intentId === request.intentId, "receipt action or attempt scope differs");
  check(same(receipts.request.data, { requestSha256: canonicalTaskBindingHash(legacyProviderInvocationDispatch(request)),
    permissionPolicySha256: source.permissionPolicy.sha256 }), "original request proof differs");
  check(same(receipts.thread.data, { threadId: observation.threadId }), "original thread proof differs");
  const effort = observation.parameters.values.effort;
  check(same(receipts.settings.data, { providerId: observation.providerId, model: observation.model,
    effort: effort?.state === "reported" ? effort.value : null, accountRef: observation.accountRef }), "original settings proof differs");
}

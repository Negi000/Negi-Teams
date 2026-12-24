// Provider-neutral immutable settings and resolved assignment. These parsers
// grant no authority and perform no I/O. Publication, planner receipts and
// execution admission remain the caller's responsibility. Legacy Task readers
// must hold this schema until all new participants are connected.
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { parseTypedExecutionProfile, parseTypedProviderCatalog, assertTypedExecutionProfileTrustedCatalog,
  assertExecutionContractDataBudget,
  type TypedExecutionProfile, type TypedProviderCatalog } from "./providerExecutionContract.ts";

export interface SettingVersionRef { id: string; version: number; hash: string }
export interface RoleDefinitionInput {
  id: string; version: number; title: string; instructions: string;
  inputs: string[]; outputs: string[]; requiredInputModalities: string[];
  requiredCapabilities: string[]; access: "read-only" | "workspace-write";
}
export interface RoleDefinitionVersion extends RoleDefinitionInput {
  schema: "negi-role-definition/1"; hash: string;
}
export interface WorkflowStep {
  id: string; role: SettingVersionRef; dependsOn: string[]; contextFrom: string[];
}
export interface WorkflowTemplateInput { id: string; version: number; title: string; steps: WorkflowStep[] }
export interface WorkflowTemplateVersion extends WorkflowTemplateInput { schema: "negi-workflow-template/1"; hash: string }
export interface ExecutionPolicyInput {
  id: string; version: number; filesystem: "read-only" | "workspace-write";
  network: "denied" | "allowed"; tools: string[];
  verificationRequirements: string[]; humanReview: "required" | "not-required";
}
export interface ExecutionPolicyVersion extends ExecutionPolicyInput { schema: "negi-execution-policy/1"; hash: string }
export type AssignmentScope = { kind: "global" } | { kind: "project"; projectId: string } |
  { kind: "task"; projectId: string; runId: string };
export interface ExecutionRoleBindingInput {
  id: string; version: number; scope: AssignmentScope; role: SettingVersionRef; profile: TypedExecutionProfile;
}
export interface ExecutionRoleBindingVersion extends ExecutionRoleBindingInput { schema: "negi-role-binding/2"; hash: string }
export interface OfficialAssignmentPlanner {
  kind:"official-plan"; role:SettingVersionRef; requestId:string; receiptSha256:string;
  inputDigest:string; profileHash:string; evidenceRef:string;
}
export type AssignmentPlannerProvenance = ResidentAssignmentPlanner | OfficialAssignmentPlanner;
export interface ResidentAssignmentPlanner {
  role: SettingVersionRef; masterId: string; threadId: string; turnId: string; callId: string;
  workId: string; settingsSha256: string; turnRequestSha256: string; profileHash: string; evidenceRef: string;
}
export interface ExecutionAssignmentInput {
  runId: string; projectId: string; configuration: { version: number; hash: string };
  roleDefinitions: RoleDefinitionVersion[]; workflow: WorkflowTemplateVersion; policy: ExecutionPolicyVersion;
  contractSha256: string; contextSha256: string; baseSha: string; planner: AssignmentPlannerProvenance;
}
export interface ExecutionAssignment {
  schema: "negi-execution-assignment/1"; runId: string; projectId: string;
  configuration: { version: number; hash: string };
  roles: { definition: RoleDefinitionVersion; binding: ExecutionRoleBindingVersion }[];
  workflow: WorkflowTemplateVersion; policy: ExecutionPolicyVersion;
  contractSha256: string; contextSha256: string; baseSha: string; planner: AssignmentPlannerProvenance; hash: string;
}
export interface AssignmentBindingSources {
  global: ExecutionRoleBindingVersion[]; project: ExecutionRoleBindingVersion[]; task: ExecutionRoleBindingVersion[];
}

const tokenPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const roleFields = ["id", "version", "title", "instructions", "inputs", "outputs", "requiredInputModalities", "requiredCapabilities", "access"];
const workflowFields = ["id", "version", "title", "steps"];
const policyFields = ["id", "version", "filesystem", "network", "tools", "verificationRequirements", "humanReview"];
const bindingFields = ["id", "version", "scope", "role", "profile"];
const assignmentFields = ["runId", "projectId", "configuration", "roles", "workflow", "policy", "contractSha256", "contextSha256", "baseSha", "planner"];
function check(condition: unknown, message: string): asserts condition { if (!condition) throw Error("Execution assignment: " + message); }
function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), "plain object required");
  check(Reflect.ownKeys(value).every(key => typeof key === "string" &&
    Object.getOwnPropertyDescriptor(value, key)?.enumerable && "value" in Object.getOwnPropertyDescriptor(value, key)!), "data fields required");
  return value as Record<string, unknown>;
}
function keys(row: Record<string, unknown>, expected: string[]) {
  const actual = Object.keys(row).sort(), wanted = [...expected].sort();
  check(actual.length === wanted.length && actual.every((key, index) => key === wanted[index]), "fields invalid");
}
function list(value: unknown, minimum: number, maximum: number): unknown[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length >= minimum && value.length <= maximum,
    "list size or type invalid");
  check(Reflect.ownKeys(value).length === value.length + 1 && Array.from({ length: value.length }, (_, index) =>
    Object.getOwnPropertyDescriptor(value, String(index))).every(descriptor => descriptor?.enumerable && "value" in descriptor), "dense data list required");
  return value;
}
function token(value: unknown): string { check(typeof value === "string" && tokenPattern.test(value), "identity invalid"); return value; }
function digest(value: unknown): string { check(typeof value === "string" && digestPattern.test(value), "digest invalid"); return value; }
function version(value: unknown): number { check(Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 100000, "version invalid"); return Number(value); }
function label(value: unknown, maximum = 200): string {
  check(typeof value === "string" && value.trim().length > 0 && value.length <= maximum && !/[\0\r\n]/.test(value), "label invalid"); return value;
}
function strings(value: unknown, maximum = 32, minimum = 0): string[] {
  const result = list(value, minimum, maximum).map(token); check(new Set(result).size === result.length, "duplicate list entry"); return result.sort();
}
function ref(value: unknown): SettingVersionRef {
  const row = record(value); keys(row, ["id", "version", "hash"]);
  return { id: token(row.id), version: version(row.version), hash: digest(row.hash) };
}
function sameRef(a: SettingVersionRef, b: SettingVersionRef): boolean { return a.id === b.id && a.version === b.version && a.hash === b.hash; }
function parsedCore(value: unknown, schema: string, fields: string[]): { input: Record<string, unknown>; hash: string } {
  const row = record(value); keys(row, ["schema", ...fields, "hash"]); check(row.schema === schema, "schema unsupported");
  const { schema: ignored, hash, ...input } = row; return { input, hash: digest(hash) };
}
function withHash<T extends object>(core: T): T & { hash: string } {
  assertExecutionContractDataBudget(core);
  const result = { ...core, hash: canonicalTaskBindingHash(core) };
  assertExecutionContractDataBudget(result);
  return result;
}
function assertHash(core: object, expected: string) { check(canonicalTaskBindingHash(core) === expected, "content hash differs"); }

function roleCore(value: unknown): Omit<RoleDefinitionVersion, "hash"> {
  const row = record(value); keys(row, roleFields);
  check(row.access === "read-only" || row.access === "workspace-write", "role access invalid");
  check(typeof row.instructions === "string" && row.instructions.trim().length > 0 && row.instructions.length <= 16000 && !row.instructions.includes("\0"), "instructions invalid");
  return { schema: "negi-role-definition/1", id: token(row.id), version: version(row.version), title: label(row.title), instructions: row.instructions,
    inputs: strings(row.inputs), outputs: strings(row.outputs, 32, 1), requiredInputModalities: strings(row.requiredInputModalities, 16, 1),
    requiredCapabilities: strings(row.requiredCapabilities), access: row.access };
}
export function createRoleDefinition(input: RoleDefinitionInput): RoleDefinitionVersion { return withHash(roleCore(input)); }
export function parseRoleDefinition(value: unknown): RoleDefinitionVersion {
  const parsed = parsedCore(value, "negi-role-definition/1", roleFields), core = roleCore(parsed.input);
  assertHash(core, parsed.hash); return { ...core, hash: parsed.hash };
}

function workflowCore(value: unknown): Omit<WorkflowTemplateVersion, "hash"> {
  const row = record(value); keys(row, workflowFields);
  const steps = list(row.steps, 1, 32).map(value => {
    const step = record(value); keys(step, ["id", "role", "dependsOn", "contextFrom"]);
    return { id: token(step.id), role: ref(step.role), dependsOn: strings(step.dependsOn), contextFrom: strings(step.contextFrom) };
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byId = new Map(steps.map(step => [step.id, step])); check(byId.size === steps.length, "duplicate workflow step");
  const ancestors = new Map<string, Set<string>>(), visiting = new Set<string>();
  const visit = (id: string): Set<string> => {
    if (ancestors.has(id)) return ancestors.get(id)!;
    check(!visiting.has(id), "workflow cycle"); visiting.add(id); const step = byId.get(id); check(step, "missing workflow dependency");
    const found = new Set<string>(); for (const dependency of step.dependsOn) { found.add(dependency); for (const parent of visit(dependency)) found.add(parent); }
    visiting.delete(id); ancestors.set(id, found); return found;
  };
  for (const step of steps) { const before = visit(step.id); check(step.contextFrom.every(id => before.has(id)), "context source is not an earlier dependency"); }
  return { schema: "negi-workflow-template/1", id: token(row.id), version: version(row.version), title: label(row.title), steps };
}
export function createWorkflowTemplate(input: WorkflowTemplateInput): WorkflowTemplateVersion { return withHash(workflowCore(input)); }
export function parseWorkflowTemplate(value: unknown): WorkflowTemplateVersion {
  const parsed = parsedCore(value, "negi-workflow-template/1", workflowFields), core = workflowCore(parsed.input);
  assertHash(core, parsed.hash); return { ...core, hash: parsed.hash };
}

function policyCore(value: unknown): Omit<ExecutionPolicyVersion, "hash"> {
  const row = record(value); keys(row, policyFields);
  check(row.filesystem === "read-only" || row.filesystem === "workspace-write", "filesystem policy invalid");
  check(row.network === "denied" || row.network === "allowed", "network policy invalid");
  check(row.humanReview === "required" || row.humanReview === "not-required", "review policy invalid");
  return { schema: "negi-execution-policy/1", id: token(row.id), version: version(row.version), filesystem: row.filesystem,
    network: row.network, tools: strings(row.tools), verificationRequirements: strings(row.verificationRequirements), humanReview: row.humanReview };
}
export function createExecutionPolicy(input: ExecutionPolicyInput): ExecutionPolicyVersion { return withHash(policyCore(input)); }
export function parseExecutionPolicy(value: unknown): ExecutionPolicyVersion {
  const parsed = parsedCore(value, "negi-execution-policy/1", policyFields), core = policyCore(parsed.input);
  assertHash(core, parsed.hash); return { ...core, hash: parsed.hash };
}

function scope(value: unknown): AssignmentScope {
  const row = record(value);
  if (row.kind === "global") { keys(row, ["kind"]); return { kind: "global" }; }
  if (row.kind === "project") { keys(row, ["kind", "projectId"]); return { kind: "project", projectId: token(row.projectId) }; }
  check(row.kind === "task", "binding scope invalid"); keys(row, ["kind", "projectId", "runId"]);
  return { kind: "task", projectId: token(row.projectId), runId: token(row.runId) };
}
function bindingCore(value: unknown): Omit<ExecutionRoleBindingVersion, "hash"> {
  const row = record(value); keys(row, bindingFields);
  return { schema: "negi-role-binding/2", id: token(row.id), version: version(row.version), scope: scope(row.scope), role: ref(row.role), profile: parseTypedExecutionProfile(row.profile) };
}
export function createExecutionRoleBinding(input: ExecutionRoleBindingInput): ExecutionRoleBindingVersion { return withHash(bindingCore(input)); }
export function parseExecutionRoleBinding(value: unknown): ExecutionRoleBindingVersion {
  const parsed = parsedCore(value, "negi-role-binding/2", bindingFields), core = bindingCore(parsed.input);
  assertHash(core, parsed.hash); return { ...core, hash: parsed.hash };
}

function planner(value: unknown): AssignmentPlannerProvenance {
  const row = record(value);
  if(row.kind==="official-plan"){
    keys(row,["kind","role","requestId","receiptSha256","inputDigest","profileHash","evidenceRef"]);
    check(typeof row.requestId==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.requestId),"invalid official request");
    return {kind:"official-plan",role:ref(row.role),requestId:row.requestId,receiptSha256:digest(row.receiptSha256),
      inputDigest:digest(row.inputDigest),profileHash:digest(row.profileHash),evidenceRef:label(row.evidenceRef,2048)};
  }
  keys(row, ["role", "masterId", "threadId", "turnId", "callId", "workId", "settingsSha256", "turnRequestSha256", "profileHash", "evidenceRef"]);
  check(typeof row.workId === "string" && /^master-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(row.workId), "planner work identity invalid");
  return { role: ref(row.role), masterId: token(row.masterId), threadId: label(row.threadId), turnId: label(row.turnId), callId: label(row.callId), workId: row.workId,
    settingsSha256: digest(row.settingsSha256), turnRequestSha256: digest(row.turnRequestSha256), profileHash: digest(row.profileHash), evidenceRef: label(row.evidenceRef, 2048) };
}
function assignmentCore(value: unknown): Omit<ExecutionAssignment, "hash"> {
  assertExecutionContractDataBudget(value);
  const row = record(value); keys(row, assignmentFields);
  const runId = token(row.runId), projectId = token(row.projectId), configuration = record(row.configuration); keys(configuration, ["version", "hash"]);
  const roles = list(row.roles, 1, 32).map(value => {
    const row = record(value); keys(row, ["definition", "binding"]);
    return { definition: parseRoleDefinition(row.definition), binding: parseExecutionRoleBinding(row.binding) };
  }).sort((a, b) => a.definition.id < b.definition.id ? -1 : a.definition.id > b.definition.id ? 1 : 0);
  const byId = new Map(roles.map(role => [role.definition.id, role])); check(byId.size === roles.length, "duplicate role definition");
  const workflow = parseWorkflowTemplate(row.workflow), policy = parseExecutionPolicy(row.policy), origin = planner(row.planner);
  const used = new Set(workflow.steps.map(step => step.role.id)); used.add(origin.role.id);
  check(used.size === byId.size && [...used].every(id => byId.has(id)), "missing or unused role definition");
  for (const step of workflow.steps) check(sameRef(step.role, byId.get(step.role.id)!.definition), "workflow role version differs");
  for (const { definition, binding } of roles) {
    check(sameRef(binding.role, definition), "binding role version differs");
    check(binding.scope.kind === "global" || binding.scope.projectId === projectId &&
      (binding.scope.kind === "project" || binding.scope.runId === runId), "binding belongs to another Task or project");
    const profile = binding.profile;
    check(profile.capabilityEvidence.accountIdentity === "verified", "verified account required");
    check(definition.requiredInputModalities.every(value => profile.capabilityEvidence.inputModalities.includes(value)), "role input capability missing");
    check(definition.requiredCapabilities.every(value => profile.capabilityEvidence.executionCapabilities.includes(value)), "role execution capability missing");
    if (definition.access === "workspace-write") {
      check(policy.filesystem === "workspace-write" && profile.capabilityEvidence.executionCapabilities.includes("workspace-write"), "role write access exceeds policy or capability");
      check(policy.verificationRequirements.length > 0 && policy.humanReview === "required", "writer requires fixed verification and human review");
    }
  }
  const planned = byId.get(origin.role.id)!;
  check(sameRef(origin.role, planned.definition) && planned.binding.profile.hash === origin.profileHash, "planner profile or role differs from proposal");
  check(typeof row.baseSha === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(row.baseSha), "base Git identity invalid");
  return { schema: "negi-execution-assignment/1", runId, projectId, configuration: { version: version(configuration.version), hash: digest(configuration.hash) },
    roles, workflow, policy, contractSha256: digest(row.contractSha256), contextSha256: digest(row.contextSha256), baseSha: row.baseSha, planner: origin };
}
export function parseExecutionAssignment(value: unknown): ExecutionAssignment {
  const parsed = parsedCore(value, "negi-execution-assignment/1", assignmentFields), core = assignmentCore(parsed.input);
  assertHash(core, parsed.hash); return { ...core, hash: parsed.hash };
}

/** Resolve only authenticated current setting snapshots supplied by the caller.
 * Highest-priority stale/invalid bindings are rejected, never skipped in favour
 * of a lower default. Catalogs must be authenticated original observations. */
export function createExecutionAssignment(input: ExecutionAssignmentInput, sources: AssignmentBindingSources,
  catalogs: TypedProviderCatalog[]): ExecutionAssignment {
  assertExecutionContractDataBudget([input, sources, catalogs]);
  const raw = record(input); keys(raw, ["runId", "projectId", "configuration", "roleDefinitions", "workflow", "policy", "contractSha256", "contextSha256", "baseSha", "planner"]);
  const supplied = record(sources); keys(supplied, ["global", "project", "task"]);
  const pools = new Map<string, ExecutionRoleBindingVersion[]>();
  for (const kind of ["global", "project", "task"] as const) {
    const parsed = list(supplied[kind], 0, 128).map(parseExecutionRoleBinding); check(parsed.every(binding => binding.scope.kind === kind), "binding source scope differs");
    const seen = new Set<string>();
    for (const binding of parsed) {
      const identity = JSON.stringify([binding.scope, binding.role.id]); check(!seen.has(identity), "ambiguous role binding"); seen.add(identity);
    }
    pools.set(kind, parsed);
  }
  const definitions = list(raw.roleDefinitions, 1, 32).map(parseRoleDefinition), runId = token(raw.runId), projectId = token(raw.projectId);
  const roles = definitions.map(definition => {
    const matches = (binding: ExecutionRoleBindingVersion) => binding.role.id === definition.id &&
      (binding.scope.kind === "global" || binding.scope.projectId === projectId && (binding.scope.kind === "project" || binding.scope.runId === runId));
    const binding = pools.get("task")!.find(matches) ?? pools.get("project")!.find(matches) ?? pools.get("global")!.find(matches);
    check(binding, "role binding missing"); return { definition, binding };
  });
  const { roleDefinitions: ignored, ...common } = raw;
  const assignment = withHash(assignmentCore({ ...common, roles })); assertExecutionAssignmentCatalogs(assignment, catalogs); return assignment;
}

/** Content/catalog consistency only. A matching hash is not authentication of
 * a catalog, permission grant, planner receipt, or execution admission. */
export function assertExecutionAssignmentCatalogs(value: ExecutionAssignment, catalogs: TypedProviderCatalog[]): void {
  const assignment = parseExecutionAssignment(value);
  const originalCatalogs = list(catalogs, 1, assignment.roles.length);
  assertExecutionContractDataBudget(originalCatalogs);
  const byHash = new Map<string, TypedProviderCatalog>();
  for (const value of originalCatalogs) { const catalog = parseTypedProviderCatalog(value); check(!byHash.has(catalog.hash), "duplicate catalog"); byHash.set(catalog.hash, catalog); }
  for (const { binding } of assignment.roles) {
    const catalog = byHash.get(binding.profile.catalogHash); check(catalog, "original catalog missing");
    assertTypedExecutionProfileTrustedCatalog(binding.profile, catalog);
  }
}

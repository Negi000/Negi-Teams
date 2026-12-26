// Pure /3 scheduler records. Parsing and factories grant no execution authority.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseTypedTaskExecutionConfig, type TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { task3StepIdentity } from "./task3Workflow.ts";
import type { ResourceClaim, SchedulerAction } from "./scheduler.ts";

export interface Task3ScheduledWork {
  schema: "negi-scheduled-task/3";
  id: string;
  parentId: null;
  dependencies: [];
  checkout: string;
  resources: ResourceClaim[];
  reserveUsd: 0;
  logicalRole: string;
  slotClass: "worker";
  permissionPolicy: { id: string; sha256: string; checkoutMode: "read" | "write" };
  configSha256: string;
  bindingHash: string;
  accountRef: string;
  providerId: string;
  requestId: string;
  stepId: string;
  role?: never;
  execution?: never;
  checkoutMode?: never;
  taskMode?: never;
  masterOwner?: never;
}

export interface Task3SchedulerTaskBinding {
  configSha256: string;
  bindingHash: string;
  accountRef: string;
  workSha256: string;
}

export interface Task3SchedulerEvent {
  schema: "negi-scheduler-event/3";
  key: string;
  at: string;
  taskBinding: Task3SchedulerTaskBinding;
  action: SchedulerAction;
}

export function task3SharedSchedulerIntent(root: string, path: string, identity: { parentDev: string; parentIno: string; dev: string; ino: string }) {
  const { parentDev, parentIno, dev, ino } = identity;
  return { schema: "negi-task3-shared-scheduler/1", root, path, parentDev, parentIno, dev, ino };
}

export function task3SharedWorkAnchor(path: string, work: Task3ScheduledWork) {
  return { schema: "negi-task3-shared-work/1", sharedSchedulerPath: path, work };
}

const SHA256 = /^[0-9a-f]{64}$/;
const ACCOUNT_REF = /^account-[0-9a-f]{64}$/;
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const WORK_ID = /^task3-[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const RESOURCE_NAME = /^[a-zA-Z0-9._:-]{1,100}$/;
const WORK_KEYS = ["schema", "id", "parentId", "dependencies", "checkout", "resources", "reserveUsd",
  "logicalRole", "slotClass", "permissionPolicy", "configSha256", "bindingHash", "accountRef", "providerId",
  "requestId", "stepId"] as const;
const POLICY_KEYS = ["id", "sha256", "checkoutMode"] as const;
const EVENT_KEYS = ["schema", "key", "at", "taskBinding", "action"] as const;
const BINDING_KEYS = ["configSha256", "bindingHash", "accountRef", "workSha256"] as const;

function fail(message: string): never { throw Error("Task3 scheduler: " + message); }
function check(value: unknown, message: string): asserts value { if (!value) fail(message); }
function record(value: unknown, message: string): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value), `${message} object required`);
  const row = value as Record<string, unknown>;
  check(Object.getPrototypeOf(row) === Object.prototype || Object.getPrototypeOf(row) === null, `${message} plain object required`);
  check(Reflect.ownKeys(row).every(key => typeof key === "string" && Object.getOwnPropertyDescriptor(row, key)?.enumerable &&
    "value" in Object.getOwnPropertyDescriptor(row, key)!), `${message} data fields required`);
  return row;
}
function exactKeys(row: Record<string, unknown>, expected: readonly string[], message: string): void {
  const actual = Object.keys(row).sort(), wanted = [...expected].sort();
  check(actual.length === wanted.length && actual.every((key, index) => key === wanted[index]), `${message} fields invalid`);
}
function safeId(value: unknown): value is string { return typeof value === "string" && SAFE_ID.test(value); }
function digest(value: unknown): value is string { return typeof value === "string" && SHA256.test(value); }
function account(value: unknown): value is string { return typeof value === "string" && ACCOUNT_REF.test(value); }
function absolutePath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2048 && isAbsolute(value) && !/[\0\r\n]/.test(value);
}
function checkedKey(value: unknown, message: string): string {
  check(safeId(value), `${message} invalid`); return value;
}
function actionType(action: Record<string, unknown>): "submit" | "claim" | "unknown" | "settle" | "reconcile" | "cancel_queued" {
  const type = action.type;
  check(type === "submit" || type === "claim" || type === "unknown" || type === "settle" || type === "reconcile" || type === "cancel_queued",
    "action type unsupported");
  return type;
}

export function isTask3ScheduledWork(value: unknown): value is Task3ScheduledWork {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (value as Record<string, unknown>).schema === "negi-scheduled-task/3";
}

export function validateTask3ScheduledWork(value: unknown): asserts value is Task3ScheduledWork {
  const row = record(value, "scheduled work");
  exactKeys(row, WORK_KEYS, "scheduled work");
  check(row.schema === "negi-scheduled-task/3" && typeof row.id === "string" && WORK_ID.test(row.id) &&
    row.parentId === null && Array.isArray(row.dependencies) && Object.getPrototypeOf(row.dependencies) === Array.prototype &&
    row.dependencies.length === 0 && Reflect.ownKeys(row.dependencies).length === 1 && absolutePath(row.checkout) &&
    Array.isArray(row.resources) && Object.getPrototypeOf(row.resources) === Array.prototype && (row.resources.length === 1 || row.resources.length === 2) &&
    Reflect.ownKeys(row.resources).length === row.resources.length + 1 && safeId(row.logicalRole) && row.reserveUsd === 0 &&
    row.slotClass === "worker", "scheduled work fields invalid");
  const resource = record(row.resources[0], "resource claim");
  exactKeys(resource, ["name", "mode"], "resource claim");
  const policy = record(row.permissionPolicy, "permission policy");
  exactKeys(policy, POLICY_KEYS, "permission policy");
  check(digest(row.configSha256) && digest(row.bindingHash) && account(row.accountRef) && safeId(row.providerId) &&
    typeof row.requestId === "string" && UUID.test(row.requestId) && safeId(row.stepId) &&
    safeId(policy.id) && digest(policy.sha256) && (policy.checkoutMode === "read" || policy.checkoutMode === "write") &&
    typeof resource.name === "string" && RESOURCE_NAME.test(resource.name) && resource.name === `account:${row.accountRef}` &&
    resource.mode === (row.resources.length === 1 ? "write" : "read"), "scheduled work binding or resource invalid");
  // Earlier Windows ledgers shared an account read lock and exclusively held
  // one of two worker slots. Keep the original bytes for work hashes and anchors.
  if (row.resources.length === 2) {
    const slot = record(row.resources[1], "worker slot");
    exactKeys(slot, ["name", "mode"], "worker slot");
    check(slot.mode === "write" && (slot.name === `task3-worker:${row.accountRef}:0` ||
      slot.name === `task3-worker:${row.accountRef}:1`), "scheduled worker slot invalid");
  }
}

/** Only the historical lock layout may differ from the approved step.
 * The caller must still authenticate the exact recorded work anchor. */
export function matchesTask3RecordedWork(expected: Task3ScheduledWork, recorded: Task3ScheduledWork) {
  validateTask3ScheduledWork(recorded);
  return isDeepStrictEqual(recorded, recorded.resources.length === 2
    ? { ...expected, resources: recorded.resources } : expected);
}

export function task3ScheduledWork(configValue: TypedTaskExecutionConfig, stepId: string): Task3ScheduledWork {
  const config = parseTypedTaskExecutionConfig(configValue);
  check(safeId(stepId), "workflow step identity invalid");
  const step = config.assignment.workflow.steps.find(candidate => candidate.id === stepId);
  check(step, "workflow step not approved");
  const role = config.assignment.roles.find(candidate => candidate.definition.id === step.role.id);
  check(role && role.definition.hash === step.role.hash, "workflow step role binding missing");
  const profile = role.binding.profile, policy = config.assignment.policy;
  const work: Task3ScheduledWork = {
    schema: "negi-scheduled-task/3", id: `task3-${task3StepIdentity(config, stepId, "claim")}`,
    parentId: null, dependencies: [], checkout: config.checkout,
    // One conservative /3 admission claim per account until the provider has a separate account limit.
    resources: [{ name: `account:${profile.accountRef}`, mode: "write" }], reserveUsd: 0,
    logicalRole: role.definition.id, slotClass: "worker",
    permissionPolicy: { id: policy.id, sha256: policy.hash,
      checkoutMode: role.definition.access === "read-only" ? "read" : "write" },
    configSha256: config.configSha256, bindingHash: profile.hash, accountRef: profile.accountRef,
    providerId: profile.providerId, requestId: config.approvedPlan.requestId, stepId,
  };
  validateTask3ScheduledWork(work);
  return structuredClone(work);
}

export function task3WorkSha256(value: Task3ScheduledWork): string {
  validateTask3ScheduledWork(value);
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function validateTask3Action(value: unknown, expectedWork?: Task3ScheduledWork): asserts value is SchedulerAction {
  const action = record(value, "event action"), type = actionType(action);
  const fields = type === "submit" ? ["type", "work"] :
    type === "claim" ? ["type", "workId"] : type === "unknown" ? ["type", "workId", "reason"] :
    type === "settle" || type === "reconcile" ? ["type", "workId", "outcome", "evidenceRef", "actualCostUsd"] :
    ["type", "workId", "reason"];
  exactKeys(action, fields, "event action");
  if (type === "submit") {
    validateTask3ScheduledWork(action.work);
    if (expectedWork) check(isDeepStrictEqual(action.work, expectedWork), "submit target differs from work");
    return;
  }
  check(typeof action.workId === "string" && WORK_ID.test(action.workId), "action target invalid");
  if (expectedWork) check(action.workId === expectedWork.id, "action target differs from work");
  if (type === "unknown") check(typeof action.reason === "string" && action.reason.length > 0 && action.reason.length <= 4096 &&
    !/[\0\r\n]/.test(action.reason), "unknown reason invalid");
  if (type === "settle" || type === "reconcile") check((action.outcome === "verified" || action.outcome === "failed") &&
    typeof action.evidenceRef === "string" && action.evidenceRef.length > 0 && action.evidenceRef.length <= 4096 &&
    !/[\0\r\n]/.test(action.evidenceRef) && (action.actualCostUsd === null || typeof action.actualCostUsd === "number" &&
      Number.isFinite(action.actualCostUsd) && action.actualCostUsd >= 0), "terminal action fields invalid");
  if (type === "cancel_queued") check(typeof action.reason === "string" && action.reason.length > 0 && action.reason.length <= 4096 &&
    !/[\0\r\n]/.test(action.reason), "cancellation reason invalid");
}

function taskBinding(work: Task3ScheduledWork): Task3SchedulerTaskBinding {
  return { configSha256: work.configSha256, bindingHash: work.bindingHash, accountRef: work.accountRef,
    workSha256: task3WorkSha256(work) };
}

export function validateTask3SchedulerEvent(value: unknown): asserts value is Task3SchedulerEvent {
  const row = record(value, "event");
  exactKeys(row, EVENT_KEYS, "event");
  check(row.schema === "negi-scheduler-event/3" && safeId(row.key) && typeof row.at === "string" && row.at.length <= 64 &&
    Number.isFinite(Date.parse(row.at)), "event schema, key or time invalid");
  const binding = record(row.taskBinding, "event task binding");
  exactKeys(binding, BINDING_KEYS, "event task binding");
  check(digest(binding.configSha256) && digest(binding.bindingHash) && account(binding.accountRef) && digest(binding.workSha256),
    "event task binding values invalid");
  validateTask3Action(row.action);
  if ((row.action as SchedulerAction).type === "submit") {
    const work = (row.action as Extract<SchedulerAction, { type: "submit" }>).work;
    validateTask3ScheduledWork(work);
    const expected = taskBinding(work);
    check(binding.configSha256 === expected.configSha256 && binding.bindingHash === expected.bindingHash &&
      binding.accountRef === expected.accountRef && binding.workSha256 === expected.workSha256,
      "event binding differs from submit work");
  }
}

export function task3SchedulerEvent(workValue: Task3ScheduledWork, key: string, at: string,
  actionValue: SchedulerAction): Task3SchedulerEvent {
  validateTask3ScheduledWork(workValue);
  const work = structuredClone(workValue);
  validateTask3Action(actionValue, work);
  const event: Task3SchedulerEvent = { schema: "negi-scheduler-event/3", key: checkedKey(key, "event key"), at,
    taskBinding: taskBinding(work), action: structuredClone(actionValue) };
  validateTask3SchedulerEvent(event);
  return event;
}

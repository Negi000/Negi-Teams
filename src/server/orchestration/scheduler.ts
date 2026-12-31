import { startupReads } from "../startupReads.ts";
// Phase 4: one durable admission point for registered local work.
// This does not start a model, grant filesystem access, or enforce an OS sandbox.
import type { StartupCheckpoint, VerifiedPrefix } from "./startupCheckpoint.ts";
import { startupStageBatchSize } from "./task3StageBatch.ts";
import { randomUUID } from "node:crypto";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { setImmediate, setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { verifyMasterTurnDirectory } from "./masterTurnRecords.ts";
import { runtimeStoragePaths } from "./runtimeStoragePaths.ts";
import { parseVersionedTaskExecutionConfig, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { subscribeSchedulerExternalChanges } from "./schedulerExternalChanges.ts";
import { isTask3ScheduledWork, task3SchedulerEvent, task3WorkSha256, validateTask3ScheduledWork,
  validateTask3SchedulerEvent, type Task3ScheduledWork, type Task3SchedulerEvent } from "./task3SchedulerWork.ts";

export type ScheduledRole = "astra" | "sol" | "luna";
export type ScheduledStatus = "queued" | "running" | "needs_reconciliation" |
  "verified" | "failed" | "blocked" | "cancelled";
export interface ResourceClaim { name: string; mode: "read" | "write" }
export interface SchedulerRoleLimits { planners: number; workers: number }
export interface SchedulerCapacity extends SchedulerRoleLimits { maxConcurrent: number }
export type ScheduledPhase = "planning" | "waiting_for_worker" | "working";
export const DEFAULT_SUBSCRIPTION_CAPACITY: Readonly<SchedulerCapacity> = Object.freeze({
  maxConcurrent: 3, planners: 1, workers: 2 });
export function parseSchedulerCapacity(raw: unknown): SchedulerCapacity {
  reject(Boolean(raw) && typeof raw === "object" && !Array.isArray(raw), "capacity must be an object");
  const value = raw as Record<string, unknown>;
  reject(Object.keys(value).length === 3 && ["maxConcurrent", "planners", "workers"].every(key =>
    Number.isSafeInteger(value[key]) && (value[key] as number) >= (key === "maxConcurrent" ? 1 : 0) &&
    (value[key] as number) <= 64), "capacity requires bounded global, planner and worker limits");
  return { maxConcurrent: value.maxConcurrent as number, planners: value.planners as number, workers: value.workers as number };
}
export interface ScheduledWorkV1 {
  id: string;
  parentId: string | null;
  dependencies: string[];
  role: ScheduledRole;
  checkout: string;
  checkoutMode: "read" | "write";
  resources: ResourceClaim[];
  reserveUsd: number;
  /** Old unphased Sol writers conservatively reserve both role limits until terminal. */
  execution?: "direct" | "astra_to_sol" | "astra_to_luna";
  /** A Luna implementation role alone is not a read-only permission boundary. */
  taskMode?: "read_only_research" | "integration_resolution";
  /** Server-owned binding for resident Master records. Legacy records lack this binding. */
  masterOwner?: { masterId: string; requestSha256: string };
}
export interface VersionedTaskPermissionPolicy {
  id: string;
  sha256: string;
  checkoutMode: "write";
}
export interface VersionedScheduledWork {
  schema: "negi-scheduled-task/2";
  id: string;
  parentId: string | null;
  dependencies: string[];
  checkout: string;
  resources: ResourceClaim[];
  reserveUsd: number;
  logicalRole: "implementer";
  slotClass: "worker";
  permissionPolicy: VersionedTaskPermissionPolicy;
  configSha256: string;
  bindingHash: string;
  accountRef: string;
  /** A restore is a bounded local operation, never a model/revision attempt. */
  purpose?: "correction_restore";
  // These optional never fields keep old property-based consumers readable at
  // compile time while making legacy aliases impossible in serialized V2 work.
  role?: never;
  checkoutMode?: never;
  execution?: never;
  taskMode?: never;
  masterOwner?: never;
}
export type ScheduledWork = ScheduledWorkV1 | VersionedScheduledWork | Task3ScheduledWork;
/** Trusted revision participant. It must authenticate the immutable revision,
 * adoption and verification evidence against this saved prefix and its claim.
 * It must not call this scheduler recursively or perform provider IO. */
export type VersionedSchedulerRevisionVerifier = (review: {
  path: string; state: SchedulerSnapshot; event: VersionedSchedulerEvent & { action: Extract<SchedulerAction, { type: "revalidate" }> };
}) => Promise<boolean>;
/** Authenticates an explicit human abandonment of a finished local candidate.
 * Required on append and historical replay; never reads this scheduler again. */
export type VersionedSchedulerCandidateAbandonVerifier = (review: {
  path: string; state: SchedulerSnapshot; event: VersionedSchedulerEvent & { action: Extract<SchedulerAction, { type: "abandon_revision_candidate" }> };
}) => Promise<boolean>;
/** Authenticates a correction restore's terminal receipt before its shared
 * checkout and worker lease are released. The callback receives only a copy
 * of the saved prefix and must not call this scheduler or perform provider IO. */
export type VersionedSchedulerCorrectionRestoreVerifier = (review: {
  path: string;
  state: SchedulerSnapshot;
  event: VersionedSchedulerEvent & { action: Extract<SchedulerAction, { type: "settle" | "reconcile" }> };
  work: VersionedScheduledWork;
}) => Promise<boolean>;
export interface VersionedSchedulerTaskBinding {
  configSha256: string;
  bindingHash: string;
  accountRef: string;
}
export interface ScheduledEntry {
  work: ScheduledWork;
  status: ScheduledStatus;
  claimKey: string | null;
  evidenceRef: string | null;
  reason: string | null;
  actualCostUsd: number | null;
  phase?: ScheduledPhase;
  planningEvidence?: { planRef: string; threadId: string; turnId: string };
  workerClaimKey?: string;
}
export interface SchedulerSnapshot {
  maxConcurrent: number;
  budgetUsd: number;
  entries: ScheduledEntry[];
  roleLimits?: SchedulerRoleLimits;
}

/** Only a host-side project GET can offer a read of its selected Task.
 * Neither a scheduler snapshot nor an authority callback comes from HTTP. */
export interface ProjectTaskStatusRead {
  id: string;
  read: () => Promise<boolean>;
}
interface ProjectInspection {
  id: string;
  active: boolean;
  inspect: () => Promise<SchedulerSnapshot | null>;
  pending?: Promise<SchedulerSnapshot | null>;
}

/** A checked subscription state can satisfy startup without a capacity write. */
function subscriptionConfigurationMatches(state: SchedulerSnapshot | null, capacity?: SchedulerCapacity): boolean {
  if (!state) return false;
  reject(state.budgetUsd === 0, "subscription scheduler must not share an API budget");
  const desired = capacity ?? { maxConcurrent: state.maxConcurrent,
    ...(state.roleLimits ?? { planners: 1, workers: 2 }) };
  return state.maxConcurrent === desired.maxConcurrent &&
    same(state.roleLimits, { planners: desired.planners, workers: desired.workers });
}
/** Original registered authority for /3 admission and every historical replay.
 * The verifier must not call this scheduler or perform provider IO. */
export type Task3SchedulerVerifier = (review: {
  path: string; state: SchedulerSnapshot | null; event: Task3SchedulerEvent; work: Task3ScheduledWork;
}) => Promise<boolean>;
/** The Task3 workflow authority needs only the target step's prior claim. */
export type Task3SchedulerStepVerifier = (review: {
  path: string; previous: Pick<ScheduledEntry, "status" | "claimKey"> | null; event: Task3SchedulerEvent; work: Task3ScheduledWork;
}) => Promise<boolean>;
/** Trusted host-only sharing of authenticated originals within one pure read.
 * Closing authentication must finish before the read returns. Never include
 * incoming event admission, publication, or provider IO in this scope. */
export type Task3SchedulerReadScope = <T>(read: () => Promise<T>) => Promise<T>;
export type Task3SchedulerParticipants = {
  task3?: Task3SchedulerVerifier; task3ReadScope?: Task3SchedulerReadScope; task3Source?: FileScheduler;
};
interface Task3SchedulerRegistration {
  verifier?: Task3SchedulerVerifier;
  stepVerifier?: Task3SchedulerStepVerifier;
  independentTasks?: true;
  readScope?: Task3SchedulerReadScope;
  reads: AsyncLocalStorage<{ active: boolean }>;
}
type Task3VerificationContext = { state: SchedulerSnapshot | null; isolated?: boolean } |
  { entry: Pick<ScheduledEntry, "work" | "status" | "claimKey"> | null };
type Task3StepReview = Parameters<Task3SchedulerStepVerifier>[0];

/** Read different signed Tasks concurrently, but never reorder one Task's
 * events or release its enclosing storage guard with work in flight. */
export async function verifyIndependentTask3Reads<T>(items: Iterable<T>, taskId: (item: T) => string,
  verify: (item: T) => Promise<void>) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = taskId(item), group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  const tasks = [...groups.values()];
  // During startup more requests can share one historical conversation audit.
  // Keep the smaller limit for interactive reads and execution.
  if (startupPass.getStore()?.active) {
    await startupReads(tasks, startupStageBatchSize, async group => {
      for (const item of group) await verify(item);
    });
    return;
  }
  const width = 4;
  for (let i = 0; i < tasks.length; i += width) {
    const completed = await Promise.allSettled(tasks.slice(i, i + width).map(async group => {
      for (const item of group) await verify(item);
    }));
    for (const result of completed) if (result.status === "rejected") throw result.reason;
  }
}

export type SchedulerAction =
  | { type: "configure"; maxConcurrent: number; budgetUsd: number; roleLimits?: SchedulerRoleLimits }
  | { type: "set_capacity"; capacity: SchedulerCapacity; sourceRef: string }
  | { type: "submit"; work: ScheduledWork }
  | { type: "close_unsubmitted"; work: ScheduledWork; evidenceRef: string }
  | { type: "claim"; workId: string }
  | { type: "finish_planning"; workId: string; planRef: string; threadId: string; turnId: string }
  | { type: "start_worker"; workId: string }
  | { type: "unknown"; workId: string; reason: string }
  | { type: "settle"; workId: string; outcome: "verified" | "failed";
      evidenceRef: string; actualCostUsd: number | null }
  | { type: "reconcile"; workId: string; outcome: "verified" | "failed";
      evidenceRef: string; actualCostUsd: number | null }
  | { type: "invalidate"; workId: string; evidenceRef: string; reason: string }
  | { type: "revalidate"; workId: string; evidenceRef: string; validationWorkId?: string }
  | { type: "abandon_revision_candidate"; workId: string; evidenceRef: string }
  | { type: "cancel_queued"; workId: string; reason: string };
export interface SchedulerEventV1 { key: string; at: string; action: SchedulerAction }
export interface VersionedSchedulerEvent {
  schema: "negi-scheduler-event/2";
  key: string;
  at: string;
  taskBinding: VersionedSchedulerTaskBinding;
  action: SchedulerAction;
}
export type SchedulerEvent = SchedulerEventV1 | VersionedSchedulerEvent | Task3SchedulerEvent;

/** Server-owned durable storage participant. It must use a reentrant storage
 * scope, audit exact snapshots, and commit an intent before returning. These
 * callbacks must not call this scheduler or dispatch a provider. */
export interface SchedulerJournal {
  withStorage<T>(run: () => Promise<T>): Promise<T>;
  audit(snapshot: { path: string; bytes: string; state: SchedulerSnapshot | null; events: SchedulerEvent[] }): Promise<void>;
  /** Optional readonly audit which pins its index through one replay, then
   * independently checks the physical artifacts before releasing the pin. */
  auditReplay?(snapshot: { path: string; bytes: string }, replay: () => Promise<void>): Promise<void>;
  /** Readonly preparation may overlap native opening. Audit hooks must gate
   * inspection, and the result stays private until fresh closing checks pass. */
  stableRead?<T>(snapshot: { path: string; bytes: string },
    run: (audits: Pick<SchedulerJournal, "audit" | "auditReplay">) => Promise<T>): Promise<T>;
  appendIntent(input: { path: string; previousBytes: string; bytes: string; event: SchedulerEvent }): Promise<void>;
  /** Explicit trusted-host recovery only. Retain original native exclusion and
   * index authority while this scheduler replays the complete expected bytes. */
  repairPrefix?(input: { path: string; expectedPreviewSha256?: string }, validate: (bytes: Buffer) => Promise<void>): Promise<void>;
  inspectPrefix?(input: { path: string }, validate: (bytes: Buffer) => Promise<void>): Promise<import("../../shared/schedulerPrefixRecovery.ts").SchedulerPrefixInspection>;
}
interface SchedulerFileStamp { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number; nlink: number }
interface SchedulerRead { state: SchedulerSnapshot | null; events: SchedulerEvent[]; bytes: string; stamp: SchedulerFileStamp | null; parentIdentity: string | null }
function fileStamp(stat: SchedulerFileStamp): SchedulerFileStamp {
  return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, nlink: stat.nlink };
}

function reject(unless: boolean, reason: string): asserts unless {
  if (!unless) throw new Error(`Scheduler rejected: ${reason}`);
}
function money(value: number): boolean { return Number.isFinite(value) && value >= 0; }
function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
const SHA256 = /^[0-9a-f]{64}$/;
const ACCOUNT_REF = /^account-[0-9a-f]{64}$/;
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const RESOURCE_NAME = /^[a-zA-Z0-9._:-]{1,100}$/;
const VERSIONED_WORK_KEYS = ["schema", "id", "parentId", "dependencies", "checkout", "resources", "reserveUsd",
  "logicalRole", "slotClass", "permissionPolicy", "configSha256", "bindingHash", "accountRef"] as const;
const VERSIONED_PERMISSION_KEYS = ["id", "sha256", "checkoutMode"] as const;
const VERSIONED_EVENT_KEYS = ["schema", "key", "at", "taskBinding", "action"] as const;
const LEGACY_EVENT_KEYS = ["key", "at", "action"] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
function exactKeys(value: Record<string, unknown>, expected: readonly string[], reason: string): void {
  const actual = Object.keys(value).sort(), wanted = [...expected].sort();
  reject(actual.length === wanted.length && actual.every((key, index) => key === wanted[index]), reason);
}
function isVersionedWork(value: unknown): value is VersionedScheduledWork {
  const row = record(value);
  return row?.schema === "negi-scheduled-task/2";
}
function hasTask3WorkMarker(value: unknown): boolean {
  const row = record(value);
  return Boolean(row && (row.schema === "negi-scheduled-task/3" || hasOwn(row, "providerId") || hasOwn(row, "stepId") ||
    hasOwn(row, "requestId")));
}
function hasVersionedWorkMarker(value: unknown): boolean {
  const row = record(value);
  return Boolean(row && ["schema", "logicalRole", "slotClass", "permissionPolicy", "configSha256", "bindingHash", "accountRef"]
    .some(key => hasOwn(row, key)));
}
function hasTask3EventMarker(value: unknown): boolean {
  const row = record(value), binding = row && record(row.taskBinding);
  return Boolean(row && (row.schema === "negi-scheduler-event/3" || binding && hasOwn(binding, "workSha256")));
}
function hasVersionedEventMarker(value: unknown): boolean {
  const row = record(value);
  return Boolean(row && !hasTask3EventMarker(row) && (hasOwn(row, "schema") || hasOwn(row, "taskBinding")));
}
function validSafeId(value: unknown): value is string { return typeof value === "string" && SAFE_ID.test(value); }
function correctionRestoreId(value: unknown): value is string {
  return typeof value === "string" && /^correction-restore-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}
function validVersionedWorkId(value: unknown): value is string {
  return validSafeId(value) || typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}:local-revision-([1-9]|[1-9][0-9])(?:-check-([1-9]|[1-9][0-9]))?$/.test(value);
}
function validHash(value: unknown): value is string { return typeof value === "string" && SHA256.test(value); }
function validCheckout(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2048 && isAbsolute(value) && !/[\0\r\n]/.test(value);
}
function taskBindingOf(work: VersionedScheduledWork): VersionedSchedulerTaskBinding {
  return { configSha256: work.configSha256, bindingHash: work.bindingHash, accountRef: work.accountRef };
}
function task3BindingOf(work: Task3ScheduledWork) {
  return { configSha256: work.configSha256, bindingHash: work.bindingHash, accountRef: work.accountRef,
    workSha256: task3WorkSha256(work) };
}
function matchingTaskBinding(left: VersionedSchedulerTaskBinding, right: VersionedSchedulerTaskBinding): boolean {
  return left.configSha256 === right.configSha256 && left.bindingHash === right.bindingHash &&
    left.accountRef === right.accountRef;
}
function matchingTask3Binding(left: ReturnType<typeof task3BindingOf>, right: ReturnType<typeof task3BindingOf>): boolean {
  return left.configSha256 === right.configSha256 && left.bindingHash === right.bindingHash &&
    left.accountRef === right.accountRef && left.workSha256 === right.workSha256;
}
function validateTaskBinding(value: unknown): VersionedSchedulerTaskBinding {
  const row = record(value);
  reject(Boolean(row), "V2 task binding must be an object");
  exactKeys(row!, ["configSha256", "bindingHash", "accountRef"], "V2 task binding fields invalid");
  reject(validHash(row!.configSha256) && validHash(row!.bindingHash) && ACCOUNT_REF.test(String(row!.accountRef)),
    "V2 task binding values invalid");
  return { configSha256: row!.configSha256 as string, bindingHash: row!.bindingHash as string,
    accountRef: row!.accountRef as string };
}
function validateVersionedAction(action: Record<string, unknown>): void {
  const type = action.type;
  const fields = type === "submit" ? ["type", "work"] :
    type === "close_unsubmitted" ? ["type", "work", "evidenceRef"] :
    type === "claim" || type === "start_worker" ? ["type", "workId"] :
    type === "finish_planning" ? ["type", "workId", "planRef", "threadId", "turnId"] :
    type === "unknown" ? ["type", "workId", "reason"] :
    type === "settle" || type === "reconcile" ? ["type", "workId", "outcome", "evidenceRef", "actualCostUsd"] :
    type === "invalidate" ? ["type", "workId", "evidenceRef", "reason"] :
    type === "revalidate" ? (hasOwn(action, "validationWorkId")
      ? ["type", "workId", "evidenceRef", "validationWorkId"] : ["type", "workId", "evidenceRef"]) :
    type === "abandon_revision_candidate" ? ["type", "workId", "evidenceRef"] :
    type === "cancel_queued" ? ["type", "workId", "reason"] : null;
  reject(Boolean(fields), "unsupported V2 scheduler action");
  exactKeys(action, fields!, "V2 scheduler action fields invalid");
}
function validateVersionedWork(value: unknown): asserts value is VersionedScheduledWork {
  const row = record(value);
  reject(Boolean(row), "V2 scheduled work must be an object");
  exactKeys(row!, hasOwn(row!, "purpose") ? [...VERSIONED_WORK_KEYS, "purpose"] : VERSIONED_WORK_KEYS,
    "V2 scheduled work fields invalid");
  const restoreId = correctionRestoreId(row!.id);
  reject((hasOwn(row!, "purpose") && row!.purpose === "correction_restore" && restoreId) ||
    (!hasOwn(row!, "purpose") && !restoreId), "V2 scheduled work purpose or identity invalid");
  reject(row!.schema === "negi-scheduled-task/2" && validVersionedWorkId(row!.id) &&
    (row!.parentId === null || validSafeId(row!.parentId)) && Array.isArray(row!.dependencies) &&
    row!.dependencies.every(validSafeId) && new Set(row!.dependencies).size === row!.dependencies.length &&
    validCheckout(row!.checkout) && Array.isArray(row!.resources) && row!.resources.length <= 20 &&
    row!.resources.every(resource => {
      const claim = record(resource);
      return Boolean(claim) && Object.keys(claim!).sort().join() === "mode,name" &&
        RESOURCE_NAME.test(String(claim!.name)) && claim!.mode === "write";
    }) && money(row!.reserveUsd as number) && row!.logicalRole === "implementer" && row!.slotClass === "worker",
    "V2 scheduled work fields invalid");
  const policy = record(row!.permissionPolicy);
  reject(Boolean(policy), "V2 permission policy must be an object");
  exactKeys(policy!, VERSIONED_PERMISSION_KEYS, "V2 permission policy fields invalid");
  reject(validSafeId(policy!.id) && validHash(policy!.sha256) && policy!.checkoutMode === "write",
    "V2 permission policy invalid");
  reject(validHash(row!.configSha256) && validHash(row!.bindingHash) && ACCOUNT_REF.test(String(row!.accountRef)),
    "V2 scheduled work binding invalid");
}
export function isVersionedTaskCorrectionRestoreWork(value: unknown): value is VersionedScheduledWork {
  const row = record(value);
  return row?.schema === "negi-scheduled-task/2" && row.purpose === "correction_restore" && correctionRestoreId(row.id);
}
function validateLegacyWork(value: unknown): asserts value is ScheduledWorkV1 {
  const row = record(value);
  reject(Boolean(row) && !hasVersionedWorkMarker(value) && !hasTask3WorkMarker(value), "legacy work has mixed versioned aliases");
}
function validateWork(value: unknown): asserts value is ScheduledWork {
  if (isTask3ScheduledWork(value)) validateTask3ScheduledWork(value);
  else if (isVersionedWork(value)) validateVersionedWork(value);
  else validateLegacyWork(value);
}
function entryFor(state: SchedulerSnapshot | null, id: string | null, entriesById?: ReadonlyMap<string, ScheduledEntry>) {
  return entriesById && id !== null ? entriesById.get(id) : state?.entries.find(entry => entry.work.id === id);
}

function validateEventEnvelope(event: unknown, state: SchedulerSnapshot | null, entriesById?: ReadonlyMap<string, ScheduledEntry>): boolean {
  const row = record(event);
  reject(Boolean(row), "event must be an object");
  const task3 = hasTask3EventMarker(row!), versioned = !task3 && hasVersionedEventMarker(row!);
  if (task3) validateTask3SchedulerEvent(row);
  if (versioned) {
    exactKeys(row!, VERSIONED_EVENT_KEYS, "V2 scheduler event fields invalid");
    reject(row!.schema === "negi-scheduler-event/2", "V2 scheduler event schema invalid");
    validateTaskBinding(row!.taskBinding);
  } else if (!task3) exactKeys(row!, LEGACY_EVENT_KEYS, "legacy scheduler event fields invalid");
  if (versioned) reject(typeof row!.key === "string" && row!.key.length > 0 && row!.key.length <= 200 &&
      !/[\0\r\n]/.test(row!.key) && typeof row!.at === "string" && Number.isFinite(Date.parse(row!.at)),
    "event key/time missing");
  else reject(Boolean(row!.key) && Number.isFinite(Date.parse(row!.at as string)), "event key/time missing");
  const action = record(row!.action);
  reject(Boolean(action) && typeof action!.type === "string", "event action invalid");
  const actionType = action!.type as string;
  if (actionType === "configure" || actionType === "set_capacity")
    reject(!versioned, "server-owned scheduler actions are unversioned");
  if (versioned) validateVersionedAction(action!);
  reject(versioned || actionType !== "abandon_revision_candidate", "candidate abandonment requires a V2 event");
  if (actionType === "submit" || actionType === "close_unsubmitted") {
    validateWork(action!.work);
    const v2 = isVersionedWork(action!.work), v3 = isTask3ScheduledWork(action!.work);
    reject(v2 === versioned && v3 === task3, "scheduler event/work version mismatch");
    if (versioned) {
      const binding = validateTaskBinding(row!.taskBinding);
      reject(matchingTaskBinding(binding, taskBindingOf(action!.work as VersionedScheduledWork)),
        "V2 scheduler event binding differs from work");
    }
    if (task3) reject(actionType === "submit" && matchingTask3Binding(
      row!.taskBinding as Task3SchedulerEvent["taskBinding"], task3BindingOf(action!.work as Task3ScheduledWork)),
    "Task3 scheduler event binding differs from work");
    return versioned;
  }
  const workId = action!.workId;
  if (versioned) reject(typeof workId === "string" && workId.length > 0, "V2 lifecycle target missing");
  if (state && typeof workId === "string") {
    const entry = entryFor(state, workId, entriesById);
    if (entry) {
      const v2 = isVersionedWork(entry.work), v3 = isTask3ScheduledWork(entry.work);
      reject(v2 === versioned && v3 === task3, "scheduler event/work version mismatch");
      if (versioned) {
        const binding = validateTaskBinding(row!.taskBinding);
        reject(matchingTaskBinding(binding, taskBindingOf(entry.work as VersionedScheduledWork)),
          "V2 scheduler event binding differs from work");
        if (actionType === "revalidate" && typeof action!.validationWorkId === "string") {
          const validation = entryFor(state, action!.validationWorkId, entriesById);
          if (validation) reject(isVersionedWork(validation.work), "V2 validation work version mismatch");
        }
      }
      if (task3) reject(matchingTask3Binding((row!.taskBinding as Task3SchedulerEvent["taskBinding"]),
        task3BindingOf(entry.work as Task3ScheduledWork)), "Task3 scheduler event binding differs from work");
    }
  }
  return versioned;
}
function eventForWork(work: ScheduledWork, key: string, at: string, action: SchedulerAction): SchedulerEvent {
  if (isTask3ScheduledWork(work)) return task3SchedulerEvent(work, key, at, action);
  if (isVersionedWork(work)) return versionedTaskSchedulerEvent(work, key, at, action);
  return { key, at, action };
}
function assertVersionedActionTarget(work: VersionedScheduledWork, action: SchedulerAction): void {
  if (action.type === "submit" || action.type === "close_unsubmitted") {
    reject(same(action.work, work), "V2 event target work differs from header work");
    return;
  }
  reject("workId" in action && action.workId === work.id, "V2 event target work differs from header work");
}

/**
 * Build the first supported V2 scheduler work record from a structurally
 * parsed code Task config. Parsing does not authenticate a receipt or grant
 * execution authority; the caller must perform those checks before calling
 * this factory and before enabling the V2 writer.
 */
export function versionedTaskScheduledWork(config: VersionedTaskExecutionConfig,
                                           configSha256: string): VersionedScheduledWork {
  const parsed = parseVersionedTaskExecutionConfig(config);
  reject(validHash(configSha256), "V2 configSha256 invalid");
  return structuredClone({
    schema: "negi-scheduled-task/2" as const,
    id: parsed.runId,
    parentId: null,
    dependencies: [],
    checkout: parsed.checkout,
    resources: parsed.resources.map(name => ({ name, mode: "write" as const })),
    reserveUsd: 0,
    logicalRole: "implementer" as const,
    slotClass: "worker" as const,
    permissionPolicy: { id: parsed.binding.permissionPolicy.id, sha256: parsed.binding.permissionPolicy.sha256,
      checkoutMode: "write" as const },
    configSha256,
    bindingHash: parsed.binding.hash,
    accountRef: parsed.binding.roles.implementer.profile.accountRef,
  });
}

/** A local fixed-verification lease uses the parent's exact authority and shared
 * capacity. This structural factory neither starts a model nor adopts a result. */
export function versionedTaskRevisionWork(parent: VersionedScheduledWork, revision: number, checkAttempt?: number): VersionedScheduledWork {
  validateVersionedWork(parent);
  reject(parent.parentId === null && parent.dependencies.length === 0 && Number.isSafeInteger(revision) && revision >= 1 && revision <= 99,
    "V2 revision requires a root Task and bounded revision number");
  reject(checkAttempt === undefined || Number.isSafeInteger(checkAttempt) && checkAttempt >= 1 && checkAttempt <= 99, "V2 revision check attempt invalid");
  const work = structuredClone({ ...parent, id: `${parent.id}:local-revision-${revision}${checkAttempt === undefined ? "" : `-check-${checkAttempt}`}`, parentId: parent.id, dependencies: [] });
  validateVersionedWork(work);
  return work;
}

/** A model correction is a distinct worker attempt, never a local check or a
 * new root Task. Its original binding, permissions and checkout stay pinned. */
export function versionedTaskCorrectionWork(parent: VersionedScheduledWork, requestId: string): VersionedScheduledWork {
  validateVersionedWork(parent);
  reject(parent.parentId === null && parent.dependencies.length === 0 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(requestId), "V2 correction identity invalid");
  const work = structuredClone({ ...parent, id: `correction-${requestId}`, parentId: parent.id, dependencies: [] });
  validateVersionedWork(work);
  return work;
}

/** A correction restore is a terminal, human-authorized local operation. It
 * inherits the root Task's checkout, resources, reservation and all binding
 * fields byte-for-byte, while carrying a distinct purpose and operation ID. */
export function versionedTaskCorrectionRestoreWork(parent: VersionedScheduledWork, operationId: string): VersionedScheduledWork {
  validateVersionedWork(parent);
  reject(parent.parentId === null && parent.dependencies.length === 0 && parent.purpose === undefined &&
    correctionRestoreId(`correction-restore-${operationId}`), "V2 correction restore requires a root Task and UUID operation");
  const work = structuredClone({ ...parent, id: `correction-restore-${operationId}`, parentId: parent.id,
    dependencies: [], purpose: "correction_restore" as const });
  validateVersionedWork(work);
  return work;
}

/** Recover only the bounded structural identity; this grants no validation authority. */
export function versionedTaskRevisionWorkFromId(parent: VersionedScheduledWork, id: string): VersionedScheduledWork {
  reject(typeof id === "string" && id.startsWith(parent.id + ":local-revision-"), "V2 revision parent differs");
  const suffix = /^([1-9]|[1-9][0-9])(?:-check-([1-9]|[1-9][0-9]))?$/.exec(id.slice((parent.id + ":local-revision-").length));
  reject(Boolean(suffix), "V2 revision identity invalid");
  return versionedTaskRevisionWork(parent, Number(suffix![1]), suffix![2] === undefined ? undefined : Number(suffix![2]));
}

/** Form a V2 event whose action target and header are derived from the same work. */
export function versionedTaskSchedulerEvent(work: VersionedScheduledWork, key: string, at: string,
                                            action: SchedulerAction): VersionedSchedulerEvent {
  validateVersionedWork(work);
  assertVersionedActionTarget(work, action);
  return { schema: "negi-scheduler-event/2", key, at, taskBinding: taskBindingOf(work),
    action: structuredClone(action) };
}

function active(entry: ScheduledEntry): boolean {
  return entry.status === "running" || entry.status === "needs_reconciliation";
}
function validRoleLimits(value: SchedulerRoleLimits): boolean {
  return Boolean(value) && Number.isSafeInteger(value.planners) && value.planners >= 0 &&
    Number.isSafeInteger(value.workers) && value.workers >= 0;
}
function pipeline(work: ScheduledWorkV1): boolean {
  return work.execution === "astra_to_sol" || work.execution === "astra_to_luna";
}
function capacityDemand(entry: ScheduledEntry): { planners: number; workers: number; global: number } {
  if (isVersionedWork(entry.work) || isTask3ScheduledWork(entry.work)) return { planners: 0, workers: 1, global: 1 };
  const work = entry.work;
  if (pipeline(work)) return entry.phase === "waiting_for_worker"
    ? { planners: 0, workers: 0, global: 0 } : entry.phase === "working"
      ? { planners: 0, workers: 1, global: 1 } : { planners: 1, workers: 0, global: 1 };
  const legacy = work.execution === undefined && work.role === "sol" && work.checkoutMode === "write";
  return { planners: work.role === "astra" || legacy ? 1 : 0,
    workers: work.role === "astra" ? 0 : 1, global: 1 };
}
export function schedulerCapacityUsage(state: SchedulerSnapshot) {
  return capacityUsage(state.entries);
}
function capacityUsage(entries: Iterable<ScheduledEntry>) {
  const usage = { global: 0, planners: 0, workers: 0, waitingWorkers: 0, unresolved: 0, legacyUnphased: 0 };
  for (const entry of entries) {
    if (!active(entry)) continue;
    const demand = capacityDemand(entry);
    usage.global += demand.global; usage.planners += demand.planners; usage.workers += demand.workers;
    if (entry.phase === "waiting_for_worker") usage.waitingWorkers++;
    if (entry.status === "needs_reconciliation") usage.unresolved++;
    if (!isVersionedWork(entry.work) && !isTask3ScheduledWork(entry.work) && entry.work.execution === undefined && entry.work.role === "sol" &&
        entry.work.checkoutMode === "write") usage.legacyUnphased++;
  }
  return usage;
}
function hasCapacity(state: SchedulerSnapshot, demand: ReturnType<typeof capacityDemand>, replay?: SchedulerReplayIndex): boolean {
  const usage = capacityUsage(replay?.active ?? state.entries);
  return usage.global + demand.global <= state.maxConcurrent && (!state.roleLimits ||
    (usage.planners + demand.planners <= state.roleLimits.planners && usage.workers + demand.workers <= state.roleLimits.workers));
}
function resourceKey(name: string): string { return name.trim().toLowerCase(); }
function claims(work: ScheduledWork): ResourceClaim[] {
  const checkoutMode = isTask3ScheduledWork(work) ? work.permissionPolicy.checkoutMode :
    isVersionedWork(work) ? "write" : work.checkoutMode;
  return [{ name: `checkout:${resolve(work.checkout).toLowerCase()}`, mode: checkoutMode },
    ...work.resources.map((claim) => ({ name: resourceKey(claim.name), mode: claim.mode }))];
}
function conflicts(a: ScheduledWork, b: ScheduledWork): boolean {
  return claims(a).some((left) => claims(b).some((right) =>
    left.name === right.name && (left.mode === "write" || right.mode === "write")));
}
function consumedBudget(state: SchedulerSnapshot): number {
  return state.entries.reduce((sum, entry) => {
    if (active(entry)) return sum + entry.work.reserveUsd;
    if (entry.status === "verified" || entry.status === "failed") {
      // When billing is unavailable, keep the planning reservation consumed.
      // This is a dispatch budget, never a claim about the actual invoice.
      return sum + (entry.actualCostUsd ?? entry.work.reserveUsd);
    }
    return sum;
  }, 0);
}
export function schedulerWorkEligible(state: SchedulerSnapshot, entry: ScheduledEntry): boolean {
  return workEligible(state, entry);
}
function workEligible(state: SchedulerSnapshot, entry: ScheduledEntry, replay?: SchedulerReplayIndex): boolean {
  if (entry.status !== "queued") return false;
  if (!entry.work.dependencies.every((id) =>
    entryFor(state, id, replay?.entries)?.status === "verified")) return false;
  if (!hasCapacity(state, capacityDemand(entry), replay)) return false;
  // All amounts are nonnegative. If any was nonzero, retain the original
  // entry-order sum and its floating-point behavior.
  const consumed = replay?.nonzeroAmounts === false ? 0 : consumedBudget(state);
  if (consumed + entry.work.reserveUsd > state.budgetUsd) return false;
  for (const other of replay?.active ?? state.entries) if (active(other) && conflicts(entry.work, other.work)) return false;
  return true;
}
export function schedulerWorkerEligible(state: SchedulerSnapshot, entry: ScheduledEntry): boolean {
  return workerEligible(state, entry);
}
function workerEligible(state: SchedulerSnapshot, entry: ScheduledEntry, replay?: SchedulerReplayIndex): boolean {
  return entry.status === "running" && !isVersionedWork(entry.work) && !isTask3ScheduledWork(entry.work) && pipeline(entry.work) && entry.phase === "waiting_for_worker" &&
    Boolean(entry.planningEvidence) && entry.work.dependencies.every(id =>
      entryFor(state, id, replay?.entries)?.status === "verified") &&
    hasCapacity(state, { planners: 0, workers: 1, global: 1 }, replay);
}
function blockIfDependencyFailed(state: SchedulerSnapshot, entry: ScheduledEntry, entriesById?: ReadonlyMap<string, ScheduledEntry>): boolean {
  if (entry.status !== "queued") return false;
  const failed = entry.work.dependencies.find(id => {
    const status = entryFor(state, id, entriesById)?.status;
    return status === "failed" || status === "blocked" || status === "cancelled";
  });
  if (!failed) return false;
  entry.status = "blocked";
  entry.reason = `dependency ${failed} did not verify`;
  return true;
}
function blockDependents(state: SchedulerSnapshot, entriesById?: ReadonlyMap<string, ScheduledEntry>): void {
  let changed: boolean;
  do {
    changed = false;
    for (const entry of state.entries) if (blockIfDependencyFailed(state, entry, entriesById)) changed = true;
  } while (changed);
}

type SchedulerChangeListener = () => void;
const schedulerChangeListeners = new Map<string, Set<SchedulerChangeListener>>();

function schedulerChangeBusKey(path: string): string {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

function notifySchedulerChanges(path: string): void {
  const listeners = schedulerChangeListeners.get(schedulerChangeBusKey(path));
  if (!listeners) return;
  for (const listener of [...listeners]) {
    try {
      const result: unknown = listener();
      if (result && typeof result === "object" && "then" in result &&
          typeof (result as { then?: unknown }).then === "function") {
        void Promise.resolve(result).catch(() => undefined);
      }
    } catch {
      // Change notifications are hints only. A listener cannot make a durable
      // scheduler commit fail or prevent another listener from being called.
    }
  }
}

export function reduceScheduler(state: SchedulerSnapshot | null,
                                event: SchedulerEvent): SchedulerSnapshot {
  return applySchedulerEvent(state, event);
}

interface SchedulerReplayIndex {
  entries: Map<string, ScheduledEntry>;
  active: Set<ScheduledEntry>;
  nonzeroAmounts: boolean;
}
function indexReplay(entries: readonly ScheduledEntry[]): SchedulerReplayIndex {
  return { entries: new Map(entries.map(entry => [entry.work.id, entry])), active: new Set(entries.filter(active)),
    nonzeroAmounts: entries.some(entry => entry.work.reserveUsd !== 0 || (entry.actualCostUsd ?? 0) !== 0) };
}

/** An index is passed only for a private, owned replay state. */
function applySchedulerEvent(state: SchedulerSnapshot | null, event: SchedulerEvent, replay?: SchedulerReplayIndex): SchedulerSnapshot {
  const entriesById = replay?.entries;
  validateEventEnvelope(event, state, entriesById);
  reject(Boolean(event.key) && Number.isFinite(Date.parse(event.at)), "event key/time missing");
  const action = event.action;
  if (action.type === "configure") {
    reject(state === null && Number.isSafeInteger(action.maxConcurrent) &&
      action.maxConcurrent > 0 && money(action.budgetUsd) &&
      (action.roleLimits === undefined || validRoleLimits(action.roleLimits)), "invalid or repeated configuration");
    return { maxConcurrent: action.maxConcurrent, budgetUsd: action.budgetUsd, entries: [],
      ...(action.roleLimits ? { roleLimits: structuredClone(action.roleLimits) } : {}) };
  }
  reject(state !== null, "configure first");
  const next = entriesById ? state : structuredClone(state);
  if (action.type === "set_capacity") {
    reject(Boolean(action.capacity) && Number.isSafeInteger(action.capacity.maxConcurrent) &&
      action.capacity.maxConcurrent > 0 && validRoleLimits(action.capacity) && Boolean(action.sourceRef), "capacity update invalid");
    // Lower limits gate new starts while existing work finishes or is reconciled.
    next.maxConcurrent = action.capacity.maxConcurrent;
    next.roleLimits = { planners: action.capacity.planners, workers: action.capacity.workers };
    return next;
  }
  if (action.type === "submit" || action.type === "close_unsubmitted") {
    const work = action.work;
    validateWork(work);
    if (isVersionedWork(work)) {
      if (isVersionedTaskCorrectionRestoreWork(work)) {
        const restore = work as VersionedScheduledWork;
        reject(action.type === "submit", "correction restore cannot close unsubmitted");
        const root = entryFor(next, restore.parentId, entriesById);
        reject(Boolean(root && isVersionedWork(root.work) && root.work.purpose === undefined &&
          root.work.parentId === null && root.work.dependencies.length === 0 &&
          same(restore.checkout, root.work.checkout) && same(restore.resources, root.work.resources) &&
          restore.reserveUsd === root.work.reserveUsd && same(restore.permissionPolicy, root.work.permissionPolicy) &&
          restore.configSha256 === root.work.configSha256 && restore.bindingHash === root.work.bindingHash &&
          restore.accountRef === root.work.accountRef),
          "correction restore must match its root Task binding");
      }
      if (action.type === "close_unsubmitted") reject(work.parentId === null && work.dependencies.length === 0 &&
        work.reserveUsd === 0 && /^user:preflight-close:[0-9a-f-]{36}$/.test(action.evidenceRef), "invalid unsubmitted close");
    } else if (isTask3ScheduledWork(work)) {
      reject(action.type === "submit", "Task3 work can only be submitted with its /3 event");
    } else {
      if (action.type === "close_unsubmitted") reject((work.role === "sol" && work.checkoutMode === "write" ||
        work.taskMode === "read_only_research" && work.role === "luna" && work.checkoutMode === "read") &&
        work.masterOwner === undefined && work.parentId === null && work.dependencies.length === 0 && work.reserveUsd === 0 &&
        /^user:preflight-close:[0-9a-f-]{36}$/.test(action.evidenceRef), "invalid unsubmitted close");
      reject(work.masterOwner === undefined || (Boolean(work.masterOwner) && typeof work.masterOwner === "object" && !Array.isArray(work.masterOwner) && Object.keys(work.masterOwner).length === 2 &&
        /^master-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(work.id) && work.role === "astra" && work.checkoutMode === "read" &&
        typeof work.masterOwner.masterId === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(work.masterOwner.masterId) &&
        typeof work.masterOwner.requestSha256 === "string" && /^[0-9a-f]{64}$/.test(work.masterOwner.requestSha256)), "invalid Master owner binding");
      reject(Boolean(work.id) && !entryFor(next, work.id, entriesById) &&
        Boolean(work.checkout) && isAbsolute(work.checkout) && Array.isArray(work.dependencies) &&
        Array.isArray(work.resources) && money(work.reserveUsd) &&
        ["astra", "sol", "luna"].includes(work.role) &&
        ["read", "write"].includes(work.checkoutMode) &&
        (work.role !== "astra" || work.checkoutMode === "read") &&
        (work.taskMode === undefined ? work.execution !== "astra_to_luna" :
          work.taskMode === "integration_resolution" ? work.role === "sol" && work.checkoutMode === "write" && work.execution === "direct" :
          work.taskMode === "read_only_research" && work.role === "luna" && work.checkoutMode === "read" &&
          work.resources.every(claim=>claim.mode==="read") &&
          (work.execution === "direct" || work.execution === "astra_to_luna")) &&
        (work.execution === undefined || work.execution === "direct" ||
          (work.execution === "astra_to_sol" && work.role === "sol" && work.checkoutMode === "write") ||
          (work.execution === "astra_to_luna" && work.role === "luna" && work.checkoutMode === "read" &&
            work.resources.every(claim=>claim.mode==="read"))), "invalid or duplicate work");
    }
    reject(Boolean(work.id) && !entryFor(next, work.id, entriesById), "invalid or duplicate work");
    reject(work.parentId === null || Boolean(entryFor(next, work.parentId, entriesById)),
      "parent must be registered");
    reject(new Set(work.dependencies).size === work.dependencies.length &&
      work.dependencies.every((id) => Boolean(entryFor(next, id, entriesById))),
      "dependencies must be registered once before child");
    const keys = claims(work).map((claim) => claim.name);
    reject(work.resources.every((claim) => Boolean(resourceKey(claim.name)) &&
      ["read", "write"].includes(claim.mode)) && new Set(keys).size === keys.length,
      "resource claims invalid or repeated");
    const submitted: ScheduledEntry = { work: structuredClone(work), status: action.type === "close_unsubmitted" ? "cancelled" : "queued", claimKey: null,
      evidenceRef: action.type === "close_unsubmitted" ? action.evidenceRef : null,
      reason: action.type === "close_unsubmitted" ? "未実行を照合し、開始要求を終了しました。新しい作業は契約案から作成してください。" : null, actualCostUsd: null,
      ...(!isVersionedWork(work) && !isTask3ScheduledWork(work) && pipeline(work) ? { phase: "planning" as const } : {}) };
    next.entries.push(submitted);
    entriesById?.set(work.id, submitted);
    if (replay && work.reserveUsd !== 0) replay.nonzeroAmounts = true;
    // Owned replay has already propagated earlier failures. An existing
    // entry cannot depend on an ID that has just been registered.
    if (entriesById) blockIfDependencyFailed(next, submitted, entriesById);
    else blockDependents(next);
    return next;
  }
  const entry = entryFor(next, action.workId, entriesById);
  reject(Boolean(entry), "work not registered");
  if (isVersionedTaskCorrectionRestoreWork(entry!.work)) {
    reject(["claim", "unknown", "settle", "reconcile", "cancel_queued"].includes(action.type),
      "correction restore action is outside its bounded lifecycle");
  }
  if (action.type === "claim") {
    reject(workEligible(next, entry!, replay), "work not eligible for a slot");
    entry!.status = "running";
    entry!.claimKey = event.key;
    replay?.active.add(entry!);
    return next;
  }
  if (action.type === "finish_planning") {
    reject(entry!.status === "running" && !isVersionedWork(entry!.work) && !isTask3ScheduledWork(entry!.work) && pipeline(entry!.work) && entry!.phase === "planning" &&
      typeof action.planRef === "string" && /^.{1,4096}#sha256=[a-f0-9]{64}$/.test(action.planRef) &&
      [action.threadId, action.turnId].every(id => typeof id === "string" && id.length > 0 && id.length <= 200 && !/[\r\n\0]/.test(id)),
      "planning release requires a running pipeline and bound output evidence");
    entry!.phase = "waiting_for_worker";
    entry!.planningEvidence = { planRef: action.planRef, threadId: action.threadId, turnId: action.turnId };
    return next;
  }
  if (action.type === "start_worker") {
    reject(workerEligible(next, entry!, replay), "worker not eligible for a slot");
    entry!.phase = "working";
    entry!.workerClaimKey = event.key;
    return next;
  }
  if (action.type === "unknown") {
    reject(entry!.status === "running" && Boolean(action.reason), "unknown requires running work and reason");
    entry!.status = "needs_reconciliation";
    entry!.reason = action.reason;
    return next;
  }
  if (action.type === "abandon_revision_candidate") {
    const parent = entryFor(next, entry!.work.parentId, entriesById);
    reject(Boolean(isVersionedWork(entry!.work) && parent && isVersionedWork(parent.work) &&
      same(entry!.work, versionedTaskRevisionWorkFromId(parent.work, entry!.work.id)) && Boolean(entry!.claimKey) &&
      ["running", "needs_reconciliation"].includes(entry!.status) && typeof action.evidenceRef === "string" &&
      action.evidenceRef.length > 0 && action.evidenceRef.length <= 4096 && !/[\0\r\n]/.test(action.evidenceRef)),
      "abandonment requires a claimed local revision candidate");
    entry!.status = "cancelled"; entry!.evidenceRef = action.evidenceRef; entry!.actualCostUsd = null;
    entry!.reason = "検証済み修正候補を放棄しました。元の成果と判断は保持されています。";
    replay?.active.delete(entry!);
    blockDependents(next, entriesById); return next;
  }
  if (action.type === "settle" || action.type === "reconcile") {
    reject(entry!.status === (action.type === "settle" ? "running" : "needs_reconciliation") &&
      ["verified", "failed"].includes(action.outcome) && Boolean(action.evidenceRef) &&
      (action.actualCostUsd === null || money(action.actualCostUsd)),
    "settlement requires matching state, evidence and valid cost");
    entry!.status = action.outcome;
    entry!.evidenceRef = action.evidenceRef;
    entry!.actualCostUsd = action.actualCostUsd;
    entry!.reason = null;
    replay?.active.delete(entry!);
    if (replay && (action.actualCostUsd ?? 0) !== 0) replay.nonzeroAmounts = true;
    if (!entriesById || action.outcome === "failed") blockDependents(next, entriesById);
    return next;
  }
  if (action.type === "invalidate") {
    reject(entry!.status === "verified" && Boolean(action.evidenceRef) &&
      Boolean(action.reason), "only verified work can be invalidated with evidence");
    entry!.status = "failed";
    entry!.reason = `invalidated: ${action.reason}; evidence=${action.evidenceRef}`;
    // A completed dependent is no longer a verified integration when a source fails.
    // A running dependent remains reserved until provider reconciliation.
    const affected = new Set([action.workId]);
    let changed: boolean;
    do {
      changed = false;
      for (const dependent of next.entries) {
        if (!dependent.work.dependencies.some((id) => affected.has(id)) ||
            affected.has(dependent.work.id)) continue;
        affected.add(dependent.work.id);
        changed = true;
        if (dependent.status === "verified") dependent.status = "failed";
        else if (dependent.status === "running") dependent.status = "needs_reconciliation";
        else if (dependent.status === "queued") dependent.status = "blocked";
        dependent.reason = `dependency invalidated by ${action.workId}; event=${event.key}`;
      }
    } while (changed);
    return next;
  }
  if (action.type === "revalidate") {
    const validation = action.validationWorkId ? entryFor(next, action.validationWorkId, entriesById) : null;
    if (isVersionedWork(entry!.work)) {
      const parent = entry!.work;
      reject(typeof action.evidenceRef === "string" && action.evidenceRef.length > 0 && action.evidenceRef.length <= 4096 &&
        !/[\0\r\n]/.test(action.evidenceRef), "V2 revision evidence reference invalid");
      reject(Boolean(validation && isVersionedWork(validation.work) && validation.claimKey &&
        same(validation.work, versionedTaskRevisionWorkFromId(parent, validation.work.id))),
        "V2 revision requires its matching validation participant");
    }
    reject((!isVersionedWork(entry!.work) && !action.validationWorkId) || Boolean(validation && validation.work.parentId === entry!.work.id &&
      validation.work.id.startsWith(entry!.work.id + ":local-revision-") && validation.status === "running" &&
      (isVersionedWork(validation.work) || validation.work.checkoutMode === "write") &&
      resolve(validation.work.checkout).toLowerCase() === resolve(entry!.work.checkout).toLowerCase()),
      "local validation lease does not match this job");
    reject(["failed", "verified"].includes(entry!.status) && Boolean(entry!.claimKey && action.evidenceRef) &&
      !next.entries.some((other) => active(other) && other !== validation && conflicts(entry!.work, other.work)),
      "local revalidation requires a terminal claimed job and no active conflicting writer");
    entry!.status = "verified";
    entry!.evidenceRef = action.evidenceRef;
    entry!.reason = null;
    // Previously invalidated dependents remain blocked/failed. They need new work.
    return next;
  }
  reject(action.type === "cancel_queued" && entry!.status === "queued" && Boolean(action.reason),
    "only queued work can be cancelled");
  entry!.status = "cancelled";
  entry!.reason = action.reason;
  blockDependents(next, entriesById);
  return next;
}

// Only for a previously verified, unchanged T3 workflow in an authenticated
// prefix. Preserve intermediate slot occupancy for interleaved live requests.
// Newly appended events always go through applySchedulerEvent.
function restoreSettledStep(state: SchedulerSnapshot, index: SchedulerReplayIndex,
  event: SchedulerEvent, prefix: VerifiedPrefix, restored: Set<string>): boolean {
  const action = event.action;
  if (action.type === "submit") {
    if (!isTask3ScheduledWork(action.work) || !prefix.accepts(action.work)) return false;
    const entry: ScheduledEntry = {work:action.work, status:"queued", claimKey:null,
      evidenceRef:null, reason:null, actualCostUsd:null};
    state.entries.push(entry);
    index.entries.set(action.work.id,entry);
    restored.add(action.work.id);
    return true;
  }
  if (!("workId" in action) || !restored.has(action.workId)) return false;
  const entry = index.entries.get(action.workId)!;
  switch (action.type) {
    case "claim":
      entry.status = "running";
      entry.claimKey = event.key;
      index.active.add(entry);
      break;
    case "unknown":
      entry.status = "needs_reconciliation";
      entry.reason = action.reason;
      break;
    case "settle":
    case "reconcile":
      // A failed settlement may block dependent work. Use the ordinary
      // reducer so the next event sees exactly the original capacity and state.
      if (action.outcome === "failed") {
        applySchedulerEvent(state, event, index);
        break;
      }
      reject(action.outcome === "verified" && action.actualCostUsd === null, "unexpected checkpoint settlement");
      entry.status = "verified";
      entry.evidenceRef = action.evidenceRef;
      entry.reason = null;
      index.active.delete(entry);
      break;
    default: throw Error("Unexpected settled scheduler event");
  }
  return true;
}

const capacityTrace = new TaskExecutionTrace();
type ReusableEvidence = (work: Task3ScheduledWork) => boolean;
type Task3Baseline = Pick<SchedulerRead, "bytes" | "stamp" | "parentIdentity"> & { completed: ReadonlySet<string>; prefix?: VerifiedPrefix };
type RunningTask3Baseline = Task3Baseline & { workId: string; key: string };

// Only the two pre-service startup inspections share a completed-work baseline.
// The second still replays the journal and inspects live capacity under the writer lock.
type StartupEvidence = Task3Baseline & { authority: Task3SchedulerRegistration };
type StartupPass = { checkpoint?: StartupCheckpoint; previous?: StartupEvidence; captured?: StartupEvidence; active: boolean };
const startupPass = new AsyncLocalStorage<StartupPass>();
export function currentStartupCheckpoint() {
  const pass = startupPass.getStore();
  return pass?.active ? pass.checkpoint : undefined;
}
export function startupInspections() {
  let saved: StartupEvidence | undefined;
  let calls = 0;
  return async (inspect: () => Promise<void>, checkpoint?: StartupCheckpoint) => {
    const first = ++calls === 1;
    const pass: StartupPass = { active: true, checkpoint:first ? checkpoint : undefined, previous: calls === 2 ? saved : undefined };
    saved = undefined;
    try {
      await startupPass.run(pass, inspect);
      if (first && calls === 1) {
        saved = pass.captured;
        // Only the host knows when both startup guards have closed cleanly.
        // Return a staged observation without advancing durable recovery state.
        if (saved) return checkpoint;
      }
    } finally {
      pass.active = false;
      pass.previous = pass.captured = undefined;
      pass.checkpoint = undefined;
    }
  };
}

function completedOtherWork(state: SchedulerSnapshot, requestId?: string) {
  const active = new Set(requestId ? [requestId] : []);
  for (const {work, status} of state.entries)
    if (isTask3ScheduledWork(work) && status !== "verified" && status !== "failed") active.add(work.requestId);
  const completed = new Set<string>();
  for (const {work} of state.entries)
    if (isTask3ScheduledWork(work) && !active.has(work.requestId)) completed.add(work.id);
  return completed;
}

export class FileScheduler {
  // One process-local observation for a single request. Never persist this
  // or use it for ordinary reads, recovery, settlement or configuration.
  #statusBaseline?: Task3Baseline & { requestId: string };
  private readonly runningTask3 = new WeakMap<ScheduledEntry, RunningTask3Baseline>();
  private journalOwner?: FileScheduler;
  private readonly projectInspections = new AsyncLocalStorage<ProjectInspection>();
  readonly path: string;
  readonly versionedTasks: boolean;
  private readonly registeredPath: string;
  private readonly journal: SchedulerJournal | undefined;
  private readonly verifyResultRevision: VersionedSchedulerRevisionVerifier | undefined;
  private readonly verifyRevisionCandidateAbandon: VersionedSchedulerCandidateAbandonVerifier | undefined;
  private readonly verifyCorrectionRestore: VersionedSchedulerCorrectionRestoreVerifier | undefined;
  private readonly task3Registration: Task3SchedulerRegistration;
  private get hasTask3Verifier() { return Boolean(this.task3Registration.verifier || this.task3Registration.stepVerifier); }
  private readonly registeredParticipants: Readonly<{ versionedTasks: boolean;
    verifyResultRevision?: VersionedSchedulerRevisionVerifier; verifyRevisionCandidateAbandon?: VersionedSchedulerCandidateAbandonVerifier;
    verifyCorrectionRestore?: VersionedSchedulerCorrectionRestoreVerifier }>;
  constructor(path: string, options: { journal?: SchedulerJournal; versionedTasks?: boolean;
    verifyResultRevision?: VersionedSchedulerRevisionVerifier; verifyRevisionCandidateAbandon?: VersionedSchedulerCandidateAbandonVerifier;
    verifyCorrectionRestore?: VersionedSchedulerCorrectionRestoreVerifier } & Task3SchedulerParticipants = {},
    registration?: Task3SchedulerRegistration) {
    this.path = this.registeredPath = resolve(path);
    this.versionedTasks = options.versionedTasks === true;
    this.verifyResultRevision = options.verifyResultRevision;
    this.verifyRevisionCandidateAbandon = options.verifyRevisionCandidateAbandon;
    this.verifyCorrectionRestore = options.verifyCorrectionRestore;
    reject(!options.task3ReadScope || typeof options.task3ReadScope === "function" && typeof options.task3 === "function",
      "Task3 read scope registration invalid");
    const source = options.task3Source;
    reject(!source || source instanceof FileScheduler && source.registeredPath === this.registeredPath &&
      (!registration || registration === source.task3Registration), "Task3 shared scheduler registration differs");
    this.task3Registration = registration ?? source?.task3Registration ??
      { verifier: options.task3, readScope: options.task3ReadScope, reads: new AsyncLocalStorage() };
    reject(!options.task3 || !this.hasTask3Verifier || options.task3 === this.task3Registration.verifier, "Task3 verifier registration differs");
    reject(!options.task3ReadScope || options.task3ReadScope === this.task3Registration.readScope, "Task3 read scope registration differs");
    this.registeredParticipants = Object.freeze({ versionedTasks: this.versionedTasks,
      verifyResultRevision: this.verifyResultRevision, verifyRevisionCandidateAbandon: this.verifyRevisionCandidateAbandon,
      verifyCorrectionRestore: this.verifyCorrectionRestore });
    const journal = options.journal;
    if (journal) {
      reject([journal.withStorage, journal.audit, journal.appendIntent].every(fn => typeof fn === "function"), "journal registration invalid");
      reject(journal.auditReplay === undefined || typeof journal.auditReplay === "function", "journal replay audit registration invalid");
      reject(journal.stableRead === undefined || typeof journal.stableRead === "function", "stable journal read registration invalid");
      this.journal = Object.freeze({ withStorage: journal.withStorage.bind(journal),
        audit: journal.audit.bind(journal), appendIntent: journal.appendIntent.bind(journal),
        ...(journal.auditReplay ? { auditReplay: journal.auditReplay.bind(journal) } : {}),
        ...(journal.stableRead ? { stableRead: journal.stableRead.bind(journal) } : {}),
        ...(journal.repairPrefix ? { repairPrefix: journal.repairPrefix.bind(journal) } : {}),
        ...(journal.inspectPrefix ? { inspectPrefix: journal.inspectPrefix.bind(journal) } : {}) });
    }
  }

  /** The host may bind its registered journal without dropping the original
   * Task/revision authorities. The path and participant callbacks come only
   * from this constructor; neither is resolved from saved events or payloads. */
  usingJournal(journal: SchedulerJournal): FileScheduler {
    const reader = new FileScheduler(this.registeredPath, { ...this.registeredParticipants, journal }, this.task3Registration);
    reader.journalOwner = this;
    return reader;
  }

  /** Register once for this server scheduler and its existing journal readers.
   * Legacy consumers keep their original references and authority callbacks. */
  usingTask3(verifier: Task3SchedulerVerifier, readScope?: Task3SchedulerReadScope): FileScheduler {
    reject(typeof verifier === "function", "Task3 verifier registration invalid");
    return this.registerTask3({ verifier, readScope });
  }

  usingTask3Step(stepVerifier: Task3SchedulerStepVerifier, readScope?: Task3SchedulerReadScope,
    options?: { independentTasks: true }): FileScheduler {
    reject(typeof stepVerifier === "function", "Task3 step verifier registration invalid");
    reject(!options?.independentTasks || !!readScope, "independent Task reads require a registered scope");
    return this.registerTask3({ stepVerifier, readScope, independentTasks: options?.independentTasks });
  }

  private registerTask3({ verifier, stepVerifier, readScope, independentTasks }: Omit<Task3SchedulerRegistration, "reads">): FileScheduler {
    this.assertOutsideRead();
    reject(readScope === undefined || typeof readScope === "function", "Task3 read scope registration invalid");
    reject(!this.hasTask3Verifier || this.task3Registration.verifier === verifier && this.task3Registration.stepVerifier === stepVerifier,
      "Task3 verifier already registered; explicit host handoff required");
    reject(!this.hasTask3Verifier || this.task3Registration.readScope === readScope && this.task3Registration.independentTasks === independentTasks,
      "Task3 read scope already registered; explicit host handoff required");
    this.task3Registration.verifier = verifier;
    this.task3Registration.stepVerifier = stepVerifier;
    this.task3Registration.independentTasks = independentTasks;
    this.task3Registration.readScope = readScope;
    return this;
  }

  /** Subscribe to same-process hints for durable changes at this scheduler path. */
  subscribeChanges(listener: () => void): () => void {
    reject(typeof listener === "function", "scheduler change listener invalid");
    const busKey = schedulerChangeBusKey(this.registeredPath);
    let listeners = schedulerChangeListeners.get(busKey);
    if (!listeners) {
      listeners = new Set<SchedulerChangeListener>();
      schedulerChangeListeners.set(busKey, listeners);
    }
    // Keep each subscription distinct even when the same function is passed
    // more than once. Returning the callback result also preserves async
    // rejection isolation in notifySchedulerChanges.
    const subscription: SchedulerChangeListener = () => listener();
    listeners.add(subscription);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners!.delete(subscription);
      if (!listeners!.size && schedulerChangeListeners.get(busKey) === listeners) {
        schedulerChangeListeners.delete(busKey);
      }
    };
  }

  /** Cross-process hints only; metadata never grants execution or replay authority. */
  subscribeExternalChanges(listener: () => void): Promise<() => void> {
    this.assertPath(); return subscribeSchedulerExternalChanges(this.registeredPath, listener);
  }

  /** Check wiring before consuming formal approval. Append and claim still
   * authenticate the ledger and the original work independently. */
  assertTask3Writer(): void {
    reject(Boolean(this.journal && this.task3Registration.stepVerifier),
      "Task3 execution requires the indexed scheduler journal and step verifier");
  }

  async read(): Promise<{ state: SchedulerSnapshot | null; events: SchedulerEvent[] }> {
    this.assertOutsideRead();
    const read = async () => { const value = await this.readChecked(undefined, true); return { state: value.state, events: value.events }; };
    return this.journal ? this.journal.withStorage(read) : read();
  }

  /** Renew only a slot issued by this instance. The caller cannot provide a
   * checkpoint, choose historical exemptions or obtain a general snapshot. */
  async readRunningTask3(claim: ScheduledEntry) {
    this.assertOutsideRead();
    const baseline = this.runningTask3.get(claim);
    if (!baseline || !this.journal) throw Error("Original running Task3 claim required");
    try {
      return await this.journal.withStorage(async () => {
        const {state} = await this.readChecked(undefined, true, false, this.journal, baseline);
        const entry = state?.entries.find(row => row.work.id === baseline.workId);
        reject(!!state && !!entry && entry.status === "running" && entry.claimKey === baseline.key &&
          isDeepStrictEqual(entry, claim), "original shared claim changed");
        return {entry, maxConcurrent: state.maxConcurrent, budgetUsd: state.budgetUsd, roleLimits: state.roleLimits};
      });
    } catch (error) {
      this.runningTask3.delete(claim);
      throw error;
    }
  }

  private readForTask3(requestId: string) {
    const previous = this.#statusBaseline;
    // readChecked clears the observation before any asynchronous work.
    return this.readChecked(undefined, true, false, this.journal,
      previous?.requestId === requestId ? previous : undefined);
  }

  /** A project inspection belongs to its selected status observation only.
   * Standalone reads retain one baseline after the journal guard closes. */
  async readTask3Status(id: string): Promise<SchedulerSnapshot | null> {
    const slot = this.projectInspections.getStore();
    if (!slot && this.journal && this.task3Registration.independentTasks) {
      this.assertOutsideRead();
      const { state, bytes, stamp, parentIdentity } = await this.journal.withStorage(() => this.readForTask3(id));
      if (state) this.#statusBaseline = { requestId: id, bytes, stamp, parentIdentity, completed: completedOtherWork(state, id) };
      return state;
    }
    if (!slot || slot.id !== id) return (await this.read()).state;
    this.assertOutsideRead();
    reject(slot.active && !slot.pending, "project status observation repeated or expired");
    slot.pending = slot.inspect();
    void slot.pending.catch(() => {});
    return slot.pending;
  }

  /** The conversation reader is derived from this exact Task scheduler via
   * usingJournal. Inspect the turn inside the Task registration's own opening
   * and closing, retaining both registered journal audits and storage guards. */
  private async inspectProject(inspect: (state: SchedulerSnapshot | null) => Promise<void>, task: ProjectTaskStatusRead,
    journal: SchedulerJournal) {
    const owner = this.journalOwner!, taskJournal = owner.journal!;
    let checked: SchedulerRead | undefined, inspected = false;
    const slot: ProjectInspection = { id: task.id, active: true, inspect: () => taskJournal.withStorage(async () => {
      owner.assertPath();
      checked = await this.readChecked(async state => {
        await inspect(state);
        inspected = true;
      }, true, true, journal);
      await owner.auditStableJournal(checked, taskJournal);
      return structuredClone(checked.state);
    }) };
    try {
      const completed = await owner.projectInspections.run(slot, task.read);
      if (slot.pending) {
        await slot.pending;
        reject(completed && !!checked, "project Task registration did not close");
        // The selected status has its own final registration recheck. Keep the
        // conversation's native journal pinned until that also finishes.
        if (inspected) return await this.auditStableJournal(checked, journal);
      }
    } finally {
      slot.active = false;
      if (slot.pending) await Promise.allSettled([slot.pending]);
    }
    // Active workers have no replay. Mixed histories may require two passes.
    // In both cases inspect the conversation outside the Task opening.
    await this.inspectStateWithJournal(inspect, true, journal);
  }

  /** Bracket a local, read-only inspection with the registered storage checks.
   * Only scoped step replay can reuse its deterministic snapshot across the
   * two journal audits. Other histories keep two independent checked reads.
   * An indexed caller can require the closing audit to cover changes made
   * throughout the registered Task3 authority's closing checks. */
  async inspectStableState(inspect: (state: SchedulerSnapshot | null) => Promise<void>,
    { auditAfterAuthority = false, projectTask }: { auditAfterAuthority?: boolean; projectTask?: ProjectTaskStatusRead } = {}): Promise<void> {
    this.assertOutsideRead();
    const journal = this.journal;
    reject(!auditAfterAuthority || journal !== undefined, "closing journal audit requires indexed storage");
    if (auditAfterAuthority && journal?.stableRead) {
      return journal.withStorage(async () => {
        const opening = await this.captureBytes();
        return journal.stableRead!({ path: this.registeredPath, bytes: opening.bytes }, audits => {
          const indexed = { ...journal, ...audits };
          if (projectTask && this.journalOwner?.journal && this.task3Registration.stepVerifier && this.task3Registration.readScope)
            return this.inspectProject(inspect, projectTask, indexed);
          return this.inspectStateWithJournal(inspect, true, indexed);
        });
      });
    }
    return this.inspectStateWithJournal(inspect, auditAfterAuthority, journal);
  }

  private async inspectStateWithJournal(inspect: (state: SchedulerSnapshot | null) => Promise<void>,
    auditAfterAuthority: boolean, journal: SchedulerJournal | undefined): Promise<void> {
    const read = async () => journal ? journal.withStorage(async () => {
      const current = await this.readChecked(undefined, true, false, journal);
      return { state: current.state, events: current.events };
    }) : this.read();
    let inspected = false;
    const before = journal && this.task3Registration.stepVerifier && this.task3Registration.readScope
      ? await journal.withStorage(async () => {
        const pass = !auditAfterAuthority && this.task3Registration.independentTasks ? startupPass.getStore() : undefined;
        const prior = pass?.active && pass.previous?.authority === this.task3Registration ? pass.previous : undefined;
        if (pass) pass.previous = undefined;
        const current = await this.readChecked(async state => {
          await inspect(state);
          inspected = true;
        }, true, auditAfterAuthority, journal, prior ?? (pass?.active ? pass.checkpoint : undefined));
        if (pass?.active && inspected && current.state) {
          const { bytes, stamp, parentIdentity } = current;
          const prefix = pass.checkpoint?.stage(this.registeredPath,current,current.state);
          pass.captured = { bytes, stamp, parentIdentity, prefix, authority: this.task3Registration,
            completed: prefix ? new Set() : completedOtherWork(current.state) };
        }
        if (inspected && auditAfterAuthority) await this.auditStableJournal(current, journal);
        return current;
      }) : await read();
    if (inspected) return;
    await inspect(structuredClone(before.state));
    const after = auditAfterAuthority && journal ? await journal.withStorage(async () => {
      const current = await this.readChecked(undefined, true, false, journal);
      await this.auditStableJournal(current, journal);
      return { state: current.state, events: current.events };
    }) : await read();
    reject(isDeepStrictEqual({ state: before.state, events: before.events }, after), "scheduler changed during inspection");
  }

  /** A no-op at indexed startup still fences the exact scheduler writer. */
  async inspectStartupSubscription(capacity: SchedulerCapacity | undefined,
    admission: (inspect: (state: SchedulerSnapshot | null) => void) => Promise<void>): Promise<boolean> {
    reject(Boolean(this.journal), "startup capacity inspection requires indexed storage");
    const explicit = capacity === undefined ? undefined : parseSchedulerCapacity(structuredClone(capacity));
    return this.withLock(async () => {
      let matched: boolean | undefined;
      await admission(state => {
        reject(matched === undefined, "startup capacity observed twice");
        matched = subscriptionConfigurationMatches(state, explicit);
      });
      reject(matched !== undefined, "startup capacity observation missing");
      return matched;
    });
  }

  /** No provider/pump/check dispatch. Ordinary reads remain partial-tail
   * rejecting; only an installed original-authority journal can restore bytes. */
  private async validateRepairBytes(raw: Buffer) {
    this.assertPath();
    const data = raw.toString("utf8");
    reject(raw.length <= 64_000_000 && Buffer.from(data, "utf8").equals(raw), "expected scheduler has invalid UTF-8 or exceeds capacity");
    const value = await this.replay(data);
    reject(this.versionedTasks || !value.events.some(event => !hasTask3EventMarker(event) && hasVersionedEventMarker(event) ||
      event.action.type === "submit" && isVersionedWork(event.action.work)), "V2 scheduler writer requires versionedTasks:true");
    this.assertPath();
  }
  /** Uses the same original-authority and semantic gates as repair, without
   * appending or creating the scheduler. The projection contains no event data. */
  async inspectJournalPrefix(): Promise<import("../../shared/schedulerPrefixRecovery.ts").SchedulerPrefixInspection> {
    this.assertOutsideRead();
    this.assertPath(); const journal = this.journal;
    reject(Boolean(journal?.inspectPrefix), "original journal prefix inspection unavailable");
    return journal!.withStorage(() => journal!.inspectPrefix!({ path: this.registeredPath }, raw => this.validateRepairBytes(raw)));
  }
  async repairJournalPrefix(expectedPreviewSha256?: string): Promise<{ state: SchedulerSnapshot | null; events: SchedulerEvent[] }> {
    this.assertOutsideRead();
    this.assertPath();
    reject(expectedPreviewSha256 === undefined || /^[0-9a-f]{64}$/.test(expectedPreviewSha256), "scheduler inspection identity invalid");
    const journal = this.journal;
    reject(Boolean(journal?.repairPrefix), "original journal prefix repair unavailable");
    return journal!.withStorage(async () => {
      await journal!.repairPrefix!({ path: this.registeredPath,
        ...(expectedPreviewSha256 === undefined ? {} : { expectedPreviewSha256 }) }, raw => this.validateRepairBytes(raw));
      const value = await this.readChecked();
      return { state: value.state, events: value.events };
    });
  }

  private assertPath(): void {
    reject(this.path === this.registeredPath, "registered scheduler path changed");
    const scope = this.task3Registration.reads.getStore();
    reject(!scope || scope.active, "Task3 scheduler read scope expired");
  }

  private assertOutsideRead(): void {
    reject(!this.task3Registration.reads.getStore(), "scheduler mutation or recursive read requires a fresh boundary outside Task3 read scope");
  }

  /** Default writers must not bypass an explicit runtime index, even if its DB
   * is missing or bootstrap was interrupted. Does not open SQLite or repair. */
  async assertStorageCompatible(): Promise<void> {
    this.assertPath();
    if (this.journal) return;
    await this.assertRuntimeUnregistered();
  }

  private async assertRuntimeUnregistered(): Promise<void> {
    this.assertPath();
    const paths = runtimeStoragePaths(this.registeredPath);
    for (const path of [paths.registration, paths.database, ...["-journal", "-wal", "-shm"].map(suffix => paths.database + suffix),
      this.registeredPath + ".negi-storage-bootstrap.json", this.registeredPath + ".negi-storage-bootstrap.json.pending"]) {
      try { await lstat(path); throw new Error("Scheduler rejected: registered runtime index requires its journal writer"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    this.assertPath();
  }

  /** Serialize unindexed turn artifacts with explicit runtime adoption. No
   * scheduler method may be called inside this trusted publication callback. */
  async withUnindexedArtifacts<T>(run: () => Promise<T>): Promise<T> {
    return this.withLock(async () => {
      await this.assertRuntimeUnregistered();
      const result = await run();
      await this.assertRuntimeUnregistered();
      return result;
    });
  }

  private async captureBytes(): Promise<Pick<SchedulerRead, "bytes" | "stamp" | "parentIdentity">> {
    this.assertPath();
    await this.assertStorageCompatible();
    let data: string;
    let stamp: SchedulerFileStamp | null = null;
    let parentIdentity: string | null = null;
    if (this.journal) {
      parentIdentity = await verifyMasterTurnDirectory(dirname(this.registeredPath));
      let before;
      try { before = await lstat(this.registeredPath); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (!before) data = "";
      else {
        reject(before.isFile() && !before.isSymbolicLink() && before.nlink === 1, "unsafe journal scheduler file");
        stamp = fileStamp(before);
        const file = await open(this.registeredPath, "r");
        try {
          reject(same(stamp, fileStamp(await file.stat())), "scheduler changed before read");
          const raw = await file.readFile(); data = raw.toString("utf8");
          reject(Buffer.from(data, "utf8").equals(raw) && same(stamp, fileStamp(await file.stat())) &&
            same(stamp, fileStamp(await lstat(this.registeredPath))), "scheduler changed or has invalid UTF-8");
        } finally { await file.close(); }
      }
    } else {
      try { data = await readFile(this.registeredPath, "utf8"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") data = ""; else throw error; }
    }
    this.assertPath();
    return { bytes: data, stamp, parentIdentity };
  }

  private async capture(collectClosingChecks = false, auditReplay?: SchedulerJournal["auditReplay"], independentTasks = false, baseline?: Task3Baseline | StartupCheckpoint): Promise<SchedulerRead & { closingChecks?: Task3StepReview[] }> {
    const captured = await this.captureBytes();
    // Only immutable, previously settled work on the identical physical log
    // can avoid reopening unrelated external files during a selected status read or admission.
    let reusable: ReusableEvidence | undefined;
    let prefix: VerifiedPrefix | undefined;
    if (baseline && "restore" in baseline) {
      prefix = await baseline.restore(this.registeredPath,captured);
    } else if (baseline && captured.bytes === baseline.bytes && same(captured.stamp, baseline.stamp) &&
        captured.parentIdentity === baseline.parentIdentity) {
      prefix = baseline.prefix;
      if (!prefix) reusable = work => baseline.completed.has(work.id);
    }
    let replayed;
    if (auditReplay) {
      let open = true;
      let pending: ReturnType<FileScheduler["replay"]> | undefined;
      try {
        await auditReplay({ path: this.registeredPath, bytes: captured.bytes }, () => {
          reject(open && !pending, "scheduler audit replay callback repeated or expired");
          pending = this.replay(captured.bytes, collectClosingChecks, independentTasks, reusable, prefix);
          const completed = pending.then(() => {});
          void completed.catch(() => {});
          return completed;
        });
        reject(Boolean(pending), "scheduler audit replay callback missing");
        replayed = await pending!;
      } catch (error) {
        if (pending) await pending;
        throw error;
      } finally { open = false; }
    } else replayed = await this.replay(captured.bytes, collectClosingChecks, independentTasks, reusable, prefix);
    this.assertPath();
    return { ...replayed, ...captured };
  }

  private async replay(data: string, collectClosingChecks = false, independentTasks = false, reusable?: ReusableEvidence, prefix?: VerifiedPrefix) {
    reject(!data || data.endsWith("\n"), "incomplete event log tail");
    let state: SchedulerSnapshot | null = null;
    let index = indexReplay([]);
    let closingChecks: Task3StepReview[] | undefined = collectClosingChecks && this.task3Registration.stepVerifier ? [] : undefined;
    // Reduce in log order. Only a scoped, opted-in historical verifier can
    // overlap independent signed reads. No snapshot escapes before they drain.
    const deferred: Task3StepReview[] | undefined = independentTasks && closingChecks ? [] : undefined;
    const events: SchedulerEvent[] = [];
    const keys = new Set<string>();
    const restored = prefix && new Set<string>();
    const startup = startupPass.getStore()?.active;
    let offset = 0;
    for (const line of data.split("\n")) {
      if (prefix && offset === prefix.length) {
        prefix.confirm(state);
        prefix = undefined;
      }
      offset += line.length + 1;
      if (!line) continue;
      // Awaiting already-resolved verifiers only drains microtasks. Give the
      // intake socket a turn without releasing the journal or exposing state.
      if (startup && events.length && events.length % 64 === 0) await setImmediate();
      const event = JSON.parse(line) as SchedulerEvent;
      reject(!keys.has(event.key), "duplicate event key");
      keys.add(event.key);
      if (hasTask3EventMarker(event)) {
        if (prefix && restored && state && restoreSettledStep(state,index,event,prefix,restored)) {
          events.push(event);
          continue;
        }
        const before = this.captureTask3Context(event, state, index.entries);
        state = applySchedulerEvent(state, event, index);
        await this.checkTask3(event, before, closingChecks, deferred, reusable);
        if (deferred && deferred.length >= 64) await this.verifyTaskGroups(deferred);
      } else if (hasVersionedEventMarker(event) && (event.action?.type === "revalidate" ||
        event.action?.type === "abandon_revision_candidate" || this.correctionRestoreTarget(event, state, index.entries))) {
        if (deferred?.length) await this.verifyTaskGroups(deferred);
        // Other authorities still receive the full previous state on both passes.
        closingChecks = undefined;
        const next = reduceScheduler(state, event);
        await this.checkRevision(event, state);
        await this.checkCorrectionRestore(event, state);
        state = next;
        index = indexReplay(next.entries);
      } else {
        // Only a successful replay exposes this snapshot. A normal lifecycle
        // event does not need an isolated copy for an external verifier.
        state = applySchedulerEvent(state, event, index);
      }
      events.push(event);
    }
    reject(!prefix, "missing scheduler checkpoint boundary");
    if (deferred?.length) await this.verifyTaskGroups(deferred);
    return { state, events, closingChecks };
  }

  private async verifyTaskGroups(pending: Task3StepReview[]) {
    await verifyIndependentTask3Reads(pending, review => review.work.requestId, review => this.checkTask3Step(review));
    pending.length = 0;
  }

  private async checkRevision(event: SchedulerEvent, state: SchedulerSnapshot | null): Promise<void> {
    if (event.action.type === "abandon_revision_candidate") {
      reject(Boolean(hasVersionedEventMarker(event) && state && this.verifyRevisionCandidateAbandon &&
        await this.verifyRevisionCandidateAbandon(structuredClone({ path: this.registeredPath, state, event }) as
          Parameters<VersionedSchedulerCandidateAbandonVerifier>[0]) === true), "V2 candidate abandonment authority unavailable or rejected");
      return;
    }
    if (event.action.type !== "revalidate" || !hasVersionedEventMarker(event)) return;
    reject(Boolean(state && this.verifyResultRevision && await this.verifyResultRevision(structuredClone({ path: this.registeredPath, state, event }) as
      Parameters<VersionedSchedulerRevisionVerifier>[0]) === true),
      "V2 revision adoption and verification authority unavailable or rejected");
  }

  private task3Target(event: SchedulerEvent, state: SchedulerSnapshot | null, entriesById?: ReadonlyMap<string, ScheduledEntry>): ScheduledEntry | null {
    const action = event.action;
    if (!action || typeof action !== "object" || !("workId" in action)) return null;
    return entryFor(state, action.workId, entriesById) ?? null;
  }

  private captureTask3Context(event: SchedulerEvent, state: SchedulerSnapshot | null, entriesById?: ReadonlyMap<string, ScheduledEntry>): Task3VerificationContext {
    if (this.task3Registration.stepVerifier && hasTask3EventMarker(event)) {
      const target = this.task3Target(event, state, entriesById);
      return { entry: target && structuredClone({ work: target.work, status: target.status, claimKey: target.claimKey }) };
    }
    return entriesById ? { state: structuredClone(state), isolated: true } : { state };
  }

  private async checkTask3(event: SchedulerEvent, context: Task3VerificationContext, closingChecks?: Task3StepReview[],
    deferred?: Task3StepReview[], reusable?: ReusableEvidence): Promise<void> {
    if (!hasTask3EventMarker(event)) return;
    reject(Boolean(this.journal && this.hasTask3Verifier), "Task3 scheduler replay requires its original verifier and journal");
    validateTask3SchedulerEvent(event);
    const action = event.action;
    const entry = "entry" in context ? context.entry : this.task3Target(event, context.state);
    const work = action.type === "submit" ? action.work : entry?.work;
    reject(isTask3ScheduledWork(work), "Task3 scheduler event target is unavailable");
    const task3Work = work as Task3ScheduledWork;
    reject(matchingTask3Binding(event.taskBinding, task3BindingOf(task3Work)), "Task3 scheduler event binding differs from registered work");
    if ("entry" in context) {
      if (reusable?.(task3Work)) return;
      const review = { path: this.registeredPath, event, work: task3Work,
        previous: entry ? { status: entry.status, claimKey: entry.claimKey } : null };
      if (deferred) deferred.push(review);
      else await this.checkTask3Step(review);
      closingChecks?.push(review);
      return;
    }
    let accepted = false;
    try {
      const review = { path: this.registeredPath, event: structuredClone(event), work: structuredClone(task3Work) };
      accepted = await this.task3Registration.verifier!({ ...review, state: context.isolated ? context.state : structuredClone(context.state) }) === true;
    } catch { accepted = false; }
    reject(accepted, "Task3 scheduler authority unavailable or rejected");
  }

  private async checkTask3Step(review: Task3StepReview): Promise<void> {
    let accepted = false;
    try { accepted = await this.task3Registration.stepVerifier!(structuredClone(review)) === true; }
    catch { accepted = false; }
    reject(accepted, "Task3 scheduler authority unavailable or rejected");
  }

  private correctionRestoreTarget(event: SchedulerEvent, state: SchedulerSnapshot | null, entriesById?: ReadonlyMap<string, ScheduledEntry>) {
    const action = event.action;
    if (action?.type !== "settle" && action?.type !== "reconcile") return;
    const entry = entryFor(state, action.workId, entriesById);
    if (entry && isVersionedTaskCorrectionRestoreWork(entry.work)) return entry.work;
  }

  private async checkCorrectionRestore(event: SchedulerEvent, state: SchedulerSnapshot | null): Promise<void> {
    const work = this.correctionRestoreTarget(event, state);
    if (!work) return;
    const verifier = this.verifyCorrectionRestore;
    reject(Boolean(verifier && await verifier(structuredClone({ path: this.registeredPath, state, event, work }) as
      Parameters<VersionedSchedulerCorrectionRestoreVerifier>[0]) === true),
      "V2 correction restore authority unavailable or rejected");
  }

  private async readChecked(inspect?: (state: SchedulerSnapshot | null) => Promise<void>, allowOverlap = false,
    deferInspectionAudit = false, journal = this.journal, baseline?: Task3Baseline | StartupCheckpoint): Promise<SchedulerRead> {
    this.assertOutsideRead();
    this.#statusBaseline = undefined;
    const scopeHook = this.task3Registration.readScope;
    if (!scopeHook) return this.readUnscoped(undefined, allowOverlap, deferInspectionAudit, journal);
    const scope = { active: true };
    let pending: Promise<SchedulerRead> | undefined;
    try {
      await this.task3Registration.reads.run(scope, () => scopeHook(async () => {
        reject(scope.active && !pending, "Task3 scheduler read callback repeated or expired");
        pending = this.readUnscoped(inspect, allowOverlap, deferInspectionAudit, journal, baseline);
        // A detached callback must still be drained when its trusted hook fails.
        void pending.catch(() => {});
        return pending;
      }));
      reject(Boolean(pending), "Task3 scheduler read callback missing");
      const current = await pending!, closing = await this.captureBytes();
      reject(current.bytes === closing.bytes && same(current.stamp, closing.stamp) && current.parentIdentity === closing.parentIdentity,
        "scheduler changed during Task3 read closing authentication");
      return current;
    } finally {
      scope.active = false;
      if (pending) await Promise.allSettled([pending]);
    }
  }

  private auditJournal(current: SchedulerRead, journal = this.journal!): Promise<void> {
    return journal.audit(structuredClone({ path: this.registeredPath, bytes: current.bytes, state: current.state, events: current.events }));
  }

  private async auditStableJournal(current: SchedulerRead, journal = this.journal!): Promise<void> {
    await this.auditJournal(current, journal);
    const after = await this.captureBytes();
    reject(current.bytes === after.bytes && same(current.stamp, after.stamp) && current.parentIdentity === after.parentIdentity,
      "scheduler changed during closing journal audit");
  }

  private async readUnscoped(inspect?: (state: SchedulerSnapshot | null) => Promise<void>, allowOverlap = false,
    deferInspectionAudit = false, journal = this.journal, baseline?: Task3Baseline | StartupCheckpoint): Promise<SchedulerRead> {
    // Finish the opening native audit before inspection. The independent
    // closing audit below still brackets any changes made during inspection.
    const auditReplay = allowOverlap && this.task3Registration.stepVerifier ? journal?.auditReplay : undefined;
    const independentTasks = allowOverlap && this.task3Registration.independentTasks === true && !!this.task3Registration.reads.getStore();
    const { closingChecks, ...current } = await this.capture(Boolean(journal), auditReplay, independentTasks, baseline);
    if (journal) {
      if (!auditReplay) await this.auditJournal(current, journal);
      const confirm = (after: Pick<SchedulerRead, "bytes" | "stamp" | "parentIdentity">) => {
        reject(current.bytes === after.bytes && same(current.stamp, after.stamp) && current.parentIdentity === after.parentIdentity,
          "scheduler changed during journal audit");
      };
      if (closingChecks) {
        // These inputs were validated from the same bytes before audit. Only
        // the external authority needs a fresh check, on an isolated copy.
        confirm(await this.captureBytes());
        if (inspect) {
          await inspect(structuredClone(current.state));
          confirm(await this.captureBytes());
          if (!deferInspectionAudit) {
            await this.auditJournal(current, journal);
            confirm(await this.captureBytes());
          }
        }
        for (const review of closingChecks) await this.checkTask3Step(review);
        confirm(await this.captureBytes());
      } else confirm(await this.capture());
    }
    return current;
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    this.assertOutsideRead();
    return this.journal ? this.journal.withStorage(() => this.withFileLock(fn)) : this.withFileLock(fn);
  }

  private async withFileLock<T>(fn: () => Promise<T>): Promise<T> {
    this.assertPath();
    await this.assertStorageCompatible();
    if (this.journal) {
      await verifyMasterTurnDirectory(dirname(this.registeredPath));
    }
    this.assertPath();
    await mkdir(dirname(this.registeredPath), { recursive: true });
    const lockPath = `${this.registeredPath}.lock`;
    const deadline = Date.now() + 2_000;
    let lock: Awaited<ReturnType<typeof open>>;
    for (;;) {
      this.assertPath();
      try { lock = await open(lockPath, "wx"); break; }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // Windows may report EPERM while an exclusive lock is being closed or
        // deleted. Retry the same bounded exclusive open; never remove its owner.
        if (!(code === "EEXIST" || (process.platform === "win32" && code === "EPERM")) || Date.now() >= deadline) throw error;
        await wait(10);
      }
    }
    try { this.assertPath(); const result = await fn(); this.assertPath(); return result; }
    finally { await lock.close(); await unlink(lockPath); }
  }

  private async write(event: SchedulerEvent, current: SchedulerRead, parallelReplay = false): Promise<SchedulerRead | undefined> {
    this.assertPath();
    await this.assertStorageCompatible();
    // Historical worker slots are replay-only. Gate every writer before a
    // durable intent, including atomic claims on previously queued work.
    const action = event.action;
    const dispatch = action.type === "submit" ? action.work :
      action.type === "claim" ? current.state?.entries.find(entry => entry.work.id === action.workId)?.work : undefined;
    if (isTask3ScheduledWork(dispatch)) reject(dispatch.resources.length === 1, "historical Task3 worker slots are replay-only");
    const bytes = JSON.stringify(event) + "\n";
    if (this.journal) {
      await this.journal.appendIntent(structuredClone({ path: this.registeredPath, previousBytes: current.bytes, bytes, event }));
      // The checked prefix was already authenticated. Task3 replay requires a
      // clean journal, so recheck its file identity and bytes until publication.
      const before = await this.captureBytes();
      reject(current.bytes === before.bytes && same(current.stamp, before.stamp) && current.parentIdentity === before.parentIdentity, "scheduler changed after journal intent");
      // Existing logs must not be recreated after deletion. The create-only path
      // also rejects a file which appeared after an absent snapshot.
      let expected: Task3Baseline | undefined;
      const file = await open(this.registeredPath, current.stamp ? "r+" : "wx+", 0o600);
      try {
        this.assertPath();
        const pinned = await file.stat();
        reject(pinned.isFile() && pinned.nlink === 1 && (current.stamp ? same(current.stamp, fileStamp(pinned)) : pinned.size === 0), "scheduler replaced before publication");
        const raw = Buffer.from(bytes, "utf8"), position = Buffer.byteLength(current.bytes, "utf8");
        let offset = 0;
        while (offset < raw.length) {
          this.assertPath();
          const { bytesWritten } = await file.write(raw, offset, raw.length - offset, position + offset);
          reject(bytesWritten > 0, "scheduler publication made no progress"); offset += bytesWritten;
        }
        await file.sync();
        this.assertPath();
        const after = await lstat(this.registeredPath);
        reject(after.isFile() && !after.isSymbolicLink() && after.nlink === 1 && after.dev === pinned.dev && after.ino === pinned.ino,
          "scheduler replaced during publication");
        // Only our own submit/claim under the same lock can extend the
        // verified prefix. Never exempt the submitting request or active peers.
        if (parallelReplay && current.state && isTask3ScheduledWork(dispatch)) {
          expected = { bytes: current.bytes + bytes, stamp: fileStamp(after), parentIdentity: current.parentIdentity,
            completed: completedOtherWork(current.state, dispatch.requestId) };
        }
      } finally { await file.close(); }
      if (expected) {
        // Windows may publish final write times only after closing the handle.
        const closed = await lstat(this.registeredPath);
        reject(closed.isFile() && closed.nlink === 1 && closed.dev === expected.stamp?.dev && closed.ino === expected.stamp.ino,
          "scheduler replaced on close");
        expected.stamp = fileStamp(closed);
      }
      const saved = await this.readChecked(undefined, parallelReplay, false, this.journal, expected);
      reject(saved.bytes === current.bytes + bytes && saved.parentIdentity === current.parentIdentity &&
        (!expected || saved.stamp?.dev === expected.stamp?.dev && saved.stamp?.ino === expected.stamp?.ino),
        "scheduler publication differs from committed intent");
      return saved;
    }
    const file = await open(this.registeredPath, "a");
    try { this.assertPath(); await file.writeFile(bytes, "utf8"); await file.sync(); this.assertPath(); }
    finally { await file.close(); }
  }

  async append(event: SchedulerEvent, validate?: (current: {state:SchedulerSnapshot|null;events:SchedulerEvent[]}) => Promise<boolean>): Promise<SchedulerSnapshot> {
    const pinned = structuredClone(event);
    const v2Work = (pinned.action.type === "submit" || pinned.action.type === "close_unsubmitted") &&
      isVersionedWork(pinned.action.work);
    const task3Work = pinned.action.type === "submit" && isTask3ScheduledWork(pinned.action.work);
    const task3Event = hasTask3EventMarker(pinned) || task3Work;
    if (task3Event) reject(Boolean(this.journal && this.hasTask3Verifier),
      "Task3 scheduler append requires its original verifier and journal");
    else reject((!hasVersionedEventMarker(pinned) && !v2Work) || this.versionedTasks,
      "V2 scheduler writer requires versionedTasks:true");
    reject(pinned.action.type !== "claim" && pinned.action.type !== "start_worker", "use atomic claim methods for dispatch");
    let changed = false;
    const result = await this.withLock(async () => {
      const current = await this.readChecked();
      const old = current.events.find((item) => item.key === pinned.key);
      if (old) {
        if (hasTask3EventMarker(old) || hasTask3EventMarker(pinned)) {
          validateEventEnvelope(pinned, current.state);
          reject(hasTask3EventMarker(old) && hasTask3EventMarker(pinned) && matchingTask3Binding(
            (old as Task3SchedulerEvent).taskBinding, (pinned as Task3SchedulerEvent).taskBinding),
          "Task3 idempotency binding mismatch");
        } else if (hasVersionedEventMarker(old) || hasVersionedEventMarker(pinned)) {
          validateEventEnvelope(pinned, current.state);
          reject(hasVersionedEventMarker(old) && hasVersionedEventMarker(pinned) && matchingTaskBinding(
            validateTaskBinding((old as VersionedSchedulerEvent).taskBinding),
            validateTaskBinding((pinned as VersionedSchedulerEvent).taskBinding)), "idempotency binding mismatch");
        }
        reject(same(old.action, pinned.action), "idempotency key reused for different action");
        return current.state!;
      }
      if(validate)reject(await validate(structuredClone({state:current.state,events:current.events})), "current scheduler evidence changed");
      const next = reduceScheduler(current.state, pinned);
      await this.checkTask3(pinned, this.captureTask3Context(pinned, current.state));
      await this.checkRevision(pinned, current.state);
      await this.checkCorrectionRestore(pinned, current.state);
      await this.write(pinned, current);
      changed = true;
      return next;
    });
    if (changed) notifySchedulerChanges(this.registeredPath);
    return result;
  }

  /** Append capacity changes; never rewrite historical configuration or an active claim. */
  async ensureSubscriptionConfiguration(capacity?: SchedulerCapacity): Promise<SchedulerSnapshot> {
    const explicit = capacity === undefined ? undefined : parseSchedulerCapacity(structuredClone(capacity));
    let changed = false;
    const result = await this.withLock(async () => {
      const current = await this.readChecked();
      if (current.state) {
        if (subscriptionConfigurationMatches(current.state, explicit)) return current.state;
        const desired = explicit ?? { maxConcurrent: current.state.maxConcurrent,
          ...(current.state.roleLimits ?? { planners: 1, workers: 2 }) };
        const event: SchedulerEvent = { key: `subscription:capacity:${randomUUID()}`, at: new Date().toISOString(),
          action: { type: "set_capacity", capacity: desired,
            sourceRef: explicit ? "server:trusted-task-catalog-capacity" : "server:role-limits-migration/1" } };
        const next = reduceScheduler(current.state, event);
        await this.write(event, current);
        changed = true;
        return next;
      }
      const desired = explicit ?? DEFAULT_SUBSCRIPTION_CAPACITY;
      const event: SchedulerEvent = { key: "subscription:configure", at: new Date().toISOString(),
        action: { type: "configure", maxConcurrent: desired.maxConcurrent, budgetUsd: 0,
          roleLimits: { planners: desired.planners, workers: desired.workers } } };
      const next = reduceScheduler(null, event);
      await this.write(event, current);
      changed = true;
      return next;
    });
    if (changed) notifySchedulerChanges(this.registeredPath);
    return result;
  }

  async claim(workId: string, key: string = randomUUID()): Promise<ScheduledEntry> {
    const entry = await this.tryClaim(workId, key);
    reject(entry !== null, "work not eligible for a slot");
    return entry;
  }

  /** Keep the writer lock across submission and claim. Each publication still
   * has its own journal intent, fsync, byte check and journal audit. A
   * capacity miss leaves the verified submission queued for the next attempt. */
  async submitAndTryClaimTask3(work: Task3ScheduledWork, prepareAnchor: () => Promise<void>) {
    const pinned = structuredClone(work);
    validateTask3ScheduledWork(pinned);
    reject(Boolean(this.journal && this.hasTask3Verifier), "Task3 requires its original verifier and journal");
    let submitted = false;
    try {
      const result = await this.withLock(async () => {
        let current = await capacityTrace.measure("task3-capacity-read", () => this.readForTask3(pinned.requestId));
        reject(current.state !== null && current.state.budgetUsd === 0 && !!current.state.roleLimits,
          "trusted shared subscription scheduler not configured");
        const old = current.state.entries.find(entry => entry.work.id === pinned.id);
        reject(!old || isDeepStrictEqual(old.work, pinned) && old.status === "queued", "retained shared claim is status-only");
        await prepareAnchor();
        if (!old) {
          const key = "task3-submit-" + pinned.id;
          reject(!current.events.some(item => item.key === key), "Task3 submit key already used");
          const event = task3SchedulerEvent(pinned, key, new Date().toISOString(), { type: "submit", work: pinned });
          reduceScheduler(current.state, event);
          await this.checkTask3(event, this.captureTask3Context(event, current.state));
          const saved = await capacityTrace.measure("task3-capacity-submit", () => this.write(event, current, true));
          reject(saved !== undefined, "Task3 submission readback missing");
          submitted = true;
          current = saved;
        }
        return this.claimChecked(current, pinned.id, "task3-claim-" + pinned.id, true);
      });
      if (result) submitted = true;
      return result;
    } finally {
      if (submitted) notifySchedulerChanges(this.registeredPath);
    }
  }

  /** A capacity miss is known before dispatch; corrupt logs and reused keys still throw. */
  async tryClaim(workId: string, key: string = randomUUID()): Promise<ScheduledEntry | null> {
    const result = await this.withLock(async () => this.claimChecked(await this.readChecked(), workId, key, false));
    if (result) notifySchedulerChanges(this.registeredPath);
    return result;
  }

  private async claimChecked(current: SchedulerRead, workId: string, key: string, parallelReplay: boolean) {
    reject(current.state !== null, "scheduler not configured");
    reject(!current.events.some((item) => item.key === key),
      "claim key already used; inspect the existing dispatch");
    const entry = current.state.entries.find((item) => item.work.id === workId);
    reject(Boolean(entry), "work not registered");
    reject(entry!.status === "queued", "work is not queued; inspect the existing dispatch");
    if (isTask3ScheduledWork(entry!.work)) reject(Boolean(this.journal && this.hasTask3Verifier),
      "Task3 atomic claim requires its original verifier and journal");
    if (isVersionedWork(entry!.work)) reject(this.versionedTasks,
      "V2 scheduler writer requires versionedTasks:true");
    if (!schedulerWorkEligible(current.state, entry!)) return null;
    const event = eventForWork(entry!.work, key, new Date().toISOString(), { type: "claim", workId });
    const next = reduceScheduler(current.state, event);
    await this.checkTask3(event, this.captureTask3Context(event, current.state));
    const saved = await this.write(event, current, parallelReplay);
    const issued = next.entries.find(entry => entry.work.id === workId)!;
    if (parallelReplay && saved?.state && isTask3ScheduledWork(issued.work)) {
      const completed = completedOtherWork(saved.state, issued.work.requestId);
      const {bytes, stamp, parentIdentity} = saved;
      this.runningTask3.set(issued, {bytes, stamp, parentIdentity, workId, key, completed});
    }
    return issued;
  }

  async tryStartWorker(workId: string, key: string): Promise<ScheduledEntry | null> {
    let changed = false;
    const result = await this.withLock(async () => {
      const current = await this.readChecked();
      reject(current.state !== null, "scheduler not configured");
      reject(!current.events.some(item => item.key === key), "worker claim key already used; inspect the existing dispatch");
      const entry = current.state.entries.find(item => item.work.id === workId);
      reject(Boolean(entry) && entry!.status === "running" && entry!.phase === "waiting_for_worker",
        "worker must be waiting in a running pipeline");
      if (!schedulerWorkerEligible(current.state, entry!)) return null;
      const event: SchedulerEvent = { key, at: new Date().toISOString(), action: { type: "start_worker", workId } };
      const versioned = isVersionedWork(entry!.work);
      const dispatchEvent = versioned
        ? versionedTaskSchedulerEvent(entry!.work as VersionedScheduledWork, key, event.at, event.action)
        : event;
      const next = reduceScheduler(current.state, dispatchEvent);
      await this.write(dispatchEvent, current);
      changed = true;
      return next.entries.find(item => item.work.id === workId)!;
    });
    if (changed) notifySchedulerChanges(this.registeredPath);
    return result;
  }

  async startNext(key: string = randomUUID()): Promise<ScheduledEntry | null> {
    let changed = false;
    const result = await this.withLock(async () => {
      const current = await this.readChecked();
      reject(current.state !== null, "scheduler not configured");
      reject(!current.events.some((item) => item.key === key),
        "claim key already used; inspect the existing dispatch");
      // Correction restores are native, explicitly authorized operations. A
      // generic pump must never auto-dispatch one as a model/Task attempt;
      // their executor claims the exact ID through tryClaim/claim.
      const candidate = current.state!.entries.find((entry) =>
        !isTask3ScheduledWork(entry.work) && !isVersionedTaskCorrectionRestoreWork(entry.work) &&
        schedulerWorkEligible(current.state!, entry));
      if (!candidate) return null;
      if (isVersionedWork(candidate.work)) reject(this.versionedTasks,
        "V2 scheduler writer requires versionedTasks:true");
      const event = eventForWork(candidate.work, key, new Date().toISOString(),
        { type: "claim", workId: candidate.work.id });
      reduceScheduler(current.state, event);
      await this.write(event, current);
      changed = true;
      return { ...candidate, status: "running" as const, claimKey: key };
    });
    if (changed) notifySchedulerChanges(this.registeredPath);
    return result;
  }
}

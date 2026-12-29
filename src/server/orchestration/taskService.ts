// A trusted local catalog connects Task Contract execution to the web UI.
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { FileScheduler, parseSchedulerCapacity, schedulerCapacityUsage, schedulerWorkEligible,
  type ScheduledPhase, type SchedulerSnapshot, type Task3SchedulerParticipants } from "./scheduler.ts";
import { Task3StepScheduler } from "./task3StepScheduling.ts";
import type { Task3ExecutionAuthority } from "./task3ExecutionAuthority.ts";
import { correctionRestoreSchedulerVerifier } from "./taskCorrectionRestoreStore.ts";
import { guardMasterAdmission, scheduledMasterTurns, type MasterTurnAdmission } from "./masterTurnAdmission.ts";
import { MasterConversationAuthority } from "./masterConversations.ts";
import type { ConfigurationAdmission } from "./projectConfiguration.ts";
import { ExecutionSchedulingGate, EXECUTION_SCHEDULING_HELD_NOTE, type ExecutionScheduling } from "./executionScheduling.ts";
import { FileTaskLedger, type TaskEvent, type TaskSnapshot } from "./singleTask.ts";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { assertVaultRunOutputPaths, assertVaultWorkerContract, canonicalVaultRunRegistration, parseVaultRunConfig, type VaultRunConfig } from "./vaultRunConfig.ts";
import { executeVaultRun, prepareVaultRun, submitVaultRun, verifyVaultRun, type PreparedVaultRun, type TaskOperationApproval } from "./vaultTaskExecution.ts";
import { captureTaskReview, taskReviewCheckoutFingerprint, verifyTaskReviewCheckout, type TaskReviewManifest } from "./taskReviewArtifact.ts";
import { captureReadOnlyTaskReview, loadReadOnlyTaskReview, readOnlyTaskReviewPresentation,
  verifyReadOnlyTaskReview, type ReadOnlyTaskReviewManifest } from "./readOnlyTaskReview.ts";
import { ReviewDecisionBusyError, MAX_ARTIFACT_CORRECTIONS, type LocalReviewService, type TaskFeedbackPage } from "./reviewService.ts";
import { setTimeout as wait } from "node:timers/promises";
import type { TaskAdmissionGuard } from "./scheduledVaultRun.ts";
import { loadVaultTaskContract } from "./vaultTaskContract.ts";
import { assertVerificationCoverage } from "./vaultRunConfig.ts";
import type { IntegrationSource } from "./taskIntegration.ts";
import { readTaskRevision, replayRevisionReview, revisionMatchesTask, taskManifestName,
  taskRevisionHash, writeTaskRevisionPointer, type PinnedTaskRevision, type TaskRevisionJournal } from "./taskRevision.ts";
import { TaskResultStore, TaskResultSourceChangedError, type TaskResultContext, type TaskResultSource } from "./taskResults.ts";
import type { TaskResultNotice, TaskResultSummary } from "../../shared/taskResults.ts";
import { loadApprovedTaskOrigin } from "./approvedTaskPlan.ts";
import type { MasterOrigin } from "../../shared/conversations.ts";
import { readMasterTurnOrigin } from "./masterTurnRecords.ts";
import { inspectTaskExecutionOwner, TaskExecutionOwner } from "./taskExecutionOwner.ts";
import { LocalTaskReconciliation, type InspectTaskProvider, type TaskReconciliationView } from "./taskReconciliation.ts";
import { StartupTrace } from "../startupTrace.ts";
import { RuntimeJournalInventory } from "./runtimeJournalInventory.ts";
import { TaskPreflightRecovery, withTaskPreflightLock, type PreflightRecoveryView } from "./taskPreflightRecovery.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import type { ReadOnlyPolicySource } from "./policyService.ts";
import type { TaskWorkerProfileSelection } from "./taskProfileSelection.ts";
import { VersionedTaskService, type VersionedTaskRunView, type VersionedTaskServiceParticipant } from "./versionedTaskService.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import type { TaskRevisionPublicationRepairPage } from "../../shared/taskRevisionPublicationRepairs.ts";
import type { TaskOwnerRecoveryPreview, TaskOwnerRecoveryResult } from "../../shared/taskOwnerRecovery.ts";
import type { TaskApplicationPreview } from "../../shared/taskApplication.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
type RegisteredTaskReview = TaskReviewManifest | ReadOnlyTaskReviewManifest;
function inside(root: string, path: string): boolean {
  const rel = relative(root.toLowerCase(), path.toLowerCase());
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
async function localDestination(raw: string, directory: boolean): Promise<string> {
  if (!isAbsolute(raw)) throw new Error("Task catalog paths must be absolute");
  const path = resolve(raw);
  try {
    const entry = await lstat(path);
    if (entry.isSymbolicLink() || (directory ? !entry.isDirectory() : !entry.isFile()))
      throw new Error("Task catalog destination has an unsafe type");
    return realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(await realpath(dirname(path)), basename(path));
  }
}
async function readJson(path: string): Promise<unknown | null> {
  try {
    const entry = await lstat(path);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size > 2_000_000) throw new Error("Task state file invalid");
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
async function writeNew(path: string, value: unknown): Promise<void> {
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(JSON.stringify(value) + "\n"); await file.sync(); } finally { await file.close(); }
}
interface CatalogRun { title: string; config: VaultRunConfig; configSha256: string;
  snapshotSha256: string; contract: Record<string, unknown> }
export type TaskRequestOrigin = { kind: "browser" } | { kind: "master"; masterId: string;
  threadId: string; turnId: string; callId: string };
interface StartRequest { runId: string; requestId: string; configSha256: string; at: string;
  requestedBy?: TaskRequestOrigin }
function checkedOrigin(value: TaskRequestOrigin): TaskRequestOrigin {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Task request origin invalid");
  if (value.kind === "browser" && Object.keys(value).length === 1) return { kind: "browser" };
  if (value.kind === "master" && Object.keys(value).length === 5 &&
      [value.masterId, value.threadId, value.turnId, value.callId].every(id => typeof id === "string" &&
        id.length > 0 && id.length <= 200 && !/[\r\n\0]/.test(id))) return {
          kind: "master", masterId: value.masterId, threadId: value.threadId, turnId: value.turnId, callId: value.callId };
  throw new Error("Task request origin invalid");
}
export interface LegacyTaskRunView {
  id: string; title: string; configSha256: string; project: string; objective: string;
  taskId: string; version: number; baseSha: string; checkout: string;
  acceptance: string[]; allowedPaths: string[]; verification: string[];
  outOfScope: string[]; invariants: string[];
  astra: VaultRunConfig["astra"]; sol: VaultRunConfig["sol"];
  taskMode?:"read_only_research"; luna?:VaultRunConfig["luna"];
  lunaPolicy?: "approved-policy/1";
  workerProfileSelection?: TaskWorkerProfileSelection;
  status: string; canStart: boolean; canStop: boolean; live: boolean;
  startHoldReason?: string;
  executionPhase: ScheduledPhase | null;
  stopRequested: boolean; error: string | null; verificationOutcome: string | null;
  acceptedBy: string | null; attempts: Array<{ role: string; model: string;
    state: string; usage: TaskSnapshot["attempts"][number]["usage"] }>;
  reviewId: string | null;
  approvals: Array<TaskOperationApproval & { approvalSha256: string; canDecide: boolean }>;
  resultRevisionCount: number;
  canInspectPreflight?: boolean;
  preflightClosed?: boolean;
  preflightCloseHeld?: boolean;
  requestedBy?: TaskRequestOrigin;
  resultNotificationError?: string;
  canCorrectModel?: boolean;
}
export type TaskRunView = LegacyTaskRunView | VersionedTaskRunView;
interface Runtime {
  prepare: typeof prepareVaultRun;
  submit: typeof submitVaultRun;
  execute: typeof executeVaultRun;
  prepareRevision?: (config: VaultRunConfig, state: TaskSnapshot) => Promise<PreparedVaultRun>;
  inspectProvider?: InspectTaskProvider;
}
/** Fixed server registration after explicit baseline; never read from a Task or browser payload. */
export interface TaskServiceStorageOptions { storage?: "indexed";preflightClosure?:"close_unsubmitted/1";
  /** Trusted host can open history without pumping saved execution requests. */
  holdExecutionScheduling?:boolean;
  /** Trusted host owns fresh startup recovery after the V2 Review guard is installed. */
  initialResultRecovery?: "host";
  /** Trusted complete V2 participant, absent in production until all gates pass. */
  versionedTasks?: VersionedTaskServiceParticipant;
  startupTrace?: StartupTrace;
  /** Host-owned startup admission on this service's actual registered scheduler. */
  inspectIndexedStartup?: (scheduler: FileScheduler, inspect: (state: SchedulerSnapshot | null) => void) => Promise<void>;
  task3History?: Task3SchedulerParticipants }
export function preflightClosureForStartup(value:string|undefined):Pick<TaskServiceStorageOptions,"preflightClosure">{
  if(value===undefined||value==="")return {};
  if(value!=="close_unsubmitted/1")throw Error("Preflight closure activation invalid");
  return {preflightClosure:value};
}
export interface TaskStorageRegistration { root: string; turnRoot: string; schedulerPath: string }

export class LocalTaskService {
  private versioned: VersionedTaskService | null = null;
  private registering: Promise<void> = Promise.resolve();
  /** Read-only registration for the authenticated maintenance console, including
   * when normal open is held. The catalog is trusted server input, never HTTP. */
  static async inspectStorageRegistration(raw: unknown): Promise<TaskStorageRegistration> {
    const frozen: unknown = structuredClone(raw);
    if (!frozen || typeof frozen !== "object" || Array.isArray(frozen)) throw Error("Task catalog invalid");
    const row = frozen as Record<string, unknown>;
    if (typeof row.stateRoot !== "string" || !Array.isArray(row.runs) || row.runs.length > 100) throw Error("Task catalog roots/runs invalid");
    const stateRoot = await localDestination(row.stateRoot, true);
    let schedulerPath = row.schedulerPath === undefined ? null : await localDestination(String(row.schedulerPath), false);
    for (const entry of row.runs) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw Error("Task catalog run invalid");
      const config = await canonicalVaultRunRegistration(parseVaultRunConfig((entry as Record<string, unknown>).config));
      await assertVaultRunOutputPaths(config);
      if (inside(config.checkout, stateRoot) || inside(config.vault, stateRoot)) throw Error("Task state must be outside checkout and Vault");
      if (schedulerPath && schedulerPath.toLowerCase() !== config.schedulerPath.toLowerCase()) throw Error("All catalog runs must share the registered scheduler");
      schedulerPath = config.schedulerPath;
    }
    if (!schedulerPath) throw Error("Task catalog requires a shared scheduler path");
    return Object.freeze({ root: join(stateRoot, "master-conversations"), turnRoot: join(stateRoot, "master-turns"), schedulerPath });
  }
  private configurationAdmission:ConfigurationAdmission=operation=>operation();
  private readonly schedulingGate = new ExecutionSchedulingGate(() => this.versioned?.holdExecutionScheduling());
  bindConfigurationAdmission(admission:ConfigurationAdmission,release?:ExecutionScheduling){
    this.configurationAdmission=admission;this.schedulingGate.bind(release??(operation=>operation()));
    this.versioned?.bindExecutionScheduling(operation=>this.schedulingGate.schedule(operation));
  }
  private wake():void{this.schedulingGate.schedule(()=>{void this.pump().catch(()=>{});});}
  private readonly admissionGuards=new Map<string,TaskAdmissionGuard>();
  bindAdmissionGuard(id:string,guard:TaskAdmissionGuard):void{this.registered(id);this.admissionGuards.set(id,guard)}
  private readonly startChecks = new Map<string, () => Promise<string | null>>();
  private readonly prepared = new Map<string, PreparedVaultRun>();
  private readonly active = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  private readonly starts = new Map<string, Promise<TaskRunView>>();
  private pumping = false;
  private pumpFinished: Promise<void> = Promise.resolve();
  private pumpAgain = false;
  private closing = false;
  private reviews: LocalReviewService | null = null;
  private reviewConnection: Promise<void> = Promise.resolve();
  private knowledgeProofDirectory?: string;
  private approvedResearchPolicy?: ReadOnlyPolicySource;
  private readonly manifests = new Map<string, RegisteredTaskReview>();
  private readonly reviewSyncs = new Map<string, Promise<void>>();
  private readonly manifestLoads = new Map<string, Promise<RegisteredTaskReview | null>>();
  private readonly revisions = new Map<string, { fingerprint: string; promise: Promise<TaskRunView> }>();
  private readonly approvals = new Map<string, Map<string, { approval: TaskOperationApproval;
    decide: (allow: boolean, approvalRef: string, at: string, requestId: string) => Promise<void> }>>();
  private resultListener: ((results: TaskResultSummary[]) => void) | null = null;
  private detachReviewResults: (()=>void) | null = null;
  private readonly settlements = new Set<Promise<void>>();
  private resultRecovery:Promise<void>|null=null;
  private resultPublicationFailureGeneration = 0;
  private recoveredResultFailureGeneration = -1;
  private constructor(private readonly root: string, private readonly runs: CatalogRun[],
    private readonly scheduler: FileScheduler, private readonly runtime: Runtime,
    private readonly operationProofs: HumanReviewProofStore, private readonly resultStore: TaskResultStore,
    private readonly reconciliation: LocalTaskReconciliation, private readonly indexedRuntime: boolean,
    private readonly runtimeInventory: RuntimeJournalInventory | null, private readonly preflightRecovery: TaskPreflightRecovery,
    private readonly preflightClosureEnabled:boolean) {
    resultStore.subscribe(results => this.resultListener?.(results.filter(n =>
      runs.some(run => run.config.runId === n.runId && run.configSha256 === n.configSha256) || this.versioned?.matches(n.runId, n.configSha256))));
  }

  static async open(raw: unknown, runtime: Runtime = { prepare: prepareVaultRun,
    submit: submitVaultRun, execute: executeVaultRun }, options: TaskServiceStorageOptions = {}): Promise<LocalTaskService> {
    const storage = options.storage;
    if (storage !== undefined && storage !== "indexed") throw new Error("Task storage registration invalid");
    if (options.inspectIndexedStartup && (storage !== "indexed" || !options.versionedTasks))
      throw new Error("Shared startup inspection requires indexed V2 Tasks");
    if (options.initialResultRecovery !== undefined && (options.initialResultRecovery !== "host" || !options.versionedTasks?.reviews))
      throw new Error("Host result recovery requires the fixed V2 Review participant");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Task catalog invalid");
    const row = raw as Record<string, unknown>;
    const capacity = row.capacity === undefined ? undefined : parseSchedulerCapacity(row.capacity);
    if (typeof row.stateRoot !== "string" || !Array.isArray(row.runs) ||
        row.runs.length > 100) throw new Error("Task catalog roots/runs invalid");
    const root = await localDestination(row.stateRoot, true);
    if (options.versionedTasks) VersionedTaskService.assertParticipant(options.versionedTasks);
    else {
      try { if ((await readdir(join(root, "versioned-tasks"))).length) throw Error("Versioned Task service participant required for saved registrations"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    const runs: CatalogRun[] = [];
    let schedulerPath: string | null = row.schedulerPath === undefined ? null :
      await localDestination(String(row.schedulerPath), false);
    for (const entry of row.runs) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("Task catalog run invalid");
      const item = entry as Record<string, unknown>;
      if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 200) throw new Error("Task title invalid");
      const config = await canonicalVaultRunRegistration(parseVaultRunConfig(item.config));
      await assertVaultRunOutputPaths(config);
      if (schedulerPath && schedulerPath.toLowerCase() !== config.schedulerPath.toLowerCase())
        throw new Error("All catalog runs must share one scheduler");
      schedulerPath = config.schedulerPath;
      if (inside(config.checkout, root) || inside(config.vault, root)) throw new Error("Task state must be outside checkout and Vault");
      const snapshot = await readJson(config.snapshot);
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("Task snapshot invalid");
      const contract = snapshot as Record<string, unknown>;
      if (contract.schemaVersion !== "negi-task-contract/1" || typeof contract.objective !== "string" ||
          typeof contract.project !== "string" || typeof contract.vaultId !== "string" ||
          !Number.isSafeInteger(contract.version) || typeof contract.baseSha !== "string" ||
          !Array.isArray(contract.acceptance) || !Array.isArray(contract.verification)) throw new Error("Task snapshot metadata invalid");
      assertVaultWorkerContract(config,contract);
      const snapshotSha256 = hash(await readFile(config.snapshot));
      runs.push({ title: item.title, config, contract, snapshotSha256,
        configSha256: hash(JSON.stringify({ config, snapshotSha256 })) });
    }
    if (new Set(runs.map((run) => run.config.runId)).size !== runs.length) throw new Error("Task run IDs repeated");
    for (const run of runs) for (const other of runs) {
      if (inside(other.config.checkout, run.config.outputDir) || inside(other.config.checkout, run.config.schedulerPath) ||
          inside(other.config.checkout, run.config.snapshot) || inside(other.config.checkout, root) ||
          inside(other.config.vault, run.config.outputDir) || inside(other.config.vault, run.config.schedulerPath) ||
          (run !== other && (inside(run.config.outputDir, other.config.outputDir) || inside(other.config.outputDir, run.config.outputDir))))
        throw new Error("Task catalog state must be outside every checkout and Vault, with distinct run outputs");
    }
    if (!schedulerPath) throw new Error("Task catalog requires a shared scheduler path");
    const inventory = storage === "indexed" ? new RuntimeJournalInventory({ root: join(root, "master-conversations"),
      turnRoot: join(root, "master-turns"), schedulerPath }) : null;
    const scheduler = new FileScheduler(schedulerPath, { ...options.task3History, ...(inventory ? { journal: inventory.schedulerJournal() } : {}),
      ...(options.versionedTasks ? { versionedTasks: true as const,
        verifyResultRevision: options.versionedTasks.revisionReader?.verifyScheduler,
        verifyRevisionCandidateAbandon: options.versionedTasks.revisionReader?.verifySchedulerCandidateAbandon,
        verifyCorrectionRestore: correctionRestoreSchedulerVerifier(options.versionedTasks.proofs) } : {}) });
    // Check the fixed registration before creating any Task proof/result state.
    // Missing/partial indexed storage is a hold, never an implicit bootstrap.
    const trace = options.startupTrace ?? new StartupTrace(false);
    const inspectStartup = options.inspectIndexedStartup;
    let capacityMatches = false;
    if (inventory) {
      const inspect = async () => {
        if ((await trace.measure("tasks-runtime-audit", () => inventory.audit())).state !== "clean") throw new Error("Task runtime storage requires reconciliation");
        return inspectStartup ? scheduler.inspectStartupSubscription(capacity, read => inspectStartup(scheduler, read)) : false;
      };
      capacityMatches = inspectStartup ? await inventory.withStartupInspection(inspect) : await inspect();
    } else await scheduler.assertStorageCompatible();
    await mkdir(root, { recursive: true });
    const operationProofs = await HumanReviewProofStore.open(join(root, "operation-proofs"));
    if (!capacityMatches) await trace.measure("tasks-capacity-init", () => scheduler.ensureSubscriptionConfiguration(capacity));
    const results = await TaskResultStore.open(join(root, "task-results"));
    const reconciliation=await LocalTaskReconciliation.open(join(root,"reconciliation-proofs"),runtime.inspectProvider);
    if(options.preflightClosure!==undefined&&options.preflightClosure!=="close_unsubmitted/1")throw Error("Preflight closure activation invalid");
    const service = new LocalTaskService(root, runs, scheduler, runtime, operationProofs, results,reconciliation,inventory !== null,inventory,
      await TaskPreflightRecovery.open(root),options.preflightClosure==="close_unsubmitted/1");
    if(options.holdExecutionScheduling)service.schedulingGate.hold();
    if (options.versionedTasks) {
      // Install the native facade and its source/storage guards before review
      // recovery can publish a result or restored queued work can run.
      const { reviews, ...participant } = options.versionedTasks;
      service.versioned = await trace.measure("tasks-recovery", () => VersionedTaskService.open(root, scheduler, participant,
        (config, existing) => service.validateVersionedRegistration(config, existing), () => service.wake(),
        id => service.publishResult(id), true, options.initialResultRecovery !== "host"));
      if(options.holdExecutionScheduling)service.versioned.holdExecutionScheduling();
      if (reviews) {
        try { await service.connectReviews(reviews); }
        catch (error) { await service.close(); throw error; }
      }
      service.wake();
    }
    return service;
  }
  /** Internal services share this exact writer, including its fixed runtime journal. */
  registeredScheduler(path: string): FileScheduler {
    if (!isAbsolute(path) || resolve(path) !== this.scheduler.path) throw new Error("Service scheduler differs from the Task registration");
    return this.scheduler;
  }
  list(): Array<{ id: string; title: string }> { return [...this.runs.map((run) => ({ id: run.config.runId, title: run.title })), ...(this.versioned?.list() ?? [])]; }
  async requestOrigin(id: string): Promise<TaskRequestOrigin | null> {
    if (this.versioned?.has(id)) return this.versioned.requestOrigin(id);
    const request = await this.request(this.registered(id));
    return request?.requestedBy ? checkedOrigin(request.requestedBy) : null;
  }
  /** Navigation data from the installed V2 Review projection. This performs no
   * Review capture, recovery, decision catch-up or correction dispatch, and is
   * not authority to start a correction; the correction endpoint revalidates. */
  async modelCorrectionEligibility(id: string): Promise<Readonly<{ runId: string; reviewId: string }> | null> {
    const versioned = this.versioned;
    if (!versioned?.has(id) || !this.reviews) return null;
    const view = await versioned.resultSnapshot(id);
    if (view.id !== id || view.status !== "quality_issue" || view.acceptedBy !== null ||
        view.canCorrectModel !== true || !view.reviewId) return null;
    // The no-write Task projection deliberately skips human-decision catch-up.
    // Read the current Review too so a newer acceptance cannot expose a link.
    const review = await this.reviews.snapshot(view.reviewId, { includeRelations: false, includeFeedback: false });
    if (review.id !== view.reviewId || review.runId !== id || review.status !== "awaiting_review" ||
        !review.qualityIssue || review.artifactChanged || !review.integrityError) return null;
    return Object.freeze({ runId: view.id, reviewId: view.reviewId });
  }
  originEvidence(origin: MasterOrigin) {
    return readMasterTurnOrigin(join(this.root, "master-turns"), this.scheduler, origin);
  }
  subscribeResults(listener: (results: TaskResultSummary[]) => void): void { this.resultListener = listener; }
  async resultNotifications(): Promise<TaskResultSummary[]> {
    await this.recoverResultNotifications();
    return this.resultNotificationSnapshot();
  }
  /** One-time startup hydration after fresh recovery. Failed publications since
   * that scan require another recovery; this state grants no execution authority. */
  async resultNotificationsAfterRecovery(): Promise<TaskResultSummary[]> {
    for (;;) {
      if (this.recoveredResultFailureGeneration !== this.resultPublicationFailureGeneration) await this.recoverResultNotifications();
      const results = await this.resultNotificationSnapshot();
      if (this.recoveredResultFailureGeneration === this.resultPublicationFailureGeneration) return results;
    }
  }
  /** Persisted notification history for browser restoration. Reconnecting a
   * browser must not republish every Task under the shared runtime writer.
   * This projection grants no current Task/review/dispatch permission. Startup
   * and conversation preparation retain fresh source reconciliation. */
  async resultNotificationSnapshot(): Promise<TaskResultSummary[]> {
    const read = async () => (await this.resultStore.list()).filter(n => this.runs.some(run =>
      run.config.runId === n.runId && run.configSha256 === n.configSha256) || this.versioned?.matches(n.runId, n.configSha256))
      .reverse().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return this.runtimeInventory ? this.runtimeInventory.withStorage(read) : read();
  }
  /** Only the originating conversation may read version-bound review comments. */
  async readTaskFeedback(id: string, caller: Extract<TaskRequestOrigin, { kind: "master" }>, offset = 0,
    feedbackSha256?: string, textOffset = 0): Promise<TaskFeedbackPage> {
    return this.withResultSource(async () => {
      const view = await this.resultReviewForOrigin(id, caller);
      const page = await this.reviews!.feedbackPage(view.reviewId!, offset, feedbackSha256, textOffset);
      if (page.runId !== id) throw Error("Task feedback identity differs");
      return page;
    });
  }
  /** The fixed result can be read before planning a correction, without editing
   * a checkout or treating the planner's text as a human review decision. */
  async readTaskResult(id: string, caller: Extract<TaskRequestOrigin, { kind: "master" }>, textOffset = 0,
    sourceSha256?: string) {
    return this.withResultSource(async () => {
      const view = await this.resultReviewForOrigin(id, caller, false);
      const page = await this.reviews!.artifactPage(view.reviewId!, textOffset, sourceSha256);
      if (page.runId !== id) throw Error("Task result identity differs");
      return { ...page, configSha256: view.configSha256 };
    });
  }
  private async resultReviewForOrigin(id: string, caller: Extract<TaskRequestOrigin, { kind: "master" }>, synchronizeReview = true) {
    const recipient = this.versioned?.has(id) ? await this.versioned.resultRecipient(id) : await (async () => {
      const run = this.registered(id), request = await this.request(run);
      return request?.requestedBy?.kind === "master" ? request.requestedBy :
        request?.requestedBy?.kind === "browser" ? await loadApprovedTaskOrigin(run.config) : null;
    })();
    if (!recipient || recipient.masterId !== caller.masterId || recipient.threadId !== caller.threadId)
      throw Error("Result belongs to a different result recipient");
    const view = synchronizeReview ? await this.snapshot(id) : this.versioned?.has(id)
      ? await this.versioned.resultSnapshot(id) : await this.snapshotOnce(id, false);
    if (!this.reviews || !view.reviewId || view.live || view.status === "needs_reconciliation" ||
      "completionPending" in view && view.completionPending)
      throw Error("Pinned Task result unavailable");
    return view;
  }
  private async resultSource(id: string): Promise<TaskResultSource | null> {
    if (this.versioned?.has(id)) return this.versioned.resultSource(id);
    const run = this.registered(id), request = await this.request(run), view = await this.snapshot(id);
    if (!request || view.live || ["not_started", "queued", "planning", "ready_for_worker", "working", "verifying"].includes(view.status)) return null;
    const ledger = (await this.ledger(run).read()).state;
    if(run.config.taskMode==="read_only_research"&&ledger?.verification?.outcome==="passed"&&!view.reviewId)return null;
    const entry = (await this.scheduler.read()).state?.entries.find(e => e.work.id === id) ?? null;
    const feedback = view.reviewId && this.reviews ? await this.reviews.feedbackSource(view.reviewId) : null;
    const core = { runId: view.id, title: view.title.replace(/[\r\n\0]/g, " "), project: view.project,
      taskId: view.taskId, version: view.version, configSha256: view.configSha256,
      status: view.status, verificationOutcome: view.verificationOutcome, acceptedBy: view.acceptedBy,
      reviewId: view.reviewId, reason: view.status === "quality_issue" ? "現在版への訂正指摘があります。negi_read_task_feedbackで分類・対象版・原文を確認してください。" :
        view.error ? "詳細な状態をTask画面で確認してください。" : feedback?.feedback.length
        ? "成果の版に結び付いたコメントがあります。negi_read_task_feedbackで分類・対象版・原文を確認してください。" : null,
      origin: request.requestedBy ?? { kind: "browser" as const },
      ...(request.requestedBy?.kind === "browser" && run.config.approvedPlan ? { createdBy: await loadApprovedTaskOrigin(run.config) } : {}) };
    return { core, sourceSha256: hash(JSON.stringify({ core, requestId: request.requestId, ledger, entry,
      ...(feedback?.feedback.length ? { feedbackSha256: feedback.feedbackSha256 } : {}) })),
      facts:{resultRevision:view.resultRevisionCount,artifactSha256:this.manifests.get(id)?.review.verifiedArtifactSha256??null} };
  }
  private async publishResult(id: string): Promise<void> {
    try { await this.withResultSource(()=>this.publishResultOnce(id)); }
    catch (error) { this.resultPublicationFailureGeneration++; throw error; }
  }
  private withResultSource<T>(operation:()=>Promise<T>):Promise<T> {
    // Indexed scheduler reads must remain outside the result-log lock even
    // before a review authority is connected. Late binding adds the review
    // source gate without reversing native-storage/result-log lock order.
    return this.reviews ? this.reviews.withResultSource(operation) :
      this.runtimeInventory ? this.runtimeInventory.withStorage(operation) : operation();
  }
  private async publishResultOnce(id: string): Promise<void> {
    for(let attempt=0;attempt<2;attempt++){
      const source = await this.resultSource(id); if (!source) return;
      const notice: TaskResultNotice = { ...source.core, sourceSha256: source.sourceSha256,
        id: hash("negi-task-result/1\n" + id + "\n" + source.core.configSha256), createdAt: new Date().toISOString() };
      try{await this.resultStore.publish(notice,source.facts,async()=>{
        const fresh=await this.resultSource(id);return Boolean(fresh&&fresh.sourceSha256===source.sourceSha256&&
          JSON.stringify(fresh.facts)===JSON.stringify(source.facts));
      });return}catch(error){if(!(error instanceof TaskResultSourceChangedError)||attempt===1)throw error}
    }
  }
  /** Restores notices from durable Task facts; never resumes a model or Task. */
  async recoverResultNotifications(): Promise<void> {
    if(this.resultRecovery)return this.resultRecovery;
    const operation=this.recoverResultNotificationsOnce();this.resultRecovery=operation;
    try{await operation}finally{this.resultRecovery=null}
  }
  private async recoverResultNotificationsOnce():Promise<void>{
    const failureGeneration = this.resultPublicationFailureGeneration;
    const failures: unknown[] = [];
    for (const run of this.list()) try { await this.publishResult(run.id); } catch (error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, "Task result recovery requires inspection");
    // A failure concurrent with this scan may concern a result already visited.
    // Only failures present before the full successful scan are reconciled.
    this.recoveredResultFailureGeneration = failureGeneration;
  }
  async prepareResultContext(masterId: string, threadId: string, input: string): Promise<TaskResultContext | null> {
    // Refresh originating runs before selecting a version. This repairs a saved
    // review/revision whose notification append was interrupted, without a turn.
    for(const run of this.runs){const request=await this.request(run);
      const origin=request?.requestedBy?.kind==="master"?request.requestedBy:
        request?.requestedBy?.kind==="browser"?await loadApprovedTaskOrigin(run.config):null;
      if(origin?.masterId===masterId&&origin.threadId===threadId)await this.publishResult(run.config.runId);
    }
    for (const run of this.versioned?.list() ?? []) {
      const recipient = await this.versioned!.resultRecipient(run.id);
      if (recipient?.masterId === masterId && recipient.threadId === threadId) await this.publishResult(run.id);
    }
    return this.resultStore.prepareContext(masterId, threadId, input, async notice => {
      if (!this.runs.some(run => run.config.runId === notice.runId && run.configSha256 === notice.configSha256) &&
          !this.versioned?.matches(notice.runId, notice.configSha256)) return false;
      const source = await this.resultSource(notice.runId);
      return Boolean(source && source.sourceSha256 === notice.sourceSha256 && source.core.configSha256 === notice.configSha256);
    },operation=>this.withResultSource(operation));
  }
  async capacitySnapshot() {
    const state = (await this.scheduler.read()).state;
    if (!state || !state.roleLimits) throw new Error("Task role capacity not configured");
    const usage = schedulerCapacityUsage(state);
    return { maxConcurrent: state.maxConcurrent, ...state.roleLimits, usage,
      draining: usage.global > state.maxConcurrent || usage.planners > state.roleLimits.planners || usage.workers > state.roleLimits.workers };
  }
  /** A resident planner uses the exact scheduler and a server-owned evidence directory. */
  masterTurnAdmission(masterId: string, options?: { resident: true }): MasterTurnAdmission {
    const conversations = this.masterConversationAuthority(masterId);
    if (this.indexedRuntime) return {
      reserve: raw => {
        const request = structuredClone(raw), requestId = randomUUID();
        return this.configurationAdmission(() => conversations.admitTurn({ ...request, requestId }, options));
      },
      assertIdle: cwd => conversations.assertStartupSafe(cwd),
      assertStorageCompatible: () => conversations.assertStorageCompatible(),
      withStorage: run => conversations.withStorage(run),
    };
    const admission=scheduledMasterTurns({ root: join(this.root, "master-turns"), masterId,
      scheduler: this.scheduler, onReleased: async () => {this.wake();} });
    // Startup does not create conversation owners. The shared native guard has
    // its own persistent empty sibling; indexed reset still needs migration gates.
    return guardMasterAdmission({ reserve: request => this.configurationAdmission(() => admission.reserve(request)),
      assertIdle: cwd => conversations.assertStartupSafe(cwd) }, () => conversations.assertStorageCompatible(), run => conversations.withStorage(run));
  }
  /** Shared server-owned exclusion and signed empty-thread journal. No provider/UI dispatch here. */
  task3Admission(authority: Task3ExecutionAuthority): Task3StepScheduler {
    if (!this.indexedRuntime || !this.versioned) throw Error("Task3 requires the original indexed shared scheduler");
    return new Task3StepScheduler(authority, this.scheduler);
  }
  masterConversationAuthority(masterId: string): MasterConversationAuthority {
    return new MasterConversationAuthority({ root: join(this.root, "master-conversations"),
      turnRoot: join(this.root, "master-turns"), masterId, scheduler: this.scheduler,
      onReleased:async()=>{this.wake();},
      ...(this.indexedRuntime ? { stageStorage: "indexed", runtimeStorage: "indexed" } as const : {}) });
  }
  /** Fixed catalog metadata for the planner. Does not disclose local paths or run commands. */
  dispatchCatalog(): Array<{ id: string; title: string; project: string; taskId: string; version: number; configSha256: string }> {
    return [...this.runs.map(run => ({ id: run.config.runId, title: run.title, project: String(run.contract.project),
      taskId: String(run.contract.vaultId), version: Number(run.contract.version), configSha256: run.configSha256 })),
      ...(this.versioned?.dispatchCatalog() ?? [])];
  }
  /** Complete pinned Task Contract; provider launch and verification commands stay server-owned. */
  dispatchContract(id: string): Record<string, unknown> { return this.versioned?.has(id) ? this.versioned.dispatchContract(id) : structuredClone(this.registered(id).contract); }
  /** Server-owned admission conditions; model/HTTP callers cannot supply or replace them. */
  bindStartCheck(id: string, check: () => Promise<string | null>): void {
    this.registered(id); this.startChecks.set(id, check);
  }
  /** Trusted server authoring configuration only. Never exposed as an HTTP/model tool. */
  authoringTemplate(id: string): { config: VaultRunConfig; contract: Record<string, unknown> } {
    const run = this.registered(id);
    return { config: structuredClone(run.config), contract: structuredClone(run.contract) };
  }
  /** Trusted startup profile, without inventing an active Task Contract. */
  async validateAuthoringConfiguration(raw: unknown): Promise<VaultRunConfig> {
    const config = parseVaultRunConfig(raw);
    if (config.approvedPlan) throw new Error("Authoring configuration cannot grant a Task approval");
    config.checkout = await realpath(config.checkout); config.vault = await realpath(config.vault);
    config.executable = await realpath(config.executable);
    config.schedulerPath = await localDestination(config.schedulerPath, false);
    if (config.schedulerPath.toLowerCase() !== this.scheduler.path.toLowerCase()) throw new Error("Authoring profile must share the scheduler");
    this.assertKnowledgeSeparation([config.checkout, config.vault, config.snapshot, config.outputDir, config.schedulerPath]);
    for (const writable of [config.checkout,config.vault,...this.knowledgeRegistrations().flatMap(r=>[r.checkout,r.vault])])
      for (const target of [this.root,config.schedulerPath,config.snapshot,config.outputDir])
        if (inside(writable,target) || inside(target,writable)) throw new Error("Authoring evidence overlaps writable source roots");
    await assertVaultRunOutputPaths(config); return config;
  }
  /** Recovered signed authoring outputs join the same catalog and scheduler. No dispatch. */
  private async serialRegistration<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.registering.then(operation, operation);
    this.registering = pending.then(() => undefined, () => undefined); return pending;
  }
  private validateVersionedRegistration(config: VersionedTaskExecutionConfig, existing: VersionedTaskExecutionConfig[]): void {
    if (this.closing || this.runs.some(run => run.config.runId === config.runId) || this.runs.length + existing.length >= 100)
      throw Error("Versioned Task registration conflicts or catalog is full");
    this.assertKnowledgeSeparation([config.checkout, config.vault, config.snapshot, config.outputDir,
      config.schedulerPath, config.approvedPlan.proofDirectory]);
    const others = [...this.runs.map(run => run.config), ...existing];
    for (const other of [...others, config]) {
      for (const target of [this.root, config.snapshot, config.outputDir, config.schedulerPath, config.approvedPlan.proofDirectory])
        if (inside(other.checkout, target) || inside(other.vault, target)) throw Error("Versioned Task control storage overlaps writable root");
      for (const target of [other.outputDir, other.snapshot, other.schedulerPath, this.root])
        if (inside(config.checkout, target) || inside(config.vault, target)) throw Error("Versioned Task source overlaps catalog evidence");
      if (other !== config && (inside(other.outputDir, config.outputDir) || inside(config.outputDir, other.outputDir) ||
        inside(other.checkout, config.checkout) || inside(config.checkout, other.checkout))) throw Error("Versioned Task output/checkout overlaps another run");
    }
  }
  async registerVersionedRun(raw: VersionedTaskExecutionConfig): Promise<void> {
    if (!this.versioned) throw Error("Versioned Task service participant is held");
    await this.serialRegistration(() => this.versioned!.register(raw));
  }
  async registerAuthoredRun(title: string, raw: VaultRunConfig): Promise<void> {
    return this.serialRegistration(() => this.registerLegacyAuthoredRun(title, raw));
  }
  private async registerLegacyAuthoredRun(title: string, raw: VaultRunConfig): Promise<void> {
    if (this.versioned?.has(raw.runId)) throw Error("Authored Task ID already has versioned registration");
    if (this.closing || !title.trim() || title.length > 200 || !raw.approvedPlan) throw new Error("Authored Task registration invalid");
    const config = parseVaultRunConfig(raw);
    config.checkout = await realpath(config.checkout); config.vault = await realpath(config.vault);
    config.outputDir = await localDestination(config.outputDir, true);
    config.schedulerPath = await localDestination(config.schedulerPath, false);
    if (config.schedulerPath.toLowerCase() !== this.scheduler.path.toLowerCase())
      throw new Error("Authored Task must use the shared scheduler");
    this.assertKnowledgeSeparation([config.checkout, config.vault, config.snapshot, config.outputDir,
      config.schedulerPath, config.approvedPlan!.proofDirectory]);
    // A recovered result may already have a dirty checkout or changed Vault.
    // Registration restores visibility only; normal start/review preflight checks freshness.
    const contract = await readJson(config.snapshot) as import("./vaultTaskContract.ts").VaultTaskContract;
    if (!contract || contract.schemaVersion !== "negi-task-contract/1") throw new Error("Authored Task snapshot invalid");
    assertVaultWorkerContract(config,contract);
    const { loadApprovedTaskPlan } = await import("./approvedTaskPlan.ts");
    await loadApprovedTaskPlan(config, contract);
    assertVerificationCoverage(contract.verification, config.verification);
    await assertVaultRunOutputPaths(config);
    const snapshotSha256 = hash(await readFile(config.snapshot));
    const candidate: CatalogRun = { title, config, snapshotSha256, contract: contract as unknown as Record<string, unknown>,
      configSha256: hash(JSON.stringify({ config, snapshotSha256 })) };
    const existing = this.runs.find(run => run.config.runId === config.runId);
    if (existing) {
      if (existing.configSha256 !== candidate.configSha256 || existing.title !== title)
        throw new Error("Authored Task registration conflicts with current catalog");
      return;
    }
    if (this.list().length >= 100) throw new Error("Task catalog limit reached");
    for (const other of this.versioned?.registrations() ?? []) {
      for (const target of [config.outputDir, config.snapshot, config.schedulerPath, this.root])
        if (inside(other.checkout, target) || inside(other.vault, target)) throw Error("Authored Task overlaps versioned writable root");
      for (const target of [other.outputDir, other.snapshot, other.schedulerPath])
        if (inside(config.checkout, target) || inside(config.vault, target)) throw Error("Authored root overlaps versioned control storage");
      if (inside(other.outputDir, config.outputDir) || inside(config.outputDir, other.outputDir) ||
        inside(other.checkout, config.checkout) || inside(config.checkout, other.checkout)) throw Error("Authored Task overlaps versioned run");
    }
    for (const run of [...this.runs, candidate]) {
      for (const target of [this.root, config.snapshot, config.outputDir, config.schedulerPath, config.approvedPlan!.proofDirectory])
        if (inside(run.config.checkout, target) || inside(run.config.vault, target)) throw new Error("Authored Task storage overlaps a writable root");
      for (const target of [run.config.outputDir, run.config.snapshot, run.config.schedulerPath, this.root])
        if (inside(config.checkout, target) || inside(config.vault, target)) throw new Error("New Task root overlaps catalog evidence");
      if (run !== candidate && (inside(run.config.outputDir, config.outputDir) || inside(config.outputDir, run.config.outputDir)))
        throw new Error("Authored Task output must be distinct");
    }
    await this.reviews?.registerWritableRoots([config.checkout]);
    // Re-check after asynchronous validation: concurrent registration cannot duplicate an ID.
    if (this.runs.some(run => run.config.runId === config.runId)) throw new Error("Concurrent Task registration; inspect current catalog");
    this.runs.push(candidate);
  }
  /** Server configuration only; neither paths nor scope are supplied by HTTP. */
  knowledgeRegistrations(): Array<{ vault: string; project: string; checkout: string }> {
    return [...this.runs.map((run) => ({ vault: run.config.vault,
      project: String(run.contract.project), checkout: run.config.checkout })),
      ...(this.versioned?.knowledgeRegistrations() ?? [])];
  }
  /** Trusted authoring startup only; never a provider or HTTP permission. */
  async isPreparedAuthoringWorktree(worktreeRoot: string, checkout: string): Promise<boolean> {
    return await this.versioned?.isPreparedAuthoringWorktree(worktreeRoot, checkout) ?? false;
  }
  private assertKnowledgeSeparation(roots: string[], proofDirectory = this.knowledgeProofDirectory): void {
    const contains = (root: string, path: string) => {
      const rel = relative(process.platform === "win32" ? root.toLowerCase() : root,
        process.platform === "win32" ? path.toLowerCase() : path);
      return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`));
    };
    if (proofDirectory && roots.some(root => contains(root, proofDirectory) || contains(proofDirectory, root)))
      throw Error("Knowledge signing storage must be separate from Task sources and evidence");
  }
  /** Trusted host validation before creating a Knowledge key or writing a receipt. */
  validateKnowledgeDirectory(proofDirectory: string): void {
    const configs = [...this.runs.map(run => run.config), ...(this.versioned?.registrations() ?? [])];
    this.assertKnowledgeSeparation([this.root, this.scheduler.path, ...configs.flatMap(config =>
      [config.checkout, config.vault, config.snapshot, config.outputDir, ...(config.approvedPlan ? [config.approvedPlan.proofDirectory] : [])])], proofDirectory);
    if (this.knowledgeProofDirectory && this.knowledgeProofDirectory !== proofDirectory)
      throw new Error("Knowledge authority cannot change during a server session");
  }
  connectKnowledge(proofDirectory: string): void {
    if (this.knowledgeProofDirectory && this.knowledgeProofDirectory !== proofDirectory)
      throw new Error("Knowledge authority cannot change during a server session");
    this.validateKnowledgeDirectory(proofDirectory);
    this.knowledgeProofDirectory = proofDirectory;
  }
  /** Trusted startup binding; Task/HTTP input cannot replace the authority. */
  connectResearchPolicy(source: ReadOnlyPolicySource): void {
    if(this.approvedResearchPolicy && this.approvedResearchPolicy !== source)
      throw Error("Research Policy authority cannot change during a server session");
    this.approvedResearchPolicy = source;
  }
  async knowledgeSource(id: string): Promise<{ vault: string; project: string; taskClass: string;
    sourceNotes: Array<{ id: string; version: number; sha256: string; path: string }> }> {
    if (this.versioned?.has(id)) return this.versioned.knowledgeSource(id);
    const run = this.registered(id);
    if (hash(await readFile(run.config.snapshot)) !== run.snapshotSha256)
      throw new Error("Knowledge source Task snapshot changed");
    return { vault: run.config.vault, project: String(run.contract.project),
      taskClass: typeof run.contract.taskClass === "string" ? run.contract.taskClass : "unclassified",
      sourceNotes: structuredClone(run.contract.sourceNotes) as Array<{ id: string; version: number; sha256: string; path: string }> };
  }
  /** Trusted readers for local integration; no provider dispatch or acceptance. */
  async integrationSource(id: string, preflight = true): Promise<IntegrationSource> {
    const run = this.registered(id);
    if(run.config.taskMode==="read_only_research")throw Error("Research artifacts cannot be code integration sources");
    const assertIdle = () => {
      if (this.closing || this.active.has(id) || this.prepared.has(id))
        throw Error("元Taskの実行が終了していないため、統合を保留しています。");
    };
    const readCurrent = () => this.withIntegrationSources(async () => {
      assertIdle();
      const manifest = await this.ensureReview(run);
      if (!manifest || !this.reviews) throw new Error("Integration requires a registered review result");
      const review = await this.reviews.snapshot(manifest.review.id,{includeRelations:false});
      if (review.integrityError || review.status === "revoked") throw new Error("Integration source review requires correction or reconciliation");
      if(manifest.schema!=="negi-task-review/1")throw Error("Integration requires a Git result manifest");
      await verifyTaskReviewCheckout(run.config, manifest);
      const state = (await this.ledger(run).read()).state;
      if (!state) throw new Error("Integration source Task state unavailable");
      if (!["ready_for_review", "accepted"].includes(state.status) || state.verification?.outcome !== "passed" ||
          state.verification.evidenceRef !== `${manifest.review.evidencePath}#sha256=${manifest.review.evidenceSha256}`)
        throw Error("Integration source ledger differs from its current verified manifest");
      const owner = await inspectTaskExecutionOwner(run.config.outputDir, id, run.configSha256, `${id}:dispatch`);
      if (owner.status !== "finished" || owner.guardPresent)
        throw Error("元Taskの実行終了記録を確認できないため、統合を保留しています。");
      assertIdle();
      return structuredClone({ state, manifest });
    });
    if (preflight) await readCurrent();
    return { config: structuredClone(run.config), configSha256: run.configSha256, resultStorage:this.resultSourceStorageRegistration(),
      readState: async () => (await readCurrent()).state,
      readCurrent, readManifest: async () => (await readCurrent()).manifest };
  }
  resultSourceStorageRegistration(): Readonly<TaskStorageRegistration> | null {
    return this.runtimeInventory?Object.freeze({root:join(this.root,"master-conversations"),
      turnRoot:join(this.root,"master-turns"),schedulerPath:this.scheduler.path}):null;
  }
  /** Trusted integration decisions take native storage before their own lock. */
  withIntegrationStorage<T>(operation: () => Promise<T>): Promise<T> {
    return this.runtimeInventory ? this.runtimeInventory.withStorage(operation) : operation();
  }
  /** Trusted authoring reads, ordered native storage -> review source guard. */
  withIntegrationSources<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.reviews) throw Error("Resolution requires the registered Task review service");
    this.reviews.assertResultSourceStorage(this.resultSourceStorageRegistration());
    return this.reviews.withResultSource(operation);
  }
  async verifyIntegrationContract(id: string): Promise<void> {
    const run = this.registered(id);
    if (hash(await readFile(run.config.snapshot)) !== run.snapshotSha256)
      throw Error("Resolution source contract snapshot changed");
    // The source checkout is a verified dirty result. Revision validation keeps
    // its scope while re-exporting the active Vault Task and complete note closure.
    await loadVaultTaskContract(run.config.vault, run.config.snapshot, run.config.checkout, undefined,
      { baseSha: String(run.contract.baseSha), sha256: String(run.contract.sha256) });
  }
  async integrationArtifact(id: string, expectedSha256: string) {
    return this.withIntegrationSources(async () => {
      const source = await this.integrationSource(id), manifest = await source.readManifest!();
      if (manifest.review.verifiedArtifactSha256 !== expectedSha256) throw Error("Resolution artifact version changed");
      const artifact = await this.reviews!.snapshot(manifest.review.id, { includeRelations: false });
      if (artifact.integrityError || artifact.status === "revoked" || artifact.artifactSha256 !== expectedSha256)
        throw Error("Resolution artifact requires correction or reconciliation");
      return { id: artifact.id, content: artifact.content, artifactSha256: artifact.artifactSha256 };
    });
  }
  connectReviews(service: LocalReviewService): Promise<void> {
    const operation = this.reviewConnection.then(() => this.connectReviewsOnce(service));
    this.reviewConnection = operation.catch(() => {}); return operation;
  }
  private async connectReviewsOnce(service: LocalReviewService): Promise<void> {
    if (this.closing) throw Error("Task service is closing");
    if (this.reviews && this.reviews !== service) throw Error("Task review authority cannot change while service is open");
    const registration=this.resultSourceStorageRegistration();
    if(registration)service.bindResultSourceStorage(registration,operation=>this.runtimeInventory!.withStorage(operation));
    await service.registerWritableRoots([...this.runs.map((run) => run.config.checkout),
      ...(this.versioned?.registrations().flatMap(config => [config.checkout, config.vault]) ?? [])]);
    if (this.closing) throw Error("Task service is closing");
    this.reviews = service;
    await this.versioned?.connectReviews(service);
    for (const run of this.runs) await this.ensureReview(run);
    this.detachReviewResults?.();
    this.detachReviewResults=service.subscribeResultChanges(async caseId=>{
      for(const [id,manifest] of this.manifests)if(manifest.review.id===caseId)await this.publishResult(id);
    });
  }
  /** Trusted CLI composition: adopt durable completed results without a model turn. */
  async registerCompletedReview(id:string):Promise<TaskRunView>{
    if (this.versioned?.has(id)) return this.versioned.registerCompletedReview(id);
    const run=this.registered(id);
    if(!this.reviews||!await this.ensureReview(run))throw Error("Completed Task review could not be registered");
    return this.snapshot(id);
  }
  /** Trusted local revision publisher only; no HTTP/model writer is exposed. */
  async publishResultRevision(id:string,verificationRef:string):Promise<TaskRunView>{
    if(!this.versioned?.has(id))throw Error("Result revision publication requires a registered V2 Task");
    return this.versioned.publishResultRevision(id,verificationRef);
  }
  private modelCorrectionService(id: string) {
    if (!this.versioned?.has(id)) throw Error("Model correction requires a registered V2 Task");
    return this.versioned;
  }
  modelCorrectionPreview(id: string) { return this.modelCorrectionService(id).modelCorrectionPreview(id); }
  modelCorrectionState(id: string, requestId?: string) { return this.modelCorrectionService(id).modelCorrectionState(id, requestId); }
  modelCorrectionAdoptionPreview(id: string, requestId: string) { return this.modelCorrectionService(id).modelCorrectionAdoptionPreview(id, requestId); }
  modelCorrectionRestorePreview(id: string, requestId: string) { return this.modelCorrectionService(id).modelCorrectionRestorePreview(id, requestId); }
  modelCorrectionRestoreState(id: string, requestId: string, operationId?: string) { return this.modelCorrectionService(id).modelCorrectionRestoreState(id, requestId, operationId); }
  startModelCorrection(id: string, requestId: string, sourceSha256: string) { return this.modelCorrectionService(id).startModelCorrection(id, requestId, sourceSha256); }
  resumeModelCorrection(id: string, requestId: string) { return this.modelCorrectionService(id).resumeModelCorrection(id, requestId); }
  stopModelCorrection(id: string, requestId: string) { return this.modelCorrectionService(id).stopModelCorrection(id, requestId); }
  adoptModelCorrection(id: string, requestId: string, previewSha256: string) { return this.modelCorrectionService(id).adoptModelCorrection(id, requestId, previewSha256); }
  startModelCorrectionRestore(id: string, requestId: string, operationId: string, previewSha256: string) { return this.modelCorrectionService(id).startModelCorrectionRestore(id, requestId, operationId, previewSha256); }
  resumeModelCorrectionRestore(id: string, requestId: string, operationId: string) { return this.modelCorrectionService(id).resumeModelCorrectionRestore(id, requestId, operationId); }
  cancelModelCorrectionRestore(id: string, requestId: string, operationId: string) { return this.modelCorrectionService(id).cancelModelCorrectionRestore(id, requestId, operationId); }
  /** Trusted-host metadata action; authentication/UI exposure is a separate gate. */
  async abandonRevisionCandidate(id:string,resultReceiptRef:string,reason:string){
    if(!this.versioned?.has(id))throw Error("Candidate abandonment requires a registered V2 Task");
    return this.versioned.abandonRevisionCandidate(id,resultReceiptRef,reason);
  }
  async revisionCandidates(id:string,configSha256:string,offset=0,catalogSha256?:string){
    if(!this.versioned?.has(id))throw Error("Candidate management requires a registered V2 Task");
    return this.versioned.revisionCandidates(id,configSha256,offset,catalogSha256);
  }
  async abandonRevisionCandidateRequest(id:string,configSha256:string,requestId:string,reason:string){
    if(!this.versioned?.has(id))throw Error("Candidate abandonment requires a registered V2 Task");
    return this.versioned.abandonRevisionCandidateRequest(id,configSha256,requestId,reason);
  }
  async revisionPublicationRepairs(id:string,offset=0,catalogSha256?:string):Promise<TaskRevisionPublicationRepairPage>{
    if(this.versioned?.has(id))return this.versioned.revisionPublicationRepairs(id,offset,catalogSha256);
    const run=this.registered(id);
    return {schema:"negi-task-revision-publication-repairs/1",runId:id,configSha256:run.configSha256,
      enabled:false,offset,nextOffset:null,catalogSha256:null,entries:[]};
  }
  async repairRevisionPublicationRequest(id:string,configSha256:string,adoptionRequestId:string,previewSha256:string){
    if(!this.versioned?.has(id))throw Error("Publication repair requires a registered V2 Task");
    return this.versioned.repairRevisionPublicationRequest(id,configSha256,adoptionRequestId,previewSha256);
  }
  /** Public read-only projection. Legacy registrations remain explicit and
   * unavailable without opening the V2 owner evidence path. */
  async ownerRecovery(id: string): Promise<TaskOwnerRecoveryPreview> {
    if (this.versioned?.has(id)) return this.versioned.ownerRecovery(id);
    const run = this.runs.find(item => item.config.runId === id);
    if (!run) throw Error("Task run is not registered");
    return { schema: "negi-task-owner-recovery-preview/1", runId: id, configSha256: run.configSha256,
      enabled: false, status: "unavailable", outcome: null, sourceSha256: null,
      note: "このTaskでは元の実行枠の復旧を利用できません。" };
  }
  async applicationPublications(id: string, offset = 0, catalogSha256?: string) {
    if (this.versioned?.has(id)) return this.versioned.applicationPublications(id, offset, catalogSha256);
    const run = this.runs.find(item => item.config.runId === id); if (!run) throw Error("Task run is not registered");
    return { schema: "negi-task-application-publication-page/1" as const, runId: id, configSha256: run.configSha256,
      enabled: false, status: "unavailable" as const, catalogSha256: null, offset, nextOffset: null, entries: [] };
  }
  recoverApplicationPublicationRequest(id: string, configSha256: string, operationId: string,
    kind: "application" | "undo", previewSha256: string) {
    if (!this.versioned?.has(id)) return Promise.reject(Error("Application publication requires a registered V2 Task"));
    return this.versioned.recoverApplicationPublicationRequest(id, configSha256, operationId, kind, previewSha256);
  }
  applicationNativeRecoveryPreview(id:string,operationId:string,kind:"application"|"undo") {
    if(!this.versioned?.has(id))return Promise.reject(Error("Native recovery requires a registered V2 Task"));
    return this.versioned.applicationNativeRecoveryPreview(id,operationId,kind);
  }
  recoverApplicationNativeRequest(id:string,configSha256:string,operationId:string,kind:"application"|"undo",previewSha256:string) {
    if(!this.versioned?.has(id))return Promise.reject(Error("Native recovery requires a registered V2 Task"));
    return this.versioned.recoverApplicationNativeRequest(id,configSha256,operationId,kind,previewSha256);
  }
  async applicationPreview(id: string): Promise<TaskApplicationPreview> {
    if (this.versioned?.has(id)) return this.versioned.applicationPreview(id);
    const run = this.runs.find(item => item.config.runId === id);
    if (!run) throw Error("Task run is not registered");
    return { schema: "negi-task-application-preview/1", runId: id, configSha256: run.configSha256,
      status: "unavailable", holdReason: null, note: "このTaskでは反映先の確認を利用できません。", reviewId: null,
      canApply: false, previewSha256: null, manifest: null };
  }
  async applicationActions(id: string) {
    if (this.versioned?.has(id)) return this.versioned.applicationActions(id);
    const run = this.runs.find(item => item.config.runId === id); if (!run) throw Error("Task run is not registered");
    return { schema: "negi-task-application-actions/1" as const, runId: id, configSha256: run.configSha256,
      enabled: false, status: "unavailable" as const, entries: [] };
  }
  applicationAction(id: string, operationId: string) {
    if (!this.versioned?.has(id)) return Promise.reject(Error("Application actions require a registered V2 Task"));
    return this.versioned.applicationAction(id, operationId);
  }
  applicationUndoPreview(id: string, operationId: string) {
    if (!this.versioned?.has(id)) return Promise.reject(Error("Application actions require a registered V2 Task"));
    return this.versioned.applicationUndoPreview(id, operationId);
  }
  applyApplicationRequest(id: string, configSha256: string, operationId: string, previewSha256: string) {
    if (!this.versioned?.has(id)) return Promise.reject(Error("Application actions require a registered V2 Task"));
    return this.versioned.applyApplicationRequest(id, configSha256, operationId, previewSha256);
  }
  undoApplicationRequest(id: string, configSha256: string, operationId: string, previewSha256: string) {
    if (!this.versioned?.has(id)) return Promise.reject(Error("Application actions require a registered V2 Task"));
    return this.versioned.undoApplicationRequest(id, configSha256, operationId, previewSha256);
  }
  /** Trusted host request facade. HTTP validates the public body before this
   * method is reached; the V2 service repeats the digest validation. */
  recoverOwnerRequest(id: string, configSha256: string, sourceSha256: string): Promise<TaskOwnerRecoveryResult> {
    if (!this.versioned?.has(id)) return Promise.reject(Error("Original owner recovery requires a registered V2 Task"));
    return this.versioned.recoverOwnerRequest(id, configSha256, sourceSha256);
  }
  private async ensureReview(run: CatalogRun): Promise<RegisteredTaskReview | null> {
    if(!this.reviews)return null;
    const cached=this.manifests.get(run.config.runId);
    if(!cached&&run.config.taskMode!=="read_only_research"){let present=false;for(const name of ["review-manifest.json","review-current.json"]){
      try{await lstat(join(run.config.outputDir,name));present=true;break}
      catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e}
    }if(!present)return null;}
    if(await this.preflightReviewHeld(run))return null;
    if(cached)return cached;
    return this.withResultSource(()=>this.ensureReviewLocked(run));
  }
  private async preflightReviewHeld(run:CatalogRun):Promise<boolean>{
    const entry=(await this.scheduler.read()).state?.entries.find(e=>e.work.id===run.config.runId);
    return Boolean(entry?.status==="cancelled"&&entry.claimKey===null&&entry.evidenceRef?.startsWith("user:preflight-close:"));
  }
  private async ensureReviewLocked(run: CatalogRun): Promise<RegisteredTaskReview | null> {
    const pending = this.manifestLoads.get(run.config.runId);
    if (pending) return pending;
    const operation = this.ensureReviewOnce(run);
    this.manifestLoads.set(run.config.runId, operation);
    try { return await operation; } finally { this.manifestLoads.delete(run.config.runId); }
  }
  private async ensureReviewOnce(run: CatalogRun): Promise<RegisteredTaskReview | null> {
    if (!this.reviews) return null;
    if(await this.preflightReviewHeld(run))return null;
    if (this.manifests.has(run.config.runId)) return this.manifests.get(run.config.runId)!;
    if(run.config.taskMode==="read_only_research"){
      if(await readJson(join(run.config.outputDir,"review-current.json"))||await readJson(join(run.config.outputDir,"revision-1.json")))
        throw Error("Research results require a new fixed contract for correction");
      let manifest=await loadReadOnlyTaskReview(run.config);
      const state=(await this.ledger(run,manifest??undefined).read()).state;
      if(!state){if(manifest)throw Error("Research manifest has no execution ledger");return null;}
      if(!manifest){if(state.status!=="ready_for_review"||state.verification?.outcome!=="passed")return null;
        manifest=await captureReadOnlyTaskReview(run.config,run.configSha256,run.title,state);}
      if(manifest.configSha256!==run.configSha256||manifest.review.title!==run.title)throw Error("Research review registration changed");
      await verifyReadOnlyTaskReview(run.config,manifest,state);
      await this.reviews.registerPinnedResult(manifest.review,run.config.runId,join(run.config.outputDir,"review-result.md"));
      this.manifests.set(run.config.runId,manifest);
      this.reviews.bindPresentation(manifest.review.id,readOnlyTaskReviewPresentation);
      this.bindReviewCheck(run,manifest);return manifest;
    }
    const pointer = await readJson(join(run.config.outputDir, "review-current.json")) as
      { schema?: string; number?: number; revisionRef?: string } | null;
    if (pointer) {
      if (pointer.schema !== "negi-task-review-current/1" || !Number.isSafeInteger(pointer.number))
        throw new Error("Task revision pointer invalid");
      let pinned = await readTaskRevision(run.config, run.configSha256, pointer.number!);
      if (pointer.revisionRef !== pinned.revisionRef) throw new Error("Task revision pointer hash changed");
      if (pointer.number! < 99 && await readJson(join(run.config.outputDir, `revision-${pointer.number! + 1}.json`))) {
        pinned = await readTaskRevision(run.config, run.configSha256, pointer.number! + 1);
        await writeTaskRevisionPointer(run.config, pinned);
      }
      return this.adoptRevision(run, pinned);
    }
    const raw = await readJson(join(run.config.outputDir, "review-manifest.json"));
    if (!raw) return null;
    const manifest = raw as TaskReviewManifest;
    const output = run.config.outputDir;
    if (manifest.schema !== "negi-task-review/1" || manifest.runId !== run.config.runId ||
        manifest.configSha256 !== run.configSha256 || manifest.baseSha !== run.contract.baseSha ||
        manifest.review?.id !== `task-${hash(run.config.runId).slice(0, 24)}` ||
        resolve(manifest.review.artifactRoot) !== resolve(output) || resolve(manifest.review.ledgerPath) !== join(output, "review.jsonl") ||
        resolve(manifest.review.evidencePath) !== join(output, "verification.json") || !Array.isArray(manifest.files) ||
        !manifest.files.every((file) => typeof file.path === "string" && !file.path.includes("\\") &&
          !file.path.split("/").some((part) => !part || part === ".." || part === ".")))
      throw new Error("Task review manifest does not match its registered output");
    // A durable journal may precede the atomic pointer when the process stops.
    // Recover only that next local revision, without repeating its checks or model turn.
    const next = (manifest.revision ?? 0) + 1;
    if (await readJson(join(output, `revision-${next}.json`))) {
      const pinned = await readTaskRevision(run.config, run.configSha256, next);
      await writeTaskRevisionPointer(run.config, pinned);
      return this.adoptRevision(run, pinned);
    }
    await this.reviews.registerCase(manifest.review);
    this.manifests.set(run.config.runId, manifest);
    this.bindReviewCheck(run, manifest);
    return manifest;
  }
  private bindReviewCheck(run: CatalogRun, manifest: RegisteredTaskReview): void {
    this.reviews!.bindCurrentCheck(manifest.review.id, async () => {
      const state = (await this.ledger(run).read()).state;
      if(manifest.schema==="negi-task-readonly-review/1"){
        if(!state)throw Error("Research review has no execution ledger");
        await verifyReadOnlyTaskReview(run.config,manifest,state);
        const requiredRoles=[...(run.config.approvedPlan?[]:["astra" as const]),"luna" as const,
          ...Array.from({length:run.config.verification.length+1},(_,i)=>`verification-${i}` as const)];
        const owner=await inspectTaskExecutionOwner(run.config.outputDir,run.config.runId,run.configSha256,`${run.config.runId}:dispatch`,requiredRoles);
        if(owner.status!=="finished"||owner.jobExit!=="confirmed")throw Error("Research execution has not confirmed process termination");
      }else await verifyTaskReviewCheckout(run.config, manifest);
      if (state?.verification?.evidenceRef !== `${manifest.review.evidencePath}#sha256=${manifest.review.evidenceSha256}`)
        throw new Error("Task revision metadata is not yet recorded");
      const scheduled = (await this.scheduler.read()).state?.entries.find((entry) => entry.work.id === run.config.runId);
      if (scheduled?.status !== "verified" || scheduled.evidenceRef !== state.verification.evidenceRef)
        throw new Error("Task execution/revision requires scheduler reconciliation before acceptance");
    });
  }
  private ledger(run: CatalogRun, manifest?:RegisteredTaskReview): FileTaskLedger {
    return new FileTaskLedger(join(run.config.outputDir, "run.jsonl"), Date.now,
      this.reconciliation.verifier(run),
      ({ event, state }) => this.verifyHumanDecision(run, event, state,manifest),
      ({ event, state }) => this.verifyOperationDecision(run, event, state),
      ({ event, state }) => this.verifyResultRevision(run, event, state));
  }
  private reconciliationSource(run:CatalogRun){
    return {config:run.config,configSha256:run.configSha256,snapshotSha256:run.snapshotSha256,
      ledger:this.ledger(run),scheduler:this.scheduler,isActive:()=>this.active.has(run.config.runId)||this.closing,
      assertStorage:async()=>{
        if(this.runtimeInventory&&(await this.runtimeInventory.audit()).state!=="clean")
          throw Error("Task inspection storage requires reconciliation");
      }};
  }
  private preflightSource(run:CatalogRun){
    return {root:this.root,config:run.config,configSha256:run.configSha256,snapshotSha256:run.snapshotSha256,
      contract:run.contract as unknown as VaultTaskContract,ledger:this.ledger(run),scheduler:this.scheduler,
      isActive:()=>this.starts.has(run.config.runId)||this.active.has(run.config.runId)||this.closing,
      withStorage:<T>(operation:()=>Promise<T>)=>this.runtimeInventory?this.runtimeInventory.withStorage(async()=>{
        if((await this.runtimeInventory!.audit()).state!=="clean")throw Error("Preflight storage requires reconciliation");
        return operation();
      }):operation()};
  }
  async inspectPreflight(id:string,configSha256:string,requestId:string):Promise<PreflightRecoveryView>{
    const run=this.registered(id);if(configSha256!==run.configSha256)throw Error("Preflight configuration changed");
    await this.request(run);
    const view=await this.preflightRecovery.inspect(this.preflightSource(run),requestId);
    if(!this.preflightClosureEnabled){view.canClose=false;view.heldReasons.push("終了操作は無効です。管理者に保存形式の更新を確認してください。")}
    return view;
  }
  async closePreflight(id:string,configSha256:string,requestId:string,inspectionId:string,dossierSha256:string):Promise<TaskRunView>{
    const run=this.registered(id);if(configSha256!==run.configSha256)throw Error("Preflight configuration changed");
    if(!this.preflightClosureEnabled)throw Error("Preflight closure requires explicit writer activation after all readers are upgraded");
    await this.request(run);
    await this.configurationAdmission(()=>this.preflightRecovery.close(this.preflightSource(run),requestId,inspectionId,dossierSha256));
    await this.publishResult(id).catch(()=>{});
    return this.snapshot(id);
  }
  async inspectReconciliation(id:string,configSha256:string,requestId:string):Promise<TaskReconciliationView>{
    const run=this.registered(id);if(configSha256!==run.configSha256)throw Error("Task reconciliation target changed");
    return this.reconciliation.inspect(this.reconciliationSource(run),requestId);
  }
  async closeReconciliation(id:string,configSha256:string,requestId:string,inspectionId:string,dossierSha256:string):Promise<TaskRunView>{
    return this.withResultSource(()=>this.closeReconciliationLocked(id,configSha256,requestId,inspectionId,dossierSha256));
  }
  private async closeReconciliationLocked(id:string,configSha256:string,requestId:string,inspectionId:string,dossierSha256:string):Promise<TaskRunView>{
    const run=this.registered(id);if(configSha256!==run.configSha256)throw Error("Task reconciliation target changed");
    await this.reconciliation.close(this.reconciliationSource(run),requestId,inspectionId,dossierSha256);
    try{await this.publishResult(id)}catch{/* Task facts remain authoritative; notification revision is separate. */}
    this.wake();return this.snapshot(id);
  }
  private async verifyResultRevision(run: CatalogRun, event: TaskEvent, state: TaskSnapshot): Promise<boolean> {
    if (!this.reviews || event.action.type !== "reverify_result") return false;
    const match = event.action.revisionRef.match(/^local:task-revision:([1-9][0-9]?):sha256=([0-9a-f]{64})$/i);
    if (!match) return false;
    const pinned = await readTaskRevision(run.config, run.configSha256, Number(match[1]));
    const j = pinned.journal;
    const review = await this.reviews.readState(pinned.manifest.review.id);
    return revisionMatchesTask(pinned, state) && pinned.revisionRef === event.action.revisionRef &&
      event.action.fromEvidenceRef === j.fromEvidenceRef && event.action.evidenceRef === j.evidenceRef &&
      event.key === `task-revision:${j.number}` && event.at === j.at && review.revisions.some((revision) =>
        revision.fromSha256 === j.fromArtifactSha256 && revision.toSha256 === j.artifactSha256 &&
        revision.sameObjective && JSON.stringify(revision.feedbackIds) === JSON.stringify(j.feedbackIds));
  }
  private async adoptRevision(run: CatalogRun, pinned: PinnedTaskRevision): Promise<TaskReviewManifest> {
    if (!this.reviews) throw new Error("Task revision requires the review service");
    const schedule = (await this.scheduler.read()).state;
    const scheduled = schedule?.entries.find((entry) => entry.work.id === run.config.runId);
    const validation = schedule?.entries.find((entry) => entry.work.id === pinned.journal.validationWorkId);
    if (!scheduled || !["failed", "verified"].includes(scheduled.status) ||
        !validation || !["running", "verified"].includes(validation.status) ||
        validation.work.parentId !== run.config.runId || validation.work.checkout !== run.config.checkout)
      throw new Error("Task revision requires a terminal provider outcome and its own local validation lease");
    await replayRevisionReview(pinned, (item) => this.reviews!.readCandidateState(item));
    await this.reviews.registerRevision(pinned.journal.fromArtifactSha256, pinned.manifest.review);
    this.bindReviewCheck(run, pinned.manifest);
    const ledger = this.ledger(run);
    const state = (await ledger.read()).state;
    if (!state || !revisionMatchesTask(pinned, state)) throw new Error("Task revision no longer matches its fixed contract");
    if (state.verification?.evidenceRef === pinned.journal.fromEvidenceRef) {
      // Only local metadata is replayed. No checkout write or model turn is repeated.
      await verifyTaskReviewCheckout(run.config, pinned.manifest);
      await ledger.append({ key: `task-revision:${pinned.journal.number}`, at: pinned.journal.at,
        action: { type: "reverify_result", fromEvidenceRef: pinned.journal.fromEvidenceRef,
          evidenceRef: pinned.journal.evidenceRef, revisionRef: pinned.revisionRef } });
    } else if (state.verification?.evidenceRef !== pinned.journal.evidenceRef)
      throw new Error("Task evidence differs from both revision checkpoints");
    if (scheduled.status !== "verified" || scheduled.evidenceRef !== pinned.journal.evidenceRef)
      await this.scheduler.append({ key: `task-revision:${pinned.journal.number}:revalidate`, at: pinned.journal.at,
        action: { type: "revalidate", workId: run.config.runId, evidenceRef: pinned.journal.evidenceRef,
          ...(validation.status === "running" ? { validationWorkId: pinned.journal.validationWorkId } : {}) } });
    if (validation.status === "running") await this.scheduler.append({ key: `task-revision:${pinned.journal.number}:local-settle`,
      at: pinned.journal.at, action: { type: "settle", workId: pinned.journal.validationWorkId,
        outcome: "verified", evidenceRef: pinned.journal.evidenceRef, actualCostUsd: null } });
    this.manifests.set(run.config.runId, pinned.manifest);
    return pinned.manifest;
  }
  /** Register a locally applied correction. No browser-provided edits or model dispatch. */
  async registerResultRevision(id: string, configSha256: string, feedbackIds: string[]): Promise<TaskRunView> {
    const run = this.registered(id);
    if(run.config.taskMode==="read_only_research")throw Error("Research correction requires a new fixed contract");
    if (Array.isArray(feedbackIds) && feedbackIds.length > MAX_ARTIFACT_CORRECTIONS)
      throw Error("訂正指摘が既存の修正版の上限を超えています。元の成果と全指摘を保持し、新しい固定Task契約で修正してください。");
    if (!this.reviews || this.closing || configSha256 !== run.configSha256 || this.active.has(id) ||
        !Array.isArray(feedbackIds) || !feedbackIds.length || feedbackIds.length > 20 ||
        new Set(feedbackIds).size !== feedbackIds.length || !feedbackIds.every((value) => typeof value === "string" && value.length < 200))
      throw new Error("Task revision request invalid");
    const ids = [...feedbackIds].sort(), fingerprint = hash(JSON.stringify({ configSha256, ids }));
    const pending = this.revisions.get(id);
    if (pending) {
      if (pending.fingerprint !== fingerprint) throw new Error("Another Task revision is in progress");
      return pending.promise;
    }
    const operation = (async()=>{const view=await this.registerResultRevisionOnce(run, ids);
      try{await this.publishResult(id);return view}catch{return{...view,resultNotificationError:
        "修正版は保存済みです。Taskの通知を更新できません。再読み込みして現在の状態を確認してください。"}}})();
    this.revisions.set(id, { fingerprint, promise: operation });
    try { return await operation; } finally { this.revisions.delete(id); }
  }
  private async registerResultRevisionOnce(run: CatalogRun, feedbackIds: string[]): Promise<TaskRunView> {
    const {previous,state,reviewStateSha256}=await this.withResultSource(async()=>{
    const previous = await this.ensureReview(run);
    if(previous?.schema!=="negi-task-review/1")throw Error("Checkout revisions require a Git result review");
    const state = (await this.ledger(run).read()).state;
    if (!previous || !state || state.status !== "ready_for_review" || state.acceptedBy !== null ||
        state.stopReason?.startsWith("Human acceptance revoked:")) throw new Error("Task revision requires an unaccepted verified result");
    const review = await this.reviews!.snapshot(previous.review.id,{includeRelations:false});
    if (review.status !== "awaiting_review" || !feedbackIds.every((id) => review.feedback.some((item) =>
      item.id === id && item.kind === "correction" && item.targetSha256 === previous.review.verifiedArtifactSha256 &&
      (item.authenticated || (item.source === "agent" && item.text !== null)))))
      throw new Error("Task revision requires authenticated or pinned agent corrections targeting the current artifact");
    const outstanding=review.feedback.filter(item=>item.kind==="correction"&&item.targetSha256===previous.review.verifiedArtifactSha256);
    if (outstanding.length > MAX_ARTIFACT_CORRECTIONS)
      throw Error("訂正指摘が既存の修正版の上限を超えています。元の成果と全指摘を保持し、新しい固定Task契約で修正してください。");
    if(outstanding.some(item=>!feedbackIds.includes(item.id)))throw Error("Task revision must address every current correction");
    if(review.feedback.some(item=>item.kind==="new_requirement"&&item.scope==="current_task"&&
      item.targetSha256===previous.review.verifiedArtifactSha256))throw Error("New Task requirements need a new fixed contract");
    const reviewStateSha256=hash(JSON.stringify(await this.reviews!.readState(previous.review.id)));
    return{previous,state,reviewStateSha256};
    });
    let changed = false;
    try { await verifyTaskReviewCheckout(run.config, previous); } catch { changed = true; }
    if (!changed) throw new Error("Task result has not changed; do not repeat verification");
    if (hash(await readFile(run.config.snapshot)) !== run.snapshotSha256) throw new Error("Task snapshot changed before revision");
    const prepared = this.runtime.prepareRevision ? await this.runtime.prepareRevision(run.config, state) : {
      config: run.config, contract: await loadVaultTaskContract(run.config.vault, run.config.snapshot, run.config.checkout,
        undefined, { baseSha: state.contract.baseSha, sha256: state.contract.sha256 }) };
    if (prepared.contract.sha256 !== state.contract.sha256 || prepared.contract.version !== state.contract.version ||
        prepared.contract.baseSha !== state.contract.baseSha) throw new Error("Task revision changed its fixed contract");
    assertVerificationCoverage(prepared.contract.verification, run.config.verification);
    await assertVaultRunOutputPaths(run.config);
    const number = (previous.revision ?? 0) + 1;
    if (number > 99) throw new Error("Task revision limit reached");
    const schedule = (await this.scheduler.read()).state;
    const parent = schedule?.entries.find((entry) => entry.work.id === run.config.runId);
    if (!parent || "schema" in parent.work || !["verified", "failed"].includes(parent.status))
      throw new Error("Task revision requires a terminal legacy registration; versioned revision is held");
    const validationWorkId = `${run.config.runId}:local-revision-${number}`;
    await this.scheduler.append({ key: `${validationWorkId}:submit`, at: new Date().toISOString(),
      action: { type: "submit", work: { ...parent.work, execution: "direct", id: validationWorkId, parentId: run.config.runId, dependencies: [] } } });
    try { await this.scheduler.claim(validationWorkId, `${validationWorkId}:local-dispatch`); }
    catch (error) {
      await this.scheduler.append({ key: `${validationWorkId}:cancel-before-checks`, at: new Date().toISOString(), action: {
        type: "cancel_queued", workId: validationWorkId, reason: "Local validation could not acquire the shared execution slot" } });
      throw error;
    }
    try {
    const checkoutBeforeChecks=await taskReviewCheckoutFingerprint(run.config);
    const verification = await verifyVaultRun(prepared, undefined, `verification-r${number}.json`);
    if (verification.outcome !== "passed") {
      await this.scheduler.append({ key: `${validationWorkId}:failed`, at: new Date().toISOString(), action: {
        type: "settle", workId: validationWorkId, outcome: "failed", evidenceRef: verification.evidenceRef, actualCostUsd: null } });
      throw new Error("Task revision verification failed; preserve and inspect its evidence");
    }
    return await this.withResultSource(async()=>{
    const current=(await this.ledger(run).read()).state, currentReview=await this.reviews!.snapshot(previous.review.id,{includeRelations:false});
    if(JSON.stringify(current)!==JSON.stringify(state)||currentReview.status!=="awaiting_review"||
      currentReview.artifactSha256!==previous.review.verifiedArtifactSha256||
      hash(JSON.stringify(await this.reviews!.readState(previous.review.id)))!==reviewStateSha256||
      await taskReviewCheckoutFingerprint(run.config)!==checkoutBeforeChecks){
      await this.scheduler.append({key:`${validationWorkId}:source-changed`,at:new Date().toISOString(),action:{
        type:"settle",workId:validationWorkId,outcome:"failed",evidenceRef:verification.evidenceRef,actualCostUsd:null}});
      throw Error("Task result or review changed during revision verification; no revision was adopted");
    }
    const revised = structuredClone(state); revised.verification = verification;
    const manifest = await captureTaskReview(run.config, run.configSha256, run.title, revised, { revision: number, deferLedger: true });
    if(await taskReviewCheckoutFingerprint(run.config)!==checkoutBeforeChecks)throw Error("Task checkout changed during revision capture; inspect partial evidence");
    const journal: TaskRevisionJournal = { schema: "negi-task-revision/1", number, runId: run.config.runId,
      configSha256: run.configSha256, contractSha256: state.contract.sha256, contractVersion: state.contract.version,
      baseSha: state.contract.baseSha, fromManifestSha256: taskRevisionHash(await readFile(join(run.config.outputDir, taskManifestName(number - 1)))),
      manifestSha256: taskRevisionHash(await readFile(join(run.config.outputDir, taskManifestName(number)))),
      fromArtifactSha256: previous.review.verifiedArtifactSha256, artifactSha256: manifest.review.verifiedArtifactSha256,
      objectiveId: `${state.contract.vaultId}@${state.contract.version}:${state.contract.sha256}`,
      feedbackIds, fromEvidenceRef: state.verification!.evidenceRef, evidenceRef: verification.evidenceRef,
      at: new Date().toISOString(), modelTurnStarted: false, validationWorkId };
    await writeNew(join(run.config.outputDir, `revision-${number}.json`), journal);
    const pinned = await readTaskRevision(run.config, run.configSha256, number);
    await writeTaskRevisionPointer(run.config, pinned);
    this.manifests.delete(run.config.runId);
    await this.ensureReview(run);
    return this.snapshot(run.config.runId);
    });
    } catch (error) {
      // A complete journal can be replayed on reload. Earlier failures keep the
      // lease reserved for inspection, since partially saved evidence is uncertain.
      let durable = false;
      try { await readTaskRevision(run.config, run.configSha256, number); durable = true; } catch { /* incomplete */ }
      const child = (await this.scheduler.read()).state?.entries.find((entry) => entry.work.id === validationWorkId);
      if (!durable && child?.status === "running") await this.scheduler.append({
        key: `${validationWorkId}:unknown`, at: new Date().toISOString(), action: {
          type: "unknown", workId: validationWorkId,
          reason: "Local revision stopped before its durable journal; preserve evidence and reconcile manually" } });
      this.manifests.delete(run.config.runId);
      throw error;
    }
  }
  private async verifyOperationDecision(run: CatalogRun, event: TaskEvent, state: TaskSnapshot): Promise<boolean> {
    if (event.action.type !== "decide_approval") return false;
    const action = event.action, id = action.approvalRef?.match(/^user:task-operation:([0-9a-f-]{36})$/i)?.[1];
    if (!id) return false;
    const receipt = await this.operationProofs.read(id);
    const approval = state.approvals.find((item) => item.id === action.approvalId);
    if (!approval) return false;
    const { decision: _decision, ...scope } = approval;
    return Boolean(receipt && receipt.action === "operation" && receipt.caseId === run.config.runId &&
      receipt.runId === state.runId && receipt.at === event.at && receipt.artifactSha256 === hash(JSON.stringify(scope)) &&
      receipt.data.configSha256 === run.configSha256 && receipt.data.approvalId === action.approvalId &&
      receipt.data.attemptId === action.attemptId && receipt.data.threadId === action.threadId &&
      receipt.data.turnId === action.turnId && receipt.data.operation === action.operation &&
      receipt.data.target === action.target && receipt.data.decision === action.decision &&
      event.key === `task-operation:${receipt.id}`);
  }
  private async verifyHumanDecision(run: CatalogRun, event: TaskEvent, state: TaskSnapshot, registeredManifest?:RegisteredTaskReview): Promise<boolean> {
    const manifest = registeredManifest??this.manifests.get(run.config.runId);
    if (!this.reviews || !manifest ||
        (event.action.type !== "accept" && event.action.type !== "revoke_acceptance")) return false;
    const ref = event.action.type === "accept" ? event.action.reviewer : event.action.reasonRef;
    const receipt = await this.reviews.receipt(ref);
    const kind = event.action.type === "accept" ? "accept" : "revoke";
    return Boolean(receipt && receipt.action === kind && receipt.caseId === manifest.review.id &&
      receipt.runId === state.runId && state.runId === run.config.runId && receipt.at === event.at &&
      receipt.artifactSha256 === manifest.review.verifiedArtifactSha256 &&
      state.contract.sha256 === run.contract.sha256 && state.contract.version === run.contract.version &&
      state.contract.baseSha === manifest.baseSha && event.key === `task-human:${receipt.id}:${kind}` &&
      (kind === "revoke" || (receipt.data.evidenceSha256 === manifest.review.evidenceSha256 &&
        state.verification?.evidenceRef === `${manifest.review.evidencePath}#sha256=${manifest.review.evidenceSha256}`)));
  }
  private async syncReview(run: CatalogRun, manifest: RegisteredTaskReview): Promise<void> {
    const review=await this.reviews!.readState(manifest.review.id),state=(await this.ledger(run).read()).state;
    if(state&&!((review.acceptance&&state.status==="ready_for_review"&&!state.stopReason?.startsWith("Human acceptance revoked:"))||
      (review.revoked&&state.status==="accepted")))return;
    return this.withResultSource(()=>this.syncReviewLocked(run,manifest));
  }
  private async syncReviewLocked(run: CatalogRun, manifest: RegisteredTaskReview): Promise<void> {
    const pending = this.reviewSyncs.get(run.config.runId);
    if (pending) return pending;
    const operation = this.syncReviewOnce(run, manifest);
    this.reviewSyncs.set(run.config.runId, operation);
    try { await operation; } finally { this.reviewSyncs.delete(run.config.runId); }
  }
  private async syncReviewOnce(run: CatalogRun, manifest: RegisteredTaskReview): Promise<void> {
    const review = await this.reviews!.readState(manifest.review.id);
    const ledger = this.ledger(run);
    let state = (await ledger.read()).state;
    if (!state) throw new Error("Task review has no corresponding execution ledger");
    if (review.acceptance && state.status === "ready_for_review" && !state.stopReason?.startsWith("Human acceptance revoked:")) {
      const ref = review.acceptance.approvalRef, receipt = await this.reviews!.receipt(ref);
      if (!receipt) throw new Error("Task acceptance proof unavailable");
      state = await ledger.append({ key: `task-human:${receipt.id}:accept`, at: receipt.at,
        action: { type: "accept", reviewer: ref } });
    }
    if (review.revoked && state.status === "accepted") {
      const ref = review.revoked.reasonRef, receipt = await this.reviews!.receipt(ref);
      if (!receipt) throw new Error("Task revocation proof unavailable");
      await ledger.append({ key: `task-human:${receipt.id}:revoke`, at: receipt.at,
        action: { type: "revoke_acceptance", reasonRef: ref } });
    }
  }
  private registered(id: string): CatalogRun {
    const run = this.runs.find((item) => item.config.runId === id);
    if (!run) throw new Error("Task run is not registered");
    return run;
  }
  private requestPath(id: string): string { return join(this.root, `${id}.request.json`); }
  private async request(run: CatalogRun): Promise<StartRequest | null> {
    const value = await readJson(this.requestPath(run.config.runId)) as StartRequest | null;
    if (value && (value.runId !== run.config.runId || value.configSha256 !== run.configSha256 ||
        !isReviewRequestId(value.requestId) || !Number.isFinite(Date.parse(value.at))))
      throw new Error("Stored Task request differs from the registered configuration");
    if (value?.requestedBy !== undefined) checkedOrigin(value!.requestedBy!);
    return value;
  }
  async snapshot(id: string): Promise<TaskRunView> {
    if (this.versioned?.has(id)) return this.versioned.snapshot(id);
    return this.snapshotOnce(id, true);
  }
  private async snapshotOnce(id: string, synchronizeReview: boolean): Promise<TaskRunView> {
    const run = this.registered(id);
    const request = await this.request(run);
    let state = (await this.ledger(run).read()).state;
    const schedule=await this.scheduler.read(),entry=schedule.state?.entries.find((item)=>item.work.id===id);
    const closedProjection=Boolean(entry?.status==="cancelled"&&entry.claimKey===null&&entry.evidenceRef?.startsWith("user:preflight-close:"));
    let preflightClosed=false;
    if(closedProjection)try{preflightClosed=await this.preflightRecovery.verifyClosed(this.preflightSource(run),entry!,schedule.events)}catch{}
    const active = this.active.get(id);
    // This server still owns preflight after persisting the request. A reader
    // without that live operation must keep the missing submission uncertain.
    const preparing = Boolean(request && this.starts.has(id) && !state && !entry);
    // A running/queued Task has no result adoption to perform. Its status read
    // must remain available while another accepted baseline holds the gate.
    const executing=Boolean(active||preparing||entry?.status==="queued");
    let manifest:RegisteredTaskReview|null=null,manifestHeld=false;
    try{manifest = closedProjection ? null : executing || !synchronizeReview ? this.manifests.get(id)??null : await this.ensureReview(run);}
    catch(error){if(run.config.taskMode!=="read_only_research")throw error;manifestHeld=true;}
    if (manifest&&!executing&&synchronizeReview) { await this.syncReview(run, manifest); state=(await this.ledger(run).read()).state; }
    const error = await readJson(join(this.root, `${id}.error.json`)) as { error?: string } | null;
    const interrupted = !active && entry && ["running", "needs_reconciliation"].includes(entry.status);
    let status = interrupted ? "needs_reconciliation" : state?.status ?? entry?.status ??
      (request ? error ? "preflight_failed" : preparing ? "queued" : "needs_reconciliation" : "not_started");
    if(closedProjection&&!preflightClosed)status="needs_reconciliation";
    let reviewError: string | null = manifestHeld?"調査成果の固定版と検証記録を照合できません。元の成果を保持し、記録を確認してください。":null;
    if(manifestHeld&&state?.verification?.outcome==="passed")status="artifact_changed";
    if (manifest) {
      const review = await this.reviews!.snapshot(manifest.review.id,{includeRelations:false, includeFeedback:false});
      if (review.status === "revoked") status = "review_revoked";
      else if (review.integrityError) status = review.qualityIssue && !review.artifactChanged ? "quality_issue" : "artifact_changed";
      reviewError = review.integrityError;
    } else if (!reviewError&&state?.status === "ready_for_review" && this.reviews)
      reviewError = run.config.taskMode==="read_only_research"?"調査成果のレビューを登録できませんでした。元の成果と検証記録を確認してください。":
        "Webレビュー用の固定差分を生成できませんでした。ローカルの成果と検証証拠を確認してください。";
    const scope = run.contract.scope as { allowedPaths?: string[]; out?: string[] } | undefined;
    let startError:string|null=null;
    if(!request&&!entry&&!state&&!this.closing)try{startError=await this.startChecks.get(id)?.()??null}
    catch{startError="開始条件を照合できません。契約案の状態を確認してください。"}
    if(run.config.taskMode==="read_only_research"&&!this.reviews)startError="調査成果のレビューを準備してから開始してください。";
    if(run.config.lunaPolicy && !this.approvedResearchPolicy && !request && !entry && !state)
      startError="調査の設定を確認できません。比較画面と管理設定を確認してください。";
    // The default native composition must expose its hold before creating an
    // execution request. Trusted synthetic runtimes can still exercise review
    // flows; the unconditional native prepare/execute/client gates own safety.
    const nativeResearch=run.config.taskMode==="read_only_research"&&
      (this.runtime.prepare===prepareVaultRun||this.runtime.execute===executeVaultRun);
    const startHoldReason=this.schedulingGate.held&&!active&&!preparing&&(!request&&!state||entry?.status==="queued")?EXECUTION_SCHEDULING_HELD_NOTE:nativeResearch&&!request&&!entry&&!state?
      "Lunaの調査は準備中のため、まだ開始できません。契約と保存済みの成果は確認できます。":
      run.config.taskMode==="integration_resolution"&&!this.admissionGuards.has(id)?
      "元成果を照合する契約サービスを復元してから開始できます。":null;
    return { id, title: run.title, configSha256: run.configSha256,
      project: run.contract.project as string, objective: run.contract.objective as string,
      taskId: run.contract.vaultId as string, version: run.contract.version as number,
      baseSha: run.contract.baseSha as string, checkout: run.config.checkout,
      acceptance: run.contract.acceptance as string[], allowedPaths: scope?.allowedPaths ?? [],
      outOfScope: scope?.out ?? [], invariants: run.contract.invariants as string[] ?? [],
      verification: run.contract.verification as string[], astra: run.config.astra, sol: run.config.sol,
      ...(run.config.taskMode==="read_only_research"?{taskMode:run.config.taskMode,luna:run.config.luna}:{}),
      ...(run.config.lunaPolicy?{lunaPolicy:run.config.lunaPolicy}:{}),
      ...(state?.contract.workerProfileSelection?{workerProfileSelection:structuredClone(state.contract.workerProfileSelection)}:{}),
      status, executionPhase: entry?.phase ?? null, canStart: !request && !entry && !state && !this.closing && !startError && !startHoldReason,
      ...(startHoldReason?{startHoldReason}:{}),
      canStop: Boolean(active || entry?.status === "queued"), live: Boolean(active || preparing && !error),
      stopRequested: active?.controller.signal.aborted ?? false,
      error: closedProjection&&!preflightClosed ? "終了判断の署名記録を照合できません。元の記録を保持して保存状態を確認してください。" :
        preflightClosed ? entry?.reason ?? null : error?.error ?? reviewError ?? state?.stopReason ?? entry?.reason ?? startError,
      canInspectPreflight:Boolean(request&&error&&!state&&!entry&&!this.starts.has(id)&&!this.closing),preflightClosed,
      preflightCloseHeld:closedProjection&&!preflightClosed,
      verificationOutcome: closedProjection?null:state?.verification?.outcome ?? null, acceptedBy: closedProjection?null:state?.acceptedBy ?? null,
      attempts: state?.attempts.map((attempt) => ({ role: attempt.role,
        model: attempt.resolvedModel ?? attempt.requestedModel, state: attempt.state, usage: attempt.usage })) ?? [],
      reviewId: manifest?.review.id ?? null,
      resultRevisionCount: state?.resultRevisions?.length ?? 0,
      ...(request?.requestedBy ? { requestedBy: structuredClone(request.requestedBy) } : {}),
      approvals: (state?.approvals ?? []).filter((approval) => approval.decision === "pending").map((approval) => {
        const { decision: _decision, ...scope } = approval;
        return { ...scope, approvalSha256: hash(JSON.stringify(scope)),
          canDecide: Boolean(active && !active.controller.signal.aborted &&
            this.approvals.get(id)?.has(approval.id) && Date.now() < Date.parse(approval.expiresAt)) };
      }) };
  }
  async start(id: string, configSha256: string, requestId: string,
              requestedBy: TaskRequestOrigin = { kind: "browser" }): Promise<TaskRunView> {
    if (this.versioned?.has(id)) return this.versioned.start(id, configSha256, requestId, checkedOrigin(requestedBy));
    const run = this.registered(id);
    const origin = checkedOrigin(requestedBy);
    if (this.closing || configSha256 !== run.configSha256 || !isReviewRequestId(requestId)) throw new Error("Task request identity invalid");
    const existing = await this.request(run);
    if (existing) {
      if (existing.requestId !== requestId.toLowerCase() || (existing.requestedBy &&
          JSON.stringify(existing.requestedBy) !== JSON.stringify(origin))) throw new Error("Task was already requested; inspect the existing run");
      return this.snapshot(id);
    }
    if (this.starts.has(id)) { await this.starts.get(id); return this.start(id, configSha256, requestId, origin); }
    const operation = this.startNew(run, requestId.toLowerCase(), origin);
    this.starts.set(id, operation);
    try { return await operation; } finally { this.starts.delete(id); }
  }
  private async startNew(run: CatalogRun, requestId: string, requestedBy: TaskRequestOrigin): Promise<TaskRunView> {
    const guard=this.admissionGuards.get(run.config.runId),operation=()=>withTaskPreflightLock(this.root,run.config.runId,run.configSha256,
      ()=>this.startNewOnce(run,requestId,requestedBy));
    await this.configurationAdmission(()=>guard?guard(operation):operation());
    // Notification/status reads run after the configuration writer and preflight
    // owner have been released. A failed helper read cannot hold that writer.
    await this.publishResult(run.config.runId).catch(()=>{});
    this.wake();return this.snapshot(run.config.runId);
  }
  private async startNewOnce(run: CatalogRun, requestId: string, requestedBy: TaskRequestOrigin): Promise<void> {
    const id = run.config.runId;
    if (!(await this.snapshot(id)).canStart) throw new Error("Task cannot be dispatched again");
    await writeNew(this.requestPath(id), { runId: id, requestId, configSha256: run.configSha256,
      requestedBy, at: new Date().toISOString() });
    let stage: "prepare" | "scheduler_submission" = "prepare";
    try {
      if (hash(await readFile(run.config.snapshot)) !== run.snapshotSha256) throw new Error("Task snapshot changed");
      const prepared = await this.runtime.prepare(run.config);
      if (this.closing) throw new Error("Server stopped before Task submission");
      stage = "scheduler_submission";
      await this.runtime.submit(prepared, this.scheduler);
      this.prepared.set(id, prepared);
    } catch (cause) {
      const detail = cause instanceof Error ? cause : new Error("Non-Error preflight failure");
      const rawCode = (detail as NodeJS.ErrnoException).code;
      const code = ["ENOENT", "EEXIST", "EPERM", "EACCES", "EIO", "ENOSPC", "ETIMEDOUT", "SQLITE_BUSY", "SQLITE_LOCKED"].includes(rawCode ?? "")
        ? rawCode : detail.name === "MasterStorageHeldError" ? "STORAGE_HELD" : "PREFLIGHT_ERROR";
      // Persist before any journal/helper observation. A failure alone cannot
      // establish absence of a scheduler intent or permit another dispatch.
      await writeNew(join(this.root, `${id}.error.json`), { error: "実行前の確認に失敗しました。契約・認証・checkout・台帳を確認してください。",
        failure: { schema: "negi-task-preflight-failure/1", stage, code, at: new Date().toISOString(), schedulerSubmission: "unknown",
          classificationSha256: hash(JSON.stringify({ stage, code })) } });
    }
  }
  private async pump(): Promise<void> {
    if (this.closing || this.schedulingGate.held) return;
    void this.versioned?.pump().catch(() => {});
    if (this.pumping) { this.pumpAgain = true; return; }
    this.pumping = true;
    let finishPump!: () => void;
    this.pumpFinished = new Promise(resolve => { finishPump = resolve; });
    try {
      const state = (await this.scheduler.read()).state;
      if (!state || this.closing) return;
      for (const [id, prepared] of this.prepared) {
        const entry = state.entries.find((item) => item.work.id === id);
        if (this.active.has(id) || !entry || !schedulerWorkEligible(state, entry)) continue;
        if(prepared.config.taskMode==="integration_resolution"&&!this.admissionGuards.has(id))continue;
        const controller = new AbortController();
        let owner: TaskExecutionOwner | undefined;
        const promise = Promise.resolve().then(async () => {
          owner = await TaskExecutionOwner.acquire(prepared.config.outputDir, id, this.registered(id).configSha256, `${id}:dispatch`);
          return this.runtime.execute(prepared, this.scheduler, controller.signal, {
          executionOwner: owner,
          admit:this.admissionGuards.has(id)?operation=>this.admitWhenAvailable(id,operation,controller.signal,
            Date.now()+prepared.contract.limits.timeLimitMinutes*60_000):undefined,
          onCapacityReleased: async () => {this.wake();},
          knowledgeProofDirectory: this.knowledgeProofDirectory,
          approvedResearchPolicy: this.approvedResearchPolicy,
          contextCacheDirectory: join(this.root, "context-cache"),
          verifyApproval: ({ event, state }) => this.verifyOperationDecision(this.registered(id), event, state),
          onApproval: (approval, decide) => {
            if (!this.approvals.has(id)) this.approvals.set(id, new Map());
            this.approvals.get(id)!.set(approval.id, { approval: structuredClone(approval), decide });
          } }); })
          .then(async (result) => {
            if (result.status === "ready_for_review" && this.reviews) {
              try {
                const run = this.registered(id);
                if(prepared.config.taskMode!=="read_only_research")await captureTaskReview(prepared.config, run.configSha256, run.title, result);
                await this.ensureReview(run);
              } catch { /* execution remains unaccepted; the Task view shows the missing preview */ }
            }
          })
          .catch(async () => {
            const current = (await this.scheduler.read()).state?.entries.find((item) => item.work.id === id);
            if(current?.status==="queued"&&this.admissionGuards.has(id)){
              await writeNew(join(this.root,`${id}.error.json`),{error:"先行成果の受入・版または実行前の照合を確認してください。モデルは開始していません。"});
              await this.scheduler.append({key:`${id}:admission-held`,at:new Date().toISOString(),action:{type:"cancel_queued",workId:id,reason:"Integration baseline admission was not confirmed before provider startup"}});
            }
            if (current?.status === "running") await this.scheduler.append({ key: `${id}:ui-unknown`, at: new Date().toISOString(),
              action: { type: "unknown", workId: id, reason: "UI runner stopped without a confirmed terminal outcome" } });
          }).finally(async () => {
            try { await owner?.finish(); } finally {
              this.active.delete(id); this.prepared.delete(id); this.approvals.delete(id);
            }
            try { await this.publishResult(id); } catch { /* durable Task facts remain available for recovery */ }
            this.wake();
          }).catch(() => {});
        this.active.set(id, { controller, promise });
        this.settlements.add(promise);
        void promise.then(() => this.settlements.delete(promise));
        // Read fresh capacity after the next dispatch claim rather than using this snapshot again.
        break;
      }
    } finally {
      this.pumping = false;
      finishPump();
      if (this.pumpAgain) { this.pumpAgain = false; this.wake(); }
    }
  }
  private async admitWhenAvailable<T>(id:string,operation:()=>Promise<T>,signal:AbortSignal,deadline:number):Promise<T> {
    for(;;){
      if(signal.aborted||this.closing||Date.now()>=deadline)throw Error("Task stopped before integration admission");
      try{return await this.admissionGuards.get(id)!(()=>{
        if(signal.aborted||this.closing||Date.now()>=deadline)throw Error("Task stopped before provider admission");
        return operation();
      })}
      catch(error){if(!(error instanceof ReviewDecisionBusyError))throw error;await wait(100,undefined,{signal})}
    }
  }
  async stop(id: string, configSha256: string): Promise<TaskRunView> {
    if (this.versioned?.has(id)) return this.versioned.stop(id, configSha256);
    const run = this.registered(id);
    if (configSha256 !== run.configSha256) throw new Error("Task stop target changed");
    const active = this.active.get(id);
    if (active) active.controller.abort();
    else {
      const entry = (await this.scheduler.read()).state?.entries.find((item) => item.work.id === id);
      if (entry?.status === "queued") {
        this.prepared.delete(id);
        await this.scheduler.append({ key: `${id}:ui-cancel`, at: new Date().toISOString(),
          action: { type: "cancel_queued", workId: id, reason: "Authenticated browser requested cancellation" } });
        await this.publishResult(id);
      } else throw new Error("No live process handle; inspect provider and checkout before reconciliation");
    }
    return this.snapshot(id);
  }
  async decideApproval(id: string, configSha256: string, requestId: string, approvalId: string,
    approvalSha256: string, decision: "allow" | "deny"): Promise<TaskRunView> {
    const run = this.registered(id), active = this.active.get(id);
    const handle = this.approvals.get(id)?.get(approvalId);
    if (!active || active.controller.signal.aborted || !handle || configSha256 !== run.configSha256 ||
        !isReviewRequestId(requestId) || !["allow", "deny"].includes(decision) ||
        (decision === "allow" && handle.approval.targetKnown !== true) ||
        hash(JSON.stringify(handle.approval)) !== approvalSha256 || Date.now() > Date.parse(handle.approval.expiresAt))
      throw new Error("Operation approval is expired, changed or has no live provider handle");
    const approval = handle.approval;
    const receipt = await this.operationProofs.create({ id: requestId, action: "operation", caseId: id,
      runId: id, artifactSha256: approvalSha256, verificationRef: null,
      data: { configSha256, approvalId, attemptId: approval.attemptId, threadId: approval.threadId,
        turnId: approval.turnId, operation: approval.operation, target: approval.target, decision } });
    await handle.decide(decision === "allow", `user:task-operation:${receipt.id}`, receipt.at, receipt.id);
    this.approvals.get(id)?.delete(approvalId);
    return this.snapshot(id);
  }
  async close(): Promise<void> {
    this.closing = true;
    await this.reviewConnection;
    await this.versioned?.close();
    for (const entry of this.active.values()) entry.controller.abort();
    // An idle pump can still own an indexed Scheduler read before it has an
    // active Task/settlement. Drain that read before the host checks its leases.
    await Promise.allSettled([this.pumpFinished,...this.starts.values(),...this.settlements]);
    this.detachReviewResults?.();this.detachReviewResults=null;
  }
}

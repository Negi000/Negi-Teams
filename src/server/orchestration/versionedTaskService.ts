import { verifyVersionedTaskHumanDecisionEvidence } from "./versionedTaskLedgerEvidence.ts";
// V2 service participant. Shares the real scheduler with legacy Tasks, but keeps
// model bindings, requests, state and execution authority in their native shape.
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { lstat, mkdir, open, readdir, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { FileScheduler, schedulerWorkEligible, versionedTaskRevisionWorkFromId, versionedTaskScheduledWork, versionedTaskSchedulerEvent, type ScheduledEntry } from "./scheduler.ts";
import { parseVersionedTaskExecutionConfig, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { inspectVersionedTaskExecutionOwner, type TaskExecutionOwner, type VersionedTaskExecutionIdentity } from "./taskExecutionOwner.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { withTaskPreflightLock } from "./taskPreflightRecovery.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import type { LegacyTaskRunView, TaskRequestOrigin } from "./taskService.ts";
import { VersionedTaskAuthority, type PreparedTaskWorktree } from "./versionedTaskAuthority.ts";
import { openVersionedTaskLedger, prepareVersionedTask, readVersionedTask, runVersionedTask,
  type TaskRuntimeLaunchContext, type VersionedTaskProcess, type VersionedTaskRunnerOptions } from "./versionedTaskRunner.ts";
import { versionedTaskEvent, type VersionedContractRef, type VersionedTaskSnapshot, type VersionedTaskVerifier } from "./versionedTaskLedger.ts";
import { LocalReviewService, type ReviewRegistrationBindings } from "./reviewService.ts";
import { captureVersionedGitResult, captureVersionedTaskReview, verifyVersionedTaskReview, versionedTaskReviewPresentation, versionedTaskReviewPackage, type VersionedTaskReviewManifest } from "./versionedTaskReview.ts";
import { captureTaskApplication, TaskApplicationConflict } from "./versionedTaskApplication.ts";
import type { TaskApplicationPreview, TaskApplicationActionHistory, TaskApplicationActionResult } from "../../shared/taskApplication.ts";
import { applicationActionId, applicationActionExists, applicationActionHistory, readApplicationAction, applicationUndoActionPreview, applicationUndoAlreadyRequested } from "./taskApplicationActions.ts";
import { executeTaskApplication } from "./taskApplicationExecution.ts";
import { confirmTaskApplicationUndo, executeTaskApplicationUndo } from "./taskApplicationUndoExecution.ts";
import type { TaskApplicationPublicationPage, TaskApplicationPublicationResult } from "../../shared/taskApplicationRecovery.ts";
import { taskApplicationPublicationPage, recoverTaskApplicationPublication,taskApplicationNativeRecoveryPreview,recoverTaskApplicationNativeRequest } from "./taskApplicationPublicationService.ts";
import type { TaskResultSource } from "./taskResults.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import type { TaskResultExecution } from "../../shared/taskResults.ts";
import type { VerifiedVersionedTaskRevision, VersionedTaskRevisionReader, VersionedTaskRevisionReviewManifest } from "./versionedTaskRevision.ts";
import { versionedTaskRevisionPublisher } from "./versionedTaskRevisionPublisher.ts";
import { versionedTaskRevisionValidator } from "./versionedTaskRevisionValidation.ts";
import { revisionValidationPhaseId } from "./versionedTaskRevisionIdentity.ts";
import { readVersionedTaskRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { assertRevisionCandidateNotCommitted } from "./versionedTaskRevisionAbandonment.ts";
import type { TaskRevisionCandidatePage, TaskRevisionCandidateView } from "../../shared/taskRevisionCandidates.ts";
import type { TaskRevisionPublicationRepairPage } from "../../shared/taskRevisionPublicationRepairs.ts";
import type { TaskOwnerRecoveryPreview, TaskOwnerRecoveryResult } from "../../shared/taskOwnerRecovery.ts";
import { inspectOriginalTaskOwnerRecovery, publishOriginalTaskOwnerFinish, recoverOriginalTaskOwner } from "./versionedTaskOwnerRecovery.ts";
import { TaskModelCorrectionActions } from "./taskModelCorrectionActions.ts";
import { ExecutionSchedulingGate, EXECUTION_SCHEDULING_HELD_NOTE, type ExecutionScheduling } from "./executionScheduling.ts";

type CurrentReviewManifest = VersionedTaskReviewManifest | VersionedTaskRevisionReviewManifest;
interface ReviewReadPreparation {
  ledger: Awaited<ReturnType<typeof openVersionedTaskLedger>>;
  saved: Awaited<ReturnType<Awaited<ReturnType<typeof openVersionedTaskLedger>>["read"]>>;
  alreadyReady: CurrentReviewManifest | null;
  bindings?: ReviewRegistrationBindings;
}

type RoleDisplay = { model: string; effort: string | null; profileId: string; profileVersion: number };
type ImplementerSettingsDisplay = { providerId: string; model: string; effort: string | null };
export interface VersionedTaskRunView extends Omit<LegacyTaskRunView, "astra" | "sol" | "luna" | "taskMode" | "lunaPolicy" | "workerProfileSelection"> {
  executionSchema: "negi-task-execution/2";
  /** The result is still being saved to the shared queue or published to its recipient. */
  completionPending: boolean;
  roleProfiles: { coordinator: RoleDisplay; implementer: RoleDisplay };
  implementerSettings: {
    requested: ImplementerSettingsDisplay;
    observed: ImplementerSettingsDisplay | null;
    status: "observed" | "not_observed" | "unavailable";
  };
  canInspectReconciliation: false;
  canManageRevisionCandidates: boolean;
  canCorrectModel: boolean;
}
interface TaskSnapshotProjection {
  view: VersionedTaskRunView;
  /** Invocation-local facts; absent after failed Task/authority/scheduler reads. */
  source: { state: VersionedTaskSnapshot | null; entry: ScheduledEntry | null } | null;
}
export interface VersionedTaskServiceParticipant {
  authority: VersionedTaskAuthority;
  proofs: HumanReviewProofStore;
  turnTimeoutMs: number;
  /** Trusted test/host dependencies, never configuration or HTTP payloads. */
  launch?: VersionedTaskRunnerOptions["launch"];
  /** Trusted host composition only. Selects the mandatory original factory
   * route; the callback itself grants no participant/account authority. The
   * service supplies its exact original worktree and workflow-issued context. */
  launchPrepared?: (owner: TaskExecutionOwner, worktree: PreparedTaskWorktree, context: TaskRuntimeLaunchContext) => Promise<VersionedTaskProcess>;
  verify?: VersionedTaskRunnerOptions["verify"];
  reviews?: LocalReviewService;
  /** Shared signed reader only; never enables a revision/model writer. */
  revisionReader?: VersionedTaskRevisionReader;
  /** Explicit trusted-host opt-in for metadata abandonment only. Does not
   * enable adoption, model correction or arbitrary commands. HTTP still
   * requires the ordinary authenticated, same-origin Task endpoint. */
  localRevisionActions?: "candidate_abandonment/1";
  /** Separate trusted-host capability: finish an already signed publication.
   * Does not authorize a new adoption, model turn, check or lock deletion. */
  revisionPublicationRepair?: "committed-prefix/1";
  /** Trusted-host owner publication only; never grants scheduler settlement. */
  originalOwnerFinishPublication?: "signed-terminal/1";
  /** Separate trusted host capability. Parent-owned native reservations must
   * survive publisher exit through scheduler settlement. No provider retry. */
  originalOwnerRecovery?: "parent-held/1";
  /** Publish only an already observed, signed application/undo finish. Never
   * enables target application, undo, provider execution or guard removal. */
  applicationReleaseRecovery?: "signed-native-finish/1";
  applicationNativeRecovery?: "signed-terminal-dead-process/1";
  /** Separate local human action capability. Models cannot call this writer. */
  applicationActions?: "accepted-native-object/1";
  /** Dedicated model writer capability; revision readers alone grant no execution. */
  modelCorrectionActions?: "authenticated-model-revision/1";
}
interface Registration { schema: "negi-task-service-registration/2"; title: string; config: VersionedTaskExecutionConfig; configSha256: string }
interface Request { schema: "negi-task-start/2"; runId: string; configSha256: string; bindingHash: string;
  requestId: string; requestedBy: TaskRequestOrigin; at: string }
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalize = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, message: string): asserts value { if (!value) throw Error("V2 Task service: " + message); }
const recoveryNotes = Object.freeze({
  unavailable: "この作業では実行状態の復旧を利用できません。",
  held: "終了結果を確認できないため、復旧を保留しています。保存状態を確認してください。",
  recoverable: "終了を確認しました。保存済みの結果を使って実行状態を復旧できます。",
  recovered: "終了結果の反映を確認しました。Taskの現在地を確認できます。",
});
const sha256 = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
async function directory(path: string) {
  await mkdir(path, { recursive: true }); const info = await lstat(path);
  check(info.isDirectory() && !info.isSymbolicLink() && normalize(await realpath(path)) === normalize(path), "directory alias");
}
async function read(path: string): Promise<unknown | null> {
  try {
    const before = await lstat(path);
    check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1 && before.size <= 32_000 &&
      normalize(await realpath(path)) === normalize(path), "state file unsafe or oversized");
    const file = await open(path, "r");
    try {
      const first = await file.stat(), buffer = Buffer.alloc(32_001); let length = 0;
      check(first.dev === before.dev && first.ino === before.ino && first.nlink === 1 && first.size <= 32_000, "state file replaced");
      while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length);
        if (!part.bytesRead) break; length += part.bytesRead; }
      const last = await file.stat(), published = await lstat(path);
      check(length <= 32_000 && first.size === length && first.size === last.size && first.mtimeMs === last.mtimeMs &&
        published.dev === first.dev && published.ino === first.ino && published.nlink === 1 && last.nlink === 1 &&
        !published.isSymbolicLink() && published.size === last.size && published.mtimeMs === last.mtimeMs, "state file changed");
      return JSON.parse(buffer.subarray(0, length).toString("utf8"));
    } finally { await file.close(); }
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function save(path: string, value: unknown) {
  const existing = await read(path);
  if (existing !== null) { check(same(existing, value), "immutable state conflicts"); return; }
  const bytes = JSON.stringify(value) + "\n"; check(Buffer.byteLength(bytes) <= 32_000, "state exceeds bound");
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check(same(await read(path), value), "state changed after publication");
}
function origin(raw: TaskRequestOrigin): TaskRequestOrigin {
  if (raw?.kind === "browser" && Object.keys(raw).length === 1) return { kind: "browser" };
  check(raw?.kind === "master" && Object.keys(raw).length === 5 && [raw.masterId, raw.threadId, raw.turnId, raw.callId].every(value =>
    typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\0\r\n]/.test(value)), "request origin invalid");
  return structuredClone(raw);
}

export class VersionedTaskService {
  private readonly trace = new TaskExecutionTrace();
  private readonly schedulingGate = new ExecutionSchedulingGate();
  /** Host-owned wake policy, shared with the facade's generation lease. */
  bindExecutionScheduling(schedule:ExecutionScheduling):void{this.schedulingGate.bind(schedule);}
  holdExecutionScheduling():void{this.schedulingGate.hold();}
  private wake():void{this.schedulingGate.schedule(()=>{void this.pump().catch(()=>{});});}
  private schedulerWakeQueued = false;
  private detachScheduler?: () => void;
  private schedulerChanged(): void {
    if (this.closing || this.schedulerWakeQueued) return;
    this.schedulerWakeQueued = true;
    queueMicrotask(() => {
      // Reset before scheduling: a failed/deferred generation release must not
      // prevent a later durable scheduler change from arming another wake.
      this.schedulerWakeQueued = false;
      if (!this.closing) this.wake();
    });
  }
  private readonly runs = new Map<string, Registration>();
  private readonly contracts = new Map<string, VersionedContractRef>();
  private readonly active = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  private readonly finalizing = new Set<string>();
  private readonly ready = new Set<string>();
  private readonly errors = new Map<string, string>();
  private readonly starting = new Map<string, Promise<void>>();
  private readonly restoreErrors = new Set<string>();
  private readonly manifests = new Map<string, CurrentReviewManifest>();
  private readonly reviewRegistrations = new Map<string, { manifest: CurrentReviewManifest; bindings: ReviewRegistrationBindings; service: LocalReviewService }>();
  private readonly reviewOperations = new Map<string, Promise<CurrentReviewManifest | null>>();
  private readonly reviewReadOwners = new WeakMap<ReviewReadPreparation, { run: Registration; reviews: LocalReviewService }>();
  private readonly snapshotReaders = new Map<string, number>();
  private readonly runningOperations = new Set<Promise<unknown>>();
  private readonly revisionNotifications = new Map<string, Promise<void>>();
  private reviewConnection: Promise<void> = Promise.resolve();
  private reviews: LocalReviewService | null;
  private detachReviews?: () => void;
  private pumping = false;
  private pumpFinished: Promise<void> = Promise.resolve();
  private pumpAgain = false;
  private closing = false;
  private nativeRecoveryBusy=false;
  private readonly corrections = new Map<string, Promise<TaskModelCorrectionActions>>();
  private readonly correctionInstances = new Map<string, TaskModelCorrectionActions>();
  private constructor(private readonly root: string, private readonly scheduler: FileScheduler,
    private readonly participant: VersionedTaskServiceParticipant,
    private readonly validate: (config: VersionedTaskExecutionConfig, existing: VersionedTaskExecutionConfig[]) => void,
    private readonly capacityReleased: () => void,
    private readonly resultChanged: (id: string) => Promise<void>,
    private readonly resultChangedPreparesReview: boolean,
    private readonly publishResultsOnReviewConnection: boolean) { this.reviews = participant.reviews ?? null; }
  static assertParticipant(participant: VersionedTaskServiceParticipant) {
    check(participant.authority.approvalProofs === participant.proofs && Number.isSafeInteger(participant.turnTimeoutMs) &&
      participant.turnTimeoutMs > 0, "matching proof authority and bounds required");
    check(participant.launchPrepared === undefined || typeof participant.launchPrepared === "function" && participant.launch === undefined,
      "prepared factory launch must be exclusive; no legacy fallback");
    check(!participant.revisionReader || [participant.revisionReader.read, participant.revisionReader.verifyTask,
      participant.revisionReader.readCommitted, participant.revisionReader.readCandidateAbandonment,
      participant.revisionReader.verifyScheduler, participant.revisionReader.verifySchedulerCandidateAbandon]
      .every(fn => typeof fn === "function"), "revision reader participant invalid");
    check(participant.localRevisionActions === undefined || participant.localRevisionActions === "candidate_abandonment/1" &&
      Boolean(participant.revisionReader), "local revision action participant invalid");
    check(participant.revisionPublicationRepair === undefined || participant.revisionPublicationRepair === "committed-prefix/1" &&
      Boolean(participant.revisionReader), "publication repair participant invalid");
    check(participant.applicationReleaseRecovery === undefined || participant.applicationReleaseRecovery === "signed-native-finish/1",
      "application publication participant invalid");
    check(participant.applicationNativeRecovery===undefined||participant.applicationNativeRecovery==="signed-terminal-dead-process/1"&&participant.applicationReleaseRecovery==="signed-native-finish/1","application native recovery participant invalid");
    check(participant.applicationActions===undefined||participant.applicationActions==="accepted-native-object/1"&&participant.applicationNativeRecovery==="signed-terminal-dead-process/1"&&participant.applicationReleaseRecovery==="signed-native-finish/1","application action participant invalid");
    check(participant.modelCorrectionActions === undefined || participant.modelCorrectionActions === "authenticated-model-revision/1" &&
      Boolean(participant.revisionReader), "model correction participant invalid");
  }
  static async open(root: string, scheduler: FileScheduler, participant: VersionedTaskServiceParticipant,
    validate: (config: VersionedTaskExecutionConfig, existing: VersionedTaskExecutionConfig[]) => void, capacityReleased: () => void,
    resultChanged: (id: string) => Promise<void> = async () => {}, resultChangedPreparesReview = false,
    publishResultsOnReviewConnection = true) {
    this.assertParticipant(participant); check(scheduler.versionedTasks, "matching scheduler required");
    check(publishResultsOnReviewConnection || resultChangedPreparesReview, "host recovery must prepare the fixed review source");
    const service = new VersionedTaskService(join(root, "versioned-tasks"), scheduler, Object.freeze({ ...participant }), validate, capacityReleased,
      resultChanged, resultChangedPreparesReview, publishResultsOnReviewConnection);
    await directory(service.root); await directory(service.catalogRoot);
    await service.withCatalog(() => service.refreshRegistrations());
    // Recover only durable, never-dispatched requests. Attempt/owner/unknown
    // states remain visible and are not submitted to the runner again.
    for (const run of service.runs.values()) {
      if (!await service.request(run) || await service.marker(run, "stop") || await service.marker(run, "failure")) continue;
      try {
        const options = await service.options(run), { state } = await readVersionedTask(options);
        // Only never-dispatched work can rejoin the queue. An authenticated
        // terminal or attempted run needs no scheduler scan for this decision.
        if (state && (state.attempts.length || !["queued", "ready_for_worker"].includes(state.status))) continue;
        const entry = (await scheduler.read()).state?.entries.find(item => item.work.id === run.config.runId);
        if ((!entry || entry.status === "queued") &&
          await read(join(run.config.outputDir, "execution-owner.json")) === null && await read(join(run.config.outputDir, "execution-guard.lock")) === null) {
          await withTaskPreflightLock(service.root, run.config.runId, run.configSha256, () => prepareVersionedTask(options));
          service.ready.add(run.config.runId);
        }
      } catch {
        // Missing review authority during composition must not create a durable
        // execution failure for a completed run. Replay may resume after binding it.
        service.restoreErrors.add(run.config.runId);
        service.errors.set(run.config.runId, "固定された実行記録とレビュー権限の照合が必要です。元の成果を保持しています。");
      }
    }
    if (participant.reviews) await service.connectReviews(participant.reviews);
    const detachExternal = await scheduler.subscribeExternalChanges(() => service.schedulerChanged());
    const detachLocal = scheduler.subscribeChanges(() => service.schedulerChanged());
    service.detachScheduler = () => { detachLocal(); detachExternal(); };
    return service;
  }
  private path(run: Registration, name: string) { return join(this.root, run.config.runId, name); }
  private track<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(Error("V2 Task service: service is closing"));
    const promise: Promise<T> = Promise.resolve().then(operation).finally(() => { this.runningOperations.delete(promise); });
    this.runningOperations.add(promise); return promise;
  }
  private get catalogRoot() { return join(this.root, "..", "versioned-catalog"); }
  private withCatalog<T>(operation: () => Promise<T>) { return withTaskAuthoringWriter(this.catalogRoot, operation); }
  has(id: string) { return this.runs.has(id); }
  matches(id: string, configSha256: string) { return this.runs.get(id)?.configSha256 === configSha256; }
  list() { return [...this.runs.values()].map(run => ({ id: run.config.runId, title: run.title })); }
  registrations() { return [...this.runs.values()].map(run => structuredClone(run.config)); }
  knowledgeRegistrations() { return [...this.runs.values()].map(run => ({ vault: run.config.vault,
    project: this.contracts.get(run.config.runId)?.project ?? run.config.binding.projectId, checkout: run.config.checkout })); }
  /** Trusted authoring composition only. The shared worktree parent may contain
   * an exact registered V2 child after its original approval and preparation
   * marker have been freshly authenticated. This grants no writer admission. */
  async isPreparedAuthoringWorktree(worktreeRoot: string, checkout: string): Promise<boolean> {
    const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
    const run = [...this.runs.values()].find(value => normalized(value.config.checkout) === normalized(checkout));
    if (!run || normalized(join(worktreeRoot, run.config.runId)) !== normalized(checkout)) return false;
    return this.participant.authority.verifyPreparedAuthoringWorktree(run.config, worktreeRoot, run.configSha256);
  }
  /** Only the authenticated fixed contract may become a Knowledge source. */
  async knowledgeSource(id: string) {
    const run = this.registered(id);
    return this.participant.authority.withConnectedReplay(run.config, async connected => {
      check(connected.configSha256 === run.configSha256 && connected.contract.taskClass === run.config.binding.taskClass &&
        Array.isArray(connected.contract.sourceNotes) && connected.contract.sourceNotes.length > 0,
        "Knowledge requires the original authenticated Task sources");
      return { vault: run.config.vault, project: connected.contract.project, taskClass: connected.contract.taskClass,
        sourceNotes: structuredClone(connected.contract.sourceNotes!) };
    });
  }
  dispatchCatalog() { return [...this.runs.values()].map(run => { const contract = this.contracts.get(run.config.runId);
    return { id: run.config.runId, title: run.title, project: contract?.project ?? run.config.binding.projectId,
      taskId: contract?.vaultId ?? "", version: contract?.version ?? 0, configSha256: run.configSha256 }; }); }
  dispatchContract(id: string): Record<string, unknown> { const contract = this.contracts.get(id);
    return contract ? { ...structuredClone(contract) } : { schema: "negi-task-contract/2", sourceHold: true }; }
  private registered(id: string) { const run = this.runs.get(id); check(run, "run not registered"); return run; }
  private async refreshRegistrations(): Promise<void> {
    const present = new Set<string>();
    for (const entry of (await readdir(this.root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      check(entry.isDirectory() && !entry.isSymbolicLink() && /^task-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(entry.name), "unknown registration requires reconciliation");
      check(normalize(await realpath(join(this.root, entry.name))) === normalize(join(this.root, entry.name)), "registration directory alias");
      const saved = await read(join(this.root, entry.name, "registration.json")) as Registration | null;
      check(saved?.schema === "negi-task-service-registration/2" && Object.keys(saved).sort().join() === "config,configSha256,schema,title" &&
        saved.config?.runId === entry.name, "incomplete registration requires reconciliation");
      await this.registerLocked(saved.config, saved); present.add(entry.name);
    }
    check([...this.runs.keys()].every(id => present.has(id)), "registered original removed; reconciliation required");
  }
  async register(raw: VersionedTaskExecutionConfig): Promise<void> {
    return this.withCatalog(async () => { await this.refreshRegistrations(); await this.registerLocked(raw); });
  }
  private async registerLocked(raw: VersionedTaskExecutionConfig, recovered?: Registration): Promise<void> {
    check(!this.closing, "service closing"); const config = parseVersionedTaskExecutionConfig(raw);
    check(normalize(config.schedulerPath) === normalize(this.scheduler.path), "shared scheduler differs");
    const metadata = await this.participant.authority.registration(config);
    const run: Registration = { schema: "negi-task-service-registration/2", ...metadata, config };
    if (recovered) check(same(recovered, run), "saved registration differs from signed proposal");
    const existing = this.runs.get(config.runId);
    if (existing) { check(same(existing, run), "registration conflicts"); return; }
    check(this.runs.size < 100, "catalog is full");
    this.validate(config, this.registrations());
    try { const connected = await this.participant.authority.connect(config); check(connected.configSha256 === run.configSha256, "registration digest differs");
      this.contracts.set(config.runId, structuredClone(connected.contract)); }
    catch (error) { if (!recovered) throw error; this.errors.set(config.runId, "固定契約・参照資料・作業場所を照合できません。元の作業を保持しています。"); }
    await this.reviews?.registerWritableRoots([config.checkout, config.vault]);
    await directory(join(this.root, config.runId)); await save(this.path(run, "registration.json"), run);
    this.runs.set(config.runId, run);
  }
  private async marker(run: Registration, kind: "stop" | "failure") {
    const value = await read(this.path(run, kind + ".json")) as Record<string, unknown> | null;
    if (value) check(Object.keys(value).sort().join() === "bindingHash,configSha256,schema" && value.configSha256 === run.configSha256 &&
      value.bindingHash === run.config.binding.hash && value.schema === (kind === "stop" ? "negi-task-stop/2" : "negi-task-preflight-failure/2"), "state marker differs from registration");
    return value;
  }
  private async hold(run: Registration) {
    this.ready.delete(run.config.runId);
    this.errors.set(run.config.runId, "実行状態の確認が必要です。同じ要求を再送せず、元の作業を保持しています。");
    await save(this.path(run, "failure.json"), { schema: "negi-task-preflight-failure/2", configSha256: run.configSha256, bindingHash: run.config.binding.hash });
  }
  private async options(run: Registration): Promise<VersionedTaskRunnerOptions> {
    const connected = await this.participant.authority.connect(run.config);
    const options = this.connectedOptions(run, connected), launch = this.participant.launchPrepared;
    if (launch !== undefined) {
      check(typeof launch === "function" && this.participant.launch === undefined, "prepared factory launch must be exclusive; no legacy fallback");
      const worktree = await this.participant.authority.prepareRuntimeWorktree(run.config);
      return { ...options, preparedWorktree: worktree, launch: async (owner, context) => {
        check(context, "original prepared dispatch context required");
        return launch(owner, worktree, context);
      } };
    }
    return options;
  }
  private correction(run: Registration): Promise<TaskModelCorrectionActions> {
    check(this.participant.modelCorrectionActions === "authenticated-model-revision/1" && this.reviews && this.participant.revisionReader,
      "model correction is not registered");
    const id = run.config.runId;
    let operation = this.corrections.get(id);
    if (!operation) {
      const reviews = this.reviews, revisionReader = this.participant.revisionReader;
      operation = this.options(run).then(runner => new TaskModelCorrectionActions({ runner, title: run.title, reviews, revisionReader,
        schedule: operation => this.schedulingGate.schedule(operation), capacityReleased: () => this.capacityReleased(),
        registerCurrentReview: async revision => { await this.acknowledgeResultRevision(id, revision.verificationRef); } })).then(actions => {
          this.correctionInstances.set(id, actions); return actions;
        });
      this.corrections.set(id, operation);
      void operation.catch(() => { if (this.corrections.get(id) === operation) this.corrections.delete(id); });
    }
    return operation;
  }
  modelCorrectionPreview(id: string) { return this.track(async () => (await this.correction(this.registered(id))).preview()); }
  modelCorrectionState(id: string, requestId?: string) { return this.track(async () => {
    const state = await (await this.correction(this.registered(id))).read(requestId);
    return state && this.schedulingGate.held && ["queued", "checks_queued"].includes(state.status) ?
      { ...state, note: EXECUTION_SCHEDULING_HELD_NOTE, canResume: false } : state;
  }); }
  modelCorrectionAdoptionPreview(id: string, requestId: string) { return this.track(async () => (await this.correction(this.registered(id))).adoptionPreview(requestId)); }
  modelCorrectionRestorePreview(id: string, requestId: string) { return this.track(async () => (await this.correction(this.registered(id))).restorePreview(requestId)); }
  modelCorrectionRestoreState(id: string, requestId: string, operationId?: string) { return this.track(async () => {
    const state = await (await this.correction(this.registered(id))).restoreState(requestId, operationId);
    return state && this.schedulingGate.held ? { ...state, canResume: false, canStartNew: false,
      ...(state.status === "queued" ? { note: EXECUTION_SCHEDULING_HELD_NOTE } : {}) } : state;
  }); }
  private correctionDispatchAction<T>(id: string, operation: (actions: TaskModelCorrectionActions) => Promise<T>) {
    return this.correctionAction(id, actions => { check(!this.schedulingGate.held, EXECUTION_SCHEDULING_HELD_NOTE); return operation(actions); });
  }
  private correctionAction<T>(id: string, operation: (actions: TaskModelCorrectionActions) => Promise<T>) {
    return this.track(async () => {
      const run = this.registered(id);
      return withTaskPreflightLock(this.root, id, run.configSha256, async () => {
        check(!this.closing && !this.nativeRecoveryBusy && !this.active.has(id) && !this.starting.has(id) && !this.finalizing.has(id),
          "Task source operation busy");
        return operation(await this.correction(run));
      });
    });
  }
  startModelCorrection(id: string, requestId: string, sourceSha256: string) { return this.correctionDispatchAction(id, actions => actions.start(requestId, sourceSha256)); }
  resumeModelCorrection(id: string, requestId: string) { return this.correctionDispatchAction(id, actions => actions.resume(requestId)); }
  stopModelCorrection(id: string, requestId: string) { return this.correctionAction(id, actions => actions.stop(requestId)); }
  adoptModelCorrection(id: string, requestId: string, previewSha256: string) { return this.correctionAction(id, actions => actions.adopt(requestId, previewSha256)); }
  startModelCorrectionRestore(id: string, requestId: string, operationId: string, previewSha256: string) { return this.correctionDispatchAction(id, actions => actions.startRestore(requestId, operationId, previewSha256)); }
  resumeModelCorrectionRestore(id: string, requestId: string, operationId: string) { return this.correctionDispatchAction(id, actions => actions.resumeRestore(requestId, operationId)); }
  cancelModelCorrectionRestore(id: string, requestId: string, operationId: string) { return this.correctionAction(id, actions => actions.cancelRestore(requestId, operationId)); }
  private connectedOptions(run: Registration, connected: Awaited<ReturnType<VersionedTaskAuthority["connect"]>>): VersionedTaskRunnerOptions {
    check(connected.configSha256 === run.configSha256, "registered digest changed");
    this.contracts.set(run.config.runId, structuredClone(connected.contract));
    return { versionedTasks: true, config: structuredClone(run.config), ...connected, scheduler: this.scheduler,
      proofs: this.participant.proofs, turnTimeoutMs: Math.min(this.participant.turnTimeoutMs, connected.contract.limits!.timeLimitMinutes * 60_000),
      launch: this.participant.launch, verify: this.participant.verify,
      withConnectedRead: read => this.participant.authority.withConnectedReplay(run.config, scoped => {
        check(scoped.configSha256 === run.configSha256, "registered readonly digest changed");
        return read({ verifyBinding: scoped.verifyBinding, withBindingReplay: scoped.withBindingReplay });
      }),
      verifyResultRevision: this.participant.revisionReader?.verifyTask,
      verifyAcceptance: review => this.verifyHumanDecision(run, review) };
  }
  private readTask(run: Registration) {
    return this.participant.authority.withConnectedReplay(run.config, connected =>
      readVersionedTask(this.connectedOptions(run, connected)));
  }
  private async verifyHumanDecision(run: Registration, review: Parameters<VersionedTaskVerifier>[0]) {
    if (!this.reviews || !review.state) return false;
    const action = review.event.action;
    if (action.type !== "accept" && action.type !== "revoke_acceptance") return false;
    const ref = action.type === "accept" ? action.reviewer : action.reasonRef;
    const receipt = await this.reviews.receipt(ref);
    if (!receipt) return false;
    const { manifest } = await this.reviewForState(run, review.state);
    return verifyVersionedTaskHumanDecisionEvidence(run.config.runId, manifest.review, receipt, review);
  }
  private async reviewForState(run: Registration, state: VersionedTaskSnapshot, current = false):
    Promise<{ manifest: CurrentReviewManifest; revision: VerifiedVersionedTaskRevision | null }> {
    const last = state.resultRevisions?.at(-1);
    if (!last) return { manifest: await verifyVersionedTaskReview(run.config, run.configSha256, run.title, state, this.participant.proofs, current), revision: null };
    check(this.participant.revisionReader && state.verification?.outcome === "passed" && state.verification.evidenceRef === last.evidenceRef,
      "current revision reader or evidence unavailable");
    const revision = await this.participant.revisionReader.read(last.revisionRef, last.evidenceRef), manifest = revision.manifest;
    check(manifest.runId === run.config.runId && manifest.configSha256 === run.configSha256 && manifest.bindingHash === run.config.binding.hash &&
      manifest.revision === state.resultRevisions!.length && revision.payload.fromEvidenceRef === last.fromEvidenceRef,
      "current revision differs from fixed Task");
    if (current) check(same(await captureVersionedGitResult(run.config.checkout), revision.result), "verified revision checkout changed");
    return { manifest, revision };
  }
  private async assertReviewExecution(run: Registration, state: VersionedTaskSnapshot, revision: VerifiedVersionedTaskRevision | null = null) {
    check(state.verification?.outcome === "passed" && ["ready_for_review", "accepted"].includes(state.status), "result is not ready for human review");
    const scheduled = (await this.scheduler.read()).state;
    const entry = scheduled?.entries.find(item => item.work.id === run.config.runId);
    check(entry?.status === "verified" && same(entry.work, versionedTaskScheduledWork(run.config, run.configSha256)) &&
      entry.evidenceRef === state.verification.evidenceRef && entry.claimKey, "verified scheduler result differs");
    if (revision) {
      const child = scheduled?.entries.find(item => item.work.id === revision.payload.validation.workId);
      check(child?.status === "verified" && child.claimKey === revision.payload.validation.claimKey &&
        child.evidenceRef === revision.verificationRef && same(child.work, versionedTaskRevisionWorkFromId(entry.work as ReturnType<typeof versionedTaskScheduledWork>, revision.payload.validation.workId)),
        "revision validation has not finished or differs");
    }
    const attempt = state.attempts.at(-1); check(attempt, "review attempt missing");
    const owner = await inspectVersionedTaskExecutionOwner(run.config.outputDir, { runId: run.config.runId, configSha256: run.configSha256,
      bindingHash: run.config.binding.hash, claimKey: entry.claimKey, attemptId: attempt.id, intentId: attempt.dispatch.intentId });
    check(!owner.guardPresent && owner.status === "finished" && owner.jobExit === "confirmed", "result process exit is unconfirmed");
  }
  connectReviews(service: LocalReviewService) { return this.track(() => {
    const operation = this.reviewConnection.then(() => this.connectReviewsOnce(service));
    this.reviewConnection = operation.catch(() => {}); return operation;
  }); }
  private async connectReviewsOnce(service: LocalReviewService) {
    check(!this.reviews || this.reviews === service, "review authority cannot change while service is open");
    await service.registerWritableRoots(this.registrations().flatMap(config => [config.checkout, config.vault]));
    check(!this.closing, "service is closing");
    this.reviews = service;
    this.detachReviews?.();
    this.detachReviews = service.subscribeResultChanges(caseId => this.track(async () => {
      for (const [id, manifest] of this.manifests) if (manifest.review.id === caseId) {
        // An in-flight read may already hold the previous decision. A notification
        // must perform one fresh catch-up after that operation has completed.
        const pending = this.reviewOperations.get(id);
        if (pending) { await pending; if (this.reviewOperations.get(id) === pending) this.reviewOperations.delete(id); }
        // Facade publication prepares one fresh Review source itself. Keep
        // explicit catch-up for standalone hosts whose notifier is observational.
        if (!this.resultChangedPreparesReview) await this.ensureReview(this.registered(id));
        await this.resultChanged(id);
      }
    }));
    // Native startup performs one fresh recovery after installing this source
    // guard and listener. Standalone hosts keep their original initial publish.
    if (!this.publishResultsOnReviewConnection) return;
    for (const run of this.runs.values()) {
      try {
        // The facade's fresh result source already owns review registration and
        // catch-up. Other hosts retain the original explicit preparation.
        if (!this.resultChangedPreparesReview) await this.ensureReview(run);
        await this.resultChanged(run.config.runId);
      } catch { /* Preserve the original and expose the hold in the Task snapshot. */ }
    }
  }
  async registerCompletedReview(id: string) {
    check(await this.ensureReview(this.registered(id)), "completed review unavailable");
    return this.snapshot(id);
  }
  /** Trusted revision publisher catch-up after child settlement. Notification
   * failure is retryable metadata; the committed revision is never rolled back. */
  async publishResultRevision(id: string, verificationRef: string) {
    const run = this.registered(id), state = (await this.readTask(run)).state;
    check(state?.resultRevisions?.at(-1)?.evidenceRef === verificationRef && state.verification?.evidenceRef === verificationRef,
      "revision notification differs from current Task");
    try {
      check(await this.ensureReview(run), "completed revision review unavailable");
      await this.resultChanged(id); return await this.snapshot(id);
    } finally { this.capacityReleased(); }
  }
  /** Acknowledge the authenticated current revision only after its Review is
   * installed. Conversation notification is tracked separately; the signed
   * revision remains the source for idempotent startup/read catch-up. */
  acknowledgeResultRevision(id: string, verificationRef: string): Promise<void> {
    return this.track(async () => {
      const run = this.registered(id), state = (await this.readTask(run)).state;
      check(state?.resultRevisions?.at(-1)?.evidenceRef === verificationRef && state.verification?.evidenceRef === verificationRef,
        "revision notification differs from current Task");
      try {
        const manifest = await this.ensureReview(run);
        check(manifest?.schema === "negi-task-revision-review/2" && manifest.verificationRef === verificationRef,
          "completed revision review differs from requested verification");
        this.queueRevisionNotification(id);
      } finally { this.capacityReleased(); }
    });
  }
  private queueRevisionNotification(id: string): void {
    const previous = this.revisionNotifications.get(id);
    // An already admitted publication may finish while close is waiting. Track
    // that continuation too, and serialize notices for this Task. The facade
    // still obtains fresh authority and enforces TaskResultStore.stillCurrent.
    const operation: Promise<void> = Promise.resolve().then(async () => {
      await previous?.catch(() => {});
      await this.resultChanged(id);
    }).finally(() => {
      this.runningOperations.delete(operation);
      if (this.revisionNotifications.get(id) === operation) this.revisionNotifications.delete(id);
    });
    this.revisionNotifications.set(id, operation);
    this.runningOperations.add(operation);
    // Failure is recoverable notification metadata, not a failed adoption.
    // LocalTaskService retains its failure generation until a successful scan.
    void operation.catch(() => {});
  }
  /** Trusted local host action. Client IDs never choose proofs, profiles,
   * commands, paths, work or claims; the signed candidate supplies those. */
  abandonRevisionCandidate(id: string, resultReceiptRef: string, reason: string) {
    return this.track(() => this.abandonRevisionCandidateOnce(id, resultReceiptRef, reason));
  }
  private async abandonRevisionCandidateOnce(id: string, resultReceiptRef: string, reason: string) {
    check(!this.closing, "service is closing");
    check(this.participant.localRevisionActions === "candidate_abandonment/1" && this.participant.revisionReader && this.reviews,
      "local candidate abandonment is held");
    const run = this.registered(id), runner = await this.options(run);
    const publisher = versionedTaskRevisionPublisher({ runner, title: run.title, reviews: this.reviews,
      revisionReader: this.participant.revisionReader,
      registerCurrentReview: async revision => { await this.acknowledgeResultRevision(id, revision.verificationRef); },
      candidateCapacityReleased: () => this.capacityReleased() });
    return publisher.abandon(resultReceiptRef, reason);
  }
  async revisionCandidates(id: string, configSha256: string, offset = 0, catalogSha256?: string): Promise<TaskRevisionCandidatePage> {
    check(this.participant.localRevisionActions === "candidate_abandonment/1" && this.participant.revisionReader && this.reviews,
      "local candidate management is held");
    const run = this.registered(id); check(run.configSha256 === configSha256, "candidate configuration differs");
    const runner = await this.options(run), root = join(run.config.outputDir, "revision-validations");
    let names: string[];
    try {
      const info = await lstat(root);
      check(info.isDirectory() && !info.isSymbolicLink() && normalize(await realpath(root)) === normalize(root), "candidate directory alias");
      names = await readdir(root);
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; names = []; }
    check(names.length <= 100 && names.every(name => isReviewRequestId(name) && name === name.toLowerCase()), "candidate catalog invalid");
    names.sort(); const digest = canonicalTaskBindingHash(names);
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= names.length &&
      (offset === 0 || catalogSha256 === digest), "candidate catalog changed; refresh from the first page");
    const validator = versionedTaskRevisionValidator({ runner, title: run.title, reviews: this.reviews, revisionReader: this.participant.revisionReader });
    const items: TaskRevisionCandidateView[] = [];
    for (const requestId of names.slice(offset, offset + 20)) {
      try {
        const view = await validator.read(requestId); check(view, "candidate request unavailable");
        const abandoned = view.resultRef ? await this.participant.revisionReader.readCandidateAbandonment(view.resultRef) : null;
        const child = (await this.scheduler.read()).state?.entries.find(entry => entry.work.id === view.validationWorkId);
        const leaseHeld = child?.status === "running" || child?.status === "needs_reconciliation";
        if (leaseHeld && view.status === "validated" && view.resultRef) {
          const context = { config: run.config, configSha256, title: run.title, contract: runner.contract };
          const candidate = await readVersionedTaskRevisionCandidate(context, this.participant.proofs, this.reviews.revisionAuthority(), view.resultRef);
          await assertRevisionCandidateNotCommitted(context, this.participant.proofs, candidate);
        }
        items.push({ requestId, revision: view.revision, checkAttempt: view.checkAttempt, status: view.status,
          canAbandon: leaseHeld && (view.status === "validated" || view.status === "needs_reconciliation" && Boolean(abandoned)),
          reason: abandoned?.human.data.reason ?? null,
          note: abandoned && view.status !== "abandoned" ? "放棄判断を保存済みです。同じ理由で終了処理を完了できます。" :
            view.status === "abandoned" ? "元の成果と受入を保持し、この候補の枠を解放しました。" :
            view.status === "validated" ? leaseHeld ? "固定検証済みの候補です。採用するまで実行枠を保持します。" : "採用済みの候補です。放棄の対象にはできません。" :
            view.status === "failed" ? "固定検証が失敗しました。失敗記録を保持しています。" :
            view.status === "queued" ? "検証の開始待ちです。放棄の対象にはできません。" : "実行の終了を確認できません。再実行せず照合してください。" });
      } catch { items.push({ requestId, revision: null, checkAttempt: null, status: "needs_reconciliation", canAbandon: false,
        reason: null, note: "候補の署名・終了・台帳を照合できません。元の記録を保持しています。" }); }
    }
    return { runId: id, configSha256, catalogSha256: digest, items, nextOffset: offset + 20 < names.length ? offset + 20 : null };
  }
  /** Authenticated adapters pass opaque IDs. All receipt references are resolved
   * from this run's original authority, never accepted as client file paths. */
  async abandonRevisionCandidateRequest(id: string, configSha256: string, requestId: string, reason: string) {
    check(this.participant.localRevisionActions === "candidate_abandonment/1", "local candidate abandonment is held");
    const run = this.registered(id);
    check(run.configSha256 === configSha256 && isReviewRequestId(requestId) && requestId === requestId.toLowerCase(), "candidate configuration or ID differs");
    const signed = await this.participant.proofs.readTaskResultRevisionReceiptById(revisionValidationPhaseId(requestId, "result"));
    check(signed?.receipt.action === "validation-result" && signed.receipt.runId === id && signed.receipt.configSha256 === configSha256 &&
      signed.receipt.bindingHash === run.config.binding.hash, "candidate completion authority unavailable");
    const result = await this.abandonRevisionCandidate(id, signed.evidenceRef, reason);
    return { requestId: result.requestId, status: result.status, revision: result.revision, checkAttempt: result.checkAttempt, reason: result.reason };
  }
  private async publicationRepairPublisher(run: Registration) {
    check(!this.closing, "service is closing");
    check(this.participant.revisionPublicationRepair === "committed-prefix/1" && this.participant.revisionReader && this.reviews,
      "committed publication repair is held");
    return versionedTaskRevisionPublisher({ runner: await this.options(run), title: run.title, reviews: this.reviews,
      revisionReader: this.participant.revisionReader, candidateCapacityReleased: () => this.capacityReleased(),
      registerCurrentReview: async revision => { await this.acknowledgeResultRevision(run.config.runId, revision.verificationRef); } });
  }
  /** Independent of full Task replay so a partial journal cannot hide recovery. */
  revisionPublicationRepairs(id: string, offset = 0, catalogSha256?: string): Promise<TaskRevisionPublicationRepairPage> {
    return this.track(async () => {
      check(!this.closing, "service is closing"); const run = this.registered(id);
      const page: TaskRevisionPublicationRepairPage = { schema: "negi-task-revision-publication-repairs/1", runId: id,
        configSha256: run.configSha256, enabled: false, offset, nextOffset: null, catalogSha256: null, entries: [] };
      if (this.participant.revisionPublicationRepair !== "committed-prefix/1") return page;
      const publisher = await this.publicationRepairPublisher(run), root = join(run.config.outputDir, "revision-adoptions");
      let names: string[];
      try {
        const info = await lstat(root);
        check(info.isDirectory() && !info.isSymbolicLink() && normalize(await realpath(root)) === normalize(root), "adoption directory alias");
        names = await readdir(root);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; names = []; }
      check(names.length <= 100 && names.every(name => isReviewRequestId(name) && name === name.toLowerCase()), "adoption catalog invalid");
      names.sort(); const digest = canonicalTaskBindingHash(names);
      check(Number.isSafeInteger(offset) && offset >= 0 && offset <= names.length &&
        (offset === 0 || catalogSha256 === digest), "adoption catalog changed; refresh from the first page");
      page.enabled = true; page.catalogSha256 = digest; page.nextOffset = offset + 20 < names.length ? offset + 20 : null;
      for (const adoptionRequestId of names.slice(offset, offset + 20)) {
        try {
          const { revision, inspection, status } = await publisher.inspectAdoption(adoptionRequestId);
          page.entries.push({ adoptionRequestId, revision, status, inspection,
            note: status === "superseded" ? "別の候補が採用済みです。この準備記録を保持し、復旧対象から外しています。" :
              !inspection ? "準備のみ保存されています。採用の確定前なので、この復旧操作では公開しません。" :
              inspection.status === "published" ? "成果の保存を確認できました。公開後の反映を再確認できます。" :
                "採用の確定済みです。元の署名と保存内容を照合し、保存処理を完了できます。" });
        } catch { page.entries.push({ adoptionRequestId, revision: null, status: "needs_reconciliation", inspection: null,
          note: "署名・保存内容・使用中の状態を照合できません。元の記録を保持しています。" }); }
      }
      return page;
    });
  }
  repairRevisionPublicationRequest(id: string, configSha256: string, adoptionRequestId: string, previewSha256: string) {
    return this.track(async () => {
      const run = this.registered(id);
      check(configSha256 === run.configSha256 && isReviewRequestId(adoptionRequestId) && adoptionRequestId === adoptionRequestId.toLowerCase() &&
        /^[0-9a-f]{64}$/.test(previewSha256), "publication repair identity differs");
      const publisher = await this.publicationRepairPublisher(run), restored = await publisher.repairAdoption(adoptionRequestId, previewSha256);
      return { adoptionRequestId: restored.adoptionRequestId, revision: restored.revision, status: restored.status,
        modelTurnStarted: false as const, checksRerun: false as const };
    });
  }
  inspectOriginalOwnerFinish(id: string, configSha256: string) {
    return this.track(async () => {
      const run = this.registered(id);
      check(this.participant.originalOwnerFinishPublication === "signed-terminal/1" && configSha256 === run.configSha256 &&
        !this.active.has(id) && !this.starting.has(id), "original owner recovery unavailable");
      return withTaskPreflightLock(this.root, id, run.configSha256, async () => {
        check(!this.active.has(id) && !this.starting.has(id), "Task execution active");
        return inspectOriginalTaskOwnerRecovery(await this.options(run));
      });
    });
  }
  publishOriginalOwnerFinish(id: string, configSha256: string, sourceSha256: string) {
    return this.track(async () => {
      const run = this.registered(id);
      check(this.participant.originalOwnerFinishPublication === "signed-terminal/1" && configSha256 === run.configSha256 &&
        !this.active.has(id) && !this.starting.has(id), "original owner recovery unavailable");
      const result = await withTaskPreflightLock(this.root, id, run.configSha256, async () => {
        check(!this.active.has(id) && !this.starting.has(id), "Task execution active");
        return publishOriginalTaskOwnerFinish(await this.options(run), sourceSha256);
      });
      // Publishing ended ownership does not publish a Task result or free a
      // lease. Those hooks stay closed until scheduler commit is atomic.
      return result;
    });
  }
  /**
   * Public recovery preview. This deliberately reads the signed original
   * dossier directly instead of going through the rich Task snapshot: a
   * damaged review or presentation must not hide an otherwise inspectable
   * owner recovery state. The read path never acquires the preflight lock or
   * writes a recovery marker.
   */
  ownerRecovery(id: string): Promise<TaskOwnerRecoveryPreview> {
    return this.track(async () => {
      const run = this.registered(id), base = {
        schema: "negi-task-owner-recovery-preview/1" as const,
        runId: run.config.runId, configSha256: run.configSha256, enabled: false,
        status: "unavailable" as const, outcome: null, sourceSha256: null,
        note: recoveryNotes.unavailable,
      };
      if (this.participant.originalOwnerRecovery !== "parent-held/1") return base;
      const held = (outcome: "verified" | "failed" | null = null, sourceSha256: string | null = null): TaskOwnerRecoveryPreview => ({
        ...base, enabled: true, status: "held", outcome,
        sourceSha256: sha256(sourceSha256) ? sourceSha256 : null, note: recoveryNotes.held,
      });
      if (this.active.has(id) || this.starting.has(id)) return held();
      try {
        const options = await this.options(run), inspection = await inspectOriginalTaskOwnerRecovery(options);
        check(!this.active.has(id) && !this.starting.has(id), "Task execution active");
        const entry = (await this.scheduler.read()).state?.entries.find(item => item.work.id === id);
        check(entry && same(entry.work, versionedTaskScheduledWork(run.config, run.configSha256)) && entry.claimKey,
          "original scheduler claim required");
        const sourceSha256 = sha256(inspection.sourceSha256) ? inspection.sourceSha256 : null;
        if (inspection.ownerStatus === "held" || !sourceSha256) return held(inspection.outcome, sourceSha256);
        const terminalStatus = inspection.outcome === "verified" ? "verified" : "failed";
        if (inspection.ownerStatus === "finished" && entry.status === terminalStatus && entry.evidenceRef === inspection.evidenceRef)
          return { ...base, enabled: true, status: "recovered", outcome: inspection.outcome, sourceSha256, note: recoveryNotes.recovered };
        if (["ended", "finished"].includes(inspection.ownerStatus) && ["running", "needs_reconciliation"].includes(entry.status))
          return { ...base, enabled: true, status: "recoverable", outcome: inspection.outcome, sourceSha256, note: recoveryNotes.recoverable };
        return held(inspection.outcome, sourceSha256);
      } catch {
        return held();
      }
    });
  }
  /** Public projection of the trusted recovery operation. The native owner
   * lease, evidence references and finished bytes remain server-only. */
  recoverOwnerRequest(id: string, configSha256: string, sourceSha256: string): Promise<TaskOwnerRecoveryResult> {
    check(sha256(sourceSha256), "owner recovery source digest invalid");
    return this.recoverOriginalOwner(id, configSha256, sourceSha256).then(result => ({
      schema: "negi-task-owner-recovery-result/1" as const,
      runId: result.runId, configSha256, status: "recovered" as const,
      outcome: result.outcome, schedulerChanged: result.schedulerChanged,
    }));
  }
  inspectOriginalOwnerRecovery(id: string, configSha256: string) {
    return this.track(async () => {
      const run = this.registered(id);
      check(this.participant.originalOwnerRecovery === "parent-held/1" && configSha256 === run.configSha256 &&
        !this.active.has(id) && !this.starting.has(id), "original owner capacity recovery unavailable");
      return withTaskPreflightLock(this.root, id, run.configSha256, async () => {
        check(!this.active.has(id) && !this.starting.has(id), "Task execution active");
        return inspectOriginalTaskOwnerRecovery(await this.options(run));
      });
    });
  }
  recoverOriginalOwner(id: string, configSha256: string, sourceSha256: string) {
    return this.track(async () => {
      const run = this.registered(id);
      check(this.participant.originalOwnerRecovery === "parent-held/1" && configSha256 === run.configSha256 &&
        !this.active.has(id) && !this.starting.has(id), "original owner capacity recovery unavailable");
      try {
        const result = await withTaskPreflightLock(this.root, id, run.configSha256, async () => {
          check(!this.active.has(id) && !this.starting.has(id), "Task execution active");
          return recoverOriginalTaskOwner(await this.options(run), sourceSha256);
        });
        // Native parent handles/reservations have been validated and released
        // after actual scheduler commit. Catch-up cannot redispatch this Task.
        if (result.outcome === "verified") await this.ensureReview(run);
        await this.resultChanged(id);
        return result;
      } finally {
        // Settlement can commit before an acknowledgement or native release
        // fails. Wake even on that error; pump rechecks durable capacity and
        // cannot redispatch the original Task. This is not another append.
        this.capacityReleased();
      }
    });
  }
  private async ensureReview(run: Registration, preparation?: ReviewReadPreparation): Promise<CurrentReviewManifest | null> {
    if (!this.reviews) return null;
    if (preparation) this.assertReviewPreparation(run, preparation);
    const pending = this.reviewOperations.get(run.config.runId);
    if (pending) { if (preparation) this.reviewReadOwners.delete(preparation); return pending; }
    const operation = this.prepareReview(run, preparation);
    this.reviewOperations.set(run.config.runId, operation);
    try { return await operation; } finally { if (this.reviewOperations.get(run.config.runId) === operation) this.reviewOperations.delete(run.config.runId); }
  }
  applicationPublications(id: string, offset = 0, catalogSha256?: string): Promise<TaskApplicationPublicationPage> {
    return this.track(async () => {
      check(!this.closing, "service is closing"); const run = this.registered(id);
      return taskApplicationPublicationPage(this.participant.proofs,
        { runId: id, configSha256: run.configSha256, bindingHash: run.config.binding.hash },
        this.participant.applicationReleaseRecovery === "signed-native-finish/1", offset, catalogSha256,
        this.participant.applicationNativeRecovery==="signed-terminal-dead-process/1");
    });
  }
  recoverApplicationPublicationRequest(id: string, configSha256: string, operationId: string,
    kind: "application" | "undo", previewSha256: string): Promise<TaskApplicationPublicationResult> {
    return this.withApplicationSlot(id, async () => {
      check(!this.closing && this.participant.applicationReleaseRecovery === "signed-native-finish/1", "application publication disabled");
      const run = this.registered(id); check(configSha256 === run.configSha256, "application configuration changed");
      return recoverTaskApplicationPublication(this.participant.proofs,
        { runId: id, configSha256: run.configSha256, bindingHash: run.config.binding.hash }, operationId, kind, previewSha256);
    });
  }
  applicationNativeRecoveryPreview(id:string,operationId:string,kind:"application"|"undo") {
    return this.track(async()=>{
      const run=this.registered(id),enabled=this.participant.applicationNativeRecovery==="signed-terminal-dead-process/1";
      check(!this.closing&&!this.active.has(id)&&!this.starting.has(id)&&!this.finalizing.has(id)&&!this.nativeRecoveryBusy,"native recovery is busy");
      this.nativeRecoveryBusy=true;
      try {return await taskApplicationNativeRecoveryPreview(this.participant.proofs,{runId:id,configSha256:run.configSha256,bindingHash:run.config.binding.hash},operationId,kind,enabled)}
      finally {this.nativeRecoveryBusy=false}
    });
  }
  recoverApplicationNativeRequest(id:string,configSha256:string,operationId:string,kind:"application"|"undo",previewSha256:string) {
    return this.track(async()=>{
      const run=this.registered(id);
      check(!this.closing&&this.participant.applicationNativeRecovery==="signed-terminal-dead-process/1"&&!this.active.has(id)&&!this.starting.has(id)&&!this.finalizing.has(id)&&!this.nativeRecoveryBusy&&configSha256===run.configSha256,"native recovery disabled or busy");
      this.nativeRecoveryBusy=true;
      try {return await recoverTaskApplicationNativeRequest(this.participant.proofs,{runId:id,configSha256:run.configSha256,bindingHash:run.config.binding.hash},operationId,kind,previewSha256)}
      finally {this.nativeRecoveryBusy=false}
    });
  }
  private applicationIdentity(run: Registration) {
    return { runId: run.config.runId, configSha256: run.configSha256, bindingHash: run.config.binding.hash };
  }
  private applicationEnabled() { return this.participant.applicationActions === "accepted-native-object/1"; }
  private async applicationIdle(id: string) {
    await this.correctionInstances.get(id)?.reconcileBusy();
    check(!this.active.has(id) && !this.starting.has(id) && !this.finalizing.has(id) && !this.correctionInstances.get(id)?.busy, "application source active");
  }
  private withApplicationSlot<T>(id: string, operation: () => Promise<T>) {
    return this.track(async () => {
      await this.applicationIdle(id); check(!this.closing && !this.nativeRecoveryBusy, "application operation busy"); this.nativeRecoveryBusy = true;
      try { return await operation(); } finally { this.nativeRecoveryBusy = false; }
    });
  }
  applicationActions(id: string): Promise<TaskApplicationActionHistory> {
    return this.track(() => { const run = this.registered(id);
      return applicationActionHistory(this.participant.proofs, this.applicationIdentity(run), this.applicationEnabled()); });
  }
  applicationAction(id: string, operationId: string) {
    return this.track(() => { const run = this.registered(id);
      return readApplicationAction(this.participant.proofs, this.applicationIdentity(run), operationId, this.applicationEnabled()); });
  }
  applicationUndoPreview(id: string, operationId: string) {
    return this.withApplicationSlot(id, async () => { const run = this.registered(id);
      await this.assertApplicationHistorySettled(run);
      return applicationUndoActionPreview(this.participant.proofs, this.applicationIdentity(run), operationId, this.applicationEnabled()); });
  }
  private async assertApplicationHistorySettled(run: Registration, newOperation = false) {
    const history = await applicationActionHistory(this.participant.proofs, this.applicationIdentity(run), this.applicationEnabled());
    check(history.status === "ready" && history.entries.every(row => row.application.status !== "held" && row.undo.status !== "held"), "earlier application requires inspection");
    check(!newOperation || history.entries.length < 100, "this Task's application catalog is full; existing operations remain readable");
  }
  /** Source and acceptance locks remain held through the native transaction.
   * Commands and target come only from the authenticated original registration. */
  private async withAcceptedApplication<T>(run: Registration, operation: (context: {
    capture: Awaited<ReturnType<typeof captureTaskApplication>>;
    recapture: () => Promise<Awaited<ReturnType<typeof captureTaskApplication>>>;
    assertSource: () => Promise<void>;
    commands: VersionedTaskExecutionConfig["verification"];
  }) => Promise<T>): Promise<T> {
    await this.applicationIdle(run.config.runId); check(this.reviews, "review authority missing");
    const reviews = this.reviews, manifest = await this.ensureReview(run); check(manifest, "accepted review missing");
    return reviews.withResultSource(() => reviews.withCurrentAcceptance(manifest.review.id, manifest.review.verifiedArtifactSha256, async () => {
      await this.applicationIdle(run.config.runId);
      const runner = await this.options(run), state = (await readVersionedTask(runner)).state;
      check(state?.status === "accepted" && state.verification?.outcome === "passed", "current accepted Task required");
      const current = await this.reviewForState(run, state, true);
      check(same(current.manifest, manifest), "application review revision changed");
      await this.assertReviewExecution(run, state, current.revision);
      const result = current.revision?.result ?? (await versionedTaskReviewPackage(run.config, run.configSha256, run.title, state, this.participant.proofs)).result;
      const acceptance = (await reviews.readState(manifest.review.id)).acceptance; check(acceptance, "application acceptance missing");
      const original = await this.participant.authority.applicationTarget(run.config);
      check(original.configSha256 === run.configSha256, "historical target registration changed");
      const assertSource = async () => {
        await this.applicationIdle(run.config.runId);
        const after = (await this.readTask(run)).state;
        check(after?.status === "accepted" && after.verification?.outcome === "passed" &&
          (after.resultRevisions?.length ?? 0) === (state.resultRevisions?.length ?? 0), "accepted source changed");
        const fresh = await this.reviewForState(run, after, true);
        check(same(fresh.manifest, manifest) && same((await reviews.readState(manifest.review.id)).acceptance, acceptance) &&
          same(await this.participant.authority.applicationTarget(run.config), original), "application source identity changed");
        await this.assertReviewExecution(run, after, fresh.revision);
      };
      const recapture = async () => {
        await assertSource();
        return captureTaskApplication({ repository: original.repository, checkout: run.config.checkout, result,
          identity: { runId: run.config.runId, configSha256: run.configSha256, bindingHash: run.config.binding.hash,
            resultRevision: state.resultRevisions?.length ?? 0, resultRef: manifest.resultRef, reviewId: manifest.review.id,
            artifactSha256: manifest.review.verifiedArtifactSha256, acceptanceRef: acceptance.approvalRef } });
      };
      const capture = await recapture(); await assertSource();
      return operation({ capture, recapture, assertSource, commands: runner.config.verification });
    }));
  }
  private async applicationActionResult(run: Registration, operationId: string, kind: "application" | "undo"): Promise<TaskApplicationActionResult> {
    let notificationPending = false;
    // Source/acceptance locks have ended. A notification failure never replays
    // a target edit. Normal result catch-up can publish these same saved facts.
    try { await this.resultChanged(run.config.runId); } catch { notificationPending = true; }
    return { schema: "negi-task-application-action-result/1", kind, notificationPending,
      state: await readApplicationAction(this.participant.proofs, this.applicationIdentity(run), operationId, this.applicationEnabled()) };
  }
  applyApplicationRequest(id: string, configSha256: string, operationId: string, previewSha256: string) {
    return this.withApplicationSlot(id, async () => {
      const run = this.registered(id), identity = this.applicationIdentity(run); applicationActionId(operationId);
      check(this.applicationEnabled() && configSha256 === run.configSha256 && sha256(previewSha256), "application disabled or input differs");
      if (await applicationActionExists(this.participant.proofs, identity, operationId)) return this.applicationActionResult(run, operationId, "application");
      await this.assertApplicationHistorySettled(run, true);
      try {
        await this.withAcceptedApplication(run, async context => {
          check(context.capture.previewSha256 === previewSha256, "application preview changed");
          await executeTaskApplication({ proofs: this.participant.proofs, operationId, previewSha256, configSha256,
            checkout: run.config.checkout, ...context });
        });
      } catch (error) {
        // A reserved or signed operation is held/observed, never replayed.
        if (!await applicationActionExists(this.participant.proofs, identity, operationId)) throw error;
      }
      return this.applicationActionResult(run, operationId, "application");
    });
  }
  undoApplicationRequest(id: string, configSha256: string, operationId: string, previewSha256: string) {
    return this.withApplicationSlot(id, async () => {
      const run = this.registered(id), identity = this.applicationIdentity(run); applicationActionId(operationId);
      check(this.applicationEnabled() && configSha256 === run.configSha256 && sha256(previewSha256), "undo disabled or input differs");
      if (await applicationUndoAlreadyRequested(this.participant.proofs, identity, operationId)) return this.applicationActionResult(run, operationId, "undo");
      await this.assertApplicationHistorySettled(run);
      const preview = await applicationUndoActionPreview(this.participant.proofs, identity, operationId, true);
      check(preview.canRollback && preview.previewSha256 === previewSha256, "undo preview changed");
      const options = { proofs: this.participant.proofs, runId: id, operationId, previewSha256, confirmationId: randomUUID() };
      try { await confirmTaskApplicationUndo(options); await executeTaskApplicationUndo(options); }
      catch (error) { if (!await applicationUndoAlreadyRequested(this.participant.proofs, identity, operationId)) throw error; }
      return this.applicationActionResult(run, operationId, "undo");
    });
  }
  /** A preview is a point-in-time comparison, never authority for a writer. */
  applicationPreview(id: string): Promise<TaskApplicationPreview> { return this.track(() => this.applicationPreviewOnce(id)); }
  private async applicationPreviewOnce(id: string): Promise<TaskApplicationPreview> {
    const run = this.registered(id);
    const held = (status: TaskApplicationPreview["status"], note: string, reviewId: string | null = null,
      holdReason: TaskApplicationPreview["holdReason"] = null): TaskApplicationPreview => ({
      schema: "negi-task-application-preview/1", runId: id, configSha256: run.configSha256, status, note,
      reviewId, holdReason, canApply: false, previewSha256: null, manifest: null,
    });
    if (this.closing || this.active.has(id) || this.starting.has(id) || this.finalizing.has(id) || this.nativeRecoveryBusy) return held("held", "作業または結果の保存が終わってから反映先を確認してください。", null, "pending");
    if (!this.reviews) return held("needs_review", "成果をレビューして受け入れてから、反映先を確認してください。");
    let reviewId: string | null = null;
    try {
      const manifest = await this.ensureReview(run);
      if (!manifest) return held("needs_review", "検証済みの成果をレビューしてから、反映先を確認してください。");
      reviewId = manifest.review.id;
      if (!(await this.reviews.readState(reviewId)).acceptance) return held("needs_review", "成果の差分をレビューして受け入れてください。", reviewId);
      await this.assertApplicationHistorySettled(run, true);
      return await this.withAcceptedApplication(run, async ({capture}) => ({
        schema: "negi-task-application-preview/1", runId: id, configSha256: run.configSha256, status: "ready", holdReason: null,
        canApply: this.applicationEnabled(), note: this.applicationEnabled() ? "受け入れた成果と現在の反映先を確認しました。変更を確認して反映できます。" : "受け入れた成果と反映先を確認できました。反映操作はこの設定では利用できません。",
        reviewId, previewSha256: capture.previewSha256, manifest: capture.manifest }));
    } catch (error) {
      return held("held", error instanceof TaskApplicationConflict ? error.message : "成果の受入・版・反映先を照合できません。状態を更新して確認してください。", reviewId,
        error instanceof TaskApplicationConflict ? "conflict" : "unknown");
    }
  }
  private assertReviewPreparation(run: Registration, preparation: ReviewReadPreparation): void {
    const owner = this.reviewReadOwners.get(preparation);
    check(owner?.run === run && owner.reviews === this.reviews, "original current Review read preparation required");
  }
  private canReadInstalledReview(run: Registration, preparation: ReviewReadPreparation): boolean {
    const id = run.config.runId, owner = this.reviewReadOwners.get(preparation);
    const installed = this.reviewRegistrations.get(id), manifest = this.manifests.get(id);
    return !this.closing && this.snapshotReaders.get(id) === 1 && !this.reviewOperations.has(id) &&
      owner?.run === run && owner.reviews === this.reviews && Boolean(this.reviews && preparation.alreadyReady &&
        preparation.bindings && manifest && installed?.service === this.reviews && installed.bindings === preparation.bindings &&
        same(installed.manifest, preparation.alreadyReady) && same(manifest, preparation.alreadyReady) &&
        this.reviews.matchesPinnedRegistration(preparation.alreadyReady.review, preparation.bindings));
  }
  private async readReviewPreparation(run: Registration): Promise<ReviewReadPreparation> {
    check(this.reviews, "Review service missing"); const reviews = this.reviews;
    // Connection and its first journal replay share one read's before/after
    // authority checks. Later Review publication and incoming Task decisions
    // remain outside that read; the returned ledger opens fresh append checks.
    const prepared = await this.participant.authority.withConnectedReplay(run.config, async connected => {
      const ledger = await openVersionedTaskLedger(this.connectedOptions(run, connected));
      const saved = await ledger.read(), state = saved.state;
      const installed = this.reviewRegistrations.get(run.config.runId);
      // A fully installed review may need no publication or decision append.
      // Authenticate its current manifest, receipts and a fresh journal prefix
      // inside this read. Closing authority still runs before it can return.
      if (state?.verification?.outcome === "passed" && ["ready_for_review", "accepted"].includes(state.status) &&
        installed?.service === this.reviews && this.reviews!.matchesPinnedRegistration(installed.manifest.review, installed.bindings)) {
        const { manifest, revision } = await this.reviewForState(run, state);
        if (same(installed.manifest, manifest)) {
          await this.assertReviewExecution(run, state, revision);
          const decisions = await this.reviewDecisions(run, state, manifest);
          // Receipts are authenticated before this independent, fresh replay.
          // The opening snapshot cannot prove that every decision is present.
          const keys = new Set(decisions.length ? (await ledger.read()).events.map(event => event.key) : []);
          if (decisions.every(decision => keys.has(decision.key))) return { ledger, saved, alreadyReady: manifest, bindings: installed.bindings };
        }
      }
      return { ledger, saved, alreadyReady: null };
    });
    this.reviewReadOwners.set(prepared, { run, reviews }); return prepared;
  }
  private async prepareReview(run: Registration, supplied?: ReviewReadPreparation): Promise<CurrentReviewManifest | null> {
    let prepared = supplied ?? await this.readReviewPreparation(run);
    this.assertReviewPreparation(run, prepared); this.reviewReadOwners.delete(prepared);
    // An installed registration is only a hint. Rebinding after the readonly
    // preparation closed must take the original fresh preparation path.
    if (prepared.alreadyReady && !this.reviews!.matchesPinnedRegistration(prepared.alreadyReady.review, prepared.bindings!)) {
      prepared = await this.readReviewPreparation(run);
      this.assertReviewPreparation(run, prepared); this.reviewReadOwners.delete(prepared);
    }
    if (prepared.alreadyReady) return prepared.alreadyReady;
    const { ledger, saved } = prepared;
    const state = saved.state;
    if (!state || state.verification?.outcome !== "passed" || !["ready_for_review", "accepted"].includes(state.status)) return null;
    const path = join(run.config.outputDir, "review-manifest.json");
    if (!state.resultRevisions?.length) {
      await this.assertReviewExecution(run, state);
      if (await read(path) === null) await captureVersionedTaskReview(run.config, run.configSha256, run.title, state, this.participant.proofs);
    }
    const projectReview = async () => {
      const projected = await this.reviewForState(run, state);
      if (projected.revision) await this.assertReviewExecution(run, state, projected.revision);
      return projected;
    };
    // The original-result reader has no revision authority to share.
    const { manifest, revision } = state.resultRevisions?.length
      ? await this.participant.authority.withConnectedReplay(run.config, projectReview) : await projectReview();
    const installed = this.reviewRegistrations.get(run.config.runId);
    const reusable = installed && installed.service === this.reviews && same(installed.manifest, manifest);
    const bindings = reusable ? installed.bindings : {
      currentCheck: async () => this.participant.authority.withConnectedReplay(run.config, async () => {
        const current = (await this.readTask(run)).state; check(current, "review Task missing");
        const projected = await this.reviewForState(run, current, true);
        check(same(projected.manifest, manifest), "current review registration changed");
        await this.assertReviewExecution(run, current, projected.revision);
      }), presentation: versionedTaskReviewPresentation,
    };
    const artifactPath = manifest.artifactRef.slice(0, manifest.artifactRef.lastIndexOf("#sha256="));
    // Only replacement and its bindings are one source mutation. A delayed
    // observational read below must not block a human decision or its listener.
    // A fresh authenticated manifest with the exact installed bindings needs
    // no repeated mutation. Decisions still run currentCheck on every accept.
    if (!reusable || !this.reviews!.matchesPinnedRegistration(manifest.review, bindings)) await this.reviews!.withResultSource(async () => {
        if (revision) await this.reviews!.registerPinnedRevision(manifest.review, run.config.runId, artifactPath, revision.artifacts, bindings);
        else await this.reviews!.registerPinnedResult(manifest.review, run.config.runId, artifactPath, bindings);
        this.manifests.set(run.config.runId, manifest);
        this.reviewRegistrations.set(run.config.runId, { manifest, bindings, service: this.reviews! });
      });
    const decisions = await this.reviewDecisions(run, state, manifest);
    // Review decisions are durable first. Catch up deterministically after a
    // notification loss or restart; a later checkout edit does not erase history.
    // Read keys after every receipt is authenticated. The earlier preparation
    // snapshot cannot stand in for this fresh prefix; each append still opens
    // its own locked replay and incoming-decision checks.
    const keys = new Set(decisions.length ? (await ledger.read()).events.map(event => event.key) : []);
    for (const decision of decisions) {
      if (keys.has(decision.key)) continue;
      await ledger.append(versionedTaskEvent({ runId: run.config.runId, configSha256: run.configSha256, binding: run.config.binding },
        decision.key, decision.at, decision.action));
      keys.add(decision.key);
    }
    return manifest;
  }
  private async reviewDecisions(run: Registration, state: VersionedTaskSnapshot, manifest: CurrentReviewManifest) {
    const result = await this.reviews!.readState(manifest.review.id);
    check(result.runId === run.config.runId && result.artifacts.length === (state.resultRevisions?.length ?? 0) + 1 &&
      result.artifacts.at(-1)?.sha256 === manifest.review.verifiedArtifactSha256, "human review identity differs");
    const decisions: { key: string; at: string; action: Parameters<typeof versionedTaskEvent>[3] }[] = [];
    for (const [action, ref] of [["accept", result.acceptance?.approvalRef], ["revoke", result.revoked?.reasonRef]] as const) {
      if (!ref) continue;
      const receipt = await this.reviews!.receipt(ref); check(receipt?.action === action, "human receipt missing");
      decisions.push({ key: `task-human:${receipt.id}:${action}`, at: receipt.at,
        action: action === "accept" ? { type: "accept", reviewer: ref } : { type: "revoke_acceptance", reasonRef: ref } });
    }
    return decisions;
  }
  private async request(run: Registration): Promise<Request | null> {
    const saved = await read(this.path(run, "request.json")) as Request | null;
    if (!saved) return null;
    check(Object.keys(saved).sort().join() === "at,bindingHash,configSha256,requestId,requestedBy,runId,schema" && saved.schema === "negi-task-start/2" &&
      saved.runId === run.config.runId && saved.configSha256 === run.configSha256 && saved.bindingHash === run.config.binding.hash &&
      isReviewRequestId(saved.requestId) && Number.isFinite(Date.parse(saved.at)), "request differs from fixed registration");
    origin(saved.requestedBy); return saved;
  }
  async requestOrigin(id: string) { return (await this.request(this.registered(id)))?.requestedBy ?? null; }
  async resultRecipient(id: string) {
    const run = this.registered(id), request = await this.request(run); if (!request) return null;
    await this.participant.authority.registration(run.config);
    return request.requestedBy.kind === "master" ? request.requestedBy : this.creationOrigin(run);
  }
  private creationOrigin(run: Registration): Extract<TaskRequestOrigin, { kind: "master" }> {
    const { masterId, threadId, turnId, callId } = run.config.binding.planner;
    return { kind: "master", masterId, threadId, turnId, callId };
  }
  async resultSource(id: string): Promise<TaskResultSource | null> {
    const run = this.registered(id), request = await this.request(run); if (!request) return null;
    // Review registration and decision catch-up can append durable history.
    // Finish those writes before the coherent readonly result projection.
    if (this.reviews) {
      try { await this.ensureReview(run); }
      catch { return this.resultSourceOnce(run, request, true); }
    }
    return this.participant.authority.withConnectedReplay(run.config, () => this.resultSourceOnce(run, request, false));
  }
  private async resultSourceOnce(run: Registration, request: Request, synchronizeReview: boolean): Promise<TaskResultSource | null> {
    const id = run.config.runId, projection = await this.snapshotProjection(id, synchronizeReview), view = projection.view;
    if (view.live || ["not_started", "queued", "planning", "ready_for_worker", "working", "verifying"].includes(view.status)) return null;
    // Reuse only this projection's completed authenticated reads. A held read
    // retains the original fresh signed fallback, never unsigned notice facts.
    // Publication's stillCurrent callback independently calls resultSource again.
    const { state, entry } = projection.source ?? {
      state: (await this.readTask(run)).state,
      entry: (await this.scheduler.read()).state?.entries.find(item => item.work.id === id) ?? null,
    };
    const manifest = this.manifests.get(id), review = manifest && this.reviews ? await this.reviews.readState(manifest.review.id) : null;
    // A successful mechanical result needs its bound diff before it is offered
    // to the conversation as reviewable. Failed/unknown work may report its hold.
    if (view.status === "ready_for_review" && !manifest) return null;
    const feedback = review ? await this.reviews!.feedbackSource(review.caseId) : null;
    const reason = view.status === "quality_issue" ? "現在版への訂正指摘があります。negi_read_task_feedbackで分類・対象版・原文を確認してください。" :
      view.error ? "詳細な状態をTask画面で確認してください。" : feedback?.feedback.length
      ? "成果の版に結び付いたコメントがあります。negi_read_task_feedbackで分類・対象版・原文を確認してください。" : null;
    const roles = {} as TaskResultExecution["roles"];
    for (const role of ["coordinator", "implementer"] as const) { const profile = run.config.binding.roles[role].profile;
      roles[role] = { providerId: profile.providerId, model: profile.model, effort: profile.effort,
        profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash }; }
    const applications = await applicationActionHistory(this.participant.proofs, this.applicationIdentity(run), false);
    const application: TaskResultSource["core"]["application"] = applications.status === "ready" && !applications.entries.length ? undefined : {
      schema: "negi-task-result-application/1", status: applications.status === "held" ? "held" : "ready",
      catalogSha256: canonicalTaskBindingHash({ status: applications.status, entries: applications.entries.map(row => ({
        operationId: row.operationId, application: row.application.status, holdReason: row.application.holdReason, undo: row.undo.status })) }),
      total: applications.entries.length, applied: applications.entries.filter(row => row.application.status === "applied").length,
      rolledBack: applications.entries.filter(row => row.application.status === "rolled_back").length,
      held: applications.entries.filter(row => row.application.status === "held").length,
      undoRolledBack: applications.entries.filter(row => row.undo.status === "rolled_back").length,
      undoHeld: applications.entries.filter(row => row.undo.status === "held").length,
    };
    const core: TaskResultSource["core"] = { runId: id, title: view.title.replace(/[\r\n\0]/g, " "), project: view.project, taskId: view.taskId,
      version: view.version, configSha256: run.configSha256, status: view.status, verificationOutcome: view.verificationOutcome,
      acceptedBy: view.acceptedBy, reviewId: view.reviewId, reason, ...(application ? { application } : {}),
      origin: request.requestedBy, ...(request.requestedBy.kind === "browser" ? { createdBy: this.creationOrigin(run) } : {}),
      execution: { schema: "negi-task-result-execution/2", bindingHash: run.config.binding.hash, roles } };
    const reviewDecision = review ? { caseId: review.caseId, runId: review.runId, verification: review.verification,
      acceptance: review.acceptance, revoked: review.revoked,
      ...(feedback?.feedback.length ? { feedbackSha256: feedback.feedbackSha256 } : {}) } : null;
    // Match the persisted JSON shape: lifecycle projections contain optional
    // undefined fields, which are not part of any saved event or source digest.
    return { core, sourceSha256: canonicalTaskBindingHash(JSON.parse(JSON.stringify({ core, requestId: request.requestId, state, entry, review: reviewDecision }))),
      facts: { resultRevision: view.resultRevisionCount, artifactSha256: manifest?.review.verifiedArtifactSha256 ?? null } };
  }
  private async waitForRevisionNotification(id: string): Promise<void> {
    this.registered(id);
    for (;;) {
      const pending = this.revisionNotifications.get(id);
      if (!pending) return;
      // The following fresh projection diagnoses authority independently of a
      // recoverable notice failure. A later queued notice must settle too.
      await pending.catch(() => {});
    }
  }
  async snapshot(id: string): Promise<VersionedTaskRunView> {
    // Closed services still expose saved results. They cannot install Review
    // bindings or catch up decisions after close has drained admitted work.
    if (this.closing) return this.snapshotOnce(id, false);
    // Public reads wait outside the notice's source/storage scope. Internal
    // result projections bypass this boundary so they never join themselves.
    return this.track(async () => {
      this.snapshotReaders.set(id, (this.snapshotReaders.get(id) ?? 0) + 1);
      try {
        await this.waitForRevisionNotification(id);
        return await this.snapshotOnce(id, true, true);
      } finally {
        const remaining = this.snapshotReaders.get(id)! - 1;
        if (remaining) this.snapshotReaders.set(id, remaining);
        else this.snapshotReaders.delete(id);
      }
    });
  }
  /** Read an already installed result without capture, registration or decision
   * catch-up. Missing registration stays unavailable until host recovery. */
  async resultSnapshot(id: string): Promise<VersionedTaskRunView> {
    return this.snapshotOnce(id, false);
  }
  private async snapshotOnce(id: string, synchronizeReview: boolean, allowInstalledReviewRead = false): Promise<VersionedTaskRunView> {
    return (await this.snapshotProjection(id, synchronizeReview, allowInstalledReviewRead)).view;
  }
  private async snapshotProjection(id: string, synchronizeReview: boolean, allowInstalledReviewRead = false): Promise<TaskSnapshotProjection> {
    return this.trace.measure("snapshot", () => this.snapshotOnceBody(id, synchronizeReview, allowInstalledReviewRead));
  }
  private async snapshotOnceBody(id: string, synchronizeReview: boolean, allowInstalledReviewRead: boolean): Promise<TaskSnapshotProjection> {
    const run = this.registered(id), config = run.config, request = await this.trace.measure("snapshot-request", () => this.request(run)), live = this.active.has(id),
      publishing = this.finalizing.has(id);
    const [stop, failed] = await this.trace.measure("snapshot-markers", async () => [await this.marker(run, "stop"), await this.marker(run, "failure")]);
    let state: Awaited<ReturnType<typeof readVersionedTask>>["state"] = null;
    let error = this.errors.get(id) ?? null, safe = false, ownerHeld = false, sourceReadValid = false;
    try {
      let preparation: ReviewReadPreparation | undefined, reviewSyncNeeded = false;
      const initialRead = await this.participant.authority.withConnectedReplay(config, async (): Promise<VersionedTaskSnapshot | TaskSnapshotProjection | null> => {
      state = (await this.trace.measure("snapshot-task-read", () => this.readTask(run))).state;
      if (synchronizeReview && this.restoreErrors.delete(id)) { this.errors.delete(id); error = null; }
      const attempt = state?.attempts.at(-1), entry = (await this.trace.measure("snapshot-scheduler-initial", () => this.scheduler.read())).state?.entries.find(item => item.work.id === id);
      if (attempt) {
        const identity: VersionedTaskExecutionIdentity = { runId: id, configSha256: run.configSha256, bindingHash: config.binding.hash,
          claimKey: entry?.claimKey ?? "", attemptId: attempt.id, intentId: attempt.dispatch.intentId };
        const owner = await this.trace.measure("snapshot-owner", () => inspectVersionedTaskExecutionOwner(config.outputDir, identity));
        const noLaunchFailure = state?.status === "blocked" && state.stopReason === "pre-launch-admission-failed" &&
          state.verification === null && attempt.state === "failed" && attempt.threadId === null && attempt.turnId === null &&
          attempt.outputRef === null && Object.values(attempt.providerReceipts).every(receipt => receipt === null) &&
          entry?.status === "failed" && owner.jobExit === "none" && owner.childPids.length === 0;
        ownerHeld = owner.guardPresent || owner.status !== "finished" || owner.jobExit !== "confirmed" && !noLaunchFailure;
      } else ownerHeld = await this.trace.measure("snapshot-owner", async () =>
        await read(join(config.outputDir, "execution-owner.json")) !== null || await read(join(config.outputDir, "execution-guard.lock")) !== null);
      safe = !state && !ownerHeld && !entry;
      if (synchronizeReview && state?.verification?.outcome === "passed" && !ownerHeld && entry?.status === "verified" && this.reviews) {
        reviewSyncNeeded = true;
        // Concurrent callers retain ensureReview's single-flight preparation.
        // Only an isolated reader borrows its own initial readonly boundary.
        if (this.snapshotReaders.get(id) === 1) preparation = await this.readReviewPreparation(run);
        if (allowInstalledReviewRead && preparation && this.canReadInstalledReview(run, preparation)) {
          // The installed Review needs no publication or decision append.
          // Keep this final pure projection inside the same closing check.
          return this.snapshotProjection(id, false);
        }
      }
      return state;
      });
      sourceReadValid = true;
      if (initialRead && "view" in initialRead) {
        // Recheck after closing: another reader, operation or binding change
        // must take the original fresh publication path. Consume only on return.
        if (allowInstalledReviewRead && preparation && this.canReadInstalledReview(run, preparation)) {
          this.reviewReadOwners.delete(preparation);
          return initialRead;
        }
      } else state = initialRead;
      if (reviewSyncNeeded) {
        // The initial read and pure Review preparation share only this call's
        // closing check. Publication/appends finish before the fresh projection.
        await this.trace.measure("snapshot-review-sync", () => this.ensureReview(run, preparation));
        // Registration and durable human-decision catch-up finish before this
        // pure projection. Its nested Task/Review reads share one opening and
        // closing authority check; escaped readers remain independently fresh.
        return await this.trace.measure("snapshot-review-replay", () =>
          this.participant.authority.withConnectedReplay(config, () => this.snapshotProjection(id, false)));
      }
    } catch { sourceReadValid = false; error = "固定契約・実行記録を照合できません。作業を再送せず、元の成果を保持しています。"; }
    let entry: ScheduledEntry | undefined;
    try { entry = (await this.trace.measure("snapshot-scheduler-final", () => this.scheduler.read())).state?.entries.find(item => item.work.id === id); }
    catch { sourceReadValid = false; error = "共有実行記録の署名を照合できません。元の成果と受入記録を保持しています。"; }
    let status = state?.status ?? (request ? "needs_reconciliation" : "not_started");
    if (error || ownerHeld && (!live || ["ready_for_review", "accepted", "blocked", "stopped"].includes(status)) ||
      !live && ["working", "verifying", "planning"].includes(status) || entry && ["unknown", "running"].includes(entry.status) && !live) status = "needs_reconciliation";
    else if (entry?.status === "cancelled") status = "cancelled";
    else if (failed) status = "preflight_failed";
    else if (state && !request) status = "needs_reconciliation";
    else if (request && !state && !failed) status = "needs_reconciliation";
    else if (entry?.status === "queued" && !state?.attempts.length) status = this.ready.has(id) || live ? "queued" : "needs_reconciliation";
    if (["ready_for_review", "accepted"].includes(status) && this.reviews && this.manifests.has(id)) {
      try {
        const review = await this.trace.measure("snapshot-review-snapshot", () =>
          this.reviews!.snapshot(this.manifests.get(id)!.review.id, { includeRelations: false, includeFeedback: false }));
        if (review.status === "revoked") status = "review_revoked";
        else if (review.integrityError) status = review.qualityIssue && !review.artifactChanged ? "quality_issue" : "artifact_changed";
        error = review.integrityError;
      } catch { status = "needs_reconciliation"; error = "成果レビューの固定版を照合できません。元の成果と受入記録を保持しています。"; }
    }
    const display = (role: "coordinator" | "implementer"): RoleDisplay => { const profile = config.binding.roles[role].profile;
      return { model: profile.model, effort: profile.effort, profileId: profile.id, profileVersion: profile.version }; };
    const connected = await this.trace.measure("snapshot-registration", () => this.participant.authority.registration(config));
    // Contract display comes from fixed snapshot bytes, authenticated by the
    // original receipt. Freshness failure never turns into permission to start.
    const contract = this.contracts.get(id) ?? null;
    const implementer = config.binding.roles.implementer.profile;
    const lastObservation = error ? null : state?.attempts.at(-1)?.observed;
    const settingsDisplay = (settings: ImplementerSettingsDisplay): ImplementerSettingsDisplay =>
      ({ providerId: settings.providerId, model: settings.model, effort: settings.effort });
    // The task ledger records verification before the scheduler settles its
    // claim. Keep the UI in the saving state through both writes and publication.
    const completionPending = publishing || live && (status === "blocked" || status === "ready_for_review");
    const schedulingHeld = this.schedulingGate.held && !live && !completionPending &&
      (["not_started", "queued"].includes(status) || status === "quality_issue" && state?.acceptedBy === null);
    const view: VersionedTaskRunView = { executionSchema: "negi-task-execution/2", completionPending, roleProfiles: { coordinator: display("coordinator"), implementer: display("implementer") },
      implementerSettings: { requested: settingsDisplay(implementer), observed: lastObservation ? settingsDisplay(lastObservation) : null,
        status: error ? "unavailable" : lastObservation ? "observed" : "not_observed" },
      canManageRevisionCandidates: !this.closing && !completionPending && this.participant.localRevisionActions === "candidate_abandonment/1" && Boolean(this.participant.revisionReader && this.reviews),
      canCorrectModel: !this.schedulingGate.held && status === "quality_issue" && state?.acceptedBy === null && !this.closing && !completionPending && !live && this.participant.modelCorrectionActions === "authenticated-model-revision/1" &&
        Boolean(this.participant.revisionReader && this.reviews),
      id, title: connected.title, configSha256: run.configSha256, project: contract?.project ?? config.binding.projectId,
      objective: contract?.objective ?? "固定契約の照合が必要です。", taskId: contract?.vaultId ?? "", version: contract?.version ?? 0,
      baseSha: config.binding.baseSha, checkout: config.checkout, acceptance: contract?.acceptance ?? [], allowedPaths: contract?.scope?.allowedPaths ?? [],
      verification: contract?.verification ?? [], outOfScope: contract?.scope?.out ?? [], invariants: contract?.invariants ?? [],
      status, canStart: !this.schedulingGate.held && !this.closing && !completionPending && !request && !stop && !failed && safe && !live && !error,
      canStop: !completionPending && (live || entry?.status === "queued"), live, startHoldReason: schedulingHeld ? EXECUTION_SCHEDULING_HELD_NOTE : error ?? (failed ? "実行状態の照合が必要です。元の作業と記録を保持しています。" : undefined),
      executionPhase: live && !completionPending ? ["working", "verifying"].includes(state?.status ?? "") ? "working" : "waiting_for_worker" : null, stopRequested: Boolean(stop),
      error, verificationOutcome: status === "needs_reconciliation" ? null : state?.verification?.outcome ?? null,
      acceptedBy: status === "needs_reconciliation" ? null : state?.acceptedBy ?? null,
      attempts: state?.attempts.map(attempt => ({ role: attempt.logicalRole, model: attempt.requested.model, state: attempt.state, usage: attempt.usage })) ?? [],
      reviewId: this.manifests.get(id)?.review.id ?? null, approvals: [], resultRevisionCount: state?.resultRevisions?.length ?? 0, canInspectPreflight: false, canInspectReconciliation: false,
      ...(request ? { requestedBy: request.requestedBy } : {}) };
    return { view, source: sourceReadValid ? { state, entry: entry ?? null } : null };
  }
  start(id: string, configSha256: string, requestId: string, requestedBy: TaskRequestOrigin): Promise<VersionedTaskRunView> {
    return this.track(() => this.startOnce(id, configSha256, requestId, requestedBy));
  }
  private async startOnce(id: string, configSha256: string, requestId: string, requestedBy: TaskRequestOrigin): Promise<VersionedTaskRunView> {
    const run = this.registered(id), checked = origin(requestedBy);
    check(!this.closing && configSha256 === run.configSha256 && isReviewRequestId(requestId), "start identity invalid");
    const existing = await this.request(run);
    if (existing) { check(existing.requestId === requestId.toLowerCase() && same(existing.requestedBy, checked), "already requested; inspect existing run"); return this.snapshot(id); }
    const pending = this.starting.get(id);
    if (pending) { await pending; return this.start(id, configSha256, requestId, checked); }
    const operation = withTaskPreflightLock(this.root, id, run.configSha256, async () => {
      check(!this.closing && (await this.snapshot(id)).canStart && !this.closing, "cannot start again");
      await save(this.path(run, "request.json"), { schema: "negi-task-start/2", runId: id, configSha256,
        bindingHash: run.config.binding.hash, requestId: requestId.toLowerCase(), requestedBy: checked, at: new Date().toISOString() } satisfies Request);
      try { await prepareVersionedTask(await this.options(run)); if (!this.closing) this.ready.add(id); }
      catch { await save(this.path(run, "failure.json"), { schema: "negi-task-preflight-failure/2", configSha256, bindingHash: run.config.binding.hash }); }
    });
    this.starting.set(id, operation);
    try { await operation; } finally { this.starting.delete(id); }
    this.wake();
    try { await this.resultChanged(id); } catch { /* Durable Task facts are recovered separately from notification publication. */ }
    return this.snapshot(id);
  }
  async pump(): Promise<void> {
    if (this.closing || this.schedulingGate.held) return;
    for (const operation of this.corrections.values()) void operation.then(actions => actions.kick()).catch(() => {});
    if (this.pumping) { this.pumpAgain = true; return; } this.pumping = true;
    let finishPump!: () => void;
    this.pumpFinished = new Promise(resolve => { finishPump = resolve; });
    try {
      const state = (await this.scheduler.read()).state;
      if (!state || this.closing) return;
      for (const id of this.ready) {
        if (this.closing) return;
        const entry = state.entries.find(item => item.work.id === id);
        if (this.active.has(id) || this.finalizing.has(id) || !entry || !schedulerWorkEligible(state, entry)) continue;
        const run = this.registered(id), controller = new AbortController();
        const promise: Promise<void> = Promise.resolve().then(async () => {
          if (this.closing || controller.signal.aborted) return;
          const options = await this.options(run);
          if (this.closing || controller.signal.aborted) return;
          const result = await runVersionedTask({ ...options, signal: controller.signal });
          if (result.attempts.length || !["queued", "ready_for_worker"].includes(result.status)) this.ready.delete(id);
          if (result.verification?.outcome === "passed") {
            try { await this.ensureReview(run); } catch { /* Snapshot reports review reconciliation; never retry execution. */ }
          }
        }).catch(() => this.hold(run))
          .finally(async () => {
            // Publication reads the non-live signed result through resultSource.
            // Keep this separate from active, so clients cannot mistake an
            // incomplete notification/scheduler publication for a terminal view.
            this.finalizing.add(id);
            this.active.delete(id);
            try { await this.resultChanged(id); } catch { /* Notification recovery never redispatches the Task. */ }
            const current = (await this.scheduler.read()).state?.entries.find(item => item.work.id === id);
            if (current && current.status !== "queued") { this.capacityReleased(); this.wake(); }
          }).catch(() => { this.ready.delete(id); this.errors.set(id, "実行記録の保存を照合してください。自動再送は保留しています。"); })
          .finally(() => { this.finalizing.delete(id); this.runningOperations.delete(promise); });
        this.runningOperations.add(promise);
        this.active.set(id, { controller, promise });
      }
    } finally { this.pumping = false; finishPump(); if (this.pumpAgain) { this.pumpAgain = false; this.wake(); } }
  }
  stop(id: string, configSha256: string) { return this.track(() => this.stopOnce(id, configSha256)); }
  private async stopOnce(id: string, configSha256: string) {
    const run = this.registered(id); check(configSha256 === run.configSha256, "stop identity changed");
    const active = this.active.get(id); active?.controller.abort(); this.ready.delete(id);
    if (active) await active.promise;
    const entry = (await this.scheduler.read()).state?.entries.find(item => item.work.id === id);
    if (entry?.status === "queued") {
      const work = versionedTaskScheduledWork(run.config, run.configSha256);
      check(same(entry.work, work), "queued registration differs");
      await this.scheduler.append(versionedTaskSchedulerEvent(work, `${id}:ui-cancel`, new Date().toISOString(),
        { type: "cancel_queued", workId: id, reason: "Authenticated user requested cancellation" }));
      this.capacityReleased();
    } else check(active || entry?.status === "cancelled", "no process handle; reconciliation required");
    // Publication records a confirmed queued cancellation or local abort request.
    // It never claims that a process in another service has been stopped.
    await save(this.path(run, "stop.json"), { schema: "negi-task-stop/2", configSha256, bindingHash: run.config.binding.hash });
    try { await this.resultChanged(id); } catch { /* The cancellation remains durable even if notification append is interrupted. */ }
    return this.snapshot(id);
  }
  async close() { this.closing = true; this.detachScheduler?.(); this.detachReviews?.(); for (const active of this.active.values()) active.controller.abort();
    const correctionClose = [...this.corrections.values()].map(operation => operation.then(actions => actions.close()));
    // Terminal views may already be non-live while their durable notification
    // is still being appended. Shutdown must wait for that final publication.
    await Promise.allSettled([this.pumpFinished, ...this.starting.values(), ...this.reviewOperations.values(), ...this.runningOperations, ...correctionClose]);
    // Finishing an admitted publication can enqueue a notification after the
    // first snapshot. Drain those continuations before reporting shutdown.
    while (this.runningOperations.size) await Promise.allSettled([...this.runningOperations]); }
}

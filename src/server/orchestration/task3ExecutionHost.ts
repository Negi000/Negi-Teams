import type { DevelopmentExecution } from "./developmentExecution.ts";
import { publishTaskResult, type Publication } from "./task3TransferPublish.ts";
import { assertApplicationUndoHostState } from "./taskApplicationUndoPreview.ts";
import {HandoffNotPaused, inspectRegisteredHandoff} from "./task3RegisteredHandoff.ts";
import {collectTransfer,transferApplication,type TransferAction} from "./task3TransferApplication.ts";
import {recordTransferAcceptance} from "./task3TransferAcceptance.ts";
import {verificationPolicy} from "./task3TransferVerification.ts";
import {projectHandoffContext} from "./task3HandoffContext.ts";
import { exportGitHandoff, type HandoffScope } from "./task3GitHandoff.ts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CodexSubscriptionConnection, ManagedSubscriptionTaskAccount } from "./codexSubscription.ts";
import type { Task3ExecutionAuthority, Task3RegistrationDisplay } from "./task3ExecutionAuthority.ts";
import { Task3NativeWorkflowRuntime } from "./task3NativeWorkflowRuntime.ts";
import { task3LiveOutputEnabled, type Task3CommandOutput } from "./task3NativeTurn.ts";
import { task3LiveStage, type Task3LiveStage } from "./task3LiveStage.ts";
import type { Task3WorkflowAdmission } from "./task3WorkflowAdmission.ts";
import { Task3WorkflowJournal, type Task3ActivityView, type Task3WorkflowView } from "./task3WorkflowJournal.ts";
import { Task3WorkflowService, type Task3WorkflowRuntime } from "./task3WorkflowService.ts";
import { Task3WorktreeAuthority } from "./task3WorktreeAuthority.ts";
import { task3WorkflowOrder, workflowCheck as check } from "./task3Workflow.ts";
import { acceptTask3CheckoutReview, readTask3CheckoutReview, verifyTask3Checkout, withTask3CheckoutApplication } from "./task3CheckoutVerification.ts";
import { applicationActionExists, applicationUndoActionPreview, applicationUndoAlreadyRequested, readApplicationAction, releasedTask3Application, releasedTask3BoardStage } from "./taskApplicationActions.ts";
import { executeTaskApplication } from "./taskApplicationExecution.ts";
import { taskApplicationVolumeHold } from "./taskApplicationNative.ts";
import { confirmTaskApplicationUndo, executeTaskApplicationUndo } from "./taskApplicationUndoExecution.ts";
import { recoverTaskApplicationNativeRequest, recoverTaskApplicationPublication, taskApplicationNativeRecoveryPreview } from "./taskApplicationPublicationService.ts";
import type { TaskApplicationActionState, TaskApplicationTarget } from "../../shared/taskApplication.ts";
import type { Task3StartHold } from "../../shared/task3MobileProgress.ts";

type AccountConnection = Pick<CodexSubscriptionConnection, "status" | "withSelectedAccount">;
export type Task3LiveOutputView = { id: string } & (
  { status: "disabled" | "inactive" | "waiting" } |
  ({ status: "live"; configSha256: string; stepId: string } & Task3CommandOutput)
);
export interface Task3ExecutionView {
  schema: "negi-task3-execution-view/1";
  id: string;
  configSha256: string;
  phase: Task3WorkflowView["phase"] | "running" | "stopping" | "attention" | "reconciling" | "verifying" | "review" | "verification-failed" | "accepted" | "applying" | "restoring";
  canStart: boolean;
  startHold?: Task3StartHold;
  elapsedSeconds?: number;
  readOnly?: true;
  canVerify?: boolean;
  canApply?: boolean;
  nativeProgress?: Task3WorkflowView["nativeProgress"];
  liveStage?: Task3LiveStage;
  pausing?: true;
  resumable?: true;
  stopSha256?: string;
  stopObservationId?: string;
  recovery?: Task3WorkflowView["recovery"];
  recoverySha256?: string;
  application?: TaskApplicationActionState;
  canRecoverApplication?: true;
  review?: Exclude<Awaited<ReturnType<typeof readTask3CheckoutReview>>["review"], null | { phase: "attention" }>;
}
/** A display hint only. No source text, model output or execution capability. */
export function projectExecutionStage(view: Task3ExecutionView) {
  switch (view.phase) {
    case "ready": case "waiting-for-capacity": return view.resumable ? "paused" : "registered";
    case "running": case "stopping": case "verifying": case "applying": case "restoring": return "active";
    case "awaiting-verification": return "review";
    case "review": return "verified";
    case "accepted": {
      const action = view.application;
      if (!action) return "accepted";
      if (action.operationId !== view.id || action.configSha256 !== view.configSha256) return "uncertain";
      if (action.application.status === "held" || action.undo.status === "held") return "uncertain";
      if (action.application.status === "rolled_back" || action.undo.status === "rolled_back") return "rolled-back";
      return action.application.status === "applied" && action.undo.status === "not_requested" ? "applied" : "uncertain";
    }
    default: return "uncertain";
  }
}
type BoardEntry = { config?: string; stage?: ReturnType<typeof projectExecutionStage>; retryAt?: number };

interface Job {
  id: string;
  configSha256: string;
  stopSha256: string;
  pauseRequested?: boolean;
  stopRequested: boolean;
  runner: Task3WorkflowService | null;
  pending: Promise<boolean> | null;
  started: number;
  stage: Task3LiveStage;
}
const elapsedSeconds = (started: number) => Math.max(0, Math.floor((performance.now() - started) / 1000));

/** One explicit user request at a time, with the selected account held through
 * native drain and signed settlement. Reopening status never borrows it. */
export class Task3ExecutionHost {
  private closed = false;
  private active: Job | null = null;
  private unresolved = false;
  private attention: string | null = null;
  private closing: Promise<void> | null = null;
  private resultJob: { id: string; configSha256: string; phase: "reconciling" | "verifying" | "applying" | "restoring"; pending: Promise<unknown>; abort: AbortController; started: number } | null = null;
  private failedVerification: string | null = null;
  private readonly reads = new Set<Promise<unknown>>();
  private readonly boardStages = new Map<string, BoardEntry>();
  private restoringStage = false;

  constructor(private readonly authority: Task3ExecutionAuthority, private readonly admission: () => Task3WorkflowAdmission,
    private readonly connection: AccountConnection | null, private readonly available: () => boolean,
    private readonly runtime: (worktrees: Task3WorktreeAuthority, account: ManagedSubscriptionTaskAccount)
      => Task3WorkflowRuntime = (worktrees, account) => new Task3NativeWorkflowRuntime(worktrees, account),
    private readonly transferred:(id:string)=>boolean = ()=>false) {}

  private startHold(): Task3ExecutionView["startHold"] {
    if (this.closed || !this.available()) return "host-held";
    if (this.unresolved) return "needs-reconciliation";
    if (this.active) return "execution-busy";
    if (this.resultJob) return "result-busy";
    if (!this.connection) return "connection-unconfigured";
    const connection = this.connection.status();
    if (connection.phase !== "ready" || connection.selectedAccount?.ready !== true) return "connection-unavailable";
    return undefined;
  }
  // Only a readiness check. Approval, registration and start each need their own consent.
  get readyForOfficialApproval() { return this.startHold() === undefined; }
  // A plan alone is not a completed execution. Bind its signed receipt to
  // the registration and the final, non-reverted application of this run.
  async appliedOfficialPlan(project:string,id:string,receipt:string) {
    if(!this.readyForOfficialApproval)return false;
    const {config}=await this.authority.readRegistration(id);
    const {planner,projectId}=config.assignment;
    if(projectId!==project || !("kind" in planner) || planner.kind!=="official-plan" ||
      planner.requestId!==id || planner.receiptSha256!==receipt)return false;
    const identity={runId:config.runId,configSha256:config.configSha256,bindingHash:config.assignment.hash};
    const state=await readApplicationAction(this.authority.registrations,identity,id,false);
    return this.readyForOfficialApproval && state.application.status==="applied" && state.undo.status==="not_requested";
  }
  get readOnly() { return this.connection === null; }
  currentOperation() {
    if (this.closed) return undefined;
    if (this.active) return { id: this.active.id, phase: this.active.stopRequested ? "stopping" as const : "running" as const };
    if (this.resultJob) return { id: this.resultJob.id, phase: this.resultJob.phase };
    return null;
  }
  private resultSlotAvailable() { return !this.closed && !this.active && !this.resultJob && this.available(); }
  private availableToReview() { return !this.readOnly && this.resultSlotAvailable(); }
  private availableToApply() { return process.platform === "win32" && this.availableToReview(); }
  private availableForApplicationRecovery() { return process.platform === "win32" && this.resultSlotAvailable(); }

  private async applicationHold(target: TaskApplicationTarget) {
    if (process.platform !== "win32") return "この端末では反映操作を利用できません。";
    const directories = await Promise.all([target.repository, target.gitDirectory, target.commonDirectory,
      this.authority.registrations.root].map(path => lstat(path, { bigint: true })));
    const [repository, git, common, storage] = directories;
    const hold = taskApplicationVolumeHold(repository.dev, git.dev, common.dev, storage.dev, true);
    return hold === "git-volume" ? "作業ツリーとGitの管理フォルダを同じボリュームに置いてください。" : null;
  }

  private async applicationIdentity(view: Task3ExecutionView) {
    const { config } = await this.authority.readRegistration(view.id);
    check(config.configSha256 === view.configSha256, "Task3 application registration changed");
    return { runId: config.runId, configSha256: config.configSha256, bindingHash: config.assignment.hash };
  }

  private async withResultJob<T>(view: Task3ExecutionView, phase: "reconciling" | "verifying" | "applying" | "restoring",
    operation: (assertWritable: () => void) => Promise<T>, applicationRecovery = false) {
    check(applicationRecovery ? this.availableForApplicationRecovery() : this.availableToReview(), "Task3 result operation unavailable");
    const abort = new AbortController();
    const assertWritable = () => check(!abort.signal.aborted && this.available(), "Task3 result operation held");
    const pending = Promise.resolve().then(() => operation(assertWritable));
    // A preview of an accepted result cannot change its application.
    if (phase !== "verifying" || view.phase !== "accepted") this.boardStages.delete(view.id);
    this.resultJob = { id: view.id, configSha256: view.configSha256, phase, pending, abort, started: performance.now() };
    try { return await pending; } finally { this.resultJob = null; }
  }

  private readForStart(id: string) {
    return this.readWithJournal(id, saved => saved, undefined, true);
  }

  private readWithJournal<T>(id: string, project: (view: Task3WorkflowView, journal: Task3WorkflowJournal | null) => T | Promise<T>,
    display?: Task3RegistrationDisplay, forStart = false) {
    check(!this.closed, "Task3 execution host closed");
    const admission = this.admission();
    const reader = new Task3WorkflowService(this.authority, null, () => {}, admission);
    return this.trackRead((async () => {
      try {
        if (forStart) admission.assertStartConfigured();
        return await reader.statusWithJournal(id, project, display);
      } finally { await reader.close(); }
    })());
  }

  private trackRead<T>(read: Promise<T>): Promise<T> {
    this.reads.add(read);
    void read.then(() => this.reads.delete(read), () => this.reads.delete(read));
    return read;
  }

  private view(id: string, configSha256: string, phase: Task3ExecutionView["phase"], canStart = false): Task3ExecutionView {
    return { schema: "negi-task3-execution-view/1", id, configSha256, phase, canStart, ...(this.readOnly ? { readOnly: true } : {}) };
  }

  private activeView(job: Job): Task3ExecutionView {
    const view = this.view(job.id, job.configSha256, job.stopRequested ? "stopping" : "running");
    const nativeProgress = job.runner?.nativeProgress();
    const liveStage = job.stage.phase === "draining-runtime" ? job.stage : job.runner?.liveStage() ?? job.stage;
    // Correlation for tab recovery only. The stop operation requires the original credential.
    return { ...view, liveStage, ...(job.pauseRequested && !job.stopRequested ? {pausing:true as const} : {}), elapsedSeconds: elapsedSeconds(job.started), ...(job.stopRequested ? {} : { stopSha256: job.stopSha256,
      stopObservationId: createHash("sha256").update("negi-task3-stop-observation/1\0").update(job.stopSha256).digest("hex") }),
      ...(nativeProgress ? { nativeProgress } : {}) };
  }

  liveOutput(id: string): Task3LiveOutputView {
    if (!task3LiveOutputEnabled()) return { id, status: "disabled" };
    const job = this.active;
    if (this.closed || !job || job.id !== id) return { id, status: "inactive" };
    const output = job.runner?.liveCommandOutput();
    return output ? { id, status: "live", configSha256: job.configSha256, ...output } : { id, status: "waiting" };
  }

  activity(id: string, stepId?: string): Promise<Task3ActivityView> {
    check(!this.closed, "Task3 execution host closed");
    return this.trackRead(this.readActivity(id, stepId));
  }

  private async readActivity(id: string, stepId?: string): Promise<Task3ActivityView> {
    const { config } = await this.authority.readRegistration(id);
    const steps = task3WorkflowOrder(config);
    check(stepId === undefined || steps.some(step => step.id === stepId), "step not approved");
    const journal = await Task3WorkflowJournal.open(join(dirname(config.snapshot), "workflow"), config);
    const detail = await journal?.activity(stepId) ?? {
      steps: steps.map(step => ({ id: step.id, status: "waiting" as const, events: [] })),
      selected: stepId === undefined ? null : { stepId, outputs: null },
    };
    return { schema: "negi-task3-activity/1", id, configSha256: config.configSha256, selected: detail.selected,
      steps: detail.steps.map(record => {
        const step = steps.find(candidate => candidate.id === record.id);
        const role = config.assignment.roles.find(candidate => candidate.definition.id === step?.role.id);
        check(role, "activity step differs from the approved assignment");
        return { ...record, approved: { role: role.definition.title, model: role.binding.profile.model, filesystem: role.definition.access } };
      }) };
  }

  // Called inside the board's SQLite snapshot. Restore at most one visible
  // registration at a time, after leaving SQLite and without loading file text.
  projectStage(id: string, config: string) {
    const job = this.active?.id === id ? this.active : this.resultJob?.id === id ? this.resultJob : null;
    if (job) return job.configSha256 === config ? "active" : "uncertain";
    const entry = this.boardStages.get(id);
    if (entry?.config && entry.config !== config) return "uncertain";
    if (!this.closed && !this.restoringStage && !this.active && !this.resultJob && !this.reads.size &&
        (!entry || (entry.retryAt !== undefined && entry.retryAt <= Date.now()))) {
      this.restoringStage = true;
      queueMicrotask(async () => {
        try {
          if (!this.closed && !this.active && !this.resultJob && !this.reads.size && this.boardStages.get(id) === entry) {
            const loading = this.beginBoardRead(id);
            const stage = await this.trackRead(releasedTask3BoardStage(this.authority.registrations, id, config)).catch(() => undefined);
            if (this.closed || this.boardStages.get(id) !== loading) return;
            if (stage) {
              loading.config = config;
              loading.stage = stage;
            } else if (!this.active && !this.resultJob) {
              await this.status(id, undefined, false);
            } else this.boardStages.delete(id);
          }
        } catch { /* status records a temporary hold */ }
        finally { this.restoringStage = false; }
      });
    }
    return entry?.stage ?? "checking";
  }

  private beginBoardRead(id: string) {
    // Only retain the stage of a completed observation. A job invalidates
    // the entry, so a late read cannot overwrite a newer result.
    const prior = this.boardStages.get(id);
    const entry: BoardEntry = {config: prior?.config, stage: prior?.stage};
    this.boardStages.delete(id);
    this.boardStages.set(id, entry);
    // Up to 32 projects × 5 recent local registrations, plus ordinary detail reads.
    if (this.boardStages.size > 320) this.boardStages.delete(this.boardStages.keys().next().value!);
    return entry;
  }

  async status(id: string, display?: Task3RegistrationDisplay, expandReviewText = true): Promise<Task3ExecutionView> {
    if (this.active?.id === id) return this.activeView(this.active);
    const result = this.resultJob;
    if (result?.id === id) return { ...this.view(id, result.configSha256, result.phase), elapsedSeconds: elapsedSeconds(result.started) };
    const entry = this.beginBoardRead(id);
    try {
      const view = await this.readStatus(id, display, expandReviewText);
      entry.config = view.configSha256;
      entry.stage = projectExecutionStage(view);
      return view;
    } catch (error) {
      entry.stage = "uncertain";
      entry.retryAt = Date.now() + 30_000;
      throw error;
    }
  }

  private async readStatus(id: string, display: Task3RegistrationDisplay | undefined, expandReviewText: boolean): Promise<Task3ExecutionView> {
    const { saved, checkout } = await this.readWithJournal(id, async (saved, journal) => ({ saved,
      checkout: saved.phase === "awaiting-verification" ? await readTask3CheckoutReview(this.authority, id, saved.configSha256, journal ?? undefined, saved, expandReviewText) : null,
    }), display);
    if (saved.phase === "awaiting-verification") {
      check(checkout, "Task3 checkout review unavailable");
      const { identity, review } = checkout;
      if (review?.phase === "attention" || this.failedVerification === id) return this.view(id, saved.configSha256, "attention");
      if (review) {
        const view = { ...this.view(id, saved.configSha256, review.phase), review: {
          ...review, canAccept: review.canAccept && this.availableToReview(),
        } };
        if (review.phase !== "accepted") return view;
        const proofs = this.authority.registrations;
        // Task3 has one immutable accepted revision. Its registration identifies
        // the one application reservation across browser and host restarts.
        if (await applicationActionExists(proofs, identity, id)) {
          const application = await readApplicationAction(proofs, identity, id, this.availableToApply());
          const held = application.application.status === "held" || application.undo.status === "held";
          return { ...view, application, ...(held && this.availableForApplicationRecovery() ? { canRecoverApplication: true as const } : {}) };
        }
        return { ...view, canApply: this.availableToApply() };
      }
      return { ...this.view(id, saved.configSha256, saved.phase), canVerify: this.availableToReview() };
    }
    const startable = saved.phase === "ready" || saved.phase === "waiting-for-capacity";
    const attention = startable && this.attention === id;
    const startHold = startable && !attention ? (this.transferred(id) ? "host-held" : this.startHold()) : undefined;
    const view = this.view(id, saved.configSha256, attention ? "attention" : saved.phase, startable && !attention && !startHold);
    return { ...view, ...(startable && saved.steps.some(step=>step.status==="completed") ? {resumable:true as const} : {}), ...(startHold ? { startHold } : {}), ...(saved.nativeProgress ? { nativeProgress: saved.nativeProgress } : {}),
      ...(saved.recovery ? { recovery: saved.recovery } : {}),
      ...(saved.recoverySha256 && this.availableToReview() ? { recoverySha256: saved.recoverySha256 } : {}) };
  }

  async reconcile(id: string, expectedHash: string): Promise<Task3ExecutionView> {
    const saved = await this.status(id);
    check(saved.phase === "needs-reconciliation" && saved.recoverySha256 === expectedHash, "original native recovery unavailable");
    await this.withResultJob(saved, "reconciling", async assertWritable => {
      const admission = this.admission();
      try { await admission.reconcile(id, expectedHash, assertWritable); }
      finally { await admission.close(); }
    });
    return this.status(id);
  }

  async verify(id: string, expectedHash: string): Promise<Task3ExecutionView> {
    const saved = await this.status(id);
    check(this.availableToReview() && saved.canVerify && saved.configSha256 === expectedHash, "Task3 checkout verification unavailable");
    const worktrees = new Task3WorktreeAuthority(this.authority), abort = new AbortController();
    const pending = (async () => {
      try { await verifyTask3Checkout(this.authority, worktrees, id, abort.signal); }
      finally { await worktrees.close(); }
    })();
    this.boardStages.delete(id);
    this.resultJob = { id, configSha256: expectedHash, phase: "verifying", pending, abort, started: performance.now() };
    void pending.then(() => { this.resultJob = null; }, () => { this.failedVerification = id; this.resultJob = null; });
    return this.view(id, expectedHash, "verifying");
  }

  async accept(id: string, expectedHash: string): Promise<Task3ExecutionView> {
    // The signed review gates the operation. Full text is checked under the
    // original checkout claim, once, immediately before recording acceptance.
    const saved = await this.status(id, undefined, false);
    if (saved.phase === "accepted" && saved.review?.reviewSha256 === expectedHash) return this.status(id);
    check(this.availableToReview() && saved.phase === "review" && saved.review?.reviewSha256 === expectedHash,
      "Task3 checkout acceptance unavailable");
    const preview = await this.withResultJob(saved, "verifying", async assertWritable => {
      const worktrees = new Task3WorktreeAuthority(this.authority);
      try {
        return await acceptTask3CheckoutReview(this.authority, worktrees, id, saved.configSha256, expectedHash, assertWritable);
      } finally { await worktrees.close(); }
    });
    const current = await this.status(id, undefined, !preview);
    if (preview && current.phase === "accepted" && current.configSha256 === saved.configSha256 &&
        current.review?.reviewSha256 === expectedHash) {
      current.review.files = current.review.files.map((file, i) => ({ ...file, ...preview[i] }));
    }
    return current;
  }

  async previewApplication(id: string, expectedHash: string) {
    const saved = await this.status(id, undefined, false);
    check(saved.phase === "accepted" && !saved.application && saved.review?.reviewSha256 === expectedHash,
      "Task3 application preview unavailable");
    return this.withResultJob(saved, "verifying", async assertWritable => {
      const worktrees = new Task3WorktreeAuthority(this.authority);
      try {
        return await withTask3CheckoutApplication(this.authority, worktrees, id, async ({ config, recapture }) => {
          check(config.configSha256 === saved.configSha256, "Task3 application registration changed");
          const { manifest, previewSha256 } = await recapture();
          const hold = await this.applicationHold(manifest.target);
          assertWritable();
          check(manifest.artifactSha256 === expectedHash, "Task3 application preview changed");
          return { schema: "negi-task3-application-preview/1" as const, id, reviewSha256: expectedHash,
            previewSha256, head: manifest.target.head, ref: manifest.target.ref, hold,
            files: manifest.files.map(({ path, operation }) => ({ path, operation })) };
        });
      } finally { await worktrees.close(); }
    });
  }

  async apply(id: string, expectedHash: string): Promise<Task3ExecutionView> {
    const saved = await this.status(id, undefined, false);
    check(saved.canApply && this.availableToApply(), "Task3 application unavailable");
    await this.withResultJob(saved, "applying", async assertWritable => {
      const proofs = this.authority.registrations;
      let identity: import("./taskApplicationActions.ts").ApplicationActionIdentity | undefined;
      const worktrees = new Task3WorktreeAuthority(this.authority);
      try {
        await withTask3CheckoutApplication(this.authority, worktrees, id, async ({ config, commands, recapture, assertSource }) => {
          check(config.configSha256 === saved.configSha256, "Task3 application registration changed");
          identity = { runId: config.runId, configSha256: config.configSha256, bindingHash: config.assignment.hash };
          const capture = await recapture();
          check(capture.previewSha256 === expectedHash && capture.manifest.artifactSha256 === saved.review?.reviewSha256,
            "Task3 application confirmation changed");
          const hold = await this.applicationHold(capture.manifest.target);
          check(!hold, hold ?? "Task3 application target unavailable");
          assertWritable();
          await executeTaskApplication({ proofs, operationId: id, previewSha256: expectedHash, configSha256: identity.configSha256,
            checkout: config.checkout, capture, commands, assertSource, recapture: async () => {
              const current = await recapture();
              assertWritable();
              return current;
            } });
        });
      } catch (error) {
        if (!identity || !await applicationActionExists(proofs, identity, id)) throw error;
      } finally { await worktrees.close(); }
    });
    return this.status(id);
  }

  async publishLocal(pin: Awaited<ReturnType<DevelopmentExecution["publication"]>>, operation: Publication, expectedHash: string) {
    const { draftId, taskId, config } = pin;
    const phase = operation === "commit" || operation === "push" ? "applying" : "verifying";
    return this.withResultJob(this.view(draftId, config, phase), phase, async writable => {
      const fresh = () => {
        writable();
        check(!this.transferred(draftId) && !this.unresolved, "Local publication held");
        pin.assertCurrent();
      };
      fresh();
      const proofs = this.authority.registrations;
      const history = await releasedTask3Application(proofs, draftId, config);
      check(history?.result.data.outcome === "applied", "No applied local result");
      const { manifest } = history.intent;
      const { repository } = manifest.target;
      check(operation !== "publication" || expectedHash === manifest.artifactSha256, "Reviewed result changed");
      const result = await publishTaskResult({
        operation, taskId, previewSha256: expectedHash, receiptSha256: manifest.artifactSha256,
        application: history.released.evidenceRef, proofs, runId: manifest.runId, repository,
        dir: this.authority.root, checkout: repository, fresh,
        readApplied: async () => (await assertApplicationUndoHostState(history, "applied")).result,
      });
      return { ...result, taskId };
    });
  }

  async previewUndo(id: string, expectedHash: string) {
    const saved = await this.status(id);
    check(saved.application?.canInspectUndo && saved.review?.reviewSha256 === expectedHash, "Task3 undo preview unavailable");
    return this.withResultJob(saved, "verifying", async assertWritable => {
      const identity = await this.applicationIdentity(saved);
      const preview = await applicationUndoActionPreview(this.authority.registrations, identity, id, true);
      assertWritable();
      return preview;
    });
  }

  async undo(id: string, expectedHash: string): Promise<Task3ExecutionView> {
    const saved = await this.status(id);
    check(saved.application?.canInspectUndo && this.availableToApply(), "Task3 undo unavailable");
    await this.withResultJob(saved, "restoring", async assertWritable => {
      const identity = await this.applicationIdentity(saved), proofs = this.authority.registrations;
      const options = { proofs, runId: identity.runId, operationId: id, confirmationId: randomUUID(), previewSha256: expectedHash };
      assertWritable();
      try {
        await confirmTaskApplicationUndo(options);
        assertWritable();
        await executeTaskApplicationUndo(options);
      } catch (error) {
        if (!await applicationUndoAlreadyRequested(proofs, identity, id)) throw error;
      }
    });
    return this.status(id);
  }

  private async applicationRecoveryJob<T>(id: string, kind: "application" | "undo",
    operation: (identity: Awaited<ReturnType<Task3ExecutionHost["applicationIdentity"]>>, assertWritable: () => void) => Promise<T>) {
    const saved = await this.status(id);
    check(saved.phase === "accepted" && saved.canRecoverApplication && saved.application?.operationId === id &&
      (kind === "application" ? saved.application.application : saved.application.undo).status === "held", "Task3 recovery unavailable");
    return this.withResultJob(saved, "reconciling", async assertWritable => {
      const identity = await this.applicationIdentity(saved);
      assertWritable();
      return operation(identity, assertWritable);
    }, true);
  }

  async previewApplicationRecovery(id: string, kind: "application" | "undo", configSha256: string) {
    return this.applicationRecoveryJob(id, kind, async (identity, assertWritable) => {
      check(identity.configSha256 === configSha256, "Task3 recovery registration changed");
      const preview = await taskApplicationNativeRecoveryPreview(this.authority.registrations, identity, id, kind, true, true);
      assertWritable();
      return preview;
    });
  }

  async confirmApplicationRecovery(id: string, kind: "application" | "undo", mode: "publication" | "native", expectedHash: string) {
    await this.applicationRecoveryJob(id, kind, async (identity, assertWritable) => {
      const proofs = this.authority.registrations;
      const result = mode === "native" ? await recoverTaskApplicationNativeRequest(proofs, identity, id, kind, expectedHash, assertWritable) :
        await recoverTaskApplicationPublication(proofs, identity, id, kind, expectedHash, assertWritable);
      check(result.entry.status === "saved", "Task3 recovery outcome not saved");
    });
    return this.status(id);
  }

  async collectHandoff(scope:HandoffScope,checkpoint:string,packet:Buffer){
    const {draftId,config}=scope.pin;
    check(this.transferred(draftId) && !this.unresolved,"transfer not confirmed");
    return this.withResultJob(this.view(draftId,config,"verifying"),"verifying",async writable=>
      collectTransfer(this.authority,scope,checkpoint,packet,writable));
  }

  async handoffApplication(current:Parameters<typeof recordTransferAcceptance>[1],input:TransferAction){
    const {draftId,config}=current().scope.pin;
    check(this.transferred(draftId) && !this.unresolved,"transfer not confirmed");
    const phase=["apply","commit","push"].includes(input.operation)?"applying":input.operation==="undo"?"restoring":"verifying";
    return this.withResultJob(this.view(draftId,config,phase),phase,async writable=>
      transferApplication(this.authority,current,input,writable,target=>this.applicationHold(target)));
  }

  async recordHandoffAcceptance(current:Parameters<typeof recordTransferAcceptance>[1]){
    const {draftId,config}=current().scope.pin;
    check(this.transferred(draftId) && !this.unresolved,"transfer not confirmed");
    return this.withResultJob(this.view(draftId,config,"verifying"),"verifying",async writable=>
      recordTransferAcceptance(this.authority,current,writable));
  }

  handoffPolicy(scope:HandoffScope){
    return this.trackRead(this.authority.withRegisteredWorktreeRead(scope.pin.draftId,async ({config,source,verification})=>{
      check(!this.closed && config.configSha256===scope.pin.config,"registration changed");
      return verificationPolicy(source.verification,verification);
    }));
  }

  handoffContext(scope:HandoffScope,step:string,results:import("./transferLedger.ts").StepResult[]) {
    const {draftId,config}=scope.pin;
    return this.trackRead((async()=>{
      const original=await this.authority.withRegisteredWorktreeRead(draftId,async ({config,source})=>({config,source}));
      check(original.config.configSha256===config,"registration changed");
      return this.readWithJournal(draftId,async(view,journal)=>{
        check(journal && view.configSha256===config && !this.closed && !this.active && !this.resultJob &&
          !this.unresolved && (view.phase==="ready"||view.phase==="waiting-for-capacity"),"no confirmed boundary");
        return projectHandoffContext(original,step,await journal.completedEvidence(),results);
      });
    })());
  }


  // Only a drained boundary with completed work is transferable. In
  // particular, a stop request, lost connection or recovery hold is not one.
  async registeredOffer(request:Parameters<typeof inspectRegisteredHandoff>[1]){
    const view=await this.status(request.pin.draftId,undefined,false);
    check(view.id===request.pin.draftId && view.configSha256===request.pin.config,"Registration changed");
    if (!view.resumable || (view.phase!=="ready" && view.phase!=="waiting-for-capacity"))
      throw new HandoffNotPaused(view.phase==="failed" ? "step-failed" :
        view.phase==="running" || view.phase==="stopping" ? "still-running" : "not-paused");
    check(this.availableToReview(),"Execution host unavailable");
    return inspectRegisteredHandoff(this.authority,request);
  }

  // Called synchronously just before reserving the paths. A local start can
  // otherwise slip in while the last handoff inspection is closing.
  assertHandoffIdle(){
    check(!this.active && !this.closed && !this.resultJob && !this.unresolved && this.available(),"handoff boundary changed");
  }

  handoffPacket(scope:HandoffScope, checkpoint:string) {
    return this.trackRead((async()=>{
      const {draftId:id,config}=scope.pin;
      const stopped=async()=>{
        const view=await this.status(id,undefined,false);
        check(!this.closed && !this.unresolved && !this.active && !this.resultJob && this.available() &&
          view.id===id && view.configSha256===config && view.resumable &&
          (view.phase==="ready" || view.phase==="waiting-for-capacity"),"no confirmed task boundary");
      };
      await stopped();
      const trees=new Task3WorktreeAuthority(this.authority,"self-contained-shallow");
      try {
        const owned=await trees.inspect(id);
        check(owned && owned.created.schema==="negi-task3-worktree-created/2" &&
          owned.source.config.configSha256===config && owned.source.config.assignment.baseSha===scope.baseSha &&
          JSON.stringify([...owned.source.source.scope.allowedPaths].sort())===JSON.stringify([...scope.allowedPaths].sort()),
          "handoff scope differs");
        const packet=await exportGitHandoff(scope,{repository:owned.source.repository,
          checkout:owned.source.config.checkout},checkpoint);
        check(await trees.inspect(id),"worktree lost");
        await stopped();
        const boundary=await this.readWithJournal(id,async saved=>{
          check(saved.configSha256===config && (saved.phase==="ready"||saved.phase==="waiting-for-capacity"),
            "workflow boundary changed");
          const ordered=task3WorkflowOrder(owned.source.config);
          check(ordered.length===saved.steps.length,"workflow length changed");
          return saved.steps.map((step,i)=>{
            const definition=ordered[i];
            const role=owned.source.config.assignment.roles.find(r=>r.definition.id===definition.role.id);
            check(role && step.id===definition.id && (step.status==="completed"||step.status==="waiting"),
              "step is not settled");
            return {id:step.id,completed:step.status==="completed",access:role.definition.access};
          });
        });
        await stopped();
        return {packet,boundary,workflow:owned.source.config.assignment.workflow};
      } finally {await trees.close();}
    })());
  }

  async start(id: string, expectedHash: string, consume?: () => void,singleStep=false): Promise<Task3ExecutionView> {
    const connection = this.connection;
    check(connection && !this.startHold() && this.attention !== id, "Task3 execution unavailable");
    const saved = await this.readForStart(id);
    check(!this.transferred(id) && !this.startHold() && this.attention !== id && saved.configSha256 === expectedHash &&
      (saved.phase === "ready" || saved.phase === "waiting-for-capacity"), "original Task3 execution changed or unavailable");
    const job: Job = { id, configSha256: expectedHash, stopSha256: randomBytes(32).toString("hex"), stopRequested: false,
      runner: null, pending: null, started: performance.now(), stage: task3LiveStage("checking-account") };
    // Last synchronous check before taking the host slot, after re-reading the signed registration.
    consume?.();
    this.boardStages.delete(id);
    this.active = job;
    try {
      job.pending = connection.withSelectedAccount(async (account, signal) => {
        if (this.closed || job.stopRequested || job.pauseRequested || signal.aborted) return true;
        const worktrees = new Task3WorktreeAuthority(this.authority, "self-contained-shallow");
        const runner = new Task3WorkflowService(this.authority, this.runtime(worktrees, account), () => {
          check(!this.closed && !job.stopRequested && !signal.aborted && this.available(), "Task3 execution held");
        }, this.admission());
        job.runner = runner;
        const stop = () => { void runner.close().catch(() => {}); };
        signal.addEventListener("abort", stop, { once: true });
        let completed = true;
        try { await runner.run(id,singleStep); } catch { completed = false; }
        finally {
          if (!job.stopRequested) job.stage = task3LiveStage("draining-runtime");
          signal.removeEventListener("abort", stop);
          try { await runner.close(); } finally { await worktrees.close(); }
        }
        return completed;
      });
    } catch (error) {
      this.active = null;
      throw error;
    }
    void job.pending.then(ok => {
      if (!ok) this.attention = id;
      if (this.active === job) this.active = null;
    }, () => {
      this.unresolved = true;
      this.attention = id;
      if (this.active === job) this.active = null;
    });
    return this.activeView(job);
  }

  pause(id:string, expectedHash:string):Task3ExecutionView {
    const job=this.active;
    check(!this.closed && job?.id===id && job.stopSha256===expectedHash && !job.stopRequested,
      "original active Task3 execution differs");
    job.pauseRequested=true;
    job.runner?.requestPause();
    return this.activeView(job);
  }

  stop(id: string, expectedHash: string): Task3ExecutionView {
    const job = this.active;
    check(!this.closed && job?.id === id && job.stopSha256 === expectedHash, "original active Task3 execution differs");
    if (!job.stopRequested) {
      job.stopRequested = true;
      job.stage = task3LiveStage("draining-runtime", job.runner?.liveStage()?.stepId);
      // The original job still owns cleanup and the shared slot. A stop
      // acknowledgement cannot establish a terminal result or release it.
      job.runner?.requestStop();
    }
    return this.activeView(job);
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    const job = this.active;
    const result = this.resultJob;
    result?.abort.abort();
    this.closing = (async () => {
      await Promise.allSettled([job?.runner?.close(), job?.pending, result?.pending, ...this.reads]);
      check(!this.unresolved, "Task3 execution drain unconfirmed");
    })();
    return this.closing;
  }
}

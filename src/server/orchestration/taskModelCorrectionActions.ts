import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { readReviewFeedback } from "./reviewService.ts";
import { reduceReview, type ReviewState } from "./reviewChain.ts";
import { versionedTaskModelCorrection } from "./versionedTaskModelCorrection.ts";
import { correctionPhaseId } from "./versionedTaskCorrectionEvidence.ts";
import { versionedTaskRevisionValidator } from "./versionedTaskRevisionValidation.ts";
import { versionedTaskRevisionPublisher } from "./versionedTaskRevisionPublisher.ts";
import { revisionAdoptionPhaseId, revisionCommitId } from "./versionedTaskRevisionIdentity.ts";
import { readVersionedTaskRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { parseVersionedTaskRevisionPayload } from "./versionedTaskRevision.ts";
import { openVersionedTaskLedger } from "./versionedTaskRunner.ts";
import { schedulerWorkEligible } from "./scheduler.ts";
import { TaskModelCorrectionRestoreActions } from "./taskModelCorrectionRestoreActions.ts";
import type { VersionedTaskRevisionSourceOptions } from "./versionedTaskRevisionSource.ts";
import type { TaskModelCorrectionState, TaskModelCorrectionAdoptionPreview } from "../../shared/taskModelCorrection.ts";
import { createCorrectionDispatchDiagnostic, persistCorrectionDispatchDiagnostic, readCorrectionDispatchDiagnostic, correctionDispatchDiagnosticNote,
  type CorrectionDispatchDiagnostic } from "./taskCorrectionDispatchDiagnostic.ts";

function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task correction: " + reason); }
type Options = VersionedTaskRevisionSourceOptions & {
  schedule: (operation: () => void) => void;
  capacityReleased: () => void;
  registerCurrentReview: Parameters<typeof versionedTaskRevisionPublisher>[0]["registerCurrentReview"];
};
const notes: Record<TaskModelCorrectionState["status"], string> = {
  queued: "修正の実行枠を待っています。", editing: "元の契約と指摘に沿って修正しています。",
  checking: "修正版を固定されたコマンドで検証しています。", checks_queued: "修正は終了し、検証の実行枠を待っています。",
  edited: "修正は終了しています。保存済みの結果から検証と確認を続けられます。",
  preparation_pending: "固定検証は終了しています。保存済みの結果から、途中の修正版保存を続けられます。",
  ready_for_adoption: "固定検証に合格しました。差分を確認して修正版を採用できます。",
  published: "修正版を保存しました。成果の受入はReviewで確認してください。",
  failed: "修正または固定検証が完了条件を満たしませんでした。元成果と保存済みの記録を確認してください。",
  cancelled: "モデル開始前の取消を確認しました。",
  needs_reconciliation: "終了結果または保存状態の照合が必要です。元成果を保持し、自動再送を保留しています。",
};

/** One public correction per Task. The shared scheduler owns cross-Task
 * checkout exclusion. This lifecycle never replays a dispatched unknown turn. */
export class TaskModelCorrectionActions {
  private readonly trace = new TaskExecutionTrace();
  private active: { id: string; controller: AbortController; promise: Promise<void>; phase: "editing" | "checking" } | null = null;
  private pending: string | null = null;
  private wakePending = false;
  private dispatchDiagnostic: { value: CorrectionDispatchDiagnostic; persisted: boolean } | null = null;
  private closed = false;
  private readonly restoration: TaskModelCorrectionRestoreActions;
  private readonly context;
  constructor(private readonly options: Options) {
    check(options.revisionReader, "revision authority required");
    this.context = { config: options.runner.config, configSha256: options.runner.configSha256,
      title: options.title, contract: options.runner.contract };
    this.restoration = new TaskModelCorrectionRestoreActions(options);
  }
  get busy() { return Boolean(this.active || this.restoration.busy); }
  reconcileBusy() { return this.restoration.reconcileBusy(); }
  private id(id: string) { check(isReviewRequestId(id) && id === id.toLowerCase(), "request ID invalid"); }
  private model(signal?: AbortSignal) { return versionedTaskModelCorrection({ ...this.options, runner: { ...this.options.runner, signal } }); }
  private validator(signal?: AbortSignal) { return versionedTaskRevisionValidator({ ...this.options, runner: { ...this.options.runner, signal } }); }
  private publisher(signal?: AbortSignal) { return versionedTaskRevisionPublisher({ ...this.options, revisionReader: this.options.revisionReader!,
    runner: { ...this.options.runner, signal }, candidateCapacityReleased: this.options.capacityReleased }); }
  private readAuthority<T>(operation: () => Promise<T>): Promise<T> {
    const runner = this.options.runner;
    return (runner.withBindingReplay ?? (async fn => fn()))(() => runner.proofs.withTaskAuthority(operation));
  }
  private get diagnosticScope() { return { outputDir: this.context.config.outputDir, runId: this.context.config.runId,
    configSha256: this.context.configSha256, bindingHash: this.context.config.binding.hash }; }
  private async loadDiagnostic(id?: string) {
    const saved = await readCorrectionDispatchDiagnostic(this.diagnosticScope, id);
    const current = this.dispatchDiagnostic?.value;
    if (saved && (!current || current.requestId !== saved.requestId || saved.at >= current.at)) this.dispatchDiagnostic = { value: saved, persisted: true };
    return this.dispatchDiagnostic && (!id || this.dispatchDiagnostic.value.requestId === id) ? this.dispatchDiagnostic : null;
  }
  private async recordPreclaimFailure(id: string) {
    let value = createCorrectionDispatchDiagnostic(this.diagnosticScope, id, { disposition: "preclaim_blocked", stage: "queue_preflight",
      claimInvoked: false, providerStarted: false });
    let persisted = false;
    try { value = await persistCorrectionDispatchDiagnostic(this.diagnosticScope, value); persisted = true; } catch { /* The failure remains visible in this host even when diagnostic IO fails. */ }
    this.dispatchDiagnostic = { value, persisted };
  }
  async preview() {
    check(!this.closed, "service closed"); const latest = await this.read();
    const restoredFrom = latest?.status === "failed" && latest.modelTurnStarted === true &&
      (await this.restoration.read(latest.requestId))?.canStartNew ? latest.requestId : undefined;
    return this.model().preview(restoredFrom);
  }
  restorePreview(id: string) { return this.restoration.preview(id); }
  restoreState(id: string, operationId?: string) { return this.restoration.read(id, operationId); }
  startRestore(id: string, operationId: string, previewSha256: string) {
    check(!this.closed && !this.active, "model correction active"); return this.restoration.start(id, operationId, previewSha256);
  }
  resumeRestore(id: string, operationId: string) {
    check(!this.closed && !this.active, "model correction active"); return this.restoration.resume(id, operationId);
  }
  cancelRestore(id: string, operationId: string) {
    check(!this.closed && !this.active, "model correction active"); return this.restoration.cancel(id, operationId);
  }
  private state(id: string, status: TaskModelCorrectionState["status"], modelTurnStarted: boolean | null,
    fixedChecksPassed: boolean | null = null, revision: number | null = null, reviewId: string | null = null): TaskModelCorrectionState {
    const diagnostic = this.dispatchDiagnostic?.value.requestId === id ? this.dispatchDiagnostic : null;
    let note = status === "checks_queued" && !this.active && this.pending !== id ?
      "固定検証をまだ開始していません。保存済みの修正から検証を再開できます。" : notes[status];
    if (status === "queued" && !this.active && this.pending !== id) note = "修正をまだ開始していません。保存済みの要求から再開できます。";
    if (diagnostic && (status === "queued" && (diagnostic.value.disposition === "waiting_scheduler" && this.pending === id ||
        diagnostic.value.disposition === "preclaim_blocked" && this.pending !== id) ||
        status === "needs_reconciliation" && diagnostic.value.disposition === "claim_unknown")) {
      note = correctionDispatchDiagnosticNote(diagnostic.value) + (diagnostic.persisted ? "" : " 停止理由の記録は保存できていません。");
    }
    return { schema: "negi-task-model-correction-state/1", runId: this.context.config.runId, requestId: id, status,
      note, modelTurnStarted, fixedChecksPassed, revision, reviewId,
      canStop: !this.closed && (this.active?.id === id || status === "queued" || status === "checks_queued" && this.pending === id),
      canResume: !this.closed && !this.busy && ["queued", "checks_queued", "edited", "preparation_pending"].includes(status) };
  }
  private async preparation(id: string) {
    const adoptionId = correctionPhaseId(id, "adoption"), proofs = this.options.runner.proofs;
    const signed = await proofs.readTaskResultRevisionReceiptById(revisionAdoptionPhaseId(adoptionId, "prepared"));
    if (!signed) return null;
    check(signed.receipt.action === "prepared" && signed.receipt.runId === this.context.config.runId &&
      signed.receipt.configSha256 === this.context.configSha256 && signed.receipt.bindingHash === this.context.config.binding.hash,
      "preparation authority differs");
    const prepared = JSON.parse((await readTaskArtifactRef(this.context.config.outputDir, signed.receipt.data.preparedRef, 32_000)).toString("utf8"));
    check(prepared.schema === "negi-task-revision-prepared/1" && prepared.adoptionRequestId === adoptionId &&
      prepared.runId === this.context.config.runId && prepared.configSha256 === this.context.configSha256 &&
      prepared.bindingHash === this.context.config.binding.hash && prepared.revision === signed.receipt.revision, "preparation scope differs");
    const payload = parseVersionedTaskRevisionPayload(JSON.parse((await readTaskArtifactRef(this.context.config.outputDir, prepared.payloadRef, 32_000)).toString("utf8")));
    check(payload.adoptionRequestId === adoptionId && payload.mode === "model_correction" && payload.revision === prepared.revision &&
      payload.runId === prepared.runId && payload.configSha256 === prepared.configSha256 && payload.bindingHash === prepared.bindingHash &&
      payload.validation.resultReceiptRef === prepared.candidateResultReceiptRef, "preparation payload differs");
    return { adoptionId, prepared, payload };
  }
  async read(requestId?: string): Promise<TaskModelCorrectionState | null> {
    await this.reconcileBusy();
    if (requestId) this.id(requestId);
    let model;
    try { model = requestId ? await this.model().read(requestId) : await this.model().latest(); }
    catch (error) {
      const diagnostic = await this.loadDiagnostic(requestId);
      if (!diagnostic) throw error;
      // A diagnostic cannot prove canonical state or authorize resumption.
      return { ...this.state(diagnostic.value.requestId, "needs_reconciliation", null),
        note: (diagnostic.value.disposition === "waiting_scheduler" ? "開始前の保存状態を照合できません。" : correctionDispatchDiagnosticNote(diagnostic.value)) +
          " 保存状態を照合するまで再開を保留しています。", canStop: false, canResume: false };
    }
    if (!model) return null;
    const id = model.requestId;
    await this.loadDiagnostic(id);
    if (this.active?.id === id) return this.state(id, this.active.phase, model.modelTurnStarted);
    if (model.status !== "edited") return this.state(id, model.status, model.modelTurnStarted);
    const validation = await this.validator().read(correctionPhaseId(id, "validation"));
    if (!validation) return this.state(id, "edited", true);
    if (validation.status === "queued") return this.state(id, "checks_queued", true, null, validation.revision);
    if (validation.status === "failed") return this.state(id, "failed", true, false, validation.revision);
    if (validation.status !== "validated") return this.state(id, "needs_reconciliation", true, null, validation.revision);
    return this.readAuthority(async () => {
      const prepared = await this.preparation(id);
      if (!prepared) {
        try { await lstat(join(this.context.config.outputDir, "revision-adoptions", correctionPhaseId(id, "adoption"))); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return this.state(id, "edited", true, true, validation.revision); throw error; }
        // A signed completed validation can only resume its idempotent prepare.
        // No model/check replay is authorized by the partial publication files.
        return this.state(id, "preparation_pending", true, true, validation.revision);
      }
      check(prepared.prepared.candidateResultReceiptRef === validation.resultRef, "validation differs from preparation");
      const commit = await this.options.runner.proofs.readTaskResultRevisionReceiptById(revisionCommitId(this.context, validation.revision));
      if (commit) {
        const committed = await this.options.revisionReader!.readCommitted(commit.evidenceRef);
        if (committed.payload.adoptionRequestId !== prepared.adoptionId) return this.state(id, "needs_reconciliation", true, true, validation.revision);
        const task = await (await openVersionedTaskLedger(this.options.runner)).read();
        const revision = task.state?.resultRevisions?.find(row => row.evidenceRef === committed.verificationRef);
        if (!revision) return this.state(id, "needs_reconciliation", true, true, validation.revision);
        const current = await this.options.revisionReader!.read(revision.revisionRef, revision.evidenceRef);
        return this.state(id, "published", true, true, validation.revision, current.manifest.review.id);
      }
      return this.state(id, "ready_for_adoption", true, true, validation.revision);
    });
  }
  async start(id: string, sourceSha256: string) {
    await this.reconcileBusy();
    this.id(id); check(!this.closed && !this.busy, "another correction active");
    const latest = await this.read();
    // A failed turn may have changed the checkout. Equal bytes alone cannot
    // replace the authenticated restoration and native release evidence.
    const restoredFrom = latest && latest.requestId !== id && latest.status === "failed" && latest.modelTurnStarted === true ? latest.requestId : undefined;
    if (restoredFrom !== undefined) check((await this.restoration.read(restoredFrom))?.canStartNew, "previous correction must be resolved");
    check(!latest || latest.requestId === id || ["published", "cancelled"].includes(latest.status) ||
      latest.status === "failed" && latest.modelTurnStarted === false || restoredFrom !== undefined, "previous correction must be resolved");
    const saved = await this.model().request(id, sourceSha256, restoredFrom);
    if (saved.status === "queued") { this.pending = id; this.kick(); }
    return this.state(id, saved.status, saved.modelTurnStarted);
  }
  async resume(id: string) {
    const state = await this.read(id); check(state?.canResume && !this.closed, "resume unavailable; unknown turns must not be resent");
    this.pending = id; this.kick(); return state;
  }
  /** Host wake only; never used by a GET or automatically on restored requests. */
  kick() {
    this.restoration.kick();
    if (this.closed || this.restoration.busy || !this.pending) return;
    if (this.active) { this.wakePending = true; return; }
    this.options.schedule(() => {
      if (this.closed || this.active || this.restoration.busy || !this.pending) return;
      const id = this.pending, controller = new AbortController();
      const operation = { id, controller, phase: "editing" as "editing" | "checking", promise: Promise.resolve() };
      this.active = operation;
      let preclaim = true;
      operation.promise = Promise.resolve().then(async () => {
        if (controller.signal.aborted || this.closed) return;
        const schedule = (await this.options.runner.scheduler.read()).state;
        const waiting = schedule?.entries.find(row => row.work.id === `correction-${id}` && row.status === "queued");
        // A durable validation work ID is revision based, so consult its view.
        const validation = await this.validator().read(correctionPhaseId(id, "validation"));
        const validationWork = validation && schedule?.entries.find(row => row.work.id === validation.validationWorkId && row.status === "queued");
        if (schedule && (validationWork || waiting) && !schedulerWorkEligible(schedule, (validationWork || waiting)!)) {
          if (waiting && !validationWork) {
            const saved = await this.model().noteWaiting(id);
            this.dispatchDiagnostic = { value: saved.diagnostic, persisted: saved.diagnosticPersisted };
          }
          return;
        }
        const model = this.model(controller.signal), view = await model.read(id);
        check(view, "saved correction missing");
        if (controller.signal.aborted || this.closed) return;
        if (validation?.status === "validated" && validation.resultRef) {
          preclaim = false;
          this.pending = null; operation.phase = "checking";
          await this.publisher(controller.signal).prepare(correctionPhaseId(id, "adoption"), validation.resultRef);
          return;
        }
        let edited = view;
        if (view.status === "queued") {
          const result = await model.executeDetailed(id); preclaim = false;
          if (result.diagnostic) this.dispatchDiagnostic = { value: result.diagnostic, persisted: result.diagnosticPersisted };
          if (result.disposition === "waiting_scheduler") return;
          if (result.disposition === "preclaim_blocked" || result.disposition === "claim_unknown") { this.pending = null; return; }
          check(result.view, "correction result unavailable"); edited = result.view;
        } else preclaim = false;
        if (edited.status === "queued") return;
        if (edited.status !== "edited") { this.pending = null; return; }
        if (controller.signal.aborted) { this.pending = null; return; }
        operation.phase = "checking";
        const checked = await model.validate(id, correctionPhaseId(id, "validation"));
        if (checked.status === "queued") return;
        this.pending = null;
        if (checked.status === "validated" && checked.resultRef && !controller.signal.aborted)
          await this.publisher(controller.signal).prepare(correctionPhaseId(id, "adoption"), checked.resultRef);
      }).catch(async () => {
        this.pending = null;
        if (preclaim) await this.recordPreclaimFailure(id);
      }).finally(() => {
        this.active = null;
        const again = this.wakePending; this.wakePending = false;
        // A still-queued operation owns no released capacity. Avoid a wake loop.
        if (this.pending === null) this.options.capacityReleased();
        else if (again && !this.closed) this.kick();
      });
    });
  }
  async stop(id: string) {
    this.id(id); check(!this.closed, "service closed");
    const ownedWait = this.pending === id;
    if (this.pending === id) this.pending = null;
    const active = this.active?.id === id ? this.active : null;
    if (active) { active.controller.abort(); await active.promise; }
    const view = await this.model().read(id); check(view, "request missing");
    if (view.status === "queued") { await this.model().cancel(id); this.options.capacityReleased(); }
    else if (view.status === "edited" && ownedWait && !active) {
      // Pausing an unclaimed check removes this host's dispatch intent. Its
      // immutable request remains queued for a later explicit resume.
      const validation = await this.validator().read(correctionPhaseId(id, "validation"));
      check(!validation || validation.status === "queued", "fixed checks are no longer waiting");
    } else check(active || view.status === "cancelled", "no owned handle; reconciliation required");
    return this.read(id);
  }
  private async adoptionData(id: string): Promise<{ preview: TaskModelCorrectionAdoptionPreview; payloadRef: string; payload: ReturnType<typeof parseVersionedTaskRevisionPayload> }> {
    this.id(id);
    return this.trace.measure("correction-adoption-data", () => this.readAuthority(async () => {
      const prepared = await this.preparation(id); check(prepared, "prepared revision missing");
      const candidate = await readVersionedTaskRevisionCandidate(this.context, this.options.runner.proofs,
        this.options.reviews.revisionAuthority(), prepared.prepared.candidateResultReceiptRef);
      check(candidate.correction?.request.requestId === id && candidate.resultReceiptRef === prepared.payload.validation.resultReceiptRef &&
        candidate.candidate.outcome === "passed" && prepared.payload.modelCorrectionResultRef === candidate.correction.resultReceiptRef,
        "model candidate differs");
      const profile = this.context.config.binding.roles.implementer.profile;
      let review: ReviewState | null = null;
      for (const event of candidate.events) review = reduceReview(review, event);
      check(review, "candidate feedback missing");
      const feedback = await Promise.all(candidate.request.source.feedbackIds.map(async feedbackId => {
        const entry = review!.feedback.find(row => row.id === feedbackId); check(entry, "candidate feedback absent");
        const event = candidate.events.find(row => row.action.type === "feedback" && row.action.feedback.id === feedbackId);
        const value = await readReviewFeedback(this.options.reviews.revisionAuthority(), entry, candidate.original.manifest.review, candidate.request.runId, event);
        check(value.text !== null, "feedback text unavailable"); return { id: feedbackId, text: value.text };
      }));
      const base = { schema: "negi-task-model-correction-adoption-preview/1" as const, runId: this.context.config.runId, requestId: id,
        revision: prepared.payload.revision, artifactSha256: prepared.payload.artifactRef.slice(-64), patch: candidate.result.patch,
        files: candidate.result.files.map(row => ({ ...row })),
        feedback,
        requested: { providerId: profile.providerId, model: profile.model, effort: profile.effort }, fixedChecksPassed: true as const, humanAcceptance: null };
      return { preview: { ...base, previewSha256: canonicalTaskBindingHash({ ...base, payloadRef: prepared.prepared.payloadRef }) },
        payloadRef: prepared.prepared.payloadRef as string, payload: prepared.payload };
    }));
  }
  async adoptionPreview(id: string) {
    const data = await this.adoptionData(id);
    return this.validator().readCurrentCandidate(data.payload.validation.resultReceiptRef!, async (_candidate, checkAgain) => {
      await checkAgain(); return data.preview;
    });
  }
  async adopt(id: string, previewSha256: string) {
    return this.trace.measure("correction-adopt", () => this.adoptOnce(id, previewSha256));
  }
  private async adoptOnce(id: string, previewSha256: string) {
    await this.trace.measure("correction-adopt-reconcile", () => this.reconcileBusy());
    check(!this.closed && !this.busy, "correction operation busy");
    const data = await this.adoptionData(id); check(data.preview.previewSha256 === previewSha256, "adoption preview changed");
    const humanProofs = this.options.reviews.revisionAuthority(), humanId = correctionPhaseId(id, "human-adoption");
    const commit = await this.trace.measure("correction-adoption-commit", () => this.readAuthority(() =>
      this.options.runner.proofs.readTaskResultRevisionReceiptById(revisionCommitId(this.context, data.payload.revision))));
    if (!commit) await this.trace.measure("correction-adoption-human", () =>
      this.validator().withCurrentCandidate(data.payload.validation.resultReceiptRef!, async (_candidate, checkAgain) => {
        await checkAgain();
        await this.options.reviews.recordModelRevisionAdoption(_candidate, data.payloadRef, humanId, checkAgain);
      }));
    else check(await humanProofs.read(humanId), "committed adoption has no matching human request");
    const published = await this.trace.measure("correction-adoption-publication", () =>
      this.publisher().publish(correctionPhaseId(id, "adoption"), `user:http-review:${humanId}`));
    check(published.status === "published" && published.commitRef && published.reviewId && published.modelTurnStarted &&
      published.adoptionRequestId === data.payload.adoptionRequestId && published.payloadRef === data.payloadRef &&
      published.revision === data.payload.revision, "published adoption differs from requested correction");
    // The publisher has authenticated commit/replay and installed the current
    // Review. Respond from that immutable publication, without another full
    // eager projection or a claim about subsequent human acceptance.
    return this.state(id, "published", published.modelTurnStarted, true, published.revision, published.reviewId);
  }
  async close() { this.closed = true; this.pending = null; this.active?.controller.abort(); await this.active?.promise; await this.restoration.close(); }
}

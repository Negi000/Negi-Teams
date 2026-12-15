import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { correctionRestorePhaseId } from "./taskCorrectionRestoreReceipt.ts";
import { captureCorrectionRestorePreview } from "./versionedTaskCorrectionRestore.ts";
import { versionedTaskModelCorrection } from "./versionedTaskModelCorrection.ts";
import { readCorrectionRestoreOperation, requireCorrectionRestoreConfirmation } from "./taskCorrectionRestoreStore.ts";
import { versionedTaskCorrectionRestoreWork, versionedTaskScheduledWork, versionedTaskSchedulerEvent, schedulerWorkEligible } from "./scheduler.ts";
import type { VersionedTaskRevisionSourceOptions } from "./versionedTaskRevisionSource.ts";
import type { TaskModelCorrectionRestorePreview, TaskModelCorrectionRestoreState } from "../../shared/taskModelCorrection.ts";

type Options = VersionedTaskRevisionSourceOptions & { schedule: (fn: () => void) => void; capacityReleased: () => void };
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Task correction restore: " + why); }
function id(value: string) { check(isReviewRequestId(value) && value === value.toLowerCase(), "operation identity invalid"); }
function text(encoded: string | null): { value: string | null; status: "absent" | "text" | "binary" | "too_large" } {
  if (encoded === null) return { value: null, status: "absent" };
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > 200_000) return { value: null, status: "too_large" };
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ? { value: null, status: "binary" } : { value, status: "text" };
  } catch { return { value: null, status: "binary" }; }
}
const notes: Record<TaskModelCorrectionRestoreState["status"], string> = {
  queued: "復元はまだ開始していません。共有の実行枠を待つか、保存済みの操作を明示的に再開できます。",
  restoring: "確認した内容で修正前のファイルへ戻しています。終了結果の確認を待ってください。",
  restored: "修正前のファイルへの復元と終了を確認しました。最新の対象と指摘を確認して、新しい修正を開始できます。",
  candidate_retained: "元に戻す処理は完了せず、失敗した修正候補を保持しました。復元成功として新しい修正を開始できません。",
  cancelled: "ファイルの復元を開始する前に取り消しました。修正候補は保持しています。",
  needs_reconciliation: "復元の終了結果または保存状態の照合が必要です。同じ書込みを再送せず、元の記録を保持しています。",
};

/** HTTP admission supplies only IDs and a confirmed hash. Its signed human
 * decision precedes the native writer. GETs never claim, settle, or resume. */
export class TaskModelCorrectionRestoreActions {
  private pending: { requestId: string; operationId: string; snapshotReady: boolean } | null = null;
  private active: { operationId: string; promise: Promise<void> } | null = null;
  private closed = false;
  constructor(private readonly options: Options) {}
  get busy() { return Boolean(this.active || this.pending); }
  /** Drop only a local dispatch hint after a verified shared terminal event.
   * This neither wakes work nor changes durable state, and never drops a live
   * local native promise or an unresolved remote writer. */
  async reconcileBusy() {
    if (!this.active && this.pending) await this.readAuthority(async () => {
      const pending = this.pending;
      if (!pending || this.active) return;
      const entry = (await this.options.runner.scheduler.read()).state?.entries.find(row => row.work.id === this.work(pending.operationId).id);
      check(!entry || same(entry.work, this.work(pending.operationId)), "shared pending restore identity differs");
      if (entry && ["verified", "failed", "cancelled"].includes(entry.status) && !this.active && this.pending === pending) this.pending = null;
    });
  }
  private scope(requestId: string, operationId: string) {
    id(requestId); id(operationId);
    const { config, configSha256 } = this.options.runner;
    return { runId: config.runId, configSha256, bindingHash: config.binding.hash, requestId, operationId };
  }
  private work(operationId: string) {
    const { config, configSha256 } = this.options.runner;
    return versionedTaskCorrectionRestoreWork(versionedTaskScheduledWork(config, configSha256), operationId);
  }
  private readAuthority<T>(fn: () => Promise<T>) {
    const r = this.options.runner;
    return (r.withBindingReplay ?? (async operation => operation()))(() => r.proofs.withTaskAuthority(fn));
  }
  private writeAuthority<T>(fn: () => Promise<T>) {
    const r = this.options.runner;
    return r.admit(() => r.proofs.withTaskAuthority(() => this.options.reviews.withResultSource(fn)));
  }
  private async nativeReserved(operationId: string) {
    const r = this.options.runner;
    try { await lstat(join(r.proofs.root, "correction-restore-transports", r.config.runId, operationId)); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return false; }
  }
  private async confirmation(requestId: string, operationId: string) {
    const scope = this.scope(requestId, operationId), proofs = this.options.runner.proofs;
    const intent = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(operationId, "intent"));
    if (intent) check(intent.receipt.requestId === requestId && intent.receipt.runId === scope.runId &&
      intent.receipt.configSha256 === scope.configSha256 && intent.receipt.bindingHash === scope.bindingHash, "saved intent scope differs");
    const ref = intent?.receipt.data.confirmationRef ?? "user:http-task-correction-restore:" + operationId;
    const match = /^user:http-task-correction-restore:([a-f0-9-]{36})$/.exec(ref);
    check(match, "confirmation reference invalid");
    const receipt = await proofs.read(match[1]);
    if (!receipt) return null;
    await requireCorrectionRestoreConfirmation(proofs, scope, receipt.artifactSha256, ref);
    return { ref, receipt };
  }
  async preview(requestId: string): Promise<TaskModelCorrectionRestorePreview> {
    check(!this.closed, "service closed"); id(requestId);
    const capture = await versionedTaskModelCorrection(this.options).restorePreview(requestId);
    let shown = 0;
    const projectText = (encoded: string | null) => {
      const projected = text(encoded);
      if (projected.status === "text") {
        shown += Buffer.byteLength(projected.value!);
        if (shown > 2_000_000) return { value: null, status: "too_large" as const };
      }
      return projected;
    };
    return { schema: "negi-task-model-correction-restore-preview/1", runId: capture.plan.runId,
      requestId, previewSha256: capture.previewSha256, candidatePatch: capture.candidate.result.patch, originalPatch: capture.snapshot.result.patch,
      files: capture.plan.files.map((row, index) => {
        const candidate = projectText(capture.files[index].before), original = projectText(capture.files[index].after);
        return { ...row, candidateText: candidate.value, originalText: original.value,
          candidateTextStatus: candidate.status, originalTextStatus: original.status };
      }) };
  }
  async read(requestId: string, operationId?: string): Promise<TaskModelCorrectionRestoreState | null> {
    id(requestId); if (operationId !== undefined) id(operationId);
    await this.reconcileBusy();
    return this.readAuthority(async () => {
      const { runner } = this.options, { proofs, config, scheduler } = runner;
      const schedule = (await scheduler.read()).state;
      if (operationId === undefined) {
        for (const entry of (schedule?.entries ?? []).slice().reverse()) {
          if (!("purpose" in entry.work) || entry.work.purpose !== "correction_restore" || entry.work.parentId !== config.runId) continue;
          const candidateId = entry.work.id.slice("correction-restore-".length);
          const intent = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(candidateId, "intent"));
          const confirmation = !intent ? await proofs.read(candidateId) : null;
          if ((intent?.receipt.requestId ?? confirmation?.caseId) === requestId) { operationId = candidateId; break; }
        }
      }
      if (operationId === undefined) return null;
      const confirmation = await this.confirmation(requestId, operationId);
      const entry = schedule?.entries.find(row => row.work.id === this.work(operationId!).id);
      if (!confirmation) { check(!entry, "shared restore has no confirmation"); return null; }
      check(!entry || same(entry.work, this.work(operationId)), "shared restore identity differs");
      const saved = await readCorrectionRestoreOperation(proofs, this.scope(requestId, operationId));
      const reserved = saved.bundle !== null || await this.nativeReserved(operationId);
      let status: TaskModelCorrectionRestoreState["status"] = "needs_reconciliation";
      if (saved.status === "released" && entry?.evidenceRef === saved.releasedRef &&
        entry.status === (saved.outcome === "restored" ? "verified" : "failed")) status = saved.outcome === "restored" ? "restored" : "candidate_retained";
      else if ((!entry || entry.status === "queued" && entry.claimKey === null) && !reserved) status = "queued";
      else if (entry?.status === "cancelled" && entry.claimKey === null && !reserved) status = "cancelled";
      else if (entry?.status === "running" && this.active?.operationId === operationId) status = "restoring";
      const active = this.active?.operationId === operationId;
      return { schema: "negi-task-model-correction-restore-state/1", runId: config.runId, requestId, operationId,
        previewSha256: confirmation.receipt.artifactSha256, status, note: notes[status],
        canResume: !this.closed && status === "queued" && !active && this.pending?.operationId !== operationId,
        canCancel: !this.closed && status === "queued" && !active,
        canStartNew: !this.closed && status === "restored" && !this.busy };
    });
  }
  async start(requestId: string, operationId: string, previewSha256: string) {
    this.scope(requestId, operationId); check(!this.closed && /^[a-f0-9]{64}$/.test(previewSha256), "restore admission unavailable");
    const prior = await this.readAuthority(() => this.confirmation(requestId, operationId));
    if (prior) {
      check(prior.receipt.artifactSha256 === previewSha256, "operation owns another preview");
      return this.read(requestId, operationId);
    }
    check(!this.active, "another restore is active");
    let submitted = false;
    await this.writeAuthority(async () => {
      const { proofs, scheduler } = this.options.runner;
      const existing = await this.confirmation(requestId, operationId);
      if (existing) {
        check(existing.receipt.artifactSha256 === previewSha256, "operation owns another preview");
        return; // Repeating a POST observes the durable admission; it never resumes.
      }
      const work = this.work(operationId), schedule = (await scheduler.read()).state;
      check(!schedule?.entries.some(row => row.work.id === work.id || "purpose" in row.work && row.work.purpose === "correction_restore" &&
        row.work.parentId === work.parentId && ["queued", "running", "needs_reconciliation"].includes(row.status)), "another restore is unresolved");
      check(!await this.nativeReserved(operationId), "native transport already reserved");
      const capture = await captureCorrectionRestorePreview(this.options, requestId);
      check(capture.previewSha256 === previewSha256, "confirmed preview changed");
      const scope = this.scope(requestId, operationId);
      const confirmation = await proofs.withTaskExecutionPublication(() => proofs.createCommitted({ id: operationId, action: "operation", caseId: requestId,
        runId: scope.runId, artifactSha256: previewSha256, verificationRef: null,
        data: { kind: "task-correction-restore", requestId, operationId, configSha256: scope.configSha256, bindingHash: scope.bindingHash, previewSha256 } }));
      await requireCorrectionRestoreConfirmation(proofs, scope, previewSha256, "user:http-task-correction-restore:" + operationId);
      await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":submit", confirmation.at, { type: "submit", work }));
      submitted = true;
    });
    return submitted ? this.snapshotThenWake(requestId, operationId) : this.read(requestId, operationId);
  }
  async resume(requestId: string, operationId: string) {
    const state = await this.read(requestId, operationId); check(state?.canResume && !this.closed && !this.active, "resume unavailable");
    await this.writeAuthority(async () => {
      const { scheduler } = this.options.runner, confirmation = await this.confirmation(requestId, operationId);
      check(confirmation && !await this.nativeReserved(operationId), "queued restore has native authority");
      const fresh = await captureCorrectionRestorePreview(this.options, requestId);
      check(fresh.previewSha256 === state.previewSha256, "confirmed preview changed");
      const work = this.work(operationId), schedule = (await scheduler.read()).state;
      check(!schedule?.entries.some(row => row.work.id !== work.id && "purpose" in row.work && row.work.purpose === "correction_restore" &&
        row.work.parentId === work.parentId && ["queued", "running", "needs_reconciliation"].includes(row.status)), "another restore is unresolved");
      const entry = schedule?.entries.find(row => row.work.id === work.id);
      if (!entry) await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":submit", confirmation.receipt.at, { type: "submit", work }));
      else check(entry.status === "queued" && entry.claimKey === null && same(entry.work, work), "restore is no longer queued");
    });
    return this.snapshotThenWake(requestId, operationId);
  }
  /** Read the durable admission before any native wake can contend with it.
   * Failure removes only this local hint; the saved confirmation and queued
   * work remain observable for an explicit resume or cancellation. */
  private async snapshotThenWake(requestId: string, operationId: string) {
    const pending = { requestId, operationId, snapshotReady: false };
    this.pending = pending;
    let state: TaskModelCorrectionRestoreState | null;
    try {
      state = await this.read(requestId, operationId);
      check(state, "saved admission snapshot unavailable");
    } catch (error) {
      if (this.pending === pending && !this.active) this.pending = null;
      throw error;
    }
    if (this.pending === pending) pending.snapshotReady = true;
    this.kick(); return state;
  }
  async cancel(requestId: string, operationId: string) {
    const state = await this.read(requestId, operationId); check(state?.canCancel && !this.closed && !this.active, "queued cancellation unavailable");
    await this.writeAuthority(async () => {
      check(!await this.nativeReserved(operationId), "native authority cannot be cancelled as queued");
      const { scheduler } = this.options.runner, work = this.work(operationId);
      const confirmation = await this.confirmation(requestId, operationId); check(confirmation, "confirmation missing");
      const entry = (await scheduler.read()).state?.entries.find(row => row.work.id === work.id);
      if (!entry) await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":submit", confirmation.receipt.at, { type: "submit", work }));
      await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":cancel", new Date().toISOString(), {
        type: "cancel_queued", workId: work.id, reason: "Authenticated cancellation before native restoration" }));
    });
    if (this.pending?.operationId === operationId) this.pending = null;
    this.options.capacityReleased(); return this.read(requestId, operationId);
  }
  /** A host wake only. Startup/GET never restores dispatch intent. */
  kick() {
    if (this.closed || this.active || !this.pending?.snapshotReady) return;
    this.options.schedule(() => {
      if (this.closed || this.active || !this.pending?.snapshotReady) return;
      const pending = this.pending, active = { operationId: pending.operationId, promise: Promise.resolve() };
      this.active = active;
      active.promise = Promise.resolve().then(async () => {
        const schedule = (await this.options.runner.scheduler.read()).state;
        const entry = schedule?.entries.find(row => row.work.id === this.work(pending.operationId).id);
        if (!schedule || !entry || entry.status !== "queued") { this.pending = null; return; }
        if (!schedulerWorkEligible(schedule, entry)) return;
        const confirmation = await this.readAuthority(() => this.confirmation(pending.requestId, pending.operationId));
        check(confirmation, "saved confirmation missing");
        const saved = await versionedTaskModelCorrection(this.options).resumeRestore(pending.requestId, pending.operationId,
          confirmation.receipt.artifactSha256, confirmation.ref);
        if (saved.status === "released") this.pending = null;
      }).catch(() => { this.pending = null; }).finally(() => {
        this.active = null;
        if (!this.pending) this.options.capacityReleased();
      });
    });
  }
  async close() { this.closed = true; this.pending = null; await this.active?.promise; }
}

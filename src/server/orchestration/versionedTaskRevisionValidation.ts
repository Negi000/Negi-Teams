import { captureVersionedTaskRevisionSource } from "./versionedTaskRevisionSource.ts";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { readModelCorrectionResult } from "./versionedTaskCorrectionEvidence.ts";
import { openVersionedTaskLedger } from "./versionedTaskRunner.ts";
// Trusted host prerequisite for local adoption. Produces a signed, contained
// validation candidate; it neither starts a model nor adopts/replaces a result.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import type { VersionedTaskRunnerOptions } from "./versionedTaskRunner.ts";
import { parseVersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { versionedTaskRevisionWork, versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "./scheduler.ts";
import { TaskExecutionOwner, inspectLocalTaskRevisionExecutionOwner } from "./taskExecutionOwner.ts";
import { verifyConfiguredCheckout } from "./checkoutVerification.ts";
import { assertVersionedVerificationSummary, readVersionedReviewFile, versionedTaskReviewContent } from "./versionedTaskReview.ts";
import type { VersionedTaskRevisionReader } from "./versionedTaskRevision.ts";
import { readRevisionValidationRequest, readVersionedTaskRevisionCandidate, localRevisionIdentity,
  type ValidationRequest, type ValidationCandidate, type VerifiedRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { revisionValidationPhaseId as phaseId } from "./versionedTaskRevisionIdentity.ts";
import { readRevisionCandidateAbandonment } from "./versionedTaskRevisionAbandonment.ts";
import type { LocalReviewService } from "./reviewService.ts";

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 revision validation: " + reason); }
async function directory(path: string) {
  const stat = await lstat(path);
  check(stat.isDirectory() && !stat.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "directory alias or missing");
}
async function pin(root: string, name: string, value: unknown, markdown = false) {
  const bytes = Buffer.from(markdown ? value as string : JSON.stringify(value) + "\n"), path = join(root, name);
  check(bytes.length <= 200_000, "candidate file exceeds bound");
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check((await readVersionedReviewFile(path, 200_000)).equals(bytes), "candidate file changed after publication");
  return `${path}#sha256=${hash(bytes)}`;
}
export interface VersionedTaskRevisionValidationView {
  requestId: string; revision: number; checkAttempt: number; validationWorkId: string; requestRef: string;
  status: "queued" | "validated" | "failed" | "abandoned" | "needs_reconciliation";
  resultRef: string | null; candidateRef: string | null;
  /** Mechanical checks are not a human adoption or acceptance. */
  modelTurnStarted: boolean; humanAdoption: null;
}
type Options = { runner: VersionedTaskRunnerOptions; title: string; reviews: LocalReviewService; revisionReader?: VersionedTaskRevisionReader;
  /** Separately authenticated terminal model attempt, never a caller-supplied edit. */
  modelCorrectionResultRef?: string };

export function versionedTaskRevisionValidator(raw: Options) {
  const trace = new TaskExecutionTrace();
  const options: Options = { ...raw, runner: { ...raw.runner, config: parseVersionedTaskExecutionConfig(raw.runner.config),
    contract: structuredClone(raw.runner.contract), plan: structuredClone(raw.runner.plan) } };
  const { runner, reviews } = options, { config, proofs, scheduler } = runner;
  check(typeof options.title === "string" && options.title.length > 0 && options.title.length <= 200, "title invalid");
  const root = (requestId: string) => join(config.outputDir, "revision-validations", requestId);
  const authority = <T>(operation: () => Promise<T>) => runner.admit(() => proofs.withTaskAuthority(operation));
  const readAuthority = <T>(operation: () => Promise<T>) =>
    (runner.withBindingReplay ?? (async fn => fn()))(() => proofs.withTaskAuthority(operation));
  const requiredRoles = config.verification.map((_, i) => `verification-${i}` as const).concat(`verification-${config.verification.length}`);
  const context = { config, configSha256: runner.configSha256, title: options.title, contract: runner.contract };
  const humanProofs = reviews.revisionAuthority();
  const identity = (request: ValidationRequest, requestRef: string) => localRevisionIdentity(context, request, requestRef);
  const snapshot = async (binding?: Pick<VersionedTaskRunnerOptions, "verifyBinding" | "withBindingReplay">) => {
    const current = await captureVersionedTaskRevisionSource(binding ? { ...options, runner: { ...runner, ...binding } } : options, true);
    if (options.modelCorrectionResultRef) {
      const correction = await readModelCorrectionResult(context, proofs, options.modelCorrectionResultRef);
      const modelWork = current.schedule?.entries.find(entry => entry.work.id === correction.request.work.id);
      check(same(current.source, correction.request.source) && same(current.result, correction.result) && modelWork?.status === "verified" &&
        modelWork.claimKey === correction.request.claimKey && modelWork.evidenceRef === correction.resultReceiptRef && same(modelWork.work, correction.request.work),
        "model correction result or released worker differs");
    }
    return current;
  };
  const requestById = (requestId: string) => readRevisionValidationRequest(context, proofs, requestId);
  async function observe(saved: NonNullable<Awaited<ReturnType<typeof requestById>>>): Promise<VersionedTaskRevisionValidationView> {
    const { request, requestRef } = saved, entry = (await scheduler.read()).state?.entries.find(item => item.work.id === request.work.id);
    check(!entry || same(entry.work, request.work), "validation scheduler work differs");
    const base: VersionedTaskRevisionValidationView = { requestId: request.requestId, revision: request.source.revision, checkAttempt: request.checkAttempt,
      validationWorkId: request.work.id, requestRef, status: "needs_reconciliation", resultRef: null, candidateRef: null, modelTurnStarted: Boolean(request.modelCorrectionResultRef), humanAdoption: null };
    const start = await proofs.readTaskResultRevisionReceiptById(phaseId(request.requestId, "start"));
    const completed = await proofs.readTaskResultRevisionReceiptById(phaseId(request.requestId, "result"));
    if (!start) {
      check(!completed, "result has no start authority");
      const names = await readdir(root(request.requestId));
      if ((!entry || entry.status === "queued" && entry.claimKey === null) &&
        same(names.sort(), ["candidate-result.json", "request.json", "review-prefix.json"])) base.status = "queued";
      return base;
    }
    check(start.receipt.action === "validation-start" && start.receipt.runId === config.runId &&
      start.receipt.configSha256 === runner.configSha256 && start.receipt.bindingHash === config.binding.hash &&
      start.receipt.revision === request.source.revision &&
      same(start.receipt.data, { requestRef, validationWorkId: request.work.id, validationClaimKey: request.claimKey }) &&
      entry?.claimKey === request.claimKey, "start authority or claim differs");
    if (!completed) return base;
    const verified = await readVersionedTaskRevisionCandidate(context, proofs, humanProofs, completed.evidenceRef), candidate = verified.candidate;
    const data = completed.receipt.data;
    const abandoned = await readRevisionCandidateAbandonment(context, proofs, humanProofs, verified);
    if (abandoned) {
      check(["running", "needs_reconciliation", "cancelled"].includes(entry.status) &&
        (entry.status !== "cancelled" || abandoned.evidenceRef && entry.evidenceRef === abandoned.evidenceRef), "abandoned validation scheduler state differs");
      return { ...base, status: entry.status === "cancelled" ? "abandoned" : "needs_reconciliation",
        resultRef: completed.evidenceRef, candidateRef: data.candidateRef };
    }
    check(candidate.outcome === "failed" ? entry.status === "running" || entry.status === "failed" && entry.evidenceRef === completed.evidenceRef :
      entry.status === "running" || entry.status === "verified" || entry.status === "needs_reconciliation", "validation scheduler state differs");
    if (entry.status === "needs_reconciliation") return { ...base, resultRef: completed.evidenceRef, candidateRef: data.candidateRef };
    if (candidate.outcome === "passed" && entry.status === "verified") {
      check(options.revisionReader && entry.evidenceRef, "adopted validation authority unavailable");
      const receipt = await proofs.readTaskResultRevisionReceipt(entry.evidenceRef);
      const adopted = await options.revisionReader.read(receipt.data.journalRef, entry.evidenceRef);
      check(adopted.payload.validation.resultReceiptRef === completed.evidenceRef && adopted.payload.validation.workId === request.work.id &&
        adopted.payload.validation.claimKey === request.claimKey, "adopted validation differs");
    }
    return { ...base, status: candidate.outcome === "passed" ? "validated" : "failed", resultRef: completed.evidenceRef, candidateRef: data.candidateRef };
  }
  async function settleFailure(saved: NonNullable<Awaited<ReturnType<typeof requestById>>>, view: VersionedTaskRevisionValidationView) {
    if (view.status !== "failed") return;
    await scheduler.append(versionedTaskSchedulerEvent(saved.request.work, `revision-validation:${saved.request.requestId}:settle`, new Date().toISOString(),
      { type: "settle", workId: saved.request.work.id, outcome: "failed", evidenceRef: view.resultRef!, actualCostUsd: null }));
  }
  async function discover(requestId: string) {
    return readAuthority(async () => {
      await (await openVersionedTaskLedger(runner)).read();
      const saved = await requestById(requestId);
      return saved ? { saved, view: await observe(saved) } : null;
    });
  }
  async function validate(requestId: string): Promise<VersionedTaskRevisionValidationView> {
    check(process.platform === "win32", "contained local validation is available only on Windows");
    check(isReviewRequestId(requestId) && requestId === requestId.toLowerCase(), "request ID invalid");
    // Complete observations and failure settlement are metadata only. Recover
    // them before acquiring a writer lock left by a lost process.
    const known = await discover(requestId);
    if (known && known.view.status !== "queued") {
      await authority(() => settleFailure(known.saved, known.view)); return known.view;
    }
    // A per-request durable exclusive file remains on process loss. A queued
    // retry cannot dispatch through that evidence of an interrupted writer.
    await directory(config.outputDir);
    for (const writable of [config.checkout, config.vault]) {
      const rel = relative(normalized(await realpath(writable)), normalized(await realpath(config.outputDir)));
      check(rel && (rel.startsWith("..") || isAbsolute(rel)), "validation records inside writable root");
    }
    const lockPath = join(config.outputDir, `revision-validation-${requestId}.lock`);
    let lock: Awaited<ReturnType<typeof open>>;
    try { lock = await open(lockPath, "wx", 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const held = await discover(requestId);
      check(held, "interrupted request writer requires reconciliation");
      await authority(() => settleFailure(held.saved, held.view));
      return { ...held.view, status: held.view.status === "queued" ? "needs_reconciliation" : held.view.status };
    }
    const stamp = await lock.stat();
    const lockBytes = Buffer.from(JSON.stringify({ requestId, pid: process.pid }) + "\n");
    try {
      await lock.writeFile(lockBytes); await lock.sync();
      let saved = await authority(() => requestById(requestId));
      if (saved) {
        const view = await authority(() => observe(saved!));
        if (view.status !== "queued") { await authority(() => settleFailure(saved!, view)); return view; }
      } else saved = await authority(() => reviews.withResultSource(async () => {
        const current = await snapshot();
        const attempts = current.schedule!.entries.filter(entry => entry.work.id.startsWith(`${config.runId}:local-revision-${current.source.revision}-check-`));
        let names: string[];
        try { names = await readdir(join(config.outputDir, "revision-validations")); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; names = []; }
        check(names.length < 100 && names.every(name => isReviewRequestId(name) && name === name.toLowerCase()), "validation catalog bound or identity invalid");
        const reservations: number[] = [];
        for (const id of names) {
          const prior = await requestById(id); check(prior, "partial validation request requires reconciliation");
          if (prior.request.source.revision === current.source.revision) reservations.push(prior.request.checkAttempt);
        }
        const checkAttempt = Math.max(0, ...reservations, ...attempts.map(entry => Number(entry.work.id.split("-check-").at(-1)))) + 1;
        const work = versionedTaskRevisionWork(versionedTaskScheduledWork(config, runner.configSha256), current.source.revision, checkAttempt);
        const target = root(requestId); await mkdir(join(config.outputDir, "revision-validations"), { recursive: true });
        await directory(join(config.outputDir, "revision-validations")); await mkdir(target); await directory(target);
        const resultRef = await pin(target, "candidate-result.json", current.result), prefixRef = await pin(target, "review-prefix.json", current.prefix);
        const request: ValidationRequest = { schema: options.modelCorrectionResultRef ? "negi-task-revision-validation-request/2" : "negi-task-revision-validation-request/1", requestId, runId: config.runId,
          configSha256: runner.configSha256, bindingHash: config.binding.hash, source: current.source, checkAttempt, work,
          claimKey: `revision-validation:${requestId}:claim`, resultRef, prefixRef,
          ...(options.modelCorrectionResultRef ? { modelCorrectionResultRef: options.modelCorrectionResultRef } : {}) };
        const requestRef = await pin(target, "request.json", request);
        const signed = await proofs.createTaskResultRevisionReceipt({ runId: config.runId, configSha256: runner.configSha256, bindingHash: config.binding.hash,
          revision: current.source.revision, action: "validation-request", data: { requestRef } }, requestId);
        await scheduler.append(versionedTaskSchedulerEvent(work, `revision-validation:${requestId}:submit`, signed.receipt.at, { type: "submit", work }));
        const captured = await requestById(requestId); check(captured, "saved request unavailable"); return captured;
      }));
      const pinned = saved;
      let owner: TaskExecutionOwner | undefined, claimed = false;
      try {
        const start = await authority(() => reviews.withResultSource(async () => {
          const current = await snapshot();
          check(same(current.source, pinned.request.source) && same(current.result, pinned.result), "source changed while waiting for validation");
          await scheduler.append(versionedTaskSchedulerEvent(pinned.request.work, `revision-validation:${requestId}:submit`, new Date().toISOString(),
            { type: "submit", work: pinned.request.work }));
          const claim = await scheduler.tryClaim(pinned.request.work.id, pinned.request.claimKey);
          if (!claim) return null;
          claimed = true;
          const signed = await proofs.createTaskResultRevisionReceipt({ runId: config.runId, configSha256: runner.configSha256, bindingHash: config.binding.hash,
            revision: pinned.request.source.revision, action: "validation-start", data: { requestRef: pinned.requestRef,
              validationWorkId: pinned.request.work.id, validationClaimKey: pinned.request.claimKey } }, phaseId(requestId, "start"));
          owner = await TaskExecutionOwner.acquireLocalRevision(join(root(requestId), "execution"), identity(pinned.request, pinned.requestRef));
          return signed;
        }));
        if (!start) return authority(() => observe(pinned));
        const controller = new AbortController(), abort = () => controller.abort();
        const timer = setTimeout(abort, runner.contract.limits!.timeLimitMinutes * 60_000);
        runner.signal?.addEventListener("abort", abort, { once: true }); if (runner.signal?.aborted) abort();
        let verification: Awaited<ReturnType<typeof verifyConfiguredCheckout>>;
        try { verification = await authority(() => verifyConfiguredCheckout({ runId: config.runId, checkout: config.checkout, outputDir: root(requestId),
          baseSha: config.binding.baseSha, allowedPaths: runner.contract.scope!.allowedPaths, requiredVerification: runner.contract.verification!,
          commands: config.verification, processOwner: owner }, controller.signal, "command-verification.json")); }
        finally { clearTimeout(timer); runner.signal?.removeEventListener("abort", abort); }
        await owner!.finish();
        await authority(() => reviews.withResultSource(async () => {
          const current = await snapshot();
          check(same(current.source, pinned.request.source) && same(current.result, pinned.result), "source or checkout changed during validation");
          const ended = await inspectLocalTaskRevisionExecutionOwner(owner!.root, identity(pinned.request, pinned.requestRef), requiredRoles);
          check(ended.status === "finished" && !ended.guardPresent && ended.jobExit === "confirmed", "fixed validation process exit unconfirmed");
          const evidence = await readTaskArtifactRef(config.outputDir, verification.evidenceRef);
          if (verification.outcome === "passed") assertVersionedVerificationSummary(config, runner.contract, pinned.result, evidence);
          const artifactRef = await pin(root(requestId), "review-result.md", versionedTaskReviewContent(config, options.title, { contract: runner.contract }, pinned.result, evidence), true);
          const candidate: ValidationCandidate = { schema: "negi-task-revision-validation-candidate/1", requestRef: pinned.requestRef, startRef: start.evidenceRef,
            resultRef: pinned.request.resultRef, evidenceRef: verification.evidenceRef, artifactRef, ownerRoot: owner!.root, ownerSha256: ended.sha256, outcome: verification.outcome };
          const candidateRef = await pin(root(requestId), "candidate.json", candidate);
          await proofs.createTaskResultRevisionReceipt({ runId: config.runId, configSha256: runner.configSha256, bindingHash: config.binding.hash,
            revision: pinned.request.source.revision, action: "validation-result", data: { requestRef: pinned.requestRef, startRef: start.evidenceRef,
              candidateRef, validationWorkId: pinned.request.work.id, validationClaimKey: pinned.request.claimKey, ownerSha256: ended.sha256, outcome: verification.outcome } }, phaseId(requestId, "result"));
        }));
        const view = await authority(() => observe(pinned)); await authority(() => settleFailure(pinned, view)); return view;
      } catch (error) {
        await owner?.hold();
        // Publication may have completed before a read/settlement ACK was lost.
        // Authenticate the complete result before making its lease unknown.
        const completed = await discover(requestId).catch(() => null);
        if (completed && ["validated", "failed"].includes(completed.view.status)) {
          await authority(() => settleFailure(completed.saved, completed.view)); return completed.view;
        }
        if (claimed) await authority(() => scheduler.append(versionedTaskSchedulerEvent(pinned.request.work, `revision-validation:${requestId}:unknown`, new Date().toISOString(),
          { type: "unknown", workId: pinned.request.work.id, reason: "Local fixed validation requires explicit reconciliation; do not rerun" }))).catch(() => {});
        throw error;
      }
    } finally {
      await lock.close(); const current = await lstat(lockPath);
      check(current.isFile() && !current.isSymbolicLink() && current.nlink === 1 && current.dev === stamp.dev && current.ino === stamp.ino &&
        (await readVersionedReviewFile(lockPath, 4096)).equals(lockBytes), "validation writer lock changed");
      await unlink(lockPath);
    }
  }
  // This trusted callback shares the original authority/source gate. It neither
  // launches checks nor releases the lease; callers recheck immediately before commit.
  const currentCandidate = <T>(gate: typeof authority, resultReceiptRef: string,
    operation: (value: VerifiedRevisionCandidate, checkAgain: () => Promise<void>) => Promise<T>) =>
    gate(() => reviews.withResultSource(async () => {
      const connectedRead = runner.withConnectedRead ?? (async <R>(read: (binding: Pick<VersionedTaskRunnerOptions,
        "verifyBinding" | "withBindingReplay">) => Promise<R>) => read({ verifyBinding: runner.verifyBinding, withBindingReplay: runner.withBindingReplay }));
      const assertCurrent = (value: VerifiedRevisionCandidate, binding: Pick<VersionedTaskRunnerOptions,
        "verifyBinding" | "withBindingReplay">) => trace.measure("revision-current-check", async () => {
        check(!await readRevisionCandidateAbandonment(context, proofs, humanProofs, value), "candidate abandoned; adoption forbidden");
        const current = await snapshot(binding), child = current.schedule!.entries.find(entry => entry.work.id === value.request.work.id);
        check(same(current.source, value.request.source) && same(current.result, value.result) && child?.status === "running" &&
          child.claimKey === value.request.claimKey && same(child.work, value.request.work), "adoption source, checkout or validation lease changed");
      });
      const value = await connectedRead(async binding => {
        const candidate = await trace.measure("revision-candidate-read", () =>
          readVersionedTaskRevisionCandidate(context, proofs, humanProofs, resultReceiptRef));
        check(candidate.candidate.outcome === "passed", "failed candidate cannot be adopted");
        await assertCurrent(candidate, binding); return candidate;
      });
      const checkAgain = () => connectedRead(binding => assertCurrent(value, binding));
      return operation(value, checkAgain);
    }));
  const withCurrentCandidate = <T>(resultReceiptRef: string,
    operation: (value: VerifiedRevisionCandidate, checkAgain: () => Promise<void>) => Promise<T>) =>
    currentCandidate(authority, resultReceiptRef, operation);
  // Preview uses the same source checks without taking the execution writer.
  const readCurrentCandidate = <T>(resultReceiptRef: string,
    operation: (value: VerifiedRevisionCandidate, checkAgain: () => Promise<void>) => Promise<T>) =>
    currentCandidate(readAuthority, resultReceiptRef, operation);
  return { validate, withCurrentCandidate, readCurrentCandidate, read: async (requestId: string) => (await discover(requestId))?.view ?? null };
}

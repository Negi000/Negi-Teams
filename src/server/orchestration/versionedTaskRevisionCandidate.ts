// Immutable candidate authentication. No current Task/Review/scheduler/checkout
// read, provider launch or command execution is permitted in this module.
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { HumanReviewProofStore, isReviewRequestId, type TaskResultRevisionReceipt } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { versionedTaskRevisionWork, versionedTaskScheduledWork, type VersionedScheduledWork } from "./scheduler.ts";
import { inspectLocalTaskRevisionExecutionOwner, type LocalTaskRevisionExecutionIdentity } from "./taskExecutionOwner.ts";
import { assertVersionedVerificationSummary, parseVersionedGitResult, readOriginalVersionedTaskReview,
  versionedTaskReviewContent } from "./versionedTaskReview.ts";
import { pathsOutsideScope } from "./vaultTaskContract.ts";
import { reduceReview, type ReviewEvent, type ReviewState } from "./reviewChain.ts";
import { readReviewFeedback, reviewFeedbackSourceHash } from "./reviewService.ts";
import { revisionValidationPhaseId } from "./versionedTaskRevisionIdentity.ts";
import type { VersionedTaskRevisionContext } from "./versionedTaskRevision.ts";
import { readModelCorrectionResult } from "./versionedTaskCorrectionEvidence.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const ref = (value: unknown): value is string => typeof value === "string" && value.length <= 4096 && !/[\0\r\n]/.test(value) && /^.+#sha256=[a-f0-9]{64}$/.test(value);
const pathOf = (value: string) => value.slice(0, value.lastIndexOf("#sha256="));
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 revision candidate: " + reason); }
function fields(raw: unknown, wanted: string[]) {
  check(raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).sort().join() === wanted.sort().join(), "record fields invalid");
  return raw as Record<string, unknown>;
}
function scope(receipt: TaskResultRevisionReceipt, ctx: VersionedTaskRevisionContext, action: TaskResultRevisionReceipt["action"], revision: number) {
  check(receipt.action === action && receipt.runId === ctx.config.runId && receipt.configSha256 === ctx.configSha256 &&
    receipt.bindingHash === ctx.config.binding.hash && receipt.revision === revision, "signed phase scope differs");
}
export interface ValidationSource {
  revision: number; fromRevisionRef: string | null; fromArtifactRef: string; fromEvidenceRef: string;
  taskSha256: string; reviewSha256: string; feedbackSha256: string; feedbackIds: string[];
}
export interface ValidationRequest {
  schema: "negi-task-revision-validation-request/1" | "negi-task-revision-validation-request/2"; requestId: string; runId: string; configSha256: string; bindingHash: string;
  source: ValidationSource; checkAttempt: number; work: VersionedScheduledWork; claimKey: string; resultRef: string; prefixRef: string;
  modelCorrectionResultRef?: string;
}
export interface ValidationCandidate {
  schema: "negi-task-revision-validation-candidate/1"; requestRef: string; startRef: string;
  resultRef: string; evidenceRef: string; artifactRef: string; ownerRoot: string; ownerSha256: string; outcome: "passed" | "failed";
}
export function localRevisionIdentity(ctx: VersionedTaskRevisionContext, request: ValidationRequest, requestRef: string): LocalTaskRevisionExecutionIdentity {
  return { runId: ctx.config.runId, configSha256: ctx.configSha256, bindingHash: ctx.config.binding.hash, revision: request.source.revision,
    validationWorkId: request.work.id, claimKey: request.claimKey, requestRef };
}
export async function readRevisionValidationRequest(ctx: VersionedTaskRevisionContext, proofs: HumanReviewProofStore, requestId: string) {
  check(isReviewRequestId(requestId) && requestId === requestId.toLowerCase(), "request ID invalid");
  const signed = await proofs.readTaskResultRevisionReceiptById(requestId);
  if (!signed) return null;
  scope(signed.receipt, ctx, "validation-request", signed.receipt.revision);
  const root = join(ctx.config.outputDir, "revision-validations", requestId);
  check(ref(signed.receipt.data.requestRef) && pathOf(signed.receipt.data.requestRef) === join(root, "request.json"), "request file identity differs");
  const raw = JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, signed.receipt.data.requestRef, 32_000)).toString("utf8"));
  const request = fields(raw, ["schema", "requestId", "runId", "configSha256", "bindingHash", "source", "checkAttempt", "work", "claimKey", "resultRef", "prefixRef",
    ...(raw?.schema === "negi-task-revision-validation-request/2" ? ["modelCorrectionResultRef"] : [])]) as unknown as ValidationRequest;
  const source = fields(request.source, ["revision", "fromRevisionRef", "fromArtifactRef", "fromEvidenceRef", "taskSha256", "reviewSha256", "feedbackSha256", "feedbackIds"]);
  check(Number.isSafeInteger(source.revision) && Number(source.revision) >= 1 && Number(source.revision) <= 99 &&
    (source.fromRevisionRef === null || ref(source.fromRevisionRef)) && ref(source.fromArtifactRef) && ref(source.fromEvidenceRef) &&
    [source.taskSha256, source.reviewSha256, source.feedbackSha256].every(digest) && Array.isArray(source.feedbackIds) &&
    source.feedbackIds.length > 0 && source.feedbackIds.length <= 20 && source.feedbackIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096 && !/[\0\r\n]/.test(id)) &&
    same(source.feedbackIds, [...new Set(source.feedbackIds)].sort()), "source fields invalid");
  check(["negi-task-revision-validation-request/1", "negi-task-revision-validation-request/2"].includes(request.schema) && request.requestId === requestId && request.runId === ctx.config.runId &&
    request.configSha256 === ctx.configSha256 && request.bindingHash === ctx.config.binding.hash && request.source.revision === signed.receipt.revision &&
    same(request.work, versionedTaskRevisionWork(versionedTaskScheduledWork(ctx.config, ctx.configSha256), request.source.revision, request.checkAttempt)) &&
    request.claimKey === `revision-validation:${requestId}:claim` && ref(request.resultRef) && ref(request.prefixRef) &&
    pathOf(request.resultRef) === join(root, "candidate-result.json") && pathOf(request.prefixRef) === join(root, "review-prefix.json"), "request pins differ");
  const resultBytes = await readTaskArtifactRef(ctx.config.outputDir, request.resultRef, 200_000);
  const result = parseVersionedGitResult(JSON.parse(resultBytes.toString("utf8")));
  const prefixBytes = await readTaskArtifactRef(ctx.config.outputDir, request.prefixRef, 200_000);
  const prefix = fields(JSON.parse(prefixBytes.toString("utf8")), ["schema", "events"]);
  check(result.baseSha === ctx.config.binding.baseSha && result.files.length > 0 &&
    !pathsOutsideScope(result.files.map(file => file.path), ctx.contract.scope!.allowedPaths).length &&
    prefix.schema === "negi-task-review-prefix/2" && Array.isArray(prefix.events) && prefix.events.length >= 3 && prefix.events.length <= 1000 &&
    canonicalTaskBindingHash(prefix.events) === source.reviewSha256, "saved result or prefix differs");
  const correction = request.schema === "negi-task-revision-validation-request/2" ? await readModelCorrectionResult(ctx, proofs, request.modelCorrectionResultRef!) : null;
  check(!correction || same(correction.request.source, request.source) && same(correction.result, result), "model correction differs from validation source or result");
  return { request, requestRef: signed.evidenceRef, requestReceipt: signed.receipt, result, resultBytes, prefixBytes, events: prefix.events as ReviewEvent[], correction };
}

export async function readVersionedTaskRevisionCandidate(ctx: VersionedTaskRevisionContext, proofs: HumanReviewProofStore,
  humanProofs: Pick<HumanReviewProofStore, "read" | "withTaskAuthority">, resultReceiptRef: string) {
  return proofs.withTaskAuthority(() => humanProofs.withTaskAuthority(async () => {
    const completed = await proofs.readTaskResultRevisionReceipt(resultReceiptRef);
    scope(completed, ctx, "validation-result", completed.revision);
    const signedRequest = await proofs.readTaskResultRevisionReceipt(completed.data.requestRef);
    const saved = await readRevisionValidationRequest(ctx, proofs, signedRequest.id);
    check(saved && saved.requestRef === completed.data.requestRef, "request authority differs");
    const { request, requestRef, result, events } = saved, data = completed.data;
    check(completed.id === revisionValidationPhaseId(request.requestId, "result"), "result publication identity differs");
    const start = await proofs.readTaskResultRevisionReceiptById(revisionValidationPhaseId(request.requestId, "start"));
    check(start, "start authority missing"); scope(start.receipt, ctx, "validation-start", request.source.revision);
    check(same(start.receipt.data, { requestRef, validationWorkId: request.work.id, validationClaimKey: request.claimKey }) &&
      data.requestRef === requestRef && data.startRef === start.evidenceRef && data.validationWorkId === request.work.id &&
      data.validationClaimKey === request.claimKey && completed.revision === request.source.revision &&
      Date.parse(saved.requestReceipt.at) <= Date.parse(start.receipt.at) && Date.parse(start.receipt.at) <= Date.parse(completed.at) &&
      ref(data.candidateRef) && pathOf(data.candidateRef) === join(ctx.config.outputDir, "revision-validations", request.requestId, "candidate.json"), "result authority differs");
    const candidate = fields(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, data.candidateRef, 32_000)).toString("utf8")),
      ["schema", "requestRef", "startRef", "resultRef", "evidenceRef", "artifactRef", "ownerRoot", "ownerSha256", "outcome"]) as unknown as ValidationCandidate;
    const root = join(ctx.config.outputDir, "revision-validations", request.requestId);
    check(candidate.schema === "negi-task-revision-validation-candidate/1" && candidate.requestRef === requestRef && candidate.startRef === start.evidenceRef &&
      candidate.resultRef === request.resultRef && candidate.outcome === data.outcome && ["passed", "failed"].includes(candidate.outcome) &&
      digest(candidate.ownerSha256) && candidate.ownerSha256 === data.ownerSha256 && candidate.ownerRoot === join(root, "execution") &&
      ref(candidate.evidenceRef) && pathOf(candidate.evidenceRef) === join(root, "command-verification.json") &&
      ref(candidate.artifactRef) && pathOf(candidate.artifactRef) === join(root, "review-result.md"), "candidate identity differs");
    const stat = await lstat(candidate.ownerRoot), actual = await realpath(candidate.ownerRoot);
    check(stat.isDirectory() && !stat.isSymbolicLink() && (process.platform === "win32" ? actual.toLowerCase() === resolve(candidate.ownerRoot).toLowerCase() : actual === resolve(candidate.ownerRoot)), "owner directory alias");
    const roles = ctx.config.verification.map((_, i) => `verification-${i}` as const).concat(`verification-${ctx.config.verification.length}`);
    const owner = await inspectLocalTaskRevisionExecutionOwner(candidate.ownerRoot, localRevisionIdentity(ctx, request, requestRef), roles);
    check(owner.status === "finished" && !owner.guardPresent && owner.jobExit === "confirmed" && owner.sha256 === candidate.ownerSha256, "validation exit or owner bytes unconfirmed");
    const evidence = await readTaskArtifactRef(ctx.config.outputDir, candidate.evidenceRef), summary = parseRevisionCommandEvidence(evidence);
    if (candidate.outcome === "passed") assertVersionedVerificationSummary(ctx.config, ctx.contract, result, evidence);
    check(summary.runId === ctx.config.runId && summary.mechanicalChecksPassed === (candidate.outcome === "passed") &&
      same(summary.checks.map(row => ({ requirement: row.requirement, program: row.program, args: row.args })),
        [...ctx.config.verification.map(({ requirement, program, args }) => ({ requirement, program, args })),
          { requirement: "git diff --check", program: "git", args: ["diff", "--check"] }]) &&
      summary.processOwnership.directory === candidate.ownerRoot &&
      (await readTaskArtifactRef(ctx.config.outputDir, candidate.artifactRef, 100_000)).toString("utf8") ===
        versionedTaskReviewContent(ctx.config, ctx.title, { contract: ctx.contract }, result, evidence), "candidate evidence or preview differs");
    const original = await readOriginalVersionedTaskReview(ctx.config, ctx.configSha256, ctx.title, ctx.contract, proofs);
    let state: ReviewState | null = null; const seen = new Set<string>();
    for (const event of events) {
      check(!seen.has(event.key) && !["accept", "revoke"].includes(event.action.type), "accepted, revoked or duplicate candidate prefix");
      seen.add(event.key); state = reduceReview(state, event);
    }
    const source = request.source;
    const priorEvidence = source.revision === 1 ? `${original.manifest.review.evidencePath}#sha256=${original.manifest.review.evidenceSha256}` :
      (await proofs.readTaskResultRevisionReceipt(source.fromEvidenceRef)).data.evidenceRef;
    check(state && state.caseId === original.manifest.review.id && state.runId === ctx.config.runId && state.artifacts.length === source.revision &&
      state.artifacts[0].ref === pathOf(original.manifest.artifactRef) && state.artifacts[0].sha256 === original.manifest.review.verifiedArtifactSha256 &&
      state.artifacts.every(item => item.objectiveId === ctx.config.runId) && state.artifacts.at(-1)!.ref === pathOf(source.fromArtifactRef) &&
      state.artifacts.at(-1)!.sha256 === source.fromArtifactRef.slice(-64) && state.verification?.outcome === "passed" &&
      state.verification.artifactSha256 === source.fromArtifactRef.slice(-64) && state.verification.evidenceRef === pathOf(priorEvidence), "candidate prefix differs from prior result");
    const byId = new Map(events.flatMap(event => event.action.type === "feedback" ? [[event.action.feedback.id, event] as const] : []));
    const views: Array<Awaited<ReturnType<typeof readReviewFeedback>>> = [];
    for (const entry of state.feedback) views.push(await readReviewFeedback(humanProofs, entry, original.manifest.review, state.runId, byId.get(entry.id)));
    const pending = state.feedback.filter(entry => entry.targetSha256 === source.fromArtifactRef.slice(-64) && entry.kind === "correction" && (entry.source === "agent" || entry.scope === "current_task"));
    check(reviewFeedbackSourceHash(state.caseId, state, views) === source.feedbackSha256 && same(pending.map(entry => entry.id).sort(), source.feedbackIds) &&
      pending.every(entry => { const view = views.find(view => view.id === entry.id); return view && view.text !== null && (entry.source === "agent" || view.authenticated); }) &&
      !state.feedback.some(entry => entry.targetSha256 === source.fromArtifactRef.slice(-64) && entry.kind === "new_requirement" && entry.scope === "current_task"), "candidate correction authority differs");
    return { ...saved, candidate, candidateRef: data.candidateRef, startRef: start.evidenceRef, resultReceiptRef, completed, evidence, summary, original };
  }));
}
export type VerifiedRevisionCandidate = Awaited<ReturnType<typeof readVersionedTaskRevisionCandidate>>;

/** Strict whitelist: arbitrary candidate JSON never becomes adopted evidence. */
function parseRevisionCommandEvidence(bytes: Buffer) {
  const row = fields(JSON.parse(bytes.toString("utf8")), ["runId", "baseSha", "baseMatches", "changedPaths", "outsideScope", "requiredVerification", "checks",
    "stoppedDuringVerification", "mechanicalChecksPassed", "humanAcceptance", "processOwnership", "note"]);
  check(Array.isArray(row.checks) && row.checks.length <= 11 && typeof row.note === "string" && row.note.length <= 1000, "command evidence invalid");
  const ownership = fields(row.processOwnership, ["directory", "scope"]);
  check(typeof ownership.directory === "string" && ownership.scope === "Windows Job membership; external brokers are not contained", "command owner scope invalid");
  for (const checkRow of row.checks) {
    const command = fields(checkRow, ["requirement", "program", "args", "passed", "outputSha256", "stderrSha256"]);
    check(typeof command.passed === "boolean" && [command.outputSha256, command.stderrSha256].every(value => value === null || digest(value)), "command output evidence invalid");
  }
  return row as unknown as { runId: string; baseSha: string; baseMatches: boolean; changedPaths: string[]; outsideScope: string[];
    requiredVerification: string[]; checks: Array<{ requirement: string; program: string; args: string[]; passed: boolean; outputSha256: string | null; stderrSha256: string | null }>;
    stoppedDuringVerification: boolean; mechanicalChecksPassed: boolean; humanAcceptance: null; processOwnership: { directory: string; scope: string }; note: string };
}
export function adoptedRevisionEvidence(value: VerifiedRevisionCandidate) {
  const s = value.summary;
  return Buffer.from(JSON.stringify({ runId: s.runId, baseSha: s.baseSha, baseMatches: s.baseMatches, changedPaths: s.changedPaths,
    outsideScope: s.outsideScope, requiredVerification: s.requiredVerification, checks: s.checks, stoppedDuringVerification: s.stoppedDuringVerification,
    mechanicalChecksPassed: s.mechanicalChecksPassed, humanAcceptance: null, processOwnership: s.processOwnership, note: s.note,
    resultSha256: hash(value.resultBytes), validationWorkId: value.request.work.id, validationClaimKey: value.request.claimKey,
    candidateResultReceiptRef: value.resultReceiptRef, modelTurnStarted: Boolean(value.correction),
    ...(value.correction ? { modelCorrectionResultRef: value.correction.resultReceiptRef } : {}) }, null, 2) + "\n");
}

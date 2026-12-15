// Immutable evidence for a real model-edit attempt. This is separate from the
// local fixed-check attempt and never grants human adoption or acceptance.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isReviewRequestId, type HumanReviewProofStore, type TaskExecutionReceipt } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { inspectVersionedTaskExecutionOwner, type VersionedTaskExecutionIdentity } from "./taskExecutionOwner.ts";
import { versionedTaskCorrectionWork, versionedTaskScheduledWork, type VersionedScheduledWork } from "./scheduler.ts";
import { parseVersionedGitResult } from "./versionedTaskReview.ts";
import { resolveTaskExecutionPolicy } from "./taskExecutionPolicy.ts";
import { pathsOutsideScope } from "./vaultTaskContract.ts";
import type { VersionedTaskRevisionContext } from "./versionedTaskRevision.ts";
import type { ValidationSource } from "./versionedTaskRevisionCandidate.ts";
import { readCorrectionBefore } from "./versionedTaskCorrectionSnapshot.ts";

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 model correction evidence: " + reason); }
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const reference = (value: unknown): value is string => typeof value === "string" && value.length <= 4096 && !/[\0\r\n]/.test(value) && /^.+#sha256=[a-f0-9]{64}$/.test(value);
function fields(value: unknown, keys: string[]) {
  check(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === keys.sort().join(), "fields invalid");
  return value as Record<string, unknown>;
}
export function correctionPhaseId(requestId: string, phase: string) {
  check(isReviewRequestId(requestId) && requestId === requestId.toLowerCase() && ["start", "thread", "settings", "turn", "completion", "result", "failure",
    "validation", "adoption", "human-adoption", "cancellation"].includes(phase), "phase identity invalid");
  const value = hash(`negi-task-model-correction/1\0${requestId}\0${phase}`).slice(0, 32);
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}
interface ModelCorrectionRequestFields {
  requestId: string; runId: string; configSha256: string; bindingHash: string;
  source: ValidationSource; previousResultSha256: string; work: VersionedScheduledWork; claimKey: string;
  prompt: string; threadOptions: { cwd: string; model: string; sandbox: "workspace-write"; task: { providerId: string; effort: string | null } };
}
/** Old signed request bytes retain their original reader. Only version 2 binds
 * exact pre-model raw files; a version 1 patch is never a restore authority. */
export type ModelCorrectionRequest = ModelCorrectionRequestFields & (
  { schema: "negi-task-model-correction-request/1" } |
  { schema: "negi-task-model-correction-request/2"; beforeFilesRef: string }
);
export function correctionOwnerIdentity(request: ModelCorrectionRequest): VersionedTaskExecutionIdentity {
  return { runId: request.runId, configSha256: request.configSha256, bindingHash: request.bindingHash,
    claimKey: request.claimKey, attemptId: request.requestId, intentId: `model-correction:${request.requestId}` };
}
export function correctionReceiptScope(request: ModelCorrectionRequest) {
  const { claimKey: _claimKey, ...scope } = correctionOwnerIdentity(request); return scope;
}
export function correctionSourceSha256(source: ValidationSource, previousResultSha256: string) {
  return canonicalTaskBindingHash({ schema: "negi-task-model-correction-source/1", source, previousResultSha256 });
}
export async function readModelCorrectionRequest(ctx: VersionedTaskRevisionContext, proofs: HumanReviewProofStore, requestId: string) {
  check(isReviewRequestId(requestId) && requestId === requestId.toLowerCase(), "request identity invalid");
  const signed = await proofs.readTaskExecutionReceiptById(requestId);
  if (!signed) return null;
  const root = join(ctx.config.outputDir, "model-corrections", requestId), signedHash = signed.receipt.data.requestSha256;
  check(digest(signedHash), "request hash missing");
  const requestBytes = await readTaskArtifactRef(ctx.config.outputDir, `${join(root, "request.json")}#sha256=${signedHash}`, 2_000_000);
  const raw = JSON.parse(requestBytes.toString("utf8"));
  check(raw?.schema === "negi-task-model-correction-request/1" || raw?.schema === "negi-task-model-correction-request/2", "request schema unsupported");
  const request = fields(raw, ["schema", "requestId", "runId", "configSha256", "bindingHash", "source", "previousResultSha256", "work", "claimKey", "prompt", "threadOptions",
    ...(raw.schema === "negi-task-model-correction-request/2" ? ["beforeFilesRef"] : [])]) as unknown as ModelCorrectionRequest;
  const source = fields(request.source, ["revision", "fromRevisionRef", "fromArtifactRef", "fromEvidenceRef", "taskSha256", "reviewSha256", "feedbackSha256", "feedbackIds"]);
  check(Number.isSafeInteger(source.revision) && Number(source.revision) >= 1 && Number(source.revision) <= 99 &&
    (source.fromRevisionRef === null || reference(source.fromRevisionRef)) && reference(source.fromArtifactRef) && reference(source.fromEvidenceRef) &&
    [source.taskSha256, source.reviewSha256, source.feedbackSha256, request.previousResultSha256].every(digest) &&
    Array.isArray(source.feedbackIds) && source.feedbackIds.length > 0 && source.feedbackIds.length <= 20 &&
    source.feedbackIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096 && !/[\0\r\n]/.test(id)) &&
    same(source.feedbackIds, [...new Set(source.feedbackIds)].sort()), "source pin invalid");
  const profile = ctx.config.binding.roles.implementer.profile, policy = resolveTaskExecutionPolicy(ctx.config.binding.permissionPolicy);
  check(request.requestId === requestId && request.runId === ctx.config.runId &&
    request.configSha256 === ctx.configSha256 && request.bindingHash === ctx.config.binding.hash &&
    same(request.work, versionedTaskCorrectionWork(versionedTaskScheduledWork(ctx.config, ctx.configSha256), requestId)) &&
    request.claimKey === `model-correction:${requestId}:claim` && typeof request.prompt === "string" && request.prompt.length > 0 && Buffer.byteLength(request.prompt) <= 1_800_000 &&
    same(request.threadOptions, { cwd: ctx.config.checkout, model: profile.model, sandbox: policy.sandbox, task: { providerId: profile.providerId, effort: profile.effort } }), "request differs from original pins");
  checkExecutionReceipt(signed.receipt, ctx, request, "request");
  check(signed.receipt.id === requestId && same(signed.receipt.data, { requestSha256: hash(requestBytes), permissionPolicySha256: ctx.config.binding.permissionPolicy.sha256 }), "request signature differs");
  if (request.schema === "negi-task-model-correction-request/2") {
    check(reference(request.beforeFilesRef), "original snapshot reference missing");
    // Read-only status/result paths authenticate the signed manifest, without
    // re-reading the full original file bundle on every GET. Restore verifies
    // every raw blob before entering its native file transaction.
    await readCorrectionBefore(ctx, requestId, request.beforeFilesRef, request.previousResultSha256, { verifyBlobs: false });
  }
  return { request, root, requestBytes, requestRef: signed.evidenceRef, requestReceipt: signed.receipt };
}
function checkExecutionReceipt(receipt: TaskExecutionReceipt, ctx: VersionedTaskRevisionContext, request: ModelCorrectionRequest, action: TaskExecutionReceipt["action"]) {
  const identity = correctionOwnerIdentity(request);
  check(receipt.runId === ctx.config.runId && receipt.configSha256 === ctx.configSha256 && receipt.bindingHash === ctx.config.binding.hash &&
    receipt.attemptId === identity.attemptId && receipt.intentId === identity.intentId && receipt.action === action, "signed attempt scope differs");
}
export interface ModelCorrectionResult {
  schema: "negi-task-model-correction-result/1"; requestRef: string; startRef: string; threadRef: string; settingsRef: string;
  turnRef: string; completionRef: string; outputRef: string; resultRef: string; ownerRoot: string; ownerSha256: string;
  usage: { inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null; reasoningOutputTokens: number | null } | null;
}
export async function readModelCorrectionResult(ctx: VersionedTaskRevisionContext, proofs: HumanReviewProofStore, resultReceiptRef: string) {
  return proofs.withTaskAuthority(async () => {
    const completed = await proofs.readTaskExecutionReceipt(resultReceiptRef), requestId = completed.attemptId;
    const saved = await readModelCorrectionRequest(ctx, proofs, requestId);
    check(saved, "request missing"); const { request, root } = saved;
    checkExecutionReceipt(completed, ctx, request, "result");
    check(completed.id === correctionPhaseId(requestId, "result") && reference(completed.data.resultRef), "result identity invalid");
    const payload = fields(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, completed.data.resultRef, 32_000)).toString("utf8")),
      ["schema", "requestRef", "startRef", "threadRef", "settingsRef", "turnRef", "completionRef", "outputRef", "resultRef", "ownerRoot", "ownerSha256", "usage"]) as unknown as ModelCorrectionResult;
    check(payload.schema === "negi-task-model-correction-result/1" && completed.data.resultRef.slice(0, -72) === join(root, "result.json") &&
      payload.requestRef === saved.requestRef && completed.data.verificationRef === payload.completionRef && digest(payload.ownerSha256) &&
      payload.ownerRoot === join(root, "execution") && reference(payload.outputRef) && reference(payload.resultRef) &&
      payload.outputRef.slice(0, -72) === join(root, "output.md") && payload.resultRef.slice(0, -72) === join(root, "git-result.json"), "result payload differs");
    const phases = ["start", "thread", "settings", "turn", "completion"] as const;
    let previousAt = saved.requestReceipt.at;
    const receipts = {} as Record<typeof phases[number], TaskExecutionReceipt>;
    for (const phase of phases) {
      const signed = await proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, phase));
      check(signed && signed.evidenceRef === payload[`${phase}Ref`] && Date.parse(previousAt) <= Date.parse(signed.receipt.at), "phase missing, changed or unordered");
      checkExecutionReceipt(signed.receipt, ctx, request, phase === "start" ? "request" : phase);
      receipts[phase] = signed.receipt; previousAt = signed.receipt.at;
    }
    if (payload.usage !== null) {
      const usage = fields(payload.usage, ["inputTokens", "outputTokens", "cachedInputTokens", "reasoningOutputTokens"]);
      check(Object.values(usage).every(value => value === null || typeof value === "number" && Number.isSafeInteger(value) && value >= 0) &&
        (payload.usage.inputTokens === null || payload.usage.cachedInputTokens === null || payload.usage.cachedInputTokens <= payload.usage.inputTokens) &&
        (payload.usage.outputTokens === null || payload.usage.reasoningOutputTokens === null || payload.usage.reasoningOutputTokens <= payload.usage.outputTokens), "usage invalid");
    }
    const profile = ctx.config.binding.roles.implementer.profile, turn = receipts.turn.data, observedEffort = receipts.settings.data.effort;
    check(same(receipts.start.data, saved.requestReceipt.data) && typeof turn.threadId === "string" && turn.threadId.length > 0 &&
      typeof turn.turnId === "string" && turn.turnId.length > 0 && same(receipts.thread.data, { threadId: turn.threadId }) &&
      (observedEffort === null || typeof observedEffort === "string" && observedEffort.length > 0) &&
      (profile.effort === null || observedEffort === profile.effort) &&
      same(receipts.settings.data, { providerId: profile.providerId, model: profile.model, effort: observedEffort, accountRef: profile.accountRef }) &&
      same(receipts.completion.data, { ...turn, outputRef: payload.outputRef, status: "completed", usageSha256: canonicalTaskBindingHash(payload.usage) }) &&
      Date.parse(previousAt) <= Date.parse(completed.at), "observed dispatch or completion differs");
    await readTaskArtifactRef(ctx.config.outputDir, payload.outputRef, 2_000_000);
    const resultBytes = await readTaskArtifactRef(ctx.config.outputDir, payload.resultRef, 200_000);
    const result = parseVersionedGitResult(JSON.parse(resultBytes.toString("utf8")));
    check(result.baseSha === ctx.config.binding.baseSha && result.files.length > 0 && !pathsOutsideScope(result.files.map(file => file.path), ctx.contract.scope!.allowedPaths).length &&
      canonicalTaskBindingHash(result) !== request.previousResultSha256, "model result escaped scope or did not change");
    const owner = await inspectVersionedTaskExecutionOwner(payload.ownerRoot, correctionOwnerIdentity(request), ["implementer"]);
    check(owner.status === "finished" && !owner.guardPresent && owner.jobExit === "confirmed" && owner.sha256 === payload.ownerSha256, "model process termination unconfirmed");
    return { ...saved, payload, completed, resultReceiptRef, result, resultBytes };
  });
}

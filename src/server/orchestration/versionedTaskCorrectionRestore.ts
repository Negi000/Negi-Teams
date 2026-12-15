// Read-only failure-restore planning. This proves an exact current candidate
// and original raw bytes; it grants no human decision or native file writer.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { correctionPhaseId, readModelCorrectionRequest } from "./versionedTaskCorrectionEvidence.ts";
import { readVersionedTaskRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { revisionValidationPhaseId } from "./versionedTaskRevisionIdentity.ts";
import { readCorrectionBefore, readCorrectionBeforeBlob } from "./versionedTaskCorrectionSnapshot.ts";
import { captureVersionedTaskRevisionSource, type VersionedTaskRevisionSourceOptions } from "./versionedTaskRevisionSource.ts";
import { captureVersionedGitResult, readVersionedReviewFile } from "./versionedTaskReview.ts";
import { assertTaskApplicationCapacity, captureTaskCorrectionTarget, taskApplicationGitPins } from "./versionedTaskApplication.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const sha = (bytes: Buffer | null) => bytes === null ? null : createHash("sha256").update(bytes).digest("hex");
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Correction restore: " + reason); }

/** Called inside the original binding replay and result-source read gate.
 * A native caller must capture again after acquiring its shared writer and
 * physical checkpoint, and match the exact human-confirmed preview hash. */
export async function captureCorrectionRestorePreview(options: VersionedTaskRevisionSourceOptions, requestId: string) {
  check(isReviewRequestId(requestId) && requestId === requestId.toLowerCase(), "request identity invalid");
  const { runner, reviews } = options, { config, proofs } = runner;
  const ctx = { config, configSha256: runner.configSha256, title: options.title, contract: runner.contract };
  const saved = await readModelCorrectionRequest(ctx, proofs, requestId);
  check(saved?.request.schema === "negi-task-model-correction-request/2", "exact original file snapshot unavailable for this request version");
  const request = saved.request;
  const validation = await proofs.readTaskResultRevisionReceiptById(revisionValidationPhaseId(correctionPhaseId(requestId, "validation"), "result"));
  check(validation, "fixed-check result missing");
  const candidate = await readVersionedTaskRevisionCandidate(ctx, proofs, reviews.revisionAuthority(), validation.evidenceRef);
  check(candidate.candidate.outcome === "failed" && candidate.correction?.request.requestId === requestId &&
    same(candidate.request.source, request.source), "only a signed failed correction candidate can be restored");
  const current = await captureVersionedTaskRevisionSource(options, true);
  const validationWork = current.schedule?.entries.find(entry => entry.work.id === candidate.request.work.id);
  const modelWork = current.schedule?.entries.find(entry => entry.work.id === request.work.id);
  check(validationWork?.status === "failed" && validationWork.evidenceRef === validation.evidenceRef &&
    validationWork.claimKey === candidate.request.claimKey && same(validationWork.work, candidate.request.work) &&
    modelWork?.status === "verified" && modelWork.evidenceRef === candidate.correction!.resultReceiptRef &&
    modelWork.claimKey === request.claimKey && same(modelWork.work, request.work), "correction or fixed-check scheduler outcome is unconfirmed");
  check(same(current.result, candidate.result) && current.source.revision === request.source.revision &&
    current.source.fromRevisionRef === request.source.fromRevisionRef && current.source.fromArtifactRef === request.source.fromArtifactRef &&
    current.source.fromEvidenceRef === request.source.fromEvidenceRef && current.source.taskSha256 === request.source.taskSha256 &&
    canonicalTaskBindingHash(current.previousResult) === request.previousResultSha256,
    "current Task, original Review or candidate changed");
  // Later authenticated corrections remain current input for the next request.
  // They do not overwrite the failed request or get discarded by file restore.
  const snapshot = await readCorrectionBefore(ctx, requestId, request.beforeFilesRef, request.previousResultSha256);
  const target = await captureTaskCorrectionTarget(config.checkout, candidate.result), gitPins = await taskApplicationGitPins(target);
  check(target.identitySha256 === snapshot.target.identitySha256 && target.repository === snapshot.target.repository &&
    target.gitDirectory === snapshot.target.gitDirectory && target.commonDirectory === snapshot.target.commonDirectory &&
    target.head === snapshot.target.head && target.ref === snapshot.target.ref && same(gitPins, snapshot.gitPins),
    "checkout or Git metadata changed since original snapshot");
  const all = [...new Set([...snapshot.files.map(file => file.path), ...candidate.result.files.map(file => file.path)])].sort();
  const files: Array<{ path: string; before: string | null; after: string | null }> = [];
  const changes: Array<{ path: string; candidateSha256: string | null; originalSha256: string | null;
    candidateBytes: number | null; originalBytes: number | null }> = [];
  let total = 0;
  for (const path of all) {
    let before: Buffer | null;
    try { before = await readVersionedReviewFile(join(config.checkout, path), 10_000_000); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; before = null; }
    const original = snapshot.files.find(file => file.path === path);
    const after = original ? await readCorrectionBeforeBlob(ctx, requestId, original) : null;
    if (sha(before) === sha(after)) continue;
    total += (before?.length ?? 0) + (after?.length ?? 0);
    check(files.length < 100 && total <= 20_000_000, "candidate and original exceed native restore capacity");
    files.push({ path, before: before?.toString("base64") ?? null, after: after?.toString("base64") ?? null });
    changes.push({ path, candidateSha256: sha(before), originalSha256: sha(after),
      candidateBytes: before?.length ?? null, originalBytes: after?.length ?? null });
  }
  check(files.length > 0 && same(await captureVersionedGitResult(config.checkout), candidate.result) &&
    same(await taskApplicationGitPins(target), gitPins), "candidate changed during restore preview");
  assertTaskApplicationCapacity(target, files.map(file => file.path));
  const plan = { schema: "negi-task-correction-restore-plan/1" as const, requestId, runId: config.runId,
    configSha256: runner.configSha256, bindingHash: config.binding.hash, source: current.source,
    candidateResultRef: validation.evidenceRef, beforeFilesRef: request.beforeFilesRef,
    candidateResultSha256: canonicalTaskBindingHash(candidate.result), originalResultSha256: request.previousResultSha256,
    target, gitPinsSha256: canonicalTaskBindingHash(gitPins), files: changes };
  return { plan, previewSha256: canonicalTaskBindingHash(plan), files, gitPins, candidate, snapshot,
    humanAcceptance: null, nativeRestoration: null };
}

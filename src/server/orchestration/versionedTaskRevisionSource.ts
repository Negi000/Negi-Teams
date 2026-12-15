// Shared fresh source capture for model correction and fixed local validation.
// The caller owns admission and the result-source gate. This function does not write.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { openVersionedTaskLedger, type VersionedTaskRunnerOptions } from "./versionedTaskRunner.ts";
import { versionedTaskScheduledWork } from "./scheduler.ts";
import { inspectVersionedTaskExecutionOwner } from "./taskExecutionOwner.ts";
import { captureVersionedGitResult, parseVersionedGitResult, readOriginalVersionedTaskReview, readVersionedReviewFile } from "./versionedTaskReview.ts";
import { pathsOutsideScope } from "./vaultTaskContract.ts";
import type { VersionedTaskRevisionReader } from "./versionedTaskRevision.ts";
import type { ValidationSource } from "./versionedTaskRevisionCandidate.ts";
import type { LocalReviewService } from "./reviewService.ts";
import { reduceReview, type ReviewEvent } from "./reviewChain.ts";
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const exec = promisify(execFile);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 revision source: " + reason); }
export interface VersionedTaskRevisionSourceOptions {
  runner: VersionedTaskRunnerOptions; title: string; reviews: LocalReviewService; revisionReader?: VersionedTaskRevisionReader;
}
export async function captureVersionedTaskRevisionSource(options: VersionedTaskRevisionSourceOptions, requireChangedResult: boolean) {
  return captureRevisionSource(options, requireChangedResult ? "changed" : "original");
}
/** Live dispatch checks retain the original authenticated Task/Review/feedback
 * and require base/scope continuity while its single authorized turn may edit.
 * This read does not authorize a launch, publication, restore or acceptance. */
export async function captureVersionedTaskRevisionInProgressSource(options: VersionedTaskRevisionSourceOptions) {
  return captureRevisionSource(options, "in-progress");
}
async function captureRevisionSource(options: VersionedTaskRevisionSourceOptions, expected: "original" | "changed" | "in-progress") {
  const { runner, reviews } = options, { config, proofs, scheduler } = runner;
  const noIgnored = async () => {
    const value = await exec("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], { cwd: config.checkout,
      env: withoutControlPlaneEnv(), windowsHide: true, timeout: 10_000, maxBuffer: 1_000_000 });
    check(!value.stdout.length, "ignored files need a preservation policy");
  };
    const task = await (await openVersionedTaskLedger(runner)).read(), state = task.state;
    check(state && state.status === "ready_for_review" && state.acceptedBy === null && state.verification?.outcome === "passed", "Task is not awaiting review");
    const original = await readOriginalVersionedTaskReview(config, runner.configSha256, options.title, runner.contract, proofs);
    const previous = state.resultRevisions?.at(-1);
    const revised = previous ? await options.revisionReader?.read(previous.revisionRef, previous.evidenceRef) : null;
    check(!previous || revised && revised.verificationRef === state.verification.evidenceRef && revised.payload.revision === state.resultRevisions!.length,
      "current revision authority unavailable");
    const manifest = revised?.manifest ?? original.manifest;
    const previousResult = revised?.result ?? parseVersionedGitResult(JSON.parse((await readTaskArtifactRef(config.outputDir, original.manifest.resultRef, 200_000)).toString("utf8")).result);
    const review = await reviews.readCandidateState(manifest.review), feedback = await reviews.feedbackSource(manifest.review.id);
    check(review.acceptance === null && review.revoked === null && review.artifacts.at(-1)?.sha256 === manifest.review.verifiedArtifactSha256 &&
      feedback.runId === config.runId && feedback.objectiveId === config.runId && feedback.artifactSha256 === manifest.review.verifiedArtifactSha256,
      "Review identity or decision changed");
    const pending = review.feedback.filter(entry => entry.targetSha256 === manifest.review.verifiedArtifactSha256 && entry.kind === "correction" &&
      (entry.source === "agent" || entry.scope === "current_task"));
    check(pending.length > 0 && pending.length <= 20 && pending.every(entry => {
      const view = feedback.feedback.find(item => item.id === entry.id);
      return view && view.text !== null && (entry.source === "agent" || view.authenticated);
    }) && !review.feedback.some(entry => entry.targetSha256 === manifest.review.verifiedArtifactSha256 && entry.kind === "new_requirement" && entry.scope === "current_task"),
      "all current corrections must be authenticated; new requirements need a new contract");
    const bytes = await readVersionedReviewFile(manifest.review.ledgerPath, 2_000_000);
    check(bytes.toString("utf8").endsWith("\n"), "Review prefix incomplete");
    const events = bytes.toString("utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
    check(events.length <= 1000 && same(events.reduce((state, event: ReviewEvent) => reduceReview(state, event), null), review), "Review prefix exceeds bound or differs");
    const schedule = (await scheduler.read()).state, parent = schedule?.entries.find(item => item.work.id === config.runId), attempt = state.attempts.at(-1);
    check(parent?.status === "verified" && parent.claimKey && parent.evidenceRef === state.verification.evidenceRef &&
      same(parent.work, versionedTaskScheduledWork(config, runner.configSha256)) && attempt, "original scheduler authority differs");
    // A passed original attempt owns the implementer and every fixed command,
    // including the appended git diff --check. Require that exact original set;
    // correction attempts have a separate owner and verifier lifecycle.
    const requiredRoles = ["implementer" as const,
      ...Array.from({ length: config.verification.length + 1 }, (_, index) => `verification-${index}` as const)];
    const owner = await inspectVersionedTaskExecutionOwner(config.outputDir, { runId: config.runId, configSha256: runner.configSha256,
      bindingHash: config.binding.hash, claimKey: parent.claimKey, attemptId: attempt.id, intentId: attempt.dispatch.intentId }, requiredRoles);
    check(owner.status === "finished" && !owner.guardPresent && owner.jobExit === "confirmed", "original process termination unconfirmed");
    await noIgnored(); const result = await captureVersionedGitResult(config.checkout);
    check(result.baseSha === config.binding.baseSha && result.files.length > 0 &&
      !pathsOutsideScope(result.files.map(file => file.path), runner.contract.scope!.allowedPaths).length &&
      (expected === "in-progress" || (expected === "changed" ? !same(result, previousResult) : same(result, previousResult))),
      "checkout must match the expected original or changed result within its scope and base");
    const source: ValidationSource = { revision: (state.resultRevisions?.length ?? 0) + 1, fromRevisionRef: previous?.revisionRef ?? null,
      fromArtifactRef: revised?.payload.artifactRef ?? original.manifest.artifactRef, fromEvidenceRef: state.verification.evidenceRef,
      taskSha256: canonicalTaskBindingHash(task.events), reviewSha256: canonicalTaskBindingHash(events),
      feedbackSha256: feedback.feedbackSha256, feedbackIds: pending.map(entry => entry.id).sort() };
    check(source.revision <= 99 && review.artifacts.length === source.revision, "revision bound or history differs");
    return { source, result, previousResult, feedback, prefix: { schema: "negi-task-review-prefix/2", events }, schedule };
}

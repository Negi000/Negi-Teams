// Genuine authoring approval/worktree/review source; the initial provider and
// fixed commands are explicit synthetic boundaries. Never real-account or
// native Task/model evidence. Protected correction launch is supplied later.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setup } from "./taskAuthoringFixture.ts";
import { authorityFixture } from "./versionedTaskAuthorityFixture.ts";
import { FileScheduler } from "../../src/server/orchestration/scheduler.ts";
import { VersionedTaskService, type VersionedTaskServiceParticipant } from "../../src/server/orchestration/versionedTaskService.ts";
import { LocalReviewService } from "../../src/server/orchestration/reviewService.ts";
import { HumanReviewProofStore } from "../../src/server/orchestration/humanReviewProof.ts";
import { versionedTaskRevisionReader } from "../../src/server/orchestration/versionedTaskRevision.ts";
import type { VersionedTaskReviewManifest } from "../../src/server/orchestration/versionedTaskReview.ts";
import type { TaskExecutionOwner } from "../../src/server/orchestration/taskExecutionOwner.ts";
import type { ProcessTreeIdentity } from "../../src/server/master/windowsProcessTree.ts";
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
export async function waitForOwnedFixture<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 300_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read(); if (done(value)) return value;
    if (Date.now() >= deadline) throw Error("Owned original correction fixture observation timed out");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
export async function originalTaskCorrectionFixture() {
  const old = await setup(); await old.tasks.close();
  const task = await authorityFixture(old, false); await task.confirm(); await task.createCheckout();
  const authority = task.authority(false), connected = await authority.connect(task.config), { config } = task;
  const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
  await scheduler.append({ key: "configure", at: new Date().toISOString(), action: { type: "configure", maxConcurrent: 1, budgetUsd: 0, roleLimits: { workers: 1, planners: 1 } } });
  const resultPath = "docs/result.txt", trace: string[] = [];
  const launch: NonNullable<VersionedTaskServiceParticipant["launch"]> = async () => {
    trace.push("initial-synthetic-provider");
    const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid, supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
    const terminal = { turnId: "initial-fixture-turn", status: "completed" as const, finalText: "initial synthetic fixture output",
      contextInputTokens: null, contextWindow: null, lastUsage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, reasoningOutputTokens: 0 } };
    return { pid: process.pid, treeIdentity: tree, client: {
      initialize: async () => {}, discoverModels: async () => task.models,
      // Explicit synthetic account observation for the initial legacy fixture;
      // it does not exercise either real account producer or signer migration.
      readChatgptAccountReference: async () => config.binding.roles.implementer.profile.accountRef,
      startThread: async () => ({ threadId: "initial-fixture-thread", requestedModel: task.model, resolvedModel: task.model, modelProvider: "openai", rerouted: false, observedEffort: task.effort }),
      startTurn: async () => { await mkdir(join(config.checkout, "docs"), { recursive: true }); await writeFile(join(config.checkout, resultPath), "original synthetic Task result\n"); return terminal.turnId; },
      waitForTurn: async () => ({ ...terminal }), waitForTurnOperations: async () => ({ ...terminal }),
    }, stop: async () => ({ code: 0, signal: null, error: null, stderrBytes: 0, treeReceipt: { ...tree, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() } }) };
  };
  const verify = async (owner: TaskExecutionOwner) => {
    trace.push("initial-synthetic-fixed-checks");
    for (let index = 0; index <= config.verification.length; index++) {
      const role = `verification-${index}` as const, tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid,
        supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
      await owner.launching(role); await owner.started(role, process.pid, tree);
      await owner.exited(role, process.pid, { ...tree, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() });
    }
    const bytes = JSON.stringify({ runId: config.runId, baseSha: config.binding.baseSha, baseMatches: true, changedPaths: [resultPath], outsideScope: [],
      requiredVerification: connected.contract.verification, stoppedDuringVerification: false, mechanicalChecksPassed: true, humanAcceptance: null,
      checks: [...config.verification.map(({ requirement, program, args }) => ({ requirement, program, args, passed: true })),
        { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }] });
    const path = join(config.outputDir, "verification.json"); await writeFile(path, bytes);
    return { outcome: "passed" as const, evidenceRef: `${path}#sha256=${hash(bytes)}` };
  };
  const reviewRoot = join(old.root, "human-reviews"), reviews = await LocalReviewService.open({ storageRoot: reviewRoot, writableRoots: [], cases: [] });
  const serviceRoot = join(old.root, "task-service"), participant: VersionedTaskServiceParticipant = { authority, proofs: task.proofs, turnTimeoutMs: 300_000, launch, verify };
  const service = await VersionedTaskService.open(serviceRoot, scheduler, participant, () => {}, () => {});
  try {
    await service.register(config); await service.connectReviews(reviews);
    await service.start(config.runId, connected.configSha256, randomUUID(), { kind: "browser" });
    const ready = await waitForOwnedFixture(() => service.snapshot(config.runId), view => !view.live && Boolean(view.reviewId));
    assert.equal(ready.status, "ready_for_review");
  } finally { await service.close(); }
  const metadata = await authority.registration(config), title = metadata.title;
  const original = JSON.parse(await readFile(join(config.outputDir, "review-manifest.json"), "utf8")) as VersionedTaskReviewManifest;
  await reviews.feedback(original.review.id, { requestId: randomUUID(), artifactSha256: original.review.verifiedArtifactSha256,
    text: "docs/result.txt の既存成果だけを修正してください。元の契約を保持してください。", kind: "correction", scope: "current_task" });
  const humanProofs = await HumanReviewProofStore.openExisting(reviewRoot);
  const revisionReader = versionedTaskRevisionReader({ proofs: task.proofs, humanProofs, loadRun: async runId => {
    assert.equal(runId, config.runId); const fixed = await authority.connect(config);
    return { config, configSha256: fixed.configSha256, title, contract: fixed.contract };
  } });
  const correctionScheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true,
    verifyResultRevision: revisionReader.verifyScheduler, verifyRevisionCandidateAbandon: revisionReader.verifySchedulerCandidateAbandon });
  const preparedWorktree = await authority.prepareRuntimeWorktree(config);
  return { old, task, authority, connected, config, title, reviews, original, revisionReader, scheduler: correctionScheduler, preparedWorktree, serviceRoot, trace,
    participant: { authority, proofs: task.proofs, turnTimeoutMs: 300_000, reviews, revisionReader, modelCorrectionActions: "authenticated-model-revision/1" as const },
    runner: { ...connected, versionedTasks: true as const, config, scheduler: correctionScheduler, proofs: task.proofs, turnTimeoutMs: 300_000, verifyResultRevision: revisionReader.verifyTask } };
}

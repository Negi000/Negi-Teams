import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { TaskModelCorrectionActions } from "../src/server/orchestration/taskModelCorrectionActions.ts";
import { versionedTaskModelCorrection } from "../src/server/orchestration/versionedTaskModelCorrection.ts";
import { correctionOwnerIdentity, correctionPhaseId, readModelCorrectionRequest } from "../src/server/orchestration/versionedTaskCorrectionEvidence.ts";
import { inspectVersionedTaskExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";
import type { VersionedTaskRunnerOptions } from "../src/server/orchestration/versionedTaskRunner.ts";
import { originalTaskCorrectionFixture, waitForOwnedFixture } from "./helpers/originalTaskCorrectionFixture.ts";

const evidenceRoot = process.env.NEGI_TASK_CORRECTION_TEST_EVIDENCE_ROOT;
const contextOf = (fixture: Awaited<ReturnType<typeof originalTaskCorrectionFixture>>, runner: Pick<VersionedTaskRunnerOptions, "config" | "configSha256" | "contract">) => ({
  config: fixture.config, configSha256: runner.configSha256, title: fixture.title, contract: runner.contract,
});
const correctionFiles = (fixture: Awaited<ReturnType<typeof originalTaskCorrectionFixture>>) => [
  join(fixture.config.outputDir, "run.jsonl"),
  join(fixture.config.outputDir, "review-manifest.json"),
  fixture.original.review.ledgerPath,
  fixture.original.artifactRef.split("#sha256=")[0],
  join(fixture.config.checkout, "docs", "result.txt"),
];

async function bytes(paths: string[]) {
  return Promise.all(paths.map(async path => [path, await readFile(path)] as const));
}
async function assertBytesUnchanged(before: readonly (readonly [string, Buffer])[], paths: string[]) {
  const after = await bytes(paths);
  assert.deepEqual(after.map(([path, value]) => [path, value]), before.map(([path, value]) => [path, value]));
}
async function hasPath(path: string) {
  try { await lstat(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
async function saveEvidence(name: string, value: unknown) {
  if (!evidenceRoot) return;
  await mkdir(evidenceRoot, { recursive: true });
  await writeFile(join(evidenceRoot, name), JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
}
async function correctionOptions(
  fixture: Awaited<ReturnType<typeof originalTaskCorrectionFixture>>,
  schedule: (operation: () => void) => void,
  launch: NonNullable<VersionedTaskRunnerOptions["launch"]>,
) {
  const runner = { ...fixture.runner, launch };
  const source = { runner, title: fixture.title, reviews: fixture.reviews, revisionReader: fixture.revisionReader };
  return {
    runner,
    source,
    actions: new TaskModelCorrectionActions({
      runner, title: fixture.title, reviews: fixture.reviews, revisionReader: fixture.revisionReader,
      schedule, capacityReleased: () => {}, registerCurrentReview: async () => {},
    }),
  };
}
function syntheticCorrectionLaunch(
  fixture: Awaited<ReturnType<typeof originalTaskCorrectionFixture>>,
  launches: string[],
): NonNullable<VersionedTaskRunnerOptions["launch"]> {
  return async () => {
    launches.push("legacy-correction-launch");
    const tree = { schema: "negi-windows-job/1" as const, id: randomUUID(), rootPid: process.pid,
      supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
    const terminal = { turnId: "synthetic-correction-turn", status: "completed" as const, finalText: "synthetic correction output",
      contextInputTokens: null, contextWindow: null, lastUsage: null };
    return {
      pid: process.pid, treeIdentity: tree,
      client: {
        initialize: async () => { throw Error("synthetic correction initialization held before account/model"); },
        discoverModels: async () => fixture.task.models,
        startThread: async () => ({ threadId: "synthetic-correction-thread", requestedModel: fixture.task.model,
          resolvedModel: fixture.task.model, modelProvider: "openai", rerouted: false, observedEffort: fixture.task.effort }),
        startTurn: async () => terminal.turnId,
        waitForTurn: async () => terminal,
        waitForTurnOperations: async () => terminal,
      },
      stop: async () => ({ code: 0, signal: null, error: null, stderrBytes: 0,
        treeReceipt: { ...tree, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() } }),
    };
  };
}

test("delayed resume and kick callbacks dispatch one correction at most once", { skip: process.platform !== "win32", timeout: 600_000 }, async () => {
  const fixture = await originalTaskCorrectionFixture();
  const original = await bytes(correctionFiles(fixture));
  const callbacks: Array<() => void> = [];
  const launches: string[] = [];
  const correctionLaunch = syntheticCorrectionLaunch(fixture, launches);
  let actions: TaskModelCorrectionActions | undefined;
  try {
    const prepared = await correctionOptions(fixture, operation => callbacks.push(operation), correctionLaunch);
    ({ actions } = prepared);
    const { runner, source } = prepared;
    const model = versionedTaskModelCorrection(source), preview = await model.preview(), requestId = randomUUID();
    const queued = await model.request(requestId, preview.sourceSha256);
    assert.equal(queued.status, "queued");
    const request = await readModelCorrectionRequest(contextOf(fixture, runner), fixture.task.proofs, requestId);
    assert.ok(request && request.request.schema === "negi-task-model-correction-request/2", "the v2 correction source snapshot is signed before scheduling");
    const sourceSnapshot = request.request.beforeFilesRef;
    const scheduledBefore = (await fixture.scheduler.read()).state?.entries.find(row => row.work.id === queued.workId);
    assert.equal(scheduledBefore?.status, "queued");
    assert.equal(scheduledBefore?.claimKey, null);
    assert.equal(await fixture.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, "start")), null);
    assert.equal(await hasPath(join(fixture.config.outputDir, "model-corrections", requestId, "execution")), false);

    await actions.resume(requestId);
    await actions.resume(requestId);
    actions.kick();
    assert.equal(callbacks.length, 3, "repeated resume and host kick each queue a delayed wake");
    for (const callback of callbacks) { callback(); callback(); }

    let failed;
    try {
      failed = await waitForOwnedFixture(
        async () => (await fixture.scheduler.read()).state?.entries.find(row => row.work.id === queued.workId) ?? null,
        entry => entry?.status === "failed",
        60_000,
      );
    } catch (error) {
      await saveEvidence("task-correction-dispatch-v31-repeated-callbacks-failure.json", {
        schema: "negi-task-correction-dispatch-race-failure/1", requestId,
        error: String(error), callbackCount: callbacks.length, launchCount: launches.length,
        scheduler: await fixture.scheduler.read(), actionState: await actions.read(requestId).catch(readError => String(readError)),
      });
      throw error;
    }
    assert.equal(failed?.status, "failed");
    assert.equal(launches.length, 1, "duplicate delayed callbacks share one active dispatch");
    assert.equal(await fixture.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, "start")) !== null, true);
    assert.equal(await fixture.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, "failure")) !== null, true);
    for (const phase of ["thread", "settings", "turn", "completion", "result"] as const)
      assert.equal(await fixture.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, phase)), null);
    const savedRequest = await readModelCorrectionRequest(contextOf(fixture, runner), fixture.task.proofs, requestId);
    assert.ok(savedRequest);
    const owner = await inspectVersionedTaskExecutionOwner(
      join(fixture.config.outputDir, "model-corrections", requestId, "execution"),
      correctionOwnerIdentity(savedRequest.request), ["implementer"],
    );
    assert.equal(owner.status, "finished");
    assert.equal(owner.guardPresent, false);
    await assertBytesUnchanged(original, correctionFiles(fixture));
    await saveEvidence("task-correction-dispatch-v31-repeated-callbacks.json", {
      schema: "negi-task-correction-dispatch-race-evidence/1",
      test: "delayed resume and kick callbacks dispatch one correction at most once",
      requestId, callbackCount: callbacks.length, launchCount: launches.length,
      schedulerStatus: failed?.status, ownerStatus: owner.status, ownerGuardPresent: owner.guardPresent,
      sourceSnapshot, startReceipt: true, failureReceipt: true,
      modelTurnsEnabled: false,
      syntheticBoundaries: {
        initialAuthoringReview: "originalTaskCorrectionFixture genuine signed authoring/worktree/review source",
        initialProviderAccountCatalogChecks: "explicit synthetic fixture boundaries",
        correctionProvider: "controlled synthetic legacy process; initialize throws before account/model; no real child/account/backend/model RPC",
        closeScope: "TaskModelCorrectionActions.close was not used in this test",
      },
    });
  } finally {
    await actions?.close().catch(() => {});
    await fixture.old.close();
  }
});

test("close before a delayed correction callback prevents launch and preserves the queued request", { skip: process.platform !== "win32", timeout: 600_000 }, async () => {
  const fixture = await originalTaskCorrectionFixture();
  const original = await bytes(correctionFiles(fixture));
  const callbacks: Array<() => void> = [];
  const launches: string[] = [];
  const correctionLaunch = syntheticCorrectionLaunch(fixture, launches);
  let actions: TaskModelCorrectionActions | undefined;
  try {
    const prepared = await correctionOptions(fixture, operation => callbacks.push(operation), correctionLaunch);
    ({ actions } = prepared);
    const { runner, source } = prepared;
    const model = versionedTaskModelCorrection(source), preview = await model.preview(), requestId = randomUUID();
    const queued = await model.request(requestId, preview.sourceSha256);
    assert.equal(queued.status, "queued");
    const request = await readModelCorrectionRequest(contextOf(fixture, runner), fixture.task.proofs, requestId);
    assert.ok(request && request.request.schema === "negi-task-model-correction-request/2", "the v2 correction source snapshot is signed before scheduling");
    const sourceSnapshot = request.request.beforeFilesRef;
    const scheduledBefore = (await fixture.scheduler.read()).state?.entries.find(row => row.work.id === queued.workId);
    assert.equal(scheduledBefore?.status, "queued");
    assert.equal(scheduledBefore?.claimKey, null);

    await actions.resume(requestId);
    actions.kick();
    assert.equal(callbacks.length, 2);
    await actions.close();
    for (const callback of callbacks) { callback(); callback(); }

    assert.equal(launches.length, 0, "closed Actions rejects every delayed callback before launch");
    const saved = await actions.read(requestId);
    assert.equal(saved?.status, "queued");
    assert.equal(saved?.canResume, false);
    const scheduledAfter = (await fixture.scheduler.read()).state?.entries.find(row => row.work.id === queued.workId);
    assert.equal(scheduledAfter?.status, "queued");
    assert.equal(scheduledAfter?.claimKey, null);
    assert.equal(await fixture.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, "start")), null);
    assert.equal(await fixture.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(requestId, "failure")), null);
    assert.equal(await hasPath(join(fixture.config.outputDir, "model-corrections", requestId, "execution")), false);
    await assertBytesUnchanged(original, correctionFiles(fixture));
    await saveEvidence("task-correction-dispatch-v31-close-before-callback.json", {
      schema: "negi-task-correction-dispatch-race-evidence/1",
      test: "close before a delayed correction callback prevents launch and preserves the queued request",
      requestId, callbackCount: callbacks.length, launchCount: launches.length,
      schedulerStatus: scheduledAfter?.status, schedulerClaimKey: scheduledAfter?.claimKey,
      startReceipt: false, failureReceipt: false, executionOwnerDirectory: false,
      sourceSnapshot, modelTurnsEnabled: false,
      syntheticBoundaries: {
        initialAuthoringReview: "originalTaskCorrectionFixture genuine signed authoring/worktree/review source",
        initialProviderAccountCatalogChecks: "explicit synthetic fixture boundaries",
        correctionProvider: "controlled synthetic legacy process; initialize throws before account/model; no real child/account/backend/model RPC",
        closeScope: "direct TaskModelCorrectionActions.close only; VersionedTaskService.close race is not exercised",
      },
    });
  } finally {
    await actions?.close().catch(() => {});
    await fixture.old.close();
  }
});

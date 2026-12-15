import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { git } from "./helpers/taskAuthoringFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { captureVersionedGitResult } from "../src/server/orchestration/versionedTaskReview.ts";

// Full ordinary source composition, synthetic contained provider only. Task,
// Review, configuration, journal, Windows Job and native restore are real.
// Fixture adoption is not human result acceptance or a real R7 Task.
test("ordinary indexed source host restores a failed correction and publishes a fresh revision without replay", {
  skip: process.platform !== "win32", timeout: 1_800_000,
}, async t => {
  const f = await indexedStartupFixture(() => [{ requirement: "original or corrected document and intact binary",
    program: process.execPath, args: ["-e", "const fs=require('node:fs');const text=fs.readFileSync('docs/result.txt','utf8');process.exit(['original result\\r\\n','corrected result\\r\\n'].includes(text)&&fs.readFileSync('docs/restore-large.bin').equals(Buffer.alloc(2100123,255))?0:1)"], timeoutMs: 60_000 }]);
  let server: Awaited<ReturnType<typeof f.launch>> | null = null, socket: WebSocket | null = null, success = false;
  const started = Date.now(), evidencePath = process.env.NEGI_NORMAL_CORRECTION_QA_EVIDENCE;
  const evidence: { fixture: string; provider: string; steps: Array<{ step: string; elapsedMs: number; detail: unknown }> } = {
    fixture: f.root, provider: "synthetic", steps: [],
  };
  const record = async (step: string, detail: unknown = {}) => {
    const row = { step, elapsedMs: Date.now() - started, detail };
    evidence.steps.push(row); console.log(JSON.stringify({ ordinaryCorrectionStage: step, elapsedMs: row.elapsedMs }));
    if (evidencePath) await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
  };
  const live = () => {
    assert.ok(server); assert.equal(server.child.exitCode, null, server.output());
    assert.equal(server.child.signalCode, null, server.output()); assert.equal(t.signal.aborted, false);
  };
  const request = async (path: string, method = "GET", input?: unknown) => {
    live(); const begin = Date.now();
    try {
      const response = await fetch(server!.base + path, { method,
        headers: { ...server!.headers, origin: server!.base, "content-type": "application/json" },
        ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
        signal: AbortSignal.any([t.signal, AbortSignal.timeout(180_000)]),
      });
      const value = await response.json(); return { code: response.status, value };
    } finally { console.log(JSON.stringify({ ordinaryCorrectionHttp: method + " " + path, durationMs: Date.now() - begin })); }
  };
  const get = async (path: string) => { const reply = await request(path); assert.equal(reply.code, 200, JSON.stringify(reply.value)); return reply.value; };
  const post = async (path: string, input: unknown, code: number) => {
    const reply = await request(path, "POST", input); assert.equal(reply.code, code, JSON.stringify(reply.value)); return reply.value;
  };
  const waitView = async (path: string, done: (v: any) => boolean, timeout = 600_000) => {
    const deadline = Date.now() + timeout; let last: unknown = null;
    for (;;) {
      live();
      // A GET observation timeout never authorizes a POST resend or a new host.
      try {
        const reply = await request(path); last = reply;
        if (reply.code === 200 && done(reply.value)) return reply.value;
        assert.ok([200, 409].includes(reply.code), JSON.stringify(reply));
      } catch (error) {
        live(); if ((error as Error).name !== "TimeoutError") throw error;
      }
      assert.ok(Date.now() < deadline, "same-host observation deadline: " + JSON.stringify(last));
      await new Promise(done => setTimeout(done, 1500));
    }
  };
  const ready = async (step: string) => {
    const deadline = Date.now() + 600_000;
    for (;;) {
      live();
      const trace = server!.output().split(/\r?\n/).filter(line => line.startsWith('{"schema":"negi-startup-trace/1"')).map(line => JSON.parse(line));
      const point = trace.find(row => row.event === "point" && row.phase === "execution-ready");
      if (point) { assert.equal((await server!.status()).executionHeld, false); await record(step, { pid: server!.child.pid, trace }); return; }
      assert.ok(Date.now() < deadline, "same live source host did not become ready: " + server!.output());
      await new Promise(done => setTimeout(done, 250));
    }
  };
  const workerState = async () => JSON.parse(await readFile(f.providerState, "utf8"));
  try {
    f.fields.objective = "成果文書を作成し、固定された保存ファイルを保持する";
    f.fields.inScope = ["docs/result.txt の成果文書", "docs/restore-large.bin の原本保持", "docs/candidate-new.txt の修正候補"];
    f.fields.allowedPaths = ["docs/result.txt", "docs/restore-large.bin", "docs/candidate-new.txt"];
    // Large binary restore concerns an existing tracked original. New binary
    // results are deliberately outside the supported text preview contract.
    await writeFile(join(f.repo, "docs/restore-large.bin"), Buffer.alloc(2_100_123, 255));
    git(f.repo, ["add", "--", "docs/restore-large.bin"]);
    git(f.repo, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "tracked restore original"]);
    const sourceRepo = await captureVersionedGitResult(f.repo);
    const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
    const catalog = savedSetupCodexCatalog([f.config.astra.model, f.config.sol.model].map(model => ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
    const apply = async (change: unknown) => {
      const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
      await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
    };
    for (const [role, model] of [["coordinator", f.config.astra.model], ["implementer", f.config.sol.model]] as const) {
      await apply({ kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId,
        adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } });
      const current = (await f.manager.current())!; assert.equal(current.schema, "negi-project-configuration/2");
      if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
      const profile = current.modelRegistry.profiles.find(row => row.id === role)!;
      await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
        profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
    }
    const configuration = (await f.manager.current())!; await f.prepare();
    await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", workerFixture: true,
      workerScenario: "correction-restore", models: [f.config.astra.model, f.config.sol.model].map(model => ({ model, efforts: ["medium"] })),
      threads: {}, nextThread: 0, nextTurn: 0, proposal: { profile_id: configuration.projects[0].executionId, task: f.fields } }));
    await record("prepared");
    const launch = () => f.launch({ mode: "indexed", env: { NEGI_VERSIONED_TASKS: "saved-setup/1", NEGI_STARTUP_TRACE: "1" } });
    server = await launch(); await ready("initial-execution-ready");
    const events: any[] = [];
    socket = new WebSocket(server.base.replace("http", "ws") + "/ws", { headers: server.headers });
    socket.on("message", bytes => events.push(JSON.parse(String(bytes))));
    await new Promise<void>((done, reject) => { socket!.once("open", done); socket!.once("error", reject); });
    socket.send(JSON.stringify({ type: "chatSend", id: "negi-master", text: "固定検証と原本保持を含む文書Task案を1件作ってください。", requestId: randomUUID() }));
    const plannerDeadline = Date.now() + 180_000;
    while (!events.some(e => e.type === "chatEvent" && e.event.kind === "turnEnd")) {
      live(); assert.ok(Date.now() < plannerDeadline, "synthetic planner observation deadline"); await new Promise(done => setTimeout(done, 100));
    }
    const proposed = await workerState(); assert.equal(proposed.toolReply.result.success, true, JSON.stringify(proposed.toolReply));
    const draft = JSON.parse(proposed.toolReply.result.contentItems[0].text);
    const preview = await post(`/api/task-plans/v2/${draft.draftId}/preview`, {}, 200);
    await post(`/api/task-plans/v2/${draft.draftId}/confirm`, { expectedPreviewSha256: preview.previewSha256 }, 200);
    const registration = JSON.parse(await readFile(join(f.project.root, "task-state", "versioned-tasks", draft.runId, "registration.json"), "utf8"));
    const endpoint = `/api/tasks/${draft.runId}`, checkout = registration.config.checkout;
    await record("approved-task", { runId: draft.runId, configSha256: registration.configSha256, bindingHash: registration.config.binding.hash });
    await post(endpoint + "/start", { configSha256: registration.configSha256, requestId: randomUUID() }, 200);
    const originalTask = await waitView(endpoint, v => !v.live && !v.completionPending && !["queued", "ready_for_worker"].includes(v.status));
    assert.equal(originalTask.status, "ready_for_review", JSON.stringify(originalTask)); assert.equal(originalTask.verificationOutcome, "passed");
    const originalReview = await get(`/api/reviews/${originalTask.reviewId}`);
    assert.equal(originalReview.canAccept, true); assert.equal(originalTask.acceptedBy, null);
    assert.equal((await workerState()).workerTurns, 1);
    // Capture original publication before the first correction can touch it.
    // Review feedback is an intentional append, so snapshot that ledger later.
    const manifestPath = join(registration.config.outputDir, "review-manifest.json"), manifestBytes = await readFile(manifestPath);
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    const originalPaths = [manifestPath, manifest.artifactRef.split("#sha256=")[0]];
    const originalBytes = await Promise.all(originalPaths.map(path => readFile(path)));
    const originalTaskLedger = await readFile(join(registration.config.outputDir, "run.jsonl"));
    await post(`/api/reviews/${originalReview.id}/feedback`, { requestId: randomUUID(), artifactSha256: originalReview.artifactSha256,
      text: "result.txt の文言だけを修正し、保存ファイルと原本を保持してください。", kind: "correction", scope: "current_task" }, 200);
    const correction = await get(endpoint + "/model-correction-preview"), requestId = randomUUID();
    await record("original-feedback-ready", { reviewId: originalReview.id, artifactSha256: originalReview.artifactSha256 });
    await post(endpoint + "/model-correction-start", { requestId, sourceSha256: correction.sourceSha256 }, 202);
    const failed = await waitView(endpoint + "/model-correction?requestId=" + requestId, v => ["failed", "needs_reconciliation", "ready_for_adoption"].includes(v?.status));
    assert.equal(failed.status, "failed", JSON.stringify(failed)); assert.equal(failed.modelTurnStarted, true); assert.equal(failed.fixedChecksPassed, false);
    assert.equal((await workerState()).workerTurns, 2);
    assert.deepEqual(await Promise.all(originalPaths.map(path => readFile(path))), originalBytes);
    assert.deepEqual(await readFile(join(registration.config.outputDir, "run.jsonl")), originalTaskLedger);
    await post(`/api/reviews/${originalReview.id}/feedback`, { requestId: randomUUID(), artifactSha256: originalReview.artifactSha256,
      text: "復元後もこの追加指摘を保持し、文言の修正を完結してください。", kind: "correction", scope: "current_task" }, 200);
    const immutablePaths = [...originalPaths, manifest.review.ledgerPath];
    const immutable = [...originalBytes, await readFile(manifest.review.ledgerPath)];
    const restore = await get(endpoint + "/model-correction-restore-preview?requestId=" + requestId);
    assert.deepEqual(restore.files.map((file: any) => file.path), ["docs/candidate-new.txt", "docs/restore-large.bin", "docs/result.txt"]);
    assert.equal(restore.files.find((file: any) => file.path === "docs/result.txt").originalText, "original result\r\n");
    const large = restore.files.find((file: any) => file.path === "docs/restore-large.bin");
    assert.equal(large.originalBytes, 2_100_123); assert.equal(large.originalTextStatus, "too_large"); assert.equal(large.candidateTextStatus, "absent");
    const operationId = randomUUID(), restorePath = endpoint + "/model-correction-restore?requestId=" + requestId + "&operationId=" + operationId;
    await record("failed-candidate-and-restore-preview", { requestId, operationId, previewSha256: restore.previewSha256, failed, files: restore.files });
    await post(endpoint + "/model-correction-restore-start", { requestId, operationId, previewSha256: restore.previewSha256 }, 202);
    const restored = await waitView(restorePath, v => ["restored", "needs_reconciliation", "candidate_retained"].includes(v?.status));
    assert.equal(restored.status, "restored", JSON.stringify(restored)); assert.equal(restored.canStartNew, true);
    assert.equal(await readFile(join(checkout, "docs/result.txt"), "utf8"), "original result\r\n");
    assert.deepEqual(await readFile(join(checkout, "docs/restore-large.bin")), Buffer.alloc(2_100_123, 255));
    await assert.rejects(access(join(checkout, "docs/candidate-new.txt")), { code: "ENOENT" });
    assert.equal((await workerState()).workerTurns, 2);
    assert.deepEqual(await Promise.all(immutablePaths.map(path => readFile(path))), immutable);
    assert.deepEqual(await readFile(join(registration.config.outputDir, "run.jsonl")), originalTaskLedger);
    await record("native-restored-and-released", { restored });
    socket.close(); await new Promise<void>(done => socket!.once("close", done)); socket = null;
    const providerBytes = await readFile(f.providerState); await server.stop(); server = null;
    server = await launch(); await ready("restored-source-restart-ready");
    assert.deepEqual(await readFile(f.providerState), providerBytes, "restart must not send a model turn or mutate provider state");
    assert.equal((await get(restorePath)).canStartNew, true);
    const fresh = await get(endpoint + "/model-correction-preview"); assert.equal(fresh.feedback.length, 2);
    const freshRequestId = randomUUID();
    await post(endpoint + "/model-correction-start", { requestId: freshRequestId, sourceSha256: fresh.sourceSha256 }, 202);
    const corrected = await waitView(endpoint + "/model-correction?requestId=" + freshRequestId, v => ["ready_for_adoption", "failed", "needs_reconciliation"].includes(v?.status));
    assert.equal(corrected.status, "ready_for_adoption", JSON.stringify(corrected)); assert.equal(corrected.fixedChecksPassed, true);
    assert.equal((await workerState()).workerTurns, 3);
    assert.equal(await readFile(join(checkout, "docs/result.txt"), "utf8"), "corrected result\r\n");
    assert.deepEqual(await readFile(join(checkout, "docs/restore-large.bin")), Buffer.alloc(2_100_123, 255));
    assert.deepEqual(await Promise.all(immutablePaths.map(path => readFile(path))), immutable);
    await record("fresh-correction-fixed-checks-passed", { freshRequestId, corrected });
    const adoption = await get(endpoint + "/model-correction-adoption-preview?requestId=" + freshRequestId);
    assert.equal(adoption.humanAcceptance, null);
    assert.equal(adoption.files.find((file: any) => file.path === "docs/result.txt").newText, "corrected result\r\n");
    assert.notEqual(adoption.artifactSha256, originalReview.artifactSha256);
    const published = await post(endpoint + "/model-correction-adopt", { requestId: freshRequestId, previewSha256: adoption.previewSha256 }, 200);
    await record("fresh-revision-adoption-ack", { published });
    assert.equal(published.status, "published"); assert.equal(published.revision, 1);
    // A same-objective revision keeps its Review lineage. The authenticated
    // current artifact and renewed acceptance state identify the new version.
    assert.equal(published.reviewId, originalReview.id);
    const revisedTask = await get(endpoint);
    await record("fresh-revision-task-projection", { published, revisedTask });
    const revisedReview = await get(`/api/reviews/${published.reviewId}`);
    // Preserve the authenticated projection before assertions, including holds.
    // The contained fixture has no real provider or user repository content.
    await record("fresh-publication-projection", { published, revisedTask, revisedReview });
    assert.equal(revisedTask.reviewId, originalReview.id); assert.equal(revisedReview.id, originalReview.id);
    assert.equal(revisedTask.status, "ready_for_review"); assert.equal(revisedTask.resultRevisionCount, 1); assert.equal(revisedTask.acceptedBy, null);
    assert.equal(revisedReview.canAccept, true); assert.equal(revisedReview.status, "awaiting_review");
    assert.equal(revisedReview.artifactSha256, adoption.artifactSha256);
    assert.equal(revisedReview.previousSha256, originalReview.artifactSha256);
    assert.notEqual(revisedReview.artifactSha256, originalReview.artifactSha256);
    assert.deepEqual(await Promise.all(originalPaths.map(path => readFile(path))), originalBytes);
    const revisedReviewLedger = await readFile(manifest.review.ledgerPath), priorReviewLedger = immutable.at(-1)!;
    assert.deepEqual(revisedReviewLedger.subarray(0, priorReviewLedger.length), priorReviewLedger, "Review history prefix remains exact");
    const revisionEvents = revisedReviewLedger.subarray(priorReviewLedger.length).toString("utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(revisionEvents.map(event => [event.key, event.action.type]),
      [["task-revision:1:review", "revise"], ["task-revision:1:verify", "verify"]]);
    assert.equal(revisionEvents[0].action.fromSha256, originalReview.artifactSha256);
    assert.equal(revisionEvents[0].action.artifact.sha256, adoption.artifactSha256);
    assert.equal(revisionEvents[0].action.sameObjective, true);
    assert.deepEqual(revisionEvents[0].action.feedbackIds, adoption.feedback.map((entry: any) => entry.id));
    assert.equal(revisionEvents[0].action.artifact.objectiveId, draft.runId);
    assert.equal(revisionEvents[1].action.artifactSha256, adoption.artifactSha256);
    assert.equal(revisionEvents[1].action.outcome, "passed");
    const revisedLedger = await readFile(join(registration.config.outputDir, "run.jsonl"));
    assert.deepEqual(revisedLedger.subarray(0, originalTaskLedger.length), originalTaskLedger, "Task history prefix remains exact");
    assert.equal((await get(endpoint + "/model-correction?requestId=" + requestId)).status, "failed", "historical failed correction remains observable");
    assert.deepEqual(await captureVersionedGitResult(f.repo), sourceRepo, "registered source repo remains untouched");
    assert.equal((await workerState()).workerTurns, 3);
    assert.equal((await workerState()).nextTurn, 4, "one planner and exactly three worker turns across the same saved provider state");
    await record("fresh-revision-published-unaccepted", { revisedTask, revisedReview, published, wire: await server.messages() });
    success = true;
  } catch (error) {
    await record("failed", { error: String(error), output: server?.output(), providerState: await workerState().catch(() => null) }); throw error;
  } finally {
    socket?.terminate(); await server?.stop();
    if (success) {
      // Validate the resolved generated fixture before recursive cleanup.
      const temporaryRoot = await realpath(tmpdir());
      if (await realpath(f.root) !== resolve(f.root) || (await lstat(f.root)).isSymbolicLink() || !f.root.startsWith(temporaryRoot + sep)) {
        await f.close(true); throw Error("Fixture cleanup path changed; retained: " + f.root);
      }
    }
    await f.close(!success);
    if (!success) t.diagnostic("Retained ordinary correction fixture: " + f.root);
  }
});

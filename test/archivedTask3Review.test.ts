import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { backupSavedStorage, restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { withReadOnlyArchive, type ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { readArchivedTask3Review, readRestoredTask3Review } from "../src/server/orchestration/archivedTask3Review.ts";
import { readArchivedTask3Workflow } from "../src/server/orchestration/archivedTask3Workflow.ts";
import type { ArchivedTaskProofReader } from "../src/server/orchestration/archivedTaskProofs.ts";
import { LocalArchiveOrigin } from "../src/server/orchestration/storageArchiveOrigin.ts";
import { createStorageArchiveOriginHttp } from "../src/server/orchestration/storageArchiveOriginHttp.ts";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "../src/server/orchestration/taskModelBinding.ts";
import { processTreeExitEvidencePath, type SignedProcessTreeIdentity } from "../src/server/master/windowsProcessTree.ts";
import { recordTask3NativeProgress, recordTask3NativeResult, task3WorkflowOriginBytes, task3WorkflowOriginIntentBytes, Task3WorkflowJournal } from "../src/server/orchestration/task3WorkflowJournal.ts";
import type { TypedTaskExecutionConfig } from "../src/server/orchestration/typedTaskExecutionConfig.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, type SchedulerEvent } from "../src/server/orchestration/scheduler.ts";
import { Task3StepScheduler } from "../src/server/orchestration/task3StepScheduling.ts";
import { task3ScheduledWork } from "../src/server/orchestration/task3SchedulerWork.ts";
import { task3WorkflowOrder } from "../src/server/orchestration/task3Workflow.ts";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import type { Task3ArchiveFollowUp } from "../src/shared/task3Planning.ts";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
test("archived workflow directory IDs retain every bit and rounded legacy IDs stay held", async () => {
  const run = resolve("archive-identity-fixture"), root = join(run, "workflow"), key = Buffer.alloc(32);
  const config = { configSha256: "a".repeat(64) } as TypedTaskExecutionConfig;
  const proofs = {} as ArchivedTaskProofReader;
  const identity = { dev: "7", ino: "9007199254740993" };
  const checkedIdentity = Error("stop after the archive identity is checked");
  const files = new Map([
    [join(run, "workflow-intent.json"), task3WorkflowOriginIntentBytes(root, config)],
    [join(run, "workflow-origin.json"), task3WorkflowOriginBytes(root, config, identity, key)],
    [join(root, "server-signing-key"), key],
  ]);
  const snapshot = {
    async stat(path: string) {
      const bytes = files.get(path);
      return bytes ? { kind: "file", size: bytes.length, sha256: sha(bytes) } : null;
    },
    async readFile(path: string) { assert.ok(files.has(path)); return files.get(path)!; },
    async assertOriginalDirectoryIdentity(path: string, value: typeof identity) {
      assert.equal(path, root);
      assert.deepEqual(value, identity);
      throw checkedIdentity;
    },
  } as ReadOnlyArchive;
  await assert.rejects(readArchivedTask3Workflow(snapshot, run, config, proofs), error => error === checkedIdentity);
  files.set(join(run, "workflow-origin.json"), task3WorkflowOriginBytes(root, config, { dev: 7, ino: Number(identity.ino) }, key));
  assert.deepEqual(await readArchivedTask3Workflow(snapshot, run, config, proofs),
    { status: "held_workflow", reason: "original_workflow_identity_unavailable", terminals: [] });
});

test("Task3 reviews can be authenticated at a different archive path without granting live operations",
  { skip: process.platform !== "win32", timeout: 480_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("archive-indexed");
  try {
    const { id, config } = f, root = dirname(config.snapshot), workflow = join(root, "workflow");
    await f.brain.stop();
    const setupRoot = f.configuration.setup.root, schedulerPath = join(setupRoot, "scheduler.jsonl");
    const inventory = new RuntimeJournalInventory({ root: join(setupRoot, "task-state", "master-conversations"), turnRoot: f.turnRoot, schedulerPath });
    const shared = new FileScheduler(schedulerPath, { journal: inventory.schedulerJournal() });
    await shared.ensureSubscriptionConfiguration();
    let admission = new Task3StepScheduler(f.authority, shared);
    const journal = await Task3WorkflowJournal.open(workflow, config, true);
    assert.ok(journal);
    const evidenceRoot = join(root, "archive-job-fixture");
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const job: SignedProcessTreeIdentity = { schema: "negi-windows-job/2", id: randomUUID(), rootPid: 11, supervisorPid: 22,
      helperSha256: "a".repeat(64), publicKey: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
    const exitPath = processTreeExitEvidencePath(evidenceRoot, job);
    const order = task3WorkflowOrder(config);
    for (const [index, step] of order.entries()) {
      const slot = await admission.acquire(config, step.id);
      assert.ok(slot);
      const claim = await journal.claim();
      assert.ok(claim);
      const { request } = claim;
      await slot.assertRequest(request);
      const result = { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request),
        profileHash: request.binding.profile.hash, status: "completed", threadId: "archive-synthetic-thread", turnId: request.stepId,
        outputs: request.role.outputs.map(name => ({ name, text: request.stepId })), usage: null } as const;
      if (index !== 0) { await claim.finish(result); await slot.finish(); continue; }
      await recordTask3NativeProgress(claim.pending, "process-bound", json({ identity: job, evidenceRoot, rootProofSha256: "b".repeat(64) }));
      await recordTask3NativeProgress(claim.pending, "turn-requesting", "c".repeat(64));
      await recordTask3NativeProgress(claim.pending, "turn-acknowledged", hash([result.threadId, result.turnId]));
      await recordTask3NativeResult(claim.pending, result);
      await mkdir(evidenceRoot);
      const exitReceipt = Buffer.from(JSON.stringify({ ...job, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() }));
      await writeFile(exitPath, JSON.stringify({ schema: "negi-windows-job-exit/1", receipt: exitReceipt.toString("base64"),
        signature: sign("RSA-SHA256", exitReceipt, keys.privateKey).toString("base64") }));
      const candidate = await journal.recoveryPreview(request.stepId);
      assert.ok(candidate);
      await slot.unknown();
      await assert.rejects(admission.close(), /unresolved shared Task3 claim/);
      admission = new Task3StepScheduler(f.authority, shared);
      await admission.reconcile(id, candidate, () => {});
    }
    await admission.close();
    await mkdir(config.outputDir, { recursive: true });
    const path = "docs/result.txt", delta = [{ path, before: null, after: { sha256: sha(Buffer.from("archived fixture\n")) } }];
    const preview = [{ path, before: null, after: "archived fixture\n" }];
    const checks = [{ requirement: "fixture fixed check", passed: true }];
    const reviewBytes = Buffer.from(json({ schema: "negi-task3-checkout-review/1", configSha256: config.configSha256,
      outcome: "passed", delta, preview }));
    const verificationBytes = Buffer.from(json({ runId: config.runId, baseSha: config.assignment.baseSha,
      mechanicalChecksPassed: true, changedPaths: [path], checks }));
    assert.equal(await journal.beginCheckoutVerification(hash(delta)), "verification.json");
    const write = async (name: string, bytes: Buffer) => {
      const target = join(config.outputDir, name);
      await writeFile(target, bytes, { flag: "wx" });
      return target + "#sha256=" + sha(bytes);
    };
    const resultRef = await write("checkout-review.json", reviewBytes);
    const verificationRef = await write("verification.json", verificationBytes);
    await journal.finishCheckoutVerification(hash(delta), resultRef, verificationRef);
    await journal.acceptCheckoutResult(sha(reviewBytes), async () => {});
    const intent = JSON.parse(await readFile(join(root, "checkout-verification-intent.json"), "utf8"));
    const view = await journal.status();
    // A reservation survives without its terminal proof in a stopped backup.
    await mkdir(join(f.authority.registrations.root, "target-applications", config.runId, id), { recursive: true });
    await f.tasks.close();
    const backup = await backupSavedStorage(f.configuration.setup.root, join(f.root, "task3-backup"));
    const restored = await restoreBackupArchive(backup.path, backup.sha256, join(f.root, "task3-restored"));
    assert.notEqual(restored.setupRoot, f.configuration.setup.root);
    const saved = await readRestoredTask3Review(restored.path, backup.sha256, id);
    assert.equal(saved.mode, "archive_only");
    assert.equal(saved.registration, "signed");
    assert.equal(saved.configSha256, config.configSha256);
    assert.deepEqual(saved.review, { sha256: sha(reviewBytes), recordedVerification: "passed", acceptanceRecorded: true,
      files: preview, checks });
    assert.deepEqual(saved.execution, { status: "verified_workflow_journal", phase: "awaiting-verification",
      terminalSha256: intent.terminalSha256, steps: view.steps.map(({ id, status }) => ({ id, status })) });
    assert.equal(saved.planner.status, "authenticated_planner_origin");
    assert.deepEqual(saved.planner.plan?.steps, f.proposal.task.implementationPlan);
    assert.equal(saved.planner.plan?.title, f.proposal.task.title);
    assert.deepEqual(saved.unchecked, ["application_undo"]);
    assert.deepEqual(saved.sharedSlots, { status: "authenticated_shared_slots", reasons: [],
      steps: order.map(step => ({ id: step.id, state: "released" })) });
    assert.deepEqual(saved.applicationHistory, { status: "held_application_history",
      entries: [{ operationId: id, application: "held", undo: "not_requested", reasons: ["held_missing_application_intent"] }],
      missingChecks: ["held_missing_application_intent"] });
    assert.equal(saved.canExecute || saved.canAccept || saved.canApply || saved.canRollback, false);
    await assert.rejects(readRestoredTask3Review(restored.path, "0".repeat(64), id));
    await withReadOnlyArchive(restored.path, backup.sha256, async snapshot => {
      await assert.rejects(readArchivedTask3Review({ ...snapshot, async readFile(logicalPath, limit) {
        const bytes = await snapshot.readFile(logicalPath, limit);
        if (logicalPath === join(root, "execution.json")) return Buffer.concat([bytes, Buffer.from(" ")]);
        return bytes;
      } }, id), /config differs/);
      const missingConversation = await readArchivedTask3Review({ ...snapshot,
        readConversation: async () => ({ status: "missing", conversation: null, head: null }) }, id);
      assert.deepEqual(missingConversation.planner, { status: "held_planner_origin", reason: "missing", plan: saved.planner.plan });
      assert.ok(missingConversation.unchecked.includes("planner_provenance"));
      await assert.rejects(readArchivedTask3Review({ ...snapshot, async readFile(path, limit) {
        const bytes = await snapshot.readFile(path, limit);
        return path === join(f.proofs.root, "task-planner-" + id + ".json") ? Buffer.concat([bytes, Buffer.from(" ")]) : bytes;
      } }, id), /planner receipt bytes changed/);
      const held = await readArchivedTask3Review({ ...snapshot, assertOriginalDirectoryIdentity: undefined }, id);
      assert.deepEqual(held.execution, { status: "held_workflow", reason: "original_workflow_identity_unavailable" });
      assert.ok(held.unchecked.includes("workflow_terminal"));
      const missingExit = await readArchivedTask3Review({ ...snapshot,
        stat: path => path === exitPath ? Promise.resolve(null) : snapshot.stat(path) }, id);
      assert.deepEqual(missingExit.execution, { status: "held_workflow", reason: "original_job_exit_unavailable" });
      assert.ok(missingExit.sharedSlots.reasons?.includes("workflow_terminal_unavailable"));
      const originalRuntime = await snapshot.readRuntime!();
      const rewriteRuntime = (mutate: (events: SchedulerEvent[]) => SchedulerEvent[]) => ({
        ...snapshot, async readRuntime() {
          const events = originalRuntime.bytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
          const bytes = Buffer.from(mutate(events).map(event => JSON.stringify(event)).join("\n") + "\n");
          return { ...originalRuntime, bytes, schedulerBytes: bytes.length, schedulerSha256: sha(bytes) };
        },
      });
      const lastWorkId = task3ScheduledWork(config, order.at(-1)!.id).id;
      const retained = await readArchivedTask3Review(rewriteRuntime(events => events.map(event =>
        event.action.type === "settle" && event.action.workId === lastWorkId ? {
          ...event, key: "task3-unknown-" + lastWorkId, action: { type: "unknown", workId: lastWorkId, reason: "fixture unknown result" },
        } : event)), id);
      assert.equal(retained.sharedSlots.status, "authenticated_shared_slots");
      assert.deepEqual(retained.sharedSlots.steps.map(step => step.state), ["released", "released", "retained"]);
      await assert.rejects(readArchivedTask3Review(rewriteRuntime(events => events.map(event =>
        event.action.type === "settle" && event.action.workId === lastWorkId ?
          { ...event, action: { ...event.action, evidenceRef: "fixture:foreign-terminal" } } : event)), id),
      /shared settlement differs from workflow evidence/);
      await assert.rejects(readArchivedTask3Review({ ...snapshot, async readFile(path, limit) {
        return path === exitPath ? Buffer.from("{}") : snapshot.readFile(path, limit);
      } }, id), /archived workflow Job exit differs/);
      await assert.rejects(readArchivedTask3Review({ ...snapshot, async readFile(logicalPath, limit) {
        if (logicalPath === join(root, "checkout-verification-intent.json"))
          return Buffer.from(json({ ...intent, terminalSha256: "0".repeat(64) }));
        return snapshot.readFile(logicalPath, limit);
      } }, id), /review terminal workflow differs/);
    });
    const cli = await promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), resolve("scripts/negi-backup.mjs"),
      "task3", restored.path, backup.sha256, id], { windowsHide: true, maxBuffer: 300_000 });
    assert.deepEqual(JSON.parse(cli.stdout), saved);
    const targetRepo = join(f.root, "new-task3-repo");
    await promisify(execFile)("git", ["clone", "--local", "--no-hardlinks", f.repo, targetRepo], { windowsHide: true });
    const setup = await LocalProjectSetup.open(join(f.root, "fresh-task3-setup"), [targetRepo]);
    const priorProject = (await f.configuration.current())!.projects[0]!.preview.settings;
    const proposed = await setup.preview({ ...priorProject, repository: targetRepo });
    await setup.save(proposed.settings, proposed.hash, randomUUID());
    const origin = new LocalArchiveOrigin(await LocalProjectConfiguration.open(setup), {
      archivePath: restored.path, archiveSha256: backup.sha256,
    });
    await assert.rejects(origin.task3(id), /origin not linked/);
    const link = await origin.preview();
    await origin.apply(link.decision);
    const handler = createStorageArchiveOriginHttp(origin, { token: "task3-archive-fixture" });
    const requestId = randomUUID(); let received: Task3ArchiveFollowUp | undefined;
    const planning = createTask3PlanningHttp({
      catalog: async () => ({ available: true, unavailableReason: null, projects: [] }), status: async () => null,
      async submit(_body, proof) {
        received = proof;
        return { requestId, projectId: saved.projectId, phase: "received", text: "", draftIds: [], executionStarted: false, noAutomaticRetry: true };
      },
    }, { token: "task3-archive-fixture" }, undefined, undefined, pin => origin.task3FollowUp(pin));
    const server = createServer((req, res) => void (async () => {
      const url = new URL(req.url!, "http://localhost");
      if (!await handler(req, res, url) && !await planning(req, res, url)) { res.writeHead(404); res.end(); }
    })().catch(error => res.destroy(error)));
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    try {
      const base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
      const response = await fetch(base + "/api/storage/archive/task3?id=" + id, { headers: { Cookie: "ebi_auth=task3-archive-fixture" } });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), saved);
      const pin = { taskId: id, reviewSha256: saved.review!.sha256, archiveSha256: backup.sha256 };
      const context = await origin.task3FollowUp(pin);
      assert.equal(context.targetHead, saved.baseCommit);
      assert.match(context.prefix, /docs\/result\.txt/);
      assert.doesNotMatch(context.prefix, /archived fixture/);
      const headers = { Cookie: "ebi_auth=task3-archive-fixture", Origin: base, "Content-Type": "application/json",
        "X-Negi-Follow-Up": [id, pin.reviewSha256, backup.sha256, context.targetConfigurationSha256].join(":") };
      const opened = await fetch(base + `/planning?fromTask=${id}&review=${pin.reviewSha256}&archive=${backup.sha256}`, { headers });
      assert.equal(opened.status, 200); assert.match(await opened.text(), /\/storage\/archive\?id=/);
      assert.equal(received, undefined);
      const body = JSON.stringify({ requestId, projectId: saved.projectId, selectionId: "a".repeat(64), text: context.prefix + "次の文書を確認してください。" });
      const sent = await fetch(base + "/api/planning/requests", { method: "POST", headers, body });
      assert.equal(sent.status, 202);
      assert.deepEqual(received, { ...pin, targetConfigurationSha256: context.targetConfigurationSha256, targetHead: saved.baseCommit });
    } finally { const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed; }
    assert.deepEqual(await readFile(join(config.outputDir, "checkout-review.json")), reviewBytes);
  } finally { await f.close(); }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, schedulerCapacityUsage, type SchedulerAction } from "../src/server/orchestration/scheduler.ts";
import { Task3StepScheduler } from "../src/server/orchestration/task3StepScheduling.ts";
import { existingTask3SchedulerHistory } from "../src/server/orchestration/task3AuthoringStartup.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { Task3WorkflowService, type Task3WorkflowRuntime } from "../src/server/orchestration/task3WorkflowService.ts";
import { Task3WorkflowJournal } from "../src/server/orchestration/task3WorkflowJournal.ts";
import { task3ScheduledWork, task3SchedulerEvent, isTask3ScheduledWork } from "../src/server/orchestration/task3SchedulerWork.ts";
import { task3StepIdentity, task3WorkflowOrder, type Task3StepOutcome, type Task3StepRequest } from "../src/server/orchestration/task3Workflow.ts";
import { canonicalTaskBindingHash as hash } from "../src/server/orchestration/taskModelBinding.ts";
import { withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";

async function missing(path: string) { await assert.rejects(lstat(path), e => (e as NodeJS.ErrnoException).code === "ENOENT"); }
function result(request: Task3StepRequest, status: Task3StepOutcome["status"] = "completed"): Task3StepOutcome {
  return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request), profileHash: request.binding.profile.hash,
    status, threadId: "synthetic-shared-thread", turnId: request.stepId, outputs: request.role.outputs.map(name => ({ name, text: name })), usage: null };
}
async function shared(f: Awaited<ReturnType<typeof registeredTask3WorkflowFixture>>) {
  // Adopt the existing Task fixture's shared scheduler. Keep the independent
  // planner's original provenance store unchanged and readable.
  await f.brain.stop(); await f.tasks.close();
  const schedulerPath = join(f.root, "scheduler.jsonl"), root = join(f.root, "task-state", "master-conversations"),
    turnRoot = join(f.root, "task-state", "master-turns");
  await mkdir(join(root, "masters", "master"), { recursive: true }); await mkdir(turnRoot);
  await writeFile(join(root, "signing-key.json"), JSON.stringify({ schemaVersion: "negi-master-conversation-key/1", key: randomBytes(32).toString("hex") }) + "\n");
  await withMasterStorageGuard(root, async () => {});
  const inventory = new RuntimeJournalInventory({ root, turnRoot, schedulerPath });
  const preview = await inventory.previewBaseline();
  await inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 });
  const scheduler = new FileScheduler(schedulerPath, { journal: inventory.schedulerJournal() });
  await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 1, planners: 1, workers: 1 });
  return { scheduler, inventory };
}
function event(action: SchedulerAction) { return { key: randomUUID(), at: new Date().toISOString(), action }; }

test("registered three-role workflow waits without a step claim, shares the existing Task ledger with a resident planner, and releases only signed terminal slots", { timeout: 600_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("startup-history"), { scheduler, inventory } = await shared(f);
  const existingReader = scheduler.usingJournal(inventory.schedulerJournal());
  const admission = new Task3StepScheduler(f.authority, scheduler), requests: Task3StepRequest[] = [];
  const runtime: Task3WorkflowRuntime = { assertSupported: async () => {}, execute: async request => {
    const state = (await admission.scheduler.read()).state!, work = task3ScheduledWork(f.config, request.stepId);
    assert.equal(state.entries.find(row => row.work.id === work.id)?.status, "running");
    assert.equal(schedulerCapacityUsage(state).global, 1); assert.equal(schedulerCapacityUsage(state).workers, 1);
    if (requests.length === 0) {
      const before = await readFile(scheduler.path);
      await assert.rejects(admission.scheduler.append(task3SchedulerEvent(work, "fabricated-unsigned-terminal", new Date().toISOString(),
        { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture:unsigned-output", actualCostUsd: null })));
      assert.deepEqual(await readFile(scheduler.path), before);
    }
    requests.push(request); return result(request);
  }, close: async () => {} };
  const service = new Task3WorkflowService(f.authority, runtime, () => {}, admission);
  try {
    const initial = await readFile(scheduler.path);
    assert.equal((await service.status(f.id)).phase, "ready"); assert.deepEqual(await readFile(scheduler.path), initial);
    await missing(join(f.authority.root, "shared-scheduler-intent.json"));
    const planner = { id: "resident-capacity-blocker", parentId: null, dependencies: [], role: "astra" as const,
      checkout: f.repo, checkoutMode: "read" as const, resources: [], reserveUsd: 0 };
    await scheduler.append(event({ type: "submit", work: planner })); await scheduler.claim(planner.id, "resident-blocker-claim");
    const held = await service.run(f.id); assert.equal(held.phase, "waiting-for-capacity"); assert.equal(requests.length, 0);
    assert.equal((await scheduler.read()).state?.entries.length, (await existingReader.read()).state?.entries.length);
    const first = task3WorkflowOrder(f.config)[0]!, firstWork = task3ScheduledWork(f.config, first.id);
    assert.equal((await admission.scheduler.read()).state!.entries.find(row => row.work.id === firstWork.id)?.status, "queued");
    await missing(join(f.authority.root, "runs", f.id, "workflow-claim-" + task3StepIdentity(f.config, first.id, "claim") + ".json"));
    const queuedBytes = await readFile(scheduler.path); assert.equal((await service.status(f.id)).phase, "waiting-for-capacity");
    assert.deepEqual(await readFile(scheduler.path), queuedBytes);
    await scheduler.append(event({ type: "settle", workId: planner.id, outcome: "verified", evidenceRef: "fixture:original-resident-terminal", actualCostUsd: null }));
    const done = await service.run(f.id); assert.equal(done.phase, "awaiting-verification");
    assert.equal(done.humanAccepted, false); assert.equal(done.verificationAccepted, false); assert.equal(requests.length, 3);
    assert.equal(requests[0]!.effectiveFilesystem, "read-only"); assert.equal(requests[1]!.effectiveFilesystem, "workspace-write");
    assert.equal(requests[2]!.binding.profile.model, "fixture-task3-model-next");
    const completedEvidence = Task3WorkflowJournal.prototype.completedEvidence;
    let terminalSnapshots = 0;
    Task3WorkflowJournal.prototype.completedEvidence = function () {
      terminalSnapshots++;
      return completedEvidence.call(this);
    };
    let state: NonNullable<Awaited<ReturnType<FileScheduler["read"]>>["state"]>;
    try { state = (await admission.scheduler.read()).state!; }
    finally { Task3WorkflowJournal.prototype.completedEvidence = completedEvidence; }
    assert.equal(terminalSnapshots, 2, "one opening and one independent closing for all three signed terminals");
    const typed = state.entries.filter(row => isTask3ScheduledWork(row.work));
    assert.equal(typed.length, 3); assert.ok(typed.every(row => row.status === "verified" && row.evidenceRef?.includes("outcome-")));
    assert.equal(schedulerCapacityUsage(state).global, 0); assert.equal((await inventory.audit()).state, "clean");
    assert.equal(f.config.schedulerPath, join(f.authority.root, "scheduler3.jsonl")); await missing(f.config.schedulerPath);
    const replayAdmission = new Task3StepScheduler(f.authority, scheduler), replay = new Task3WorkflowService(f.authority,
      { ...runtime, execute: async () => assert.fail("a completed workflow must not resend") }, () => {}, replayAdmission);
    const terminalBytes = await readFile(scheduler.path);
    try { assert.equal((await replay.run(f.id)).phase, "awaiting-verification"); assert.deepEqual(await readFile(scheduler.path), terminalBytes); }
    finally { await replay.close(); }
    const sourceRoot = join(f.root, "state", "conversations"), context = { turnRoot: f.turnRoot, schedulerPath: scheduler.path };
    const stage = new MasterConversationInventory({ root: sourceRoot, masterId: "negi-master", recoveryContext: context });
    const migration = await stage.previewLegacyMigration();
    await stage.migrateLegacy({ decisionId: randomUUID(), expectedProofSha256: migration.proofSha256 });
    const participants = await existingTask3SchedulerHistory(f.configuration, { ...context, root: sourceRoot });
    const reopenedReader = new FileScheduler(scheduler.path, { ...participants, journal: inventory.schedulerJournal() });
    const reopened = await reopenedReader.read();
    assert.deepEqual(reopened.state?.entries.filter(row => isTask3ScheduledWork(row.work)), typed);
    assert.deepEqual(await readFile(scheduler.path), terminalBytes);
    assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { try { await service.close(); } finally { await f.close(); } }
});

test("unknown scheduled step retains native indexed capacity across fresh objects and rejects fabricated terminal or missing original binding", { timeout: 600_000 }, async () => {
  const f = await registeredTask3WorkflowFixture(), { scheduler, inventory } = await shared(f);
  const admission = new Task3StepScheduler(f.authority, scheduler); let dispatched = 0;
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, execute: async () => {
    dispatched++; throw Error("synthetic provider result unknown");
  }, close: async () => {} }, () => {}, admission);
  try {
    await assert.rejects(service.run(f.id), /synthetic provider result unknown/); assert.equal(dispatched, 1);
    const work = task3ScheduledWork(f.config, f.config.assignment.workflow.steps[0]!.id), state = (await admission.scheduler.read()).state!;
    assert.equal(state.entries.find(row => row.work.id === work.id)?.status, "needs_reconciliation");
    assert.equal(schedulerCapacityUsage(state).global, 1); assert.equal((await inventory.audit()).state, "clean");
    const bytes = await readFile(scheduler.path), reopened = new Task3StepScheduler(f.authority, scheduler);
    const reader = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, execute: async () => assert.fail("do not resend"), close: async () => {} }, () => {}, reopened);
    try {
      assert.equal((await reader.run(f.id)).phase, "needs-reconciliation"); assert.deepEqual(await readFile(scheduler.path), bytes);
      await assert.rejects(reopened.scheduler.append(task3SchedulerEvent(work, "fabricated-finish", new Date().toISOString(),
        { type: "reconcile", workId: work.id, outcome: "verified", evidenceRef: "fixture:invented-terminal", actualCostUsd: null })));
      assert.deepEqual(await readFile(scheduler.path), bytes);
    } finally { await assert.rejects(reader.close()); }
    const journal = await Task3WorkflowJournal.open(join(f.authority.root, "runs", f.id, "workflow"), f.config, false); assert.ok(journal);
    const retained = await journal.status();
    const origin = join(f.authority.root, "shared-scheduler-origin.json"), original = await readFile(origin); await unlink(origin);
    const missingBinding = new Task3StepScheduler(f.authority, scheduler);
    try { await assert.rejects(missingBinding.status(f.config, retained), /partial shared scheduler binding/); }
    finally { await writeFile(origin, original); await assert.rejects(missingBinding.close()); }
    assert.deepEqual(await readFile(scheduler.path), bytes); assert.equal(dispatched, 1);
  } finally { await assert.rejects(service.close()); await f.close(); }
});

test("closing a scheduled workflow drains the admitted step and its signed interrupted result before releasing capacity", { timeout: 600_000 }, async () => {
  const f = await registeredTask3WorkflowFixture(), { scheduler } = await shared(f), admission = new Task3StepScheduler(f.authority, scheduler);
  let entered!: () => void, adapterClosed = false;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, execute: async (request, signal) => {
    entered();
    if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return result(request, "interrupted");
  }, close: async () => { adapterClosed = true; } }, () => {}, admission);
  try {
    const job = service.run(f.id); await Promise.race([started, job.then(() => assert.fail("workflow ended before entering the admitted step"))]); await service.close();
    assert.equal((await job).phase, "interrupted"); assert.equal(adapterClosed, true);
    const state = (await admission.scheduler.read()).state!, work = task3ScheduledWork(f.config, f.config.assignment.workflow.steps[0]!.id);
    assert.equal(state.entries.find(row => row.work.id === work.id)?.status, "failed"); assert.equal(schedulerCapacityUsage(state).global, 0);
    assert.throws(() => service.run(f.id), /closed/); assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { try { await service.close(); } finally { await f.close(); } }
});

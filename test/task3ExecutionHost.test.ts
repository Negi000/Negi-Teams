import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";
import { Task3ExecutionHost, projectExecutionStage, type Task3ExecutionView } from "../src/server/orchestration/task3ExecutionHost.ts";
import type { Task3ExecutionAuthority } from "../src/server/orchestration/task3ExecutionAuthority.ts";
import type { ManagedSubscriptionTaskAccount, SubscriptionStatus } from "../src/server/orchestration/codexSubscription.ts";
import { FileScheduler, schedulerCapacityUsage } from "../src/server/orchestration/scheduler.ts";
import { Task3StepScheduler } from "../src/server/orchestration/task3StepScheduling.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "../src/server/orchestration/taskModelBinding.ts";
import { recordTask3NativeProgress, recordTask3NativeResult, Task3WorkflowJournal } from "../src/server/orchestration/task3WorkflowJournal.ts";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { task3SharedSchedulerFixture } from "./helpers/task3SharedSchedulerFixture.ts";
import { readTask3FollowUp, readTask3ReviewEvidence } from "../src/server/orchestration/task3CheckoutVerification.ts";

test("stopping before account acquisition prevents dispatch and rejects a prior attempt's stop request", async () => {
  const id = randomUUID(), configSha256 = "a".repeat(64);
  const otherId = randomUUID(), liveSetting = process.env.NEGI_TASK3_LIVE_OUTPUT;
  const account: ManagedSubscriptionTaskAccount = { schema: "negi-managed-subscription-task-account/1" };
  let proceed: () => void = () => {};
  let available = true, accountReady = true, configured = false, transferred = false;
  const host = new Task3ExecutionHost({} as Task3ExecutionAuthority, () => ({
    assertStartConfigured() {
      if (!configured) throw Error("missing journal");
    },
    readStatus: async requestId => ({ phase: "ready", runId: "task-" + requestId, configSha256, steps: [],
      executionAccepted: false, verificationAccepted: false, humanAccepted: false }),
    acquire: async () => assert.fail("stopped attempt acquired a slot"),
    status: async () => assert.fail("stopped attempt opened a workflow"),
    reconcile: async () => assert.fail("stopped attempt reconciled a workflow"),
    close: async () => {},
  }), {
    status: (): SubscriptionStatus => ({ phase: "ready", account: "chatgpt", plan: null, models: [], login: null, smoke: null,
      message: null, taskExecutionEnabled: false, selectedAccount: { ready: accountReady, selectionRef: "fixture" } }),
    async withSelectedAccount(operation) {
      await new Promise<void>(resolve => { proceed = resolve; });
      return operation(account, new AbortController().signal);
    },
  }, () => available, () => assert.fail("stopped attempt allocated a runtime"),()=>transferred);
  const release = async () => {
    proceed();
    await setTimeout(0);
    const view = await host.status(id);
    assert.equal(view.phase, "ready");
    assert.equal(view.liveStage, undefined);
    assert.equal(view.elapsedSeconds, undefined);
  };
  try {
    available = false;
    assert.equal(host.readyForOfficialApproval,false);
    assert.equal((await host.status(id)).startHold, "host-held");
    await assert.rejects(host.start(id, configSha256));
    available = true;
    accountReady = false;
    assert.equal(host.readyForOfficialApproval,false);
    assert.equal((await host.status(id)).startHold, "connection-unavailable");
    await assert.rejects(host.start(id, configSha256));
    accountReady = true;
    assert.equal(host.readyForOfficialApproval,true);
    assert.equal((await host.status(id)).canStart, true);
    delete process.env.NEGI_TASK3_LIVE_OUTPUT;
    assert.deepEqual(host.liveOutput(id), { id, status: "disabled" });
    process.env.NEGI_TASK3_LIVE_OUTPUT = "1";
    assert.deepEqual(host.liveOutput(id), { id, status: "inactive" });
    let approvals=0;
    await assert.rejects(host.start(id, configSha256, () => { approvals++; }), /missing journal/);
    assert.equal(approvals, 0);
    assert.equal(host.currentOperation(), null);
    configured = true;
    transferred=true;
    assert.equal((await host.status(id)).canStart,false);
    await assert.rejects(host.start(id,configSha256));
    transferred=false;
    const transfer=()=>host.handoffPacket({pin:{draftId:id,config:configSha256}} as any,"c".repeat(64));
    await assert.rejects(transfer(),/no confirmed task boundary/);
    const paused=await host.start(id,configSha256,()=>{ approvals++; });
    assert.equal(host.readyForOfficialApproval,false);
    assert.throws(()=>host.pause(id,configSha256));
    assert.equal(host.pause(id,paused.stopSha256!).pausing,true);
    await assert.rejects(transfer(),/no confirmed task boundary/);
    assert.equal((await host.status(id)).canStart,false);
    await assert.rejects(host.start(id,configSha256,()=>{ approvals++; }));
    assert.equal(approvals,1);
    await release();
    await assert.rejects(host.start(id,configSha256,()=>{throw Error("expired");}), /expired/);
    const first = await host.start(id, configSha256);
    assert.throws(()=>host.pause(id,paused.stopSha256!));
    assert.equal(first.phase, "running"); assert.ok(first.stopSha256);
    assert.equal(first.elapsedSeconds, 0);
    const other = await host.status(otherId);
    assert.equal(other.startHold, "execution-busy");
    assert.equal(other.canStart, false);
    await setTimeout(1050);
    assert.ok((await host.status(id)).elapsedSeconds! >= 1);
    assert.match(first.stopObservationId!, /^[a-f0-9]{64}$/);
    assert.notEqual(first.stopObservationId, first.stopSha256);
    assert.equal(first.liveStage?.phase, "checking-account");
    assert.ok(Number.isFinite(Date.parse(first.liveStage!.at)));
    assert.deepEqual((await host.status(id)).liveStage, first.liveStage);
    assert.equal((await host.status(id)).stopObservationId, first.stopObservationId);
    assert.deepEqual(host.liveOutput(id), { id, status: "waiting" });
    assert.deepEqual(host.liveOutput(otherId), { id: otherId, status: "inactive" });
    assert.throws(() => host.stop(randomUUID(), first.stopSha256!));
    assert.throws(() => host.stop(id, configSha256));
    assert.throws(() => host.stop(id, first.stopObservationId!));
    assert.equal(host.stop(id, first.stopSha256).phase, "stopping");
    const stopping = await host.status(id);
    assert.equal(stopping.phase, "stopping"); assert.equal(stopping.stopSha256, undefined);
    assert.equal(stopping.stopObservationId, undefined);
    assert.equal(stopping.liveStage?.phase, "draining-runtime");
    assert.ok(stopping.elapsedSeconds! >= 1);
    await assert.rejects(host.start(id, configSha256));
    await release();

    const second = await host.start(id, configSha256);
    assert.ok(second.stopSha256);
    assert.notEqual(second.stopObservationId, first.stopObservationId);
    assert.throws(() => host.stop(id, first.stopSha256!));
    assert.equal(host.stop(id, second.stopSha256).phase, "stopping");
    await release();
  } finally {
    if (liveSetting === undefined) delete process.env.NEGI_TASK3_LIVE_OUTPUT;
    else process.env.NEGI_TASK3_LIVE_OUTPUT = liveSetting;
    proceed(); await host.close();
  }
});

test("normal Task3 host starts once, verifies, and applies or restores the accepted result", { timeout: 600_000 }, async t => {
  const reviewedText = "Reviewed result\n" + "large text\n".repeat(4_000);
  const fixture = await registeredTask3WorkflowFixture("native-startup");
  const git = (...args: string[]) => execFileSync("git", args, {cwd:fixture.repo, encoding:"utf8",stdio:"pipe"}).trim();
  if (process.platform === "win32") {
    git("config", "user.name", "Synthetic Task");
    git("config", "user.email", "task@example.invalid");
  }
  const { scheduler, inventory } = await task3SharedSchedulerFixture(fixture);
  const readPeer = new FileScheduler(scheduler.path, { task3Source: scheduler, journal: inventory.schedulerJournal() });
  let borrowed = false, launches = 0, released = 0, finish!: () => void;
  let applicationPending = false;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const account: ManagedSubscriptionTaskAccount = { schema: "negi-managed-subscription-task-account/1" };
  const host = new Task3ExecutionHost(fixture.authority, () => new Task3StepScheduler(fixture.authority, scheduler), {
    status: (): SubscriptionStatus => ({ phase: borrowed ? "running" : "ready", account: "chatgpt", plan: null, models: [],
      login: null, smoke: null, message: null, taskExecutionEnabled: false, selectedAccount: { ready: true, selectionRef: "fixture" } }),
    async withSelectedAccount(operation) {
      assert.equal(borrowed, false);
      borrowed = true;
      try { return await operation(account, new AbortController().signal); }
      finally { borrowed = false; released++; }
    },
  }, () => true, worktrees => ({
    assertSupported: async () => {},
    async execute(request) {
      assert.equal(borrowed, true);
      launches++;
      await gate;
      await worktrees.prepare(fixture.id);
      await writeFile(join(fixture.config.checkout, "docs", "result.txt"), reviewedText, { flag: "wx" });
      return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: canonicalTaskBindingHash(request),
        profileHash: request.binding.profile.hash, status: "completed", threadId: "fixture", turnId: request.stepId,
        outputs: request.role.outputs.map(name => ({ name, text: name })), usage: null };
    },
    async close() { assert.equal(borrowed, true); },
  }));
  try {
    assert.equal((await host.status(fixture.id)).canStart, true);
    const before = await host.activity(fixture.id);
    assert.equal(before.configSha256, fixture.config.configSha256);
    assert.ok(before.steps.length > 0 && before.steps.every(step => step.status === "waiting" && step.events.length === 0));
    for (const step of before.steps) {
      const planned = fixture.config.assignment.workflow.steps.find(row => row.id === step.id)!;
      const approved = fixture.config.assignment.roles.find(row => row.definition.id === planned.role.id)!;
      assert.deepEqual(step.approved, { role: approved.definition.title, model: approved.binding.profile.model, filesystem: approved.definition.access });
    }
    assert.equal(before.selected, null);
    await assert.rejects(host.activity(fixture.id, "foreign"), /step not approved/);
    await assert.rejects(host.start(fixture.id, "0".repeat(64)));
    assert.equal(launches, 0);
    const results = await Promise.allSettled([
      host.start(fixture.id, fixture.config.configSha256), host.start(fixture.id, fixture.config.configSha256),
    ]);
    assert.equal(results.filter(value => value.status === "fulfilled").length, 1);
    assert.equal((await host.status(fixture.id)).phase, "running");
    finish();
    for (let poll = 0; borrowed && poll < 1_000; poll++) await setTimeout(100);
    assert.equal(borrowed, false);
    assert.equal(launches, 1);
    assert.equal(released, 1);
    assert.equal((await host.status(fixture.id)).phase, "awaiting-verification");
    const firstStep = before.steps[0]!.id;
    const activity = await host.activity(fixture.id, firstStep);
    assert.deepEqual(activity.steps[0]?.events.map(event => event.kind), ["claimed", "completed"]);
    assert.deepEqual(activity.steps.map(step => step.approved), before.steps.map(step => step.approved));
    assert.ok(activity.selected?.stepId === firstStep && activity.selected.outputs?.length);
    await assert.rejects(host.start(fixture.id, fixture.config.configSha256));
    const state = (await readPeer.read()).state!;
    assert.equal(schedulerCapacityUsage(state).global, 0);
    assert.ok(state.entries.some(entry => entry.status === "verified" && entry.evidenceRef?.includes("outcome-")));
    assert.equal((await host.verify(fixture.id, fixture.config.configSha256)).phase, "verifying");
    await assert.rejects(host.verify(fixture.id, fixture.config.configSha256));
    let result = await host.status(fixture.id);
    for (let poll = 0; result.phase === "verifying" && poll < 1_000; poll++) {
      await setTimeout(100);
      result = await host.status(fixture.id);
    }
    assert.equal(result.phase, "review");
    assert.deepEqual(result.review?.files, [{ path: "docs/result.txt", beforeExists: false, afterExists: true, before: null, after: reviewedText }]);
    assert.ok(result.review?.canAccept && result.review.checks.every(check => check.passed));
    const token = "task3-execution-review-fixture";
    const handler = createTask3AuthoringHttp({} as NonNullable<Parameters<typeof createTask3AuthoringHttp>[0]>, { token }, host);
    const recoveryHost = new Task3ExecutionHost(fixture.authority, () => new Task3StepScheduler(fixture.authority, scheduler), null, () => true);
    const recoveryHandler = createTask3AuthoringHttp({} as NonNullable<Parameters<typeof createTask3AuthoringHttp>[0]>, { token }, recoveryHost);
    t.after(() => recoveryHost.close());
    const server = createServer((req, res) => {
      const url = new URL(req.url!, "http://127.0.0.1");
      void (url.pathname.includes("/application-recovery-") ? recoveryHandler : handler)(req, res, url);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
    const getReview = (action = "execution") => fetch(`http://127.0.0.1:${address.port}/api/task-plans/v3/${fixture.id}/${action}`, { headers: { Cookie: "ebi_auth=" + token } });
    const recover = (action: "preview" | "confirm", body: Record<string, string>) => fetch(
      `http://127.0.0.1:${address.port}/api/task-plans/v3/${fixture.id}/application-recovery-${action}`,
      { method: "POST", headers: { Cookie: "ebi_auth=" + token, Origin: `http://127.0.0.1:${address.port}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const recoverPublication = async (kind: "application" | "undo") => {
      const response = await recover("preview", { kind, expectedHash: fixture.config.configSha256 });
      assert.equal(response.status, 200);
      const preview = await response.json();
      assert.equal(preview.configSha256, fixture.config.configSha256);
      assert.equal(preview.entry.operationId, fixture.id);
      assert.equal(preview.entry.kind, kind);
      assert.equal(preview.entry.status, "recoverable");
      assert.equal(preview.entry.canRecover, true);
      assert.match(preview.entry.previewSha256, /^[a-f0-9]{64}$/);
      assert.equal((await recover("confirm", { kind, mode: "native", expectedHash: preview.entry.previewSha256 })).status, 409);
      assert.equal((await recover("confirm", { kind, mode: "publication", expectedHash: "0".repeat(64) })).status, 409);
      const confirmed = await recover("confirm", { kind, mode: "publication", expectedHash: preview.entry.previewSha256 });
      assert.equal(confirmed.status, 200);
      const result = await confirmed.json();
      assert.equal(result.readOnly, true);
      assert.equal((await recover("confirm", { kind, mode: "publication", expectedHash: preview.entry.previewSha256 })).status, 409);
      return result;
    };
    const downloadTrial = async () => {
      const response = await getReview("trial-evidence");
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-disposition"), `attachment; filename="negi-task3-trial-${fixture.id}.json"`);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await response.text();
      for (const privateText of [fixture.repo, "docs/result.txt", "Reviewed result", token]) assert.ok(!body.includes(privateText));
      return JSON.parse(body);
    };
    const artifact = join(fixture.config.outputDir, "checkout-review.json"), original = await readFile(artifact);
    assert.equal(JSON.parse(original.toString()).preview[0].after, null, "original bounded artifact remains unchanged");
    assert.equal((await readTask3ReviewEvidence(fixture.authority, fixture.id)).files[0]?.after, reviewedText);
    assert.deepEqual(await readFile(artifact), original, "expanded text must not replace signed evidence");
    const status = Task3WorkflowJournal.prototype.status, evidence = Task3WorkflowJournal.prototype.readCheckoutEvidence;
    let openedStatusJournal: Task3WorkflowJournal | undefined;
    Task3WorkflowJournal.prototype.status = function () { openedStatusJournal = this; return status.call(this); };
    Task3WorkflowJournal.prototype.readCheckoutEvidence = function (hash) {
      assert.equal(this, openedStatusJournal, "the HTTP status must reuse the journal opened for workflow status");
      return evidence.call(this, hash);
    };
    try {
      const response = await getReview();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), result);
      const trial = await downloadTrial();
      assert.equal(trial.schema, "negi-task3-trial-evidence/1");
      assert.equal(trial.taskId, fixture.id);
      assert.equal(trial.projectId, fixture.config.assignment.projectId);
      assert.equal(trial.baseCommit, fixture.config.assignment.baseSha);
      assert.equal(trial.configSha256, fixture.config.configSha256);
      assert.equal(trial.reviewSha256, result.review.reviewSha256);
      assert.equal(trial.changedFileCount, 1);
      assert.deepEqual(trial.verification, { sha256: result.review.record.verificationSha256, outcome: "passed",
        recordedAt: result.review.record.verifiedAt, totalChecks: result.review.checks.length, passedChecks: result.review.checks.length });
      assert.equal(trial.reviewAcceptanceRecordedAt, null);
      assert.equal(trial.application, null);
      assert.deepEqual(trial.pilot, { workClassification: "unclassified", ownerAcceptance: "unconfirmed" });
      try {
        await writeFile(artifact, Buffer.concat([original, Buffer.from(" ")]));
        const changed = await getReview(); assert.equal(changed.status, 409);
        assert.deepEqual(await changed.json(), { error: "元のTaskと実行状態を照合してください。" });
        const changedTrial = await getReview("trial-evidence");
        assert.equal(changedTrial.status, 409);
        assert.equal(changedTrial.headers.get("content-disposition"), null);
      } finally { await writeFile(artifact, original); }
    } finally {
      Task3WorkflowJournal.prototype.status = status; Task3WorkflowJournal.prototype.readCheckoutEvidence = evidence;
    }
    const resultPath = join(fixture.config.checkout, "docs", "result.txt"), reviewSha256 = result.review.reviewSha256;
    await assert.rejects(host.accept(fixture.id, "0".repeat(64)));
    await assert.rejects(host.previewApplication(fixture.id, reviewSha256));
    await writeFile(resultPath, "changed after review\n");
    const historical = await host.status(fixture.id);
    assert.equal(historical.phase, "review"); assert.equal(historical.review?.canAccept, false);
    assert.equal(historical.review?.reviewSha256, reviewSha256); assert.equal(historical.review?.files[0]?.after, null);
    assert.match((await readTask3FollowUp(fixture.authority, fixture.id, reviewSha256)).prefix, /元のTask3/);
    assert.equal((await readTask3ReviewEvidence(fixture.authority, fixture.id)).files[0]?.after, null);
    await assert.rejects(host.accept(fixture.id, reviewSha256), /worktree changed since verification|checkout acceptance unavailable/);
    await writeFile(resultPath, reviewedText);
    const read = fixture.authority.withRegisteredWorktreeRead.bind(fixture.authority);
    let inspections = 0;
    fixture.authority.withRegisteredWorktreeRead = (id, inspect) => {
      inspections++;
      return read(id, inspect);
    };
    const accepting = performance.now();
    const accepted = await host.accept(fixture.id, reviewSha256);
    t.diagnostic("T3 accept ms " + Math.round(performance.now()-accepting));
    assert.equal(accepted.phase, "accepted");
    assert.equal(accepted.review?.files[0].after, reviewedText);
    assert.equal(inspections, 2, "one claimed read and one closing read");
    const board = () => host.projectStage(fixture.id,fixture.config.configSha256);
    assert.equal(board(),"accepted");
    assert.equal((await host.status(fixture.id)).phase, "accepted");
    const acceptedTrial = await downloadTrial();
    assert.ok(Date.parse(acceptedTrial.reviewAcceptanceRecordedAt) >= Date.parse(acceptedTrial.verification.recordedAt));
    assert.equal(acceptedTrial.application, null);
    assert.equal(acceptedTrial.pilot.ownerAcceptance, "unconfirmed");
    inspections = 0;
    const previewing = performance.now();
    const preview = await host.previewApplication(fixture.id, reviewSha256);
    t.diagnostic("T3 preview ms " + Math.round(performance.now()-previewing));
    assert.equal(inspections, 3, "claim plus opening and closing source checks for separate Git storage");
    fixture.authority.withRegisteredWorktreeRead = read;
    assert.equal(preview.head, fixture.config.assignment.baseSha);
    assert.equal(preview.reviewSha256, reviewSha256);
    assert.deepEqual(preview.files, [{ path: "docs/result.txt", operation: "add" }]);
    const targetPath = join(fixture.repo, "docs", "result.txt");
    await assert.rejects(lstat(targetPath), { code: "ENOENT" });
    await writeFile(targetPath, "unrelated destination work\n", { flag: "wx" });
    await assert.rejects(host.previewApplication(fixture.id, reviewSha256), /反映先/);
    if (process.platform === "win32") {
      await assert.rejects(host.apply(fixture.id, preview.previewSha256), /反映先/);
      assert.equal(await readFile(targetPath, "utf8"), "unrelated destination work\n");
      await unlink(targetPath);
      const fresh = await host.previewApplication(fixture.id, reviewSha256);
      await assert.rejects(host.apply(fixture.id, "0".repeat(64)), /application confirmation changed/);
      applicationPending = true;
      const proofs = fixture.authority.registrations, createApplicationReceipt = proofs.createTaskApplicationReceipt;
      proofs.createTaskApplicationReceipt = async function (input, receiptId) {
        if (input.action === "released" && input.operationId === fixture.id) throw Error("fixture lost application publication");
        return createApplicationReceipt.call(this, input, receiptId);
      };
      try {
        const applying = performance.now();
        const held = await host.apply(fixture.id, fresh.previewSha256);
        t.diagnostic("T3 apply with release held ms " + Math.round(performance.now()-applying));
        assert.equal(held.application?.application.status, "held");
        assert.equal(board(),"uncertain");
        assert.equal(held.canRecoverApplication, true);
      } finally { proofs.createTaskApplicationReceipt = createApplicationReceipt; }
      const appliedBefore = await lstat(targetPath, { bigint: true });
      const applied = await recoverPublication("application");
      assert.equal((await lstat(targetPath, { bigint: true })).ino, appliedBefore.ino);
      assert.equal(applied.application?.application.status, "applied", applied.application?.application.note);
      assert.equal(recoveryHost.projectStage(fixture.id,fixture.config.configSha256),"applied");
      const cold = new Task3ExecutionHost(fixture.authority, () => assert.fail("unexpected scheduler access"), null, () => true);
      const restoredStage = () => cold.projectStage(fixture.id, fixture.config.configSha256);
      try {
        assert.equal(restoredStage(), "checking");
        for (let i = 0; i < 200 && restoredStage() === "checking"; i++) await setTimeout(50);
        assert.equal(restoredStage(), "applied");
      } finally { await cold.close(); }
      const appliedTrial = await downloadTrial();
      assert.equal(board(),"applied");
      assert.deepEqual(appliedTrial.application, { operationId: fixture.id, status: "applied", holdReason: null, undoStatus: "not_requested" });
      assert.equal(await readFile(targetPath, "utf8"), reviewedText);
      await assert.rejects(host.apply(fixture.id, fresh.previewSha256));
      const pin = {taskId: randomUUID(), draftId: fixture.id, config: fixture.config.configSha256, assertCurrent: () => {}};
      await assert.rejects(host.publishLocal(pin, "publication", "0".repeat(64)));
      const plan = await host.publishLocal(pin, "publication", reviewSha256);
      assert.equal(plan.status, "commit_ready");
      assert.ok("previewSha256" in plan && plan.previewSha256);
      const commit = await host.publishLocal(pin, "commit", plan.previewSha256);
      assert.equal(commit.status, "committed");
      assert.equal(git("show", commit.branch + ":docs/result.txt"), reviewedText.trim());
      assert.equal(git("rev-parse", "HEAD"), preview.head);
      assert.equal(git("diff", "--cached", "--name-only"), "");
      assert.deepEqual(await host.publishLocal(pin, "publication", reviewSha256), commit);
      const undo = await host.previewUndo(fixture.id, reviewSha256);
      assert.ok(undo.canRollback && undo.previewSha256, undo.note);
      assert.deepEqual(undo.files, [{ path: "docs/result.txt", action: "remove_added_file" }]);
      const createUndoReceipt = proofs.createTaskApplicationUndoReceipt;
      proofs.createTaskApplicationUndoReceipt = async function (input, receiptId) {
        if (input.action === "released" && input.operationId === fixture.id) throw Error("fixture lost undo publication");
        return createUndoReceipt.call(this, input, receiptId);
      };
      try {
        const held = await host.undo(fixture.id, undo.previewSha256);
        assert.equal(held.application?.undo.status, "held");
        assert.equal(held.canRecoverApplication, true);
      } finally { proofs.createTaskApplicationUndoReceipt = createUndoReceipt; }
      await assert.rejects(lstat(targetPath), { code: "ENOENT" });
      const restored = await recoverPublication("undo");
      assert.equal(restored.application?.undo.status, "rolled_back", restored.application?.undo.note);
      await assert.rejects(host.publishLocal(pin, "publication", reviewSha256));
      assert.equal(git("show", commit.branch + ":docs/result.txt"), reviewedText.trim());
      await assert.rejects(lstat(targetPath), { code: "ENOENT" });
      assert.equal((await host.status(fixture.id)).application?.undo.status, "rolled_back");
      assert.equal(board(),"rolled-back");
      const restoredTrial = await downloadTrial();
      assert.deepEqual(restoredTrial.application, { ...appliedTrial.application, undoStatus: "rolled_back" });
      await assert.rejects(host.undo(fixture.id, undo.previewSha256));
      applicationPending = false;
    }
    assert.equal(launches, 1);
  } finally {
    finish();
    try { await host.close(); } finally {
      if (applicationPending) {
        await fixture.brain.stop();
        await fixture.tasks.close();
        console.log("Preserved Task3 application fixture:", fixture.root);
      } else await fixture.close();
    }
  }
});

test("normal Task3 host recovers a retained native result without borrowing the account or resending", { skip: process.platform !== "win32", timeout: 600_000 }, async () => {
  const fixture = await registeredTask3WorkflowFixture("native-startup");
  const { scheduler } = await task3SharedSchedulerFixture(fixture);
  const admission = () => new Task3StepScheduler(fixture.authority, scheduler);
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const identity = { schema: "negi-windows-job/2", id: randomUUID(), rootPid: 11, supervisorPid: 22, helperSha256: "2".repeat(64),
    publicKey: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  const evidenceRoot = join(fixture.root, "recover-evidence"); await mkdir(evidenceRoot);
  let borrowed = false, starts = 0;
  const account: ManagedSubscriptionTaskAccount = { schema: "negi-managed-subscription-task-account/1" };
  const status = (): SubscriptionStatus => ({ phase: borrowed ? "running" : "ready", account: "chatgpt", plan: null, models: [],
    login: null, smoke: null, message: null, taskExecutionEnabled: false, selectedAccount: { ready: true, selectionRef: "fixture" } });
  const host = new Task3ExecutionHost(fixture.authority, admission, {
    status, async withSelectedAccount(operation) {
      borrowed = true;
      try { return await operation(account, new AbortController().signal); }
      finally { borrowed = false; }
    },
  }, () => true, worktrees => ({
    assertSupported: async () => {}, close: async () => {},
    async execute(request, _signal, dispatch) {
      starts++;
      await worktrees.prepare(fixture.id);
      await writeFile(join(fixture.config.checkout, "docs", "result.txt"), "Recovered result\n", { flag: "wx" });
      const threadId = "original-thread", turnId = "original-turn";
      await recordTask3NativeProgress(dispatch.pending, "process-bound", canonicalTaskBindingJson({ identity, evidenceRoot, rootProofSha256: "3".repeat(64) }));
      await recordTask3NativeProgress(dispatch.pending, "turn-requesting", "4".repeat(64));
      await recordTask3NativeProgress(dispatch.pending, "turn-acknowledged", canonicalTaskBindingHash([threadId, turnId]));
      await recordTask3NativeResult(dispatch.pending, { schema: "negi-task3-step-outcome/1", claimId: request.claimId,
        requestSha256: canonicalTaskBindingHash(request), profileHash: request.binding.profile.hash, status: "completed", threadId, turnId,
        outputs: request.role.outputs.map(name => ({ name, text: "original result" })), usage: null });
      throw Error("simulated interruption after durable result");
    },
  }));
  const reopened = new Task3ExecutionHost(fixture.authority, admission, {
    status, withSelectedAccount: async () => assert.fail("recovery must not borrow the account"),
  }, () => true, () => assert.fail("recovery must not launch a worker"));
  try {
    await host.start(fixture.id, fixture.config.configSha256);
    for (let poll = 0; borrowed && poll < 2_000; poll++) await setTimeout(100);
    assert.equal(borrowed, false);
    await assert.rejects(host.close(), /drain unconfirmed/);
    const held = await reopened.status(fixture.id);
    assert.equal(held.phase, "needs-reconciliation");
    const stepId = fixture.config.assignment.workflow.steps[0]!.id;
    assert.deepEqual(held.recovery, { status: "result-unavailable", stepId });
    assert.equal(held.nativeProgress?.phase, "result-observed");
    assert.equal(held.recoverySha256, undefined, "a retained result without original exit proof remains held");
    assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).global, 1);
    const bytes = Buffer.from(JSON.stringify({ ...identity, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() }));
    await writeFile(join(evidenceRoot, `job-exit-${identity.id}.json`), JSON.stringify({ schema: "negi-windows-job-exit/1",
      receipt: bytes.toString("base64"), signature: sign("RSA-SHA256", bytes, keys.privateKey).toString("base64") }));
    const preview = await reopened.status(fixture.id);
    assert.ok(preview.recoverySha256);
    assert.deepEqual(preview.recovery, { status: "result-ready", stepId });
    await assert.rejects(reopened.reconcile(fixture.id, "0".repeat(64)), /recovery unavailable/);
    const partial = admission(); let boundaries = 0;
    try {
      await assert.rejects(partial.reconcile(fixture.id, preview.recoverySha256, () => {
        if (++boundaries === 2) throw Error("interrupted between recovery and terminal publication");
      }), /interrupted between recovery/);
    } finally { await assert.rejects(partial.close()); }
    assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).global, 1);
    assert.equal((await reopened.status(fixture.id)).recoverySha256, preview.recoverySha256);

    const recovered = await reopened.reconcile(fixture.id, preview.recoverySha256);
    assert.equal(recovered.phase, "awaiting-verification"); assert.equal(recovered.canVerify, true);
    assert.equal(recovered.recovery, undefined);
    assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).global, 0);
    assert.equal(starts, 1);
    await assert.rejects(reopened.reconcile(fixture.id, preview.recoverySha256));
    await reopened.verify(fixture.id, fixture.config.configSha256);
    let review = await reopened.status(fixture.id);
    for (let poll = 0; review.phase === "verifying" && poll < 1_000; poll++) {
      await setTimeout(100); review = await reopened.status(fixture.id);
    }
    assert.equal(review.phase, "review");
    assert.equal(review.review?.files[0]?.after, "Recovered result\n");
  } finally { await Promise.allSettled([host.close(), reopened.close()]); await fixture.close(); }
});

test("an unindexed scheduler cannot start a registered Task3 step", async () => {
  const shared = new FileScheduler(join(process.cwd(), "unopened-scheduler.jsonl"));
  const admission = new Task3StepScheduler({} as Task3ExecutionAuthority, shared);
  try { assert.throws(() => admission.assertStartConfigured(), /indexed scheduler journal/); }
  finally { await admission.close(); }
});

test("the board distinguishes review, acceptance, application and undo, without implying publication", () => {
  const id = randomUUID(), configSha256 = "a".repeat(64);
  const view: Task3ExecutionView = {schema:"negi-task3-execution-view/1",id,configSha256,canStart:false,phase:"accepted"};
  assert.equal(projectExecutionStage({...view,phase:"awaiting-verification"}),"review");
  assert.equal(projectExecutionStage({...view,phase:"review"}),"verified");
  assert.equal(projectExecutionStage({...view,phase:"ready",resumable:true}),"paused");
  assert.equal(projectExecutionStage(view),"accepted");
  view.application = {schema:"negi-task-application-action-state/1",runId:"task-"+id,configSha256,operationId:id,
    application:{status:"applied",note:"",holdReason:null},undo:{status:"not_requested",note:""},canInspectUndo:false};
  assert.equal(projectExecutionStage(view),"applied");
  assert.equal(projectExecutionStage({...view,id:randomUUID()}),"uncertain");
  view.application.undo.status="held";
  assert.equal(projectExecutionStage(view),"uncertain");
  view.application.undo.status="rolled_back";
  assert.equal(projectExecutionStage(view),"rolled-back");
  view.application.undo.status="not_requested";
  view.application.application.status="rolled_back";
  assert.equal(projectExecutionStage(view),"rolled-back");
});

test("the board restores a visible registration once, then follows fresh observations without polling storage",async t=>{
  const id=randomUUID(),configSha256="2".repeat(64);
  let reads=0, fail=false;
  const host=new Task3ExecutionHost({} as Task3ExecutionAuthority,()=>({
    assertStartConfigured(){},
    async readStatus(){
      if(fail)throw Error("unavailable");
      return {phase:++reads===1?"ready":"failed",runId:"task-"+id,configSha256,steps:[],
        executionAccepted:false,verificationAccepted:false,humanAccepted:false};
    },
    acquire:async()=>assert.fail(),status:async()=>assert.fail(),reconcile:async()=>assert.fail(),close:async()=>{}
  }),null,()=>true);
  t.after(()=>host.close());
  const stage=()=>host.projectStage(id,configSha256);
  for(let i=0;i<50;i++)assert.equal(stage(),"checking");
  assert.equal(reads,0);
  await setTimeout(0);
  for(let i=0;i<50;i++)assert.equal(stage(),"registered");
  assert.equal(host.projectStage(id,"a".repeat(64)),"uncertain");
  await setTimeout(0);
  assert.equal(reads,1);
  await host.status(id);
  assert.equal(reads,2);
  assert.equal(stage(),"uncertain");
  fail=true;
  await assert.rejects(host.status(id));
  assert.equal(stage(),"uncertain");
});

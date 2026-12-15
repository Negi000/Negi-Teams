import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { VersionedTaskService } from "../src/server/orchestration/versionedTaskService.ts";
import { TaskModelCorrectionActions } from "../src/server/orchestration/taskModelCorrectionActions.ts";
import { versionedTaskModelCorrection } from "../src/server/orchestration/versionedTaskModelCorrection.ts";
import { correctionPhaseId } from "../src/server/orchestration/versionedTaskCorrectionEvidence.ts";
import { createCorrectionDispatchDiagnostic, persistCorrectionDispatchDiagnostic, readCorrectionDispatchDiagnostic } from "../src/server/orchestration/taskCorrectionDispatchDiagnostic.ts";
import { originalTaskCorrectionFixture } from "./helpers/originalTaskCorrectionFixture.ts";
import { RuntimeModelGenerations } from "../src/server/orchestration/runtimeModelGenerations.ts";
import { EXECUTION_SCHEDULING_HELD_NOTE } from "../src/server/orchestration/executionScheduling.ts";
import type { VersionedTaskRunnerOptions } from "../src/server/orchestration/versionedTaskRunner.ts";

const windows = { skip: process.platform !== "win32", timeout: 600_000 };
type Fixture = Awaited<ReturnType<typeof originalTaskCorrectionFixture>>;
async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean, timeout = 300_000): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) { const value = await read(); if (done(value)) return value;
    assert(Date.now() < deadline, "owned fixture observation timed out"); await new Promise(resolve => setTimeout(resolve, 100)); }
}
function scope(f: Fixture) { return { outputDir: f.config.outputDir, runId: f.config.runId, configSha256: f.runner.configSha256, bindingHash: f.config.binding.hash }; }
function launch(calls: string[]): NonNullable<VersionedTaskRunnerOptions["launch"]> {
  return async () => {
    calls.push("launch");
    const tree = { schema: "negi-windows-job/1" as const, id: randomUUID(), rootPid: process.pid, supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
    return { pid: process.pid, treeIdentity: tree, client: {
      initialize: async () => { calls.push("initialize"); throw Error("owned synthetic initialisation refuses before account/model"); },
    } as never, stop: async () => ({ code: 0, signal: null, error: null, stderrBytes: 0,
      treeReceipt: { ...tree, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() } }) };
  };
}
function source(f: Fixture, runner = f.runner) { return { runner, title: f.title, reviews: f.reviews, revisionReader: f.revisionReader }; }
async function capacity(scheduler: FileScheduler, workers: number) {
  await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 1, planners: 1, workers });
}
async function externalCapacity(path: string, workers: number) {
  const source = `const {FileScheduler}=await import(process.argv[1]);await new FileScheduler(process.argv[2],{versionedTasks:true}).ensureSubscriptionConfiguration({maxConcurrent:1,planners:1,workers:Number(process.argv[3])});`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source,
    new URL("../src/server/orchestration/scheduler.ts", import.meta.url).href, path, String(workers)],
    { cwd: process.cwd(), env: process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let error = ""; child.stdout.resume(); child.stderr.on("data", data => { error += data; });
  await new Promise<void>((resolve, reject) => { child.on("error", reject); child.on("exit", (code, signal) => code === 0 && signal === null ? resolve() : reject(Error(`owned capacity writer ${code}/${signal}: ${error}`))); });
}
async function noStart(f: Fixture, id: string) {
  assert.equal(await f.task.proofs.readTaskExecutionReceiptById(correctionPhaseId(id, "start")), null);
  await assert.rejects(lstat(join(f.config.outputDir, "model-corrections", id, "execution")), { code: "ENOENT" });
}

test("diagnostic records are bounded, context-bound hints and repeated waits preserve the saved record", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "negi-correction-diag-v33-")), requestId = randomUUID();
  const binding = { outputDir, runId: "owned-diagnostic", configSha256: "a".repeat(64), bindingHash: "b".repeat(64) };
  await mkdir(join(outputDir, "model-corrections", requestId), { recursive: true });
  const value = createCorrectionDispatchDiagnostic(binding, requestId, { disposition: "waiting_scheduler", stage: "queue_preflight", claimInvoked: false, providerStarted: false });
  assert.equal(Object.isFrozen(value), true, "created diagnostic is an immutable snapshot");
  const callerScope = { ...binding }, callerValue = { ...value }, originalAt = callerValue.at;
  const saving = persistCorrectionDispatchDiagnostic(callerScope, callerValue);
  callerScope.bindingHash = "c".repeat(64); callerValue.at = new Date(Date.now() + 1000).toISOString();
  const saved = await saving;
  assert.equal(saved.at, originalAt, "persist snapshots caller-owned value before its first await");
  assert.equal(saved.bindingHash, binding.bindingHash, "persist snapshots caller-owned scope before its first await");
  assert.equal(Object.isFrozen(saved), true, "persist returns an immutable snapshot");
  const duplicate = await persistCorrectionDispatchDiagnostic(binding, createCorrectionDispatchDiagnostic(binding, requestId,
    { disposition: "waiting_scheduler", stage: "queue_preflight", claimInvoked: false, providerStarted: false }));
  assert.deepEqual(duplicate, saved); assert.equal(Object.isFrozen(duplicate), true);
  const readBack = await readCorrectionDispatchDiagnostic(binding, requestId);
  assert.deepEqual(readBack, saved); assert.equal(Object.isFrozen(readBack), true, "read returns an immutable snapshot");
  const dir = join(outputDir, "model-corrections", requestId, "dispatch-diagnostics");
  assert.equal((await readdir(dir)).length, 1);
  assert.equal(await readCorrectionDispatchDiagnostic({ ...binding, bindingHash: "c".repeat(64) }, requestId), null);
  await writeFile(join(dir, `${saved.id}.json`), JSON.stringify({ ...saved, rawError: "private marker must not be projected" }));
  assert.equal(await readCorrectionDispatchDiagnostic(binding, requestId), null);
  assert.equal(await readCorrectionDispatchDiagnostic(binding, "../outside"), null);
  // Retain this owned data fixture; no process/account/provider authority exists.
});

test("queued service correction wakes on external process capacity changes once, then close and restart require explicit resume", windows, async () => {
  const f = await originalTaskCorrectionFixture(), calls: string[] = [];
  const peer = new FileScheduler(f.config.schedulerPath, { versionedTasks: true });
  await capacity(peer, 0);
  let service = await VersionedTaskService.open(f.serviceRoot, f.scheduler, { ...f.participant, launch: launch(calls) }, () => {}, () => {});
  try {
    const preview = await service.modelCorrectionPreview(f.config.runId), id = randomUUID();
    await service.startModelCorrection(f.config.runId, id, preview.sourceSha256);
    await until(() => readCorrectionDispatchDiagnostic(scope(f), id), value => value?.disposition === "waiting_scheduler");
    assert.deepEqual(calls, []); await noStart(f, id);
    for (let index = 0; index < 3; index++) await service.modelCorrectionState(f.config.runId, id);
    assert.deepEqual(calls, [], "GET does not turn a waiting correction into a dispatch");
    await externalCapacity(f.config.schedulerPath, 1);
    await until(async () => (await f.scheduler.read()).state?.entries.find(row => row.work.id === `correction-${id}`)?.status, status => status === "failed");
    const view = await until(() => service.modelCorrectionState(f.config.runId, id), value => value?.status === "failed");
    assert.deepEqual(calls, ["launch", "initialize"]); assert.equal(view?.status, "failed"); assert.equal(view?.modelTurnStarted, false);

    await capacity(peer, 0);
    const nextPreview = await service.modelCorrectionPreview(f.config.runId), next = randomUUID();
    await service.startModelCorrection(f.config.runId, next, nextPreview.sourceSha256);
    await until(() => readCorrectionDispatchDiagnostic(scope(f), next), value => value?.disposition === "waiting_scheduler");
    const deferred: Array<() => void> = [];
    service.bindExecutionScheduling(operation => { deferred.push(operation); });
    await externalCapacity(f.config.schedulerPath, 1); await until(() => deferred.length, value => value > 0);
    await service.close();
    for (const operation of deferred) operation();
    await new Promise(resolve => setTimeout(resolve, 100)); await noStart(f, next);
    assert.deepEqual(calls, ["launch", "initialize"], "a deferred external wake cannot dispatch after close");
    service = await VersionedTaskService.open(f.serviceRoot, f.scheduler, { ...f.participant, launch: launch(calls) }, () => {}, () => {});
    const resumed = await service.modelCorrectionState(f.config.runId, next); assert.equal(resumed?.status, "queued"); assert.equal(resumed.canResume, true);
    assert.match(resumed.note, /再開できます/);
    await externalCapacity(f.config.schedulerPath, 2); await new Promise(resolve => setTimeout(resolve, 1300));
    await noStart(f, next); assert.deepEqual(calls, ["launch", "initialize"], "reopened queued data does not restore dispatch intent");
  } finally { await service.close(); await f.old.tasks.close(); }
});

test("active correction keeps one scheduler wake while its first claim is waiting", windows, async () => {
  const f = await originalTaskCorrectionFixture(), calls: string[] = [];
  const peer = new FileScheduler(f.config.schedulerPath, { versionedTasks: true });
  await capacity(peer, 1);
  const runner = { ...f.runner, launch: launch(calls) };
  const actions = new TaskModelCorrectionActions({ ...source(f, runner), schedule: operation => operation(), capacityReleased: () => {}, registerCurrentReview: async () => {} });
  const originalTryClaim = f.scheduler.tryClaim.bind(f.scheduler);
  let attempts = 0, firstResult: Awaited<ReturnType<FileScheduler["tryClaim"]>> | undefined,
    secondResult: Awaited<ReturnType<FileScheduler["tryClaim"]>> | undefined;
  let releaseFirst!: () => void, releaseSecond!: () => void;
  let detach = () => {};
  const releaseFirstWait = new Promise<void>(resolve => { releaseFirst = resolve; });
  const releaseSecondWait = new Promise<void>(resolve => { releaseSecond = resolve; });
  f.scheduler.tryClaim = async (workId, key) => {
    attempts++;
    if (attempts === 1) {
      await capacity(peer, 0);
      const result = await originalTryClaim(workId, key);
      detach = f.scheduler.subscribeChanges(() => actions.kick());
      firstResult = result;
      await releaseFirstWait; return result;
    }
    if (attempts === 2) {
      const result = await originalTryClaim(workId, key);
      secondResult = result;
      await releaseSecondWait; return result;
    }
    return originalTryClaim(workId, key);
  };
  try {
    const preview = await actions.preview(), id = randomUUID();
    const sourceBefore = await readFile(join(f.config.checkout, "docs/result.txt"), "utf8");
    await actions.start(id, preview.sourceSha256);
    await until(() => firstResult, result => result !== undefined);
    assert.equal(firstResult, null, "the genuine first claim observes peer capacity zero");

    await capacity(peer, 1);
    releaseFirst();
    await until(() => secondResult, result => result !== undefined);
    const firstDiagnostic = await readCorrectionDispatchDiagnostic(scope(f), id);
    assert.equal(firstDiagnostic?.disposition, "waiting_scheduler", "the first result remains a scheduler wait");
    assert.equal(secondResult?.status, "running", "the second claim actually owns the queued correction");
    assert.deepEqual(calls, [], "the second claim has not launched a provider yet");

    releaseSecond();
    await until(() => actions.busy, busy => !busy);
    assert.equal(attempts, 2, "the retained wake causes exactly one retry claim");
    assert.deepEqual(calls, ["launch", "initialize"], "one synthetic legacy initialize refusal is observed");
    assert.equal((await f.scheduler.read()).state?.entries.find(row => row.work.id === `correction-${id}`)?.status, "failed");
    assert.equal(await readFile(join(f.config.checkout, "docs/result.txt"), "utf8"), sourceBefore, "source remains unchanged");
  } finally {
    releaseFirst(); releaseSecond(); detach(); f.scheduler.tryClaim = originalTryClaim;
    await actions.close(); await f.old.tasks.close();
  }
});

test("generation release hold reaches the saved correction and requires a fresh host plus explicit resume", windows, async () => {
  const f = await originalTaskCorrectionFixture(), calls: string[] = [];
  let service = await VersionedTaskService.open(f.serviceRoot, f.scheduler, { ...f.participant, launch: launch(calls) }, () => {}, () => {});
  // Explicit synthetic configuration boundary; native lease failure/registration
  // is exercised separately in configurationAdmission.test.ts.
  const boot = { schema: "negi-project-configuration/2", version: 1, hash: "a".repeat(64), projects: [], modelRegistry: {} } as never;
  const releaseFailure = Error("owned generation release unknown");
  const generations = new RuntimeModelGenerations({ boot, coordinatorHash: "b".repeat(64), catalogs: () => [], configuration: {
    async admitWithHistory(_hash, operation) { await operation(boot, [boot]); throw releaseFailure; }
  } });
  service.bindExecutionScheduling(operation => generations.deferAfterTurn(operation));
  try {
    const before = await service.snapshot(f.config.runId);
    const preview = await service.modelCorrectionPreview(f.config.runId), id = randomUUID();
    await assert.rejects(generations.withCurrentTurn(async () => {
      await service.startModelCorrection(f.config.runId, id, preview.sourceSha256); assert.deepEqual(calls, []);
    }), error => error === releaseFailure);
    const view = await service.modelCorrectionState(f.config.runId, id);
    assert.equal(view?.status, "queued"); assert.equal(view.note, EXECUTION_SCHEDULING_HELD_NOTE); assert.equal(view.canResume, false);
    const held = await service.snapshot(f.config.runId);
    assert.equal(held.startHoldReason, EXECUTION_SCHEDULING_HELD_NOTE);
    assert.equal(held.error, before.error, "the original result integrity explanation is retained separately");
    assert.equal(held.canCorrectModel, false); assert.equal(held.canStart, false);
    const request = join(f.config.outputDir, "model-corrections", id, "request.json"), bytes = await readFile(request);
    await assert.rejects(service.resumeModelCorrection(f.config.runId, id), /再起動/);
    await externalCapacity(f.config.schedulerPath, 2); await new Promise(resolve => setTimeout(resolve, 1300));
    await noStart(f, id); assert.deepEqual(calls, []); assert.deepEqual(await readFile(request), bytes);
    service.bindExecutionScheduling(operation => operation()); await service.pump(); await noStart(f, id);
    assert.equal((await service.modelCorrectionState(f.config.runId, id))?.canResume, false, "rebinding cannot clear the old host hold");
    await service.close();
    service = await VersionedTaskService.open(f.serviceRoot, f.scheduler, { ...f.participant, launch: launch(calls) }, () => {}, () => {});
    const reopened = await service.modelCorrectionState(f.config.runId, id); assert.equal(reopened?.status, "queued"); assert.equal(reopened.canResume, true);
    await service.pump(); await noStart(f, id); assert.deepEqual(calls, []);
    await service.resumeModelCorrection(f.config.runId, id);
    await until(() => service.modelCorrectionState(f.config.runId, id), state => state?.status === "failed");
    assert.deepEqual(calls, ["launch", "initialize"]); assert.deepEqual(await readFile(request), bytes);
  } finally { await service.close(); await f.old.tasks.close(); }
});

test("generation scheduling outcomes after service close preserve the original queued request without late dispatch", windows, async () => {
  const f = await originalTaskCorrectionFixture(), calls: string[] = [];
  let service = await VersionedTaskService.open(f.serviceRoot, f.scheduler, { ...f.participant, launch: launch(calls) }, () => {}, () => {});
  const boot = { schema: "negi-project-configuration/2", version: 1, hash: "a".repeat(64), projects: [], modelRegistry: {} } as never;
  const id = randomUUID(); let release!: () => void, saved!: () => void, unknown = false;
  let released = Promise.resolve(), requestSaved = Promise.resolve();
  const failure = Error("owned closing release unknown");
  const generations = new RuntimeModelGenerations({ boot, coordinatorHash: "b".repeat(64), catalogs: () => [], configuration: {
    async admitWithHistory(_hash, operation) { const result = await operation(boot, [boot]); await released; if (unknown) throw failure; return result; }
  } });
  try {
    for (const held of [false, true]) {
      unknown = held; released = new Promise<void>(resolve => { release = resolve; }); requestSaved = new Promise<void>(resolve => { saved = resolve; });
      service.bindExecutionScheduling(operation => generations.deferAfterTurn(operation));
      const turn = generations.withCurrentTurn(async () => {
        if (!held) { const preview = await service.modelCorrectionPreview(f.config.runId); await service.startModelCorrection(f.config.runId, id, preview.sourceSha256); }
        else await service.resumeModelCorrection(f.config.runId, id);
        saved();
      });
      void turn.catch(() => {}); await requestSaved;
      const schedulerBytes = await readFile(f.config.schedulerPath), requestPath = join(f.config.outputDir, "model-corrections", id, "request.json"), requestBytes = await readFile(requestPath);
      await service.close(); release();
      if (held) await assert.rejects(turn, error => error === failure); else await turn;
      await new Promise(resolve => setImmediate(resolve)); await noStart(f, id); assert.deepEqual(calls, []);
      assert.deepEqual(await readFile(f.config.schedulerPath), schedulerBytes); assert.deepEqual(await readFile(requestPath), requestBytes);
      service = await VersionedTaskService.open(f.serviceRoot, f.scheduler, { ...f.participant, launch: launch(calls) }, () => {}, () => {});
      assert.equal((await service.modelCorrectionState(f.config.runId, id))?.status, "queued"); await noStart(f, id);
    }
  } finally { release?.(); await service.close(); await f.old.tasks.close(); }
});

test("preclaim admission failure is visible, not silently waiting, and only explicit resume retries it", windows, async () => {
  const f = await originalTaskCorrectionFixture(), calls: string[] = [];
  let blocked = true, admissions = 0;
  const runner: VersionedTaskRunnerOptions = { ...f.runner, launch: launch(calls), admitExecution: async operation => {
    admissions++; if (blocked) throw Error("private-marker-account-provider-payload"); return f.runner.admitExecution(operation);
  } };
  const actions = new TaskModelCorrectionActions({ ...source(f, runner), schedule: operation => operation(), capacityReleased: () => {}, registerCurrentReview: async () => {} });
  try {
    const preview = await actions.preview(), id = randomUUID(); await actions.start(id, preview.sourceSha256);
    await until(() => actions.busy, busy => !busy);
    const diagnostic = await readCorrectionDispatchDiagnostic(scope(f), id); assert.equal(diagnostic?.disposition, "preclaim_blocked");
    assert.equal(diagnostic.claimInvoked, false); assert.equal(diagnostic.providerStarted, false);
    assert(!JSON.stringify(diagnostic).includes("private-marker")); assert.deepEqual(calls, []); await noStart(f, id);
    const requestPath = join(f.config.outputDir, "model-corrections", id, "request.json");
    const originalRequestBytes = await readFile(requestPath), admissionsBeforeCorruptRead = admissions, callsBeforeCorruptRead = [...calls];
    try {
      await writeFile(requestPath, "{\"corrupted\":true}\n", "utf8");
      const corrupted = await actions.read(id);
      assert.equal(corrupted?.status, "needs_reconciliation"); assert.equal(corrupted?.canResume, false); assert.equal(corrupted?.canStop, false);
      assert(!corrupted?.note.includes("private-marker-account-provider-payload"));
      assert.equal(admissions, admissionsBeforeCorruptRead); assert.deepEqual(calls, callsBeforeCorruptRead);
      assert.equal((await f.scheduler.read()).state?.entries.find(row => row.work.id === `correction-${id}`)?.claimKey, null);
      await noStart(f, id);
    } finally { await writeFile(requestPath, originalRequestBytes); }
    const stopped = await actions.read(id); assert.equal(stopped?.status, "queued"); assert.match(stopped.note, /開始前.*停止/); assert.equal(stopped.canResume, true);
    const before = admissions; for (let index = 0; index < 5; index++) actions.kick();
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(admissions, before, "scheduler hints cannot revive a blocked preclaim intent");
    blocked = false; await actions.resume(id);
    await until(() => actions.busy, busy => !busy);
    assert.deepEqual(calls, ["launch", "initialize"]); assert.equal((await actions.read(id))?.status, "failed");
  } finally { await actions.close(); await f.old.tasks.close(); }
});

for (const afterCommit of [false, true]) test(`an atomic claim throw ${afterCommit ? "after" : "before"} commit preserves ambiguity and cannot be replayed`, windows, async () => {
  const f = await originalTaskCorrectionFixture(), calls: string[] = [];
  const original = f.scheduler.tryClaim.bind(f.scheduler); let invocations = 0;
  f.scheduler.tryClaim = async (workId, key) => { invocations++; if (afterCommit) await original(workId, key); throw Error("private atomic-claim error"); };
  const runner = { ...f.runner, launch: launch(calls) }, model = versionedTaskModelCorrection(source(f, runner));
  const actions = new TaskModelCorrectionActions({ ...source(f, runner), schedule: operation => operation(), capacityReleased: () => {}, registerCurrentReview: async () => {} });
  let externalWakes = 0;
  const detachExternal = await f.scheduler.subscribeExternalChanges(() => { externalWakes++; actions.kick(); });
  try {
    const preview = await actions.preview(), id = randomUUID(); await actions.start(id, preview.sourceSha256);
    await until(() => actions.busy, busy => !busy);
    assert.deepEqual(calls, []); assert.equal(invocations, 1); await noStart(f, id);
    const entry = (await f.scheduler.read()).state?.entries.find(row => row.work.id === `correction-${id}`);
    assert.equal(entry?.status, afterCommit ? "running" : "queued"); assert.equal(entry.claimKey, afterCommit ? `model-correction:${id}:claim` : null);
    const lock = join(f.config.outputDir, `model-correction-${id}.lock`); assert((await lstat(lock)).isFile());
    const diagnostic = await readCorrectionDispatchDiagnostic(scope(f), id); assert.equal(diagnostic?.disposition, "claim_unknown"); assert.equal(diagnostic.claimInvoked, true);
    assert.equal(diagnostic.providerStarted, false); assert(!JSON.stringify(diagnostic).includes("private atomic"));
    assert.equal((await model.execute(id)).status, "needs_reconciliation"); assert.equal(invocations, 1);
    for (let index = 0; index < 5; index++) actions.kick();
    await new Promise(resolve => setTimeout(resolve, 1200)); const beforeExternal = externalWakes;
    await externalCapacity(f.config.schedulerPath, 2); await until(() => externalWakes, value => value > beforeExternal);
    assert.equal(invocations, 1, "a real external-process hint cannot replay an ambiguous original claim");
    const view = await actions.read(id); assert.equal(view?.status, "needs_reconciliation"); assert.equal(view.canResume, false); assert.match(view.note, /取得結果/);
    // Even a forged benign diagnostic cannot turn a retained original attempt into authority.
    const fake = { ...createCorrectionDispatchDiagnostic(scope(f), id,
      { disposition: "waiting_scheduler", stage: "queue_preflight", claimInvoked: false, providerStarted: false }),
      at: new Date(Date.now() + 1000).toISOString() };
    await persistCorrectionDispatchDiagnostic(scope(f), fake);
    assert.equal((await model.read(id))?.status, "needs_reconciliation"); assert.equal((await model.execute(id)).status, "needs_reconciliation"); assert.equal(invocations, 1);
    await assert.rejects(actions.resume(id), /resume unavailable/);
    assert((await lstat(lock)).isFile()); assert.deepEqual(calls, []);
  } finally { detachExternal(); await actions.close(); await f.old.tasks.close(); }
  // Preserve the original ambiguous writer/claim and all owned evidence. No forced release/cleanup.
});

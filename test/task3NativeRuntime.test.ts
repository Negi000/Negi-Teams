import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdir, writeFile, readdir, copyFile, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { task3SharedSchedulerFixture } from "./helpers/task3SharedSchedulerFixture.ts";
import { Task3StepScheduler, readOriginalTask3StepClaim } from "../src/server/orchestration/task3StepScheduling.ts";
import { task3ScheduledWork } from "../src/server/orchestration/task3SchedulerWork.ts";
import { Task3WorkflowService } from "../src/server/orchestration/task3WorkflowService.ts";
import { Task3WorkflowJournal, type Task3PendingStep } from "../src/server/orchestration/task3WorkflowJournal.ts";
import { Task3WorktreeAuthority, claimPreparedTask3Worktree, releasePreparedTask3WorktreeClaim } from "../src/server/orchestration/task3WorktreeAuthority.ts";
import { openProtectedAccountReferenceAuthority } from "../src/server/orchestration/protectedAccountReference.ts";
import { openSelectedAccountSource, prepareSelectedAccountTask3Run } from "../src/server/orchestration/selectedAccountSource.ts";
import { issueTask3RuntimeLaunchContext, launchTask3NativeRuntime, Task3NativeLaunchError,
  consumeTask3NativeStartupFailure, inspectTask3NativeLaunchFailure } from "../src/server/orchestration/task3RuntimeLaunch.ts";
import { parseTask3StepOutcome, task3StepIdentity, task3StepRequest } from "../src/server/orchestration/task3Workflow.ts";
import { TASK3_RUNTIME_PROFILE, task3RuntimeLocation, task3RuntimeDescriptor, verifyTask3RuntimePackage,
  assertTask3RuntimePackageUnchanged } from "../src/server/master/task3RuntimePackage.ts";
import { TASK_RUNTIME_PROFILE } from "../src/server/master/taskRuntimePackage.ts";
import { schedulerCapacityUsage } from "../src/server/orchestration/scheduler.ts";

test("Task3 refuses copied launch/failure objects before allocating a process", async () => {
  await assert.rejects(launchTask3NativeRuntime({ schema: "negi-task3-runtime-launch-context/1" }), /original Task3 launch/);
  assert.throws(() => inspectTask3NativeLaunchFailure(new Task3NativeLaunchError()), /original native Task3 failure/);
});

test("the installed Task3 package matches its fixed provenance and enables only the scoped runtime", { skip: process.platform !== "win32" }, async () => {
  const verified = await verifyTask3RuntimePackage();
  await assertTask3RuntimePackageUnchanged(verified);
  assert.equal(TASK3_RUNTIME_PROFILE.modelTurnsEnabled, true);
  assert.equal(TASK_RUNTIME_PROFILE.modelTurnsEnabled, false);
  assert.equal(TASK3_RUNTIME_PROFILE.abi, "negi-task3-app-server/1");
  assert.equal(task3RuntimeLocation().packageRoot, "D:\\NegiTeamsRuntime\\task3-win-x64-node-read-20261108");
  assert.equal(verified.image.sha256, TASK3_RUNTIME_PROFILE.imageSha256);
  const provenance = new Set(verified.provenance.map(entry => basename(entry.path)));
  for (const required of ["native-inputs.json", "build.json", "native-smoke.json", "native-model-gate.patch",
    "native-task3-git-toolchain.patch", "git-toolchain-windows-probe.json",
    "native-task3-node-toolchain.patch", "node-toolchain-windows-probe.json",
    "native-task3-node-read.patch", "node-psec-windows-probe.json"])
    assert.ok(provenance.has(required), `missing Task3 package provenance: ${required}`);
  assert.match(task3RuntimeDescriptor([]), /tools=;account=/);
  assert.match(task3RuntimeDescriptor(["exec_command", "view_image", "write_stdin"]), /tools=exec_command,view_image,write_stdin;/);
  for (const tools of [["exec_command", "exec_command"], ["write_stdin", "exec_command"], ["unapproved"]])
    assert.throws(() => task3RuntimeDescriptor(tools), /unsupported/);
});

test("generic startup errors remain unknown and retain shared capacity", { timeout: 600_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("native-generic-unknown"), { scheduler } = await task3SharedSchedulerFixture(f);
  const admission = new Task3StepScheduler(f.authority, scheduler); let dispatches = 0;
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async () => {
    dispatches++; throw Error("synthetic startup failure with no native provenance");
  } }, () => {}, admission);
  try {
    await assert.rejects(service.run(f.id), /synthetic startup failure with no native provenance/);
    assert.equal(dispatches, 1);
    const state = (await scheduler.read()).state!, work = task3ScheduledWork(f.config, f.config.assignment.workflow.steps[0]!.id);
    assert.equal(state.entries.find(entry => entry.work.id === work.id)?.status, "needs_reconciliation");
    assert.equal(schedulerCapacityUsage(state).global, 1);
    await assert.rejects(service.close(), /unresolved/);
  } finally { await assert.rejects(service.close(), /unresolved/); await f.close(); }
});

test("original Task3 factory settles a proven empty-auth startup failure and releases its shared slot",
  { skip: process.platform !== "win32", timeout: 600_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("native-startup"), { scheduler } = await task3SharedSchedulerFixture(f);
  const worktrees = new Task3WorktreeAuthority(f.authority), worktree = await worktrees.prepare(f.id);
  const authorityRoot = join(f.root, "factory-account-authority"), sourceRoot = join(f.root, "factory-account-source");
  await mkdir(authorityRoot); await mkdir(sourceRoot); await mkdir(join(sourceRoot, "home")); await mkdir(join(sourceRoot, "runs"));
  await writeFile(join(authorityRoot, "server-signing-key"), Buffer.alloc(32, 0x63));
  const authPath = join(sourceRoot, "home", "auth.json"); await writeFile(authPath, "{}");
  const authority = await openProtectedAccountReferenceAuthority({ root: authorityRoot, secret: "synthetic-native-factory-not-an-account-token",
    excludedRoots: [sourceRoot, f.repo, f.config.checkout] });
  await writeFile(join(sourceRoot, "selection.json"), JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "native-factory-test",
    version: 1, referenceVersion: "protected-account-v1", authorityRef: authority.authorityRef, accountRef: f.profile.accountRef }) + "\n");
  const source = await openSelectedAccountSource({ root: sourceRoot, authority, excludedRoots: [authorityRoot, f.repo, f.config.checkout] });
  await assert.rejects(prepareSelectedAccountTask3Run({ ...source }), /Selected account source unavailable/);
  assert.deepEqual(await readdir(join(sourceRoot, "runs")), []);
  const admission = new Task3StepScheduler(f.authority, scheduler);
  const observed: { failure: ReturnType<typeof inspectTask3NativeLaunchFailure> | null } = { failure: null };
  const originalFailure: { error: Task3NativeLaunchError | null; pending: Task3PendingStep | null } = { error: null, pending: null };
  let dispatches = 0;
  const worktreeClaims: Array<ReturnType<typeof claimPreparedTask3Worktree>> = [];
  const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {},
    execute: async (request, _signal, dispatch) => {
      dispatches++; assert.ok(dispatch.admission);
      const claim = claimPreparedTask3Worktree(worktree);
      worktreeClaims.push(claim);
      const originalClaim = await readOriginalTask3StepClaim(dispatch.admission, f.config, request);
      assert.ok(Object.isFrozen(originalClaim));
      await assert.rejects(readOriginalTask3StepClaim({ ...dispatch.admission }, f.config, request), /original matching shared admission/);
      const context = await issueTask3RuntimeLaunchContext({ pending: dispatch.pending, admission: dispatch.admission, worktree, claim, source, authority });
      try { await launchTask3NativeRuntime(context); assert.fail("empty synthetic auth cannot establish backend identity"); }
      catch (error) {
        assert.ok(error instanceof Task3NativeLaunchError, "Expected native factory failure, observed: " + String(error)); observed.failure = inspectTask3NativeLaunchFailure(error);
        assert.deepEqual(observed.failure, { nativeSpawnAttempted: true, signedJobZeroConfirmed: true, terminationConfirmed: true,
          retainedRun: true, executionEnabled: false, stage: "identity", remoteCode: -32600 });
        originalFailure.error = error; originalFailure.pending = dispatch.pending;
        const copied = Object.assign(new Task3NativeLaunchError(), observed.failure);
        await assert.rejects(consumeTask3NativeStartupFailure(copied, dispatch.pending), /original native Task3 failure required/);
        assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).global, 1);
        await assert.rejects(launchTask3NativeRuntime(context), /closed, invalid or expired/);
        throw error;
      }
    } }, () => {}, admission);
  let terminalAuthenticated = false;
  try {
    const view = await service.run(f.id);
    assert.equal(view.phase, "failed"); assert.equal(view.steps[0]?.status, "failed");
    assert.equal(dispatches, 1); assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).global, 0);
    assert.equal(await readFile(authPath, "utf8"), "{}"); assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
    const runs = await readdir(join(sourceRoot, "runs")); assert.equal(runs.length, 1);
    const files = await readdir(join(sourceRoot, "runs", runs[0]!, "out", "evidence"));
    const receipts = files.filter(name => /^job-exit-[a-f0-9-]{36}\.json$/.test(name)); assert.equal(receipts.length, 1);
    // Preserve the actual public signed exit before the synthetic fixture closes.
    if (process.env.NEGI_TASK3_FACTORY_EVIDENCE) {
      await mkdir(process.env.NEGI_TASK3_FACTORY_EVIDENCE, { recursive: true });
      for (const name of receipts) await copyFile(join(sourceRoot, "runs", runs[0]!, "out", "evidence", name), join(process.env.NEGI_TASK3_FACTORY_EVIDENCE, name));
      await writeFile(join(process.env.NEGI_TASK3_FACTORY_EVIDENCE, "failure.json"), JSON.stringify(observed.failure));
    }
    const workflowRoot = join(f.authority.root, "runs", f.id, "workflow"), journal = await Task3WorkflowJournal.open(workflowRoot, f.config, false);
    assert.ok(journal);
    const stepId = f.config.assignment.workflow.steps[0]!.id, terminal = await journal.terminalEvidence(stepId);
    assert.ok(terminal); assert.equal(terminal.outcome.schema, "negi-task3-pre-turn-failure/1");
    assert.equal(terminal.outcome.status, "failed"); assert.deepEqual(terminal.outcome.outputs, []);
    assert.equal("threadId" in terminal.outcome, false); assert.equal("turnId" in terminal.outcome, false);
    assert.ok("termination" in terminal.outcome);
    assert.equal(terminal.outcome.termination.kind, "signed-job-zero");
    const activity = await journal.activity();
    assert.deepEqual(activity.steps.find(s=>s.id===stepId)?.startupFailure,
      {stage:terminal.outcome.stage,termination:"signed-job-zero"});
    const proofs = await HumanReviewProofStore.openExisting(workflowRoot);
    const progress = await proofs.readTaskExecutionReceiptById(task3StepIdentity(f.config, stepId, "process-bound"));
    assert.equal(progress?.receipt.action, "task3-native-progress");
    assert.equal(progress?.receipt.data.phase, "process-bound");
    assert.deepEqual(JSON.parse(String(progress?.receipt.data.detail)).identity,
      terminal.outcome.termination.kind === "signed-job-zero" ? terminal.outcome.termination.identity : null);
    assert.equal(await proofs.readTaskExecutionReceiptById(task3StepIdentity(f.config, stepId, "turn-requesting")), null);
    const receipt = await proofs.readTaskExecutionReceiptById(task3StepIdentity(f.config, stepId, "outcome"));
    assert.equal(receipt?.receipt.action, "failure");
    const outcomeBytes = await readFile(terminal.outputRef.slice(0, terminal.outputRef.lastIndexOf("#sha256=")));
    const artifactSha256 = createHash("sha256").update(outcomeBytes).digest("hex");
    assert.deepEqual(receipt?.receipt.data, { knownNoTurn: true, reasonCode: "task3-native-startup:" + artifactSha256 });
    assert.equal(artifactSha256, terminal.outputRef.slice(terminal.outputRef.lastIndexOf("#sha256=") + 8));
    // The replay record cannot enter the ordinary provider-completion path.
    assert.throws(() => parseTask3StepOutcome(terminal.outcome, task3StepRequest(f.config, stepId, new Map())), /outcome scope or profile differs/);
    const error = originalFailure.error, pending = originalFailure.pending; assert.ok(error && pending);
    await Promise.all([1, 2].map(() => assert.rejects(consumeTask3NativeStartupFailure(error, pending), /original native Task3 failure required/)));
    // Prove replay still authenticates the actual public exit document. The
    // configured public-proof archive above also retains the original bytes.
    const exitPath = join(sourceRoot, "runs", runs[0]!, "out", "evidence", receipts[0]!);
    const exitBytes = await readFile(exitPath);
    try {
      await writeFile(exitPath, "{}");
      await assert.rejects(journal.status(), /Job.zero|evidence|signature|exit/i);
    } finally { await writeFile(exitPath, exitBytes); }
    assert.equal((await journal.status()).phase, "failed");
    terminalAuthenticated = true;
    const state = (await scheduler.read()).state!;
    assert.equal(schedulerCapacityUsage(state).global, 0);
    assert.equal(state.entries.find(entry => entry.work.id === task3ScheduledWork(f.config, stepId).id)?.status, "failed");
    await service.close();
    for (const claim of worktreeClaims) releasePreparedTask3WorktreeClaim(claim);
    const reader = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, close: async () => {}, execute: async () => assert.fail("no retry") }, () => {},
      new Task3StepScheduler(f.authority, scheduler));
    try { assert.equal((await reader.run(f.id)).phase, "failed"); assert.equal(dispatches, 1); }
    finally { await reader.close(); }
  } finally {
    if (terminalAuthenticated) { await worktrees.close(); await f.close(); }
    else await service.close().catch(() => {}); // preserve the original test failure and retained fixture
  }
});

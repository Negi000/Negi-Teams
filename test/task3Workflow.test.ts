import assert from "node:assert/strict";
import { test } from "node:test";
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { Task3WorkflowService, type Task3WorkflowRuntime } from "../src/server/orchestration/task3WorkflowService.ts";
import { liveTask3NativeProgress, recordTask3NativeProgress, recordTask3NativeResult, Task3WorkflowJournal } from "../src/server/orchestration/task3WorkflowJournal.ts";
import type { Task3ExecutionAuthority } from "../src/server/orchestration/task3ExecutionAuthority.ts";
import { task3StepIdentity, type Task3StepOutcome, type Task3StepRequest } from "../src/server/orchestration/task3Workflow.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "../src/server/orchestration/taskModelBinding.ts";

const hash = canonicalTaskBindingHash;

function outcome(request: Task3StepRequest, status: Task3StepOutcome["status"] = "completed",
  profileHash = request.binding.profile.hash): Task3StepOutcome {
  return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request), profileHash,
    status, threadId: "shared-synthetic-thread", turnId: `turn-${request.stepId}`,
    outputs: request.role.outputs.map(name => ({ name, text: `${request.stepId}:${name}` })), usage: null };
}

function assertDeepFrozen(value: unknown, visited = new Set<object>()): void {
  if (!value || typeof value !== "object" || visited.has(value)) return;
  visited.add(value);
  assert.equal(Object.isFrozen(value), true, "runtime request contains mutable nested data");
  for (const child of Object.values(value)) assertDeepFrozen(child, visited);
}

async function assertMissing(path: string): Promise<void> {
  await assert.rejects(lstat(path), error => (error as NodeJS.ErrnoException).code === "ENOENT");
}

function workflowRoot(f: { authority: { root: string }; id: string }): string {
  return join(f.authority.root, "runs", f.id, "workflow");
}

function runtime(overrides: Partial<Task3WorkflowRuntime> = {}): Task3WorkflowRuntime {
  return { assertSupported: async () => {}, execute: async request => outcome(request), close: async () => {}, ...overrides };
}

test("synchronous adapter close failure still drains an already pending registered read", async () => {
  let enter!: () => void, release!: () => void, readFinished = false, dispatches = 0;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  // Isolate lifecycle scheduling: this synthetic read never supplies a config,
  // grants authority, acquires native handles, or reaches any runtime request.
  const authority = { readRegistration: async () => { enter(); await gate; readFinished = true; throw Error("synthetic pending read cancelled"); } } as unknown as Task3ExecutionAuthority;
  const service = new Task3WorkflowService(authority, runtime({
    execute: async request => { dispatches++; return outcome(request); },
    close: () => { throw Error("synthetic synchronous cleanup failure"); },
  }), () => {});
  const running = service.run("11111111-1111-4111-8111-111111111111");
  const rejected = assert.rejects(running, /synthetic pending read cancelled/);
  await entered;
  const closing = service.close(); let settled = false;
  void closing.then(() => { settled = true; }, () => { settled = true; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false, "close cannot finish while the started read is pending");
    assert.equal(service.close(), closing);
    release(); await rejected;
    await assert.rejects(closing, /synthetic synchronous cleanup failure/);
    assert.equal(readFinished, true); assert.equal(dispatches, 0);
  } finally { release(); await Promise.allSettled([running, closing, rejected]); }
});

test("registered three-role workflow carries approved context and policy, stays read-only to status, and authenticates evidence", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("three-roles");
  const requests: Task3StepRequest[] = [], outcomes = new Map<string, Task3StepOutcome>();
  let enterFirst!: () => void, releaseFirst!: () => void;
  const firstEntered = new Promise<void>(resolve => { enterFirst = resolve; });
  const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
  const liveStage = { phase: "preparing-worktree" as const, at: "2026-11-06T00:00:00.000Z", stepId: "plan-document" };
  const adapter = runtime({ liveStage: () => liveStage, execute: async request => {
    requests.push(request);
    if (requests.length === 1) { enterFirst(); await firstGate; }
    const result = outcome(request); outcomes.set(request.stepId, result); return result;
  } });
  const runner = new Task3WorkflowService(f.authority, adapter, () => {});
  try {
    assert.equal(f.registration.registered, true);
    assert.equal(f.registration.dispatchHeld, true);
    assert.equal(f.registration.executionStarted, false);
    const before = await runner.status(f.id);
    assert.equal(before.phase, "ready");
    assert.deepEqual(before.steps.map(step => step.status), ["waiting", "waiting", "waiting"]);
    assert.equal(before.executionAccepted, false);
    assert.equal(before.verificationAccepted, false);
    assert.equal(before.humanAccepted, false);
    await assertMissing(workflowRoot(f));
    await assertMissing(join(f.authority.root, "runs", f.id, "workflow-intent.json"));
    await assertMissing(join(f.authority.root, "runs", f.id, "workflow-origin.json"));

    const running = runner.run(f.id);
    assert.equal(runner.liveStage()?.phase, "checking-registration");
    await firstEntered;
    assert.deepEqual(runner.liveStage(), liveStage);
    assert.equal(runner.run(f.id), running, "a same-ID call must share the in-flight job");
    const during = await runner.status(f.id);
    assert.equal(during.phase, "needs-reconciliation");
    assert.equal(during.steps[0]!.status, "needs-reconciliation");
    assert.equal(requests.length, 1);
    releaseFirst();

    const finished = await running;
    assert.equal(runner.liveStage(), null);
    assert.equal(finished.phase, "awaiting-verification");
    assert.deepEqual(finished.steps.map(step => step.status), ["completed", "completed", "completed"]);
    assert.equal(finished.executionAccepted, false);
    assert.equal(finished.verificationAccepted, false);
    assert.equal(finished.humanAccepted, false);
    assert.deepEqual(requests.map(request => request.stepId), ["plan-document", "edit-document", "review-document"]);
    assert.deepEqual(requests.map(request => request.role.id), ["request-planner", "document-author", "document-reviewer"]);
    assert.deepEqual(requests.map(request => request.binding.profile.model), [
      "fixture-task3-model", "fixture-task3-model", "fixture-task3-model-next",
    ]);
    assert.deepEqual(requests.map(request => request.effectiveFilesystem), ["read-only", "workspace-write", "read-only"]);
    for (const request of requests) {
      assertDeepFrozen(request);
      assert.equal(request.policy.filesystem, "workspace-write");
      assert.equal(request.policy.network, "denied");
      assert.ok(request.policy.tools.includes("provider-native"));
      assert.ok(request.policy.verificationRequirements.includes("fixed-check"));
      assert.equal(JSON.stringify(request).includes(f.config.approvedPlan.path), false);
      assert.equal(JSON.stringify(request).includes(f.authority.approvals.root), false);
      assert.equal("approvedPlan" in request, false);
      assert.equal("approvalIdentity" in request, false);
    }
    assert.deepEqual(requests[0]!.predecessors, []);
    assert.deepEqual(requests[1]!.predecessors, [{ stepId: "plan-document",
      outcomeSha256: hash(outcomes.get("plan-document")), outputs: outcomes.get("plan-document")!.outputs }]);
    assert.deepEqual(requests[2]!.predecessors, [{ stepId: "edit-document",
      outcomeSha256: hash(outcomes.get("edit-document")), outputs: outcomes.get("edit-document")!.outputs }]);
    assert.deepEqual(await runner.status(f.id), finished);
    assert.deepEqual(await runner.status(f.id), finished);
    await assertMissing(f.config.schedulerPath);
    await assertMissing(join(f.authority.root, "scheduler.jsonl"));
    await assertMissing(f.config.checkout);

    const journal = await Task3WorkflowJournal.open(workflowRoot(f), f.config, false); assert.ok(journal);
    const unboundVerification = join(f.config.outputDir, "verification.json");
    await mkdir(f.config.outputDir, { recursive: true });
    await writeFile(unboundVerification, '{"mechanicalChecksPassed":true}\n', { flag: "wx" });
    try {
      assert.equal((await journal.readCheckoutResult())?.phase, "unbound");
      await assert.rejects(journal.beginCheckoutVerification("1".repeat(64)), /requires reconciliation/);
      await assertMissing(join(f.config.outputDir, "verification-r1.json"));
    } finally { await unlink(unboundVerification); }

    const first = requests[0]!;
    const outputPath = join(workflowRoot(f), `outcome-${first.claimId}.json`);
    const originalOutput = await readFile(outputPath);
    try {
      const changed = JSON.parse(originalOutput.toString("utf8"));
      changed.outputs[0].text += " tampered";
      await writeFile(outputPath, canonicalTaskBindingJson(changed));
      await assert.rejects(runner.status(f.id));
    } finally { await writeFile(outputPath, originalOutput); }

    const receiptPath = join(workflowRoot(f), `task-execution-${task3StepIdentity(f.config, first.stepId, "outcome")}.json`);
    const originalReceipt = await readFile(receiptPath);
    try {
      const changed = JSON.parse(originalReceipt.toString("utf8"));
      changed.signature = "0".repeat(64);
      await writeFile(receiptPath, JSON.stringify(changed) + "\n");
      await assert.rejects(runner.status(f.id));
    } finally { await writeFile(receiptPath, originalReceipt); }
    assert.deepEqual(await runner.status(f.id), finished);
    await runner.close();

    const heldRoot = `${workflowRoot(f)}.held`;
    let reopenSupportChecks = 0, reopenDispatches = 0;
    const reopened = new Task3WorkflowService(f.authority, runtime({
      assertSupported: async () => { reopenSupportChecks++; },
      execute: async request => { reopenDispatches++; return outcome(request); },
    }), () => {});
    await rename(workflowRoot(f), heldRoot);
    try {
      await assert.rejects(reopened.status(f.id), /partial or missing original journal/);
      await assert.rejects(reopened.run(f.id), /partial or missing original journal/);
      await assertMissing(workflowRoot(f));
      assert.equal(reopenDispatches, 0);
    } finally { await rename(heldRoot, workflowRoot(f)); }
    assert.deepEqual(await reopened.status(f.id), finished);
    assert.equal((await reopened.run(f.id)).phase, "awaiting-verification");
    assert.equal(reopenSupportChecks, 0, "terminal work must not reenter runtime preflight");
    assert.equal(reopenDispatches, 0);
    await reopened.close();
  } finally {
    releaseFirst();
    await runner.close().catch(() => {});
    await f.close();
  }
});

test("a dispatched step with unknown completion remains fenced across reopen and missing signed receipt", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("three-roles");
  const dispatched: Task3StepRequest[] = [];
  const firstRuntime = runtime({ execute: async request => {
    dispatched.push(request);
    return outcome(request, "completed", "0".repeat(64));
  } });
  const runner = new Task3WorkflowService(f.authority, firstRuntime, () => {});
  try {
    await assert.rejects(runner.run(f.id), /outcome scope or profile differs/);
    assert.equal(dispatched.length, 1);
    assert.deepEqual(dispatched[0]!.predecessors, []);
    const initial = await runner.status(f.id);
    assert.equal(initial.phase, "needs-reconciliation");
    assert.equal(initial.steps[0]!.status, "needs-reconciliation");

    const claimId = initial.steps[0]!.claimId;
    const receiptPath = join(workflowRoot(f), `task-execution-${claimId}.json`);
    const signedReceipt = await readFile(receiptPath);
    await unlink(receiptPath);
    try {
      const missingReceipt = await runner.status(f.id);
      assert.equal(missingReceipt.phase, "needs-reconciliation", "the durable claim anchor must retain the no-resend fence");
      assert.equal(missingReceipt.steps[0]!.status, "needs-reconciliation");
    } finally { await writeFile(receiptPath, signedReceipt); }
    assert.deepEqual(await runner.status(f.id), initial);
    assert.throws(() => runner.run("11111111-1111-4111-8111-111111111111"), /unresolved workflow owns this runtime/);
    assert.equal(dispatched.length, 1, "an unknown outcome must fence every new ID in the same runtime");
    assert.equal((await runner.run(f.id)).phase, "needs-reconciliation");
    await assert.rejects(runner.close(), /unresolved step prevents clean close/);

    let supportChecks = 0, retryDispatches = 0;
    const reopened = new Task3WorkflowService(f.authority, runtime({
      assertSupported: async () => { supportChecks++; },
      execute: async request => { retryDispatches++; return outcome(request); },
    }), () => {});
    assert.deepEqual(await reopened.status(f.id), initial);
    assert.equal((await reopened.run(f.id)).phase, "needs-reconciliation");
    assert.throws(() => reopened.run("11111111-1111-4111-8111-111111111111"), /unresolved workflow owns this runtime/);
    assert.equal(supportChecks, 0, "retained unknown work must not be re-admitted");
    assert.equal(retryDispatches, 0, "a reopened runner must never resend a retained claim");
    await assert.rejects(reopened.close(), /unresolved step prevents clean close/);
  } finally { await f.close(); }
});

test("native progress survives reopen and authenticates exit against the original Job identity without settling the claim", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("three-roles");
  try {
    const root = workflowRoot(f), journal = await Task3WorkflowJournal.open(root, f.config, true);
    assert.ok(journal);
    const claim = await journal.claim(); assert.ok(claim);
    const { pending, request } = claim;
    const evidenceRoot = join(f.root, "native-progress-evidence"); await mkdir(evidenceRoot);
    const original = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const identity = { schema: "negi-windows-job/2", id: randomUUID(), rootPid: 11, supervisorPid: 22, helperSha256: "2".repeat(64),
      publicKey: original.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
    const bound = canonicalTaskBindingJson({ identity, evidenceRoot, rootProofSha256: "3".repeat(64) });
    await assert.rejects(recordTask3NativeProgress({ ...pending }, "process-bound", bound), /original active pending/);
    await assert.rejects(recordTask3NativeProgress(pending, "turn-requesting", "4".repeat(64)), /out of order/);
    await recordTask3NativeProgress(pending, "process-bound", bound);
    await recordTask3NativeProgress(pending, "turn-requesting", "4".repeat(64));
    assert.equal(liveTask3NativeProgress(pending)?.phase, "turn-requesting");
    await assert.rejects(recordTask3NativeProgress(pending, "turn-requesting", "4".repeat(64)), /already recorded/);

    const reopened = await Task3WorkflowJournal.open(root, f.config, false); assert.ok(reopened);
    const exitPath = join(evidenceRoot, `job-exit-${identity.id}.json`);
    const writeExit = async (keys: typeof original) => {
      const publicKey = keys.publicKey.export({ type: "spki", format: "der" }).toString("base64");
      const bytes = Buffer.from(JSON.stringify({ ...identity, publicKey, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() }));
      await writeFile(exitPath, JSON.stringify({ schema: "negi-windows-job-exit/1", receipt: bytes.toString("base64"),
        signature: sign("RSA-SHA256", bytes, keys.privateKey).toString("base64") }));
    };
    await writeExit(other);
    const unconfirmed = await reopened.status();
    assert.equal(unconfirmed.phase, "needs-reconciliation");
    assert.equal(unconfirmed.nativeProgress?.phase, "turn-requesting");
    assert.equal(unconfirmed.nativeProgress?.processExitConfirmed, false);
    await writeExit(original);
    assert.equal((await reopened.status()).nativeProgress?.processExitConfirmed, process.platform === "win32");
    assert.equal(await reopened.claim(), null);
    assert.equal(await reopened.terminalEvidence(request.stepId), null);

    const result = outcome(request);
    await recordTask3NativeProgress(pending, "turn-acknowledged", hash([result.threadId, result.turnId]));
    await recordTask3NativeResult(pending, result);
    const retainedPath = join(root, `outcome-${request.claimId}.json`);
    const retainedBytes = await readFile(retainedPath);
    const retained = await reopened.status();
    assert.equal(retained.phase, "needs-reconciliation");
    assert.deepEqual(Object.keys(retained.nativeProgress ?? {}).sort(), ["at", "phase", "processExitConfirmed"]);
    assert.equal(retained.nativeProgress?.phase, "result-observed");
    const observed = await reopened.activity(request.stepId);
    assert.deepEqual(observed.selected, { stepId: request.stepId, outputs: null });
    assert.deepEqual(observed.steps[0]?.events.map(event => event.kind),
      ["claimed", "process-bound", "turn-requesting", "turn-acknowledged", "result-observed"]);
    assert.equal(observed.steps[0]?.status, "needs-reconciliation");
    const marker = join(root, `task-execution-${task3StepIdentity(f.config, request.stepId, "turn-acknowledged")}.json`);
    const originalMarker = await readFile(marker); await unlink(marker);
    try {
      await assert.rejects(reopened.status(), /native progress.*out of order/);
      await assert.rejects(reopened.activity(request.stepId), /native progress.*out of order/);
    }
    finally { await writeFile(marker, originalMarker); }
    const completed = await claim.finish(result);
    assert.equal(completed.phase, "ready");
    assert.equal(completed.nativeProgress, undefined);
    assert.equal(liveTask3NativeProgress(pending), undefined);
    assert.deepEqual(await readFile(retainedPath), retainedBytes);
    assert.deepEqual((await reopened.terminalEvidence(request.stepId))?.outcome, result);
    const verifiedActivity = await reopened.activity(request.stepId);
    assert.deepEqual(verifiedActivity.selected, { stepId: request.stepId, outputs: result.outputs });
    assert.equal(verifiedActivity.steps[0]?.events.at(-1)?.kind, "completed");
    assert.ok(verifiedActivity.steps[0]?.events.every(({ at }) => Number.isFinite(Date.parse(at))));
    assert.doesNotMatch(JSON.stringify(verifiedActivity), /claimId|threadId|turnId|evidenceRef/);
    assert.equal((await reopened.activity()).selected, null);

    const next = await journal.claim(); assert.ok(next);
    const secondResult = outcome(next.request);
    await assert.rejects(recordTask3NativeProgress(next.pending, "process-bound", bound), /native Job reused/);
    await recordTask3NativeProgress(next.pending, "process-bound", canonicalTaskBindingJson({
      identity: { ...identity, id: randomUUID() }, evidenceRoot, rootProofSha256: "5".repeat(64),
    }));
    await recordTask3NativeProgress(next.pending, "turn-requesting", "4".repeat(64));
    await recordTask3NativeProgress(next.pending, "turn-acknowledged", hash([secondResult.threadId, secondResult.turnId]));
    await recordTask3NativeProgress(next.pending, "result-observed", hash(secondResult));
    await assert.rejects(next.finish({ ...secondResult, status: "failed", outputs: [] }), /terminal result differs/);
    await assertMissing(join(root, `outcome-${next.request.claimId}.json`));
    assert.equal(await reopened.terminalEvidence(next.request.stepId), null);
    assert.equal((await reopened.status()).phase, "needs-reconciliation");
  } finally { await f.close(); }
});

test("preflight and changing availability create no claim; a gated stop durably records only the interrupted role", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("three-roles");
  const root = workflowRoot(f);
  let activeRunner: Task3WorkflowService | null = null;
  try {
    // Inject an uncertain open report before a claim. This tests the service
    // admission fence, not an actual native helper acquire/release failure.
    let openFailureSupports = 0, openFailureDispatches = 0;
    const openFailure = new Task3WorkflowService(f.authority, runtime({
      assertSupported: async () => { openFailureSupports++; },
      execute: async request => { openFailureDispatches++; return outcome(request); },
    }), () => {});
    const originalOpen = Task3WorkflowJournal.open;
    Task3WorkflowJournal.open = async () => { throw Error("synthetic journal open outcome unconfirmed"); };
    try { await assert.rejects(openFailure.run(f.id), /synthetic journal open outcome unconfirmed/); }
    finally { Task3WorkflowJournal.open = originalOpen; }
    assert.throws(() => openFailure.run("11111111-1111-4111-8111-111111111111"), /unresolved workflow owns this runtime/);
    assert.equal((await openFailure.run(f.id)).phase, "ready", "same ID observes the untouched journal without re-admission");
    assert.equal(openFailureSupports, 0); assert.equal(openFailureDispatches, 0);
    await assertMissing(root); await openFailure.close();

    let unsupportedDispatches = 0;
    const unsupported = new Task3WorkflowService(f.authority, runtime({
      assertSupported: async () => { throw Error("synthetic profile unsupported"); },
      execute: async request => { unsupportedDispatches++; return outcome(request); },
    }), () => {});
    await assert.rejects(unsupported.run(f.id), /synthetic profile unsupported/);
    assert.equal(unsupportedDispatches, 0);
    assert.equal((await unsupported.status(f.id)).phase, "ready");
    await assertMissing(root);
    await unsupported.close();

    let available = true, availabilityDispatches = 0;
    const availability = new Task3WorkflowService(f.authority, runtime({
      assertSupported: async () => { available = false; },
      execute: async request => { availabilityDispatches++; return outcome(request); },
    }), () => { if (!available) throw Error("synthetic host availability changed"); });
    await assert.rejects(availability.run(f.id), /synthetic host availability changed/);
    assert.equal(availabilityDispatches, 0);
    assert.equal((await availability.status(f.id)).phase, "ready");
    await assertMissing(root);
    await availability.close();

    let closeCalls = 0;
    const closeFailure = new Task3WorkflowService(f.authority, runtime({ close: async () => {
      closeCalls++; throw Error("synthetic adapter cleanup uncertain");
    } }), () => {});
    const firstClose = closeFailure.close();
    assert.equal(closeFailure.close(), firstClose);
    await assert.rejects(firstClose, /synthetic adapter cleanup uncertain/);
    await assert.rejects(closeFailure.close(), /synthetic adapter cleanup uncertain/);
    assert.equal(closeCalls, 1, "a failed adapter close must remain sticky");
    await assertMissing(root);

    const requests: Task3StepRequest[] = [];
    let enterExecute!: () => void;
    const entered = new Promise<void>(resolve => { enterExecute = resolve; });
    let adapterCloseCalls = 0;
    const interruptedAdapter = runtime({ execute: async (request, signal) => {
      requests.push(request); enterExecute();
      return new Promise<Task3StepOutcome>(resolve => signal.addEventListener("abort", () => {
        assert.equal(signal.aborted, true);
        resolve(outcome(request, "interrupted"));
      }, { once: true }));
    } , close: async () => { adapterCloseCalls++; } });
    const runner = activeRunner = new Task3WorkflowService(f.authority, interruptedAdapter, () => {});
    const running = runner.run(f.id);
    await entered;
    await runner.close();
    const stopped = await running;
    assert.equal(stopped.phase, "interrupted");
    assert.equal(stopped.steps[0]!.status, "interrupted");
    assert.equal(stopped.steps[1]!.status, "waiting");
    assert.equal(stopped.steps[2]!.status, "waiting");
    assert.equal(stopped.executionAccepted, false);
    assert.equal(stopped.verificationAccepted, false);
    assert.equal(stopped.humanAccepted, false);
    assert.deepEqual(requests.map(request => request.stepId), ["plan-document"]);
    assert.ok((await readdir(root)).some(name => name.startsWith(`outcome-${requests[0]!.claimId}.json`)));
    assert.equal(adapterCloseCalls, 1);

    let reopenedSupportChecks = 0, reopenedDispatches = 0;
    const reopened = new Task3WorkflowService(f.authority, runtime({
      assertSupported: async () => { reopenedSupportChecks++; },
      execute: async request => { reopenedDispatches++; return outcome(request); },
    }), () => {});
    assert.deepEqual(await reopened.status(f.id), stopped);
    assert.equal((await reopened.run(f.id)).phase, "interrupted");
    assert.equal(reopenedSupportChecks, 0);
    assert.equal(reopenedDispatches, 0);
    await reopened.close();
  } finally {
    await activeRunner?.close().catch(() => {});
    await f.close();
  }
});

for(const singleStep of [false,true])test((singleStep?"one-step start":"pause")+" settles one signed step and reopening resumes only the two waiting steps",
  {skip:process.platform !== "win32",timeout:300_000},async()=>{
    const f=await registeredTask3WorkflowFixture("three-roles");
    const seen:string[]=[];
    const first=new Task3WorkflowService(f.authority,runtime({execute:async request=>{
      seen.push(request.stepId);
      if(!singleStep)first.requestPause();
      return outcome(request);
    }}),()=>{});
    const second=new Task3WorkflowService(f.authority,runtime({execute:async request=>{
      seen.push(request.stepId);
      return outcome(request);
    }}),()=>{});
    try {
      const paused=await first.run(f.id,singleStep);
      assert.equal(paused.phase,"ready");
      assert.deepEqual(paused.steps.map(step=>step.status),["completed","waiting","waiting"]);
      await first.close();
      const done=await second.run(f.id);
      assert.equal(done.phase,"awaiting-verification");
      assert.deepEqual(seen,done.steps.map(step=>step.id));
    } finally {
      await Promise.allSettled([first.close(),second.close()]);
      await f.close();
    }
  });

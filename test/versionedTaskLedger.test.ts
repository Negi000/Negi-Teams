import assert from "node:assert/strict";
import { test } from "node:test";
import { access, lstat, mkdtemp, readFile, realpath, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { canonicalTaskBindingJson, createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import { FileTaskLedger, reduceTask, type TaskEvent } from "../src/server/orchestration/singleTask.ts";
import { VersionedFileTaskLedger, reduceVersionedTask, versionedTaskEvent, type VersionedContractRef,
  type VersionedTaskAction, type VersionedTaskEvent, type VersionedTaskLedgerOptions, type VersionedTaskSnapshot } from "../src/server/orchestration/versionedTaskLedger.ts";

const at = "2026-10-09T00:00:00.000Z", digest = "6".repeat(64), accountRef = "account-" + "a".repeat(64);
const observedFields = { providerId: "openai", responseSha256: "7".repeat(64), evidenceRef: "thread-receipt#sha256=" + "7".repeat(64) };
const providerFields = { responseSha256: "8".repeat(64), evidenceRef: "provider-receipt#sha256=" + "8".repeat(64) };
function fixture() {
  const catalog = savedSetupCodexCatalog([{ model: "tomorrow-model", efforts: ["new-effort"], inputModalities: ["text"] }], at, accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "shared", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef, model: "tomorrow-model", effort: "new-effort", requiredInputModalities: ["text"] }, [catalog]);
  const profile = registry.profiles[0];
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, { scope: { kind: "global" }, role,
    profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash }, ["project"]);
  const roles = { coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "project" }) };
  const binding = createFinalizedRunBinding({ runId: "versioned-run", projectId: "project", taskClass: "code",
    permissionPolicy: { id: "approved-code", sha256: "b".repeat(64) }, configuration: { version: 3, hash: "c".repeat(64) }, roles,
    contractSha256: "d".repeat(64), contextSha256: "e".repeat(64), baseSha: "f".repeat(40),
    planner: { masterId: "master", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
      workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: "1".repeat(64), turnRequestSha256: "2".repeat(64), profileHash: profile.hash } });
  const contract: VersionedContractRef = { vaultId: "NT-VERSIONED", version: 1, sha256: binding.contractSha256, project: binding.projectId,
    taskClass: "code", objective: "edit within a fixed scope", acceptance: ["fixed verification"], baseSha: binding.baseSha,
    contextPack: { path: join(tmpdir(), "context.txt"), sha256: binding.contextSha256 },
    approvedPlan: { approvalRef: "user:http-task-plan:fixed", threadId: binding.planner.threadId, turnId: binding.planner.turnId, callId: binding.planner.callId },
    limits: { maxAttempts: 2, timeLimitMinutes: 10 } };
  const identity = { runId: binding.runId, binding, configSha256: digest };
  const create = versionedTaskEvent(identity, "create", at, { type: "create", binding, configSha256: digest, contract });
  const options: VersionedTaskLedgerOptions = { versionedTasks: true, now: () => Date.parse(at),
    verifyProviderIdentity: async ({ event }) => (event.action.type === "bind_thread" || event.action.type === "bind_provider") &&
      event.action.threadId === "thread-1" && (event.action.type === "bind_thread" || event.action.turnId === "turn-1") &&
      event.action.responseSha256 === providerFields.responseSha256 && event.action.evidenceRef === providerFields.evidenceRef,
    verifyCompletion: async ({ event }) => event.action.type === "complete_attempt" && event.action.threadId === "thread-1" &&
      event.action.turnId === "turn-1" && event.action.outputRef === "output" && event.action.responseSha256 === providerFields.responseSha256 &&
      event.action.evidenceRef === providerFields.evidenceRef,
    verifyBinding: async ({ event, state }) =>
    event.taskBinding.runId === identity.runId && event.taskBinding.configSha256 === digest && event.taskBinding.bindingHash === binding.hash &&
    (state ? canonicalTaskBindingJson(state.binding) === canonicalTaskBindingJson(binding) : event.action.type === "create" &&
      canonicalTaskBindingJson(event.action.binding) === canonicalTaskBindingJson(binding) && canonicalTaskBindingJson(event.action.contract) === canonicalTaskBindingJson(contract)) };
  return { binding, contract, identity, create, options };
}
function transition(state: VersionedTaskSnapshot, action: VersionedTaskAction, key = action.type) {
  return reduceVersionedTask(state, versionedTaskEvent(state, key, at, action));
}
function ready() {
  const f = fixture();
  const state = transition(reduceVersionedTask(null, f.create), { type: "adopt_approved_plan", approvalRef: f.contract.approvedPlan.approvalRef,
    outputRef: "planner-output#sha256=" + "3".repeat(64) });
  return { ...f, state };
}
function bound() {
  let { state } = ready();
  state = transition(state, { type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) });
  state = transition(state, { type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" });
  state = transition(state, { type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: "new-effort", accountRef });
  return transition(state, { type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" });
}

test("V2 dispatch derives fixed requested settings and retains unknown observed effort", () => {
  const f = ready(), state = transition(f.state, { type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) });
  assert.equal(f.binding.roles.coordinator.profile.hash, f.binding.roles.implementer.profile.hash);
  assert.equal(state.attempts[0].requested.model, "tomorrow-model");
  assert.equal(state.attempts[0].requested.effort, "new-effort");
  assert.equal(state.attempts[0].profileHash, f.binding.roles.implementer.profile.hash);
  assert.equal(state.attempts[0].dispatch.permissionPolicySha256, f.binding.permissionPolicy.sha256);
  assert.equal(state.attempts[0].dispatch.intentId, "dispatch_intent");
  assert.equal(state.attempts[0].dispatch.operation, "worker_dispatch");
  assert.equal(state.attempts[0].observed, null);
  f.binding.roles.implementer.profile.model = "changed-default";
  assert.equal(state.attempts[0].requested.model, "tomorrow-model");
  assert.throws(() => transition(state, { type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" }), /observe provider/);
  const thread = transition(state, { type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" });
  for (const changed of [{ providerId: "another-provider" }, { model: "other" }, { effort: "other" }, { accountRef: "account-" + "0".repeat(64) }])
    assert.throws(() => transition(thread, { type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: null, accountRef, ...changed }), /settings mismatch/);
  const observed = transition(thread, { type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: null, accountRef });
  assert.equal(observed.attempts[0].observed?.effort, null);
  assert.throws(() => transition(observed, { type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" }), /explicit effort must be observed/);
  assert.equal(observed.attempts[0].observed?.providerId, "openai");
  assert.equal(observed.attempts[0].observed?.responseSha256, observedFields.responseSha256);
  assert.equal(observed.attempts[0].observed?.evidenceRef, observedFields.evidenceRef);
  assert.throws(() => transition(thread, { type: "observe_dispatch", ...observedFields, responseSha256: "invalid", attemptId: "attempt-1",
    model: "tomorrow-model", effort: null, accountRef }), /hash invalid/);
  assert.equal(observed.attempts[0].requested.effort, "new-effort");
  assert.throws(() => transition(observed, { type: "complete_attempt", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1", outputRef: "output" }), /turn receipt required/);
  const finished = transition(bound(), { type: "complete_attempt", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1", outputRef: "output" });
  assert.equal(finished.status, "verifying");
  assert.equal(finished.attempts[0].observed?.effort, "new-effort");
  assert.deepEqual(finished.attempts[0].providerReceipts.turn, { ...providerFields, threadId: "thread-1", turnId: "turn-1" });
  assert.deepEqual(finished.attempts[0].providerReceipts.completion, { ...providerFields, threadId: "thread-1", turnId: "turn-1", outputRef: "output" });
  const json = JSON.stringify(finished);
  for (const token of ["\"astra\"", "\"sol\"", "\"luna\"", "\"requestedModel\"", "\"resolvedModel\""]) assert.equal(json.includes(token), false);
  const verified = transition(finished, { type: "verify", outcome: "passed", evidenceRef: "verified" });
  assert.equal(verified.status, "ready_for_review"); assert.equal(verified.acceptedBy, null);
});

test("every V2 event pins the original run and refuses mixed/unknown fields", () => {
  const f = ready(), stop = versionedTaskEvent(f.state, "stop", at, { type: "stop", reason: "pause" });
  for (const pin of [{ runId: "other" }, { configSha256: "0".repeat(64) }, { bindingHash: "0".repeat(64) }])
    assert.throws(() => reduceVersionedTask(f.state, { ...stop, taskBinding: { ...stop.taskBinding, ...pin } }), /fixed run binding/);
  for (const action of [ { ...stop.action, model: "other" }, { type: "start_attempt", attemptId: "attempt", role: "sol", requestedModel: "other" } ])
    assert.throws(() => reduceVersionedTask(f.state, { ...stop, action } as VersionedTaskEvent), /fields invalid|unsupported/);
  assert.throws(() => reduceVersionedTask(f.state, { ...stop, permissions: "write" } as VersionedTaskEvent), /fields invalid/);
  for (const changed of [{ contextPack: { ...f.contract.contextPack, sha256: "0".repeat(64) } },
    { approvedPlan: { ...f.contract.approvedPlan, threadId: "another-planner" } }, { contextPacks: { sol: f.contract.contextPack } }])
    assert.throws(() => reduceVersionedTask(null, { ...f.create, action: { ...f.create.action, contract: { ...f.contract, ...changed } } } as VersionedTaskEvent));
  assert.throws(() => transition(f.state, { type: "dispatch_intent", attemptId: "attempt", requestSha256: "invalid" }), /hash invalid/);
});

test("unknown attempts hold dispatch and uncertain closure cannot restore an active checkpoint", () => {
  const unknown = transition(bound(), { type: "provider_unknown", attemptId: "attempt-1", reason: "ACK lost" });
  assert.equal(unknown.status, "needs_reconciliation");
  assert.throws(() => transition(unknown, { type: "dispatch_intent", attemptId: "attempt-2", requestSha256: "5".repeat(64) }), /ready Task/);
  assert.throws(() => transition(unknown, { type: "resume" }), /checkpoint/);
  const closed = transition(unknown, { type: "close_uncertain_attempt", attemptId: "attempt-1", evidenceRef: "signed-close" });
  assert.equal(closed.status, "stopped"); assert.equal(closed.stoppedFrom, null);
  assert.throws(() => transition(closed, { type: "resume" }), /checkpoint/);
  const reconciled = transition(unknown, { type: "reconcile", attemptId: "attempt-1", outcome: "completed", evidenceRef: "signed-inspection", outputRef: "output" });
  assert.equal(reconciled.status, "verifying");
  const safe = transition(ready().state, { type: "stop", reason: "before dispatch" });
  assert.equal(transition(safe, { type: "resume" }).status, "ready_for_worker");
  const pending = transition(transition(ready().state, { type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) }),
    { type: "provider_unknown", attemptId: "attempt-1", reason: "thread ACK lost" });
  assert.throws(() => transition(pending, { type: "reconcile", attemptId: "attempt-1", outcome: "completed", evidenceRef: "forged", outputRef: "output" }), /provenance/);
  const retry = transition(pending, { type: "reconcile", attemptId: "attempt-1", outcome: "abandoned", evidenceRef: "no-provider-work" });
  const retrying = transition(retry, { type: "dispatch_intent", attemptId: "attempt-2", requestSha256: "5".repeat(64) });
  assert.equal(retrying.attempts[1].profileHash, retrying.attempts[0].profileHash);
});

test("both ledger formats share persistence while rejecting the wrong participant before writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-ledger-format-"));
  try {
    const f = fixture(), path = join(dir, "v2", "run.jsonl"), ledger = new VersionedFileTaskLedger(path, f.options);
    await assert.rejects(new VersionedFileTaskLedger(path).append(f.create), /writer held/);
    await assert.rejects(new FileTaskLedger(path).append(f.create as unknown as TaskEvent), /matching participant/);
    assert.deepEqual(await readdir(dir), []);
    await ledger.append(f.create);
    const bytes = await readFile(path, "utf8");
    assert.equal(bytes, JSON.stringify(f.create) + "\n");
    assert.deepEqual((await ledger.read()).state, reduceVersionedTask(null, f.create));
    await assert.rejects(new FileTaskLedger(path).read(), /matching participant/);
    assert.throws(() => reduceTask(null, f.create as unknown as TaskEvent), /matching participant/);
    await assert.rejects(new VersionedFileTaskLedger(path).read(), /binding review/);
    const readOnly = new VersionedFileTaskLedger(path, { verifyBinding: f.options.verifyBinding });
    assert.equal((await readOnly.read()).state?.runId, f.binding.runId);
    await assert.rejects(readOnly.append(f.create), /writer held/);
    const legacyPath = join(dir, "v1.jsonl"), { contextPack: _context, ...legacyContract } = f.contract;
    const legacy: TaskEvent = { key: "v1", at, action: { type: "create", runId: "v1", contract: legacyContract } };
    await new FileTaskLedger(legacyPath).append(legacy);
    await assert.rejects(new VersionedFileTaskLedger(legacyPath, f.options).read(), /fields invalid/);
    assert.equal(await readFile(legacyPath, "utf8"), JSON.stringify(legacy) + "\n");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("V2 replay authenticates binding, observations, verification and acceptance with immutable proof inputs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-ledger-proof-"));
  try {
    const f = fixture(), path = join(dir, "run.jsonl"), ledger = new VersionedFileTaskLedger(path, f.options);
    await ledger.append(f.create);
    let state = (await ledger.read()).state!;
    const append = async (action: VersionedTaskAction) => { state = await ledger.append(versionedTaskEvent(state, action.type, at, action)); };
    await append({ type: "adopt_approved_plan", approvalRef: f.contract.approvedPlan.approvalRef, outputRef: "plan#sha256=" + "3".repeat(64) });
    await append({ type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) });
    await append({ type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" });
    const observation = versionedTaskEvent(state, "observe", at, { type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: "new-effort", accountRef });
    const before = await readFile(path, "utf8");
    await assert.rejects(ledger.append(observation), /operation evidence/);
    assert.equal(await readFile(path, "utf8"), before);
    const trusted = new VersionedFileTaskLedger(path, { ...f.options, verifyDispatchObservation: async review => {
      review.state!.binding.roles.implementer.profile.model = "verifier mutation";
      review.event.taskBinding.bindingHash = "0".repeat(64);
      return true;
    }, verifyVerification: async () => true,
    verifyAcceptance: async ({ event }) => event.action.type === "accept" && event.action.reviewer === "user:signed-fixture" });
    state = await trusted.append(observation);
    assert.equal(state.binding.roles.implementer.profile.model, "tomorrow-model");
    assert.equal(state.binding.hash, f.binding.hash);
    state = await trusted.append(versionedTaskEvent(state, "bind", at, { type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" }));
    state = await trusted.append(versionedTaskEvent(state, "finish", at, { type: "complete_attempt", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1", outputRef: "output" }));
    const verify = versionedTaskEvent(state, "verify", at, { type: "verify", outcome: "passed", evidenceRef: "verified" });
    await assert.rejects(new VersionedFileTaskLedger(path, { ...f.options, verifyDispatchObservation: async () => true }).append(verify), /operation evidence/);
    state = await trusted.append(verify);
    const accept = versionedTaskEvent(state, "accept", at, { type: "accept", reviewer: "user:signed-fixture" });
    await assert.rejects(ledger.append(accept), /operation evidence/); // missing observation verifier also rejects replay
    state = await trusted.append(accept); assert.equal(state.status, "accepted");
    assert.equal((await trusted.read()).state?.acceptedBy, "user:signed-fixture");
    const bytes = await readFile(path, "utf8"), tampered = bytes.replace(/"configSha256":"6{64}"/g, '"configSha256":"' + "0".repeat(64) + '"');
    await writeFile(path, tampered);
    await assert.rejects(trusted.read(), /binding review/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("V2 approvals and unknown reconciliation require scoped authority again on replay", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-ledger-reconcile-"));
  try {
    const f = fixture(), path = join(dir, "run.jsonl"), basic = { ...f.options, verifyDispatchObservation: async () => true };
    let ledger = new VersionedFileTaskLedger(path, basic), state = await ledger.append(f.create);
    const append = async (action: VersionedTaskAction) => { state = await ledger.append(versionedTaskEvent(state, action.type, at, action)); };
    await append({ type: "adopt_approved_plan", approvalRef: f.contract.approvedPlan.approvalRef, outputRef: "plan#sha256=" + "3".repeat(64) });
    await append({ type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) });
    await append({ type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" });
    await append({ type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: "new-effort", accountRef });
    await append({ type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" });
    await append({ type: "request_approval", approval: { id: "approval-1", attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1",
      operation: "bounded-command", target: "known-target", targetKnown: true, expiresAt: "2026-10-09T00:05:00.000Z" } });
    const decision: VersionedTaskAction = { type: "decide_approval", approvalId: "approval-1", attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1",
      operation: "bounded-command", target: "known-target", decision: "allow", approvalRef: "user:signed-operation" };
    const bytes = await readFile(path, "utf8");
    await assert.rejects(append(decision), /operation evidence/);
    assert.equal(await readFile(path, "utf8"), bytes);
    const proofOptions: VersionedTaskLedgerOptions = { ...basic, verifyOperationApproval: async ({ event }) => event.action.type === "decide_approval" &&
      event.action.approvalRef === "user:signed-operation", verifyProviderObservation: async () => true,
      verifyReconciliation: async ({ event, state }) => event.action.type === "reconcile" &&
        state?.providerObservations.at(-1)?.inspection.status === "completed" };
    ledger = new VersionedFileTaskLedger(path, proofOptions);
    await assert.rejects(append({ ...decision, target: "another-target" }), /stale or mismatched/);
    await append(decision);
    await append({ type: "provider_unknown", attemptId: "attempt-1", reason: "completion ACK lost" });
    const reconcile: VersionedTaskAction = { type: "reconcile", attemptId: "attempt-1", outcome: "completed", outputRef: "output", evidenceRef: "signed-inspection" };
    await assert.rejects(append(reconcile), /operation evidence/);
    const observation: VersionedTaskAction = { type: "observe_provider", attemptId: "attempt-1", inspection: { threadId: "thread-1", turnId: "turn-1",
      source: "thread/turns/list", found: true, status: "completed", pagesRead: 1, completeSearch: true, observedAtMs: Date.parse(at) } };
    await append(observation); await append(reconcile);
    assert.equal(state.status, "verifying"); assert.equal(state.binding.hash, f.binding.hash);
    await assert.rejects(new VersionedFileTaskLedger(path, basic).read(), /operation evidence/);
    const missingReconciliation = new VersionedFileTaskLedger(path, { ...proofOptions, verifyReconciliation: undefined });
    await assert.rejects(missingReconciliation.read(), /operation evidence/);
    assert.equal((await ledger.read()).state?.status, "verifying");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("V2 append refuses an approval request or decision that expires during closing authentication", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-append-expiry-"));
  try {
    const f = fixture(), path = join(dir, "run.jsonl");
    let now = Date.parse(at), expireAfterReview = false, decisionChecks = 0;
    const ledger = new VersionedFileTaskLedger(path, { ...f.options, now: () => now,
      verifyDispatchObservation: async () => true,
      verifyOperationApproval: async ({ event }) => {
        decisionChecks++;
        return event.action.type === "decide_approval" && event.action.approvalRef === "user:signed-operation";
      },
      withBindingAppendReview: async operation => {
        const result = await operation();
        if (expireAfterReview) now = Date.parse("2026-10-09T00:06:00.000Z");
        return result;
      } });
    let state = await ledger.append(f.create);
    const append = async (action: VersionedTaskAction) => {
      state = await ledger.append(versionedTaskEvent(state, action.type, at, action));
    };
    await append({ type: "adopt_approved_plan", approvalRef: f.contract.approvedPlan.approvalRef, outputRef: "plan#sha256=" + "3".repeat(64) });
    await append({ type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) });
    await append({ type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" });
    await append({ type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: "new-effort", accountRef });
    await append({ type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" });
    const request: VersionedTaskAction = { type: "request_approval", approval: { id: "approval-1", attemptId: "attempt-1",
      threadId: "thread-1", turnId: "turn-1", operation: "bounded-command", target: "known-target", targetKnown: true,
      expiresAt: "2026-10-09T00:05:00.000Z" } };
    const beforeRequest = await readFile(path);
    expireAfterReview = true;
    await assert.rejects(append(request), /approval already expired/);
    assert.deepEqual(await readFile(path), beforeRequest);
    await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
    now = Date.parse(at); expireAfterReview = false;
    await append(request);
    const beforeDecision = await readFile(path);
    const decision: VersionedTaskAction = { type: "decide_approval", approvalId: "approval-1", attemptId: "attempt-1",
      threadId: "thread-1", turnId: "turn-1", operation: "bounded-command", target: "known-target",
      decision: "allow", approvalRef: "user:signed-operation" };
    expireAfterReview = true;
    await assert.rejects(append(decision), /approval expired/);
    assert.equal(decisionChecks, 1);
    assert.deepEqual(await readFile(path), beforeDecision);
    await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
    // Expiration prevents a new decision without invalidating its saved request.
    assert.equal((await ledger.read()).state?.approvals.length, 1);
  } finally {
    const canonical = await realpath(dir), tempRoot = await realpath(tmpdir());
    assert.equal(canonical, resolve(dir));
    assert.ok(canonical.startsWith(tempRoot + sep));
    assert.equal((await lstat(dir)).isSymbolicLink(), false);
    await rm(canonical, { recursive: true, force: true });
  }
});

test("V2 replay scope covers every saved event but never the incoming append check", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-replay-boundary-"));
  try {
    const f = fixture(), path = join(dir, "run.jsonl"), trace: string[] = [];
    let replaying = false, failBoundary = false, proofValid = true;
    const ledger = new VersionedFileTaskLedger(path, { ...f.options,
      withBindingReplay: async operation => {
        assert.equal(replaying, false); replaying = true; trace.push("begin");
        let result;
        try { result = await operation(); } finally { replaying = false; trace.push("end"); }
        if (failBoundary) throw Error("authority changed before replay returned");
        return result;
      },
      verifyBinding: async review => { trace.push(`${replaying ? "replay" : "append"}:${review.event.key}`); return f.options.verifyBinding!(review); },
      verifyDispatchObservation: async () => { trace.push("dispatch-proof"); return proofValid; },
    });
    let state = await ledger.append(f.create); assert.deepEqual(trace, ["append:create"]); trace.length = 0;
    const plan = versionedTaskEvent(state, "plan", at, { type: "adopt_approved_plan", approvalRef: f.contract.approvedPlan.approvalRef,
      outputRef: "plan#sha256=" + "3".repeat(64) });
    state = await ledger.append(plan); assert.deepEqual(trace, ["begin", "replay:create", "end", "append:plan"]);
    const before = await readFile(path, "utf8"); failBoundary = true;
    await assert.rejects(ledger.append(versionedTaskEvent(state, "must-not-write", at, { type: "stop", reason: "fixture" })), /authority changed/);
    assert.equal(await readFile(path, "utf8"), before); failBoundary = false;
    state = await ledger.append(versionedTaskEvent(state, "intent", at, { type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) }));
    state = await ledger.append(versionedTaskEvent(state, "thread", at, { type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" }));
    state = await ledger.append(versionedTaskEvent(state, "observed", at, { type: "observe_dispatch", ...observedFields,
      attemptId: "attempt-1", model: "tomorrow-model", effort: "new-effort", accountRef }));
    trace.length = 0; await ledger.read();
    assert.deepEqual(trace, ["begin", "replay:create", "replay:plan", "replay:intent", "replay:thread", "replay:observed", "dispatch-proof", "end"]);
    proofValid = false; await assert.rejects(ledger.read(), /operation evidence/);
    assert.equal((await readFile(path, "utf8")).trim().split("\n").length, 5);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("V2 idempotency compares binding, and append pins caller data before asynchronous review", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-ledger-idempotency-"));
  try {
    const f = fixture(), path = join(dir, "run.jsonl");
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
    const ledger = new VersionedFileTaskLedger(path, { ...f.options, verifyBinding: async review => {
      enter(); await waiting; return f.options.verifyBinding!(review);
    } });
    const create = structuredClone(f.create), pending = ledger.append(create);
    await entered; create.taskBinding.bindingHash = "0".repeat(64); release();
    assert.equal((await pending).binding.hash, f.binding.hash);
    const bytes = await readFile(path, "utf8");
    await ledger.append({ ...f.create, at: "2026-10-09T00:01:00.000Z" });
    assert.equal(await readFile(path, "utf8"), bytes);
    await assert.rejects(ledger.append(create), /idempotency key/);
    await writeFile(path, bytes.slice(0, -1));
    await assert.rejects(ledger.read(), /Incomplete ledger tail/);
    assert.equal(await readFile(path, "utf8"), bytes.slice(0, -1));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("provider identity and completion receipts reject forged IDs/output on append and replay", async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-v2-ledger-provider-receipt-"));
  try {
    const f = fixture(), path = join(dir, "run.jsonl"), options = { ...f.options, verifyDispatchObservation: async () => true };
    const ledger = new VersionedFileTaskLedger(path, options);
    let state = await ledger.append(f.create);
    const append = async (action: VersionedTaskAction) => { state = await ledger.append(versionedTaskEvent(state, action.type, at, action)); };
    await append({ type: "adopt_approved_plan", approvalRef: f.contract.approvedPlan.approvalRef, outputRef: "plan#sha256=" + "3".repeat(64) });
    await append({ type: "dispatch_intent", attemptId: "attempt-1", requestSha256: "4".repeat(64) });
    const thread: VersionedTaskAction = { type: "bind_thread", ...providerFields, attemptId: "attempt-1", threadId: "thread-1" };
    await assert.rejects(new VersionedFileTaskLedger(path, { ...options, verifyProviderIdentity: undefined }).append(versionedTaskEvent(state, "missing-thread-proof", at, thread)), /operation evidence/);
    await assert.rejects(append({ ...thread, threadId: "forged-thread" }), /operation evidence/);
    await append(thread);
    await append({ type: "observe_dispatch", ...observedFields, attemptId: "attempt-1", model: "tomorrow-model", effort: "new-effort", accountRef });
    const turn: VersionedTaskAction = { type: "bind_provider", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1" };
    await assert.rejects(append({ ...turn, turnId: "forged-turn" }), /operation evidence/);
    await append(turn);
    const completed: VersionedTaskAction = { type: "complete_attempt", ...providerFields, attemptId: "attempt-1", threadId: "thread-1", turnId: "turn-1", outputRef: "output" };
    await assert.rejects(new VersionedFileTaskLedger(path, { ...options, verifyCompletion: undefined }).append(versionedTaskEvent(state, "missing-completion-proof", at, completed)), /operation evidence/);
    await assert.rejects(append({ ...completed, outputRef: "forged-output" }), /operation evidence/);
    await append(completed);
    assert.equal(state.status, "verifying");
    const bytes = await readFile(path, "utf8");
    for (const tampered of [bytes.replaceAll('"turnId":"turn-1"', '"turnId":"forged-turn"'),
      bytes.replaceAll('"outputRef":"output"', '"outputRef":"forged-output"')]) {
      await writeFile(path, tampered); await assert.rejects(ledger.read(), /operation evidence/);
    }
    await writeFile(path, bytes);
    await assert.rejects(new VersionedFileTaskLedger(path, { ...options, verifyProviderIdentity: undefined }).read(), /operation evidence/);
    await assert.rejects(new VersionedFileTaskLedger(path, { ...options, verifyCompletion: undefined }).read(), /operation evidence/);
    assert.deepEqual((await ledger.read()).state?.attempts[0].providerReceipts, state.attempts[0].providerReceipts);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

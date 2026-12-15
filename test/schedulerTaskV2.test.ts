import assert from "node:assert/strict";
import { access, appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import {
  FileScheduler,
  versionedTaskScheduledWork,
  versionedTaskRevisionWork,
  versionedTaskRevisionWorkFromId,
  versionedTaskCorrectionRestoreWork,
  versionedTaskSchedulerEvent,
  schedulerCapacityUsage,
  type ScheduledWorkV1,
  type VersionedScheduledWork,
  type VersionedSchedulerRevisionVerifier,
} from "../src/server/orchestration/scheduler.ts";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog,
  setRoleBinding, type ProviderCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import type { VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";

const at = "2026-10-09T00:00:00.000Z";
const accountRef = "account-" + "a".repeat(64);
const hash = (char: string) => char.repeat(64);

function makeConfig(root: string, model = "fixture/model", runId = "task-v2"): VersionedTaskExecutionConfig {
  const catalog: ProviderCatalog = savedSetupCodexCatalog([{ model, efforts: ["medium"], inputModalities: ["text"] }], at, accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), {
    id: "fixture-profile", version: 1, adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion,
    providerId: catalog.providerId, accountRef, model, effort: "medium", requiredInputModalities: ["text"],
  }, [catalog]);
  const profile = registry.profiles[0];
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, {
    scope: { kind: "global" }, role, profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash,
  }, ["fixture-project"]);
  const roles = {
    coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "fixture-project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "fixture-project" }),
  };
  const binding = createFinalizedRunBinding({
    runId, projectId: "fixture-project", taskClass: "code",
    permissionPolicy: { id: "approved-code", sha256: hash("b") }, configuration: { version: 1, hash: hash("c") }, roles,
    contractSha256: hash("d"), contextSha256: hash("e"), baseSha: "f".repeat(40),
    planner: { masterId: "master", threadId: "thread", turnId: "turn", callId: "call",
      workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: hash("1"),
      turnRequestSha256: hash("2"), profileHash: profile.hash },
  });
  return {
    schema: "negi-task-execution/2", runId: binding.runId, checkout: join(root, "checkout"),
    vault: join(root, "vault"), snapshot: join(root, "snapshot.json"), outputDir: join(root, "output"),
    schedulerPath: join(root, "scheduler.jsonl"),
    adapterLaunch: { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, executable: process.execPath },
    contextPack: { path: join(root, "context.txt"), sha256: binding.contextSha256 }, binding,
    verification: [{ requirement: "node", program: process.execPath, args: ["--version"], timeoutMs: 1000 }],
    resources: ["source-map"], approvedPlan: { proofDirectory: join(root, "approvals"),
      requestId: "00000000-0000-4000-8000-000000000002" },
  };
}

function legacyWork(id: string, checkout: string, overrides: Partial<ScheduledWorkV1> = {}): ScheduledWorkV1 {
  return { id, parentId: null, dependencies: [], role: "luna", checkout, checkoutMode: "read", resources: [], reserveUsd: 0, ...overrides };
}
function submitV1(work: ScheduledWorkV1, key = `submit:${work.id}`) {
  return { key, at, action: { type: "submit" as const, work } };
}
function submitV2(work: VersionedScheduledWork, key = `submit:${work.id}`) {
  return versionedTaskSchedulerEvent(work, key, at, { type: "submit", work });
}
async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "negi-scheduler-v2-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

async function revisionLease(root: string, verifyResultRevision?: VersionedSchedulerRevisionVerifier,
  mutate: (work: VersionedScheduledWork) => void = () => {}) {
  const config = makeConfig(root), work = versionedTaskScheduledWork(config, hash("9"));
  const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true, verifyResultRevision });
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 1 } } });
  await scheduler.append(submitV2(work)); await scheduler.claim(work.id, "original-claim");
  await scheduler.append(versionedTaskSchedulerEvent(work, "original-result", at,
    { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture:original", actualCostUsd: null }));
  const validation = versionedTaskRevisionWork(work, 1); mutate(validation);
  await scheduler.append(submitV2(validation)); await scheduler.claim(validation.id, "revision-claim");
  const event = versionedTaskSchedulerEvent(work, "revision-result", at, { type: "revalidate", workId: work.id,
    validationWorkId: validation.id, evidenceRef: "fixture:revised" });
  return { config, scheduler, work, validation, event };
}

test("V2 revision leases preserve every fixed authority and share one worker slot", async () => fixture(async root => {
  const work = versionedTaskScheduledWork(makeConfig(root, "future-model", "r".repeat(100)), hash("9"));
  const revision = versionedTaskRevisionWork(work, 99);
  const check = versionedTaskRevisionWork(work, 1, 99);
  assert.deepEqual(check, { ...work, id: `${work.id}:local-revision-1-check-99`, parentId: work.id, dependencies: [] });
  assert.deepEqual(versionedTaskRevisionWorkFromId(work, check.id), check);
  assert.deepEqual(versionedTaskRevisionWorkFromId(work, revision.id), revision);
  for (const attempt of [0, -1, 100, 1.1, NaN]) assert.throws(() => versionedTaskRevisionWork(work, 1, attempt), /attempt invalid/);
  for (const suffix of ["1-check-0", "1-check-100", "01-check-1", "1-check-01", "1-check-1-extra"])
    assert.throws(() => versionedTaskRevisionWorkFromId(work, `${work.id}:local-revision-${suffix}`), /identity invalid/);
  assert.deepEqual(revision, { ...work, id: `${work.id}:local-revision-99`, parentId: work.id, dependencies: [] });
  for (const number of [0, -1, 100, 1.1, NaN]) assert.throws(() => versionedTaskRevisionWork(work, number), /bounded revision/);
  assert.throws(() => versionedTaskRevisionWork(revision, 1), /root Task/);
  const f = await revisionLease(root, async () => true);
  assert.equal(schedulerCapacityUsage((await f.scheduler.read()).state!).workers, 1);
  assert.equal(schedulerCapacityUsage((await f.scheduler.read()).state!).global, 1);
  assert.equal((await f.scheduler.read()).state!.entries[0].status, "verified");
}));

test("V2 revalidation authenticates adoption and verification before append and on every replay", async () => fixture(async root => {
  const f = await revisionLease(root);
  const before = await readFile(f.config.schedulerPath, "utf8");
  await assert.rejects(f.scheduler.append(f.event), /authority unavailable/);
  assert.equal(await readFile(f.config.schedulerPath, "utf8"), before);
  const rejected = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: async () => false });
  await assert.rejects(rejected.append(f.event), /authority unavailable/);
  const seen: string[] = [];
  const verified = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: async review => {
    const parent = review.state.entries.find(e => e.work.id === f.work.id)!;
    const child = review.state.entries.find(e => e.work.id === review.event.action.validationWorkId)!;
    assert.equal(parent.evidenceRef, "fixture:original"); assert.equal(child.claimKey, "revision-claim");
    assert.equal(child.status, "running"); assert.equal(review.event.action.evidenceRef, "fixture:revised");
    seen.push(child.claimKey!); child.work.resources = []; // The callback sees a copy of the saved prefix.
    return true; // Synthetic authority only; no signed revision writer exists yet.
  } });
  await verified.append(f.event);
  await verified.append(versionedTaskSchedulerEvent(f.validation, "revision-settle", at,
    { type: "settle", workId: f.validation.id, outcome: "verified", evidenceRef: "fixture:revised", actualCostUsd: null }));
  const replay = await verified.read();
  assert.equal(replay.state!.entries[0].evidenceRef, "fixture:revised");
  assert.deepEqual(replay.state!.entries[1].work.resources, f.work.resources);
  assert.equal(schedulerCapacityUsage(replay.state!).global, 0); assert.ok(seen.length >= 3);
  let mixedChecks = 0, mixedAudits = 0, acceptedChecks = 1;
  const mixed = new FileScheduler(f.config.schedulerPath, { versionedTasks: true,
    verifyResultRevision: async () => ++mixedChecks <= acceptedChecks,
    journal: { withStorage: read => read(), audit: async () => { mixedAudits++; }, appendIntent: async () => assert.fail("read must not append") },
  }).usingTask3Step(async () => assert.fail("V2 must use its own verifier"), read => read());
  await assert.rejects(mixed.read(), /authority unavailable/);
  assert.equal(mixedChecks, 2, "a V2 authority still receives both passes with the step verifier registered");
  mixedChecks = 0; acceptedChecks = 2;
  let inspections = 0;
  await assert.rejects(mixed.inspectStableState(async state => {
    inspections++;
    assert.equal(mixedChecks, 2, "mixed history closes its first read before inspection");
    assert.equal(state?.entries[0]?.evidenceRef, "fixture:revised");
  }), /authority unavailable/);
  assert.equal(inspections, 1);
  assert.equal(mixedChecks, 3, "mixed history starts a fresh checked read after inspection");
  mixedChecks = mixedAudits = 0; acceptedChecks = 4;
  await mixed.inspectStableState(async state => {
    assert.equal(mixedChecks, 2);
    assert.equal(state?.entries[0]?.evidenceRef, "fixture:revised");
  }, { auditAfterAuthority: true });
  assert.equal(mixedChecks, 4);
  assert.equal(mixedAudits, 3, "the final journal check also follows mixed-history authority");
  await assert.rejects(new FileScheduler(f.config.schedulerPath).read(), /authority unavailable/);
  await assert.rejects(rejected.read(), /authority unavailable/);
  // A duplicate append also reauthenticates the persisted revision, even if it would otherwise return early.
  await assert.rejects(rejected.append(f.event), /authority unavailable/);
}));

test("V2 candidate abandonment has a distinct authority gate and preserves the parent while releasing its own slot", async () => {
  for (const unknown of [false, true]) await fixture(async root => {
    const f = await revisionLease(root), parent = (await f.scheduler.read()).state!.entries[0];
    if (unknown) await f.scheduler.append(versionedTaskSchedulerEvent(f.validation, "candidate-unknown", at,
      { type: "unknown", workId: f.validation.id, reason: "Fixture lost observation after a confirmed result" }));
    const action = { type: "abandon_revision_candidate" as const, workId: f.validation.id, evidenceRef: "fixture:signed-abandonment" };
    const event = versionedTaskSchedulerEvent(f.validation, "candidate-abandon", at, action), before = await readFile(f.config.schedulerPath);
    await assert.rejects(f.scheduler.append(event), /abandonment authority unavailable/);
    await assert.rejects(f.scheduler.append({ key: "legacy-abandon", at, action }), /requires a V2 event/);
    assert.deepEqual(await readFile(f.config.schedulerPath), before);
    let checked = 0;
    const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyRevisionCandidateAbandon: async review => {
      assert.equal(review.state.entries[1].claimKey, "revision-claim");
      assert.equal(review.state.entries[1].status, unknown ? "needs_reconciliation" : "running");
      assert.deepEqual(review.event, event); checked++; return true;
    } });
    await assert.rejects(scheduler.append(versionedTaskSchedulerEvent(f.work, "abandon-root", at,
      { ...action, workId: f.work.id })), /claimed local revision/);
    await scheduler.append(event);
    const state = (await scheduler.read()).state!;
    assert.deepEqual(state.entries[0], parent); assert.equal(state.entries[1].status, "cancelled");
    assert.equal(state.entries[1].actualCostUsd, null); assert.equal(state.entries[1].evidenceRef, action.evidenceRef);
    assert.equal(schedulerCapacityUsage(state).workers, 0); assert.ok(checked >= 2);
    await scheduler.append(event); assert.deepEqual(await readFile(f.config.schedulerPath), Buffer.concat([before, Buffer.from(JSON.stringify(event) + "\n")]));
    await assert.rejects(new FileScheduler(f.config.schedulerPath, { versionedTasks: true }).read(), /abandonment authority unavailable/);
    await assert.rejects(new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyRevisionCandidateAbandon: async () => false }).read(), /abandonment authority unavailable/);
  });
});

for (const field of ["config", "binding", "account", "policy-id", "policy-hash", "checkout", "resources", "parent", "dependencies"] as const)
  test(`V2 revision rejects a validation lease with changed ${field} before invoking authority`, async () => fixture(async root => {
    let called = 0;
    const f = await revisionLease(root, async () => { called++; return true; }, work => {
      if (field === "config") work.configSha256 = hash("8");
      else if (field === "binding") work.bindingHash = hash("8");
      else if (field === "account") work.accountRef = "account-" + hash("8");
      else if (field === "policy-id") work.permissionPolicy.id = "other-policy";
      else if (field === "policy-hash") work.permissionPolicy.sha256 = hash("8");
      else if (field === "checkout") work.checkout = join(root, "other-checkout");
      else if (field === "resources") work.resources = [];
      else if (field === "parent") work.parentId = null;
      else work.dependencies = ["task-v2"];
    });
    const before = await readFile(f.config.schedulerPath, "utf8");
    await assert.rejects(f.scheduler.append(f.event), /matching validation participant/);
    assert.equal(called, 0); assert.equal(await readFile(f.config.schedulerPath, "utf8"), before);
  }));

test("V2 revision rejects omitted, queued and unknown validation leases including forged replay", async () => fixture(async root => {
  let called = 0;
  const f = await revisionLease(root, async () => { called++; return true; });
  for (const evidenceRef of [null, "", "wrong\nref", "x".repeat(4097)])
    await assert.rejects(f.scheduler.append({ ...f.event, key: "invalid-ref", action: { ...f.event.action, evidenceRef } } as never),
      /evidence reference invalid/);
  await assert.rejects(f.scheduler.append(versionedTaskSchedulerEvent(f.work, "missing-child", at,
    { type: "revalidate", workId: f.work.id, evidenceRef: "fixture:revised" })), /matching validation participant/);
  const queued = versionedTaskRevisionWork(f.work, 2); await f.scheduler.append(submitV2(queued));
  await assert.rejects(f.scheduler.append({ ...f.event, key: "queued-child", action: { ...f.event.action,
    validationWorkId: queued.id } } as typeof f.event), /matching validation participant/);
  await f.scheduler.append(versionedTaskSchedulerEvent(f.validation, "child-unknown", at,
    { type: "unknown", workId: f.validation.id, reason: "fixture process status unknown" }));
  await assert.rejects(f.scheduler.append(f.event), /lease does not match/);
  assert.equal(called, 0);
  await appendFile(f.config.schedulerPath, JSON.stringify(f.event) + "\n");
  await assert.rejects(f.scheduler.read(), /lease does not match/); assert.equal(called, 0);
}));

test("V2 factory derives a strict worker record from the fixed config", async () => {
  await fixture(async root => {
    const config = makeConfig(root), work = versionedTaskScheduledWork(config, hash("9"));
    assert.deepEqual(Object.keys(work), ["schema", "id", "parentId", "dependencies", "checkout", "resources",
      "reserveUsd", "logicalRole", "slotClass", "permissionPolicy", "configSha256", "bindingHash", "accountRef"]);
    assert.equal(work.schema, "negi-scheduled-task/2");
    assert.equal(work.id, config.runId);
    assert.equal(work.bindingHash, config.binding.hash);
    assert.equal(work.accountRef, config.binding.roles.implementer.profile.accountRef);
    assert.deepEqual(work.permissionPolicy, { id: config.binding.permissionPolicy.id,
      sha256: config.binding.permissionPolicy.sha256, checkoutMode: "write" });
    assert.deepEqual(work.resources, [{ name: "source-map", mode: "write" }]);
    for (const key of ["role", "checkoutMode", "execution", "taskMode", "masterOwner", "model", "profile"]) {
      assert.equal(key in work, false, `legacy or model alias ${key}`);
    }
  });
});

test("default scheduler reads V2 but refuses V2 writes before creating a path", async () => {
  await fixture(async root => {
    const config = makeConfig(root), work = versionedTaskScheduledWork(config, hash("9"));
    const missingPath = join(root, "missing", "scheduler.jsonl");
    await assert.rejects(new FileScheduler(missingPath).append(submitV2(work)), /versionedTasks:true/);
    await assert.rejects(access(join(root, "missing")));

    const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
    await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
      roleLimits: { planners: 1, workers: 1 } } });
    await scheduler.append(submitV2(work));
    await assert.rejects(scheduler.append({ ...submitV2(work), taskBinding: {
      ...submitV2(work).taskBinding, bindingHash: hash("8") } }), /binding differs/);
    await assert.rejects(scheduler.append({ key: submitV2(work).key, at,
      action: { type: "submit", work } } as never), /version mismatch/);
    const read = await new FileScheduler(config.schedulerPath).read();
    assert.equal(read.state?.entries[0].work.schema, "negi-scheduled-task/2");
    await assert.rejects(new FileScheduler(config.schedulerPath).claim(work.id, "default-claim"), /versionedTasks:true/);
  });
});

test("V2 headers are mandatory, exact, and cannot cross legacy work", async () => {
  await fixture(async root => {
    const config = makeConfig(root), work = versionedTaskScheduledWork(config, hash("9"));
    const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
    await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 2, budgetUsd: 0,
      roleLimits: { planners: 1, workers: 2 } } });
    const badHeader = { ...submitV2(work, "bad-header"), taskBinding: { ...submitV2(work, "other").taskBinding,
      configSha256: hash("8") } };
    await assert.rejects(scheduler.append(badHeader), /binding differs/);
    await assert.rejects(scheduler.append({ key: "missing-header", at, action: { type: "submit", work } } as never), /version mismatch/);
    await assert.rejects(scheduler.append({ schema: "negi-scheduler-event/2", key: "legacy-under-v2", at,
      taskBinding: { configSha256: hash("9"), bindingHash: hash("7"), accountRef },
      action: { type: "submit", work: legacyWork("legacy", join(root, "legacy")) } } as never), /version mismatch/);
    await scheduler.append(submitV2(work));
    await assert.rejects(scheduler.append({ schema: "negi-scheduler-event/2", key: "bad-settle", at,
      taskBinding: { ...submitV2(work).taskBinding, bindingHash: hash("8") }, action: { type: "settle", workId: work.id,
        outcome: "verified", evidenceRef: "fixture:bad", actualCostUsd: null } }), /binding differs/);
    await assert.rejects(scheduler.append({ schema: "negi-scheduler-event/2", key: "configure-v2", at,
      taskBinding: submitV2(work).taskBinding, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0 } } as never), /unversioned/);
  });
});

test("V1 and V2 coexist while V2 unknown retains the shared worker and checkout write conflicts", async () => {
  await fixture(async root => {
    const config = makeConfig(root), work = versionedTaskScheduledWork(config, hash("9"));
    const legacy = legacyWork("legacy", work.checkout);
    const other = legacyWork("other", join(root, "other"));
    const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
    await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
      roleLimits: { planners: 1, workers: 1 } } });
    await scheduler.append(submitV1(legacy));
    await scheduler.append(submitV2(work));
    await scheduler.append(submitV1(other));
    await scheduler.claim(legacy.id, "legacy-claim");
    assert.equal(await scheduler.tryClaim(work.id, "v2-conflict"), null);
    await scheduler.append({ key: "legacy-settle", at, action: { type: "settle", workId: legacy.id,
      outcome: "verified", evidenceRef: "fixture:legacy", actualCostUsd: null } });
    await scheduler.claim(work.id, "v2-claim");
    await scheduler.append(versionedTaskSchedulerEvent(work, "v2-unknown", at,
      { type: "unknown", workId: work.id, reason: "fixture disconnected" }));
    assert.deepEqual(schedulerCapacityUsage((await scheduler.read()).state!).global, 1);
    assert.deepEqual(schedulerCapacityUsage((await scheduler.read()).state!).workers, 1);
    assert.equal(await scheduler.tryClaim(other.id, "other-held"), null);
    await scheduler.append(versionedTaskSchedulerEvent(work, "v2-reconcile", at,
      { type: "reconcile", workId: work.id, outcome: "verified", evidenceRef: "fixture:recovered", actualCostUsd: null }));
    const final = await scheduler.read();
    assert.equal(final.state?.entries.find(entry => entry.work.id === work.id)?.status, "verified");
    assert.equal(schedulerCapacityUsage(final.state!).global, 0);
    assert.equal(schedulerCapacityUsage(final.state!).workers, 0);
    await assert.rejects(scheduler.append(versionedTaskSchedulerEvent(work, "v2-unimplemented-revision", at,
      { type: "revalidate", workId: work.id, evidenceRef: "fixture:must-not-revalidate" })), /matching validation participant/);
    await scheduler.claim(other.id, "other-claim");
  });
});

test("malformed V2 aliases, permissions, and injected capacity fields fail closed", async () => {
  await fixture(async root => {
    const config = makeConfig(root), work = versionedTaskScheduledWork(config, hash("9"));
    const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
    await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 2, budgetUsd: 0,
      roleLimits: { planners: 1, workers: 2 } } });
    assert.throws(() => submitV2({ ...work, role: "sol" } as never), /fields invalid/);
    assert.throws(() => submitV2({ ...work, permissionPolicy: { ...work.permissionPolicy,
      checkoutMode: "read" } } as never), /permission policy invalid/);
    assert.throws(() => submitV2({ ...work, slotClass: "planner" } as never), /fields invalid/);
    assert.throws(() => submitV2({ ...work, model: "fixture/model" } as never), /fields invalid/);
    await assert.rejects(scheduler.append({ schema: "negi-scheduler-event/2", key: "bad-task-binding", at,
      taskBinding: { configSha256: hash("9"), bindingHash: "bad", accountRef }, action: { type: "submit", work } } as never), /task binding values invalid/);
  });
});

test("V2 worker capacity is independent of the selected profile name", async () => {
  await fixture(async root => {
    const first = versionedTaskScheduledWork(makeConfig(root, "fixture/one", "task-v2-one"), hash("1"));
    const second = versionedTaskScheduledWork(makeConfig(root, "fixture/two", "task-v2-two"), hash("2"));
    const scheduler = new FileScheduler(join(root, "scheduler.jsonl"), { versionedTasks: true });
    await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
      roleLimits: { planners: 1, workers: 1 } } });
    await scheduler.append(submitV2(first));
    await scheduler.append(submitV2(second));
    await scheduler.claim(first.id, "first-claim");
    assert.equal(await scheduler.tryClaim(second.id, "second-claim"), null);
    await scheduler.append(versionedTaskSchedulerEvent(first, "first-settle", at,
      { type: "settle", workId: first.id, outcome: "verified", evidenceRef: "fixture:one", actualCostUsd: null }));
    assert.equal((await scheduler.tryClaim(second.id, "second-claim"))?.work.id, second.id);
  });
});

test("correction restore factory is a purpose bound root child and rejects masquerading IDs", async () => fixture(async root => {
  const parent = versionedTaskScheduledWork(makeConfig(root, "fixture/restore", "restore-root"), hash("9"));
  const operationId = "00000000-0000-4000-8000-000000000003";
  const restore = versionedTaskCorrectionRestoreWork(parent, operationId);
  assert.deepEqual(restore, { ...parent, id: `correction-restore-${operationId}`, parentId: parent.id,
    dependencies: [], purpose: "correction_restore" });
  assert.equal(restore.checkout, parent.checkout);
  assert.deepEqual(restore.resources, parent.resources);
  assert.equal(restore.reserveUsd, parent.reserveUsd);
  assert.deepEqual(restore.permissionPolicy, parent.permissionPolicy);
  assert.equal(restore.configSha256, parent.configSha256);
  assert.equal(restore.bindingHash, parent.bindingHash);
  assert.equal(restore.accountRef, parent.accountRef);
  for (const id of ["", "not-a-uuid", "00000000-0000-4000-8000-00000000000A"])
    assert.throws(() => versionedTaskCorrectionRestoreWork(parent, id), /UUID operation/);
  assert.throws(() => versionedTaskCorrectionRestoreWork(versionedTaskRevisionWork(parent, 1), operationId), /root Task/);
  assert.throws(() => versionedTaskSchedulerEvent({ ...restore, purpose: undefined } as never, "masquerade", at,
    { type: "submit", work: { ...restore, purpose: undefined } as never }), /purpose or identity/);
  assert.throws(() => versionedTaskSchedulerEvent({ ...parent, purpose: "correction_restore" } as never, "purpose", at,
    { type: "submit", work: { ...parent, purpose: "correction_restore" } as never }), /purpose or identity/);
}));

test("correction restore submit binds the root and cannot use revision, model, or unsubmitted paths", async () => fixture(async root => {
  const config = makeConfig(root, "fixture/restore", "restore-root"), parent = versionedTaskScheduledWork(config, hash("9"));
  const operationId = "00000000-0000-4000-8000-000000000004", restore = versionedTaskCorrectionRestoreWork(parent, operationId);
  const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 2, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 2 } } });
  await scheduler.append(submitV2(parent)); await scheduler.claim(parent.id, "root-claim");
  await scheduler.append(versionedTaskSchedulerEvent(parent, "root-settle", at,
    { type: "settle", workId: parent.id, outcome: "verified", evidenceRef: "fixture:root", actualCostUsd: null }));
  const forged = { ...restore, checkout: join(root, "other-checkout") };
  await assert.rejects(scheduler.append(submitV2(forged, "forged-restore")), /root Task binding/);
  await assert.rejects(scheduler.append(versionedTaskSchedulerEvent(restore, "restore-close", at,
    { type: "close_unsubmitted", work: restore, evidenceRef: "user:preflight-close-00000000-0000-4000-8000-000000000005" })), /cannot close/);
  await scheduler.append(submitV2(restore));
  assert.equal(await scheduler.startNext("restore-pump"), null);
  await scheduler.claim(restore.id, "restore-claim");
  for (const [key, action] of [
    ["restore-revalidate", { type: "revalidate", workId: restore.id, evidenceRef: "fixture:revalidate" }],
    ["restore-invalidate", { type: "invalidate", workId: restore.id, evidenceRef: "fixture:invalidate", reason: "fixture" }],
    ["restore-abandon", { type: "abandon_revision_candidate", workId: restore.id, evidenceRef: "fixture:abandon" }],
  ] as const) {
    await assert.rejects(scheduler.append(versionedTaskSchedulerEvent(restore, key, at, action)), /bounded lifecycle/);
  }
  const cancelled = versionedTaskCorrectionRestoreWork(parent, "00000000-0000-4000-8000-000000000006");
  await scheduler.append(submitV2(cancelled));
  await scheduler.append(versionedTaskSchedulerEvent(cancelled, "restore-cancel", at,
    { type: "cancel_queued", workId: cancelled.id, reason: "fixture cancel" }));
  assert.equal((await scheduler.read()).state!.entries.find(entry => entry.work.id === cancelled.id)?.status, "cancelled");
}));

test("correction restore holds unknown capacity and requires trusted terminal authority on append and replay", async () => fixture(async root => {
  const config = makeConfig(root, "fixture/restore", "restore-root"), parent = versionedTaskScheduledWork(config, hash("9"));
  const restore = versionedTaskCorrectionRestoreWork(parent, "00000000-0000-4000-8000-000000000007");
  const other = versionedTaskScheduledWork(makeConfig(root, "fixture/other", "other-root"), hash("8"));
  const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 2, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 2 } } });
  await scheduler.append(submitV2(parent)); await scheduler.claim(parent.id, "root-claim");
  await scheduler.append(versionedTaskSchedulerEvent(parent, "root-settle", at,
    { type: "settle", workId: parent.id, outcome: "verified", evidenceRef: "fixture:root", actualCostUsd: null }));
  await scheduler.append(submitV2(restore)); await scheduler.append(submitV2(other)); await scheduler.claim(restore.id, "restore-claim");
  await scheduler.append(versionedTaskSchedulerEvent(restore, "restore-unknown", at,
    { type: "unknown", workId: restore.id, reason: "fixture lost native observation" }));
  assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).workers, 1);
  assert.equal((await scheduler.tryClaim(other.id, "other-claim")), null);
  const terminal = versionedTaskSchedulerEvent(restore, "restore-reconcile", at,
    { type: "reconcile", workId: restore.id, outcome: "verified", evidenceRef: "fixture:released", actualCostUsd: null });
  const before = await readFile(config.schedulerPath, "utf8");
  await assert.rejects(scheduler.append(terminal), /authority unavailable/);
  assert.equal(await readFile(config.schedulerPath, "utf8"), before);
  const trusted = new FileScheduler(config.schedulerPath, { versionedTasks: true, verifyCorrectionRestore: async review => {
    assert.equal(review.path, trusted.path); // callback receives the registered path, not a payload path
    assert.equal(review.event.action.type, "reconcile");
    assert.equal(review.work.id, restore.id);
    assert.equal(review.state.entries.find(entry => entry.work.id === restore.id)?.status, "needs_reconciliation");
    return true;
  } });
  await trusted.append(terminal);
  assert.equal((await trusted.read()).state!.entries.find(entry => entry.work.id === restore.id)?.status, "verified");
  assert.equal((await trusted.tryClaim(other.id, "other-claim"))?.work.id, other.id);
  await assert.rejects(new FileScheduler(config.schedulerPath, { versionedTasks: true }).read(), /correction restore authority/);
}));

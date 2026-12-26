import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { test } from "node:test";
import {
  FileScheduler,
  schedulerCapacityUsage,
  versionedTaskScheduledWork,
  type ScheduledWorkV1,
  type SchedulerJournal,
} from "../src/server/orchestration/scheduler.ts";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding,
  type ProviderCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import type { VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import { createTypedExecutionCatalog, createTypedTaskExecutionConfig, type TypedTaskExecutionConfig } from "../src/server/orchestration/typedTaskExecutionConfig.ts";
import { createParameterSchema, createTypedExecutionProfile, createTypedProviderCatalog } from "../src/server/orchestration/providerExecutionContract.ts";
import { createExecutionPolicy, createExecutionRoleBinding, createRoleDefinition, createWorkflowTemplate,
  type SettingVersionRef } from "../src/server/orchestration/executionAssignment.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { createSourcedExecutionAssignment } from "../src/server/orchestration/sourcedExecutionAssignment.ts";
import { matchesTask3RecordedWork, task3ScheduledWork, task3SchedulerEvent, task3WorkSha256,
  type Task3ScheduledWork } from "../src/server/orchestration/task3SchedulerWork.ts";

const at = "2026-10-23T00:00:00.000Z";
const sha = (char: string) => char.repeat(64);
const ref = (value: { id: string; version: number; hash: string }): SettingVersionRef => ({
  id: value.id, version: value.version, hash: value.hash,
});
const journal: SchedulerJournal = { withStorage: run => run(), audit: async () => {}, appendIntent: async () => {} };

async function fixture(run: (root: string) => Promise<void>) {
  const temp = resolve(tmpdir()), root = resolve(await mkdtemp(join(temp, "negi-task3-scheduler-core-")));
  const relativeRoot = relative(temp, root);
  assert.ok(relativeRoot && !relativeRoot.startsWith("..") && !isAbsolute(relativeRoot), "fixture must stay inside os.tmpdir()");
  try { await run(root); }
  finally {
    const target = resolve(root), relativeTarget = relative(temp, target);
    assert.equal(target, root); assert.ok(relativeTarget && !relativeTarget.startsWith("..") && !isAbsolute(relativeTarget));
    assert.notEqual(target, temp); await rm(target, { recursive: true, force: true });
  }
}

function typedConfig(root: string, tag: string, accountRef = "account-" + "a".repeat(64)): TypedTaskExecutionConfig {
  const parameterSchema = createParameterSchema({ id: "parameters-core", version: 1, definitions: [] });
  const catalog = createTypedProviderCatalog({ adapterId: "adapter-core", adapterVersion: "v1", providerId: "provider-core",
    accountRef, accountIdentity: "verified", observedAt: at, models: [{ model: "model-core", inputModalities: ["text"],
      executionCapabilities: ["thread-inspection", "read-only-tool-isolation", "workspace-write"], parameterSchema }] });
  const profile = createTypedExecutionProfile({ id: `profile-${tag}`, version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef, model: "model-core",
    requiredInputModalities: ["text"], requiredCapabilities: [], parameters: {} }, catalog);
  const planner = createRoleDefinition({ id: "role-planner-core", version: 1, title: "Planner", instructions: "Plan the task.",
    inputs: ["request"], outputs: ["plan"], requiredInputModalities: ["text"], requiredCapabilities: ["thread-inspection"], access: "read-only" });
  const reader = createRoleDefinition({ id: "role-reader-core", version: 1, title: "Reader", instructions: "Inspect the approved work.",
    inputs: ["request"], outputs: ["notes"], requiredInputModalities: ["text"], requiredCapabilities: ["read-only-tool-isolation"], access: "read-only" });
  const writer = createRoleDefinition({ id: "role-writer-core", version: 1, title: "Writer", instructions: "Edit the approved work.",
    inputs: ["notes"], outputs: ["diff"], requiredInputModalities: ["text"], requiredCapabilities: ["workspace-write"], access: "workspace-write" });
  const workflow = createWorkflowTemplate({ id: `workflow-${tag}`, version: 1, title: "Read and write", steps: [
    { id: "read-step", role: ref(reader), dependsOn: [], contextFrom: [] },
    { id: "write-step", role: ref(writer), dependsOn: ["read-step"], contextFrom: ["read-step"] },
  ] });
  const policy = createExecutionPolicy({ id: "policy-core", version: 1, filesystem: "workspace-write", network: "denied",
    tools: ["provider-native"], verificationRequirements: ["fixed-check"], humanReview: "required" });
  const global = { kind: "global" as const }, project = { kind: "project" as const, projectId: `project-${tag}` };
  const bindings = [planner, reader, writer].map(role => createExecutionRoleBinding({ id: `binding-${tag}-${role.id}`,
    version: 1, scope: global, role: ref(role), profile }));
  const settings = createExecutionSettings({ version: 1, previousSettingsHash: null, roles: [planner, reader, writer],
    workflows: [workflow], profiles: [profile], bindings, policies: [policy], catalogs: [catalog],
    selectedBindings: bindings.map(binding => ref(binding)), selections: [
      { scope: global, planner: ref(planner), workflow: ref(workflow), policy: ref(policy) },
      { scope: project, planner: ref(planner), workflow: ref(workflow), policy: ref(policy) },
    ] });
  const configuration = { version: 1, hash: sha("c") };
  const assignment = createSourcedExecutionAssignment({ runId: `task-${tag}`, projectId: `project-${tag}`, configuration,
    contractSha256: sha("d"), contextSha256: sha("e"), baseSha: "f".repeat(40),
    planner: { role: ref(planner), masterId: `master-${tag}`, threadId: `planner-thread-${tag}`, turnId: `turn-${tag}`,
      callId: `call-${tag}`, workId: "master-11111111-1111-4111-8111-111111111111", settingsSha256: settings.hash,
      turnRequestSha256: sha("1"), profileHash: profile.hash, evidenceRef: `planner-proof-${tag}` },
  }, { source: { requestId: "11111111-1111-4111-8111-111111111111", configuration, previewSha256: sha("6"),
    settingsHash: settings.hash }, settings });
  const schedulerPath = join(root, "scheduler.jsonl");
  const catalogSource = createTypedExecutionCatalog({ path: join(root, `${tag}-catalog.json`), catalogs: [catalog] });
  return createTypedTaskExecutionConfig({ runId: assignment.runId, projectId: assignment.projectId,
    checkout: join(root, `${tag}-checkout`), vault: join(root, `${tag}-vault`), snapshot: join(root, `${tag}-snapshot.json`),
    outputDir: join(root, `${tag}-output`), schedulerPath, assignment, catalog: catalogSource,
    contract: { path: join(root, `${tag}-contract.md`), sha256: assignment.contractSha256 },
    context: { path: join(root, `${tag}-context.txt`), sha256: assignment.contextSha256 },
    approvedPlan: { proofDirectory: join(root, `${tag}-approvals`), path: join(root, `${tag}-approvals`, "plan.txt"),
      requestId: "22222222-2222-4222-8222-222222222222", sha256: sha("7") } });
}

function versionedConfig(root: string): VersionedTaskExecutionConfig {
  const accountRef = "account-" + "b".repeat(64), catalog: ProviderCatalog = savedSetupCodexCatalog(
    [{ model: "legacy-model", efforts: ["medium"], inputModalities: ["text"] }], at, accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "legacy-profile", version: 1,
    adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, providerId: catalog.providerId,
    accountRef, model: "legacy-model", effort: "medium", requiredInputModalities: ["text"] }, [catalog]);
  const profile = registry.profiles[0]!;
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, {
    scope: { kind: "global" }, role, profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash,
  }, ["legacy-project"]);
  const roles = {
    coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "legacy-project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "legacy-project" }),
  };
  const binding = createFinalizedRunBinding({ runId: "legacy-v2", projectId: "legacy-project", taskClass: "code",
    permissionPolicy: { id: "legacy-policy", sha256: sha("3") }, configuration: { version: 1, hash: sha("4") }, roles,
    contractSha256: sha("5"), contextSha256: sha("6"), baseSha: "7".repeat(40),
    planner: { masterId: "master", threadId: "planner", turnId: "turn", callId: "call",
      workId: "master-22222222-2222-4222-8222-222222222222", settingsSha256: sha("8"), turnRequestSha256: sha("9"), profileHash: profile.hash },
  });
  return { schema: "negi-task-execution/2", runId: binding.runId, checkout: join(root, "v2-checkout"),
    vault: join(root, "v2-vault"), snapshot: join(root, "v2-snapshot.json"), outputDir: join(root, "v2-output"),
    schedulerPath: join(root, "scheduler.jsonl"), adapterLaunch: { adapterId: catalog.adapterId,
      adapterVersion: catalog.adapterVersion, executable: process.execPath },
    contextPack: { path: join(root, "v2-context.txt"), sha256: binding.contextSha256 }, binding,
    verification: [{ requirement: "node", program: process.execPath, args: ["--version"], timeoutMs: 1000 }],
    resources: [], approvedPlan: { proofDirectory: join(root, "v2-approvals"), requestId: "33333333-3333-4333-8333-333333333333" } };
}

function trustedScheduler(path: string, verify: (review: { work: Task3ScheduledWork; event: unknown; state: unknown }) => Promise<boolean> = async () => true) {
  return new FileScheduler(path, { versionedTasks: true, journal }).usingTask3(verify);
}
function legacyWork(id: string, checkout: string, role: ScheduledWorkV1["role"], checkoutMode: ScheduledWorkV1["checkoutMode"]): ScheduledWorkV1 {
  return { id, parentId: null, dependencies: [], role, checkout, checkoutMode, resources: [], reserveUsd: 0 };
}

const claimChildSource = String.raw`
const [moduleUrl,path,workId,key]=process.argv.slice(1);
const {FileScheduler}=await import(moduleUrl);
const journal={withStorage:run=>run(),audit:async()=>{},appendIntent:async()=>{}};
const scheduler=new FileScheduler(path,{versionedTasks:true,journal}).usingTask3(async()=>true);
const entry=await scheduler.tryClaim(workId,key);
process.stdout.write(entry?'running':'queued');
`;
function childClaim(path: string, workId: string, key: string) {
  const moduleUrl = new URL("../src/server/orchestration/scheduler.ts", import.meta.url).href;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", claimChildSource, moduleUrl, path, workId, key],
    { cwd: process.cwd(), env: process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "", error = "";
  child.stdout.on("data", value => { output += value; }); child.stderr.on("data", value => { error += value; });
  const exited = new Promise<void>((resolveExit, rejectExit) => {
    child.on("error", rejectExit);
    child.on("exit", (code, signal) => code === 0 && signal === null ? resolveExit() : rejectExit(Error(`child claim exit ${code}/${signal}: ${error}`)));
  });
  void exited.catch(() => {});
  return { exited, output: () => output };
}

test("Task3 read and write steps share V1 planner, V2, worker, checkout and account admission", async () => fixture(async root => {
  const config = typedConfig(root, "mixed"), read = task3ScheduledWork(config, "read-step"), write = task3ScheduledWork(config, "write-step");
  const v2 = versionedTaskScheduledWork(versionedConfig(root), sha("a"));
  const planner = legacyWork("legacy-planner", join(root, "planner-checkout"), "astra", "read");
  const scheduler = trustedScheduler(config.schedulerPath);
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 3, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 2 } } });
  await scheduler.append({ key: "planner-submit", at, action: { type: "submit", work: planner } });
  await scheduler.append(task3SchedulerEvent(read, "read-submit", at, { type: "submit", work: read }));
  await scheduler.append(task3SchedulerEvent(write, "write-submit", at, { type: "submit", work: write }));
  await scheduler.append({ schema: "negi-scheduler-event/2", key: "v2-submit", at,
    taskBinding: { configSha256: v2.configSha256, bindingHash: v2.bindingHash, accountRef: v2.accountRef },
    action: { type: "submit", work: v2 } });
  await scheduler.claim(planner.id, "planner-claim");
  await scheduler.claim(read.id, "read-claim");
  await scheduler.claim(v2.id, "v2-claim");
  const active = (await scheduler.read()).state!;
  assert.deepEqual(schedulerCapacityUsage(active), { global: 3, planners: 1, workers: 2, waitingWorkers: 0, unresolved: 0, legacyUnphased: 0 });
  assert.equal(await scheduler.tryClaim(write.id, "same-account-blocked"), null, "account write resource blocks another Task3 step");
  await scheduler.append(task3SchedulerEvent(read, "read-settle", at,
    { type: "settle", workId: read.id, outcome: "verified", evidenceRef: "fixture:read", actualCostUsd: null }));
  assert.equal((await scheduler.tryClaim(write.id, "writer-after-release"))?.work.id, write.id);
}));

test("Task3 checkout read/write claims and account claims use shared resource conflict rules", async () => fixture(async root => {
  const config = typedConfig(root, "resource-a"), read = task3ScheduledWork(config, "read-step");
  const otherConfig = typedConfig(root, "resource-b");
  const sameAccountDifferentCheckout = task3ScheduledWork(otherConfig, "read-step");
  const legacyRead = legacyWork("legacy-read", config.checkout, "luna", "read");
  const legacyWrite = legacyWork("legacy-write", config.checkout, "sol", "write");
  const scheduler = trustedScheduler(config.schedulerPath);
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 4, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 3 } } });
  for (const work of [read, sameAccountDifferentCheckout]) await scheduler.append(task3SchedulerEvent(work, `submit-${work.id}`, at,
    { type: "submit", work }));
  await scheduler.append({ key: "legacy-read-submit", at, action: { type: "submit", work: legacyRead } });
  await scheduler.append({ key: "legacy-write-submit", at, action: { type: "submit", work: legacyWrite } });
  await scheduler.claim(read.id, "task3-read-claim");
  await scheduler.claim(legacyRead.id, "legacy-read-claim");
  assert.equal(await scheduler.tryClaim(legacyWrite.id, "legacy-write-blocked"), null,
    "writer conflicts with the active Task3 read checkout claim");
  assert.equal(await scheduler.tryClaim(sameAccountDifferentCheckout.id, "account-blocked"), null,
    "same account conflicts even when the checkout differs");
  assert.equal(read.permissionPolicy.checkoutMode, "read");
  assert.equal(task3ScheduledWork(config, "write-step").permissionPolicy.checkoutMode, "write");
}));

test("Task3 event binding, strict fields, verifier, journal and unknown retention fail closed", async () => fixture(async root => {
  const config = typedConfig(root, "events"), work = task3ScheduledWork(config, "read-step"), path = config.schedulerPath;
  const submit = task3SchedulerEvent(work, "task3-submit", at, { type: "submit", work });
  assert.deepEqual(submit.taskBinding, { configSha256: work.configSha256, bindingHash: work.bindingHash,
    accountRef: work.accountRef, workSha256: task3WorkSha256(work) });
  assert.throws(() => task3SchedulerEvent({ ...work, role: "luna" } as never, "alias", at,
    { type: "submit", work } as never), /fields invalid/);
  assert.throws(() => task3SchedulerEvent(work, "revision", at,
    { type: "revalidate", workId: work.id, evidenceRef: "fixture:forbidden" } as never), /action type unsupported/);

  const noJournal = new FileScheduler(path).usingTask3(async () => true);
  await assert.rejects(noJournal.append(submit), /verifier and journal/);
  const noVerifier = new FileScheduler(path, { journal });
  assert.throws(() => noVerifier.assertTask3Writer(), /step verifier/);
  const stepWriter = new FileScheduler(path, { journal }).usingTask3Step(async () => true);
  assert.doesNotThrow(() => stepWriter.assertTask3Writer());
  await assert.rejects(noVerifier.append(submit), /verifier and journal/);
  const scheduler = trustedScheduler(path, async review => {
    (review.event as { key: string }).key = "mutated-copy";
    (review.work.resources as unknown[]).length = 0;
    if (review.state?.entries.length) (review.state as { entries: Array<{ work: Task3ScheduledWork }> }).entries[0]!.work.stepId = "mutated-copy";
    return true;
  });
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 2, budgetUsd: 0,
    roleLimits: { planners: 0, workers: 2 } } });
  const tampered = { ...submit, taskBinding: { ...submit.taskBinding, workSha256: sha("0") } };
  await assert.rejects(scheduler.append(tampered), /binding differs/);
  await scheduler.append(submit);
  await scheduler.claim(work.id, "task3-claim");
  const unknown = task3SchedulerEvent(work, "task3-unknown", at,
    { type: "unknown", workId: work.id, reason: "fixture lost observation" });
  await scheduler.append(unknown);
  const current = await scheduler.read();
  assert.equal(current.state!.entries[0]!.status, "needs_reconciliation");
  assert.equal(schedulerCapacityUsage(current.state!).workers, 1);
  await assert.rejects(scheduler.append(task3SchedulerEvent(work, "settle-after-unknown", at,
    { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture:bad", actualCostUsd: null })), /matching state/);
  const rejected = trustedScheduler(path, async () => false);
  await assert.rejects(rejected.read(), /authority unavailable or rejected/);
  assert.equal(((await scheduler.read()).state!.entries[0]!.work as Task3ScheduledWork).stepId, "read-step",
    "verifier mutations stay on its copies");
}));

test("two child processes share one Task3 claim; unknown retains capacity until explicit reconciliation", { timeout: 20_000 }, async () => fixture(async root => {
  const path = join(root, "scheduler.jsonl"); await mkdir(dirname(path), { recursive: true });
  const first = task3ScheduledWork(typedConfig(root, "cross-a", "account-" + "c".repeat(64)), "read-step");
  const second = task3ScheduledWork(typedConfig(root, "cross-b", "account-" + "d".repeat(64)), "write-step");
  const scheduler = trustedScheduler(path);
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 1 } } });
  for (const work of [first, second]) await scheduler.append(task3SchedulerEvent(work, `submit-${work.id}`, at,
    { type: "submit", work }));
  const children = [childClaim(path, first.id, "child-first"), childClaim(path, second.id, "child-second")];
  try { await Promise.all(children.map(child => child.exited)); }
  finally { await Promise.allSettled(children.map(child => child.exited)); }
  const outcomes = children.map(child => child.output());
  assert.deepEqual([...outcomes].sort(), ["queued", "running"]);
  const winner = outcomes[0] === "running" ? first : second, loser = winner === first ? second : first;
  await scheduler.append(task3SchedulerEvent(winner, "winner-unknown", at,
    { type: "unknown", workId: winner.id, reason: "child outcome unavailable" }));
  assert.equal(await (async () => {
    const child = childClaim(path, loser.id, "fresh-while-unknown");
    await child.exited; return child.output();
  })(), "queued");
  await assert.rejects((async () => {
    const child = childClaim(path, winner.id, "same-work-reclaim"); await child.exited; return child.output();
  })(), /not queued/);
  assert.equal(schedulerCapacityUsage((await scheduler.read()).state!).workers, 1);
  await scheduler.append(task3SchedulerEvent(winner, "winner-reconcile", at,
    { type: "reconcile", workId: winner.id, outcome: "failed", evidenceRef: "fixture:reconciled", actualCostUsd: null }));
  const afterReconcile = childClaim(path, loser.id, "fresh-after-reconcile");
  await afterReconcile.exited; assert.equal(afterReconcile.output(), "running");
}));

test("historical Task3 slots replay without permitting new submissions or dispatch", async () => fixture(async root => {
  const config = typedConfig(root, "history"), path = config.schedulerPath;
  const current = task3ScheduledWork(config, "write-step");
  assert.deepEqual(current.resources, [{ name: "account:" + current.accountRef, mode: "write" }]);
  const scheduler = trustedScheduler(path, async ({ work }) => matchesTask3RecordedWork(current, work));
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 2, budgetUsd: 0,
    roleLimits: { planners: 0, workers: 2 } } });
  const initial = await readFile(path, "utf8");
  for (const slot of [0, 1]) {
    const old = structuredClone(current);
    old.resources = [{ name: "account:" + current.accountRef, mode: "read" },
      { name: "task3-worker:" + current.accountRef + ":" + slot, mode: "write" }];
    assert.ok(matchesTask3RecordedWork(current, old));
    assert.ok(!matchesTask3RecordedWork(current, { ...old, checkout: join(root, "other") }));
    const submit = task3SchedulerEvent(old, "submit", at, { type: "submit", work: old });
    const claim = task3SchedulerEvent(old, "claim", at, { type: "claim", workId: old.id });
    const settle = task3SchedulerEvent(old, "finish", at, { type: "settle", workId: old.id,
      evidenceRef: "verified-history", outcome: "verified", actualCostUsd: null });
    await writeFile(path, initial);
    await assert.rejects(scheduler.append(submit), /replay-only/);
    assert.equal(await readFile(path, "utf8"), initial);
    const queued = initial + JSON.stringify(submit) + "\n";
    await writeFile(path, queued);
    await assert.rejects(scheduler.claim(old.id, "claim"), /replay-only/);
    assert.equal(await readFile(path, "utf8"), queued);
    const history = queued + JSON.stringify(claim) + "\n" + JSON.stringify(settle) + "\n";
    await writeFile(path, history);
    const entry = (await scheduler.read()).state!.entries[0];
    assert.equal(entry.status, "verified");
    assert.deepEqual(entry.work, old);
    assert.equal(await readFile(path, "utf8"), history);
    const swapped = history.replace(":" + slot + '"', ":" + (1-slot) + '"');
    assert.notEqual(swapped, history);
    await writeFile(path, swapped);
    await assert.rejects(scheduler.read(), /binding differs/);
    const [account, worker] = old.resources;
    for (const resources of [
      [account], [worker, account], [account, worker, worker], [account, { ...worker, mode: "read" }],
      [current.resources[0], worker], [account, { ...worker, name: "task3-worker:account-" + sha("b") + ":0" }],
      [account, { ...worker, name: "task3-worker:" + old.accountRef + ":2" }], [account, { ...worker, extra: true }],
    ]) assert.throws(() => task3WorkSha256({ ...old, resources } as Task3ScheduledWork));
  }
}));

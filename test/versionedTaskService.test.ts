import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import { access, appendFile, mkdir, mkdtemp, readFile, rm, unlink, writeFile, rename } from "node:fs/promises";
import { join, relative, resolve, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { LocalKnowledgeService } from "../src/server/orchestration/knowledgeService.ts";
import { FileScheduler, versionedTaskCorrectionWork, versionedTaskRevisionWork, versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "../src/server/orchestration/scheduler.ts";
import { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import { registeredTaskTools } from "../src/server/orchestration/taskDispatchTools.ts";
import { createTaskHttp } from "../src/server/orchestration/taskHttp.ts";
import { taskInProgress, taskNeedsAttention, taskOverviewStatusLabel } from "../src/shared/workspace.ts";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { canonicalTaskBindingHash, createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import { taskExecutionConfigSha256, type VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import { VersionedTaskService, type VersionedTaskServiceParticipant } from "../src/server/orchestration/versionedTaskService.ts";
import type { VersionedTaskAuthority } from "../src/server/orchestration/versionedTaskAuthority.ts";
import { versionedTaskEvent, type VersionedContractRef } from "../src/server/orchestration/versionedTaskLedger.ts";
import { openVersionedTaskLedger } from "../src/server/orchestration/versionedTaskRunner.ts";
import { versionedTaskRevisionReader, type VersionedTaskRevisionPayload, type VersionedTaskRevisionReader } from "../src/server/orchestration/versionedTaskRevision.ts";
import { FileReviewChain } from "../src/server/orchestration/reviewChain.ts";
import type { ProcessTreeIdentity, ProcessTreeReceipt } from "../src/server/master/windowsProcessTree.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../src/server/orchestration/taskExecutionPolicy.ts";
import { LocalReviewService } from "../src/server/orchestration/reviewService.ts";
import { withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";
import { createReviewHttp } from "../src/server/orchestration/reviewHttp.ts";
import { captureVersionedGitResult, parseVersionedGitResult, versionedTaskReviewContent, type VersionedTaskReviewManifest } from "../src/server/orchestration/versionedTaskReview.ts";
import { taskResultRecipient, type TaskResultSummary } from "../src/shared/taskResults.ts";
import { versionedTaskRevisionValidator } from "../src/server/orchestration/versionedTaskRevisionValidation.ts";
import { versionedTaskRevisionPublisher } from "../src/server/orchestration/versionedTaskRevisionPublisher.ts";
import { versionedTaskModelCorrection } from "../src/server/orchestration/versionedTaskModelCorrection.ts";
import { readModelCorrectionRequest, readModelCorrectionResult, correctionPhaseId } from "../src/server/orchestration/versionedTaskCorrectionEvidence.ts";
import { readCorrectionBefore, assertCorrectionDispatchGitUnchanged, captureCorrectionDispatchSource } from "../src/server/orchestration/versionedTaskCorrectionSnapshot.ts";
import { captureVersionedTaskRevisionSource, captureVersionedTaskRevisionInProgressSource } from "../src/server/orchestration/versionedTaskRevisionSource.ts";
import { readTaskArtifactRef } from "../src/server/orchestration/taskExecutionReceipts.ts";
import { revisionCommitId } from "../src/server/orchestration/versionedTaskRevisionIdentity.ts";
import { applicationPhaseId } from "../src/server/orchestration/taskApplicationStore.ts";
import { RuntimeModelGenerations } from "../src/server/orchestration/runtimeModelGenerations.ts";
import { withConfigurationAdmission } from "../src/server/orchestration/configurationAdmission.ts";
import { correctionRestoreSchedulerVerifier, readCorrectionRestoreOperation } from "../src/server/orchestration/taskCorrectionRestoreStore.ts";
import { TaskModelCorrectionRestoreActions } from "../src/server/orchestration/taskModelCorrectionRestoreActions.ts";
import type { ProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { TaskExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();

type Outcome = "passed" | "failed" | "unknown";
const knowledgeSourceText = "---\nid: SPEC-V2\nkind: Spec\nproject: fixture-project\nscope: project\nstatus: active\nversion: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:synthetic\n---\n# Preserve fixed checks\n";
type SetupOptions = { initialBinary?: Buffer; holdFinish?: boolean; mutateVerification?: boolean; mismatchedEvidence?: boolean; resultText?: string; originalTurnTimeoutMs?: number; fixedCommandTimeoutMs?: number; fixedCommandArgs?: string[]; retainFailure?: boolean; knowledgeSources?: boolean };
type ServiceFixture = Awaited<ReturnType<typeof setup>>;

test("V2 result projection reuses completed reads only within one result source", async () => fixture(async f => {
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && view.status === "blocked", 60_000);
  const internals = f.service as unknown as { readTask: (...args: unknown[]) => Promise<unknown> };
  const readTask = internals.readTask.bind(f.service), readScheduler = f.scheduler.read.bind(f.scheduler);
  const sourceRead = new AsyncLocalStorage<boolean>(), resultSource = () => sourceRead.run(true, () => f.service.resultSource(f.runId));
  let tasks = 0, schedulers = 0;
  internals.readTask = (...args) => { if (sourceRead.getStore()) tasks++; return readTask(...args); };
  f.scheduler.read = () => { if (sourceRead.getStore()) schedulers++; return readScheduler(); };
  const path = join(f.config.outputDir, "run.jsonl"), before = await readFile(path);
  try {
    const first = await resultSource();
    assert.equal(first?.core.status, "blocked"); assert.equal(first?.core.verificationOutcome, "failed");
    assert.equal(tasks, 1, "one authenticated Task replay supplies the view and its source facts");
    assert.equal(schedulers, 2, "the initial owner check and final scheduler projection remain independent");
    assert.deepEqual(await resultSource(), first);
    assert.equal(tasks, 2, "a second source call must authenticate again"); assert.equal(schedulers, 4);
    await appendFile(path, "{incomplete");
    await assert.rejects(resultSource(), /Incomplete ledger tail/);
  } finally {
    internals.readTask = readTask; f.scheduler.read = readScheduler; await writeFile(path, before);
  }
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "failed"));

test("V2 result projection discards facts on closing and scheduler failures", async () => fixture(async f => {
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && view.status === "blocked", 60_000);
  const before = await readFile(join(f.config.outputDir, "run.jsonl"));
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), depth = new AsyncLocalStorage<number>();
  const internals = f.service as unknown as { readTask: (...args: unknown[]) => Promise<unknown> };
  const readTask = internals.readTask.bind(f.service), readScheduler = f.scheduler.read.bind(f.scheduler);
  let reads = 0, schedulerReads = 0, closing: "none" | "once" | "persistent" = "once", schedulerFailure = false;
  internals.readTask = (...args) => { reads++; return readTask(...args); };
  authority.withConnectedReplay = async (config, operation) => {
    const level = (depth.getStore() ?? 0) + 1, result = await depth.run(level, () => replay(config, operation));
    if (level === 2 && closing !== "none") {
      if (closing === "once") closing = "none";
      throw Error("fixture closing authority rejected");
    }
    return result;
  };
  f.scheduler.read = () => {
    schedulerReads++;
    if (schedulerFailure && schedulerReads >= 2) throw Error("fixture scheduler signature rejected");
    return readScheduler();
  };
  try {
    const recovered = await f.service.resultSource(f.runId);
    assert.equal(recovered?.core.status, "needs_reconciliation"); assert.equal(recovered?.core.verificationOutcome, null);
    assert.equal(reads, 2, "a failed closing check must discard projection facts and perform the signed fallback");
    reads = 0; closing = "persistent";
    await assert.rejects(f.service.resultSource(f.runId), /closing authority rejected/); assert.equal(reads, 2);
    reads = 0; closing = "none"; schedulerReads = 0; schedulerFailure = true;
    await assert.rejects(f.service.resultSource(f.runId), /scheduler signature rejected/);
    assert.equal(reads, 2); assert.equal(schedulerReads, 3, "failed final scheduler evidence must use the fresh fallback");
  } finally {
    internals.readTask = readTask; authority.withConnectedReplay = replay; f.scheduler.read = readScheduler;
  }
  assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), before);
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "failed"));

test("V2 Master tool dispatch waits for generation release and then starts its pinned worker with fresh native admission", {skip:process.platform!=="win32",timeout:120000},async()=>fixture(async f=>{
  await f.service.close();
  const profile=f.config.binding.roles.coordinator.profile,catalog=savedSetupCodexCatalog([
    {model:profile.model,efforts:[profile.effort!],inputModalities:["text"]}
  ],now(),profile.accountRef);
  let registry=registerExecutionProfile(emptyModelRegistry(),{id:profile.id,version:profile.version,
    adapterId:profile.adapterId,adapterVersion:profile.adapterVersion,providerId:profile.providerId,accountRef:profile.accountRef,
    model:profile.model,effort:profile.effort,requiredInputModalities:["text"]},[catalog]);
  for(const role of ["coordinator","implementer"] as const)
    registry=setRoleBinding(registry,{scope:{kind:"global"},role,profileId:profile.id,profileVersion:profile.version,profileHash:registry.profiles[0].hash},[f.config.binding.projectId]);
  // This existing runner fixture supplies immutable authority. The focused
  // authority test separately verifies actual signed configuration history.
  const boot={schema:"negi-project-configuration/2",version:1,hash:f.config.binding.configuration.hash,
    previousHash:"0".repeat(64),projects:[{id:f.config.binding.projectId,executionId:"fixture-execution",preview:{}}],modelRegistry:registry} as Extract<ProjectConfiguration,{schema:"negi-project-configuration/2"}>;
  const settings=join(f.root,"generation-settings");await mkdir(settings);
  let admissions=0;
  const generations=new RuntimeModelGenerations({boot,coordinatorHash:registry.profiles[0].hash,catalogs:()=>[catalog],configuration:{
    admitWithHistory:(expected,operation)=>withConfigurationAdmission(settings,expected,async()=>{
      admissions++;assert.equal(expected,boot.hash);return operation(structuredClone(boot),[structuredClone(boot)]);
    })
  }});
  f.connected.admit=operation=>generations.admitTask(f.config.binding.configuration,f.config.binding.projectId,operation);
  f.connected.admitExecution=f.connected.admit;
  const local=await LocalTaskService.open({stateRoot:f.serviceRoot,schedulerPath:f.config.schedulerPath,runs:[]},undefined,{versionedTasks:f.participant});
  local.bindConfigurationAdmission(operation=>generations.admitCurrent(operation),operation=>generations.deferAfterTurn(operation));
  try{
    await local.registerVersionedRun(f.config);
    const tools=registeredTaskTools(local,"fixture-master"),origin={threadId:"fixture-thread",turnId:"fixture-turn",callId:"deferred-dispatch"};
    let dispatched=false;
    await generations.withCurrentTurn(async scope=>{
      const result=await scope.run(()=>tools.invoke({...origin,tool:"negi_dispatch_task",arguments:{run_id:f.runId,config_sha256:f.configSha256}}));
      assert.equal(result.success,true);dispatched=true;
      assert.equal(f.trace.includes("launch"),false,"provider worker must not borrow the Master tool's generation scope");
      assert.equal(admissions,1,"preparation reuses only the live Master settings lease");
      assert.equal(JSON.parse(await readFile(join(settings,"configuration-writer.lock"),"utf8")).configurationHash,boot.hash);
    });
    assert.equal(dispatched,true);
    const result=await eventually(()=>local.snapshot(f.runId),value=>value.status==="ready_for_review"&&!value.live,60000);
    assert.equal(result.verificationOutcome,"passed");assert.equal(f.trace.filter(value=>value==="launch").length,1);
    assert.ok(admissions>1,"worker acquires fresh native leases after Master release");
    assert.equal(result.roleProfiles.implementer.model,f.config.binding.roles.implementer.profile.model);
    assert.equal(result.attempts[0].model,f.config.binding.roles.implementer.profile.model);
  }finally{await local.close();}
},"passed",{retainFailure:true}));

async function eventually<T>(read: () => Promise<T>, predicate: (value: T) => boolean, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!predicate(value) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 25));
    value = await read();
  }
  assert.ok(predicate(value), `condition was not reached before timeout: ${JSON.stringify(value)}`);
  return value;
}

async function setup(root: string, outcome: Outcome = "passed", options: SetupOptions = {}) {
  const checkout = join(root, "checkout"), vault = join(root, "vault"), runRoot = join(root, "run");
  await mkdir(checkout); await mkdir(vault); await mkdir(runRoot);
  if (options.knowledgeSources) {
    await mkdir(join(vault, "10_Projects"));
    await writeFile(join(vault, "10_Projects", "spec.md"), knowledgeSourceText);
  }
  const git = (args: string[]) => execFileSync("git", args, { cwd: checkout, windowsHide: true, encoding: "utf8" }).trim();
  git(["init", "--quiet"]);
  await writeFile(join(checkout, ".gitignore"), ".env\n");
  git(["add", ".gitignore"]);
  if (options.initialBinary) {
    await mkdir(join(checkout, "src"), { recursive: true });
    await writeFile(join(checkout, "src/restore-large.bin"), options.initialBinary);
    git(["add", "src/restore-large.bin"]);
  }
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "base"]);
  const baseSha = git(["rev-parse", "HEAD"]);
  const runId = `task-${randomUUID()}`;
  const model = "fixture-v2-model", effort = "fixture-effort", accountRef = "account-" + "1".repeat(64);
  const models = [{ model, efforts: [effort], inputModalities: ["text"] }];
  const catalog = savedSetupCodexCatalog(models, now(), accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "fixture-profile", version: 1,
    adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, providerId: catalog.providerId,
    accountRef, model, effort, requiredInputModalities: ["text"] }, [catalog]);
  const profile = registry.profiles[0]!;
  for (const role of ["coordinator", "implementer"] as const)
    registry = setRoleBinding(registry, { scope: { kind: "global" }, role, profileId: profile.id,
      profileVersion: profile.version, profileHash: profile.hash }, ["fixture-project"]);
  const roles = {
    coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "fixture-project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "fixture-project" }),
  };
  const contextPath = join(runRoot, "context.txt"), planPath = join(runRoot, "plan.txt"), snapshot = join(runRoot, "contract.json");
  const context = "fixture context", planText = "approved fixture plan", requestId = randomUUID();
  await writeFile(contextPath, context); await writeFile(planPath, planText);
  const binding = createFinalizedRunBinding({ runId, projectId: "fixture-project", taskClass: "code",
    permissionPolicy: CODE_TASK_PERMISSION_POLICY, configuration: { version: 1, hash: "c".repeat(64) }, roles,
    contractSha256: hash("fixed contract"), contextSha256: hash(context), baseSha,
    planner: { masterId: "master", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
      workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: "1".repeat(64),
      turnRequestSha256: "2".repeat(64), profileHash: profile.hash } });
  const proofs = await HumanReviewProofStore.open(join(root, "proofs"));
  const config: VersionedTaskExecutionConfig = { schema: "negi-task-execution/2", runId, checkout, vault, snapshot,
    outputDir: join(runRoot, "output"), schedulerPath: join(root, "scheduler.jsonl"), binding,
    adapterLaunch: { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, executable: process.execPath },
    contextPack: { path: contextPath, sha256: binding.contextSha256 },
    verification: [{ requirement: "fixed-check", program: process.execPath, args: options.fixedCommandArgs ?? ["--version"], timeoutMs: options.fixedCommandTimeoutMs ?? 1_000 }],
    resources: [], approvedPlan: { proofDirectory: proofs.root, requestId } };
  const contract: VersionedContractRef = { vaultId: `NT-${runId}`, version: 1, sha256: binding.contractSha256,
    project: "fixture-project", taskClass: "code", objective: "bounded fixture change", acceptance: ["fixed verification"],
    baseSha, contextPack: config.contextPack,
    approvedPlan: { approvalRef: `user:http-task-plan:${requestId}`, threadId: binding.planner.threadId,
      turnId: binding.planner.turnId, callId: binding.planner.callId },
    scope: { in: ["src"], out: ["other"], allowedPaths: ["src"] }, invariants: ["preserve the base"],
    verification: ["fixed-check"], limits: { maxAttempts: 1, timeLimitMinutes: 1 } };
  if (options.knowledgeSources) contract.sourceNotes = [{ id: "SPEC-V2", kind: "Spec", version: 1,
    sha256: hash(knowledgeSourceText), path: "10_Projects/spec.md" }];
  await writeFile(snapshot, JSON.stringify({ schema: "negi-task-contract/2", contract }) + "\n");
  const snapshotSha256 = hash(await readFile(snapshot));
  const configSha256 = taskExecutionConfigSha256(config, snapshotSha256);
  const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
  await scheduler.append({ key: "configure", at: now(), action: { type: "configure", maxConcurrent: 1, budgetUsd: 0,
    roleLimits: { planners: 1, workers: 1 } } });
  const trace: string[] = [], trees: ProcessTreeIdentity[] = [];
  let releaseFinish = () => {};
  let signalFinishStarted = () => {};
  const finishStarted = options.holdFinish ? new Promise<void>(resolve => { signalFinishStarted = resolve; }) : Promise.resolve();
  const finishGate = options.holdFinish ? new Promise<void>(resolve => { releaseFinish = resolve; }) : Promise.resolve();
  const launch = async (owner: Parameters<NonNullable<VersionedTaskServiceParticipant["launch"]>>[0]) => {
    trace.push("launch");
    if (options.holdFinish) {
      const originalFinish = owner.finish.bind(owner);
      owner.finish = async () => { signalFinishStarted(); await finishGate; await originalFinish(); };
    }
    const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid,
      supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
    trees.push(tree);
    const client = {
      initialize: async () => { trace.push("initialize"); },
      discoverModels: async () => models,
      readChatgptAccountReference: async (fn: (id: string) => Promise<string>) => fn("fixture-account"),
      startThread: async (args: { model: string }) => {
        trace.push("thread"); assert.equal(args.model, model);
        return { threadId: "fixture-thread", requestedModel: model, resolvedModel: model, modelProvider: "openai",
          rerouted: false, observedEffort: effort };
      },
      startTurn: async () => {
        trace.push("turn"); await mkdir(join(checkout, "src"), { recursive: true });
        await writeFile(join(checkout, "src", "result.txt"), options.resultText ?? "fixture result"); return "fixture-turn";
      },
      waitForTurn: async () => ({ turnId: "fixture-turn", status: "completed" as const,
        finalText: "fixture output", contextInputTokens: null, contextWindow: null,
        lastUsage: { inputTokens: 4, outputTokens: 5, cachedInputTokens: 0, reasoningOutputTokens: 1 } }),
      waitForTurnOperations: async () => ({ turnId: "fixture-turn", status: "completed" as const,
        finalText: "fixture output", contextInputTokens: null, contextWindow: null,
        lastUsage: { inputTokens: 4, outputTokens: 5, cachedInputTokens: 0, reasoningOutputTokens: 1 } }),
    };
    return { client, pid: process.pid, treeIdentity: tree, stop: async () => {
      trace.push("stop"); const treeReceipt: ProcessTreeReceipt = { ...tree, activeProcesses: 0, rootCode: 0, at: now() };
      return { code: 0, signal: null, error: null, stderrBytes: 0, treeReceipt };
    } };
  };
  const verify = async (owner: TaskExecutionOwner) => {
    trace.push("verify"); const evidencePath = join(config.outputDir, "verification.json");
    // This fixture simulates commands and the provider. Its owner must still
    // record the same fixed role set as the normal contained verifier.
    for (let index = 0; index <= config.verification.length; index++) {
      const role = `verification-${index}` as const;
      const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid,
        supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
      await owner.launching(role); await owner.started(role, process.pid, tree);
      await owner.exited(role, process.pid, { ...tree, activeProcesses: 0, rootCode: 0, at: now() });
    }
    const bytes = JSON.stringify({ runId, baseSha, baseMatches: true, changedPaths: options.mismatchedEvidence ? ["src/foreign.txt"] : ["src/result.txt"],
      outsideScope: [], requiredVerification: contract.verification, stoppedDuringVerification: false, mechanicalChecksPassed: outcome === "passed", humanAcceptance: null,
      checks: [...config.verification.map(({ requirement, program, args }) => ({ requirement, program, args, passed: outcome === "passed" })),
        { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }] });
    await mkdir(config.outputDir, { recursive: true }); await writeFile(evidencePath, bytes);
    if (options.mutateVerification) await writeFile(join(checkout, "src", "result.txt"), "changed while verification was running");
    return { outcome, evidenceRef: `${evidencePath}#sha256=${hash(bytes)}` };
  };
  const connected = {
    configSha256, contract, plan: { text: planText, outputRef: `${planPath}#sha256=${hash(planText)}` },
    verifyBinding: async (review: { event: { taskBinding: { runId: string; configSha256: string; bindingHash: string } } }) =>
      review.event.taskBinding.runId === runId && review.event.taskBinding.configSha256 === configSha256 &&
      review.event.taskBinding.bindingHash === binding.hash,
    admit: async <T>(operation: () => Promise<T>) => operation(),
    admitExecution: async <T>(operation: () => Promise<T>) => operation(),
    accountReference: async () => accountRef,
  };
  const authority = {
    approvalProofs: proofs,
    registration: async () => ({ title: "Fixture V2 Task", configSha256 }),
    connect: async () => connected,
    withConnectedReplay: async <T>(_config: VersionedTaskExecutionConfig, read: (value: typeof connected) => Promise<T>) => read(connected),
  } as unknown as VersionedTaskAuthority;
  const participant: VersionedTaskServiceParticipant = { authority, proofs, turnTimeoutMs: options.originalTurnTimeoutMs ?? 20_000, launch, verify };
  const serviceRoot = join(root, "task-service");
  const services = new Set<VersionedTaskService>();
  type RegistrationValidator = (config: VersionedTaskExecutionConfig, existing: VersionedTaskExecutionConfig[]) => void;
  const open = async (validate: RegistrationValidator = () => {}, resultChanged: (id: string) => Promise<void> = async () => {}, resultChangedPreparesReview = false) => {
    const service = await VersionedTaskService.open(serviceRoot, scheduler, participant, validate, () => {}, resultChanged, resultChangedPreparesReview);
    services.add(service); return service;
  };
  const service = await open();
  await service.register(config);
  return { root, serviceRoot, config, configSha256, contract, connected, scheduler, proofs, participant, service, open, services, trace, trees,
    outcome, runId, finishStarted, releaseFinish };
}

async function fixture(operation: (f: ServiceFixture) => Promise<void>, outcome: Outcome = "passed", options: SetupOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), "negi-task-service-v2-"));
  const f = await setup(root, outcome, options);
  let succeeded = false;
  try { await operation(f); succeeded = true; }
  finally {
    for (const service of f.services) await service.close().catch(() => {});
    if (!options.retainFailure || succeeded) {
      const target = relative(resolve(tmpdir()), resolve(root));
      assert.ok(target && !target.startsWith("..") && !isAbsolute(target) && target.startsWith("negi-task-service-v2-"));
      await rm(root, { recursive: true, force: true });
    } else console.error("Held application fixture retained: " + root);
  }
}

test("V2 feedback reaches Knowledge after dynamic registration and requires authenticated original sources", async () => fixture(async f => {
  await f.service.close();
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "knowledge-reviews"), writableRoots: [], cases: [] });
  const local = await LocalTaskService.open({ stateRoot: join(f.root, "knowledge-task-state"),
    schedulerPath: f.config.schedulerPath, runs: [] }, undefined, { versionedTasks: { ...f.participant, reviews } });
  try {
    assert.deepEqual(local.knowledgeRegistrations(), []);
    const service = await LocalKnowledgeService.open({ storageRoot: join(f.root, "knowledge") }, local, reviews);
    await assert.rejects(local.registerVersionedRun({ ...f.config, vault: service.proofDirectory }), /Knowledge signing storage/);
    await assert.rejects(local.registerVersionedRun({ ...f.config, checkout: f.root }), /Knowledge signing storage/);
    assert.deepEqual(local.knowledgeRegistrations(), []);
    await local.registerVersionedRun(f.config);
    assert.deepEqual(local.knowledgeRegistrations(), [{ vault: f.config.vault, project: "fixture-project", checkout: f.config.checkout }]);
    const original = await local.knowledgeSource(f.runId);
    assert.equal(original.taskClass, "code"); assert.deepEqual(original.sourceNotes, f.connected.contract.sourceNotes);
    original.sourceNotes[0].sha256 = "0".repeat(64);
    assert.equal((await local.knowledgeSource(f.runId)).sourceNotes[0].sha256, hash(knowledgeSourceText));
    await local.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    const view = await eventually(() => local.snapshot(f.runId), value => !value.live && Boolean(value.reviewId), 60_000);
    const artifact = await reviews.snapshot(view.reviewId!);
    const feedbackId = randomUUID();
    const reviewed = await reviews.feedback(artifact.id, { requestId: feedbackId, artifactSha256: artifact.artifactSha256,
      text: "次は根拠のファイルも添えてください", kind: "unclear", scope: "future_preference" });
    if (reviewed.knowledge?.error) await service.capture(artifact.id, `http-feedback:${feedbackId}`);
    assert.equal(reviewed.knowledge?.error, null); assert.equal(reviewed.knowledge?.candidates.length, 1);
    const candidate = (await service.list())[0];
    assert.equal(candidate.id, `NT-LESSON-${feedbackId}`); assert.equal(candidate.fields.taskClass, "code");
    assert.equal(candidate.status, "candidate"); assert.equal(candidate.sourcesCurrent, true);
    assert.deepEqual(candidate.sourceVersions, [`SPEC-V2@1:${hash(knowledgeSourceText)}`]);
    assert.equal(f.trace.filter(item => item === "turn").length, 1);
    const before = await readFile(join(f.config.vault, "40_Lessons", `${candidate.id}.md`));
    const replay = f.participant.authority.withConnectedReplay;
    f.participant.authority.withConnectedReplay = async () => { throw Error("fixture original authority unavailable"); };
    try {
      await assert.rejects(local.knowledgeSource(f.runId), /original authority unavailable/);
      const deniedId = randomUUID();
      await assert.rejects(service.capture(artifact.id, `http-feedback:${deniedId}`), /Authenticated feedback/);
      const denied = await reviews.feedback(artifact.id, { requestId: deniedId, artifactSha256: artifact.artifactSha256,
        text: "保留中のTaskから候補を作らない", kind: "unclear", scope: "future_preference" });
      assert.match(denied.knowledge?.error ?? "", /知識候補の作成に失敗/);
      await assert.rejects(service.capture(artifact.id, `http-feedback:${deniedId}`), /original authority unavailable/);
      await assert.rejects(readFile(join(service.proofDirectory, `${deniedId}.json`)), { code: "ENOENT" });
      assert.deepEqual(await readFile(join(f.config.vault, "40_Lessons", `${candidate.id}.md`)), before);
    } finally { f.participant.authority.withConnectedReplay = replay; }
  } finally { await local.close(); }
}, "passed", { knowledgeSources: true }));

// Fixture-only producer: real Git/files/signatures/ledgers, synthetic fixed
// validation and human actions. Production revision publication stays disabled.
async function revisionFixture(f: ServiceFixture, reviews: LocalReviewService) {
  const humanProofs = await HumanReviewProofStore.openExisting(join(f.root, "human-reviews"));
  const reader = versionedTaskRevisionReader({ proofs: f.proofs, humanProofs, loadRun: async runId => {
    assert.equal(runId, f.runId); return { config: f.config, configSha256: f.configSha256, title: "Fixture V2 Task", contract: f.contract };
  } });
  const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: reader.verifyScheduler,
    verifyRevisionCandidateAbandon: reader.verifySchedulerCandidateAbandon });
  const original = JSON.parse(await readFile(join(f.config.outputDir, "review-manifest.json"), "utf8")) as VersionedTaskReviewManifest;
  const options = { versionedTasks: true as const, config: f.config, ...f.connected, scheduler, proofs: f.proofs,
    turnTimeoutMs: 20_000, verifyResultRevision: reader.verifyTask };
  async function publish(revision: number, previous?: Awaited<ReturnType<VersionedTaskRevisionReader["read"]>>, settle = true) {
    const fromArtifactRef = previous?.manifest.artifactRef ?? original.artifactRef;
    await reviews.feedback(original.review.id, { artifactSha256: fromArtifactRef.slice(-64), requestId: randomUUID(),
      text: `Correction for revision ${revision}`, kind: "correction", scope: "current_task" });
    const source = await reviews.feedbackSource(original.review.id);
    const save = async (name: string, bytes: string) => { const path = join(f.config.outputDir, name);
      await writeFile(path, bytes, { flag: "wx" }); return `${path}#sha256=${hash(bytes)}`; };
    const work = versionedTaskScheduledWork(f.config, f.configSha256), validation = versionedTaskRevisionWork(work, revision), claimKey = `fixture-revision-${revision}`;
    await scheduler.append(versionedTaskSchedulerEvent(validation, `revision-submit:${revision}`, now(), { type: "submit", work: validation }));
    await scheduler.claim(validation.id, claimKey);
    await writeFile(join(f.config.checkout, "src", "result.txt"), `Corrected fixture result ${revision}`);
    const result = await captureVersionedGitResult(f.config.checkout), resultRef = await save(`verified-git-result-r${revision}.json`, JSON.stringify(result) + "\n");
    const checks = { ...JSON.parse(await readFile(join(f.config.outputDir, "verification.json"), "utf8")), resultSha256: resultRef.slice(-64),
      validationWorkId: validation.id, validationClaimKey: claimKey, modelTurnStarted: false };
    const evidence = JSON.stringify(checks) + "\n", evidenceRef = await save(`verification-r${revision}.json`, evidence);
    const artifactRef = await save(`review-result-r${revision}.md`, versionedTaskReviewContent(f.config, "Fixture V2 Task", { contract: f.contract }, result, Buffer.from(evidence)));
    const prefix = (await new FileReviewChain(original.review.ledgerPath).read()).events;
    const prefixRef = await save(`review-prefix-r${revision}.json`, JSON.stringify({ schema: "negi-task-review-prefix/2", events: prefix }) + "\n");
    const state = (await (await openVersionedTaskLedger(options)).read()).state!;
    const payload: VersionedTaskRevisionPayload = { schema: "negi-task-revision-payload/2", mode: "local_adoption", runId: f.runId,
      configSha256: f.configSha256, bindingHash: f.config.binding.hash, revision,
      originalManifestRef: `${join(f.config.outputDir, "review-manifest.json")}#sha256=${hash(await readFile(join(f.config.outputDir, "review-manifest.json")))}`,
      fromRevisionRef: previous?.journalRef ?? null, fromArtifactRef, fromEvidenceRef: state.verification!.evidenceRef,
      pin: { profileHash: f.config.binding.roles.implementer.profile.hash, accountRef: f.config.binding.roles.implementer.profile.accountRef,
        permissionPolicySha256: f.config.binding.permissionPolicy.sha256, baseSha: f.config.binding.baseSha },
      feedback: { prefixRef, sha256: source.feedbackSha256, ids: source.feedback.filter(entry => entry.targetSha256 === fromArtifactRef.slice(-64) &&
        entry.kind === "correction" && entry.scope === "current_task").map(entry => entry.id).sort() }, resultRef, artifactRef, evidenceRef,
      validation: { workId: validation.id, claimKey } };
    const payloadRef = await save(`revision-payload-r${revision}.json`, JSON.stringify(payload) + "\n");
    const human = await humanProofs.create({ id: randomUUID(), action: "revision-adopt", caseId: original.review.id, runId: f.runId,
      artifactSha256: fromArtifactRef.slice(-64), verificationRef: payload.fromEvidenceRef, data: { payloadRef } });
    const adoption = await f.proofs.createTaskResultRevisionReceipt({ runId: f.runId, configSha256: f.configSha256, bindingHash: f.config.binding.hash,
      revision, action: "adoption", data: { payloadRef, authorityRef: `user:http-review:${human.id}` } });
    const journalRef = await save(`revision-journal-r${revision}.json`, JSON.stringify({ schema: "negi-task-revision-journal/2", payloadRef, adoptionRef: adoption.evidenceRef }) + "\n");
    const verification = await f.proofs.createTaskResultRevisionReceipt({ runId: f.runId, configSha256: f.configSha256,
      bindingHash: f.config.binding.hash, revision, action: "verification", data: { journalRef, evidenceRef, validationWorkId: validation.id, validationClaimKey: claimKey } });
    const chain = new FileReviewChain(original.review.ledgerPath);
    await chain.append({ key: `task-revision:${revision}:review`, at: verification.receipt.at, action: { type: "revise", fromSha256: fromArtifactRef.slice(-64),
      sameObjective: true, feedbackIds: payload.feedback.ids, artifact: { ref: artifactRef.slice(0, artifactRef.lastIndexOf("#sha256=")), sha256: artifactRef.slice(-64), objectiveId: f.runId } } });
    await chain.append({ key: `task-revision:${revision}:verify`, at: verification.receipt.at, action: { type: "verify", artifactSha256: artifactRef.slice(-64),
      evidenceRef: evidenceRef.slice(0, evidenceRef.lastIndexOf("#sha256=")), outcome: "passed" } });
    await (await openVersionedTaskLedger(options)).append(versionedTaskEvent(state, `task-revision:${revision}:verify`, verification.receipt.at,
      { type: "reverify_result", fromEvidenceRef: payload.fromEvidenceRef, evidenceRef: verification.evidenceRef, revisionRef: journalRef }));
    await scheduler.append(versionedTaskSchedulerEvent(work, `task-revision:${revision}:revalidate`, verification.receipt.at,
      { type: "revalidate", workId: work.id, validationWorkId: validation.id, evidenceRef: verification.evidenceRef }));
    const value = await reader.read(journalRef, verification.evidenceRef);
    const finish = () => scheduler.append(versionedTaskSchedulerEvent(validation, `revision-settle:${revision}`, verification.receipt.at,
      { type: "settle", workId: validation.id, outcome: "verified", evidenceRef: verification.evidenceRef, actualCostUsd: null }));
    if (settle) await finish();
    return { value, finish, human };
  }
  const open = async (authority = reviews) => {
    const service = await VersionedTaskService.open(f.serviceRoot, scheduler, { ...f.participant, revisionReader: reader }, () => {}, () => {});
    f.services.add(service); await service.connectReviews(authority); return service;
  };
  return { reader, scheduler, original, publish, open, humanProofs };
}

async function committedPublicationFixture(f: ServiceFixture, reviews: LocalReviewService, includeSuperseded = false) {
  const r = await revisionFixture(f, reviews), runner = { versionedTasks: true as const, config: f.config, ...f.connected,
    scheduler: r.scheduler, proofs: f.proofs, turnTimeoutMs: 60_000, verifyResultRevision: r.reader.verifyTask };
  await reviews.feedback(r.original.review.id, { requestId: randomUUID(), artifactSha256: r.original.review.verifiedArtifactSha256,
    text: "Finish the same result", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Corrected publication fixture");
  const validator = versionedTaskRevisionValidator({ runner, title: "Fixture V2 Task", reviews, revisionReader: r.reader }),
    publisher = versionedTaskRevisionPublisher({ runner, title: "Fixture V2 Task", reviews, revisionReader: r.reader,
      registerCurrentReview: async () => {}, candidateCapacityReleased: () => {} });
  let supersededAdoptionId: string | null = null;
  if (includeSuperseded) {
    const first = await validator.validate(randomUUID()); assert.equal(first.status, "validated");
    supersededAdoptionId = randomUUID(); await publisher.prepare(supersededAdoptionId, first.resultRef!);
    await publisher.abandon(first.resultRef!, "Use a replacement candidate");
  }
  const validated = await validator.validate(randomUUID()); assert.equal(validated.status, "validated");
  const prepared = await publisher.prepare(randomUUID(), validated.resultRef!);
  const payload = JSON.parse(await readFile(prepared.payloadRef.split("#sha256=")[0], "utf8"));
  const adoption = await r.humanProofs.createCommitted({ id: randomUUID(), action: "revision-adopt", caseId: r.original.review.id,
    runId: f.runId, artifactSha256: payload.fromArtifactRef.slice(-64), verificationRef: payload.fromEvidenceRef, data: { payloadRef: prepared.payloadRef } });
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  f.proofs.createTaskResultRevisionReceipt = async (input, id) => {
    const receipt = await sign(input, id); if (input.action === "commit") throw Error("publication ACK lost"); return receipt;
  };
  try { await assert.rejects(publisher.publish(prepared.adoptionRequestId, `user:http-review:${adoption.id}`), /publication ACK lost/); }
  finally { f.proofs.createTaskResultRevisionReceipt = sign; }
  const context = { config: f.config, configSha256: f.configSha256, title: "Fixture V2 Task", contract: f.contract },
    commit = await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(context, 1)); assert.ok(commit);
  const value = await r.reader.readCommitted(commit.evidenceRef), p = value.payload, pathOf = (ref: string) => ref.split("#sha256=")[0];
  const reviewBytes = Buffer.from(JSON.stringify({ key: "task-revision:1:review", at: value.verification.at,
    action: { type: "revise", fromSha256: p.fromArtifactRef.slice(-64), feedbackIds: p.feedback.ids, sameObjective: true,
      artifact: { ref: pathOf(p.artifactRef), sha256: p.artifactRef.slice(-64), objectiveId: f.runId } } }) + "\n");
  const taskBytes = Buffer.from(JSON.stringify(versionedTaskEvent({ runId: f.runId, configSha256: f.configSha256, binding: f.config.binding },
    "task-revision:1:verify", value.verification.at, { type: "reverify_result", fromEvidenceRef: p.fromEvidenceRef,
      evidenceRef: value.verificationRef, revisionRef: value.journalRef })) + "\n");
  const taskPath = join(f.config.outputDir, "run.jsonl"), reviewPath = value.manifest.review.ledgerPath;
  await appendFile(taskPath, taskBytes.subarray(0, 19)); await appendFile(reviewPath, reviewBytes.subarray(0, 17));
  return { r, prepared, taskPath, reviewPath, publisher, supersededAdoptionId };
}

async function modelCorrectionFixture(f: ServiceFixture) {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 60_000);
  await f.service.close();
  const r = await revisionFixture(f, reviews);
  const feedback = (text: string, kind: "correction" | "new_requirement" = "correction") => reviews.feedback(r.original.review.id, {
    requestId: randomUUID(), artifactSha256: r.original.review.verifiedArtifactSha256, text, kind, scope: "current_task",
  });
  await feedback("ここだけ直して: result.txt の文言を修正してください。");
  const runner = { versionedTasks: true as const, config: f.config, ...f.connected, scheduler: r.scheduler,
    proofs: f.proofs, turnTimeoutMs: 60_000, verifyResultRevision: r.reader.verifyTask, launch: f.participant.launch };
  const options = { runner, title: "Fixture V2 Task", reviews, revisionReader: r.reader };
  const originalPaths = [join(f.config.outputDir, "run.jsonl"), join(f.config.outputDir, "review-manifest.json"),
    r.original.review.ledgerPath, r.original.artifactRef.split("#sha256=")[0]];
  return { ...r, reviews, runner, options, feedback, originalPaths };
}

test("V2 correction preview requires all original fixed-check owners and rejects missing or extra roles", { skip: process.platform !== "win32" }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), correction = versionedTaskModelCorrection(r.options);
  const preview = await correction.preview(); assert.equal(preview.runId, f.runId);
  const path = join(f.config.outputDir, "execution-children.jsonl"), original = await readFile(path);
  const rows = original.toString("utf8").trim().split("\n").map(line => JSON.parse(line));
  const required = ["implementer", ...Array.from({ length: f.config.verification.length + 1 }, (_, index) => `verification-${index}`)];
  assert.deepEqual(rows.filter(row => row.kind === "exited").map(row => row.role).sort(), required.sort());
  try {
    const missingRole = `verification-${f.config.verification.length}`;
    await writeFile(path, rows.filter(row => row.role !== missingRole).map(row => JSON.stringify(row)).join("\n") + "\n");
    await assert.rejects(correction.preview(), /original process termination unconfirmed/);
    const extraRole = `verification-${f.config.verification.length + 1}`;
    const copied = rows.filter(row => row.role === "verification-0").map(row => ({ ...row, role: extraRole }));
    await writeFile(path, Buffer.concat([original, Buffer.from(copied.map(row => JSON.stringify(row)).join("\n") + "\n")]));
    await assert.rejects(correction.preview(), /original process termination unconfirmed/);
  } finally { await writeFile(path, original); }
  assert.equal((await correction.preview()).sourceSha256, preview.sourceSha256);
  assert.equal(f.trace.filter(row => row === "turn").length, 1, "preview never dispatches another model turn");
}));

test("V2 public model correction authenticates actions, edits asynchronously, validates and adopts into an unaccepted Review", { skip: process.platform !== "win32", timeout: 360_000 }, async () => fixture(async f => {
  const startedAt = Date.now(), stage = (name: string) => console.log(JSON.stringify({ correctionStage: name, elapsedMs: Date.now() - startedAt }));
  const r = await modelCorrectionFixture(f), settings = join(f.root, "public-correction-settings"); await mkdir(settings);
  stage("original-feedback-ready");
  let admissions = 0, turns = 0, release!: () => void;
  const terminal = new Promise<void>(resolve => { release = resolve; });
  f.connected.admit = operation => withConfigurationAdmission(settings, f.config.binding.configuration.hash, async () => { admissions++; return operation(); });
  f.connected.admitExecution = f.connected.admit;
  let interruptPreparation = true;
  const originalRevisionReceipt = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  f.proofs.createTaskResultRevisionReceipt = async (...args) => {
    if (args[0].action === "prepared" && interruptPreparation) {
      interruptPreparation = false; throw Error("fixture: preparation sign interruption");
    }
    return originalRevisionReceipt(...args);
  };
  const launch: VersionedTaskServiceParticipant["launch"] = async owner => {
    const provider = await f.participant.launch!(owner);
    provider.client.startTurn = async () => {
      turns++; await writeFile(join(f.config.checkout, "src", "result.txt"), "Public corrected result");
      await terminal; return "fixture-turn";
    };
    return provider;
  };
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, participant = {
    ...f.participant, reviews: r.reviews, revisionReader: r.reader, launch, modelCorrectionActions: "authenticated-model-revision/1" as const,
    turnTimeoutMs: 60_000,
  };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
  let handler = createTaskHttp(local, { token: "correction-fixture-token" });
  const reviewHandler = createReviewHttp(r.reviews, { token: "correction-fixture-token" });
  const server = createServer(async (req, res) => { try { const requestUrl = new URL(req.url!, "http://fixture");
    if (!await handler(req, res, requestUrl) && !await reviewHandler(req, res, requestUrl)) { res.writeHead(404); res.end(); }
  } catch { res.writeHead(500); res.end(); } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}`, base = `/api/tasks/${f.runId}/model-correction`, requestId = randomUUID(), cookie = "ebi_auth=correction-fixture-token";
  const get = (suffix = "", login = true) => fetch(url + base + suffix, { headers: login ? { Cookie: cookie } : {} });
  const post = (suffix: string, input: unknown, origin = url, login = true) => fetch(url + base + suffix, { method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, ...(login ? { Cookie: cookie } : {}) }, body: JSON.stringify(input) });
  const immutable = await Promise.all(r.originalPaths.map(path => readFile(path)));
  try {
    const login = await fetch(url + "/task-correction?run=" + f.runId + "&requestId=" + requestId, { redirect: "manual" });
    assert.equal(login.status, 302);
    assert.equal(new URL(login.headers.get("location")!, url).searchParams.get("returnTo"), "/task-correction?run=" + f.runId + "&requestId=" + requestId);
    assert.equal((await get("-preview", false)).status, 401);
    for (const suffix of ["?requestId=" + requestId + "&requestId=" + requestId, "?unknown=" + requestId, "-preview?requestId=" + requestId, "-adoption-preview"])
      assert.equal((await get(suffix)).status, 409);
    assert.equal(await (await get()).json(), null);
    const preview = await (await get("-preview")).json(); assert.equal(preview.feedback.length, 1); assert.equal(turns, 0);
    assert.equal((await post("-start", { requestId, sourceSha256: preview.sourceSha256 }, "http://foreign")).status, 403);
    assert.equal((await post("-start", { requestId, sourceSha256: preview.sourceSha256 }, url, false)).status, 401);
    assert.equal((await post("-start", { requestId, sourceSha256: preview.sourceSha256, command: "anything" })).status, 409);
    stage("authenticated-source-ready");
    const response = await post("-start", { requestId, sourceSha256: preview.sourceSha256 }); assert.equal(response.status, 202);
    assert.equal((await response.json()).requestId, requestId);
    await eventually(async () => turns, count => count === 1, 60_000);
    await access(join(settings, "configuration-writer.lock"));
    const readsBefore = admissions, state = await (await get("?requestId=" + requestId)).json();
    assert.equal(state.status, "editing"); assert.equal(state.canStop, true); assert.equal(admissions, readsBefore, "GET status must not acquire the execution configuration writer");
    assert.equal((await post("-start", { requestId: randomUUID(), sourceSha256: preview.sourceSha256 })).status, 409);
    stage("single-active-model-confirmed");
    release();
    const interrupted = await eventually(() => local.modelCorrectionState(f.runId, requestId), value => value?.status === "preparation_pending", 120_000);
    assert.equal(interrupted!.canResume, true); assert.equal(interrupted!.fixedChecksPassed, true);
    stage("partial-preparation-saved");
    const beforeRecovery = (await r.scheduler.read()).events.length;
    await local.close(); local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    handler = createTaskHttp(local, { token: "correction-fixture-token" });
    assert.equal((await local.modelCorrectionState(f.runId, requestId))!.status, "preparation_pending");
    stage("partial-preparation-restored");
    assert.equal((await post("-resume", { requestId })).status, 202);
    const ready = await eventually(() => local.modelCorrectionState(f.runId, requestId), value => value?.status === "ready_for_adoption", 60_000);
    assert.equal((await r.scheduler.read()).events.length, beforeRecovery, "preparation recovery does not dispatch a model or check");
    assert.equal(ready!.fixedChecksPassed, true); assert.equal(turns, 1);
    stage("preparation-resumed-without-dispatch");
    assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
    const previewAdmissions = admissions;
    const adoption = await (await get("-adoption-preview?requestId=" + requestId)).json();
    assert.equal(admissions, previewAdmissions, "GET adoption preview must not acquire the execution configuration writer");
    assert.equal(adoption.patch, "", "an untracked file is represented by its full text");
    assert.match(adoption.files.find((file: { path: string }) => file.path === "src/result.txt").newText, /Public corrected result/);
    assert.equal(adoption.humanAcceptance, null);
    assert.equal((await post("-adopt", { requestId, previewSha256: "0".repeat(64) })).status, 409);
    assert.equal(await r.humanProofs.read(correctionPhaseId(requestId, "human-adoption")), null);
    stage("exact-preview-confirmed");
    const adopted = await post("-adopt", { requestId, previewSha256: adoption.previewSha256 }); assert.equal(adopted.status, 200);
    const published = await adopted.json(); assert.equal(published.status, "published"); assert.equal(published.revision, 1);
    assert.equal(published.reviewId, r.original.review.id, "same-objective revisions keep the Review lineage");
    const view = await local.snapshot(f.runId); assert.equal(view.resultRevisionCount, 1); assert.equal(view.acceptedBy, null); assert.equal(view.status, "ready_for_review");
    assert.equal((await r.reviews.readState(published.reviewId)).acceptance, null);
    const reviewResponse = await fetch(url + "/api/reviews/" + published.reviewId, { headers: { Cookie: cookie } });
    assert.equal(reviewResponse.status, 200);
    const currentReview = await reviewResponse.json();
    assert.equal(currentReview.id, r.original.review.id); assert.equal(currentReview.status, "awaiting_review");
    assert.equal(currentReview.canAccept, true); assert.equal(currentReview.artifactSha256, adoption.artifactSha256);
    assert.equal(currentReview.previousSha256, r.original.review.verifiedArtifactSha256);
    assert.notEqual(currentReview.artifactSha256, r.original.review.verifiedArtifactSha256);
    stage("revision-published-unaccepted");
    assert.equal(turns, 1);
    assert.deepEqual(await readFile(join(f.config.outputDir, "review-manifest.json")), immutable[1]);
    await local.close(); local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    assert.equal((await local.modelCorrectionState(f.runId))!.status, "published"); assert.equal(turns, 1, "restart reads never resend a model");
    stage("published-restart-verified");
  } finally { release(); await new Promise<void>(resolve => server.close(() => resolve())); await local.close(); }
}, "passed", { fixedCommandTimeoutMs: 60_000, retainFailure: true }));

test("V2 public correction stops a claimed fixed-check Job and returns its durable reconciliation state", { skip: process.platform !== "win32", timeout: 180_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  let turns = 0;
  const participant = { ...f.participant, reviews: r.reviews, revisionReader: r.reader, turnTimeoutMs: 60_000,
    modelCorrectionActions: "authenticated-model-revision/1" as const,
    launch: async (owner: Parameters<NonNullable<VersionedTaskServiceParticipant["launch"]>>[0]) => {
      const provider = await f.participant.launch!(owner);
      provider.client.startTurn = async () => { turns++; await writeFile(join(f.config.checkout, "src/result.txt"), "claimed-check-stop"); return "fixture-turn"; };
      return provider;
    } };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
  const requestId = randomUUID(), childPath = join(f.config.outputDir, "revision-validations", correctionPhaseId(requestId, "validation"), "execution", "execution-children.jsonl");
  const children = async () => {
    try { return (await readFile(childPath, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  };
  const immutable = await Promise.all(r.originalPaths.map(path => readFile(path)));
  try {
    const preview = await local.modelCorrectionPreview(f.runId); await local.startModelCorrection(f.runId, requestId, preview.sourceSha256);
    await eventually(children, rows => rows.some(row => row.kind === "started" && row.role === "verification-0"), 90_000);
    const stopped = await local.stopModelCorrection(f.runId, requestId);
    assert.equal(stopped!.status, "needs_reconciliation"); assert.equal(stopped!.canStop, false); assert.equal(stopped!.canResume, false);
    const exit = (await children()).find(row => row.kind === "exited" && row.role === "verification-0");
    assert.ok(exit?.tree, "owned Windows Job exit is recorded before Stop returns");
    await local.close(); local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    assert.equal((await local.modelCorrectionState(f.runId, requestId))!.status, "needs_reconciliation");
    await assert.rejects(local.resumeModelCorrection(f.runId, requestId), /resume unavailable/);
    assert.equal(turns, 1); assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
  } finally { await local.close(); }
}, "passed", { fixedCommandTimeoutMs: 60_000, fixedCommandArgs: ["-e", "setTimeout(()=>process.exit(0),60000)"], retainFailure: true }));

test("V2 public correction queued stop and restart resume preserve the request and never start a cancelled model", { skip: process.platform !== "win32", timeout: 120_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  const participant = { ...f.participant, reviews: r.reviews, revisionReader: r.reader, modelCorrectionActions: "authenticated-model-revision/1" as const };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
  local.bindConfigurationAdmission(async operation => operation(), () => {}); // An owned host dispatch deferral; no model handle exists.
  try {
    const preview = await local.modelCorrectionPreview(f.runId), requestId = randomUUID(), launches = f.trace.filter(row => row === "launch").length;
    assert.equal((await local.startModelCorrection(f.runId, requestId, preview.sourceSha256)).status, "queued");
    await local.close(); local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    local.bindConfigurationAdmission(async operation => operation(), () => {});
    assert.equal((await local.modelCorrectionState(f.runId))!.status, "queued");
    assert.equal((await local.resumeModelCorrection(f.runId, requestId))!.status, "queued");
    assert.equal((await local.stopModelCorrection(f.runId, requestId))!.status, "cancelled");
    assert.equal((await local.stopModelCorrection(f.runId, requestId))!.status, "cancelled");
    await assert.rejects(local.resumeModelCorrection(f.runId, requestId), /resume unavailable/);
    await local.close(); local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    assert.equal((await local.modelCorrectionState(f.runId, requestId))!.status, "cancelled");
    assert.equal(f.trace.filter(row => row === "launch").length, launches);
  } finally { await local.close(); }
}, "passed", { retainFailure: true }));

const restoreLargeOriginal = Buffer.alloc(2_100_123, 0x41);
restoreLargeOriginal[0] = 0; restoreLargeOriginal[restoreLargeOriginal.length - 1] = 255;

test("V2 failed correction native restore proves original raw Git result and signed release without model replay",
  { skip: process.platform !== "win32", timeout: 300_000 }, async () => fixture(async f => {
    const startedAt = Date.now(), stage = (name: string) => console.log(JSON.stringify({ nativeCorrectionRestoreStage: name, elapsedMs: Date.now() - startedAt }));
    const r = await modelCorrectionFixture(f); stage("original-feedback-ready");
    let turns = 0;
    const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler,
      verifyRevisionCandidateAbandon: r.reader.verifySchedulerCandidateAbandon, verifyCorrectionRestore: correctionRestoreSchedulerVerifier(f.proofs) });
    r.options.runner.scheduler = scheduler;
    r.options.runner.launch = async owner => {
      const provider = await f.participant.launch!(owner);
      provider.client.startTurn = async () => {
        turns++; stage("model-turn-started"); await writeFile(join(f.config.checkout, "src/result.txt"), "failed candidate\n");
        await unlink(join(f.config.checkout, "src/restore-large.bin"));
        await writeFile(join(f.config.checkout, "src/candidate-new.txt"), "candidate addition\r\n");
        return "fixture-turn";
      };
      return provider;
    };
    const correction = versionedTaskModelCorrection(r.options), requestId = randomUUID(), operationId = randomUUID();
    const preview = await correction.preview(); await correction.request(requestId, preview.sourceSha256);
    assert.equal((await correction.execute(requestId)).status, "edited"); stage("model-edited-once");
    const checked = await correction.validate(requestId, correctionPhaseId(requestId, "validation"));
    assert.equal(checked.status, "failed"); stage("fixed-check-failed");
    await r.feedback("復元後も追加の指摘を保持してください。");
    const immutable = await Promise.all(r.originalPaths.map(path => readFile(path)));
    const restore = await correction.restorePreview(requestId); stage("restore-preview");
    assert.equal(restore.plan.source.feedbackIds.length, 2);
    assert.deepEqual(restore.plan.files.map(f => f.path), ["src/candidate-new.txt", "src/restore-large.bin", "src/result.txt"]);
    const confirmationId = randomUUID(), confirmationRef = "user:http-task-correction-restore:" + confirmationId;
    // Synthetic human admission is explicit. This fixture proves native files
    // and receipts, never an actual provider or a real person's acceptance.
    await f.proofs.createCommitted({ id: confirmationId, action: "operation", caseId: requestId, runId: f.runId,
      artifactSha256: restore.previewSha256, verificationRef: null, data: { kind: "task-correction-restore", requestId, operationId,
        configSha256: f.configSha256, bindingHash: f.config.binding.hash, previewSha256: restore.previewSha256 } });
    await assert.rejects(correction.restore(requestId, operationId, restore.previewSha256, "user:synthetic-missing"), /confirmation authority/);
    const blocker = { id: "fixture-restore-blocker", parentId: null, dependencies: [], role: "luna" as const,
      checkout: f.config.checkout, checkoutMode: "write" as const, resources: [], reserveUsd: 0 };
    await scheduler.append({ key: "restore-blocker-submit", at: now(), action: { type: "submit", work: blocker } });
    await scheduler.claim(blocker.id, "restore-blocker-claim");
    assert.equal((await correction.restore(requestId, operationId, restore.previewSha256, confirmationRef)).status, "held");
    const waiting = (await scheduler.read()).events;
    assert.equal((await correction.restore(requestId, operationId, restore.previewSha256, confirmationRef)).status, "held");
    assert.deepEqual((await scheduler.read()).events, waiting, "observation never automatically claims queued restore");
    await scheduler.append({ key: "restore-blocker-release", at: now(), action: { type: "settle", workId: blocker.id,
      outcome: "verified", evidenceRef: "fixture:writer-exit", actualCostUsd: null } });
    stage("queued-restore-explicit-resume");
    const result = await correction.resumeRestore(requestId, operationId, restore.previewSha256, confirmationRef); stage("native-restored-released");
    assert.equal(result.status, "released"); assert.equal(result.outcome, "restored");
    assert.ok(result.resultRef && result.releasedRef);
    assert.deepEqual(await captureVersionedGitResult(f.config.checkout), restore.snapshot.result);
    assert.deepEqual(await readFile(join(f.config.checkout, "src/restore-large.bin")), restoreLargeOriginal);
    assert.equal(await readFile(join(f.config.checkout, "src/result.txt"), "utf8"), "fixture result\r\n");
    await assert.rejects(access(join(f.config.checkout, "src/candidate-new.txt")), { code: "ENOENT" });
    assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
    const settled = await scheduler.read(), entry = settled.state!.entries.find(e => e.work.id === "correction-restore-" + operationId)!;
    assert.equal(entry.status, "verified"); assert.equal(entry.evidenceRef, result.releasedRef);
    assert.equal("purpose" in entry.work && entry.work.purpose, "correction_restore");
    assert.equal(turns, 1);
    assert.deepEqual(await correction.restore(requestId, operationId, restore.previewSha256, confirmationRef), result);
    assert.deepEqual((await scheduler.read()).events, settled.events, "same operation only reads original evidence");
    await assert.rejects(correction.restore(requestId, operationId, "0".repeat(64), confirmationRef), /human restore confirmation differs/);
    assert.equal(turns, 1); stage("same-operation-no-replay");
    // Receipt authentication stays historical after today's checkout changes.
    // It grants no fresh correction or writer against the changed checkout.
    await writeFile(join(f.config.checkout, "src/result.txt"), "later local change");
    const scope = { runId: f.runId, configSha256: f.configSha256, bindingHash: f.config.binding.hash, requestId, operationId };
    assert.equal((await readCorrectionRestoreOperation(f.proofs, scope)).status, "released");
    const freshReader = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler,
      verifyRevisionCandidateAbandon: r.reader.verifySchedulerCandidateAbandon, verifyCorrectionRestore: correctionRestoreSchedulerVerifier(f.proofs) });
    assert.deepEqual((await freshReader.read()).events, settled.events);
    const missingVerifier = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler,
      verifyRevisionCandidateAbandon: r.reader.verifySchedulerCandidateAbandon });
    await assert.rejects(missingVerifier.read(), /correction restore/i);
    const child = await f.proofs.correctionRestoreTransport(f.runId, operationId);
    const equalityPath = join(child.root, "target-applications", f.runId, operationId, "restore-equality.json");
    const equality = await readFile(equalityPath); await writeFile(equalityPath, "{}\n");
    await assert.rejects(readCorrectionRestoreOperation(f.proofs, scope), /changed|differs/);
    await writeFile(equalityPath, equality);
    assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
    stage("historical-read-and-tamper-refusal");
  }, "passed", { initialBinary: restoreLargeOriginal, resultText: "fixture result\r\n", originalTurnTimeoutMs: 60_000, retainFailure: true,
    fixedCommandTimeoutMs: 60_000, fixedCommandArgs: ["-e", "process.exit(require('fs').readFileSync('src/result.txt','utf8')==='fixture result\\r\\n'?0:7)"] }));

test("V2 public HTTP correction restores raw originals across queued restart and admits a fresh correction only after signed release",
  { skip: process.platform !== "win32", timeout: 420_000 }, async () => fixture(async f => {
    const startedAt = Date.now(), stage = (name: string) => console.log(JSON.stringify({ publicRestoreStage: name, elapsedMs: Date.now() - startedAt }));
    const r = await modelCorrectionFixture(f); await f.service.close(); stage("original-feedback-ready");
    const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
    const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler,
      verifyRevisionCandidateAbandon: r.reader.verifySchedulerCandidateAbandon, verifyCorrectionRestore: correctionRestoreSchedulerVerifier(f.proofs) });
    let turns = 0;
    const participant = { ...f.participant, reviews: r.reviews, revisionReader: r.reader, turnTimeoutMs: 60_000,
      modelCorrectionActions: "authenticated-model-revision/1" as const,
      launch: async (owner: Parameters<NonNullable<VersionedTaskServiceParticipant["launch"]>>[0]) => {
        const provider = await f.participant.launch!(owner);
        provider.client.startTurn = async () => {
          turns++;
          if (turns === 1) {
            await writeFile(join(f.config.checkout, "src/result.txt"), "failed candidate\n");
            await unlink(join(f.config.checkout, "src/restore-large.bin"));
            await writeFile(join(f.config.checkout, "src/candidate-new.txt"), "candidate addition\r\n");
          } else await writeFile(join(f.config.checkout, "src/result.txt"), "corrected result\r\n");
          return "fixture-turn";
        };
        return provider;
      } };
    let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    let blockedPeer: LocalTaskService | null = null;
    let handler = createTaskHttp(local, { token: "fixture-token" });
    const server = createServer(async (req, res) => { await handler(req, res, new URL(req.url!, `http://${req.headers.host}`)); });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`, endpoint = base + "/api/tasks/" + f.runId + "/";
    const headers = { cookie: "ebi_auth=fixture-token", origin: base, "content-type": "application/json" };
    const get = async (path: string) => { const response = await fetch(endpoint + path, { headers }); assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
    const post = (path: string, input: unknown) => fetch(endpoint + path, { method: "POST", headers, body: JSON.stringify(input) });
    const requestId = randomUUID(), cancelledOperation = randomUUID(), operationId = randomUUID();
    const statePath = (operation?: string) => "model-correction-restore?requestId=" + requestId + (operation ? "&operationId=" + operation : "");
    try {
      const preview = await get("model-correction-preview");
      assert.equal((await post("model-correction-start", { requestId, sourceSha256: preview.sourceSha256 })).status, 202);
      await eventually(() => local.modelCorrectionState(f.runId, requestId), value => value?.status === "failed", 120_000);
      assert.equal(turns, 1); stage("public-candidate-failed");
      await r.feedback("復元後もこの追加の指摘を保持してください。");
      const immutable = await Promise.all(r.originalPaths.map(path => readFile(path)));
      const beforeReads = (await scheduler.read()).events;
      const restore = await get("model-correction-restore-preview?requestId=" + requestId);
      assert.deepEqual(restore.files.map((file: any) => file.path), ["src/candidate-new.txt", "src/restore-large.bin", "src/result.txt"]);
      assert.equal(restore.files.find((file: any) => file.path === "src/result.txt").originalText, "fixture result\r\n");
      const binary = restore.files.find((file: any) => file.path === "src/restore-large.bin");
      assert.equal(binary.originalBytes, 2_100_123); assert.equal(binary.candidateTextStatus, "absent"); assert.equal(binary.originalTextStatus, "too_large");
      assert.equal(await get(statePath()), null);
      assert.deepEqual((await scheduler.read()).events, beforeReads, "preview/state GET never claims or publishes");
      const rejectedId = randomUUID();
      assert.equal((await post("model-correction-restore-start", { requestId, operationId: rejectedId, previewSha256: "0".repeat(64) })).status, 409);
      assert.equal(await f.proofs.read(rejectedId), null); assert.deepEqual((await scheduler.read()).events, beforeReads);
      await scheduler.append({ key: "public-restore-no-workers", at: now(), action: { type: "set_capacity",
        capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture:hold-before-restore" } });
      const failedAckOperation = randomUUID(), originalRead = TaskModelCorrectionRestoreActions.prototype.read;
      let wakeCalls = 0, snapshotComplete = false, snapshotMode: "failed" | "ordered" | null = "failed";
      local.bindConfigurationAdmission(async operation => operation(), operation => {
        if (snapshotMode !== null) {
          wakeCalls++;
          assert.equal(snapshotComplete, true, "native dispatch cannot contend with its admission snapshot");
        }
        operation();
      });
      TaskModelCorrectionRestoreActions.prototype.read = async function(this: TaskModelCorrectionRestoreActions, currentRequestId, currentOperationId) {
        if (currentRequestId === requestId && currentOperationId === failedAckOperation && snapshotMode === "failed") {
          throw Error("PRIVATE_SYNTHETIC_ADMISSION_READ_FAILURE");
        }
        if (currentRequestId === requestId && currentOperationId === cancelledOperation && snapshotMode === "ordered") {
          // A capacity wake from another operation must also wait until this
          // admission snapshot is complete, not just the direct start caller.
          this.kick();
          const value = await originalRead.call(this, currentRequestId, currentOperationId);
          snapshotComplete = true; return value;
        }
        return originalRead.call(this, currentRequestId, currentOperationId);
      };
      try {
        const failedAck = await post("model-correction-restore-start", { requestId, operationId: failedAckOperation, previewSha256: restore.previewSha256 });
        assert.equal(failedAck.status, 409); assert.doesNotMatch(await failedAck.text(), /PRIVATE_SYNTHETIC/);
        assert.equal(wakeCalls, 0, "a failed ACK read must not start or schedule native restoration");
        assert.ok(await f.proofs.read(failedAckOperation), "durable confirmation survives ACK failure");
        snapshotMode = null;
        const heldAck = await get(statePath(failedAckOperation));
        assert.equal(heldAck.status, "queued"); assert.equal(heldAck.canResume, true); assert.equal(heldAck.canCancel, true);
        assert.equal((await post("model-correction-restore-cancel", { requestId, operationId: failedAckOperation })).status, 200);
        snapshotMode = "ordered"; snapshotComplete = false;
        const accepted = await post("model-correction-restore-start", { requestId, operationId: cancelledOperation, previewSha256: restore.previewSha256 });
        assert.equal(accepted.status, 202);
        const acceptedState = await accepted.json(); assert.equal(acceptedState.status, "queued"); assert.equal(acceptedState.canResume, false);
        assert.equal(snapshotComplete, true); assert.equal(wakeCalls, 1, "only the wake after the completed snapshot is admitted");
      } finally {
        snapshotMode = null; TaskModelCorrectionRestoreActions.prototype.read = originalRead;
        local.bindConfigurationAdmission(async operation => operation(), operation => operation());
      }
      await eventually(() => local.modelCorrectionRestoreState(f.runId, requestId, cancelledOperation), value => value?.status === "queued" && value.canCancel, 20_000);
      const admitted = (await scheduler.read()).events;
      assert.equal((await post("model-correction-restore-start", { requestId, operationId: cancelledOperation, previewSha256: restore.previewSha256 })).status, 202);
      assert.deepEqual((await scheduler.read()).events, admitted, "same POST does not resume or publish again");
      await local.close();
      local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant }); handler = createTaskHttp(local, { token: "fixture-token" });
      const waiting = await get(statePath()); assert.equal(waiting.operationId, cancelledOperation); assert.equal(waiting.canResume, true);
      assert.equal((await post("model-correction-restore-cancel", { requestId, operationId: cancelledOperation })).status, 200);
      assert.equal((await get(statePath(cancelledOperation))).status, "cancelled");
      assert.equal(await readFile(join(f.config.checkout, "src/result.txt"), "utf8"), "failed candidate\n");
      assert.equal(turns, 1); stage("queued-restart-and-cancel");
      assert.equal((await post("model-correction-restore-start", { requestId, operationId, previewSha256: restore.previewSha256 })).status, 202);
      await eventually(() => local.modelCorrectionRestoreState(f.runId, requestId, operationId), value => value?.status === "queued" && value.canCancel, 20_000);
      await local.close();
      local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant }); handler = createTaskHttp(local, { token: "fixture-token" });
      assert.equal((await get(statePath(operationId))).canResume, true);
      let resumeReads = 0, resumeWakes = 0, resumeSnapshotComplete = false;
      let resumeMode: "failed" | "ordered" | null = "failed";
      const savedResumeConfirmation = await f.proofs.read(operationId);
      local.bindConfigurationAdmission(async operation => operation(), operation => {
        if (resumeMode !== null) {
          resumeWakes++; assert.equal(resumeSnapshotComplete, true, "resume wake must follow its admission snapshot");
        }
        operation();
      });
      TaskModelCorrectionRestoreActions.prototype.read = async function(this: TaskModelCorrectionRestoreActions, currentRequestId, currentOperationId) {
        if (currentRequestId === requestId && currentOperationId === operationId && resumeMode !== null) {
          resumeReads++;
          if (resumeMode === "failed" && resumeReads === 2) throw Error("PRIVATE_SYNTHETIC_RESUME_READ_FAILURE");
          const hint = (this as unknown as { pending: { operationId: string; snapshotReady: boolean } | null }).pending;
          if (resumeMode === "ordered" && hint?.operationId === operationId && !hint.snapshotReady) {
            this.kick(); const value = await originalRead.call(this, currentRequestId, currentOperationId);
            resumeSnapshotComplete = true; return value;
          }
        }
        return originalRead.call(this, currentRequestId, currentOperationId);
      };
      try {
        const failedResume = await post("model-correction-restore-resume", { requestId, operationId });
        assert.equal(failedResume.status, 409); assert.doesNotMatch(await failedResume.text(), /PRIVATE_SYNTHETIC/);
        assert.equal(resumeWakes, 0); assert.equal(resumeReads, 2);
        assert.deepEqual(await f.proofs.read(operationId), savedResumeConfirmation, "resume ACK failure cannot replace the original approval");
        resumeMode = null;
        assert.equal((await get(statePath(operationId))).canResume, true, "failed resume snapshot clears only its local hint");
        resumeMode = "ordered"; resumeReads = 0;
        const acceptedResume = await post("model-correction-restore-resume", { requestId, operationId });
        assert.equal(acceptedResume.status, 202); assert.equal((await acceptedResume.json()).canResume, false);
        assert.equal(resumeSnapshotComplete, true); assert.equal(resumeWakes, 1);
      } finally {
        resumeMode = null; TaskModelCorrectionRestoreActions.prototype.read = originalRead;
        local.bindConfigurationAdmission(async operation => operation(), operation => operation());
      }
      await eventually(() => local.modelCorrectionRestoreState(f.runId, requestId, operationId), value => value?.status === "queued" && !value.canResume, 20_000);
      blockedPeer = local; // Keep this process's dispatch hint while another host finishes the same operation.
      local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant }); handler = createTaskHttp(local, { token: "fixture-token" });
      await scheduler.append({ key: "public-restore-workers-return", at: now(), action: { type: "set_capacity",
        capacity: { maxConcurrent: 1, planners: 1, workers: 1 }, sourceRef: "fixture:restore-capacity" } });
      const afterRestart = (await scheduler.read()).events;
      assert.equal((await get(statePath(operationId))).canResume, true);
      assert.equal((await get(statePath())).status, "queued");
      assert.deepEqual((await scheduler.read()).events, afterRestart, "restart and available capacity do not restore dispatch intent");
      await assert.rejects(access(join(f.proofs.root, "correction-restore-transports", f.runId, operationId)), { code: "ENOENT" });
      assert.equal((await post("model-correction-restore-resume", { requestId, operationId })).status, 202); stage("explicit-public-resume");
      const restored = await eventually(async () => { await new Promise(done => setTimeout(done, 750)); return get(statePath(operationId)); },
        value => value?.status === "restored" || value?.status === "needs_reconciliation", 180_000);
      assert.equal(restored.status, "restored"); assert.equal(restored.canStartNew, true); assert.equal(restored.canCancel, false);
      assert.equal(turns, 1); assert.equal((await f.proofs.read(operationId))!.action, "operation");
      assert.deepEqual(await readFile(join(f.config.checkout, "src/restore-large.bin")), restoreLargeOriginal);
      assert.equal(await readFile(join(f.config.checkout, "src/result.txt"), "utf8"), "fixture result\r\n");
      await assert.rejects(access(join(f.config.checkout, "src/candidate-new.txt")), { code: "ENOENT" });
      assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
      const settled = (await scheduler.read()).events;
      assert.equal((await post("model-correction-restore-start", { requestId, operationId, previewSha256: restore.previewSha256 })).status, 202);
      assert.deepEqual((await scheduler.read()).events, settled); stage("restored-signed-release");
      // Normal Git status refreshes recreated tracked files' stat cache after release.
      // It must not make identical original content permanently unusable for a new correction.
      execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: f.config.checkout, windowsHide: true });
      const fresh = await get("model-correction-preview"); assert.equal(fresh.feedback.length, 2);
      // No read or capacity wake on B after A's completion: the mutation must reconcile its own stale local hint.
      handler = createTaskHttp(blockedPeer!, { token: "fixture-token" });
      const newRequestId = randomUUID(), external = join(f.config.checkout, "src/external.txt");
      await writeFile(external, "external dirty\n");
      assert.equal((await local.modelCorrectionRestoreState(f.runId, requestId, operationId))!.status, "restored", "historical evidence does not inspect today's checkout");
      assert.equal((await post("model-correction-start", { requestId: newRequestId, sourceSha256: fresh.sourceSha256 })).status, 409);
      assert.equal(turns, 1); assert.deepEqual((await scheduler.read()).events, settled);
      assert.equal(await readFile(external, "utf8"), "external dirty\n"); await unlink(external);
      assert.equal((await post("model-correction-start", { requestId: newRequestId, sourceSha256: fresh.sourceSha256 })).status, 202);
      const corrected = await eventually(() => blockedPeer!.modelCorrectionState(f.runId, newRequestId), value => value?.status === "ready_for_adoption" || value?.status === "needs_reconciliation", 120_000);
      assert.equal(corrected!.status, "ready_for_adoption"); assert.equal(corrected!.fixedChecksPassed, true); assert.equal(turns, 2);
      assert.equal(await readFile(join(f.config.checkout, "src/result.txt"), "utf8"), "corrected result\r\n");
      assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
      stage("fresh-public-correction-verified");
    } finally { await new Promise<void>(done => server.close(() => done())); await local.close(); await blockedPeer?.close(); }
  }, "passed", { initialBinary: restoreLargeOriginal, resultText: "fixture result\r\n", originalTurnTimeoutMs: 60_000, retainFailure: true,
    fixedCommandTimeoutMs: 60_000, fixedCommandArgs: ["-e", "process.exit(require('fs').readFileSync('src/result.txt','utf8')==='failed candidate\\n'?7:0)"] }));

test("V2 public correction pauses unclaimed fixed checks and resumes them without repeating the model", { skip: process.platform !== "win32", timeout: 180_000 }, async () => fixture(async f => {
  const startedAt = Date.now(), stage = (name: string) => console.log(JSON.stringify({ correctionRestoreStage: name, elapsedMs: Date.now() - startedAt }));
  const r = await modelCorrectionFixture(f), configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  stage("original-feedback-ready");
  let turns = 0;
  const participant = { ...f.participant, reviews: r.reviews, revisionReader: r.reader, turnTimeoutMs: 60_000,
    modelCorrectionActions: "authenticated-model-revision/1" as const,
    launch: async (owner: Parameters<NonNullable<VersionedTaskServiceParticipant["launch"]>>[0]) => {
      const provider = await f.participant.launch!(owner), stop = provider.stop;
      provider.client.startTurn = async () => {
        turns++; await writeFile(join(f.config.checkout, "src/result.txt"), "fixed-check-failure");
        const candidate = Buffer.from(restoreLargeOriginal); candidate[1] = 0x42;
        await writeFile(join(f.config.checkout, "src/restore-large.bin"), candidate);
        return "fixture-turn";
      };
      provider.stop = async () => { const result = await stop(); await f.scheduler.append({ key: "pause-correction-capacity", at: now(), action: {
        type: "set_capacity", capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture:pause-after-model" } }); return result; };
      return provider;
    } };
  const local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant }), requestId = randomUUID();
  stage("local-open");
  const immutable = await Promise.all(r.originalPaths.map(path => readFile(path)));
  try {
    const preview = await local.modelCorrectionPreview(f.runId); await local.startModelCorrection(f.runId, requestId, preview.sourceSha256);
    stage("request-submitted");
    const queued = await eventually(() => local.modelCorrectionState(f.runId, requestId), value => value?.status === "checks_queued" && value.canStop, 90_000);
    stage("fixed-checks-queued");
    assert.equal(queued!.modelTurnStarted, true);
    const paused = await local.stopModelCorrection(f.runId, requestId); assert.equal(paused!.status, "checks_queued"); assert.equal(paused!.canStop, false); assert.equal(paused!.canResume, true);
    stage("fixed-checks-paused");
    await f.scheduler.append({ key: "restore-correction-capacity", at: now(), action: { type: "set_capacity", capacity: { maxConcurrent: 1, planners: 1, workers: 1 }, sourceRef: "fixture:release-after-pause" } });
    assert.equal((await local.modelCorrectionState(f.runId, requestId))!.status, "checks_queued", "capacity availability alone never restarts paused checks");
    await local.resumeModelCorrection(f.runId, requestId);
    stage("fixed-checks-resumed");
    const failed = await eventually(() => local.modelCorrectionState(f.runId, requestId), value => value?.status === "failed", 60_000);
    stage("fixed-checks-failed");
    assert.equal(failed!.fixedChecksPassed, false); assert.equal(failed!.canResume, false); assert.equal(turns, 1);
    await assert.rejects(local.modelCorrectionPreview(f.runId), /checkout must match/);
    const beforeRejectedStart = (await r.scheduler.read()).events;
    await assert.rejects(local.startModelCorrection(f.runId, randomUUID(), preview.sourceSha256), /previous correction must be resolved/);
    assert.deepEqual((await r.scheduler.read()).events, beforeRejectedStart, "rejected requests publish no work or new model turn");
    assert.equal(turns, 1);
    const beforeReads = (await r.scheduler.read()).events;
    const restore = await versionedTaskModelCorrection(r.options).restorePreview(requestId);
    stage("restore-preview");
    assert.equal(restore.plan.requestId, requestId); assert.equal(restore.humanAcceptance, null); assert.equal(restore.nativeRestoration, null);
    assert.deepEqual(restore.plan.files.map(file => file.path), ["src/restore-large.bin", "src/result.txt"].sort());
    const textFile = restore.files.find(file => file.path === "src/result.txt")!;
    assert.equal(Buffer.from(textFile.before!, "base64").toString(), "fixed-check-failure");
    assert.equal(Buffer.from(textFile.after!, "base64").toString(), "fixture result");
    const binaryFile = restore.files.find(file => file.path === "src/restore-large.bin")!;
    assert.deepEqual(Buffer.from(binaryFile.after!, "base64"), restoreLargeOriginal);
    const candidateBinary = Buffer.from(restoreLargeOriginal); candidateBinary[1] = 0x42;
    assert.deepEqual(Buffer.from(binaryFile.before!, "base64"), candidateBinary);
    assert.equal(restore.previewSha256, canonicalTaskBindingHash(restore.plan));
    const originalBinary = restore.snapshot.files.find(file => file.path === "src/restore-large.bin")!;
    await assert.rejects(readTaskArtifactRef(f.config.outputDir, originalBinary.blobRef!), /Task artifact unsafe/);
    assert.deepEqual((await r.scheduler.read()).events, beforeReads, "restore preview never reserves a writer or settles a work item");
    assert.equal(turns, 1); assert.equal(await readFile(join(f.config.checkout, "src/result.txt"), "utf8"), "fixed-check-failure");
    assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
    await r.feedback("追加の修正指摘を保持してください。");
    const afterFeedback = await Promise.all(r.originalPaths.map(path => readFile(path)));
    const changed = await versionedTaskModelCorrection(r.options).restorePreview(requestId);
    stage("additional-feedback-preview");
    assert.notEqual(changed.previewSha256, restore.previewSha256); assert.equal(changed.plan.source.feedbackIds.length, 2);
    await writeFile(join(f.config.checkout, "src/result.txt"), "external dirty must not be overwritten");
    await assert.rejects(versionedTaskModelCorrection(r.options).restorePreview(requestId), /candidate changed/);
    stage("external-dirty-refused");
    await writeFile(join(f.config.checkout, "src/result.txt"), "fixed-check-failure");
    assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), afterFeedback);
    // Run the unsigned manual restoration last: a source preview can refresh
    // Git's index, so copying raw bytes back cannot reconstruct native pins.
    const beforeManualRequest = (await r.scheduler.read()).events;
    await writeFile(join(f.config.checkout, "src/result.txt"), "fixture result");
    await writeFile(join(f.config.checkout, "src/restore-large.bin"), restoreLargeOriginal);
    const manuallyRestored = await local.modelCorrectionPreview(f.runId);
    await assert.rejects(local.startModelCorrection(f.runId, randomUUID(), manuallyRestored.sourceSha256), /previous correction must be resolved/);
    assert.deepEqual((await r.scheduler.read()).events, beforeManualRequest, "unsigned restoration does not authorize new work");
    assert.equal(turns, 1);
    assert.equal(await readFile(join(f.config.checkout, "src/result.txt"), "utf8"), "fixture result");
    assert.deepEqual(await readFile(join(f.config.checkout, "src/restore-large.bin")), restoreLargeOriginal);
    assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), afterFeedback);
    stage("unsigned-manual-restoration-still-held");
  } finally { await local.close(); }
}, "passed", { initialBinary: restoreLargeOriginal, retainFailure: true, fixedCommandTimeoutMs: 60_000, fixedCommandArgs: ["-e", "process.exit(require('fs').readFileSync('src/result.txt','utf8')==='fixture result'?0:1)"] }));

for (const action of ["stop", "close"] as const) test(`V2 public correction ${action} waits for its owned model exit and restart holds the unknown turn`,
  { skip: process.platform !== "win32", timeout: 180_000 }, async () => fixture(async f => {
    const r = await modelCorrectionFixture(f), configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
    let waiting = false, stops = 0, turns = 0, release!: (value: any) => void;
    const terminal = new Promise<any>(resolve => { release = resolve; });
    const participant = { ...f.participant, reviews: r.reviews, revisionReader: r.reader, modelCorrectionActions: "authenticated-model-revision/1" as const,
      launch: async (owner: Parameters<NonNullable<VersionedTaskServiceParticipant["launch"]>>[0]) => {
        const provider = await f.participant.launch!(owner), originalStop = provider.stop;
        provider.client.startTurn = async () => { turns++; return "fixture-turn"; };
        provider.client.waitForTurn = async () => { waiting = true; return terminal; };
        provider.stop = async () => { const result = await originalStop(); stops++; release({ turnId: "fixture-turn", status: "cancelled" }); return result; };
        return provider;
      } };
    let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
    const immutable = await Promise.all(r.originalPaths.map(path => readFile(path))), requestId = randomUUID();
    try {
      const preview = await local.modelCorrectionPreview(f.runId);
      await local.startModelCorrection(f.runId, requestId, preview.sourceSha256);
      await eventually(async () => waiting, value => value, 60_000);
      if (action === "stop") assert.equal((await local.stopModelCorrection(f.runId, requestId))!.status, "needs_reconciliation");
      await local.close();
      assert.equal(stops, 1, "shutdown confirms the owned provider exit exactly once"); assert.equal(turns, 1);
      local = await LocalTaskService.open(configuration, undefined, { versionedTasks: participant });
      const state = await local.modelCorrectionState(f.runId, requestId);
      assert.equal(state!.status, "needs_reconciliation"); assert.equal(state!.canResume, false);
      await assert.rejects(local.resumeModelCorrection(f.runId, requestId), /resume unavailable/);
      assert.equal(turns, 1); assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), immutable);
    } finally { release({ turnId: "fixture-turn", status: "cancelled" }); await local.close(); }
  }, "passed", { retainFailure: true }));

test("V2 model correction pins human feedback, edits once, validates and publishes a separately proven model revision", { skip: process.platform !== "win32", timeout: 180_000 }, async () => fixture(async f => {
  const startedAt = Date.now(), stage = (name: string) => console.log(JSON.stringify({ correctionSnapshotStage: name, elapsedMs: Date.now() - startedAt }));
  const r = await modelCorrectionFixture(f);
  stage("original-feedback-ready");
  const settings = join(f.root, "correction-settings"); await mkdir(settings); let nativeAdmissions = 0;
  r.runner.admit = operation => withConfigurationAdmission(settings, f.config.binding.configuration.hash, async () => {
    nativeAdmissions++; return operation();
  });
  r.runner.admitExecution = r.runner.admit;
  await r.feedback("元の契約と src 以外を変更しないでください。");
  const before = await Promise.all(r.originalPaths.map(path => readFile(path)));
  let correctionTurns = 0;
  r.runner.launch = async owner => {
    const process = await f.participant.launch!(owner);
    process.client.startTurn = async (prompt, effort) => {
      correctionTurns++; f.trace.push("correction-turn");
      assert.match(prompt, /ここだけ直して/); assert.match(prompt, /元の契約と src 以外/);
      assert.match(prompt, /approved fixture plan/); assert.match(prompt, /fixture context/);
      assert.match(prompt, /固定成果本文/); assert.match(prompt, /fixture result/);
      assert.equal(effort, f.config.binding.roles.implementer.profile.effort);
      await writeFile(join(f.config.checkout, "src", "result.txt"), "Corrected model result");
      return "fixture-turn";
    };
    return process;
  };
  let correction = versionedTaskModelCorrection(r.options);
  const preview = await correction.preview(), requestId = randomUUID();
  assert.equal(preview.requested.model, f.config.binding.roles.implementer.profile.model);
  assert.equal((await correction.request(requestId, preview.sourceSha256)).status, "queued");
  assert.equal((await correction.request(requestId, preview.sourceSha256)).status, "queued");
  stage("request2-idempotent");
  const snapshotContext = { config: f.config, configSha256: f.configSha256, title: "Fixture V2 Task", contract: f.contract };
  const savedRequest = await readModelCorrectionRequest(snapshotContext, f.proofs, requestId);
  assert.equal(savedRequest!.request.schema, "negi-task-model-correction-request/2");
  assert.ok(savedRequest!.request.schema === "negi-task-model-correction-request/2");
  const originalSnapshot = await readCorrectionBefore(snapshotContext, requestId, savedRequest!.request.beforeFilesRef,
    savedRequest!.request.previousResultSha256);
  assert.equal(originalSnapshot.files.find(file => file.path === "src/result.txt")!.blobRef!.slice(-64), hash("fixture result"));
  // Seed an actual version 1 signed request in its own directory. Its exact
  // historical bytes remain readable without fabricating original file data.
  const legacyId = randomUUID(), { beforeFilesRef: _snapshot, ...requestFields } = savedRequest!.request;
  const legacy = { ...requestFields, schema: "negi-task-model-correction-request/1", requestId: legacyId,
    work: versionedTaskCorrectionWork(versionedTaskScheduledWork(f.config, f.configSha256), legacyId), claimKey: `model-correction:${legacyId}:claim` };
  const legacyRoot = join(f.config.outputDir, "model-corrections", legacyId), legacyBytes = Buffer.from(JSON.stringify(legacy) + "\n");
  await mkdir(legacyRoot); await writeFile(join(legacyRoot, "request.json"), legacyBytes);
  await f.proofs.createTaskExecutionReceipt({ runId: f.runId, configSha256: f.configSha256, bindingHash: f.config.binding.hash,
    attemptId: legacyId, intentId: `model-correction:${legacyId}`, action: "request",
    data: { requestSha256: hash(legacyBytes), permissionPolicySha256: f.config.binding.permissionPolicy.sha256 } }, legacyId);
  const legacyRead = await readModelCorrectionRequest(snapshotContext, f.proofs, legacyId);
  assert.equal(legacyRead!.request.schema, "negi-task-model-correction-request/1"); assert.deepEqual(legacyRead!.requestBytes, legacyBytes);
  await assert.rejects(correction.restorePreview(legacyId), /snapshot unavailable for this request version/);
  assert.deepEqual(await readFile(join(legacyRoot, "request.json")), legacyBytes);
  assert.equal(correctionTurns, 0);
  stage("legacy-request1-read");
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
  const edited = await correction.execute(requestId);
  stage("model-edited");
  assert.equal(edited.status, "edited"); assert.equal(edited.modelTurnStarted, true);
  assert.equal(edited.fixedChecksPassed, null); assert.equal(edited.humanAdoption, null);
  assert.ok(nativeAdmissions > 5, "model I/O and result publication use actual native settings leases");
  assert.equal(correctionTurns, 1);
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
  correction = versionedTaskModelCorrection(r.options);
  assert.deepEqual(await correction.execute(requestId), edited);
  assert.deepEqual(await correction.read(requestId), edited); assert.equal(correctionTurns, 1);
  const context = { config: f.config, configSha256: f.configSha256, title: "Fixture V2 Task", contract: f.contract },
    modelResult = await readModelCorrectionResult(context, f.proofs, edited.resultReceiptRef!);
  assert.equal(modelResult.request.source.feedbackIds.length, 2);
  assert.deepEqual(modelResult.payload.usage, { inputTokens: 4, outputTokens: 5, cachedInputTokens: 0, reasoningOutputTokens: 1 });
  const checked = await correction.validate(requestId, randomUUID());
  stage("fixed-checks-validated");
  assert.equal(checked.status, "validated"); assert.equal(checked.modelTurnStarted, true); assert.equal(checked.humanAdoption, null);
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
  const publisher = versionedTaskRevisionPublisher({ ...r.options, registerCurrentReview: async () => {}, candidateCapacityReleased: () => {} }),
    prepared = await publisher.prepare(randomUUID(), checked.resultRef!);
  stage("revision-prepared");
  assert.equal(prepared.modelTurnStarted, true);
  const payload = JSON.parse(await readFile(prepared.payloadRef.split("#sha256=")[0], "utf8"));
  assert.equal(payload.mode, "model_correction"); assert.equal(payload.modelCorrectionResultRef, edited.resultReceiptRef);
  await assert.rejects(publisher.publish(prepared.adoptionRequestId, "user:synthetic-uncommitted"));
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
  // This receipt is fixture-only; it is never evidence of real user adoption.
  const human = await r.humanProofs.createCommitted({ id: randomUUID(), action: "revision-adopt", caseId: r.original.review.id,
    runId: f.runId, artifactSha256: payload.fromArtifactRef.slice(-64), verificationRef: payload.fromEvidenceRef, data: { payloadRef: prepared.payloadRef } });
  const published = await publisher.publish(prepared.adoptionRequestId, `user:http-review:${human.id}`);
  stage("revision-published");
  assert.equal(published.status, "published"); assert.equal(published.modelTurnStarted, true);
  const state = (await (await openVersionedTaskLedger(r.runner)).read()).state!, entry = state.resultRevisions!.at(-1)!;
  const revised = await r.reader.read(entry.revisionRef, entry.evidenceRef);
  assert.equal(revised.payload.mode, "model_correction"); assert.equal(revised.payload.modelCorrectionResultRef, edited.resultReceiptRef);
  const service = await r.open(), view = await service.snapshot(f.runId);
  assert.equal(view.status, "ready_for_review"); assert.equal(view.resultRevisionCount, 1); assert.equal(view.acceptedBy, null);
  assert.equal(correctionTurns, 1);
  assert.deepEqual(await readFile(join(f.config.outputDir, "review-manifest.json")), before[1]);
  assert.deepEqual(await readFile(r.original.artifactRef.split("#sha256=")[0]), before[3]);
  const completionId = modelResult.payload.completionRef.slice("task-execution:".length).split("#sha256=")[0],
    completionPath = join(f.proofs.root, `task-execution-${completionId}.json`), bytes = await readFile(completionPath);
  await unlink(completionPath);
  try { await assert.rejects(r.reader.read(entry.revisionRef, entry.evidenceRef)); }
  finally { await writeFile(completionPath, bytes); }
  assert.equal((await r.reader.read(entry.revisionRef, entry.evidenceRef)).payload.mode, "model_correction");
}, "passed", { fixedCommandTimeoutMs: 60_000, retainFailure: true }));

test("V2 protected correction source permits in-scope turn edits and still rejects preturn or foreign edits", { timeout: 180_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), correction = versionedTaskModelCorrection(r.options), preview = await correction.preview(), id = randomUUID();
  await correction.request(id, preview.sourceSha256);
  const context = { config: f.config, configSha256: f.configSha256, title: "Fixture V2 Task", contract: f.contract };
  const saved = await readModelCorrectionRequest(context, f.proofs, id); assert(saved?.request.schema === "negi-task-model-correction-request/2");
  const original = await captureVersionedTaskRevisionSource(r.options, false), path = join(f.config.checkout, "src", "result.txt"), before = await readFile(path);
  const added = join(f.config.checkout, "src", "new-scoped-file.txt"), outside = join(f.config.checkout, "outside.txt");
  await assertCorrectionDispatchGitUnchanged(context, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, original.result, false);
  assert.deepEqual((await captureCorrectionDispatchSource(r.options, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, false)).result, original.result);
  try {
    await writeFile(path, "owned in-progress correction"); await writeFile(added, "owned new scoped file");
    await assert.rejects(captureVersionedTaskRevisionSource(r.options, false), /checkout must match/);
    const live = await captureVersionedTaskRevisionInProgressSource(r.options);
    assert.deepEqual(live.source, original.source); assert.notDeepEqual(live.result, original.result);
    await assert.rejects(assertCorrectionDispatchGitUnchanged(context, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, live.result, false), /result changed before turn/);
    await assertCorrectionDispatchGitUnchanged(context, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, live.result, true);
    assert.deepEqual((await captureCorrectionDispatchSource(r.options, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, true)).result, live.result);
    await assert.rejects(captureCorrectionDispatchSource(r.options, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, false), /checkout must match/);
    await writeFile(outside, "owned foreign edit");
    await assert.rejects(captureVersionedTaskRevisionInProgressSource(r.options), /checkout must match/);
    await assert.rejects(captureCorrectionDispatchSource(r.options, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, true), /checkout must match/);
  } finally { await writeFile(path, before); await unlink(added).catch(() => {}); await unlink(outside).catch(() => {}); }
}, "passed", { retainFailure: true }));

test("V2 protected correction source rejects live Git metadata drift despite unchanged result bytes", { timeout: 180_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), correction = versionedTaskModelCorrection(r.options), preview = await correction.preview(), id = randomUUID();
  await correction.request(id, preview.sourceSha256);
  const context = { config: f.config, configSha256: f.configSha256, title: "Fixture V2 Task", contract: f.contract };
  const saved = await readModelCorrectionRequest(context, f.proofs, id); assert(saved?.request.schema === "negi-task-model-correction-request/2");
  const snapshot = await readCorrectionBefore(context, id, saved.request.beforeFilesRef, saved.request.previousResultSha256);
  const current = await captureVersionedTaskRevisionSource(r.options, false), gitConfig = join(snapshot.target.commonDirectory, "config"), before = await readFile(gitConfig);
  await assertCorrectionDispatchGitUnchanged(context, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, current.result, false);
  assert.deepEqual((await captureCorrectionDispatchSource(r.options, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, false)).result, current.result);
  try {
    await writeFile(gitConfig, Buffer.concat([before, Buffer.from("\n# owned v31 metadata drift\n")]));
    const sameResult = await captureVersionedTaskRevisionInProgressSource(r.options); assert.deepEqual(sameResult.result, current.result);
    await assert.rejects(assertCorrectionDispatchGitUnchanged(context, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, sameResult.result, true), /Git metadata changed/);
    await assert.rejects(captureCorrectionDispatchSource(r.options, id, saved.request.beforeFilesRef, saved.request.previousResultSha256, true), /Git metadata changed/);
  } finally { await writeFile(gitConfig, before); }
}, "passed", { retainFailure: true }));

test("V2 prepared correction refuses fabricated worktree before claiming or launching", { timeout: 180_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), correction = versionedTaskModelCorrection(r.options), preview = await correction.preview();
  const id = randomUUID(), queued = await correction.request(id, preview.sourceSha256);
  const before = await Promise.all(r.originalPaths.map(path => readFile(path))), launches = f.trace.filter(value => value === "launch").length;
  const guarded = versionedTaskModelCorrection({ ...r.options, runner: { ...r.runner, preparedWorktree: {} as never } });
  await assert.rejects(guarded.execute(id), /original prepared Task worktree capability required/);
  const entry = (await r.scheduler.read()).state!.entries.find(value => value.work.id === queued.workId)!;
  assert.equal(entry.status, "queued"); assert.equal(entry.claimKey, null);
  assert.equal(f.trace.filter(value => value === "launch").length, launches);
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
}, "passed", { retainFailure: true }));

test("V2 model correction rejects stale feedback and new requirements before starting a provider", { timeout: 90_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f), correction = versionedTaskModelCorrection(r.options), preview = await correction.preview();
  const requestId = randomUUID(); await correction.request(requestId, preview.sourceSha256);
  await r.feedback("追加の現行修正です。");
  const before = await Promise.all(r.originalPaths.map(path => readFile(path)));
  await assert.rejects(correction.request(randomUUID(), preview.sourceSha256), /source changed/);
  const failed = await correction.execute(requestId);
  assert.equal(failed.status, "failed"); assert.equal(failed.modelTurnStarted, false);
  assert.deepEqual(await versionedTaskModelCorrection(r.options).execute(requestId), failed);
  assert.equal((await r.scheduler.read()).state!.entries.find(item => item.work.id === failed.workId)!.status, "failed");
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
  const local = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
    { versionedTasks: { ...f.participant, reviews: r.reviews, revisionReader: r.reader,
      modelCorrectionActions: "authenticated-model-revision/1" as const } });
  local.bindConfigurationAdmission(async operation => operation(), () => {});
  try {
    const fresh = await local.modelCorrectionPreview(f.runId), freshId = randomUUID();
    assert.equal((await local.modelCorrectionState(f.runId))!.modelTurnStarted, false);
    assert.equal((await local.startModelCorrection(f.runId, freshId, fresh.sourceSha256)).status, "queued",
      "a proven failure before model dispatch can use a fresh request");
    assert.equal(f.trace.filter(item => item === "launch").length, 1, "deferred public request starts no model");
  } finally { await local.close(); }
  await r.feedback("別ファイルに新機能を追加してください。", "new_requirement");
  await assert.rejects(correction.preview(), /new requirements need a new contract/);
  assert.equal(f.trace.filter(item => item === "launch").length, 1);
  assert.deepEqual(await Promise.all(r.originalPaths.slice(0, 2).map(path => readFile(path))), before.slice(0, 2));
}, "passed", { retainFailure: true }));

test("V2 model correction respects shared capacity and never resends an unknown started turn", { timeout: 90_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f); let correctionTurns = 0;
  r.runner.launch = async owner => {
    const process = await f.participant.launch!(owner);
    process.client.startTurn = async () => { correctionTurns++; throw Error("fixture start ACK lost after possible remote execution"); };
    return process;
  };
  const correction = versionedTaskModelCorrection(r.options), preview = await correction.preview(), requestId = randomUUID();
  const blocker = { ...versionedTaskScheduledWork(f.config, f.configSha256), id: `capacity-${randomUUID()}` };
  await r.scheduler.append(versionedTaskSchedulerEvent(blocker, "hold-correction-capacity", now(), { type: "submit", work: blocker }));
  assert.ok(await r.scheduler.tryClaim(blocker.id, "hold-correction-capacity:claim"));
  await correction.request(requestId, preview.sourceSha256);
  assert.equal((await correction.execute(requestId)).status, "queued");
  assert.equal(correctionTurns, 0); assert.equal(f.trace.filter(item => item === "launch").length, 1);
  await r.scheduler.append(versionedTaskSchedulerEvent(blocker, "release-correction-capacity", now(),
    { type: "settle", workId: blocker.id, outcome: "failed", evidenceRef: "user:synthetic-capacity-release", actualCostUsd: null }));
  const before = await Promise.all(r.originalPaths.map(path => readFile(path))), unknown = await correction.execute(requestId);
  assert.equal(unknown.status, "needs_reconciliation"); assert.equal(unknown.modelTurnStarted, null);
  assert.equal(correctionTurns, 1);
  assert.deepEqual(await versionedTaskModelCorrection(r.options).execute(requestId), unknown);
  assert.equal(correctionTurns, 1);
  assert.deepEqual(await Promise.all(r.originalPaths.map(path => readFile(path))), before);
  await assert.rejects(correction.validate(requestId, randomUUID()), /confirmed model result required/);
}, "passed", { retainFailure: true }));

test("V2 model correction holds crashed request locks and mismatched terminal scheduler evidence without blocking a fresh request", { timeout: 90_000 }, async () => fixture(async f => {
  const r = await modelCorrectionFixture(f); let turns = 0;
  r.runner.launch = async owner => {
    const process = await f.participant.launch!(owner);
    process.client.startTurn = async () => {
      turns++; await writeFile(join(f.config.checkout, "src", "result.txt"), "Corrected after independent pre-claim crash"); return "fixture-turn";
    };
    return process;
  };
  const correction = versionedTaskModelCorrection(r.options), preview = await correction.preview(), crashedId = randomUUID(), freshId = randomUUID();
  await correction.request(crashedId, preview.sourceSha256);
  const crashedLock = join(f.config.outputDir, `model-correction-${crashedId}.lock`);
  await writeFile(crashedLock, "", { flag: "wx" }); // Crash after exclusive open, before claim or owner bytes.
  assert.equal((await correction.read(crashedId))!.status, "needs_reconciliation");
  assert.equal((await correction.execute(crashedId)).status, "needs_reconciliation");
  assert.equal(turns, 0); assert.equal((await readFile(crashedLock)).length, 0);
  await correction.request(freshId, preview.sourceSha256);
  const edited = await correction.execute(freshId); assert.equal(edited.status, "edited"); assert.equal(turns, 1);
  assert.equal((await readFile(crashedLock)).length, 0, "an old durable lock is retained for explicit host reconciliation");
  const schedulerRead = r.scheduler.read.bind(r.scheduler);
  for (const field of ["claimKey", "evidenceRef"] as const) {
    r.scheduler.read = async () => {
      const observed = await schedulerRead(), entry = observed.state!.entries.find(item => item.work.id === edited.workId)!;
      entry[field] = "foreign-terminal-proof"; return observed;
    };
    try {
      assert.equal((await correction.read(freshId))!.status, "needs_reconciliation");
      assert.equal((await correction.execute(freshId)).status, "needs_reconciliation");
      await assert.rejects(correction.validate(freshId, randomUUID()), /confirmed model result required/);
      assert.equal(turns, 1);
    } finally { r.scheduler.read = schedulerRead; }
  }
  assert.equal((await correction.read(freshId))!.status, "edited");
}, "passed", { retainFailure: true }));

test("V2 committed publication repair API is opt-in and works independently of a failed Task snapshot", { skip: process.platform !== "win32" }, async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 60_000); await f.service.close();
  const pending = await committedPublicationFixture(f, reviews, true), configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: pending.r.reader } });
  try {
    assert.equal((await local.revisionPublicationRepairs(f.runId)).enabled, false);
    await assert.rejects(local.repairRevisionPublicationRequest(f.runId, f.configSha256, pending.prepared.adoptionRequestId, "0".repeat(64)), /repair is held/);
  } finally { await local.close(); }
  local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: pending.r.reader,
    revisionPublicationRepair: "committed-prefix/1" } });
  const snapshot = local.snapshot.bind(local); local.snapshot = async () => { throw Error("partial Task snapshot unavailable"); };
  const handler = createTaskHttp(local, { token: "repair-fixture-token" }), server = createServer(async (req, res) => {
    try { if (!await handler(req, res, new URL(req.url!, "http://fixture"))) { res.writeHead(404); res.end(); } }
    catch { res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}`, base = `/api/tasks/${f.runId}`, cookie = "ebi_auth=repair-fixture-token",
    get = (suffix = "") => fetch(url + base + "/revision-publication-repairs" + suffix, { headers: { Cookie: cookie } }),
    post = (input: unknown, origin = url, login = true, suffix = "") => fetch(url + base + "/repair-revision-publication" + suffix,
      { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(login ? { Cookie: cookie } : {}) }, body: JSON.stringify(input) });
  try {
    assert.equal((await fetch(url + base, { headers: { Cookie: cookie } })).status, 409);
    assert.equal((await fetch(url + base + "/revision-publication-repairs")).status, 401);
    for (const suffix of ["?offset=0&offset=0", "?unknown=x", "?offset=100", "?offset=1"])
      assert.equal((await get(suffix)).status, 409);
    const before = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), response = await get();
    assert.equal(response.status, 200); const page = await response.json();
    const active = page.entries.find((entry: any) => entry.adoptionRequestId === pending.prepared.adoptionRequestId),
      superseded = page.entries.find((entry: any) => entry.adoptionRequestId === pending.supersededAdoptionId);
    assert.equal(page.enabled, true); assert.equal(active.status, "repairable");
    assert.equal(page.entries.length, 2); assert.equal(superseded.status, "superseded"); assert.equal(superseded.inspection, null);
    assert.doesNotMatch(JSON.stringify(page), /#sha256=|ledgerPath|appendText|payloadRef|planRef/);
    assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), before);
    const input = { configSha256: page.configSha256, adoptionRequestId: active.adoptionRequestId,
      previewSha256: active.inspection.previewSha256 };
    assert.equal((await post(input, url, false)).status, 401); assert.equal((await post(input, "https://outside.invalid")).status, 403);
    for (const value of [{ ...input, planRef: "arbitrary" }, { ...input, configSha256: "0".repeat(64) },
      { ...input, adoptionRequestId: randomUUID() }, { ...input, adoptionRequestId: superseded.adoptionRequestId },
      { ...input, previewSha256: "0".repeat(64) }]) assert.equal((await post(value)).status, 409);
    assert.equal((await post(input, url, true, "?revision=2")).status, 409);
    await writeFile(pending.taskPath + ".lock", "fixture-owned lock");
    assert.equal((await post(input)).status, 409);
    const held = await (await get()).json();
    assert.equal(held.entries.find((entry: any) => entry.adoptionRequestId === input.adoptionRequestId).status, "needs_reconciliation");
    assert.equal(held.entries.find((entry: any) => entry.adoptionRequestId === superseded.adoptionRequestId).status, "superseded");
    assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), before);
    assert.equal(await readFile(pending.taskPath + ".lock", "utf8"), "fixture-owned lock"); await unlink(pending.taskPath + ".lock");
    const completed = await post(input); assert.equal(completed.status, 200); assert.deepEqual(await completed.json(), {
      adoptionRequestId: input.adoptionRequestId, revision: 1, status: "published", modelTurnStarted: false, checksRerun: false });
    assert.equal((await post(input)).status, 409, "a changed observation needs a fresh preview after ACK loss");
    const refreshed = await (await get()).json(), current = refreshed.entries.find((entry: any) => entry.adoptionRequestId === input.adoptionRequestId);
    assert.equal(current.status, "published");
    assert.equal(refreshed.entries.find((entry: any) => entry.adoptionRequestId === superseded.adoptionRequestId).status, "superseded");
    assert.equal((await post({ ...input, previewSha256: current.inspection.previewSha256 })).status, 200);
    local.snapshot = snapshot; const state = await local.snapshot(f.runId);
    assert.equal(state.resultRevisionCount, 1); assert.equal(state.acceptedBy, null); assert.equal(state.live, false);
    assert.equal((await local.resultNotifications())[0].update?.resultRevision, 1);
    assert.equal(f.trace.filter(item => item === "launch").length, 1); assert.equal(f.trace.filter(item => item === "verify").length, 1);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await local.close(); }
}, "passed", { fixedCommandTimeoutMs: 60_000 }));

test("V2 current revision review waits for validation, accepts and restores history without relaunching", async () => fixture(async f => {
  let reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId));
  await f.service.close();
  const originalBytes = await readFile(join(f.config.outputDir, "review-manifest.json")), r = await revisionFixture(f, reviews);
  const one = await r.publish(1, undefined, false);
  let service = await r.open();
  assert.equal((await service.snapshot(f.runId)).status, "needs_reconciliation");
  await assert.rejects(reviews.accept(r.original.review.id, one.value.manifest.review.verifiedArtifactSha256, randomUUID()));
  await one.finish();
  const view = await service.snapshot(f.runId); assert.equal(view.status, "ready_for_review"); assert.equal(view.resultRevisionCount, 1);
  assert.deepEqual(view.roleProfiles, {
    coordinator: { model: f.config.binding.roles.coordinator.profile.model, effort: f.config.binding.roles.coordinator.profile.effort,
      profileId: f.config.binding.roles.coordinator.profile.id, profileVersion: f.config.binding.roles.coordinator.profile.version },
    implementer: { model: f.config.binding.roles.implementer.profile.model, effort: f.config.binding.roles.implementer.profile.effort,
      profileId: f.config.binding.roles.implementer.profile.id, profileVersion: f.config.binding.roles.implementer.profile.version } });
  const artifact = await reviews.snapshot(view.reviewId!); assert.equal(artifact.artifactSha256, one.value.manifest.review.verifiedArtifactSha256);
  const approval = randomUUID(); await reviews.accept(view.reviewId!, artifact.artifactSha256, approval);
  assert.equal((await service.snapshot(f.runId)).acceptedBy, `user:http-review:${approval}`);
  const source = await service.resultSource(f.runId); assert.equal(source?.facts.resultRevision, 1); assert.equal(source?.facts.artifactSha256, artifact.artifactSha256);
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Later unrelated edit"); await service.close();
  reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  service = await r.open(reviews);
  const restored = await service.snapshot(f.runId); assert.equal(restored.status, "artifact_changed"); assert.equal(restored.acceptedBy, `user:http-review:${approval}`);
  await reviews.revoke(view.reviewId!, artifact.artifactSha256, randomUUID(), "Preserve the accepted revision and cancel its acceptance");
  assert.equal((await service.snapshot(f.runId)).status, "review_revoked"); await service.close();
  const reopenedReviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  service = await r.open(reopenedReviews); assert.equal((await service.snapshot(f.runId)).status, "review_revoked");
  assert.ok((await readFile(join(f.config.outputDir, "review-manifest.json"))).equals(originalBytes));
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));

test("V2 two revisions recover the latest registered review and reject missing revision authority", async () => fixture(async f => {
  let reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 60_000); await f.service.close();
  const r = await revisionFixture(f, reviews), first = await r.publish(1);
  let service = await r.open(); assert.equal((await service.snapshot(f.runId)).resultRevisionCount, 1); await service.close();
  const second = await r.publish(2, first.value);
  if (process.platform === "win32") {
    const manifest = second.value.manifest;
    await reviews.registerPinnedRevision({ ...manifest.review, ledgerPath: manifest.review.ledgerPath.toUpperCase(), artifactRoot: manifest.review.artifactRoot.toUpperCase() },
      f.runId, second.value.artifacts.at(-1)!.ref, second.value.artifacts,
      { currentCheck: async () => { await r.reader.read(second.value.journalRef, second.value.verificationRef); } });
  }
  service = await r.open(); assert.equal((await service.snapshot(f.runId)).resultRevisionCount, 2);
  const sha = second.value.manifest.review.verifiedArtifactSha256;
  assert.equal((await reviews.snapshot(r.original.review.id)).artifactSha256, sha);
  const proofPath = join(r.humanProofs.root, `${second.human.id}.json`), proof = await readFile(proofPath); await unlink(proofPath);
  await assert.rejects(reviews.accept(r.original.review.id, sha, randomUUID()), /authority|adoption|fixed|Task|revision/i);
  const held = await service.snapshot(f.runId); assert.equal(held.status, "needs_reconciliation"); assert.equal(held.verificationOutcome, null); assert.equal(held.acceptedBy, null);
  await writeFile(proofPath, proof);
  const approval = randomUUID(); await reviews.accept(r.original.review.id, sha, approval); await service.snapshot(f.runId); await service.close();
  reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  service = await r.open(reviews); const restored = await service.snapshot(f.runId);
  assert.equal(restored.status, "accepted"); assert.equal(restored.resultRevisionCount, 2); assert.equal(restored.acceptedBy, `user:http-review:${approval}`);
  // A restored revised result must use the same no-write authenticated path.
  // Original-result coverage alone cannot prove revision reader composition.
  const journal = join(f.config.outputDir, "run.jsonl"), reviewJournal = second.value.manifest.review.ledgerPath;
  const before = await readFile(journal), reviewBefore = await readFile(reviewJournal), scopes = new AsyncLocalStorage<boolean>();
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), publication = reviews.withResultSource.bind(reviews);
  const receipt = reviews.receipt.bind(reviews), durable = await reviews.readState(r.original.review.id);
  let rootReads = 0, readyReads = 0, publications = 0, decisionReads = 0;
  authority.withConnectedReplay = async (config, operation) => {
    if (!scopes.getStore()) rootReads++;
    const result = await scopes.run(true, () => replay(config, operation));
    if (result && typeof result === "object" && "alreadyReady" in result && result.alreadyReady) readyReads++;
    return result;
  };
  reviews.withResultSource = async operation => { publications++; return publication(operation); };
  reviews.receipt = async ref => {
    if (ref === durable.acceptance!.approvalRef) { decisionReads++; assert.equal(scopes.getStore(), true); }
    return receipt(ref);
  };
  try {
    const internals = service as unknown as { registered(id: string): unknown; ensureReview(run: unknown): Promise<{ revision: number }> };
    assert.equal((await internals.ensureReview(internals.registered(f.runId))).revision, 2);
    assert.equal(rootReads, 1); assert.equal(readyReads, 1); assert.equal(publications, 0); assert.ok(decisionReads > 0);
    assert.deepEqual(await readFile(journal), before); assert.deepEqual(await readFile(reviewJournal), reviewBefore);
  } finally { authority.withConnectedReplay = replay; reviews.withResultSource = publication; reviews.receipt = receipt; }
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));

test("V2 revision publication retries current result notification and wakes capacity even when Review registration fails", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 30_000); await f.service.close();
  const r = await revisionFixture(f, reviews), revision = await r.publish(1);
  let released = 0, failNotification = false;
  const sources: Array<Awaited<ReturnType<VersionedTaskService["resultSource"]>>> = [];
  const service = await VersionedTaskService.open(f.serviceRoot, r.scheduler, { ...f.participant, revisionReader: r.reader }, () => {}, () => { released++; }, async id => {
    if (failNotification) { failNotification = false; throw Error("notification ACK lost"); }
    sources.push(await service.resultSource(id));
  });
  f.services.add(service); await service.connectReviews(reviews); sources.length = 0; released = 0;
  const register = reviews.registerPinnedRevision.bind(reviews);
  reviews.bindCurrentCheck(r.original.review.id, async () => {});
  reviews.registerPinnedRevision = async () => { throw Error("temporary Review registration failure"); };
  await assert.rejects(service.publishResultRevision(f.runId, revision.value.verificationRef), /temporary Review registration failure/);
  assert.equal(released, 1); assert.equal(sources.length, 0);
  reviews.registerPinnedRevision = register; failNotification = true;
  await assert.rejects(service.publishResultRevision(f.runId, revision.value.verificationRef), /notification ACK lost/);
  assert.equal(released, 2); assert.equal(sources.length, 0);
  const restored = await service.publishResultRevision(f.runId, revision.value.verificationRef);
  assert.equal(restored.resultRevisionCount, 1); assert.equal(released, 3);
  assert.equal(sources.length, 1); assert.equal(sources[0]!.facts.resultRevision, 1);
  assert.equal(sources[0]!.facts.artifactSha256, revision.value.payload.artifactRef.slice(-64));
  await assert.rejects(service.publishResultRevision(f.runId, "stale verification"), /differs from current Task/);
  assert.equal(released, 3); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 revision acknowledgement installs Review before the facade notice and close drains the tracked continuation", { timeout: 120_000 }, async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 60_000);
  await f.service.close();
  const revision = await revisionFixture(f, reviews);
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  const local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: revision.reader } });
  let releaseInstall = () => {}, releaseStillCurrent = () => {};
  let closing: Promise<void> | null = null;
  try {
    await local.registerVersionedRun(f.config);
    await local.connectReviews(reviews);
    await local.resultNotifications();
    const published = await revision.publish(1);
    const versioned = (local as any).versioned as VersionedTaskService;
    let installed = false;
    const register = reviews.registerPinnedRevision.bind(reviews);
    await assert.rejects(versioned.acknowledgeResultRevision(f.runId, "stale verification"), /differs from current Task/);
    reviews.registerPinnedRevision = async () => { throw Error("temporary Review registration failure"); };
    await assert.rejects(versioned.acknowledgeResultRevision(f.runId, published.value.verificationRef), /temporary Review registration failure/);
    assert.equal((await local.resultNotificationSnapshot()).some(notice => notice.update?.resultRevision === 1), false);
    let installEntered = false, checked = false, freshChecks = 0, noticeFinished = false, noticeError: unknown;
    const install = new Promise<void>(resolve => { releaseInstall = resolve; });
    const stillCurrent = new Promise<void>(resolve => { releaseStillCurrent = resolve; });
    reviews.registerPinnedRevision = async (...args) => {
      installEntered = true; await install;
      const result = await register(...args); installed = true; return result;
    };
    const store = (local as any).resultStore, publish = store.publish.bind(store);
    store.publish = (notice: unknown, facts: { resultRevision: number }, fresh: () => Promise<boolean>) =>
      publish(notice, facts, async () => {
        if (facts.resultRevision === 1) { checked = true; await stillCurrent; }
        const current = await fresh(); freshChecks++; return current;
      });
    const notify = (local as any).publishResult.bind(local);
    (local as any).publishResult = async (id: string) => {
      try { await notify(id); } catch (error) { noticeError = error; throw error; }
      finally { noticeFinished = true; }
    };
    const acknowledgement = versioned.acknowledgeResultRevision(f.runId, published.value.verificationRef);
    await eventually(async () => installEntered, value => value, 30_000);
    let closed = false;
    closing = local.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(closed, false, "close must wait for an admitted Review installation");
    releaseInstall(); await acknowledgement;
    assert.equal(installed, true, "Review installation must complete before acknowledgement");
    await eventually(async () => checked || noticeFinished, value => value, 30_000);
    assert.equal(noticeError, undefined);
    assert.equal(checked, true, "the real TaskResultStore must invoke its fresh check");
    assert.equal(noticeFinished, false, "acknowledgement must finish before the fresh notification check");
    assert.equal(closed, false, "close must drain the notification queued after its first snapshot");
    releaseStillCurrent(); await closing;
    assert.equal(closed, true);
    assert.equal(freshChecks, 1);
    const notices = (await local.resultNotificationSnapshot()).filter(notice => notice.update?.resultRevision === 1);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]!.update?.artifactSha256, published.value.payload.artifactRef.slice(-64));
  } finally {
    releaseInstall(); releaseStillCurrent();
    await closing?.catch(() => {});
    await local.close().catch(() => {});
  }
}, "passed"));

test("V2 revision acknowledgement survives notification failure and restart without rerunning execution", { timeout: 120_000 }, async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 60_000);
  await f.service.close();
  const revision = await revisionFixture(f, reviews);
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: revision.reader } });
  try {
    await local.registerVersionedRun(f.config); await local.connectReviews(reviews); await local.resultNotifications();
    const published = await revision.publish(1);
    const versioned = (local as any).versioned as VersionedTaskService, store = (local as any).resultStore;
    const publish = store.publish.bind(store); let attemptedResolve = () => {};
    const attempted = new Promise<void>(resolve => { attemptedResolve = resolve; });
    let fail = true;
    store.publish = async (...args: unknown[]) => {
      if (fail) { fail = false; attemptedResolve(); throw Error("fixture notification persistence failure"); }
      return publish(...args);
    };
    const schedulerBefore = await readFile(f.config.schedulerPath), taskBefore = await readFile(join(f.config.outputDir, "run.jsonl"));
    const launches = f.trace.filter(value => value === "launch").length, verifies = f.trace.filter(value => value === "verify").length;
    const acknowledgement = versioned.acknowledgeResultRevision(f.runId, published.value.verificationRef);
    await attempted; await acknowledgement;
    assert.equal((await local.resultNotificationSnapshot()).some(notice => notice.update?.resultRevision === 1), false);
    const afterNoticeFailure = await local.snapshot(f.runId);
    assert.equal(afterNoticeFailure.status, "ready_for_review");
    assert.equal(afterNoticeFailure.resultRevisionCount, 1);
    store.publish = publish;
    await local.recoverResultNotifications();
    const recovered = await local.resultNotificationSnapshot(), revisionNotices = recovered.filter(notice => notice.update?.resultRevision === 1);
    assert.equal(revisionNotices.length, 1); assert.equal(revisionNotices[0]!.update?.kind, "revision");
    assert.equal(f.trace.filter(value => value === "launch").length, launches);
    assert.equal(f.trace.filter(value => value === "verify").length, verifies);
    assert.deepEqual(await readFile(f.config.schedulerPath), schedulerBefore);
    assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), taskBefore);
    await local.close();
    const reopened = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: revision.reader } });
    local = reopened;
    try {
      const afterRestart = await local.resultNotificationsAfterRecovery(), afterRevision = afterRestart.filter(notice => notice.update?.resultRevision === 1);
      assert.equal(afterRevision.length, 1); assert.equal(afterRevision[0]!.update?.kind, "revision");
      assert.equal(f.trace.filter(value => value === "launch").length, launches);
      assert.equal(f.trace.filter(value => value === "verify").length, verifies);
      assert.deepEqual(await readFile(f.config.schedulerPath), schedulerBefore);
      assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), taskBefore);
    } finally { await local.close(); }
  } finally { await local.close().catch(() => {}); }
}, "passed"));

test("V2 service exposes proven no-launch rejection as blocked after restart without reconciliation or retry", async () => fixture(async f => {
  f.connected.admitExecution = async operation => {
    let journal = "";
    try { journal = await readFile(join(f.config.outputDir, "run.jsonl"), "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (journal.includes('"dispatch_intent"')) throw Error("fixture Knowledge revoked before launch");
    return operation();
  };
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => view.status === "blocked", 30_000);
  assert.equal(done.canStart, false); assert.equal(done.canInspectReconciliation, false);
  assert.deepEqual(f.trace, []); assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
  await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
  const original = await readFile(join(f.config.outputDir, "run.jsonl"));
  await f.service.close(); const restored = await f.open();
  assert.equal((await restored.snapshot(f.runId)).status, "blocked");
  assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), original); assert.deepEqual(f.trace, []);
}));

test("V2 service lists, reads, starts with pinned logical roles, and reaches ready_for_review", async () => fixture(async f => {
  const before = await f.service.snapshot(f.runId);
  assert.equal(f.runId.startsWith("task-"), true);
  assert.deepEqual(f.service.list(), [{ id: f.runId, title: "Fixture V2 Task" }]);
  assert.equal(before.executionSchema, "negi-task-execution/2");
  assert.equal(before.roleProfiles.implementer.model, "fixture-v2-model");
  assert.deepEqual(before.implementerSettings, { requested: { providerId: "openai", model: "fixture-v2-model", effort: "fixture-effort" },
    observed: null, status: "not_observed" });
  assert.equal(before.status, "not_started"); assert.equal(before.canStart, true);
  const started = await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  assert.ok(["queued", "ready_for_worker", "working", "ready_for_review"].includes(started.status));
  const done = await eventually(() => f.service.snapshot(f.runId), view => view.status === "ready_for_review");
  assert.equal(done.reviewId, null); assert.equal(done.acceptedBy, null); assert.equal(done.canInspectReconciliation, false);
  assert.deepEqual(done.attempts.map(attempt => attempt.role), ["implementer"]);
  assert.equal(done.attempts[0]?.model, "fixture-v2-model"); assert.equal(f.trace.filter(value => value === "launch").length, 1);
  assert.equal((await f.scheduler.read()).state?.entries[0]?.status, "verified");
  assert.deepEqual(done.implementerSettings, { requested: before.implementerSettings.requested,
    observed: before.implementerSettings.requested, status: "observed" });
  const journalPath = join(f.config.outputDir, "run.jsonl"), journal = await readFile(journalPath);
  await writeFile(journalPath, journal.toString("utf8").replace('"observe_dispatch"', '"invalid_observation"'));
  try {
    const held = await f.service.snapshot(f.runId);
    assert.equal(held.status, "needs_reconciliation");
    assert.deepEqual(held.implementerSettings, { requested: before.implementerSettings.requested, observed: null, status: "unavailable" });
  } finally { await writeFile(journalPath, journal); }
}));

test("V2 result Review HTTP accepts the exact verified snapshot, replays acceptance and revokes after later checkout edits", async () => fixture(async f => {
  const reviewConfig = { storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] };
  let reviews = await LocalReviewService.open(reviewConfig), service = f.service;
  await service.connectReviews(reviews);
  await service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => service.snapshot(f.runId), view => view.status === "ready_for_review" && Boolean(view.reviewId));
  const reviewId = done.reviewId!, original = await reviews.snapshot(reviewId);
  assert.equal(original.canAccept, true); assert.ok(original.presentation);
  assert.ok(original.presentation.blocks.some(block => block.type === "heading" && block.children.some(child => child.type === "text" && child.value === "Execution settings")));
  assert.match(original.content, /fixture-v2-model/); assert.match(original.content, /fixture-effort/);
  assert.ok(original.presentation.blocks.some(block => block.type === "code" && block.value === "```js\nconst x = 1;\n```\n## File heading stays inside the result"));
  const manifest = JSON.parse(await readFile(join(f.config.outputDir, "review-manifest.json"), "utf8"));
  assert.equal(manifest.schema, "negi-task-review/2"); assert.equal(manifest.bindingHash, f.config.binding.hash);
  const pointer = JSON.parse(await readFile(join(f.config.outputDir, "verified-result.json"), "utf8"));
  assert.equal((await f.proofs.readTaskExecutionReceipt(pointer.evidenceRef)).action, "result");
  const server = createServer(async (req, res) => {
    try { if (!await createReviewHttp(reviews, { token: "review-fixture-token" })(req, res, new URL(req.url!, "http://fixture"))) { res.writeHead(404); res.end(); } }
    catch { res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`, cookie = "ebi_auth=review-fixture-token", requestId = randomUUID();
  const post = (action: string, body: Record<string, unknown>, requestOrigin = url) => fetch(`${url}/api/reviews/${reviewId}/${action}`, {
    method: "POST", headers: { cookie, origin: requestOrigin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const acceptedInput = { requestId, artifactSha256: original.artifactSha256 };
  try {
    assert.equal((await fetch(`${url}/api/reviews/${reviewId}`)).status, 401);
    assert.equal((await post("accept", acceptedInput, "https://foreign.invalid")).status, 403);
    assert.equal((await post("accept", { ...acceptedInput, artifactSha256: "0".repeat(64) })).status, 409);
    const file = join(f.config.checkout, "src", "result.txt"), originalBytes = await readFile(file);
    await writeFile(file, "later, unverified change");
    const stale = await reviews.snapshot(reviewId); assert.equal(stale.canAccept, false); assert.equal(stale.content, original.content);
    assert.equal((await post("accept", acceptedInput)).status, 409);
    assert.equal((await service.snapshot(f.runId)).acceptedBy, null);
    await writeFile(file, originalBytes);
    assert.equal((await post("accept", acceptedInput)).status, 200);
    assert.equal((await post("accept", acceptedInput)).status, 200);
    assert.equal((await service.snapshot(f.runId)).status, "accepted");
    assert.equal((await service.snapshot(f.runId)).acceptedBy, `user:http-review:${requestId}`);
    await service.close();
    service = await f.open();
    assert.equal((await service.snapshot(f.runId)).status, "needs_reconciliation");
    await assert.rejects(access(join(f.serviceRoot, "versioned-tasks", f.runId, "failure.json")));
    reviews = await LocalReviewService.open(reviewConfig);
    await service.connectReviews(reviews);
    assert.equal((await service.snapshot(f.runId)).status, "accepted");
    await writeFile(file, "changed after acceptance, preserve for historical replay");
    assert.equal((await service.snapshot(f.runId)).status, "artifact_changed");
    assert.equal((await service.snapshot(f.runId)).acceptedBy, `user:http-review:${requestId}`);
    const revoked = await post("revoke", { artifactSha256: original.artifactSha256, requestId: randomUUID(), reason: "Fixture withdrawal" });
    assert.equal(revoked.status, 200);
    const after = await service.snapshot(f.runId); assert.equal(after.status, "review_revoked"); assert.equal(after.acceptedBy, null);
    assert.equal((await reviews.snapshot(reviewId)).status, "revoked");
    await service.close(); service = await f.open(); reviews = await LocalReviewService.open(reviewConfig); await service.connectReviews(reviews);
    assert.equal((await service.snapshot(f.runId)).acceptedBy, null);
    const events = (await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(events.filter(event => event.action.type === "accept").length, 1);
    assert.equal(events.filter(event => event.action.type === "revoke_acceptance").length, 1);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}, "passed", { resultText: "```js\nconst x = 1;\n```\n## File heading stays inside the result" }));

test("V2 application preview uses current accepted bytes and original target through normal facade/authenticated HTTP", async () => fixture(async f => {
  const target = join(f.root, "original-target");
  execFileSync("git", ["worktree", "add", "--quiet", "--detach", target, f.config.binding.baseSha], { cwd: f.config.checkout, windowsHide: true });
  f.participant.authority.applicationTarget = async () => ({ repository: target, configSha256: f.configSha256 });
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const view = await eventually(() => f.service.snapshot(f.runId), value => !value.live && !value.completionPending && Boolean(value.reviewId), 60_000);
  await f.service.close();
  const local = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
    { versionedTasks: { ...f.participant, reviews } });
  const handler = createTaskHttp(local, { token: "application-fixture-token" }), server = createServer(async (req, res) => {
    try { if (!await handler(req, res, new URL(req.url!, "http://fixture"))) { res.writeHead(404); res.end(); } }
    catch { res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}`, path = `/api/tasks/${f.runId}/application-preview`, headers = { Cookie: "ebi_auth=application-fixture-token" };
  try {
    assert.equal((await fetch(url + path)).status, 401);
    const redirect = await fetch(url + "/task-application?run=" + f.runId, { redirect: "manual" });
    assert.equal(redirect.status, 302); assert.match(redirect.headers.get("location")!, /task-application/);
    assert.equal((await fetch(url + path, { method: "POST", headers })).status, 405);
    assert.equal((await fetch(url + path + "?repository=other", { headers })).status, 409);
    assert.equal((await local.applicationPreview(f.runId)).status, "needs_review");
    // Synthetic fixture acceptance only; this is not a human daily-use receipt.
    const review = await reviews.snapshot(view.reviewId!); await reviews.accept(review.id, review.artifactSha256, randomUUID());
    assert.equal((await local.snapshot(f.runId)).status, "accepted");
    const original = await Promise.all([readFile(join(f.config.outputDir, "run.jsonl")), readFile(join(f.config.outputDir, "verification.json")), readFile(join(target, ".git"))]);
    const response = await fetch(url + path, { headers }); assert.equal(response.status, 200);
    const preview = await response.json(); assert.equal(preview.status, "ready"); assert.equal(preview.canApply, false);
    assert.equal(preview.manifest.target.repository, target); assert.equal(preview.manifest.target.head, f.config.binding.baseSha);
    assert.equal(preview.manifest.target.ref, null); assert.equal(preview.manifest.resultRevision, 0);
    assert.equal(preview.manifest.artifactSha256, review.artifactSha256); assert.match(preview.previewSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(preview.manifest.files.map((file: { path: string; operation: string }) => [file.path, file.operation]), [["src/result.txt", "add"]]);
    assert.deepEqual(await Promise.all([readFile(join(f.config.outputDir, "run.jsonl")), readFile(join(f.config.outputDir, "verification.json")), readFile(join(target, ".git"))]), original);
    assert.equal(f.trace.filter(value => value === "launch").length, 1); await assert.rejects(access(join(target, "src/result.txt")));
    const page = await fetch(url + "/task-application?run=" + f.runId, { headers }); assert.equal(page.status, 200); assert.match(await page.text(), /反映先を確認/);
    await writeFile(join(target, "user-edit.txt"), "preserve user content");
    const conflict = await local.applicationPreview(f.runId); assert.equal(conflict.status, "held"); assert.equal(conflict.holdReason, "conflict"); assert.equal(conflict.previewSha256, null);
    assert.equal(await readFile(join(target, "user-edit.txt"), "utf8"), "preserve user content"); await unlink(join(target, "user-edit.txt"));
    f.participant.authority.applicationTarget = async () => { throw Error("private/account/provider fault"); };
    const unknown = await local.applicationPreview(f.runId); assert.equal(unknown.status, "held"); assert.equal(unknown.holdReason, "unknown"); assert.equal(unknown.previewSha256, null);
    assert.doesNotMatch(JSON.stringify(unknown), /private\/account/);
    await reviews.revoke(review.id, review.artifactSha256, randomUUID(), "fixture withdrawal");
    assert.notEqual((await local.applicationPreview(f.runId)).status, "ready");
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await local.close(); }
}));

test("V2 public writer holds a signed operation with missing storage and an invalid receipt catalog",async()=>fixture(async f=>{
 await f.service.close();
 const service=await VersionedTaskService.open(f.serviceRoot,f.scheduler,{...f.participant,
  applicationReleaseRecovery:"signed-native-finish/1",applicationNativeRecovery:"signed-terminal-dead-process/1",applicationActions:"accepted-native-object/1"},()=>{},()=>{});
 f.services.add(service);const operationId=randomUUID();
 // Synthetic signed pre-write evidence only: no actual target/native guard.
 await f.proofs.createTaskApplicationReceipt({runId:f.runId,configSha256:f.configSha256,bindingHash:f.config.binding.hash,operationId,
  action:"native-ready",data:{checkpointRef:join(f.root,"missing-checkpoint.json")+"#sha256="+"a".repeat(64)}},applicationPhaseId(operationId,"native-ready"));
 const history=await service.applicationActions(f.runId);assert.equal(history.status,"ready");assert.equal(history.entries.length,1);
 assert.equal(history.entries[0].application.status,"held");assert.equal(history.entries[0].application.holdReason,"preparation_unknown");
 await assert.rejects(service.applyApplicationRequest(f.runId,f.configSha256,randomUUID(),"a".repeat(64)),/earlier application/);
 assert.equal((await service.applyApplicationRequest(f.runId,f.configSha256,operationId,"a".repeat(64))).state.application.status,"held");
 const receiptName="task-application-"+applicationPhaseId(operationId,"native-ready")+".json";
 // Own synthetic envelope only; both exact resolved paths stay in this fixture.
 const oldReceipt=resolve(f.proofs.root,receiptName),caseAlias=resolve(f.proofs.root,receiptName.toUpperCase());
 for(const path of [oldReceipt,caseAlias])assert.equal(resolve(path,".."),resolve(f.proofs.root));
 await rename(oldReceipt,caseAlias);assert.equal((await service.applicationActions(f.runId)).status,"held");
 await assert.rejects(service.applyApplicationRequest(f.runId,f.configSha256,randomUUID(),"a".repeat(64)));
 await writeFile(join(f.proofs.root,"task-application-unknown.json"),"{}");
 assert.equal((await service.applicationActions(f.runId)).status,"held");
 await assert.rejects(service.applyApplicationRequest(f.runId,f.configSha256,randomUUID(),"a".repeat(64)));
 assert.equal(f.trace.filter(v=>v==="launch").length,0);
},"passed",{retainFailure:true}));

test("V2 public application and explicit undo use native objects, observe retries and persist original-conversation notices", {skip:process.platform!=="win32"}, async () => fixture(async f => {
  const target = join(f.root, "original-target");
  execFileSync("git", ["worktree", "add", "--quiet", "--detach", target, f.config.binding.baseSha], { cwd: f.config.checkout, windowsHide: true });
  f.participant.authority.applicationTarget = async () => ({ repository: target, configSha256: f.configSha256 });
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), {kind:"browser"});
  const done = await eventually(() => f.service.snapshot(f.runId), v => !v.live && !v.completionPending && Boolean(v.reviewId), 60_000);
  const review = await reviews.snapshot(done.reviewId!); await reviews.accept(review.id, review.artifactSha256, randomUUID());
  await f.service.close();
  const configuration = {stateRoot:f.serviceRoot,schedulerPath:f.config.schedulerPath,runs:[]};
  let local = await LocalTaskService.open(configuration, undefined, {versionedTasks:{...f.participant,reviews}});
  const operationId = randomUUID();
  await assert.rejects(local.applyApplicationRequest(f.runId,f.configSha256,operationId,"a".repeat(64)), /disabled/);
  assert.equal((await local.applicationActions(f.runId)).enabled,false); await local.close();
  const participant = {...f.participant,reviews,applicationReleaseRecovery:"signed-native-finish/1" as const,
    applicationNativeRecovery:"signed-terminal-dead-process/1" as const,applicationActions:"accepted-native-object/1" as const};
  local = await LocalTaskService.open(configuration,undefined,{versionedTasks:participant});
  const handler = createTaskHttp(local,{token:"application-actions-fixture"}), server = createServer(async(req,res)=>{
    if(!await handler(req,res,new URL(req.url!,`http://${req.headers.host}`))){res.writeHead(404);res.end()}
  });
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));const address=server.address();assert.ok(address&&typeof address!=="string");
  const base=`http://127.0.0.1:${address.port}`,endpoint=base+`/api/tasks/${f.runId}/`;
  const headers={cookie:"ebi_auth=application-actions-fixture",origin:base,"content-type":"application/json"};
  const post=(route:string,input:unknown)=>fetch(endpoint+route,{method:"POST",headers,body:JSON.stringify(input)});
  try {
    const before = await Promise.all([readFile(join(f.config.outputDir,"run.jsonl")),readFile(join(target,".git"))]);
    assert.equal((await local.applicationPreview(f.runId)).canApply,true);
    const preview = await local.applicationPreview(f.runId);assert.equal(preview.status,"ready");
    const input={configSha256:f.configSha256,operationId,previewSha256:preview.previewSha256};
    assert.equal((await post("apply-application",{...input,previewSha256:"0".repeat(64)})).status,409);
    assert.deepEqual((await local.applicationActions(f.runId)).entries,[]);
    const response=await post("apply-application",input);assert.equal(response.status,200);const applied=await response.json();
    assert.equal(applied.state.application.status,"applied",JSON.stringify(applied));assert.equal(applied.notificationPending,false);
    assert.equal(await readFile(join(target,"src/result.txt"),"utf8"),"fixture result");
    const history=await local.applicationActions(f.runId);assert.equal(history.entries.length,1);assert.equal(history.entries[0].canInspectUndo,true);
    // The target is now dirty: retry must observe before attempting a capture.
    const repeated=await post("apply-application",input);assert.equal(repeated.status,200);assert.deepEqual((await repeated.json()).state,applied.state);
    const notices=await local.resultNotifications(),current=notices.find(n=>!n.supersededBy&&n.runId===f.runId)!;
    assert.equal(current.application?.applied,1);assert.equal(current.application?.undoRolledBack,0);
    assert.deepEqual(taskResultRecipient(current),{kind:"master",masterId:"master",threadId:"planner-thread",turnId:"planner-turn",callId:"planner-call"});
    const undo=await local.applicationUndoPreview(f.runId,operationId);assert.equal(undo.canRollback,true,JSON.stringify(undo));
    assert.deepEqual(undo.files.map(file=>[file.path,file.action]),[["src/result.txt","remove_added_file"]]);
    const stale=await post("undo-application",{...input,previewSha256:"0".repeat(64)});assert.equal(stale.status,409);
    assert.equal((await local.applicationAction(f.runId,operationId)).undo.status,"not_requested");
    const undone=await post("undo-application",{...input,previewSha256:undo.previewSha256});assert.equal(undone.status,200);
    const undoResult=await undone.json();assert.equal(undoResult.state.undo.status,"rolled_back",JSON.stringify(undoResult));
    await assert.rejects(access(join(target,"src/result.txt")));
    const undoAgain=await post("undo-application",{...input,previewSha256:undo.previewSha256});assert.equal(undoAgain.status,200);assert.deepEqual((await undoAgain.json()).state,undoResult.state);
    const notice=(await local.resultNotifications()).find(n=>!n.supersededBy&&n.runId===f.runId)!;
    assert.equal(notice.application?.undoRolledBack,1);assert.equal(notice.update?.kind,"state");assert.notEqual(notice.id,current.id);
    assert.deepEqual(notice.origin,current.origin);assert.deepEqual(notice.createdBy,current.createdBy);assert.deepEqual(notice.execution,current.execution);
    assert.deepEqual(await Promise.all([readFile(join(f.config.outputDir,"run.jsonl")),readFile(join(target,".git"))]),before);
    assert.equal(f.trace.filter(v=>v==="launch").length,1);
    await local.close();local=await LocalTaskService.open(configuration,undefined,{versionedTasks:participant});
    assert.equal((await local.applicationAction(f.runId,operationId)).undo.status,"rolled_back");
    assert.equal((await local.applyApplicationRequest(f.runId,f.configSha256,operationId,preview.previewSha256!)).state.undo.status,"rolled_back");
    assert.equal(f.trace.filter(v=>v==="launch").length,1);
  } finally {await new Promise<void>(r=>server.close(()=>r()));await local.close()}
},"passed",{fixedCommandTimeoutMs:30_000,retainFailure:true}));

for (const options of [{ mutateVerification: true }, { mismatchedEvidence: true }]) test(`V2 passing verification cannot pin a changed or mismatched result ${JSON.stringify(options)}`, async () => fixture(async f => {
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && view.status === "needs_reconciliation");
  assert.equal((await f.scheduler.read()).state?.entries[0]?.status, "needs_reconciliation");
  await assert.rejects(access(join(f.config.outputDir, "verified-result.json")));
  await assert.rejects(access(join(f.config.outputDir, "verified-git-result.json")));
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "passed", options));

test("V2 result capture rejects binary new files and strict parser rejects ambiguous or unsafe snapshots", async () => fixture(async f => {
  const base = { baseSha: f.config.binding.baseSha, patch: "", files: [] };
  assert.deepEqual(parseVersionedGitResult(base), base);
  for (const result of [{ ...base, extra: true }, { ...base, files: [{ path: "../outside", sha256: null, newText: null }] },
    { ...base, files: [{ path: "x", sha256: "0".repeat(64), newText: "different" }] },
    { ...base, files: [{ path: "x", sha256: null, newText: null }, { path: "x", sha256: null, newText: null }] }])
    assert.throws(() => parseVersionedGitResult(result));
  const file = join(f.config.checkout, "binary.txt");
  await writeFile(file, Buffer.from([0xc3, 0x28])); await assert.rejects(captureVersionedGitResult(f.config.checkout), /UTF-8/);
  await writeFile(file, Buffer.from([0])); await assert.rejects(captureVersionedGitResult(f.config.checkout), /text preview/);
}));

test("V2 human decision notifications catch up after an in-flight review read of the previous state", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const reviewId = done.reviewId!, artifact = await reviews.snapshot(reviewId), original = reviews.readState.bind(reviews);
  for (const action of ["accept", "revoke"] as const) {
    let release = () => {}, reached = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; }), observed = new Promise<void>(resolve => { reached = resolve; });
    let block = true;
    reviews.readState = async id => { const previous = await original(id);
      if (id === reviewId && block) { block = false; reached(); await gate; } return previous; };
    const registration = f.service.connectReviews(reviews);
    await observed;
    const decision = action === "accept" ? reviews.accept(reviewId, artifact.artifactSha256, randomUUID()) :
      reviews.revoke(reviewId, artifact.artifactSha256, randomUUID(), "Fixture withdrawal during registration");
    try { await eventually(() => original(reviewId), state => action === "accept" ? Boolean(state.acceptance) : Boolean(state.revoked)); }
    finally { release(); }
    await registration; await decision;
    // Inspect the journal directly: a Task snapshot must not be needed to repair
    // the supposedly successful notification after this interleaving.
    const events = (await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(events.filter(event => event.action.type === (action === "accept" ? "accept" : "revoke_acceptance")).length, 1);
    reviews.readState = original;
  }
}));

test("V2 facade decisions prepare a fresh source once and retain committed feedback after notification failure", { timeout: 90_000 }, async () => fixture(async f => {
  await f.service.close(); let failNotice = false;
  let service: VersionedTaskService;
  service = await f.open(undefined, async id => { await service.resultSource(id); if (failNotice) throw Error("isolated notification failure"); }, true);
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await service.connectReviews(reviews);
  await service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const reviewId = done.reviewId!, initial = await reviews.snapshot(reviewId);
  const internals = service as unknown as { ensureReview(run: unknown): Promise<unknown> };
  const original = internals.ensureReview.bind(service); let preparations = 0;
  internals.ensureReview = async run => { preparations++; return original(run); };
  const acceptId = randomUUID(), feedbackId = randomUUID(), revokeId = randomUUID();
  await reviews.accept(reviewId, initial.artifactSha256, acceptId); assert.equal(preparations, 1);
  failNotice = true; preparations = 0;
  const feedback = await reviews.feedback(reviewId, { artifactSha256: initial.artifactSha256, requestId: feedbackId,
    text: "Keep the signed feedback even when notification fails", kind: "praise", scope: "future_preference" });
  assert.equal(preparations, 1); assert.ok(feedback.resultNotificationError);
  assert.equal(feedback.feedback.find(item => item.id === `http-feedback:${feedbackId}`)?.text,
    "Keep the signed feedback even when notification fails");
  failNotice = false; preparations = 0;
  const revoked = await reviews.revoke(reviewId, initial.artifactSha256, revokeId, "Verify original withdrawal");
  assert.equal(preparations, 1); assert.equal(revoked.status, "revoked"); assert.equal(revoked.resultNotificationError, undefined);
  const events = (await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events.filter(event => event.key === `task-human:${acceptId}:accept`).length, 1);
  assert.equal(events.filter(event => event.key === `task-human:${revokeId}:revoke`).length, 1);
  assert.equal(f.trace.filter(entry => entry === "turn").length, 1);
}));

test("V2 review authority must stay outside checkout and Vault, and rejected composition can be corrected", async () => fixture(async f => {
  for (const root of [f.config.checkout, f.config.vault]) {
    const unsafe = await LocalReviewService.open({ storageRoot: join(root, "unsafe-reviews"), writableRoots: [], cases: [] });
    await assert.rejects(f.service.connectReviews(unsafe), /overlaps/);
  }
  const safe = await LocalReviewService.open({ storageRoot: join(f.root, "safe-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(safe);
  assert.equal(safe.modelWritableRoots().length, 2);
  assert.deepEqual(safe.list(), []);
  assert.equal(f.trace.includes("launch"), false);
}));

test("V2 restart catches up both durable human decisions when no Task listener received them", async () => fixture(async f => {
  const config = { storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] };
  const reviews = await LocalReviewService.open(config);
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const reviewId = done.reviewId!, artifact = await reviews.snapshot(reviewId);
  await f.service.close();
  await reviews.accept(reviewId, artifact.artifactSha256, randomUUID());
  await reviews.revoke(reviewId, artifact.artifactSha256, randomUUID(), "Fixture withdrawal while Task listener is offline");
  const events = async () => (await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal((await events()).some(event => event.key.startsWith("task-human:")), false);
  const journal = join(f.config.outputDir, "run.jsonl"), before = await readFile(journal);
  const durable = await reviews.readState(reviewId), reopenedReviews = await LocalReviewService.open(config);
  const receipt = reopenedReviews.receipt.bind(reopenedReviews);
  // The Review chain is valid, but its later revoke receipt becomes unavailable
  // on Task catch-up. Do not persist acceptance before discovering that failure.
  reopenedReviews.receipt = async ref => ref === durable.revoked!.reasonRef ? null : receipt(ref);
  const service = await f.open(); await service.connectReviews(reopenedReviews);
  const held = await service.snapshot(f.runId); assert.equal(held.status, "needs_reconciliation"); assert.equal(held.acceptedBy, null);
  assert.deepEqual(await readFile(journal), before, "a missing later receipt cannot partially apply acceptance");
  reopenedReviews.receipt = receipt; await service.connectReviews(reopenedReviews);
  assert.deepEqual((await events()).filter(event => event.key.startsWith("task-human:")).map(event => event.action.type), ["accept", "revoke_acceptance"]);
  const recovered = await service.snapshot(f.runId); assert.equal(recovered.status, "review_revoked"); assert.equal(recovered.acceptedBy, null);
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));

test("V2 startup never queues an attempt with unresolved process ownership", async t => fixture(async f => {
  const owner = t.mock.method(TaskExecutionOwner, "acquireRecoverableVersioned", async () => { throw Error("owner unavailable"); });
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const held = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && view.status === "needs_reconciliation");
  assert.equal(held.attempts.length, 1);
  await f.service.close();
  const read = t.mock.method(f.scheduler, "read");
  const restarted = await f.open();
  assert.equal(read.mock.callCount(), 0);
  await restarted.pump();
  assert.equal((await restarted.snapshot(f.runId)).status, "needs_reconciliation");
  assert.ok(read.mock.callCount() > 0);
  assert.equal(owner.mock.callCount(), 1);
  assert.ok(!f.trace.includes("launch"));
}));

test("V2 startup still consults the shared queue for never-dispatched work", async t => fixture(async f => {
  await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await f.service.close();
  const read = t.mock.method(f.scheduler, "read");
  const restarted = await f.open();
  assert.ok(read.mock.callCount() > 0);
  const view = await restarted.snapshot(f.runId);
  assert.ok(["queued", "ready_for_worker"].includes(view.status));
  assert.equal(view.attempts.length, 0);
  assert.ok(!f.trace.includes("launch"));
}));

// Exercise the real process identity on Windows. On other systems these
// queue tests use the older owner/2 records, which carry no process probe.
function useRestartOwner(t: TestContext) {
  if (process.platform === "win32") return;
  t.diagnostic("Using owner/2 history without Windows process recovery");
  t.mock.method(TaskExecutionOwner, "acquireRecoverableVersioned", TaskExecutionOwner.acquireVersioned);
}

// Hold the exact gap between the signed Task result and shared queue settlement.
for (const outcome of ["passed", "failed"] as const) {
  test(`V2 shows a ${outcome} result as saving until scheduler settlement`, async t => fixture(async f => {
    useRestartOwner(t);
    const release = Promise.withResolvers<void>(), append = f.scheduler.append.bind(f.scheduler);
    let settling = false;
    t.mock.method(f.scheduler, "append", async (...args: Parameters<FileScheduler["append"]>) => {
      if (args[0].action.type === "settle") { settling = true; await release.promise; }
      return append(...args);
    });
    const status = outcome === "passed" ? "ready_for_review" : "blocked";
    try {
      await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
      const view = await eventually(() => f.service.snapshot(f.runId), v => settling && v.status === status);
      assert.equal((await f.scheduler.read()).state?.entries[0]?.status, "running");
      assert.equal(view.live, true);
      assert.equal(view.completionPending, true);
      assert.equal(view.executionPhase, null);
      const summary = { ...view, approvalCount: 0 };
      assert.equal(taskOverviewStatusLabel(summary), "結果を保存しています");
      assert.equal(taskNeedsAttention(summary), false);
      assert.equal(view.canStart || view.canStop, false);
    } finally { release.resolve(); }
    const done = await eventually(() => f.service.snapshot(f.runId), v => !v.live && !v.completionPending);
    assert.equal(done.status, status);
    assert.equal((await f.scheduler.read()).state?.entries[0]?.status, outcome === "passed" ? "verified" : "failed");
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  }, outcome));
}

test("V2 restart reads terminal state without automatic retry or a queue recovery scan", async t => fixture(async f => {
  useRestartOwner(t);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && view.status === "ready_for_review");
  assert.equal(done.attempts.length, 1); await f.service.close();
  const read = t.mock.method(f.scheduler, "read");
  const restarted = await f.open();
  assert.equal(read.mock.callCount(), 0);
  assert.equal((await restarted.snapshot(f.runId)).status, "ready_for_review");
  assert.ok(read.mock.callCount() > 0, "an explicit status read must still check the scheduler");
  await restarted.pump(); assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "passed"));

test("V2 known verification failure remains held after restart and never relaunches", async t => fixture(async f => {
  useRestartOwner(t);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const held = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && view.status === "blocked");
  assert.equal(held.attempts.length, 1); assert.equal((await f.scheduler.read()).state?.entries[0]?.status, "failed");
  await f.service.close(); const restarted = await f.open(); assert.equal((await restarted.snapshot(f.runId)).status, "blocked");
  await restarted.pump(); assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "failed"));

test("V2 unknown outcome remains held after restart and never retries an existing attempt", async t => fixture(async f => {
  useRestartOwner(t);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const held = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && view.status === "needs_reconciliation");
  assert.equal(held.attempts.length, 1); assert.equal((await f.scheduler.read()).state?.entries[0]?.status, "needs_reconciliation");
  await f.service.close(); const restarted = await f.open(); assert.equal((await restarted.snapshot(f.runId)).status, "needs_reconciliation");
  await restarted.pump(); assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "unknown"));

test("V2 terminal stop refuses without writing a stop marker", async () => fixture(async f => {
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => view.status === "ready_for_review");
  await assert.rejects(f.service.stop(f.runId, f.configSha256), /process handle|reconciliation|no process/i);
  await assert.rejects(access(join(f.serviceRoot, "versioned-tasks", f.runId, "stop.json")), { code: "ENOENT" });
}));

test("V2 owner record loss after a terminal run is a reconciliation hold", async () => fixture(async f => {
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => view.status === "ready_for_review");
  await unlink(join(f.config.outputDir, "execution-owner.json"));
  const view = await f.service.snapshot(f.runId);
  assert.equal(view.status, "needs_reconciliation"); assert.equal(view.canInspectReconciliation, false);
}));

test("V2 close during a delayed scheduler read prevents a late dispatch", async () => fixture(async f => {
  await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
  const queued = await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  assert.ok(["queued", "ready_for_worker"].includes(queued.status));
  let release!: () => void; let entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const seen = new Promise<void>(resolve => { entered = resolve; });
  const originalRead = f.scheduler.read.bind(f.scheduler); let delay = true;
  f.scheduler.read = async () => { if (delay) { delay = false; entered(); await gate; } return originalRead(); };
  const pumping = f.service.pump(); await seen; await f.service.close(); release(); await pumping;
  assert.equal(f.trace.filter(value => value === "launch").length, 0);
}));

test("two V2 service instances race registration without producing duplicate durable registrations", async () => fixture(async f => {
  await f.service.close(); const first = await f.open(), second = await f.open();
  const [a, b] = await Promise.allSettled([first.register(f.config), second.register(f.config)]);
  assert.ok([a, b].some(result => result.status === "fulfilled"));
  const reopened = await f.open(); assert.deepEqual(reopened.list(), [{ id: f.runId, title: "Fixture V2 Task" }]);
  const files = await readFile(join(f.serviceRoot, "versioned-tasks", f.runId, "registration.json"), "utf8");
  assert.equal(JSON.parse(files).config.runId, f.runId);
}));

test("queued V2 capacity stop cancels the scheduler entry and persists the stop marker", async () => fixture(async f => {
  await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
  const queued = await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  assert.ok(["queued", "ready_for_worker"].includes(queued.status));
  const stopped = await f.service.stop(f.runId, f.configSha256);
  assert.equal(stopped.status, "cancelled"); assert.equal(stopped.stopRequested, true);
  assert.equal((await f.scheduler.read()).state?.entries[0]?.status, "cancelled");
  await access(join(f.serviceRoot, "versioned-tasks", f.runId, "stop.json"));
  assert.equal(f.trace.filter(value => value === "launch").length, 0);
}));

test("V2 publication recovery facade requires host opt-in and leaves original Task undispatched", async () => fixture(async f => {
  await f.service.close();
  for (const enabled of [false, true]) {
    const participant = { ...f.participant, ...(enabled ? { applicationReleaseRecovery: "signed-native-finish/1" as const } : {}) };
    const local = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
      { versionedTasks: participant });
    try {
      const page = await local.applicationPublications(f.runId);
      assert.equal(page.enabled, enabled); assert.equal(page.status, enabled ? "ready" : "unavailable");
      assert.deepEqual(page.entries, []); assert.equal(page.configSha256, f.configSha256);
      await assert.rejects(local.recoverApplicationPublicationRequest(f.runId, "0".repeat(64), randomUUID(), "application", "a".repeat(64)),
        enabled ? /configuration changed/ : /disabled/);
    } finally { await local.close(); }
  }
  assert.equal(f.trace.filter(value => value === "launch").length, 0);
  assert.throws(() => VersionedTaskService.assertParticipant({ ...f.participant, applicationReleaseRecovery: "arbitrary" as any }), /participant invalid/);
}));

test("V2 native recovery is separately opted in and serializes inspection without dispatch", async () => fixture(async f => {
  await f.service.close();
  const operationId=randomUUID();
  for(const enabled of [false,true]) {
    const participant={...f.participant,applicationReleaseRecovery:"signed-native-finish/1" as const,
      ...(enabled?{applicationNativeRecovery:"signed-terminal-dead-process/1" as const}:{})};
    const local=await LocalTaskService.open({stateRoot:f.serviceRoot,schedulerPath:f.config.schedulerPath,runs:[]},undefined,{versionedTasks:participant});
    try {
      const page=await local.applicationPublications(f.runId);
      assert.equal(page.schema,enabled?"negi-task-application-publication-page/2":"negi-task-application-publication-page/1");
      assert.equal(page.nativeRecoveryEnabled,enabled?true:undefined);
      if(!enabled)assert.equal((await local.applicationNativeRecoveryPreview(f.runId,operationId,"application")).enabled,false);
      else {
        // Both operations enter the actual facade before the first catalog
        // read settles. No native process is needed for a missing operation.
        const first=assert.rejects(local.applicationNativeRecoveryPreview(f.runId,operationId,"application"),/not registered/);
        const second=assert.rejects(local.applicationNativeRecoveryPreview(f.runId,operationId,"application"),/busy/);
        await Promise.all([first,second]);
        await assert.rejects(local.applicationNativeRecoveryPreview(f.runId,operationId,"application"),/not registered/);
      }
      await assert.rejects(local.recoverApplicationNativeRequest(f.runId,"0".repeat(64),operationId,"application","a".repeat(64)),/disabled or busy/);
    } finally {await local.close()}
  }
  assert.equal(f.trace.filter(value=>value==="launch").length,0);
  assert.throws(()=>VersionedTaskService.assertParticipant({...f.participant,applicationNativeRecovery:"signed-terminal-dead-process/1"}),/participant invalid/);
  assert.throws(()=>VersionedTaskService.assertParticipant({...f.participant,applicationReleaseRecovery:"signed-native-finish/1",applicationNativeRecovery:"future" as any}),/participant invalid/);
}));

test("LocalTaskService V2 opt-in exposes the facade catalog and dispatch contract", async () => fixture(async f => {
  await f.service.close();
  const local = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
    { versionedTasks: f.participant });
  try {
    await local.registerVersionedRun(f.config);
    assert.ok(local.list().some(entry => entry.id === f.runId));
    const catalog = local.dispatchCatalog();
    assert.ok(catalog.some(entry => entry.id === f.runId && entry.configSha256 === f.configSha256));
    const contract = local.dispatchContract(f.runId);
    assert.equal(contract.project, f.contract.project); assert.equal(contract.vaultId, f.contract.vaultId);
    const tools = registeredTaskTools(local, "fixture-master"), origin = { threadId: "fixture-thread", turnId: "fixture-turn" };
    const listed = await tools.invoke({ ...origin, callId: "list", tool: "negi_list_tasks", arguments: {} });
    assert.equal(listed.success, true); assert.equal(JSON.parse(listed.text).tasks[0].id, f.runId);
    const read = await tools.invoke({ ...origin, callId: "read", tool: "negi_read_task", arguments: { run_id: f.runId } });
    assert.equal(read.success, true); const view = JSON.parse(read.text);
    assert.equal(view.roleProfiles.implementer.model, f.config.binding.roles.implementer.profile.model);
    assert.equal("planner" in view, false); assert.equal("worker" in view, false);
    const dispatched = await tools.invoke({ ...origin, callId: "dispatch", tool: "negi_dispatch_task",
      arguments: { run_id: f.runId, config_sha256: f.configSha256 } });
    assert.equal(dispatched.success, true);
    await eventually(() => local.snapshot(f.runId), result => result.status === "ready_for_review" && !result.live);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { await local.close(); }
}));

test("V2 candidate abandonment requires explicit host opt-in and the facade preserves result notifications", { skip: process.platform !== "win32" }, async () => fixture(async f => {
  await assert.rejects(f.service.abandonRevisionCandidate(f.runId, "unknown", "Discard"), /abandonment is held/);
  const reviewConfiguration = { storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] };
  const reviews = await LocalReviewService.open(reviewConfiguration);
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId)); await f.service.close();
  const r = await revisionFixture(f, reviews);
  const emptyCatalog = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
    { versionedTasks: { ...f.participant, reviews, revisionReader: r.reader, localRevisionActions: "candidate_abandonment/1" } });
  try {
    assert.deepEqual((await emptyCatalog.revisionCandidates(f.runId, f.configSha256)).items, []);
    await assert.rejects(access(join(f.config.outputDir, "revision-validations")), { code: "ENOENT" });
  } finally { await emptyCatalog.close(); }
  const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler,
    verifyRevisionCandidateAbandon: r.reader.verifySchedulerCandidateAbandon });
  const validator = versionedTaskRevisionValidator({ title: "Fixture V2 Task", reviews, revisionReader: r.reader,
    runner: { versionedTasks: true, config: f.config, ...f.connected, scheduler, proofs: f.proofs, turnTimeoutMs: 20_000,
      verifyResultRevision: r.reader.verifyTask } });
  await reviews.feedback(r.original.review.id, { requestId: randomUUID(), artifactSha256: r.original.review.verifiedArtifactSha256,
    text: "Correct the same result", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Corrected fixture result");
  const candidate = await validator.validate(randomUUID()); assert.equal(candidate.status, "validated");
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: r.reader } });
  try { await assert.rejects(local.abandonRevisionCandidate(f.runId, candidate.resultRef!, "Discard"), /abandonment is held/); }
  finally { await local.close(); }
  local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: r.reader,
    localRevisionActions: "candidate_abandonment/1" } });
  try {
    const files = [join(f.config.outputDir, "run.jsonl"), r.original.review.ledgerPath], before = await Promise.all(files.map(path => readFile(path)));
    const notices = await local.resultNotifications(), pushed: TaskResultSummary[][] = [];
    local.subscribeResults(results => pushed.push(results));
    assert.equal((await local.snapshot(f.runId)).canManageRevisionCandidates, true);
    const handler = createTaskHttp(local, { token: "candidate-fixture-token" });
    const server = createServer(async (req, res) => {
      try { if (!await handler(req, res, new URL(req.url!, "http://fixture"))) { res.writeHead(404); res.end(); } }
      catch { res.writeHead(500); res.end(); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}`, base = `/api/tasks/${f.runId}`, cookie = "ebi_auth=candidate-fixture-token";
    const input = { configSha256: f.configSha256, candidateId: candidate.requestId, reason: "破棄理由".repeat(500) };
    const post = (value: unknown, origin = url, suffix = "", login = true) => fetch(url + base + "/abandon-revision-candidate" + suffix,
      { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(login ? { Cookie: cookie } : {}) }, body: JSON.stringify(value) });
    try {
      assert.equal((await post(input, url, "", false)).status, 401);
      assert.equal((await post(input, "https://outside.invalid")).status, 403);
      for (const value of [{ ...input, resultReceiptRef: candidate.resultRef }, { ...input, candidateId: randomUUID() },
        { ...input, configSha256: "0".repeat(64) }, { ...input, reason: " " }, { ...input, reason: "a".repeat(2001) }])
        assert.equal((await post(value)).status, 409);
      assert.equal((await post(input, url, "?workId=foreign")).status, 409);
      const pageUrl = url + base + "/revision-candidates?configSha256=" + f.configSha256;
      assert.equal((await fetch(pageUrl)).status, 401);
      assert.equal((await fetch(pageUrl + "&unknown=x", { headers: { Cookie: cookie } })).status, 409);
      assert.equal((await fetch(pageUrl + "&configSha256=" + f.configSha256, { headers: { Cookie: cookie } })).status, 409);
      const page = await (await fetch(pageUrl, { headers: { Cookie: cookie } })).json();
      assert.equal(page.items[0].canAbandon, true); assert.equal(page.items[0].requestId, candidate.requestId);
      assert.doesNotMatch(JSON.stringify(page), /#sha256=|resultReceiptRef|validationWorkId|evidenceRef/);
      const response = await post(input); assert.equal(response.status, 200); const value = await response.json();
      assert.deepEqual(Object.keys(value).sort(), ["candidateId", "checkAttempt", "reason", "revision", "status"]);
      assert.equal(value.status, "abandoned"); assert.equal(value.reason, input.reason);
      assert.deepEqual(await (await post(input)).json(), value);
      const refreshed = await (await fetch(pageUrl, { headers: { Cookie: cookie } })).json();
      assert.equal(refreshed.items[0].status, "abandoned"); assert.equal(refreshed.items[0].canAbandon, false);
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
    const abandoned = await local.abandonRevisionCandidate(f.runId, candidate.resultRef!, input.reason);
    assert.equal(abandoned.status, "abandoned"); assert.equal((await validator.read(candidate.requestId))!.status, "abandoned");
    assert.deepEqual(await Promise.all(files.map(path => readFile(path))), before);
    assert.deepEqual(await local.resultNotifications(), notices); assert.equal(pushed.length, 0);
    await assert.rejects(local.abandonRevisionCandidate("foreign-run", candidate.resultRef!, "Discard"), /registered V2/);
    assert.equal(f.trace.filter(value => value === "launch").length, 1); assert.equal(f.trace.filter(value => value === "verify").length, 1);
  } finally { await local.close(); }
  const reopened = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews, revisionReader: r.reader,
    localRevisionActions: "candidate_abandonment/1" } });
  await assert.rejects(local.abandonRevisionCandidate(f.runId, candidate.resultRef!, "破棄理由".repeat(500)), /service is closing/);
  try { assert.equal((await reopened.abandonRevisionCandidateRequest(f.runId, f.configSha256, candidate.requestId, "破棄理由".repeat(500))).status, "abandoned"); }
  finally { await reopened.close(); }
}, "passed", { fixedCommandTimeoutMs: 60_000 }));

test("V2 facade pushes pinned results to the creation conversation, records decisions and recovers without replay", async () => fixture(async f => {
  await f.service.close();
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  const reviewConfiguration = { storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: f.participant });
  let reviews = await LocalReviewService.open(reviewConfiguration);
  try {
    await local.registerVersionedRun(f.config); await local.connectReviews(reviews);
    const pushed: TaskResultSummary[][] = [];
    local.subscribeResults(results => pushed.push(results));
    await local.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    // Do not call resultNotifications to manufacture the initial live push.
    const initial = await eventually(async () => pushed.flat().find(n => n.runId === f.runId), Boolean, 20_000);
    assert.ok(initial); assert.equal(initial.status, "ready_for_review"); assert.equal(initial.acceptedBy, null);
    assert.deepEqual(initial.origin, { kind: "browser" });
    const recipient = taskResultRecipient(initial)!;
    assert.deepEqual(recipient, { kind: "master", masterId: "master", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call" });
    assert.equal(initial.execution?.bindingHash, f.config.binding.hash);
    for (const role of ["coordinator", "implementer"] as const) {
      const pin = f.config.binding.roles[role].profile;
      assert.deepEqual(initial.execution?.roles[role], { providerId: pin.providerId, model: pin.model, effort: pin.effort,
        profileId: pin.id, profileVersion: pin.version, profileHash: pin.hash });
    }
    for (const secret of [f.config.checkout, f.config.vault, f.config.outputDir, f.config.binding.roles.implementer.profile.accountRef])
      assert.equal(JSON.stringify(initial).includes(secret), false);
    assert.equal(await local.prepareResultContext("another", recipient.threadId, "unrelated"), null);
    assert.equal(await local.prepareResultContext(recipient.masterId, "another", "unrelated"), null);
    const prepared = (await local.prepareResultContext(recipient.masterId, recipient.threadId, "review this result"))!;
    assert.ok(prepared); assert.deepEqual(JSON.parse(prepared.text.split("\n").at(-1)!)[0].execution, initial.execution);
    const artifact = await reviews.snapshot(initial.reviewId!);
    await reviews.accept(initial.reviewId!, artifact.artifactSha256, randomUUID());
    // The old input is no longer current; it must not be sent under a later decision.
    await assert.rejects(prepared.dispatching()); await prepared.notSent();
    const accepted = (await local.resultNotifications()).at(0)!;
    assert.equal(accepted.update?.kind, "accepted"); assert.ok(accepted.acceptedBy);
    assert.equal(accepted.update?.previousId, initial.id); assert.deepEqual(accepted.execution, initial.execution);
    assert.ok(pushed.some(results => results.some(n => n.id === accepted.id)));
    const acceptedContext = (await local.prepareResultContext(recipient.masterId, recipient.threadId, "read acceptance"))!;
    assert.deepEqual(JSON.parse(acceptedContext.text.split("\n").at(-1)!).map((n: TaskResultSummary) => n.id), [accepted.id]);
    await acceptedContext.dispatching(); await acceptedContext.unknown();
    await local.close();
    // A decision saved while no Task listener is alive is caught up on reopen.
    await reviews.revoke(initial.reviewId!, artifact.artifactSha256, randomUUID(), "Fixture withdrawal while offline");
    reviews = await LocalReviewService.open(reviewConfiguration);
    const withSource = reviews.withResultSource.bind(reviews); let sourceChecks = 0;
    reviews.withResultSource = async operation => { sourceChecks++; return withSource(operation); };
    local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews } });
    assert.ok(sourceChecks > 0, "startup result recovery must use the facade review source guard");
    const recoveredEvents = (await readFile(join(f.serviceRoot, "task-results", "results.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(recoveredEvents.filter(event => event.action.type === "notice").at(-1).action.notice.update.kind, "revoked");
    const notices = await local.resultNotifications(), revoked = notices[0];
    assert.equal(notices.length, 3); assert.equal(revoked.update?.kind, "revoked"); assert.equal(revoked.acceptedBy, null);
    assert.equal(revoked.update?.previousId, accepted.id); assert.deepEqual(revoked.execution, initial.execution);
    const savedInitial = notices.find(n => n.id === initial.id)!;
    assert.equal(savedInitial.status, initial.status); assert.equal(savedInitial.acceptedBy, null);
    assert.equal(notices.find(n => n.id === accepted.id)!.delivery.state, "unknown");
    const revokedContext = (await local.prepareResultContext(recipient.masterId, recipient.threadId, "read cancellation"))!;
    assert.deepEqual(JSON.parse(revokedContext.text.split("\n").at(-1)!).map((n: TaskResultSummary) => n.id), [revoked.id]);
    await revokedContext.dispatching(); await revokedContext.bind("recipient-turn");
    await revokedContext.terminal({ turnId: "recipient-turn", status: "completed", finalText: "Observed withdrawal",
      contextInputTokens: null, contextWindow: null, lastUsage: null });
    assert.equal(await local.prepareResultContext(recipient.masterId, recipient.threadId, "later"), null);
    assert.equal((await local.resultNotifications()).length, 3);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { await local.close(); }
}));

test("V2 feedback updates its origin, rejects stale delivery and pages authenticated comments without redispatch", async () => fixture(async f => {
  await f.service.close();
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  const reviewConfiguration = { storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] };
  let local = await LocalTaskService.open(configuration, undefined, { versionedTasks: f.participant });
  let reviews = await LocalReviewService.open(reviewConfiguration);
  try {
    await local.registerVersionedRun(f.config); await local.connectReviews(reviews);
    const pushes: TaskResultSummary[][] = []; local.subscribeResults(results => pushes.push(results));
    await local.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    const initial = await eventually(async () => pushes.flat().find(n => n.runId === f.runId), Boolean, 20_000);
    assert.ok(initial); const original = await reviews.snapshot(initial.reviewId!);
    const prepared = (await local.prepareResultContext("master", "planner-thread", "read the result"))!;
    const receiptId = randomUUID(), text = "説明".repeat(3000);
    await reviews.feedback(original.id, { artifactSha256: original.artifactSha256, requestId: receiptId,
      text, kind: "correction", scope: "current_task" });
    // This push must be produced by feedback itself, before a result list read.
    const correction = pushes.flat().find(n => n.sourceSha256 !== initial.sourceSha256 && n.status === "quality_issue");
    assert.ok(correction); assert.equal(correction.update?.previousId, initial.id);
    assert.equal(correction.update?.artifactSha256, initial.update?.artifactSha256);
    assert.deepEqual(correction.execution, initial.execution); assert.equal(JSON.stringify(correction).includes(text), false);
    assert.equal((await local.snapshot(f.runId)).status, "quality_issue");
    await assert.rejects(prepared.dispatching()); await prepared.notSent();
    await assert.rejects(reviews.accept(original.id, original.artifactSha256, randomUUID()), /訂正指摘/);
    const tools = registeredTaskTools(local, "master"), call = { threadId: "planner-thread", turnId: "feedback-turn", callId: "read-feedback",
      tool: "negi_read_task_feedback", arguments: { run_id: f.runId } };
    const resultCall = { ...call, tool: "negi_read_task_result" };
    const runtime = (local as unknown as { versioned: { manifests: Map<string, unknown>;
      restoreErrors: Set<string>; errors: Map<string, string> } }).versioned;
    const installed = runtime.manifests;
    const manifest = installed.get(f.runId)!;
    const fixedFiles = ["run.jsonl", "review-manifest.json", "review-result.md", "review.jsonl"];
    const beforeRead = await Promise.all(fixedFiles.map(file => readFile(join(f.config.outputDir, file))));
    installed.delete(f.runId);
    try {
      assert.equal((await tools.invoke(resultCall)).success, false);
      assert.equal(installed.has(f.runId), false);
      assert.deepEqual(await Promise.all(fixedFiles.map(file => readFile(join(f.config.outputDir, file)))), beforeRead);
    } finally { installed.set(f.runId, manifest); }
    const previousError = runtime.errors.get(f.runId), previousRestoreError = runtime.restoreErrors.has(f.runId);
    runtime.errors.set(f.runId, "Synthetic restore hold"); runtime.restoreErrors.add(f.runId);
    try {
      assert.equal((await tools.invoke(resultCall)).success, false);
      assert.equal(runtime.errors.get(f.runId), "Synthetic restore hold");
      assert.equal(runtime.restoreErrors.has(f.runId), true);
      assert.deepEqual(await Promise.all(fixedFiles.map(file => readFile(join(f.config.outputDir, file)))), beforeRead);
    } finally {
      if (previousError === undefined) runtime.errors.delete(f.runId); else runtime.errors.set(f.runId, previousError);
      if (!previousRestoreError) runtime.restoreErrors.delete(f.runId);
    }
    const artifactRead = await tools.invoke(resultCall); assert.equal(artifactRead.success, true);
    assert.deepEqual(await Promise.all(fixedFiles.map(file => readFile(join(f.config.outputDir, file)))), beforeRead);
    const artifactPage = JSON.parse(artifactRead.text);
    assert.equal(artifactPage.content, original.content); assert.equal(artifactPage.artifactSha256, original.artifactSha256);
    assert.equal(artifactPage.configSha256, f.configSha256); assert.equal(artifactPage.qualityIssue, true);
    assert.equal(artifactPage.reviewStatus, "awaiting_review"); assert.equal(artifactPage.nextTextOffset, null);
    assert.ok(Buffer.byteLength(artifactRead.text) < 24_000);
    assert.equal((await tools.invoke({ ...resultCall, threadId: "another-thread" })).success, false);
    assert.equal((await registeredTaskTools(local, "another-master").invoke(resultCall)).success, false);
    assert.equal((await tools.invoke({ ...resultCall, arguments: { run_id: f.runId, text_offset: 1 } })).success, false);
    assert.equal((await tools.invoke({ ...resultCall, arguments: { run_id: f.runId, source_sha256: "f".repeat(64) } })).success, false);
    assert.equal((await tools.invoke({ ...resultCall, arguments: { run_id: f.runId, path: "arbitrary" } })).success, false);
    const read = await tools.invoke(call); assert.equal(read.success, true);
    assert.ok(Buffer.byteLength(read.text) < 24_000);
    const page = JSON.parse(read.text);
    assert.equal(page.runId, f.runId); assert.equal(page.artifactSha256, original.artifactSha256);
    assert.equal(page.feedback[0].text, text); assert.equal(page.feedback[0].authenticated, true);
    assert.equal(page.feedback[0].id, `http-feedback:${receiptId}`); assert.equal(page.nextOffset, null);
    for (const privateValue of [f.config.outputDir, f.config.checkout, f.config.vault, f.config.binding.roles.implementer.profile.accountRef])
      assert.equal(read.text.includes(privateValue), false);
    assert.equal((await tools.invoke({ ...call, threadId: "another-thread" })).success, false);
    assert.equal((await registeredTaskTools(local, "another-master").invoke(call)).success, false);
    assert.equal((await tools.invoke({ ...call, arguments: { run_id: f.runId, offset: 1 } })).success, false);
    assert.equal((await tools.invoke({ ...call, arguments: { run_id: f.runId, text_offset: 1 } })).success, false);
    const suffix = await tools.invoke({ ...call, arguments: { run_id: f.runId, text_offset: 2, feedback_sha256: page.feedbackSha256 } });
    assert.equal(suffix.success, true); assert.equal(JSON.parse(suffix.text).feedback[0].text, text.slice(2));
    await reviews.feedback(original.id, { artifactSha256: original.artifactSha256, requestId: randomUUID(),
      text: "Next time use the same style", kind: "praise", scope: "future_preference" });
    assert.equal((await tools.invoke({ ...call, arguments: { run_id: f.runId, offset: 1, feedback_sha256: page.feedbackSha256 } })).success, false);
    const refreshed = JSON.parse((await tools.invoke(call)).text);
    assert.equal(refreshed.nextOffset, 1);
    const second = await tools.invoke({ ...call, arguments: { run_id: f.runId, offset: 1, feedback_sha256: refreshed.feedbackSha256 } });
    assert.equal(second.success, true); assert.equal(JSON.parse(second.text).feedback[0].scope, "future_preference");
    const count = (await local.resultNotifications()).length;
    await local.close(); reviews = await LocalReviewService.open(reviewConfiguration);
    local = await LocalTaskService.open(configuration, undefined, { versionedTasks: { ...f.participant, reviews } });
    assert.equal((await local.snapshot(f.runId)).status, "quality_issue");
    assert.equal((await local.resultNotifications()).length, count);
    assert.equal((await registeredTaskTools(local, "master").invoke(call)).success, true);
    const restoredArtifact = await registeredTaskTools(local, "master").invoke(resultCall);
    assert.equal(restoredArtifact.success, true); assert.equal(JSON.parse(restoredArtifact.text).sourceSha256, artifactPage.sourceSha256);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { await local.close(); }
}));

test("V2 feedback after acceptance projects attention and keeps the signed historical decision", async () => fixture(async f => {
  let reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId));
  const artifact = await reviews.snapshot(done.reviewId!), receiptId = randomUUID();
  await reviews.accept(artifact.id, artifact.artifactSha256, receiptId);
  await reviews.feedback(artifact.id, { artifactSha256: artifact.artifactSha256, requestId: randomUUID(),
    text: "A factual correction on this accepted version", kind: "correction", scope: "current_task" });
  const view = await f.service.snapshot(f.runId);
  assert.equal(view.status, "quality_issue"); assert.equal(view.verificationOutcome, "passed");
  assert.equal(view.acceptedBy, `user:http-review:${receiptId}`);
  const source = (await f.service.resultSource(f.runId))!;
  assert.equal(source.core.status, "quality_issue"); assert.equal(source.core.acceptedBy, view.acceptedBy);
  await f.service.close(); const reopened = await f.open();
  reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await reopened.connectReviews(reviews);
  assert.equal((await reopened.snapshot(f.runId)).status, "quality_issue");
  assert.equal((await reopened.snapshot(f.runId)).acceptedBy, view.acceptedBy);
  await writeFile(join(f.config.checkout, "src", "result.txt"), "changed while a correction is pending");
  assert.equal((await reopened.snapshot(f.runId)).status, "artifact_changed");
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));

test("V2 facade routes a cancelled master request to its dispatch conversation without launching a model", async () => fixture(async f => {
  await f.service.close();
  await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
  const local = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
    { versionedTasks: f.participant });
  try {
    await local.registerVersionedRun(f.config);
    const invalidReviews = await LocalReviewService.open({ storageRoot: join(f.config.checkout, "invalid-review-authority"), writableRoots: [], cases: [] });
    await assert.rejects(local.connectReviews(invalidReviews), /overlaps/);
    await rm(join(f.config.checkout, "invalid-review-authority"), { recursive: true });
    const validReviews = await LocalReviewService.open({ storageRoot: join(f.root, "valid-review-authority"), writableRoots: [], cases: [] });
    await local.connectReviews(validReviews);
    const origin = { kind: "master" as const, masterId: "dispatch-master", threadId: "dispatch-thread", turnId: "dispatch-turn", callId: "dispatch-call" };
    await local.start(f.runId, f.configSha256, randomUUID(), origin); await local.stop(f.runId, f.configSha256);
    const notices = await local.resultNotifications(); assert.equal(notices.length, 1);
    assert.equal(notices[0].status, "cancelled"); assert.deepEqual(taskResultRecipient(notices[0]), origin);
    assert.equal(notices[0].createdBy, undefined); assert.equal(notices[0].execution?.bindingHash, f.config.binding.hash);
    assert.equal(await local.prepareResultContext("master", "planner-thread", "creation conversation"), null);
    const context = (await local.prepareResultContext(origin.masterId, origin.threadId, "inspect cancellation"))!;
    assert.ok(context); await context.dispatching(); await context.unknown();
    assert.equal(await local.prepareResultContext(origin.masterId, origin.threadId, "no replay"), null);
    assert.equal(f.trace.includes("launch"), false);
  } finally { await local.close(); }
}));

test("V2 shutdown drains an idle pump and cannot dispatch after its Scheduler read returns", async () => fixture(async f => {
  const read = f.scheduler.read.bind(f.scheduler);
  let entered!: () => void, release!: () => void, closed = false, closing: Promise<void> | undefined;
  const reading = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  f.scheduler.read = async (...args) => { entered(); await held; return read(...args); };
  const pumping = f.service.pump();
  try {
    await reading;
    closing = f.service.close().then(() => { closed = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(closed, false, "idle pump still owns its Scheduler read");
    release(); await pumping; await closing;
    assert.equal(closed, true); assert.equal(f.trace.includes("launch"), false);
    await f.service.pump(); assert.equal(f.trace.includes("launch"), false);
  } finally { release(); f.scheduler.read = read; await pumping; await closing; }
}));

test("V2 shutdown waits for terminal notification persistence after the execution becomes non-live", async () => fixture(async f => {
  await f.service.close();
  let release = () => {}, notifying = false, closed = false;
  const publications: Array<Awaited<ReturnType<VersionedTaskService["resultSource"]>>> = [];
  const publicationErrors: unknown[] = [];
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = await f.open(() => {}, async id => {
    const view = await service.snapshot(id);
    if (!view.live && view.completionPending) {
      try { publications.push(await service.resultSource(id)); } catch (error) { publicationErrors.push(error); }
      notifying = true; await gate;
    }
  });
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await service.connectReviews(reviews);
  let closing: Promise<void> | undefined;
  try {
    await service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    await eventually(async () => notifying, Boolean, 30_000);
    const saving = await service.snapshot(f.runId);
    assert.equal(saving.live, false); assert.equal(saving.completionPending, true);
    assert.equal(saving.canStart, false); assert.equal(saving.canStop, false);
    assert.equal(saving.canManageRevisionCandidates, false);
    assert.equal(saving.verificationOutcome, "passed"); assert.ok(saving.reviewId);
    assert.deepEqual(publicationErrors, []);
    const published = publications.at(-1);
    assert.ok(published, "publication must still read the authenticated non-live result");
    assert.equal(published.core.status, "ready_for_review");
    const review = await reviews.snapshot(saving.reviewId!);
    assert.equal(published.facts.artifactSha256, review.artifactSha256);
    // Exercise the public read projections against this real service barrier.
    // Only the shared list/snapshot/contract methods are used; no facade writer.
    const projectionFacade = service as unknown as LocalTaskService;
    const tools = registeredTaskTools(projectionFacade, "fixture-master");
    const read = await tools.invoke({ threadId: "fixture-thread", turnId: "fixture-turn", callId: "pending-read",
      tool: "negi_read_task", arguments: { run_id: f.runId } });
    assert.equal(read.success, true); assert.equal(JSON.parse(read.text).completionPending, true);
    assert.equal(JSON.parse(read.text).live, false);
    const handler = createTaskHttp(projectionFacade, { token: "pending-fixture" });
    const server = createServer(async (req, res) => { await handler(req, res, new URL(req.url!, "http://fixture")); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address(); assert.ok(address && typeof address !== "string");
      const url = `http://127.0.0.1:${address.port}/api/tasks?summary=1`;
      assert.equal((await fetch(url)).status, 401);
      const response = await fetch(url, { headers: { cookie: "ebi_auth=pending-fixture" } });
      assert.equal(response.status, 200); const [summary] = await response.json();
      assert.equal(summary.completionPending, true); assert.equal(summary.live, false);
      assert.equal(taskInProgress(summary), true); assert.equal(taskNeedsAttention(summary), false);
      assert.equal(taskOverviewStatusLabel(summary), "結果を保存しています");
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
    closing = service.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(closed, false, "close must wait even after the active execution entry has been removed");
  } finally { release(); await closing; }
  assert.equal(closed, true); assert.equal(f.trace.filter(value => value === "launch").length, 1);
  const done = await service.snapshot(f.runId);
  assert.equal(done.completionPending, false); assert.equal(done.live, false);
  assert.equal(done.status, "ready_for_review"); assert.equal(done.verificationOutcome, "passed");
  assert.equal(done.attempts.length, 1); assert.equal(done.attempts[0].state, "completed");
  await unlink(join(f.config.outputDir, "execution-owner.json"));
  const held = await service.snapshot(f.runId);
  assert.equal(held.completionPending, false); assert.equal(held.status, "needs_reconciliation");
  assert.equal(held.canStart, false); assert.equal(held.verificationOutcome, null);
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));

for (const route of ["preflight-failure", "queued-stop", "review-decision"] as const)
test(`V2 shutdown waits for the full ${route} operation through notification persistence`, async () => fixture(async f => {
  await f.service.close();
  let release = () => {}, notifying = false, closed = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const expected = route === "preflight-failure" ? "preflight_failed" : route === "queued-stop" ? "cancelled" : "accepted";
  const service = await f.open(() => {}, async id => {
    if ((await service.snapshot(id)).status === expected) { notifying = true; await gate; }
  });
  let pending: Promise<unknown> | undefined, closing: Promise<void> | undefined;
  try {
    if (route === "preflight-failure") {
      await writeFile(join(f.config.checkout, "unverified.txt"), "dirty before preflight");
      pending = service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    } else if (route === "queued-stop") {
      await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
        capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
      await service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
      pending = service.stop(f.runId, f.configSha256);
    } else {
      const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
      await service.connectReviews(reviews);
      await service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
      const done = await eventually(() => service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId));
      const artifact = await reviews.snapshot(done.reviewId!);
      pending = reviews.accept(done.reviewId!, artifact.artifactSha256, randomUUID());
    }
    await eventually(async () => notifying, Boolean);
    closing = service.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(closed, false, "close returned before durable notification persistence completed");
  } finally { release(); await pending; await closing; }
  assert.equal(closed, true);
  assert.equal(f.trace.filter(value => value === "launch").length, route === "review-decision" ? 1 : 0);
}));

for (const route of ["facade", "delegate"] as const)
test(`V2 ${route} serializes simultaneous review authorities and keeps the winning source guard`, async () => fixture(async f => {
  await f.service.close();
  const local = route === "facade" ? await LocalTaskService.open({ stateRoot: f.serviceRoot,
    schedulerPath: f.config.schedulerPath, runs: [] }, undefined, { versionedTasks: f.participant }) : null;
  const service = local ?? await f.open();
  let release = () => {};
  try {
    if (local) await local.registerVersionedRun(f.config);
    const first = await LocalReviewService.open({ storageRoot: join(f.root, "first-review"), writableRoots: [], cases: [] });
    const second = await LocalReviewService.open({ storageRoot: join(f.root, "second-review"), writableRoots: [], cases: [] });
    let validating = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const register = first.registerWritableRoots.bind(first);
    first.registerWritableRoots = async roots => { validating = true; await gate; return register(roots); };
    const firstConnection = service.connectReviews(first);
    await eventually(async () => validating, Boolean);
    const secondConnection = service.connectReviews(second);
    release();
    const connections = await Promise.allSettled([firstConnection, secondConnection]);
    assert.equal(connections[0].status, "fulfilled"); assert.equal(connections[1].status, "rejected");
    await service.connectReviews(first);
    await service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    const done = await eventually(() => service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId));
    const artifact = await first.snapshot(done.reviewId!);
    await first.accept(done.reviewId!, artifact.artifactSha256, randomUUID());
    assert.equal((await service.snapshot(f.runId)).status, "accepted");
    assert.deepEqual(second.list(), []);
    if (local) assert.equal((await local.resultNotifications())[0].status, "accepted");
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { release(); await service.close(); }
}));

test("V2 dirty checkout after queue preparation becomes a durable hold and never relaunches", async () => fixture(async f => {
  await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
  const queued = await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  assert.ok(["queued", "ready_for_worker"].includes(queued.status));
  await mkdir(join(f.config.checkout, "src"), { recursive: true });
  await writeFile(join(f.config.checkout, "src", "dirty-after-queue.txt"), "dirty");
  await f.scheduler.append({ key: "capacity-one", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 1 }, sourceRef: "fixture" } });
  await f.service.pump();
  const held = await eventually(() => f.service.snapshot(f.runId), view => !["queued", "ready_for_worker"].includes(view.status));
  assert.ok(["preflight_failed", "needs_reconciliation"].includes(held.status));
  assert.equal(held.canStart, false); assert.ok(held.startHoldReason || held.error);
  assert.equal(f.trace.filter(value => value === "launch").length, 0);
  await f.service.close(); const restarted = await f.open();
  const heldAfterRestart = await restarted.snapshot(f.runId);
  assert.ok(["preflight_failed", "needs_reconciliation"].includes(heldAfterRestart.status));
  await restarted.pump(); assert.equal(f.trace.filter(value => value === "launch").length, 0);
}));

test("V2 observational snapshots reuse the exact installed review and restore changed bindings before acceptance", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "snapshot-review"), writableRoots: [], cases: [] });
  const register = reviews.registerPinnedResult.bind(reviews); let registrations = 0;
  reviews.registerPinnedResult = async (...args) => { registrations++; return register(...args); };
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId), 60_000);
  await f.service.snapshot(f.runId); await f.service.snapshot(f.runId);
  assert.equal(registrations, 1);
  reviews.bindCurrentCheck(done.reviewId!, async () => { throw Error("substituted binding"); });
  await f.service.snapshot(f.runId); assert.equal(registrations, 2);
  const artifact = await reviews.snapshot(done.reviewId!);
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Edited after repeated state reads");
  await assert.rejects(reviews.accept(done.reviewId!, artifact.artifactSha256, randomUUID()));
  assert.equal((await reviews.readState(done.reviewId!)).acceptance, null);
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));

test("two open V2 services serialize overlapping registrations and pass restored configs to validation", async () => fixture(async f => {
  await f.service.close();
  const seenExisting: string[][] = [];
  const samePath = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
  const validate = (config: VersionedTaskExecutionConfig, existing: VersionedTaskExecutionConfig[]) => {
    seenExisting.push(existing.map(item => item.runId));
    for (const other of existing) {
      if (other.runId !== config.runId && (samePath(other.checkout, config.checkout) || samePath(other.outputDir, config.outputDir)))
        throw new Error("V2 registration checkout/output overlap");
    }
  };
  const first = await f.open(validate), second = await f.open(validate);
  const sharedCheckout = join(f.root, "shared-checkout"), sharedOutput = join(f.root, "shared-output");
  const variant = (runId: string): VersionedTaskExecutionConfig => {
    const config = structuredClone(f.config);
    config.runId = runId; config.checkout = sharedCheckout; config.outputDir = sharedOutput;
    const { schema: _schema, hash: _hash, ...bindingCore } = config.binding;
    config.binding = createFinalizedRunBinding({ ...bindingCore, runId });
    return config;
  };
  const configA = variant(`task-${randomUUID()}`), configB = variant(`task-${randomUUID()}`);
  const results = await Promise.allSettled([first.register(configA), second.register(configB)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  const winner = results[0]?.status === "fulfilled" ? configA : configB;
  const loser = results[0]?.status === "fulfilled" ? configB : configA;
  await assert.rejects(first.register(loser), /overlap|registration|catalog/i);
  assert.ok(seenExisting.some(ids => ids.includes(winner.runId)), "restored winner was not supplied as existing validation input");
  const reopened = await f.open(validate);
  assert.ok(reopened.list().some(entry => entry.id === winner.runId));
  assert.ok(seenExisting.some(ids => ids.includes(winner.runId)));
}));

test("nonlocal queued V2 stop rejects a foreign claim without writing stop.json", async () => fixture(async f => {
  await f.scheduler.append({ key: "capacity-zero", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 0 }, sourceRef: "fixture" } });
  const queued = await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  assert.ok(["queued", "ready_for_worker"].includes(queued.status));
  await f.scheduler.append({ key: "capacity-one", at: now(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 1, planners: 1, workers: 1 }, sourceRef: "fixture" } });
  const foreign = new FileScheduler(f.config.schedulerPath, { versionedTasks: true });
  const originalRead = f.scheduler.read.bind(f.scheduler); let injected = false;
  f.scheduler.read = async () => {
    const snapshot = await originalRead();
    if (!injected) { injected = true; await foreign.claim(f.runId, "foreign-claim"); }
    return snapshot;
  };
  await assert.rejects(f.service.stop(f.runId, f.configSha256), /queued|cancel|running|scheduler/i);
  assert.equal(injected, true);
  assert.equal((await originalRead()).state?.entries[0]?.status, "running");
  await assert.rejects(access(join(f.serviceRoot, "versioned-tasks", f.runId, "stop.json")), { code: "ENOENT" });
  assert.equal(f.trace.filter(value => value === "launch").length, 0);
}));

test("live failed verification with unfinished owner stays a reconciliation hold", async () => fixture(async f => {
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  let live!: Awaited<ReturnType<typeof f.service.snapshot>>;
  try {
    live = await eventually(() => f.service.snapshot(f.runId), view => view.live && view.status === "needs_reconciliation");
    assert.equal(live.verificationOutcome, null); assert.equal(live.acceptedBy, null); assert.equal(live.canInspectReconciliation, false);
  } finally { f.releaseFinish(); }
  const settled = await eventually(() => f.service.snapshot(f.runId), view => view.status === "blocked");
  assert.equal(settled.verificationOutcome, "failed");
}, "failed", { holdFinish: true }));

test("V2 facade startup avoids duplicate review preparation before fresh result publication", { timeout: 60_000 }, async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  // Observe the existing owner barrier before measuring recovery. Worker
  // execution time is not part of this startup-preparation regression.
  try { await f.finishStarted; } finally { f.releaseFinish(); }
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId)); await f.service.close();
  const authority = f.participant.authority, connect = authority.connect.bind(authority); let connections = 0;
  authority.connect = async config => { connections++; return connect(config); };
  const replay = authority.withConnectedReplay.bind(authority); let replays = 0;
  authority.withConnectedReplay = async (config, operation) => { replays++; return replay(config, operation); };
  const local = await LocalTaskService.open({ stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] }, undefined,
    { versionedTasks: { ...f.participant, reviews } });
  try {
    // Registration and request recovery each connect the run. Publication
    // authenticates its current source through fresh read scopes before and
    // after the notice append, without another standalone connection.
    assert.equal(connections, 2);
    assert.ok(replays >= 2, "publication retains fresh source replay scopes");
    const notice = (await local.resultNotificationSnapshot())[0];
    assert.equal(notice.status, "ready_for_review"); assert.equal(notice.verificationOutcome, "passed");
    assert.ok(notice.reviewId); assert.equal(notice.acceptedBy, null);
    assert.equal(f.trace.filter(item => item === "launch").length, 1, "reopen never redispatches the original worker");
  } finally { await local.close(); }
}, "passed", { holdFinish: true }));

test("V2 native host defers initial publication, retries failed recovery and keeps provider context fresh", { timeout: 60_000 }, async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  try { await f.finishStarted; } finally { f.releaseFinish(); }
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && Boolean(view.reviewId));
  await f.service.close();
  const configuration = { stateRoot: f.serviceRoot, schedulerPath: f.config.schedulerPath, runs: [] };
  await assert.rejects(LocalTaskService.open(configuration, undefined, { initialResultRecovery: "host", versionedTasks: f.participant }), /fixed V2 Review/);
  const authority = f.participant.authority, connect = authority.connect.bind(authority); let connections = 0;
  authority.connect = async config => { connections++; return connect(config); };
  const replay = authority.withConnectedReplay.bind(authority); let replays = 0;
  authority.withConnectedReplay = async (config, operation) => { replays++; return replay(config, operation); };
  const local = await LocalTaskService.open(configuration, undefined,
    { versionedTasks: { ...f.participant, reviews }, initialResultRecovery: "host" });
  const journalPath = join(f.config.outputDir, "run.jsonl"), original = await readFile(journalPath);
  const corrupt = original.toString("utf8").replace('"observe_dispatch"', '"invalid_observation"');
  assert.notEqual(corrupt, original.toString("utf8"));
  try {
    assert.equal(connections, 2, "registration and request recovery authenticate; Review binding does not publish");
    assert.deepEqual(await local.resultNotificationSnapshot(), []);
    // A change after binding must fail the canonical fresh recovery. The host
    // can keep the Task catalog visible and explicitly retry after inspection.
    await writeFile(journalPath, corrupt);
    await assert.rejects(local.recoverResultNotifications(), /requires inspection/);
    assert.deepEqual(local.list().map(run => run.id), [f.runId]);
    assert.deepEqual(await local.resultNotificationSnapshot(), [], "failed authentication never creates a stale notice");
    await writeFile(journalPath, original);
    await local.recoverResultNotifications();
    const notices = await local.resultNotificationSnapshot(), notice = notices[0];
    assert.equal(notices.length, 1); assert.equal(notice.status, "ready_for_review");
    assert.equal(notice.verificationOutcome, "passed"); assert.ok(notice.reviewId);
    const recoveredConnections = connections, recoveredReplays = replays;
    assert.deepEqual(await local.resultNotificationsAfterRecovery(), notices);
    assert.equal(connections, recoveredConnections, "historical hydration does not repeat global source recovery");
    await writeFile(journalPath, corrupt);
    assert.deepEqual(await local.resultNotificationSnapshot(), notices, "saved history remains displayable");
    const recipient = taskResultRecipient(notice)!;
    await assert.rejects(local.prepareResultContext(recipient.masterId, recipient.threadId, "read this result"));
    assert.ok(replays > recoveredReplays, "provider context authenticates the current source in a fresh replay scope");
    await writeFile(journalPath, original);
    await local.recoverResultNotifications();
    assert.equal((await local.resultNotificationSnapshot()).length, 1, "retry does not append a duplicate notice");
    // A durable Review decision can succeed while its awaited notification
    // listener fails. Startup hydration must retry this post-recovery failure.
    const store = (local as any).resultStore, publish = store.publish.bind(store);
    let failPublication = true;
    store.publish = async (...args: unknown[]) => {
      if (failPublication) { failPublication = false; throw Error("fixture transient notification persistence failure"); }
      return publish(...args);
    };
    try {
      const artifact = await reviews.snapshot(notice.reviewId!);
      await reviews.accept(notice.reviewId!, artifact.artifactSha256, randomUUID());
    } finally { store.publish = publish; }
    assert.equal(failPublication, false, "the live Review listener attempted publication");
    assert.equal((await local.resultNotificationSnapshot()).length, 1, "failed publication left saved history unchanged");
    const hydrated = await local.resultNotificationsAfterRecovery();
    assert.equal(hydrated.length, 2); assert.ok(hydrated[0].acceptedBy);
    assert.equal(hydrated[0].update?.kind, "accepted");
    const hydratedConnections = connections;
    assert.deepEqual(await local.resultNotificationsAfterRecovery(), hydrated);
    assert.equal(connections, hydratedConnections, "successful hydration is display-only again");
    assert.equal(f.trace.filter(item => item === "launch").length, 1, "recovery never redispatches the original worker");
  } finally { await writeFile(journalPath, original); await local.close(); }
}, "passed", { holdFinish: true }));

test("V2 result projection finishes review writes before its readonly authority scope", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const authority = f.participant.authority, scopes = new AsyncLocalStorage<boolean>();
  const replay = authority.withConnectedReplay.bind(authority);
  const internals = f.service as unknown as { ensureReview: (...args: unknown[]) => Promise<unknown> };
  const prepare = internals.ensureReview.bind(f.service);
  let preparing = false, projected = false, expectAcceptanceCatchUp = false;
  const journal = join(f.config.outputDir, "run.jsonl");
  internals.ensureReview = async (...args) => {
    assert.equal(scopes.getStore(), undefined, "review registration/catch-up must not write within readonly authority");
    preparing = true;
    try { return await prepare(...args); } finally { preparing = false; }
  };
  authority.withConnectedReplay = async (config, operation) => {
    if (!scopes.getStore() && !preparing) {
      projected = true;
      if (expectAcceptanceCatchUp) {
        const events = (await readFile(journal, "utf8")).trim().split("\n").map(line => JSON.parse(line));
        assert.ok(events.some(event => event.action.type === "accept"), "saved acceptance catch-up precedes readonly projection");
      }
    }
    return scopes.run(true, () => replay(config, operation));
  };
  const source = await f.service.resultSource(f.runId);
  assert.equal(source?.core.status, "ready_for_review");
  assert.equal(source?.core.verificationOutcome, "passed");
  assert.ok(source?.facts.artifactSha256);
  assert.equal(projected, true);
  // Persist a human decision with its notification listener disconnected.
  // The next source read must append that signed decision before its scope.
  (f.service as unknown as { detachReviews?: () => void }).detachReviews!();
  const beforeDecision = await readFile(journal), artifact = await reviews.snapshot(source!.core.reviewId!);
  await reviews.accept(artifact.id, artifact.artifactSha256, randomUUID());
  assert.deepEqual(await readFile(journal), beforeDecision, "the missed notification has not appended Task acceptance");
  projected = false; expectAcceptanceCatchUp = true;
  const accepted = await f.service.resultSource(f.runId);
  assert.equal(accepted?.core.status, "accepted"); assert.ok(accepted?.core.acceptedBy);
  assert.equal(projected, true);
  // A review registration failure still takes the original held-result path.
  internals.ensureReview = async () => { throw Error("review registration held"); };
  const held = await f.service.resultSource(f.runId);
  assert.equal(held?.core.status, "needs_reconciliation");
  assert.equal(held?.core.verificationOutcome, null);
  assert.equal(held?.core.acceptedBy, null);
}));

test("V2 snapshot read shares initial replay with preparation and keeps closing failure from publishing", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "snapshot-read-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const expected = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const before = await readFile(join(f.config.outputDir, "run.jsonl")), scopes = new AsyncLocalStorage<boolean>();
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), publication = reviews.withResultSource.bind(reviews);
  let roots = 0, publications = 0, rejectClosing = false;
  authority.withConnectedReplay = async (config, operation) => {
    const root = !scopes.getStore(); if (root) roots++;
    const value = await scopes.run(true, () => replay(config, operation));
    if (root && rejectClosing) throw Error("authority changed during initial owner/preparation read");
    return value;
  };
  reviews.withResultSource = async operation => { assert.equal(scopes.getStore(), undefined); publications++; return publication(operation); };
  try {
    const actual = await f.service.snapshot(f.runId); assert.deepEqual(actual, expected);
    assert.equal(roots, 1, "an unchanged installed Review needs one opening/closing read, without publication"); assert.equal(publications, 0);
    assert.deepEqual(await f.service.snapshot(f.runId), expected);
    assert.equal(roots, 2, "a later public read must open and close a new authority scope"); assert.equal(publications, 0);
    const internals = f.service as unknown as { registered(id: string): unknown; prepareReview(run: unknown, supplied: unknown): Promise<unknown> };
    await assert.rejects(internals.prepareReview(internals.registered(f.runId), { ledger: null, saved: null, alreadyReady: null }), /original current Review read preparation/);
    rejectClosing = true; roots = 0; const held = await f.service.snapshot(f.runId);
    assert.equal(roots, 1); assert.equal(held.status, "needs_reconciliation"); assert.equal(held.acceptedBy, null); assert.equal(held.verificationOutcome, null);
    assert.equal(publications, 0); assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), before);
  } finally { authority.withConnectedReplay = replay; reviews.withResultSource = publication; }
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "passed", { retainFailure: true }));

test("V2 stable snapshot eligibility cannot be borrowed by an internal source fallback", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "overlap-source-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const expected = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const before = await readFile(join(f.config.outputDir, "run.jsonl"));
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), scopes = new AsyncLocalStorage<boolean>();
  const internals = f.service as unknown as { ensureReview: (...args: unknown[]) => Promise<unknown> };
  const ensureReview = internals.ensureReview.bind(f.service);
  let release!: () => void, reached!: () => void, roots = 0, ensures = 0;
  const gate = new Promise<void>(resolve => { release = resolve; }), paused = new Promise<void>(resolve => { reached = resolve; });
  authority.withConnectedReplay = async (config, operation) => {
    const root = !scopes.getStore(), index = root ? ++roots : 0;
    const result = await scopes.run(true, () => replay(config, operation));
    if (index === 1) { reached(); await gate; }
    return result;
  };
  let reading: Promise<unknown> | undefined;
  try {
    reading = f.service.snapshot(f.runId); await paused;
    internals.ensureReview = (...args) => {
      assert.equal(scopes.getStore(), undefined, "source fallback synchronization remains outside readonly");
      if (++ensures === 1) return Promise.reject(Error("fixture one-shot Review synchronization failure"));
      return ensureReview(...args);
    };
    const source = await f.service.resultSource(f.runId);
    assert.equal(source?.core.status, "ready_for_review"); assert.equal(ensures, 2);
    assert.equal(roots, 3, "one paused public root plus two independent internal fallback roots");
    release(); assert.deepEqual(await reading, expected);
    assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), before);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { release(); await reading?.catch(() => {}); internals.ensureReview = ensureReview; authority.withConnectedReplay = replay; }
}, "passed", { retainFailure: true }));

for (const invalidation of ["pending Review", "another reader"] as const) {
  test(`V2 stable snapshot discards its speculative view after late ${invalidation}`, async () => fixture(async f => {
    const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "late-snapshot-review"), writableRoots: [], cases: [] });
    await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
    const expected = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
    const journal = join(f.config.outputDir, "run.jsonl"), before = await readFile(journal);
    const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), scopes = new AsyncLocalStorage<boolean>();
    const internals = f.service as unknown as { ensureReview: (...args: unknown[]) => Promise<unknown>;
      reviewOperations: Map<string, Promise<unknown>>; manifests: Map<string, unknown> };
    const ensureReview = internals.ensureReview.bind(f.service);
    let releaseFirst!: () => void, releaseSecond!: () => void, reachedFirst!: () => void, reachedSecond!: () => void, settlePending!: (value: unknown) => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; }), secondGate = new Promise<void>(resolve => { releaseSecond = resolve; });
    const firstReached = new Promise<void>(resolve => { reachedFirst = resolve; }), secondReached = new Promise<void>(resolve => { reachedSecond = resolve; });
    const pending = new Promise<unknown>(resolve => { settlePending = resolve; });
    let roots = 0, ensures = 0, finished = false;
    const reads: Array<Promise<unknown>> = [];
    authority.withConnectedReplay = async (config, operation) => {
      const root = !scopes.getStore(), index = root ? ++roots : 0;
      const result = await scopes.run(true, () => replay(config, operation));
      if (index === 1) {
        assert.ok(result && typeof result === "object" && "view" in result, "the first read reached the speculative completed view");
        reachedFirst(); await firstGate;
      } else if (index === 2 && invalidation === "another reader") { reachedSecond(); await secondGate; }
      return result;
    };
    internals.ensureReview = (...args) => {
      assert.equal(scopes.getStore(), undefined, "late invalidation must fall back outside readonly before Review synchronization");
      ensures++; return ensureReview(...args);
    };
    try {
      const first = f.service.snapshot(f.runId).then(view => { finished = true; return view; }); reads.push(first);
      await firstReached;
      if (invalidation === "pending Review") {
        internals.reviewOperations.set(f.runId, pending);
        releaseFirst(); await eventually(async () => ensures, count => count === 1);
        assert.equal(finished, false, "an admitted pending Review must settle before a view can return");
        settlePending(internals.manifests.get(f.runId));
        assert.deepEqual(await first, expected); assert.equal(roots, 2, "pending synchronization is followed by an independent fresh projection");
      } else {
        const second = f.service.snapshot(f.runId); reads.push(second); await secondReached;
        releaseFirst(); assert.deepEqual(await first, expected);
        assert.ok(ensures > 0); assert.equal(roots, 3, "the late reader keeps the prepared hint but requires an independent final projection");
        releaseSecond(); assert.deepEqual(await second, expected);
      }
      assert.deepEqual(await readFile(journal), before);
      assert.equal(f.trace.filter(value => value === "launch").length, 1);
    } finally {
      releaseFirst(); releaseSecond(); settlePending(internals.manifests.get(f.runId));
      await Promise.allSettled(reads);
      internals.reviewOperations.delete(f.runId); internals.ensureReview = ensureReview; authority.withConnectedReplay = replay;
    }
  }, "passed", { retainFailure: true }));
}

test("V2 snapshot read discards prepared ready hints when review bindings change after closing", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "rebound-snapshot-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const expected = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const scopes = new AsyncLocalStorage<boolean>(), authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), publication = reviews.withResultSource.bind(reviews);
  const before = await readFile(join(f.config.outputDir, "run.jsonl")); let rebound = false, roots = 0, publications = 0;
  authority.withConnectedReplay = async (config, operation) => {
    const root = !scopes.getStore(); if (root) roots++;
    const value = await scopes.run(true, () => replay(config, operation));
    if (root && !rebound) { rebound = true; reviews.bindCurrentCheck(expected.reviewId!, async () => { throw Error("substituted read binding"); }); }
    return value;
  };
  reviews.withResultSource = async operation => { assert.equal(scopes.getStore(), undefined); publications++; return publication(operation); };
  try {
    const actual = await f.service.snapshot(f.runId); assert.deepEqual(actual, expected);
    assert.equal(roots, 3, "rebind reopens preparation before final projection"); assert.equal(publications, 1);
    assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), before);
  } finally { authority.withConnectedReplay = replay; reviews.withResultSource = publication; }
}, "passed", { retainFailure: true }));

test("V2 snapshot read joins an existing review operation without replaying publication for six readers", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "parallel-snapshot-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const expected = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const internals = f.service as unknown as { prepareReview(...args: unknown[]): Promise<unknown> }, prepare = internals.prepareReview.bind(f.service);
  const scopes = new AsyncLocalStorage<boolean>(), authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), publication = reviews.withResultSource.bind(reviews);
  let release!: () => void, roots = 0, closed = 0, preparations = 0, publications = 0;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  authority.withConnectedReplay = async (config, operation) => {
    const root = !scopes.getStore(); if (root) roots++;
    const value = await scopes.run(true, () => replay(config, operation)); if (root) closed++; return value;
  };
  internals.prepareReview = async (...args) => { preparations++; await waiting; return prepare(...args); };
  reviews.withResultSource = async operation => { assert.equal(scopes.getStore(), undefined); publications++; return publication(operation); };
  try {
    const views = Promise.all(Array.from({ length: 6 }, () => f.service.snapshot(f.runId)));
    await eventually(async () => closed, value => value === 6); await new Promise(resolve => setImmediate(resolve)); release();
    for (const view of await views) assert.deepEqual(view, expected);
    assert.equal(preparations, 1); assert.equal(roots, 13); assert.equal(publications, 0);
  } finally { release(); internals.prepareReview = prepare; authority.withConnectedReplay = replay; reviews.withResultSource = publication; }
}, "passed", { retainFailure: true }));

test("V2 snapshot read finishes admitted preparation before service close returns", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "closing-preparation-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const expected = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  reviews.bindCurrentCheck(expected.reviewId!, async () => { throw Error("rebound before admitted read"); });
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), publication = reviews.withResultSource.bind(reviews);
  const scopes = new AsyncLocalStorage<boolean>(); let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), reached = new Promise<void>(resolve => { entered = resolve; });
  let paused = false, closeReturned = false, publications = 0;
  authority.withConnectedReplay = async (config, operation) => {
    const root = !scopes.getStore(), value = await scopes.run(true, () => replay(config, operation));
    if (root && !paused) { paused = true; entered(); await gate; }
    return value;
  };
  reviews.withResultSource = async operation => { assert.equal(closeReturned, false); publications++; return publication(operation); };
  try {
    const reading = f.service.snapshot(f.runId); await reached;
    const closing = f.service.close().then(() => { closeReturned = true; });
    await new Promise(resolve => setImmediate(resolve)); assert.equal(closeReturned, false, "close waits for admitted readonly preparation and publication");
    release(); assert.deepEqual(await reading, expected); await closing;
    assert.equal(publications, 1); assert.equal(closeReturned, true);
    assert.deepEqual(await f.service.snapshot(f.runId), expected, "closed service keeps a pure saved-result read");
    await new Promise(resolve => setImmediate(resolve)); assert.equal(publications, 1);
  } finally { release(); authority.withConnectedReplay = replay; reviews.withResultSource = publication; }
}, "passed", { retainFailure: true }));

test("V2 completed Task view discards acceptance when its closing readonly authority fails", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "closing-view-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const artifact = await reviews.snapshot(done.reviewId!);
  await reviews.accept(artifact.id, artifact.artifactSha256, randomUUID());
  const accepted = await f.service.snapshot(f.runId); assert.equal(accepted.status, "accepted"); assert.ok(accepted.acceptedBy);
  const before = await readFile(join(f.config.outputDir, "run.jsonl"));
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), scopes = new AsyncLocalStorage<boolean>();
  let rejected = false;
  authority.withConnectedReplay = async (config, operation) => {
    const nested = scopes.getStore();
    const result = await scopes.run(true, () => replay(config, operation));
    // Fail only the completed view's closing boundary, after nested Task and
    // current Review checks returned an apparently valid acceptance.
    const view = result && typeof result === "object" && "view" in result ? result.view : result;
    if (!nested && view && typeof view === "object" && "executionSchema" in view) {
      rejected = true; throw Error("original approval changed at closing boundary");
    }
    return result;
  };
  try {
    const held = await f.service.snapshot(f.runId);
    assert.equal(rejected, true); assert.equal(held.status, "needs_reconciliation");
    assert.equal(held.acceptedBy, null); assert.equal(held.verificationOutcome, null); assert.equal(held.canStart, false);
    assert.deepEqual(await readFile(join(f.config.outputDir, "run.jsonl")), before);
  } finally { authority.withConnectedReplay = replay; }
  assert.equal((await f.service.snapshot(f.runId)).status, "accepted");
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "passed", { fixedCommandTimeoutMs: 5_000, retainFailure: true }));

test("V2 unchanged installed review authenticates decisions in one read and performs no publication", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "unchanged-review"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const artifact = await reviews.snapshot(done.reviewId!);
  await reviews.accept(artifact.id, artifact.artifactSha256, randomUUID());
  await reviews.revoke(artifact.id, artifact.artifactSha256, randomUUID(), "Preserve the original withdrawal during readonly display");
  const journal = join(f.config.outputDir, "run.jsonl"), before = await readFile(journal), scopes = new AsyncLocalStorage<boolean>();
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority);
  const publication = reviews.withResultSource.bind(reviews), receipt = reviews.receipt.bind(reviews);
  const durable = await reviews.readState(artifact.id);
  let rootReads = 0, publications = 0, decisionReads = 0, readyReads = 0, rejectClosing = false;
  authority.withConnectedReplay = async (config, operation) => {
    if (!scopes.getStore()) rootReads++;
    const result = await scopes.run(true, () => replay(config, operation));
    if (result && typeof result === "object" && "alreadyReady" in result && result.alreadyReady) {
      readyReads++;
      if (rejectClosing) throw Error("original authority changed before readonly preparation closed");
    }
    return result;
  };
  reviews.withResultSource = async operation => {
    assert.equal(scopes.getStore(), undefined, "publication must stay outside readonly authority");
    publications++; return publication(operation);
  };
  reviews.receipt = async ref => {
    if (ref === durable.acceptance!.approvalRef || ref === durable.revoked!.reasonRef) {
      decisionReads++; assert.equal(scopes.getStore(), true, "historical decisions are freshly authenticated within this read");
    }
    return receipt(ref);
  };
  try {
    const source = await f.service.resultSource(f.runId);
    assert.equal(source?.core.status, "review_revoked"); assert.equal(source?.core.acceptedBy, null);
    assert.equal(rootReads, 2, "preparation and result projection each retain their own closing authority");
    assert.equal(readyReads, 1); assert.equal(publications, 0); assert.ok(decisionReads >= 2);
    assert.deepEqual(await readFile(journal), before, "reading an already synchronized review cannot append history");
    rejectClosing = true;
    const held = await f.service.snapshot(f.runId);
    assert.equal(held.status, "needs_reconciliation"); assert.equal(held.acceptedBy, null); assert.equal(held.verificationOutcome, null);
    assert.deepEqual(await readFile(journal), before);
    assert.equal(publications, 0);
  } finally { authority.withConnectedReplay = replay; reviews.withResultSource = publication; reviews.receipt = receipt; }
  assert.equal((await f.service.snapshot(f.runId)).status, "review_revoked");
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}, "passed", { fixedCommandTimeoutMs: 5_000, retainFailure: true }));

// Keep the fixture's authority intentionally synthetic: the real signed
// planner/approval vertical is covered by versionedTaskAuthority tests. These
// tests exercise actual scheduler, runner, and owner behavior through the
// service participant boundary.

for (const storageKind of ["controlled", "native"] as const) test(`V2 public Task read waits for its admitted revision notice without joining internal source reads (${storageKind})`, {
  skip:storageKind==="native"&&process.platform!=="win32",timeout:120_000}, async () => fixture(async f => {
  const reviews = await LocalReviewService.open({storageRoot:join(f.root,"human-reviews"),writableRoots:[],cases:[]});
  const sourceScope = new AsyncLocalStorage<boolean>(), storageRoot=join(f.root,"notice-storage");
  await mkdir(storageRoot);
  reviews.bindResultSourceStorage({root:f.root,turnRoot:join(f.root,"fixture-turns"),schedulerPath:f.config.schedulerPath},
    operation => storageKind==="native"?withMasterStorageGuard(storageRoot,operation):sourceScope.run(true,operation));
  await f.service.connectReviews(reviews);
  await f.service.start(f.runId,f.configSha256,randomUUID(),{kind:"browser"});
  await eventually(()=>f.service.snapshot(f.runId),view=>!view.live&&Boolean(view.reviewId),60_000);
  await f.service.close();
  const revision=await revisionFixture(f,reviews);
  const local=await LocalTaskService.open({stateRoot:f.serviceRoot,schedulerPath:f.config.schedulerPath,runs:[]},undefined,
    {versionedTasks:{...f.participant,reviews,revisionReader:revision.reader}});
  let releaseNotice=()=>{}, pendingRead:Promise<unknown>|null=null;
  try {
    await local.registerVersionedRun(f.config);await local.connectReviews(reviews);await local.resultNotifications();
    const published=await revision.publish(1), versioned=(local as any).versioned as VersionedTaskService;
    const store=(local as any).resultStore, publish=store.publish.bind(store);
    let enteredResolve=()=>{}, noticeHolding=false, freshChecks=0, blockedReads=0;
    const entered=new Promise<void>(accept=>{enteredResolve=accept});
    const gate=new Promise<void>(accept=>{releaseNotice=accept});
    // The controlled case rejects competing reads immediately; the Windows
    // case uses the unchanged native guard for >30s. Planner authority remains
    // this fixture's mock; neither case substitutes for a full ordinary journey.
    const replay=f.participant.authority.withConnectedReplay.bind(f.participant.authority);
    f.participant.authority.withConnectedReplay=async (...args:Parameters<typeof replay>)=>{
      if(storageKind==="native")try{return await withMasterStorageGuard(storageRoot,()=>replay(...args),{createIfMissing:false});}
        catch(error){blockedReads++;throw error;}
      if(noticeHolding&&!sourceScope.getStore()){blockedReads++;throw Error("fixture planner source storage busy");}
      return replay(...args);
    };
    store.publish=(notice:unknown,facts:{resultRevision:number},fresh:()=>Promise<boolean>)=>publish(notice,facts,async()=>{
      if(facts.resultRevision===1){noticeHolding=true;enteredResolve();await gate;}
      freshChecks++;return fresh();
    });
    const notify=(local as any).publishResult.bind(local);
    (local as any).publishResult=async(id:string)=>{try{return await notify(id);}finally{noticeHolding=false;}};
    await versioned.acknowledgeResultRevision(f.runId,published.value.verificationRef);
    await entered;
    const taskBefore=await readFile(join(f.config.outputDir,"run.jsonl")),schedulerBefore=await readFile(f.config.schedulerPath),
      launches=f.trace.filter(value=>value==="launch").length,verifies=f.trace.filter(value=>value==="verify").length;
    let readFinished=false;
    const read=local.snapshot(f.runId).then(view=>{readFinished=true;return view;});pendingRead=read;
    await new Promise(resolve=>setTimeout(resolve,storageKind==="native"?31_250:75));
    assert.equal(readFinished,false,"public projection must wait outside the notice's storage scope");
    assert.equal(blockedReads,0,"the public read must not turn a known pending notice into reconciliation");
    releaseNotice();const view=await read;
    assert.equal(view.status,"ready_for_review");assert.equal(view.resultRevisionCount,1);
    assert.equal(view.acceptedBy,null);
    const review=await reviews.snapshot(view.reviewId!,{includeRelations:false});
    assert.equal(review.artifactSha256,published.value.payload.artifactRef.slice(-64));
    assert.equal(review.canAccept,true);
    assert.equal(freshChecks,1,"the fresh internal source read must finish without self-wait");
    const notices=(await local.resultNotificationSnapshot()).filter(notice=>notice.update?.resultRevision===1);
    assert.equal(notices.length,1);assert.equal(notices[0]!.update?.artifactSha256,review.artifactSha256);
    assert.deepEqual(await readFile(join(f.config.outputDir,"run.jsonl")),taskBefore);
    assert.deepEqual(await readFile(f.config.schedulerPath),schedulerBefore);
    assert.equal(f.trace.filter(value=>value==="launch").length,launches);
    assert.equal(f.trace.filter(value=>value==="verify").length,verifies);
    f.participant.authority.withConnectedReplay=async()=>{throw Error("fixture unrelated authority unavailable");};
    const held=await local.snapshot(f.runId);
    assert.equal(held.status,"needs_reconciliation");assert.ok(held.error);
    assert.equal(held.verificationOutcome,null);assert.equal(held.acceptedBy,null);
    assert.deepEqual(await readFile(join(f.config.outputDir,"run.jsonl")),taskBefore);
  }finally{releaseNotice();await pendingRead?.catch(()=>{});await local.close();}
},"passed",{retainFailure:true}));


test("Review read bundle closing failure keeps the old registration and retries without publication writes", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  await f.service.close();
  const r = await revisionFixture(f, reviews), one = await r.publish(1);
  const paths = [join(f.config.outputDir, "run.jsonl"), r.original.review.ledgerPath, f.config.schedulerPath,
    join(f.config.outputDir, "review-manifest.json")];
  const before = await Promise.all(paths.map(path => readFile(path)));
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority);
  const scopes = new AsyncLocalStorage<boolean>(), register = reviews.registerPinnedRevision.bind(reviews);
  let rejectClosing = true, rejected = 0, registrations = 0;
  authority.withConnectedReplay = async (config, read) => {
    const nested = scopes.getStore();
    const result = await scopes.run(true, () => replay(config, read));
    if (!nested && rejectClosing && result && typeof result === "object" && "manifest" in result && "revision" in result) {
      rejected++; throw Error("Review source changed at bundle closing");
    }
    return result;
  };
  reviews.registerPinnedRevision = async (...args) => {
    assert.notEqual(scopes.getStore(), true, "Review registration entered the readonly bundle");
    registrations++; return register(...args);
  };
  try {
    const service = await r.open(reviews), held = await service.snapshot(f.runId);
    assert.ok(rejected > 0); assert.equal(registrations, 0);
    assert.equal(held.status, "needs_reconciliation"); assert.equal(held.acceptedBy, null);
    assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
    rejectClosing = false;
    const current = await service.snapshot(f.runId);
    assert.equal(current.status, "ready_for_review"); assert.equal(current.resultRevisionCount, 1);
    assert.equal(current.acceptedBy, null); assert.equal(registrations, 1);
    const review = await reviews.snapshot(current.reviewId!);
    assert.equal(review.artifactSha256, one.value.manifest.review.verifiedArtifactSha256);
    assert.equal(review.status, "awaiting_review");
    assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { authority.withConnectedReplay = replay; reviews.registerPinnedRevision = register; }
}));

test("Review current read closing failure prevents signing acceptance and leaves ledgers exact", async () => fixture(async f => {
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "human-reviews"), writableRoots: [], cases: [] });
  await f.service.connectReviews(reviews); await f.service.start(f.runId, f.configSha256, randomUUID(), { kind: "browser" });
  const done = await eventually(() => f.service.snapshot(f.runId), view => !view.live && !view.completionPending && Boolean(view.reviewId), 60_000);
  const artifact = await reviews.snapshot(done.reviewId!), manifest = JSON.parse(await readFile(join(f.config.outputDir, "review-manifest.json"), "utf8"));
  const paths = [join(f.config.outputDir, "run.jsonl"), manifest.review.ledgerPath, f.config.schedulerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  const proofs = await HumanReviewProofStore.openExisting(join(f.root, "human-reviews"));
  const authority = f.participant.authority, replay = authority.withConnectedReplay.bind(authority), scopes = new AsyncLocalStorage<boolean>();
  let rejectClosing = true, rejected = 0;
  authority.withConnectedReplay = async (config, read) => {
    const nested = scopes.getStore(), result = await scopes.run(true, () => replay(config, read));
    if (!nested && rejectClosing && result === undefined) { rejected++; throw Error("Review current source changed at closing"); }
    return result;
  };
  const requestId = randomUUID();
  try {
    await assert.rejects(reviews.accept(artifact.id, artifact.artifactSha256, requestId), /current source changed at closing/);
    assert.ok(rejected > 0); assert.equal((await reviews.readState(artifact.id)).acceptance, null);
    assert.equal(await proofs.read(requestId), null);
    assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
    rejectClosing = false;
    await reviews.accept(artifact.id, artifact.artifactSha256, requestId);
    assert.equal((await f.service.snapshot(f.runId)).acceptedBy, `user:http-review:${requestId}`);
    assert.equal(f.trace.filter(value => value === "launch").length, 1);
  } finally { authority.withConnectedReplay = replay; }
}));

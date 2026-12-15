import { VersionedTaskService } from "../src/server/orchestration/versionedTaskService.ts";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { access, appendFile, link, mkdir, mkdtemp, readFile, rm, unlink, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { canonicalTaskBindingJson, createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { FileScheduler, versionedTaskRevisionWork, versionedTaskScheduledWork, versionedTaskSchedulerEvent, schedulerCapacityUsage } from "../src/server/orchestration/scheduler.ts";
import { taskExecutionConfigSha256, type VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import { runVersionedTask, readVersionedTask, openVersionedTaskLedger, type VersionedTaskRunnerOptions } from "../src/server/orchestration/versionedTaskRunner.ts";
import { versionedTaskEvent, type VersionedContractRef, type VersionedTaskSnapshot } from "../src/server/orchestration/versionedTaskLedger.ts";
import type { ProcessTreeIdentity, ProcessTreeReceipt } from "../src/server/master/windowsProcessTree.ts";
import type { CodexTurnObservation } from "../src/server/master/appServerClient.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../src/server/orchestration/taskExecutionPolicy.ts";
import { captureVersionedGitResult, captureVersionedTaskReview, versionedTaskReviewContent, type VersionedTaskReviewManifest } from "../src/server/orchestration/versionedTaskReview.ts";
import { versionedTaskRevisionReader, parseVersionedTaskRevisionPayload, type VersionedTaskRevisionPayload, type VersionedTaskRevisionReader } from "../src/server/orchestration/versionedTaskRevision.ts";
import { LocalReviewService, ReviewDecisionBusyError } from "../src/server/orchestration/reviewService.ts";
import { FileReviewChain } from "../src/server/orchestration/reviewChain.ts";
import { versionedTaskRevisionValidator } from "../src/server/orchestration/versionedTaskRevisionValidation.ts";
import { inspectLocalTaskRevisionExecutionOwner } from "../src/server/orchestration/taskExecutionOwner.ts";
import { versionedTaskRevisionPublisher } from "../src/server/orchestration/versionedTaskRevisionPublisher.ts";
import { revisionCommitId, revisionCandidateAbandonId, revisionPublicationRepairId } from "../src/server/orchestration/versionedTaskRevisionIdentity.ts";
import { parseProviderInvocation, parseProviderThreadObservation, assertLegacyProviderInvocationEvidence, legacyProviderInvocationDispatch } from "../src/server/orchestration/providerInvocation.ts";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const at = new Date().toISOString();
async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "negi-task-runner-v2-"));
  try { await run(await setup(root)); } finally { await rm(root, { recursive: true, force: true }); }
}
async function setup(root: string) {
  const checkout = join(root, "checkout"), vault = join(root, "vault");
  await mkdir(checkout); await mkdir(vault);
  const git=(args:string[])=>execFileSync("git",args,{cwd:checkout,windowsHide:true,encoding:"utf8"}).trim();
  git(["init","--quiet"]);await writeFile(join(checkout,".gitignore"),".env\ndist/\n");git(["add",".gitignore"]);
  git(["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--quiet","-m","base"]);
  const baseSha=git(["rev-parse","HEAD"]);
  const proofs = await HumanReviewProofStore.open(join(root, "proofs")), rawAccount = "private-account-id";
  const accountProofs = await HumanReviewProofStore.open(join(root,"setup-profile-approvals"));
  const accountRef = await accountProofs.accountReference("openai", rawAccount), model = "future-provider-model", effort = "future-effort";
  const models = [{ model, efforts: [effort], inputModalities: ["text"] }], catalog = savedSetupCodexCatalog(models, at, accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "shared", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef, model, effort, requiredInputModalities: ["text"] }, [catalog]);
  const profile = registry.profiles[0];
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, { scope: { kind: "global" }, role,
    profileId: profile.id, profileVersion: 1, profileHash: profile.hash }, ["project"]);
  const roles = { coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "project" }) };
  const snapshot = join(root, "snapshot.md"), contextPath = join(root, "context.txt"), planFile = join(root, "plan.md");
  const snapshotBytes = "fixed contract", context = "fixed context", planText = "approved plan";
  await writeFile(snapshot, snapshotBytes); await writeFile(contextPath, context); await writeFile(planFile, planText);
  const binding = createFinalizedRunBinding({ runId: "v2-run", projectId: "project", taskClass: "code",
    permissionPolicy: CODE_TASK_PERMISSION_POLICY, configuration: { version: 1, hash: "c".repeat(64) }, roles,
    contractSha256: hash(snapshotBytes), contextSha256: hash(context), baseSha,
    planner: { masterId: "master", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
      workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: "1".repeat(64), turnRequestSha256: "2".repeat(64), profileHash: profile.hash } });
  const config: VersionedTaskExecutionConfig = { schema: "negi-task-execution/2", runId: binding.runId, checkout, vault, snapshot,
    outputDir: join(root, "output"), schedulerPath: join(root, "scheduler.jsonl"), binding,
    adapterLaunch: { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, executable: process.execPath },
    contextPack: { path: contextPath, sha256: hash(context) }, verification: [{ requirement: "fixed-check", program: process.execPath, args: ["--version"], timeoutMs: 1000 }],
    resources: ["source"], approvedPlan: { proofDirectory: proofs.root, requestId: "00000000-0000-4000-8000-000000000002" } };
  const contract: VersionedContractRef = { vaultId: "NT-V2", version: 1, sha256: binding.contractSha256, project: binding.projectId,
    taskClass: "code", objective: "bounded change", acceptance: ["fixed checks and human review"], baseSha: binding.baseSha,
    contextPack: config.contextPack, approvedPlan: { approvalRef: "user:http-task-plan:fixed", threadId: binding.planner.threadId,
      turnId: binding.planner.turnId, callId: binding.planner.callId }, scope: { in: ["feature"], out: ["other"], allowedPaths: ["src"] },
    verification: ["fixed-check"], limits: { maxAttempts: 1, timeLimitMinutes: 1 } };
  // Vault source hash and canonical exported snapshot bytes are distinct pins.
  await writeFile(snapshot, JSON.stringify({ schema: "negi-task-contract/2", contract }) + "\n");
  const scheduler = new FileScheduler(config.schedulerPath, { versionedTasks: true });
  await scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0, roleLimits: { workers: 1, planners: 1 } } });
  const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid, supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
  const receipt: ProcessTreeReceipt = { ...tree, activeProcesses: 0, rootCode: 0, at };
  const trace: string[] = [];
  const terminal = async (): Promise<CodexTurnObservation> => ({ turnId: "turn-1", status: "completed", finalText: "implemented changes",
    contextInputTokens: null, contextWindow: null,
    lastUsage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 2, reasoningOutputTokens: 1 } });
  const client = {
    initialize: async () => { trace.push("initialize"); }, discoverModels: async () => models,
    readChatgptAccountReference: async (fn: (id: string) => Promise<string>) => fn(rawAccount),
    startThread: async (args: unknown) => { trace.push("thread"); assert.equal((args as { model: string }).model, model);
      return { threadId: "thread-1", requestedModel: model, resolvedModel: model, modelProvider: "openai", rerouted: false, observedEffort: effort }; },
    startTurn: async (text: string, requestedEffort: string | null) => { trace.push("turn"); assert.equal(requestedEffort, effort); assert.match(text, /approved plan/);
      await mkdir(join(checkout, "src"), { recursive: true }); await writeFile(join(checkout, "src", "result.txt"), "Task changes"); return "turn-1"; },
    waitForTurn: terminal,
    waitForTurnOperations: terminal,
  };
  const options: VersionedTaskRunnerOptions = { versionedTasks: true, config, contract, configSha256: taskExecutionConfigSha256(config, hash(await readFile(snapshot))),
    plan: { text: planText, outputRef: `${planFile}#sha256=${hash(planText)}` }, scheduler, proofs, turnTimeoutMs: 20_000,
    // Fixture authority only. Real signed origin authority is deliberately absent from production startup.
    verifyBinding: async ({ event }) => event.taskBinding.bindingHash === binding.hash,
    admit: async operation => operation(),
    admitExecution: async operation => operation(),
    accountReference: (providerId,id)=>accountProofs.accountReference(providerId,id),
    launch: async () => {
      trace.push("launch");
      const events = (await readFile(join(config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
      assert.equal(events.at(-1).action.type, "dispatch_intent");
      assert.equal((await scheduler.read()).state?.entries[0].status, "running");
      return { client, pid: tree.rootPid, treeIdentity: tree, stop: async () => { trace.push("stop"); return { code: 0, signal: null, error: null, stderrBytes: 0, treeReceipt: receipt }; } };
    },
    verify: async owner => {
      trace.push("verify"); assert.equal(trace.at(-2), "stop"); await owner.assertProcessesEnded();
      assert.equal((await scheduler.read()).state?.entries[0].status, "running");
      const bytes = JSON.stringify({ runId: config.runId, baseSha: binding.baseSha, baseMatches: true, changedPaths: ["src/result.txt"],
        outsideScope: [], requiredVerification: contract.verification, stoppedDuringVerification: false, mechanicalChecksPassed: true, humanAcceptance: null,
        checks: [...config.verification.map(({ requirement, program, args }) => ({ requirement, program, args, passed: true })),
          { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }] });
      const file = join(config.outputDir, "verification.json"); await writeFile(file, bytes);
      return { outcome: "passed", evidenceRef: `${file}#sha256=${hash(bytes)}` };
    },
  };
  return { root, options, client, trace, rawAccount, models, contract, config, scheduler, proofs };
}
test("current execution admission holds before preparation and provider launch while original reads stay available", async () => fixture(async f => {
  let currentChecks = 0;
  f.options.admitExecution = async () => { currentChecks++; throw Error("selected Knowledge revoked"); };
  await assert.rejects(runVersionedTask(f.options), /selected Knowledge revoked/);
  assert.equal(currentChecks, 1); assert.equal(f.trace.includes("launch"), false);
  await assert.rejects(access(join(f.config.outputDir, "run.jsonl")), { code: "ENOENT" });
  assert.equal((await readVersionedTask(f.options)).state, null);
  assert.equal(currentChecks, 1, "historical read does not call current execution admission");
}));

test("missing current execution admission cannot fall back to historical admission", async () => fixture(async f => {
  const options = { ...f.options, admitExecution: undefined as never };
  await assert.rejects(runVersionedTask(options), /current execution admission/);
  assert.deepEqual(f.trace, []); assert.equal((await f.scheduler.read()).state?.entries.length, 0);
  assert.equal((await readVersionedTask(options)).state, null);
}));

test("closing execution rejection after launch retains its handle and confirms stop without provider IO", async () => fixture(async f => {
  let checks = 0;
  f.options.admitExecution = async operation => {
    const result = await operation();
    if (++checks === 3) throw Error("selected Knowledge revoked after contained launch");
    return result;
  };
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
  assert.deepEqual(f.trace, ["launch", "stop"]);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
  await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
  const children = await readFile(join(f.config.outputDir, "execution-children.jsonl"), "utf8");
  assert.deepEqual(children.trim().split("\n").map(line => JSON.parse(line).kind), ["launch", "started", "exited"]);
  assert.equal((await readVersionedTask(f.options)).state?.status, "blocked");
}));

test("execution rejection after preparation settles proven no-launch failure without leaving a slot or guard", async () => fixture(async f => {
  let checks = 0;
  f.options.admitExecution = async operation => {
    if (++checks === 3) throw Error("selected Knowledge revoked before contained launch");
    return operation();
  };
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
  assert.deepEqual(f.trace, []); assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
  await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
  await assert.rejects(access(join(f.config.outputDir, "execution-children.jsonl")), { code: "ENOENT" });
  assert.equal((await readVersionedTask(f.options)).state?.status, "blocked");
  await assert.rejects(runVersionedTask(f.options), /automatic retry/);
}));

async function localRevision(f: Awaited<ReturnType<typeof setup>>, previous?: { state: VersionedTaskSnapshot; manifest: VersionedTaskReviewManifest;
  reviews: LocalReviewService; reader: VersionedTaskRevisionReader; payload: VersionedTaskRevisionPayload; journalRef: string; verificationRef: string }) {
  const state = previous?.state ?? await runVersionedTask(f.options), title = "Revision reader fixture", revision = (previous?.payload.revision ?? 0) + 1;
  const manifest = previous?.manifest ?? await captureVersionedTaskReview(f.config, f.options.configSha256, title, state, f.proofs);
  const fromArtifactRef = previous?.payload.artifactRef ?? manifest.artifactRef;
  const humanRoot = join(f.root, "human-reviews"), reviews = previous?.reviews ?? await LocalReviewService.open({ storageRoot: humanRoot, writableRoots: [], cases: [] });
  if (!previous) await reviews.registerPinnedResult(manifest.review, f.config.runId, manifest.artifactRef.slice(0, manifest.artifactRef.lastIndexOf("#sha256=")));
  await reviews.feedback(manifest.review.id, { artifactSha256: fromArtifactRef.slice(-64), requestId: randomUUID(),
    text: "Please correct this same result", kind: "correction", scope: "current_task" });
  const source = await reviews.feedbackSource(manifest.review.id), humanProofs = await HumanReviewProofStore.openExisting(humanRoot);
  const save = async (name: string, bytes: string) => { const path = join(f.config.outputDir, name);
    await writeFile(path, bytes, { flag: "wx" }); return `${path}#sha256=${hash(bytes)}`; };
  const work = versionedTaskScheduledWork(f.config, f.options.configSha256), validation = versionedTaskRevisionWork(work, revision), claimKey = `local-revision-claim-${revision}`;
  const scheduler = previous ? new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: previous.reader.verifyScheduler }) : f.scheduler;
  await scheduler.append(versionedTaskSchedulerEvent(validation, `revision-submit-${revision}`, at, { type: "submit", work: validation }));
  await scheduler.claim(validation.id, claimKey);
  await writeFile(join(f.config.checkout, "src", "result.txt"), `Corrected Task changes ${revision}`);
  const result = await captureVersionedGitResult(f.config.checkout), resultRef = await save(`verified-git-result-r${revision}.json`, JSON.stringify(result) + "\n");
  const checks = { ...JSON.parse(await readFile(join(f.config.outputDir, "verification.json"), "utf8")), resultSha256: resultRef.slice(-64),
    validationWorkId: validation.id, validationClaimKey: claimKey, modelTurnStarted: false };
  const evidenceBytes = JSON.stringify(checks) + "\n", evidenceRef = await save(`verification-r${revision}.json`, evidenceBytes);
  const artifactRef = await save(`review-result-r${revision}.md`, versionedTaskReviewContent(f.config, title, state, result, Buffer.from(evidenceBytes)));
  const prefix = (await new FileReviewChain(manifest.review.ledgerPath).read()).events;
  const prefixRef = await save(`review-prefix-r${revision}.json`, JSON.stringify({ schema: "negi-task-review-prefix/2", events: prefix }) + "\n");
  const payload: VersionedTaskRevisionPayload = { schema: "negi-task-revision-payload/2", mode: "local_adoption", runId: f.config.runId,
    configSha256: f.options.configSha256, bindingHash: f.config.binding.hash, revision,
    originalManifestRef: `${join(f.config.outputDir, "review-manifest.json")}#sha256=${hash(await readFile(join(f.config.outputDir, "review-manifest.json")))}`,
    fromRevisionRef: previous?.journalRef ?? null, fromArtifactRef, fromEvidenceRef: previous?.verificationRef ?? state.verification!.evidenceRef,
    pin: { profileHash: f.config.binding.roles.implementer.profile.hash, accountRef: f.config.binding.roles.implementer.profile.accountRef,
      permissionPolicySha256: f.config.binding.permissionPolicy.sha256, baseSha: f.config.binding.baseSha },
    feedback: { prefixRef, sha256: source.feedbackSha256, ids: source.feedback.filter(entry => entry.targetSha256 === fromArtifactRef.slice(-64) &&
      entry.kind === "correction" && entry.scope === "current_task").map(entry => entry.id).sort() }, resultRef, evidenceRef, artifactRef,
    validation: { workId: validation.id, claimKey } };
  const payloadRef = await save(`revision-payload-r${revision}.json`, JSON.stringify(payload) + "\n"), human = await humanProofs.create({ id: randomUUID(),
    action: "revision-adopt", caseId: manifest.review.id, runId: f.config.runId, artifactSha256: fromArtifactRef.slice(-64),
    verificationRef: payload.fromEvidenceRef, data: { payloadRef } });
  const adoption = await f.proofs.createTaskResultRevisionReceipt({ runId: f.config.runId, configSha256: f.options.configSha256,
    bindingHash: f.config.binding.hash, revision, action: "adoption", data: { payloadRef, authorityRef: `user:http-review:${human.id}` } });
  const journalRef = await save(`revision-journal-r${revision}.json`, JSON.stringify({ schema: "negi-task-revision-journal/2", payloadRef, adoptionRef: adoption.evidenceRef }) + "\n");
  const verification = await f.proofs.createTaskResultRevisionReceipt({ runId: f.config.runId, configSha256: f.options.configSha256,
    bindingHash: f.config.binding.hash, revision, action: "verification", data: { journalRef, evidenceRef,
      validationWorkId: validation.id, validationClaimKey: claimKey } });
  const chain = new FileReviewChain(manifest.review.ledgerPath);
  await chain.append({ key: `task-revision:${revision}:review`, at: verification.receipt.at, action: { type: "revise", fromSha256: fromArtifactRef.slice(-64),
    feedbackIds: payload.feedback.ids, sameObjective: true, artifact: { ref: artifactRef.slice(0, artifactRef.lastIndexOf("#sha256=")),
      sha256: artifactRef.slice(-64), objectiveId: f.config.runId } } });
  await chain.append({ key: `task-revision:${revision}:verify`, at: verification.receipt.at, action: { type: "verify", artifactSha256: artifactRef.slice(-64),
    evidenceRef: evidenceRef.slice(0, evidenceRef.lastIndexOf("#sha256=")), outcome: "passed" } });
  const reader = versionedTaskRevisionReader({ proofs: f.proofs, humanProofs, loadRun: async runId => {
    assert.equal(runId, f.config.runId); return { config: f.config, configSha256: f.options.configSha256, title, contract: f.contract };
  } });
  const event = versionedTaskEvent(state, `task-revision:${revision}:verify`, verification.receipt.at, { type: "reverify_result", fromEvidenceRef: payload.fromEvidenceRef,
    evidenceRef: verification.evidenceRef, revisionRef: journalRef });
  return { state, manifest, reviews, humanProofs, human, reader, event, work, validation, payload, payloadRef, journalRef, verification, adoption, save };
}
test("signed local revision reader binds both ledgers and preserves original model result across restart and later comments", async () => fixture(async f => {
  const r = await localRevision(f), originals = await Promise.all(["verified-result.json", "verified-git-result.json", "review-result.md", "review-manifest.json"]
    .map(name => readFile(join(f.config.outputDir, name))));
  const value = await r.reader.read(r.journalRef, r.verification.evidenceRef); assert.deepEqual(value.payload, r.payload);
  const options = { ...f.options, verifyResultRevision: r.reader.verifyTask }, ledger = await openVersionedTaskLedger(options);
  const revised = await ledger.append(r.event); assert.deepEqual(revised.attempts, r.state.attempts); assert.deepEqual(revised.binding, r.state.binding);
  const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler });
  await scheduler.append(versionedTaskSchedulerEvent(r.work, "task-revision:1:revalidate", r.verification.receipt.at,
    { type: "revalidate", workId: r.work.id, validationWorkId: r.validation.id, evidenceRef: r.verification.evidenceRef }));
  await scheduler.append(versionedTaskSchedulerEvent(r.validation, "revision-settle", r.verification.receipt.at,
    { type: "settle", workId: r.validation.id, outcome: "verified", evidenceRef: r.verification.evidenceRef, actualCostUsd: null }));
  await r.reviews.registerRevision(r.manifest.review.verifiedArtifactSha256, { ...r.manifest.review, verifiedArtifactSha256: r.payload.artifactRef.slice(-64),
    evidencePath: r.payload.evidenceRef.slice(0, r.payload.evidenceRef.lastIndexOf("#sha256=")), evidenceSha256: r.payload.evidenceRef.slice(-64) });
  await r.reviews.feedback(r.manifest.review.id, { artifactSha256: r.payload.artifactRef.slice(-64), requestId: randomUUID(),
    text: "A subsequent correction must retain the adoption history", kind: "correction", scope: "current_task" });
  assert.equal((await r.reviews.snapshot(r.manifest.review.id)).qualityIssue, true);
  assert.deepEqual((await readVersionedTask(options)).state!.resultRevisions, revised.resultRevisions);
  assert.equal((await scheduler.read()).state!.entries[0].evidenceRef, r.verification.evidenceRef);
  if (process.platform === "win32") {
    const alias = f.config.schedulerPath.replace(/scheduler\.jsonl$/, "SCHEDULER.JSONL");
    assert.notEqual(alias, f.config.schedulerPath);
    assert.ok((await readFile(alias)).equals(await readFile(f.config.schedulerPath)));
    assert.equal((await new FileScheduler(alias, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler }).read()).state!.entries[0].evidenceRef,
      r.verification.evidenceRef);
  }
  const copy = join(f.root, "copied-scheduler.jsonl"); await writeFile(copy, await readFile(f.config.schedulerPath));
  await assert.rejects(new FileScheduler(copy, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler }).read(), /authority unavailable/);
  for (const [i, name] of ["verified-result.json", "verified-git-result.json", "review-result.md", "review-manifest.json"].entries())
    assert.ok((await readFile(join(f.config.outputDir, name))).equals(originals[i]));
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));
test("signed revision adoption refuses missing human authority and changed verification or feedback bytes", async () => fixture(async f => {
  const r = await localRevision(f), humanPath = join(r.humanProofs.root, `${r.human.id}.json`), humanBytes = await readFile(humanPath);
  await unlink(humanPath); await assert.rejects(r.reader.read(r.journalRef, r.verification.evidenceRef), /human adoption/); await writeFile(humanPath, humanBytes);
  const evidencePath = r.payload.evidenceRef.slice(0, r.payload.evidenceRef.lastIndexOf("#sha256=")), evidence = await readFile(evidencePath);
  await writeFile(evidencePath, "{}"); await assert.rejects(r.reader.read(r.journalRef, r.verification.evidenceRef), /changed/); await writeFile(evidencePath, evidence);
  const prefix = await readFile(r.manifest.review.ledgerPath, "utf8");
  await writeFile(r.manifest.review.ledgerPath, prefix.replace("http-feedback:", "changed-feedback:"));
  await assert.rejects(r.reader.read(r.journalRef, r.verification.evidenceRef), /prefix replaced/); await writeFile(r.manifest.review.ledgerPath, prefix);
  assert.equal((await r.reader.read(r.journalRef, r.verification.evidenceRef)).payload.revision, 1);
  // Local-adoption bytes cannot become model-correction evidence by changing
  // the mode: the required receipt and its schema must both be present.
  assert.throws(() => parseVersionedTaskRevisionPayload({ ...r.payload, mode: "model_correction" }), /fields invalid/);
  assert.throws(() => parseVersionedTaskRevisionPayload({ ...r.payload, mode: "model_correction",
    modelCorrectionResultRef: r.payload.resultRef }), /revision mode or model evidence unsupported/);
  assert.throws(() => parseVersionedTaskRevisionPayload({ ...r.payload, revision: 100 }), /identity/);
  assert.throws(() => parseVersionedTaskRevisionPayload({ ...r.payload, feedback: { ...r.payload.feedback, ids: [...r.payload.feedback.ids, ...r.payload.feedback.ids] } }), /correction set/);
}));
test("two signed revision generations replay their complete chain and reject rollback or missing predecessors", async () => fixture(async f => {
  let r = await localRevision(f), first = r;
  let finalState = r.state;
  for (let number = 1; number <= 2; number++) {
    const ledger = await openVersionedTaskLedger({ ...f.options, verifyResultRevision: r.reader.verifyTask });
    finalState = await ledger.append(r.event);
    const scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: r.reader.verifyScheduler });
    await scheduler.append(versionedTaskSchedulerEvent(r.work, `task-revision:${number}:revalidate`, r.verification.receipt.at,
      { type: "revalidate", workId: r.work.id, validationWorkId: r.validation.id, evidenceRef: r.verification.evidenceRef }));
    await scheduler.append(versionedTaskSchedulerEvent(r.validation, `revision-settle-${number}`, r.verification.receipt.at,
      { type: "settle", workId: r.validation.id, outcome: "verified", evidenceRef: r.verification.evidenceRef, actualCostUsd: null }));
    await r.reviews.registerRevision(r.payload.fromArtifactRef.slice(-64), { ...r.manifest.review, verifiedArtifactSha256: r.payload.artifactRef.slice(-64),
      evidencePath: r.payload.evidenceRef.slice(0, r.payload.evidenceRef.lastIndexOf("#sha256=")), evidenceSha256: r.payload.evidenceRef.slice(-64) });
    if (number === 1) r = await localRevision(f, { ...r, state: finalState, verificationRef: r.verification.evidenceRef });
  }
  assert.equal((await r.reader.read(r.journalRef, r.verification.evidenceRef)).payload.revision, 2);
  assert.equal((await readVersionedTask({ ...f.options, verifyResultRevision: r.reader.verifyTask })).state!.resultRevisions!.length, 2);
  assert.equal(await r.reader.verifyTask({ state: finalState, event: first.event, events: [] }), false);
  const path = first.journalRef.slice(0, first.journalRef.lastIndexOf("#sha256=")), bytes = await readFile(path);
  await unlink(path); await assert.rejects(r.reader.read(r.journalRef, r.verification.evidenceRef)); await writeFile(path, bytes);
  const wrong = await f.proofs.createTaskResultRevisionReceipt({ runId: f.config.runId, configSha256: f.options.configSha256,
    bindingHash: f.config.binding.hash, revision: 2, action: "verification", data: { ...r.verification.receipt.data, validationClaimKey: "different-claim" } });
  await assert.rejects(r.reader.read(r.journalRef, wrong.evidenceRef), /verification relation differs/);
  assert.equal(f.trace.filter(value => value === "launch").length, 1);
}));
test("adoption prefix rejects a signed correction inserted before revision publication", async () => fixture(async f => {
  const r = await localRevision(f);
  await r.reviews.feedback(r.manifest.review.id, { artifactSha256: r.manifest.review.verifiedArtifactSha256, requestId: randomUUID(),
    text: "A concurrent correction for the preceding artifact", kind: "correction", scope: "current_task" });
  const bytes = await readFile(r.manifest.review.ledgerPath, "utf8"), events = bytes.trim().split("\n").map(line => JSON.parse(line));
  const last = events.pop(); events.splice(events.length - 2, 0, last);
  await writeFile(r.manifest.review.ledgerPath, events.map(event => JSON.stringify(event) + "\n").join(""));
  await assert.rejects(r.reader.read(r.journalRef, r.verification.evidenceRef), /feedback changed before publication/);
  await writeFile(r.manifest.review.ledgerPath, bytes);
  assert.equal((await r.reader.read(r.journalRef, r.verification.evidenceRef)).payload.revision, 1);
}));
test("V2 runner persists intent before lazy launch, records signed provenance and releases only after fixed verification", async () => fixture(async f => {
  const start=f.client.startTurn;f.client.startTurn=async(text,effort)=>{const id=await start(text,effort);
    await mkdir(join(f.config.checkout,"src"), { recursive: true });await writeFile(join(f.config.checkout,"src","result.txt"),"Task changes");return id;};
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "ready_for_review"); assert.equal(state.acceptedBy, null);
  assert.equal(state.attempts[0].requested.model, "future-provider-model");
  assert.equal(state.attempts[0].observed?.effort, "future-effort");
  assert.equal(state.attempts[0].usage?.costUsd, null);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "verified");
  assert.deepEqual(f.trace, ["launch", "initialize", "thread", "turn", "stop", "verify"]);
  const artifactRoot = join(f.config.outputDir, "artifacts"), attempt = state.attempts[0];
  const sidecar = JSON.parse(await readFile(join(artifactRoot, `${attempt.id}.provider-invocation.json`), "utf8"));
  assert.equal(sidecar.schema, "negi-task-provider-invocation-evidence/1");
  const request = parseProviderInvocation(sidecar.request), turn = parseProviderInvocation(sidecar.turnRequest);
  const observation = parseProviderThreadObservation(sidecar.observation, request);
  assert.equal(request.attemptId, attempt.id); assert.equal(observation.scope.bindingHash, f.config.binding.hash);
  assert.equal(observation.scope.configSha256, f.options.configSha256); assert.deepEqual(observation.parameters.values.effort, { state: "reported", value: "future-effort" });
  assert.deepEqual(turn.operation, { kind: "turn-start", threadId: attempt.threadId, parentRequestHash: request.hash });
  assert.deepEqual(turn.parameters, request.parameters); assert.equal(request.roleId, "implementer"); assert.equal(request.stepId, null);
  const receipts = { request: await f.proofs.readTaskExecutionReceipt(sidecar.receipts.request),
    thread: await f.proofs.readTaskExecutionReceipt(sidecar.receipts.thread), settings: await f.proofs.readTaskExecutionReceipt(sidecar.receipts.settings) };
  assert.doesNotThrow(() => assertLegacyProviderInvocationEvidence(request, observation, receipts));
  const original = JSON.parse(await readFile(join(artifactRoot, `${attempt.id}.request.json`), "utf8"));
  assert.deepEqual(original.request, legacyProviderInvocationDispatch(request));
  assert.equal(receipts.request.data.requestSha256, canonicalTaskBindingHash(original.request));
  assert.equal((await readdir(f.proofs.root)).filter(name => name.startsWith("task-execution-") && name.endsWith(".json")).length, 7,
    "derived adapter evidence uses the original six dispatch/verification receipts and result pin without extra signing");
  const bytes = await readFile(join(f.config.outputDir, "run.jsonl"), "utf8"); assert.equal(bytes.includes(f.rawAccount), false);
  assert.equal(JSON.stringify(sidecar).includes(f.rawAccount), false);
  await assert.rejects(runVersionedTask(f.options), /automatic retry/); assert.equal(f.trace.filter(v => v === "launch").length, 1);
}));
test("V2 provider invocation artifact collision preserves evidence and holds the remote thread without dispatch or retry", async () => fixture(async f => {
  const start = f.client.startThread; let evidencePath = "";
  f.client.startThread = async args => {
    const thread = await start(args), state = (await readVersionedTask(f.options)).state!;
    evidencePath = join(f.config.outputDir, "artifacts", `${state.attempts[0].id}.provider-invocation.json`);
    await writeFile(evidencePath, "preexisting evidence", { flag: "wx" }); return thread;
  };
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "needs_reconciliation"); assert.equal(state.attempts[0].state, "unknown");
  assert.equal(state.acceptedBy, null); assert.equal(state.verification, null);
  assert.equal(await readFile(evidencePath, "utf8"), "preexisting evidence");
  assert.equal(f.trace.includes("turn"), false); assert.equal(f.trace.at(-1), "stop");
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
  await access(join(f.config.outputDir, "execution-guard.lock"));
  await assert.rejects(runVersionedTask(f.options), /automatic retry/);
  assert.equal(f.trace.filter(value => value === "thread").length, 1);
}));
test("V2 running provider remains owned until terminal completion and operation settlement", async () => fixture(async f => {
  let enter!: () => void, release!: () => void, completed = false, settlements = 0;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const completion = new Promise<void>(resolve => { release = () => { completed = true; resolve(); }; });
  const original = f.client.waitForTurn;
  f.client.waitForTurn = async () => { enter(); await completion; return original(); };
  f.client.waitForTurnOperations = async () => {
    settlements++; assert.equal(completed, true, "host operations require a terminal provider turn"); return original();
  };
  const pending = runVersionedTask(f.options);
  try {
    await Promise.race([entered, pending.then(() => { throw Error("Task ended before provider completion"); })]);
    const waiting = (await readVersionedTask(f.options)).state!;
    assert.equal(waiting.status, "working"); assert.equal(waiting.verification, null);
    assert.equal((await f.scheduler.read()).state?.entries[0].status, "running");
    assert.equal(settlements, 0); assert.equal(f.trace.includes("stop"), false); assert.equal(f.trace.includes("verify"), false);
    await access(join(f.config.outputDir, "execution-guard.lock"));
  } finally { release(); }
  const state = await pending;
  assert.equal(state.status, "ready_for_review"); assert.equal(state.acceptedBy, null); assert.equal(settlements, 1);
  assert.deepEqual(state.binding, f.config.binding);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "verified");
  assert.deepEqual(f.trace, ["launch", "initialize", "thread", "turn", "stop", "verify"]);
}));
test("V2 terminal identity status or report drift cannot complete or release the Task", async () => {
  for (const changed of [{ turnId: "different-turn" }, { status: "interrupted" as const }, { finalText: "different report" }]) {
    await fixture(async f => {
      const original = f.client.waitForTurnOperations;
      f.client.waitForTurnOperations = async () => ({ ...await original(), ...changed });
      const state = await runVersionedTask(f.options);
      assert.equal(state.status, "needs_reconciliation"); assert.equal(state.attempts[0].state, "unknown");
      assert.equal(state.verification, null); assert.equal(state.acceptedBy, null);
      assert.equal(f.trace.includes("verify"), false); assert.equal(f.trace.at(-1), "stop");
      assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
      await access(join(f.config.outputDir, "execution-guard.lock"));
      await assert.rejects(runVersionedTask(f.options), /automatic retry/);
      assert.equal(f.trace.filter(value => value === "turn").length, 1);
    });
  }
});
test("V2 cancellation during provider completion stops its process without releasing uncertain work", async () => fixture(async f => {
  const controller = new AbortController(); let settlements = 0;
  f.client.waitForTurn = async () => { controller.abort(); return new Promise<never>(() => {}); };
  const original = f.client.waitForTurnOperations;
  f.client.waitForTurnOperations = async () => { settlements++; return original(); };
  const state = await runVersionedTask({ ...f.options, signal: controller.signal });
  assert.equal(state.status, "needs_reconciliation"); assert.equal(state.attempts[0].state, "unknown");
  assert.equal(settlements, 0); assert.equal(f.trace.at(-1), "stop"); assert.equal(f.trace.includes("verify"), false);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
  await access(join(f.config.outputDir, "execution-guard.lock"));
  const events = (await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events.at(-1).action.reason, "Task cancelled before completion confirmation");
}));
test("V2 provider completion deadline preserves the claim and records only the local time limit", { timeout: 60_000 }, async () => fixture(async f => {
  let completionStarted = false, settlements = 0;
  f.client.waitForTurn = async () => { completionStarted = true; return new Promise<never>(() => {}); };
  const original = f.client.waitForTurnOperations;
  f.client.waitForTurnOperations = async () => { settlements++; return original(); };
  const state = await runVersionedTask(f.options);
  assert.equal(completionStarted, true); assert.equal(settlements, 0);
  assert.equal(state.status, "needs_reconciliation"); assert.equal(state.attempts[0].state, "unknown");
  assert.equal(f.trace.at(-1), "stop"); assert.equal(f.trace.includes("verify"), false);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
  await access(join(f.config.outputDir, "execution-guard.lock"));
  const events = (await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events.at(-1).action.reason, "Task time limit expired before completion confirmation");
}));
test("V2 runner revision readers require the installed operation authority on append and replay without redispatch", async () => fixture(async f => {
  const original = await runVersionedTask(f.options), before = await readFile(join(f.config.outputDir, "run.jsonl"));
  const event = versionedTaskEvent(original, "revision-1", at, { type: "reverify_result",
    fromEvidenceRef: original.verification!.evidenceRef, evidenceRef: "fixture:revised-verification", revisionRef: "fixture:revision-1" });
  await assert.rejects((await openVersionedTaskLedger(f.options)).append(event), /operation evidence/);
  assert.ok((await readFile(join(f.config.outputDir, "run.jsonl"))).equals(before));
  let allowed = false, reads = 0;
  const options = { ...f.options, verifyResultRevision: async (review: Parameters<NonNullable<VersionedTaskRunnerOptions["verifyResultRevision"]>>[0]) => {
    reads++;
    assert.equal(review.state!.configSha256, f.options.configSha256);
    assert.deepEqual(review.state!.binding, f.config.binding);
    assert.deepEqual(review.event.action, event.action);
    return allowed; // Synthetic participant; revision writer remains disabled in the service.
  } };
  const ledger = await openVersionedTaskLedger(options);
  await assert.rejects(ledger.append(event), /operation evidence/);
  allowed = true; const revised = await ledger.append(event);
  assert.deepEqual(revised.binding, original.binding); assert.deepEqual(revised.attempts, original.attempts);
  assert.deepEqual((await readVersionedTask(options)).state!.resultRevisions, [{ fromEvidenceRef: original.verification!.evidenceRef,
    evidenceRef: "fixture:revised-verification", revisionRef: "fixture:revision-1" }]);
  await assert.rejects(readVersionedTask(f.options), /operation evidence/);
  allowed = false; await assert.rejects(readVersionedTask(options), /operation evidence/);
  assert.ok(reads >= 4); assert.equal(f.trace.filter(value => value === "launch").length, 1);
  assert.equal((await f.scheduler.read()).state!.entries[0].evidenceRef, original.verification!.evidenceRef);
}));
test("V2 default writer, input hash and missing admission refuse before launch", async () => fixture(async f => {
  await assert.rejects(runVersionedTask({ ...f.options, versionedTasks: undefined }), /held/);
  await assert.rejects(runVersionedTask({ ...f.options, admit: undefined as never }), /held/);
  await assert.rejects(runVersionedTask({ ...f.options, admitExecution: undefined as never }), /current execution admission/);
  await assert.rejects(runVersionedTask({ ...f.options, accountReference: undefined as never }), /held/);
  await writeFile(f.config.contextPack.path, "changed context");
  await assert.rejects(runVersionedTask(f.options), /inputs changed/);
  assert.deepEqual(f.trace, []); await assert.rejects(access(f.config.outputDir));
}));
test("V2 rejects unknown or drifted server permission policy before claim and launch", async () => fixture(async f => {
  const { schema: _schema, hash: _hash, ...input } = f.config.binding;
  for (const permissionPolicy of [{ ...CODE_TASK_PERMISSION_POLICY, id: "unregistered-policy" }, { ...CODE_TASK_PERMISSION_POLICY, sha256: "b".repeat(64) }]) {
    const binding = createFinalizedRunBinding({ ...input, permissionPolicy });
    const config = { ...f.config, binding };
    await assert.rejects(runVersionedTask({ ...f.options, config, configSha256: taskExecutionConfigSha256(config, hash(await readFile(config.snapshot))) }), /permission policy unknown/);
  }
  assert.deepEqual(f.trace, []); assert.equal((await f.scheduler.read()).state?.entries.length, 0);
}));
test("V2 admission rejection before dispatch creates no provider", async () => fixture(async f => {
  await assert.rejects(runVersionedTask({ ...f.options, admitExecution: async () => { throw Error("authority unavailable"); } }), /authority unavailable/);
  assert.deepEqual(f.trace, []); await assert.rejects(access(f.config.outputDir));
}));
test("V2 dirty allowed path is preserved and rejected before scheduler claim or provider launch", async () => fixture(async f => {
  await mkdir(join(f.config.checkout,"src"));const file=join(f.config.checkout,"src","existing.txt");await writeFile(file,"existing user work");
  await assert.rejects(runVersionedTask(f.options),/existing work is dirty/);
  assert.deepEqual(f.trace,[]);assert.equal((await f.scheduler.read()).state?.entries.length,0);
  assert.equal(await readFile(file,"utf8"),"existing user work");
  await assert.rejects(access(f.config.outputDir));
}));
test("V2 changed base is rejected before claim even when checkout is clean", async () => fixture(async f => {
  execFileSync("git",["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","--quiet","-m","later"],{cwd:f.config.checkout,windowsHide:true});
  await assert.rejects(runVersionedTask(f.options),/base changed/);
  assert.deepEqual(f.trace,[]);assert.equal((await f.scheduler.read()).state?.entries.length,0);
}));
test("V2 pre-existing ignored data is preserved and held before claim", async () => fixture(async f => {
  const file=join(f.config.checkout,".env");await writeFile(file,"private existing config");
  await assert.rejects(runVersionedTask(f.options),/ignored files require/);
  assert.equal(await readFile(file,"utf8"),"private existing config");assert.deepEqual(f.trace,[]);
  assert.equal((await f.scheduler.read()).state?.entries.length,0);
}));
test("V2 generated ignored data cannot be reported as verified", async () => fixture(async f => {
  const original=f.client.startTurn;
  f.client.startTurn=async(text,effort)=>{const id=await original(text,effort);await writeFile(join(f.config.checkout,".env"),"unexpected");return id};
  const state=await runVersionedTask(f.options);
  assert.equal(state.status,"blocked");assert.equal(state.verification?.outcome,"unknown");
  assert.equal((await f.scheduler.read()).state?.entries[0].status,"needs_reconciliation");assert.equal(f.trace.includes("verify"),false);
  assert.equal(await readFile(join(f.config.checkout,".env"),"utf8"),"unexpected");
}));
test("V2 live account or capability mismatch stops before thread and settles known pre-turn failure", async () => fixture(async f => {
  f.client.readChatgptAccountReference = async () => "account-" + "0".repeat(64);
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
  assert.deepEqual(f.trace, ["launch", "initialize", "stop"]);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
}));
test("V2 preparation closing admission rejects revocation during model discovery before thread or turn", async () => fixture(async f => {
  let revoked = false, preparing = false;
  const discover = f.client.discoverModels;
  f.client.discoverModels = async () => { assert.equal(preparing, true); revoked = true; return discover(); };
  f.options.admitExecution = async operation => {
    assert.equal(preparing, false, "provider preparation must not nest native admission");
    if (revoked) throw Error("selected Knowledge revoked");
    preparing = true;
    try { const result = await operation(); if (revoked) throw Error("selected Knowledge revoked"); return result; }
    finally { preparing = false; }
  };
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
  assert.deepEqual(f.trace, ["launch", "initialize", "stop"]);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
  await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
}));
test("V2 independent post-preparation account check detects a change before thread creation", async () => fixture(async f => {
  let reads = 0;
  const account = f.client.readChatgptAccountReference;
  f.client.readChatgptAccountReference = async fn => ++reads === 1 ? account(fn) : "account-" + "0".repeat(64);
  const state = await runVersionedTask(f.options);
  assert.equal(reads, 2); assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
  assert.deepEqual(f.trace, ["launch", "initialize", "stop"]);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
  await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
}));
test("V2 cancellation between preparation RPCs skips later RPCs and releases only confirmed no-turn work", async () => {
  for (const phase of ["initialize", "account", "models"] as const) await fixture(async f => {
    const controller = new AbortController(), calls: string[] = [];
    const initialize = f.client.initialize, account = f.client.readChatgptAccountReference, models = f.client.discoverModels;
    f.client.initialize = async () => { calls.push("initialize"); await initialize(); if (phase === "initialize") controller.abort(); };
    f.client.readChatgptAccountReference = async fn => { calls.push("account"); const result = await account(fn); if (phase === "account") controller.abort(); return result; };
    f.client.discoverModels = async () => { calls.push("models"); const result = await models(); if (phase === "models") controller.abort(); return result; };
    const state = await runVersionedTask({ ...f.options, signal: controller.signal });
    assert.deepEqual(calls, ["initialize", "account", "models"].slice(0, ["initialize", "account", "models"].indexOf(phase) + 1));
    assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
    assert.deepEqual(f.trace, ["launch", "initialize", "stop"]);
    assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
    await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
  });
});
test("V2 a late preparation response cannot start another RPC or create remote work", async t => {
  for (const phase of ["initialize", "account", "models"] as const) await fixture(async f => {
    let now = Date.now(); const clock = t.mock.method(Date, "now", () => now), calls: string[] = [];
    const initialize = f.client.initialize, account = f.client.readChatgptAccountReference, models = f.client.discoverModels;
    f.client.initialize = async () => { calls.push("initialize"); await initialize(); if (phase === "initialize") now += f.options.turnTimeoutMs; };
    f.client.readChatgptAccountReference = async fn => { calls.push("account"); const result = await account(fn); if (phase === "account") now += f.options.turnTimeoutMs; return result; };
    f.client.discoverModels = async () => { calls.push("models"); const result = await models(); if (phase === "models") now += f.options.turnTimeoutMs; return result; };
    try {
      const state = await runVersionedTask(f.options);
      assert.deepEqual(calls, ["initialize", "account", "models"].slice(0, ["initialize", "account", "models"].indexOf(phase) + 1));
      assert.equal(state.status, "blocked"); assert.equal(state.attempts[0].state, "failed");
      assert.deepEqual(f.trace, ["launch", "initialize", "stop"]);
      assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
      await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")), { code: "ENOENT" });
    } finally { clock.mock.restore(); }
  });
});
test("V2 wrong setup account authority is held even when raw account and plan receipt authority match", async () => fixture(async f => {
  const state=await runVersionedTask({...f.options,accountReference:(providerId,id)=>f.proofs.accountReference(providerId,id)});
  assert.equal(state.status,"blocked");assert.equal(f.trace.includes("thread"),false);assert.equal(f.trace.includes("turn"),false);
  assert.equal((await f.scheduler.read()).state?.entries[0].status,"failed");
}));
test("V2 turn ACK loss retains shared slot and durable evidence without automatic retry", async () => fixture(async f => {
  f.client.startTurn = async () => { f.trace.push("turn"); throw Error("ACK lost private data"); };
  const state = await runVersionedTask(f.options);
  assert.equal(state.status, "needs_reconciliation"); assert.equal(state.attempts[0].turnId, null);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
  await access(join(f.config.outputDir, "execution-guard.lock"));
  await assert.rejects(runVersionedTask(f.options), /automatic retry/);
  assert.equal((await readFile(join(f.config.outputDir, "run.jsonl"), "utf8")).includes("private data"), false);
}));
test("V2 missing observed explicit effort cannot dispatch a worker turn", async () => fixture(async f => {
  const original=f.client.startThread;
  f.client.startThread=async args=>({...await original(args),observedEffort:null as never});
  const state=await runVersionedTask(f.options);
  assert.equal(state.status,"needs_reconciliation");assert.equal(f.trace.includes("turn"),false);
  assert.equal((await f.scheduler.read()).state?.entries[0].status,"needs_reconciliation");
}));
test("V2 unconfirmed launch retains scheduler and owner guards", async () => fixture(async f => {
  const state = await runVersionedTask({ ...f.options, launch: async () => { throw Error("launch uncertain"); } });
  assert.equal(state.status, "needs_reconciliation");
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
  await access(join(f.config.outputDir, "execution-guard.lock"));
}));
test("V2 queued Task rejects substituted contract or plan before launch", async () => fixture(async f => {
  await f.scheduler.append({ key: "pause-worker", at, action: { type: "set_capacity", capacity: { maxConcurrent: 1, workers: 0, planners: 1 }, sourceRef: "test" } });
  assert.equal((await runVersionedTask(f.options)).status, "ready_for_worker");
  await assert.rejects(runVersionedTask({ ...f.options, contract: { ...f.contract, objective: "different objective", scope: { in: ["other"], out: [], allowedPaths: ["**"] } } }), /contract differs/);
  const text = "substituted plan", file = join(f.root, "other-plan.md"); await writeFile(file, text);
  await assert.rejects(runVersionedTask({ ...f.options, plan: { text, outputRef: `${file}#sha256=${hash(text)}` } }), /plan differs/);
  assert.deepEqual(f.trace, []);
}));
test("V2 dispatch intent authority rejection does not launch and keeps claim for reconciliation", async () => fixture(async f => {
  const state = await runVersionedTask({ ...f.options, verifyBinding: async ({ event }) => event.action.type !== "dispatch_intent" });
  assert.equal(state.status, "ready_for_worker"); assert.deepEqual(f.trace, []);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
}));
test("V2 cancellation during tool settlement stops owned provider and retains uncertain outcome", async () => fixture(async f => {
  const controller = new AbortController();
  f.client.waitForTurnOperations = async () => { controller.abort(); return new Promise<never>(() => {}); };
  const state = await runVersionedTask({ ...f.options, signal: controller.signal });
  assert.equal(state.status, "needs_reconciliation"); assert.equal(f.trace.at(-1), "stop");
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
}));
test("V2 known failed verification releases owned processes without human acceptance", async () => fixture(async f => {
  const original = f.options.verify!;
  const state = await runVersionedTask({ ...f.options, verify: async (owner, signal) => ({ ...await original(owner, signal), outcome: "failed" }) });
  assert.equal(state.status, "blocked"); assert.equal(state.verification?.outcome, "failed"); assert.equal(state.acceptedBy, null);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "failed");
  await assert.rejects(access(join(f.config.outputDir, "execution-guard.lock")));
}));
test("V2 verification exception holds lease and preserves completed worker artifact", async () => fixture(async f => {
  const state = await runVersionedTask({ ...f.options, verify: async () => { throw Error("verification process uncertain"); } });
  assert.equal(state.status, "blocked"); assert.equal(state.verification?.outcome, "unknown");
  assert.equal(state.attempts[0].state, "completed");
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "needs_reconciliation");
  await access(join(f.config.outputDir, "execution-guard.lock"));
}));
test("V2 tampered provider receipt prevents replay and leaves completed registration unchanged", async () => fixture(async f => {
  const start=f.client.startTurn;f.client.startTurn=async(text,effort)=>{const id=await start(text,effort);
    await mkdir(join(f.config.checkout,"src"), { recursive: true });await writeFile(join(f.config.checkout,"src","result.txt"),"Task changes");return id;};
  const state = await runVersionedTask(f.options), ref = state.attempts[0].providerReceipts.thread!.evidenceRef;
  const id = /^task-execution:([^#]+)/.exec(ref)![1], file = join(f.proofs.root, "task-execution-" + id + ".json");
  const value = JSON.parse(await readFile(file, "utf8")); value.receipt.data.threadId = "forged";
  await writeFile(file, JSON.stringify(value));
  await assert.rejects(runVersionedTask(f.options), /bytes changed/);
  assert.equal((await f.scheduler.read()).state?.entries[0].status, "verified");
  assert.equal(f.trace.filter(v => v === "launch").length, 1);
}));

async function validationFixture(f: Awaited<ReturnType<typeof setup>>, extraScript = "") {
  const counter = join(f.root, "fixed-check-count.txt"), title = "Local validation fixture";
  f.config.verification[0] = { requirement: "fixed-check", program: process.execPath, timeoutMs: 60_000,
    args: ["-e", `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(counter)},'check\\n');${extraScript}`] };
  // The synthetic original verifier records every configured
  // command and diff-check owner, matching the current termination contract.
  const originalVerification = f.options.verify!;
  f.options.verify = async (owner, signal) => {
    const result = await originalVerification(owner, signal);
    for (let index = 0; index <= f.config.verification.length; index++) {
      const role = `verification-${index}` as const;
      const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid,
        supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
      await owner.launching(role); await owner.started(role, process.pid, tree);
      await owner.exited(role, process.pid, { ...tree, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() });
    }
    return result;
  };
  f.options.configSha256 = taskExecutionConfigSha256(f.config, hash(await readFile(f.config.snapshot)));
  const state = await runVersionedTask(f.options), manifest = await captureVersionedTaskReview(f.config, f.options.configSha256, title, state, f.proofs);
  const reviews = await LocalReviewService.open({ storageRoot: join(f.root, "validation-human-reviews"), writableRoots: [], cases: [] });
  await reviews.registerPinnedResult(manifest.review, f.config.runId, manifest.artifactRef.slice(0, manifest.artifactRef.lastIndexOf("#sha256=")));
  await reviews.feedback(manifest.review.id, { artifactSha256: manifest.review.verifiedArtifactSha256, requestId: randomUUID(),
    text: "Correct this same result", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Corrected result");
  const openValidator = (proofs = f.proofs) => versionedTaskRevisionValidator({ runner: { ...f.options, proofs }, title, reviews });
  return { counter, title, manifest, reviews, openValidator, validator: openValidator() };
}
const windowsValidation = { skip: process.platform !== "win32" };

async function publicationFixture(f: Awaited<ReturnType<typeof setup>>, extraScript = "") {
  const v = await validationFixture(f, extraScript), humanProofs = await HumanReviewProofStore.openExisting(join(f.root, "validation-human-reviews"));
  const context = { config: f.config, configSha256: f.options.configSha256, title: v.title, contract: f.contract };
  const reader = versionedTaskRevisionReader({ proofs: f.proofs, humanProofs: v.reviews.revisionAuthority(), loadRun: async id => {
    assert.equal(id, f.config.runId); return context;
  } });
  f.options.verifyResultRevision = reader.verifyTask;
  f.options.scheduler = new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyResultRevision: reader.verifyScheduler,
    verifyRevisionCandidateAbandon: reader.verifySchedulerCandidateAbandon });
  const validator = versionedTaskRevisionValidator({ runner: f.options, title: v.title, reviews: v.reviews, revisionReader: reader });
  let registrations = 0, capacityWakes = 0;
  const openPublisher = (runner: VersionedTaskRunnerOptions = f.options, beforeRegister?: () => void) => versionedTaskRevisionPublisher({ runner, title: v.title, reviews: v.reviews, revisionReader: reader,
    candidateCapacityReleased: () => { capacityWakes++; },
    registerCurrentReview: async value => {
      beforeRegister?.(); registrations++;
      await v.reviews.registerPinnedRevision(value.manifest.review, f.config.runId, value.payload.artifactRef.split("#sha256=")[0], value.artifacts,
        { currentCheck: async () => { assert.deepEqual(await captureVersionedGitResult(f.config.checkout), value.result); } });
    } });
  const adopt = async (prepared: Awaited<ReturnType<ReturnType<typeof openPublisher>["prepare"]>>) => {
    const payload = JSON.parse(await readFile(prepared.payloadRef.split("#sha256=")[0], "utf8"));
    const receipt = await humanProofs.createCommitted({ id: randomUUID(), action: "revision-adopt", caseId: v.manifest.review.id,
      runId: f.config.runId, artifactSha256: payload.fromArtifactRef.slice(-64),
      verificationRef: payload.fromEvidenceRef, data: { payloadRef: prepared.payloadRef } });
    return "user:http-review:" + receipt.id;
  };
  return { ...v, validator, reader, context, humanProofs, openPublisher, publisher: openPublisher(), adopt,
    registrations: () => registrations, capacityWakes: () => capacityWakes };
}

async function pendingPublication(f: Awaited<ReturnType<typeof setup>>, v: Awaited<ReturnType<typeof publicationFixture>>, revision = 1) {
  const validated = await v.validator.validate(randomUUID()), prepared = await v.publisher.prepare(randomUUID(), validated.resultRef!), human = await v.adopt(prepared);
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  f.proofs.createTaskResultRevisionReceipt = async (input, id) => {
    const signed = await sign(input, id); if (input.action === "commit") throw Error("committed ACK lost"); return signed;
  };
  try { await assert.rejects(v.publisher.publish(prepared.adoptionRequestId, human), /committed ACK lost/); }
  finally { f.proofs.createTaskResultRevisionReceipt = sign; }
  const commit = await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, revision)); assert.ok(commit);
  const value = await v.reader.readCommitted(commit.evidenceRef), p = value.payload, pathOf = (ref: string) => ref.split("#sha256=")[0];
  const reviewEvents = [
    { key: `task-revision:${revision}:review`, at: value.verification.at, action: { type: "revise", fromSha256: p.fromArtifactRef.slice(-64),
      feedbackIds: p.feedback.ids, sameObjective: true, artifact: { ref: pathOf(p.artifactRef), sha256: p.artifactRef.slice(-64), objectiveId: f.config.runId } } },
    { key: `task-revision:${revision}:verify`, at: value.verification.at, action: { type: "verify", artifactSha256: p.artifactRef.slice(-64),
      evidenceRef: pathOf(p.evidenceRef), outcome: "passed" } }
  ];
  const taskEvent = versionedTaskEvent({ runId: f.config.runId, configSha256: f.options.configSha256, binding: f.config.binding },
    `task-revision:${revision}:verify`, value.verification.at,
    { type: "reverify_result", fromEvidenceRef: p.fromEvidenceRef, evidenceRef: value.verificationRef, revisionRef: value.journalRef });
  return { commit, value, prepared, taskPath: join(f.config.outputDir, "run.jsonl"), reviewPath: value.manifest.review.ledgerPath,
    reviewBytes: reviewEvents.map(event => Buffer.from(JSON.stringify(event) + "\n")), taskBytes: Buffer.from(JSON.stringify(taskEvent) + "\n") };
}

test("V2 publication preview is observational and pins exact bytes before authenticated repair", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), pending = await pendingPublication(f, v);
  await appendFile(pending.reviewPath, pending.reviewBytes[0].subarray(0, 17));
  await appendFile(pending.taskPath, pending.taskBytes.subarray(0, 19));
  const before = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]);
  const inspected = await v.publisher.inspectAdoption(pending.prepared.adoptionRequestId), preview = inspected.inspection!;
  assert.equal(preview.status, "repairable"); assert.equal(preview.revision, 1);
  assert.equal(preview.modelTurnStarted, false); assert.equal(preview.checksRerun, false);
  assert.deepEqual((await v.publisher.inspectAdoption(pending.prepared.adoptionRequestId)).inspection, preview);
  assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), before);
  for (const kind of ["review", "task"] as const) assert.equal(await f.proofs.readTaskResultRevisionReceiptById(
    revisionPublicationRepairId(pending.commit.evidenceRef, kind)), null);
  assert.doesNotMatch(JSON.stringify(preview), /#sha256=|ledgerPath|outputDir|planRef|appendText/);
  await appendFile(pending.reviewPath, pending.reviewBytes[0].subarray(17, 18));
  const changed = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]);
  await assert.rejects(v.publisher.repairAdoption(pending.prepared.adoptionRequestId, preview.previewSha256), /preview changed/);
  assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), changed);
  const refreshed = (await v.publisher.inspectAdoption(pending.prepared.adoptionRequestId)).inspection!;
  assert.notEqual(refreshed.previewSha256, preview.previewSha256);
  assert.equal((await v.publisher.repairAdoption(pending.prepared.adoptionRequestId, refreshed.previewSha256)).status, "published");
  const complete = (await v.publisher.inspectAdoption(pending.prepared.adoptionRequestId)).inspection!;
  assert.equal(complete.status, "published"); assert.ok(complete.targets.every(target => target.bytesToAppend === 0 && target.partialBytes === 0));
  await assert.rejects(v.publisher.repairAdoption(pending.prepared.adoptionRequestId, refreshed.previewSha256), /preview changed/);
  assert.equal((await v.publisher.repairAdoption(pending.prepared.adoptionRequestId, complete.previewSha256)).status, "published");
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 repair completes committed partial Review and Task tails without another turn or check", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), pending = await pendingPublication(f, v);
  const originalTask = await readFile(pending.taskPath), originalReview = await readFile(pending.reviewPath);
  await appendFile(pending.reviewPath, Buffer.concat([pending.reviewBytes[0], pending.reviewBytes[1].subarray(0, 17)]));
  await appendFile(pending.taskPath, pending.taskBytes.subarray(0, pending.taskBytes.length - 1));
  await assert.rejects(v.publisher.recover(1), /Incomplete|incomplete/);
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs), partial = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]);
  f.proofs.createTaskResultRevisionReceipt = async (input, id) => {
    if (input.action === "publication-repair") throw Error("lost before repair signature"); return sign(input, id);
  };
  await assert.rejects(v.publisher.repair(1), /lost before repair signature/); f.proofs.createTaskResultRevisionReceipt = sign;
  assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), partial);
  assert.equal(await f.proofs.readTaskResultRevisionReceiptById(revisionPublicationRepairId(pending.commit.evidenceRef, "review")), null);
  const repaired = await v.openPublisher().repair(1); assert.equal(repaired!.status, "published");
  assert.deepEqual(await readFile(pending.reviewPath), Buffer.concat([originalReview, ...pending.reviewBytes]));
  assert.deepEqual(await readFile(pending.taskPath), Buffer.concat([originalTask, pending.taskBytes]));
  for (const kind of ["review", "task"] as const) {
    const receipt = await f.proofs.readTaskResultRevisionReceiptById(revisionPublicationRepairId(pending.commit.evidenceRef, kind));
    assert.equal(receipt!.receipt.action, "publication-repair"); assert.equal(receipt!.receipt.data.targetKind, kind);
  }
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions!.length, 1);
  assert.equal(schedulerCapacityUsage((await f.options.scheduler.read()).state!).workers, 0);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
  const taskDone = await readFile(pending.taskPath); await appendFile(pending.reviewPath, '{"key":"later-partial');
  const later = await readFile(pending.reviewPath);
  await assert.rejects(v.openPublisher().repair(1), /cannot repair a later tail/);
  assert.deepEqual(await readFile(pending.reviewPath), later); assert.deepEqual(await readFile(pending.taskPath), taskDone);
}));

test("V2 repair resumes signed intent ACK loss and rejects altered plan bytes", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), pending = await pendingPublication(f, v), sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  await appendFile(pending.reviewPath, pending.reviewBytes[0].subarray(0, 1));
  const before = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]);
  f.proofs.createTaskResultRevisionReceipt = async (input, id) => {
    const signed = await sign(input, id); if (input.action === "publication-repair") throw Error("repair intent ACK lost"); return signed;
  };
  await assert.rejects(v.publisher.repair(1), /repair intent ACK lost/); f.proofs.createTaskResultRevisionReceipt = sign;
  assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), before);
  const signed = await f.proofs.readTaskResultRevisionReceiptById(revisionPublicationRepairId(pending.commit.evidenceRef, "review")); assert.ok(signed);
  const planPath = signed.receipt.data.planRef.split("#sha256=")[0], plan = await readFile(planPath);
  await writeFile(planPath, Buffer.concat([plan, Buffer.from(" ")]));
  await assert.rejects(v.openPublisher().repair(1), /digest|hash|changed|differs|mismatch/);
  assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), before);
  await writeFile(planPath, plan);
  f.proofs.createTaskResultRevisionReceipt = async (input, id) => {
    const saved = await sign(input, id);
    if (input.action === "publication-repair" && input.data.targetKind === "task") throw Error("Task intent ACK lost"); return saved;
  };
  await assert.rejects(v.openPublisher().repair(1), /Task intent ACK lost/); f.proofs.createTaskResultRevisionReceipt = sign;
  assert.deepEqual(await readFile(pending.taskPath), before[0]);
  assert.deepEqual(await readFile(pending.reviewPath), Buffer.concat([before[1].subarray(0, before[1].length - 1), ...pending.reviewBytes]));
  const resumed = await Promise.allSettled([v.openPublisher().repair(1), v.openPublisher().repair(1)]);
  assert.ok(resumed.some(result => result.status === "fulfilled" && result.value!.status === "published"));
  for (const result of resumed) if (result.status === "rejected") {
    if (!(result.reason instanceof ReviewDecisionBusyError)) assert.match(result.reason.message, /locked|busy|EEXIST|EPERM/);
  }
  assert.equal((await readVersionedTask(f.options)).events.filter(event => event.action.type === "reverify_result").length, 1);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 repair preserves unknown tails and both existing leaf locks before any mutation", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), pending = await pendingPublication(f, v), originalTask = await readFile(pending.taskPath), originalReview = await readFile(pending.reviewPath);
  await appendFile(pending.reviewPath, pending.reviewBytes[0].subarray(0, 20)); await appendFile(pending.taskPath, "unknown tail");
  const before = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]);
  await assert.rejects(v.publisher.repair(1), /source or tail changed/);
  assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), before);
  assert.equal(await f.proofs.readTaskResultRevisionReceiptById(revisionPublicationRepairId(pending.commit.evidenceRef, "review")), null);
  await writeFile(pending.taskPath, originalTask);
  for (const path of [pending.taskPath, pending.reviewPath]) {
    await writeFile(path + ".lock", "unknown or live owner"); const held = await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]);
    await assert.rejects(v.openPublisher().repair(1), /EEXIST|EPERM/);
    assert.deepEqual(await Promise.all([readFile(pending.taskPath), readFile(pending.reviewPath)]), held);
    assert.equal(await readFile(path + ".lock", "utf8"), "unknown or live owner"); await unlink(path + ".lock");
  }
  await writeFile(pending.reviewPath, Buffer.concat([originalReview, Buffer.from("wrong review tail")]));
  const wrong = await readFile(pending.reviewPath); await assert.rejects(v.publisher.repair(1), /Review tail changed/);
  assert.deepEqual(await readFile(pending.reviewPath), wrong);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(v.registrations(), 0);
}));

test("V2 repair restores a second generation before replaying historical Task proofs", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), first = await v.validator.validate(randomUUID()), prepared = await v.publisher.prepare(randomUUID(), first.resultRef!);
  const published = await v.publisher.publish(prepared.adoptionRequestId, await v.adopt(prepared)), firstValue = await v.reader.readCommitted(published.commitRef!);
  await v.reviews.feedback(v.manifest.review.id, { artifactSha256: firstValue.payload.artifactRef.slice(-64), requestId: randomUUID(),
    text: "Correct the second version", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Second corrected result");
  const pending = await pendingPublication(f, v, 2); await appendFile(pending.reviewPath, pending.reviewBytes[0].subarray(0, 23));
  await assert.rejects(v.publisher.recover(2), /incomplete|publication missing/);
  assert.equal((await v.openPublisher().repair(2))!.status, "published");
  const task = (await readVersionedTask(f.options)).state!; assert.equal(task.resultRevisions!.length, 2);
  assert.equal(task.binding.hash, f.config.binding.hash); assert.equal(task.acceptedBy, null);
  assert.equal(await readFile(v.counter, "utf8"), "check\ncheck\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 abandonment preserves stale original results and permits a new candidate to win the same revision", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), first = await v.validator.validate(randomUUID()), id = randomUUID();
  const prepared = await v.publisher.prepare(id, first.resultRef!), oldHuman = await v.adopt(prepared);
  await v.reviews.feedback(v.manifest.review.id, { requestId: randomUUID(), artifactSha256: v.manifest.review.verifiedArtifactSha256,
    text: "Also correct the same result", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "New corrected result");
  const preserved = [join(f.config.outputDir, "run.jsonl"), v.manifest.review.ledgerPath,
    v.manifest.artifactRef.split("#sha256=")[0], v.manifest.review.evidencePath];
  const before = await Promise.all(preserved.map(path => readFile(path))), parent = (await f.options.scheduler.read()).state!.entries[0];
  const abandoned = await v.publisher.abandon(first.resultRef!, "  The corrections changed  ");
  assert.equal(abandoned.status, "abandoned"); assert.equal(abandoned.reason, "The corrections changed");
  assert.equal(v.capacityWakes(), 1); assert.equal(v.registrations(), 0);
  assert.deepEqual(await Promise.all(preserved.map(path => readFile(path))), before);
  let schedule = (await f.options.scheduler.read()).state!;
  assert.deepEqual(schedule.entries[0], parent); assert.equal(schedule.entries[1].status, "cancelled");
  assert.equal(schedule.entries[1].evidenceRef, abandoned.evidenceRef); assert.equal(schedule.entries[1].actualCostUsd, null);
  assert.equal(schedulerCapacityUsage(schedule).workers, 0); assert.equal((await v.validator.validate(first.requestId)).status, "abandoned");
  await assert.rejects(v.publisher.prepare(id, first.resultRef!), /candidate abandoned/);
  await assert.rejects(v.publisher.prepare(randomUUID(), first.resultRef!), /candidate abandoned/);
  await assert.rejects(v.publisher.publish(id, oldHuman), /candidate abandoned/);
  await assert.rejects(v.publisher.abandon(first.resultRef!, "Different reason"), /different reason/);
  assert.deepEqual(await v.openPublisher().abandon(first.resultRef!, abandoned.reason), abandoned);
  assert.equal(v.capacityWakes(), 2);
  const next = await v.validator.validate(randomUUID()); assert.equal(next.revision, 1); assert.equal(next.checkAttempt, 2);
  const nextId = randomUUID(), nextPrepared = await v.publisher.prepare(nextId, next.resultRef!);
  const published = await v.publisher.publish(nextId, await v.adopt(nextPrepared));
  assert.equal((await v.reader.readCommitted(published.commitRef!)).payload.validation.resultReceiptRef, next.resultRef);
  assert.equal((await v.reader.readCandidateAbandonment(first.resultRef!))!.evidenceRef, abandoned.evidenceRef);
  const oldInspection = await v.publisher.inspectAdoption(id), currentInspection = await v.publisher.inspectAdoption(nextId);
  assert.deepEqual(oldInspection, { revision: 1, status: "superseded", inspection: null });
  assert.equal(currentInspection.status, "published"); assert.ok(currentInspection.inspection);
  const publishedBytes = await Promise.all(preserved.map(path => readFile(path)));
  await assert.rejects(v.publisher.repairAdoption(id, currentInspection.inspection.previewSha256), /repair candidate or preparation differs/);
  assert.deepEqual(await Promise.all(preserved.map(path => readFile(path))), publishedBytes);
  schedule = (await f.options.scheduler.read()).state!;
  assert.deepEqual(schedule.entries.map(entry => entry.status), ["verified", "cancelled", "verified"]);
  assert.equal(await readFile(v.counter, "utf8"), "check\ncheck\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 abandonment resumes human-only and server-only publication and confirms a lost scheduler ACK", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), candidate = await v.validator.validate(randomUUID()), id = randomUUID();
  const prepared = await v.publisher.prepare(id, candidate.resultRef!), adopted = await v.adopt(prepared);
  const record = v.reviews.recordRevisionCandidateAbandonment.bind(v.reviews);
  v.reviews.recordRevisionCandidateAbandonment = async (...args) => { await record(...args); throw Error("lost after human abandonment"); };
  await assert.rejects(v.publisher.abandon(candidate.resultRef!, "Use a new candidate"), /lost after human/);
  v.reviews.recordRevisionCandidateAbandonment = record;
  const humanOnly = (await v.reader.readCandidateAbandonment(candidate.resultRef!))!;
  assert.ok(humanOnly.human); assert.equal(humanOnly.evidenceRef, null); assert.equal(v.capacityWakes(), 0);
  assert.equal((await v.validator.read(candidate.requestId))!.status, "needs_reconciliation");
  await assert.rejects(v.publisher.prepare(id, candidate.resultRef!), /candidate abandoned/);
  await assert.rejects(v.publisher.publish(id, adopted), /candidate abandoned/);
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  f.proofs.createTaskResultRevisionReceipt = async (input, publicationId) => {
    const signed = await sign(input, publicationId); if (input.action === "abandon") throw Error("lost after server abandonment"); return signed;
  };
  await assert.rejects(v.publisher.abandon(candidate.resultRef!, "Use a new candidate"), /lost after server/);
  f.proofs.createTaskResultRevisionReceipt = sign;
  assert.ok((await v.reader.readCandidateAbandonment(candidate.resultRef!))!.evidenceRef);
  assert.equal((await f.options.scheduler.read()).state!.entries[1].status, "running");
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Later unrelated checkout state");
  const append = f.options.scheduler.append.bind(f.options.scheduler);
  f.options.scheduler.append = async event => { const value = await append(event); if (event.action.type === "abandon_revision_candidate") throw Error("lost abandonment scheduler ACK"); return value; };
  const abandoned = await v.openPublisher().abandon(candidate.resultRef!, "Use a new candidate");
  f.options.scheduler.append = append;
  assert.equal(abandoned.humanAbandonment, humanOnly.authorityRef); assert.equal(v.capacityWakes(), 1);
  assert.deepEqual(await v.openPublisher().abandon(candidate.resultRef!, "Use a new candidate"), abandoned);
  assert.equal((await v.validator.read(candidate.requestId))!.status, "abandoned");
  assert.equal((await f.options.scheduler.read()).events.filter(event => event.action.type === "abandon_revision_candidate").length, 1);
  assert.equal((await readVersionedTask(f.options)).state!.acceptedBy, null); assert.equal(v.registrations(), 0);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 abandonment and adoption share a source gate and a committed candidate cannot acquire abandonment authority", windowsValidation, async () => {
  await fixture(async f => {
    const v = await publicationFixture(f), candidate = await v.validator.validate(randomUUID()), id = randomUUID();
    const prepared = await v.publisher.prepare(id, candidate.resultRef!), human = await v.adopt(prepared);
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const record = v.reviews.recordRevisionCandidateAbandonment.bind(v.reviews);
    v.reviews.recordRevisionCandidateAbandonment = (value, reason, beforeSign) => record(value, reason, async decision => {
      entered(); await gate; await beforeSign(decision);
    });
    const abandon = v.publisher.abandon(candidate.resultRef!, "Choose another result"); await started;
    try { await assert.rejects(v.publisher.publish(id, human)); } finally { release(); }
    await abandon; v.reviews.recordRevisionCandidateAbandonment = record;
    assert.equal(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)), null);
    await assert.rejects(v.publisher.publish(id, human), /candidate abandoned/);
    assert.equal(await readFile(v.counter, "utf8"), "check\n");
  });
  await fixture(async f => {
    const v = await publicationFixture(f), candidate = await v.validator.validate(randomUUID()), id = randomUUID();
    const prepared = await v.publisher.prepare(id, candidate.resultRef!);
    const published = await v.publisher.publish(id, await v.adopt(prepared));
    await assert.rejects(v.publisher.abandon(candidate.resultRef!, "Too late"), /already committed/);
    assert.equal(await v.humanProofs.read(revisionCandidateAbandonId(candidate.requestId, "human")), null);
    assert.equal(v.capacityWakes(), 0); assert.equal((await v.reader.readCommitted(published.commitRef!)).payload.revision, 1);
  });
});

test("V2 abandonment requires exact signed authority on append and historical replay", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), candidate = await v.validator.validate(randomUUID());
  const prefix = (await f.options.scheduler.read()).state!;
  const abandoned = await v.publisher.abandon(candidate.resultRef!, "Discard this candidate");
  const event = (await f.options.scheduler.read()).events.find(item => item.action.type === "abandon_revision_candidate")!;
  const proofEvent = event as Parameters<typeof v.reader.verifySchedulerCandidateAbandon>[0]["event"];
  assert.equal(await v.reader.verifySchedulerCandidateAbandon({ path: f.config.schedulerPath, state: prefix, event: proofEvent }), true);
  assert.equal(await v.reader.verifySchedulerCandidateAbandon({ path: join(f.root, "copied-scheduler.jsonl"), state: prefix, event: proofEvent }), false);
  assert.equal(await v.reader.verifySchedulerCandidateAbandon({ path: f.config.schedulerPath, state: prefix, event: { ...proofEvent, key: "forged" } }), false);
  const wrongClaim = structuredClone(prefix); wrongClaim.entries[1].claimKey = "foreign claim";
  assert.equal(await v.reader.verifySchedulerCandidateAbandon({ path: f.config.schedulerPath, state: wrongClaim, event: proofEvent }), false);
  await assert.rejects(new FileScheduler(f.config.schedulerPath, { versionedTasks: true }).read(), /abandonment authority unavailable/);
  await assert.rejects(new FileScheduler(f.config.schedulerPath, { versionedTasks: true, verifyRevisionCandidateAbandon: async () => false }).read(), /abandonment authority unavailable/);
  const humanId = abandoned.humanAbandonment.split(":").at(-1)!, humanPath = join(v.humanProofs.root, humanId + ".json");
  const saved = await readFile(humanPath), envelope = JSON.parse(saved.toString("utf8")); envelope.receipt.data.reason = "Tampered reason";
  await writeFile(humanPath, JSON.stringify(envelope) + "\n");
  await assert.rejects(v.reader.readCandidateAbandonment(candidate.resultRef!), /signature.*invalid/);
  await assert.rejects(f.options.scheduler.read(), /signature.*invalid/);
  await writeFile(humanPath, saved); assert.equal((await v.validator.read(candidate.requestId))!.status, "abandoned");
}));

test("V2 abandonment refuses queued failed and unconfirmed-owner candidates before signing", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f, "if(fs.readFileSync('src/result.txt','utf8').includes('bad'))process.exit(1);"), queuedId = randomUUID();
  await f.options.scheduler.append({ key: "abandon-no-worker", at, action: { type: "set_capacity", capacity: { maxConcurrent: 1, workers: 0, planners: 1 }, sourceRef: "fixture" } });
  const queued = await v.validator.validate(queuedId); assert.equal(queued.status, "queued");
  await assert.rejects(v.publisher.abandon(queued.requestRef, "Queued request"));
  assert.equal(await v.humanProofs.read(revisionCandidateAbandonId(queuedId, "human")), null);
  await f.options.scheduler.append({ key: "abandon-restore-worker", at, action: { type: "set_capacity", capacity: { maxConcurrent: 1, workers: 1, planners: 1 }, sourceRef: "fixture" } });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "bad correction");
  const failed = await v.validator.validate(randomUUID()); assert.equal(failed.status, "failed");
  await assert.rejects(v.publisher.abandon(failed.resultRef!, "Failed result"), /finished passed/);
  assert.equal(await v.humanProofs.read(revisionCandidateAbandonId(failed.requestId, "human")), null);
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Good correction");
  const passed = await v.validator.validate(randomUUID());
  const ownerEnd = join(f.config.outputDir, "revision-validations", passed.requestId, "execution", "execution-finished.json"), saved = await readFile(ownerEnd);
  await writeFile(ownerEnd, "{}\n");
  await assert.rejects(v.publisher.abandon(passed.resultRef!, "Unconfirmed exit"), /owner bytes unconfirmed/);
  assert.equal(await v.humanProofs.read(revisionCandidateAbandonId(passed.requestId, "human")), null);
  await writeFile(ownerEnd, saved);
  for (const reason of ["", "  ", "x".repeat(2001), "contains\0null"]) await assert.rejects(v.publisher.abandon(passed.resultRef!, reason), /reason invalid/);
  assert.equal(v.capacityWakes(), 0); assert.equal(await readFile(v.counter, "utf8"), "check\ncheck\n");
}));

test("V2 adoption publishes an actual validated candidate and releases its lease without another model or check", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID()), id = randomUUID();
  const prepared = await v.publisher.prepare(id, validated.resultRef!);
  assert.equal(prepared.status, "prepared"); assert.equal(prepared.humanAdoption, null);
  await assert.rejects(v.publisher.publish(id, "user:http-review:" + randomUUID()), /human adoption authority/);
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions?.length ?? 0, 0);
  const authorityRef = await v.adopt(prepared), published = await v.publisher.publish(id, authorityRef);
  assert.equal(published.status, "published"); assert.equal(published.humanAdoption, authorityRef); assert.ok(published.commitRef);
  const revision = await v.reader.readCommitted(published.commitRef!), state = (await readVersionedTask(f.options)).state!;
  assert.equal(revision.payload.schema, "negi-task-revision-payload/3");
  assert.equal(revision.payload.validation.resultReceiptRef, validated.resultRef);
  assert.equal(state.resultRevisions!.length, 1); assert.equal(state.verification!.evidenceRef, revision.verificationRef);
  assert.equal(state.acceptedBy, null); assert.equal(state.attempts.length, 1);
  const schedule = (await f.options.scheduler.read()).state!;
  assert.deepEqual(schedule.entries.map(entry => entry.status), ["verified", "verified"]);
  assert.ok(schedule.entries.every(entry => entry.evidenceRef === revision.verificationRef));
  assert.equal((await v.reviews.readState(v.manifest.review.id)).artifacts.length, 2);
  const before = await Promise.all([readFile(join(f.config.outputDir, "run.jsonl")), readFile(f.config.schedulerPath), readFile(v.manifest.review.ledgerPath)]);
  assert.deepEqual(await v.openPublisher().publish(id, authorityRef), published);
  assert.deepEqual(await v.openPublisher().recover(1), published);
  assert.deepEqual(await Promise.all([readFile(join(f.config.outputDir, "run.jsonl")), readFile(f.config.schedulerPath), readFile(v.manifest.review.ledgerPath)]), before);
  assert.equal((await v.validator.validate(validated.requestId)).status, "validated");
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
  const readSchedule = f.options.scheduler.read; f.options.scheduler.read = async () => { throw Error("live scheduler must not be read"); };
  await v.reader.readCommitted(published.commitRef!); f.options.scheduler.read = readSchedule;
  await writeFile(join(revision.candidate!.candidate.ownerRoot, "execution-finished.json"), "{}\n");
  await assert.rejects(v.reader.readCommitted(published.commitRef!), /owner bytes unconfirmed/);
}));

test("V2 adoption recovers immutable preparation and signed commit before metadata after checkout drift", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID()), id = randomUUID();
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  let losePreparation = true;
  f.proofs.createTaskResultRevisionReceipt = async (input, publicationId) => {
    if (input.action === "prepared" && losePreparation) { losePreparation = false; throw Error("lost before prepared receipt"); }
    return sign(input, publicationId);
  };
  await assert.rejects(v.publisher.prepare(id, validated.resultRef!), /lost before prepared/);
  const root = join(f.config.outputDir, "revision-adoptions", id), payloadBytes = await readFile(join(root, "revision-payload-r1.json"));
  // Fault injection: crash between atomic link publication and temp unlink.
  await link(join(root, "verification-r1.json"), join(root, "verification-r1.json.pending"));
  await unlink(join(root, "revision-payload-r1.json"));
  await writeFile(join(root, "revision-payload-r1.json.pending"), payloadBytes.subarray(0, 31));
  const prepared = await v.openPublisher().prepare(id, validated.resultRef!);
  assert.deepEqual(await readFile(join(root, "revision-payload-r1.json")), payloadBytes);
  await assert.rejects(access(join(root, "verification-r1.json.pending")));
  await assert.rejects(access(join(root, "revision-payload-r1.json.pending")));
  const authorityRef = await v.adopt(prepared);
  f.proofs.createTaskResultRevisionReceipt = async (input, publicationId) => {
    const saved = await sign(input, publicationId); if (input.action === "commit") throw Error("process lost after commit"); return saved;
  };
  await assert.rejects(v.publisher.publish(id, authorityRef), /process lost after commit/);
  f.proofs.createTaskResultRevisionReceipt = sign;
  const commit = await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)); assert.ok(commit);
  const staticRevision = await v.reader.readCommitted(commit.evidenceRef);
  await assert.rejects(v.reader.read(staticRevision.journalRef, staticRevision.verificationRef), /publication missing/);
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions?.length ?? 0, 0);
  await writeFile(join(f.config.checkout, "src", "result.txt"), "later checkout drift");
  const restored = await v.openPublisher().recover(1); assert.equal(restored!.status, "published");
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions!.length, 1);
  assert.deepEqual((await f.options.scheduler.read()).state!.entries.map(entry => entry.status), ["verified", "verified"]);
  await assert.rejects(v.reviews.accept(v.manifest.review.id, staticRevision.payload.artifactRef.slice(-64), randomUUID()), /changed|differ|Expected/);
  assert.equal((await v.reviews.readCandidateState(staticRevision.manifest.review)).acceptance, null);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 adoption finishes a partial scheduler publication through signed metadata only", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID()), id = randomUUID();
  const prepared = await v.publisher.prepare(id, validated.resultRef!), authorityRef = await v.adopt(prepared);
  const append = f.options.scheduler.append.bind(f.options.scheduler); let lost = false;
  f.options.scheduler.append = async event => {
    if (event.action.type === "settle" && event.action.workId === validated.validationWorkId && !lost) { lost = true; throw Error("lost before child settlement"); }
    return append(event);
  };
  await assert.rejects(v.publisher.publish(id, authorityRef), /lost before child settlement/);
  const partial = (await readVersionedTask(f.options)).state!; assert.equal(partial.resultRevisions!.length, 1);
  assert.deepEqual((await f.options.scheduler.read()).state!.entries.map(entry => entry.status), ["verified", "running"]);
  f.options.scheduler.append = append;
  assert.equal((await v.openPublisher().recover(1))!.status, "published");
  assert.deepEqual((await f.options.scheduler.read()).state!.entries.map(entry => entry.status), ["verified", "verified"]);
  assert.equal((await readVersionedTask(f.options)).events.filter(event => event.action.type === "reverify_result").length, 1);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 adoption holds post-commit feedback instead of hiding an unresolved correction", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID()), id = randomUUID();
  const prepared = await v.publisher.prepare(id, validated.resultRef!), authorityRef = await v.adopt(prepared);
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs);
  f.proofs.createTaskResultRevisionReceipt = async (input, publicationId) => {
    const saved = await sign(input, publicationId); if (input.action === "commit") throw Error("process lost after commit"); return saved;
  };
  await assert.rejects(v.publisher.publish(id, authorityRef), /process lost/); f.proofs.createTaskResultRevisionReceipt = sign;
  await v.reviews.feedback(v.manifest.review.id, { artifactSha256: v.manifest.review.verifiedArtifactSha256, requestId: randomUUID(),
    text: "A new unresolved correction", kind: "correction", scope: "current_task" });
  const before = await Promise.all([readFile(join(f.config.outputDir, "run.jsonl")), readFile(f.config.schedulerPath), readFile(v.manifest.review.ledgerPath)]);
  await assert.rejects(v.openPublisher().recover(1), /Review suffix changed/);
  assert.deepEqual(await Promise.all([readFile(join(f.config.outputDir, "run.jsonl")), readFile(f.config.schedulerPath), readFile(v.manifest.review.ledgerPath)]), before);
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions?.length ?? 0, 0);
  assert.equal((await f.options.scheduler.read()).state!.entries[1].status, "running");
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(v.registrations(), 0);
}));

test("V2 adoption refuses checkout drift before commit and retains its original validation lease", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID()), id = randomUUID();
  const prepared = await v.publisher.prepare(id, validated.resultRef!), authorityRef = await v.adopt(prepared);
  await writeFile(join(f.config.checkout, "src", "result.txt"), "unvalidated later change");
  await assert.rejects(v.publisher.publish(id, authorityRef), /adoption source, checkout or validation lease changed/);
  assert.equal(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)), null);
  assert.equal(await v.publisher.recover(1), null);
  assert.equal((await f.options.scheduler.read()).state!.entries[1].status, "running");
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions?.length ?? 0, 0);
  assert.equal(await readFile(v.counter, "utf8"), "check\n");
}));

test("V2 adoption preserves two actual validation generations and never re-registers a historical version", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), first = await v.validator.validate(randomUUID()), firstId = randomUUID();
  const firstPrepared = await v.publisher.prepare(firstId, first.resultRef!), firstHuman = await v.adopt(firstPrepared);
  const firstPublished = await v.publisher.publish(firstId, firstHuman), firstRevision = await v.reader.readCommitted(firstPublished.commitRef!);
  await v.reviews.feedback(v.manifest.review.id, { artifactSha256: firstRevision.payload.artifactRef.slice(-64), requestId: randomUUID(),
    text: "Correct this second generation", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src", "result.txt"), "Twice corrected result");
  const second = await v.validator.validate(randomUUID()); assert.equal(second.revision, 2);
  const secondId = randomUUID(), secondPrepared = await v.publisher.prepare(secondId, second.resultRef!), secondHuman = await v.adopt(secondPrepared);
  const secondPublished = await v.publisher.publish(secondId, secondHuman), secondRevision = await v.reader.readCommitted(secondPublished.commitRef!);
  assert.equal(secondRevision.payload.fromRevisionRef, firstRevision.journalRef); assert.equal(secondRevision.artifacts.length, 3);
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions!.length, 2);
  assert.deepEqual((await f.options.scheduler.read()).state!.entries.map(entry => entry.status), ["verified", "verified", "verified"]);
  const count = v.registrations(); await v.openPublisher().recover(1); assert.equal(v.registrations(), count);
  assert.equal((await v.reviews.readState(v.manifest.review.id)).artifacts.at(-1)!.sha256, secondRevision.payload.artifactRef.slice(-64));
  assert.equal(await readFile(v.counter, "utf8"), "check\ncheck\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 local fixed validation contains actual checks, pins exact owner and restores without executing twice", windowsValidation, async () => fixture(async f => {
  const v = await validationFixture(f), id = randomUUID();
  // Fault injection: the result committed, then the first observation ACK failed.
  const sign = f.proofs.createTaskResultRevisionReceipt.bind(f.proofs), readSchedule = f.scheduler.read.bind(f.scheduler);
  let loseObservation = false, lostObservations = 0;
  f.proofs.createTaskResultRevisionReceipt = async (input, publicationId) => {
    const result = await sign(input, publicationId);
    if (input.action === "validation-result") loseObservation = true;
    return result;
  };
  f.scheduler.read = async () => {
    if (loseObservation) { loseObservation = false; lostObservations++; throw Error("observation ACK lost after signed result"); }
    return readSchedule();
  };
  const originals = await Promise.all(["review-manifest.json", "verified-git-result.json", "execution-owner.json", "run.jsonl"].map(name => readFile(join(f.config.outputDir, name))));
  const view = await v.validator.validate(id);
  assert.equal(lostObservations, 1);
  assert.equal(view.status, "validated"); assert.equal(view.modelTurnStarted, false); assert.equal(view.humanAdoption, null);
  assert.equal(view.revision, 1); assert.equal(view.checkAttempt, 1); assert.equal(await readFile(v.counter, "utf8"), "check\n");
  const target = join(f.config.outputDir, "revision-validations", id), request = JSON.parse(await readFile(join(target, "request.json"), "utf8"));
  const candidate = JSON.parse(await readFile(join(target, "candidate.json"), "utf8"));
  const owner = await inspectLocalTaskRevisionExecutionOwner(candidate.ownerRoot, { runId: f.config.runId, configSha256: f.options.configSha256,
    bindingHash: f.config.binding.hash, revision: 1, validationWorkId: view.validationWorkId, claimKey: request.claimKey, requestRef: view.requestRef }, ["verification-0", "verification-1"]);
  assert.equal(owner.status, "finished"); assert.equal(owner.jobExit, "confirmed"); assert.equal(owner.sha256, candidate.ownerSha256);
  const restored = v.openValidator(await HumanReviewProofStore.openExisting(f.proofs.root));
  const lostWriter = join(f.config.outputDir, `revision-validation-${id}.lock`);
  await writeFile(lostWriter, "lost writer after signed completion\n");
  assert.deepEqual(await restored.read(id), view); assert.deepEqual(await restored.validate(id), view);
  assert.equal(await readFile(lostWriter, "utf8"), "lost writer after signed completion\n");
  assert.equal(await readFile(v.counter, "utf8"), "check\n");
  const schedule = (await f.scheduler.read()).state!;
  assert.equal(schedule.entries[0].status, "verified"); assert.equal(schedule.entries[1].status, "running");
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions?.length ?? 0, 0);
  assert.deepEqual(await Promise.all(["review-manifest.json", "verified-git-result.json", "execution-owner.json", "run.jsonl"].map(name => readFile(join(f.config.outputDir, name)))), originals);
  assert.equal(f.trace.filter(item => item === "launch").length, 1);
  await writeFile(join(candidate.ownerRoot, "execution-finished.json"), "{}\n");
  await assert.rejects(restored.read(id), /owner bytes unconfirmed/);
}));

test("V2 local validation failure settles its own claim and a new check can still target revision one", windowsValidation, async () => fixture(async f => {
  const v = await validationFixture(f, "if(fs.readFileSync('src/result.txt','utf8').includes('bad'))process.exit(1);"), first = randomUUID();
  await writeFile(join(f.config.checkout, "src", "result.txt"), "bad corrected result");
  const failed = await v.validator.validate(first); assert.equal(failed.status, "failed");
  assert.equal((await f.scheduler.read()).state!.entries[1].status, "failed");
  // Fault injection: completion committed, final settlement/lock cleanup lost.
  const beforeSettlement = (await readFile(f.config.schedulerPath, "utf8")).trimEnd().split("\n");
  assert.equal(JSON.parse(beforeSettlement.pop()!).action.type, "settle");
  await writeFile(f.config.schedulerPath, beforeSettlement.join("\n") + "\n");
  const lostWriter = join(f.config.outputDir, `revision-validation-${first}.lock`);
  await writeFile(lostWriter, "lost writer before failure settlement\n");
  assert.deepEqual(await v.validator.validate(first), failed); assert.equal(await readFile(v.counter, "utf8"), "check\n");
  assert.equal((await f.scheduler.read()).state!.entries[1].status, "failed");
  assert.equal(await readFile(lostWriter, "utf8"), "lost writer before failure settlement\n");
  await writeFile(join(f.config.checkout, "src", "result.txt"), "good corrected result");
  const passed = await v.validator.validate(randomUUID()); assert.equal(passed.status, "validated"); assert.equal(passed.revision, 1); assert.equal(passed.checkAttempt, 2);
  assert.equal(await readFile(v.counter, "utf8"), "check\ncheck\n");
  assert.equal((await readVersionedTask(f.options)).state!.resultRevisions?.length ?? 0, 0);
}));

test("V2 local validation queues within configured capacity and resumes only a provably unstarted request", windowsValidation, async () => fixture(async f => {
  const v = await validationFixture(f), id = randomUUID();
  await f.scheduler.append({ key: "no-worker", at, action: { type: "set_capacity", capacity: { maxConcurrent: 1, workers: 0, planners: 1 }, sourceRef: "fixture" } });
  assert.equal((await v.validator.validate(id)).status, "queued");
  await assert.rejects(access(v.counter));
  await f.scheduler.append({ key: "restore-worker", at, action: { type: "set_capacity", capacity: { maxConcurrent: 1, workers: 1, planners: 1 }, sourceRef: "fixture" } });
  const restored = v.openValidator(await HumanReviewProofStore.openExisting(f.proofs.root));
  assert.equal((await restored.validate(id)).status, "validated"); assert.equal(await readFile(v.counter, "utf8"), "check\n");
}));

test("V2 local validation holds a started request with missing completion and never reruns its checks", windowsValidation, async () => fixture(async f => {
  const v = await validationFixture(f), id = randomUUID(), completed = await v.validator.validate(id);
  const resultId = /^task-revision:([^#]+)/.exec(completed.resultRef!)![1];
  await unlink(join(f.proofs.root, `task-revision-${resultId}.json`));
  const restored = v.openValidator(await HumanReviewProofStore.openExisting(f.proofs.root));
  assert.equal((await restored.read(id))!.status, "needs_reconciliation");
  assert.equal((await restored.validate(id)).status, "needs_reconciliation");
  assert.equal(await readFile(v.counter, "utf8"), "check\n");
  assert.equal((await f.scheduler.read()).state!.entries[1].status, "running");
}));

test("V2 local validation rejects scope changes and new requirements before starting fixed checks", windowsValidation, async () => fixture(async f => {
  const v = await validationFixture(f);
  await writeFile(join(f.config.checkout, "outside.txt"), "outside original scope");
  await assert.rejects(v.validator.validate(randomUUID()), /within its scope and base/);
  await unlink(join(f.config.checkout, "outside.txt"));
  await v.reviews.feedback(v.manifest.review.id, { artifactSha256: v.manifest.review.verifiedArtifactSha256, requestId: randomUUID(),
    text: "Add an unrelated feature", kind: "new_requirement", scope: "current_task" });
  await assert.rejects(v.validator.validate(randomUUID()), /new requirements/);
  await assert.rejects(access(v.counter)); assert.equal((await f.scheduler.read()).state!.entries.length, 1);
}));

test("V2 local validation holds a changed Review prefix after actual checks and preserves the claim", windowsValidation, async () => fixture(async f => {
  const gate = join(f.root, "validation-check-gate"), v = await validationFixture(f,
    `const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(gate)})){clearInterval(timer)}},50);`);
  const id = randomUUID(), running = v.validator.validate(id);
  // Observe the fixed command reaching its actual process, not a mocked callback.
  for (let attempt = 0; attempt < 600; attempt++) {
    try { await access(v.counter); break; } catch { await new Promise(resolve => setTimeout(resolve, 50)); }
  }
  await access(v.counter);
  await v.reviews.feedback(v.manifest.review.id, { artifactSha256: v.manifest.review.verifiedArtifactSha256, requestId: randomUUID(),
    text: "Another correction arrived during verification", kind: "correction", scope: "current_task" });
  await writeFile(gate, "continue");
  await assert.rejects(running, /source or checkout changed/);
  assert.equal((await f.scheduler.read()).state!.entries[1].status, "needs_reconciliation");
  assert.equal((await v.validator.read(id))!.status, "needs_reconciliation");
  assert.equal((await v.validator.validate(id)).status, "needs_reconciliation");
  assert.equal(await readFile(v.counter, "utf8"), "check\n");
  assert.equal((await readdir(join(f.config.outputDir, "revision-validations", id))).includes("candidate.json"), false);
}));


test("V2 fresh publication reuses one replay while a committed retry keeps full recovery", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID());
  const prepared = await v.publisher.prepare(randomUUID(), validated.resultRef!), human = await v.adopt(prepared);
  let reads = 0;
  const readCommitted = v.reader.readCommitted;
  v.reader.readCommitted = async ref => { reads++; return readCommitted(ref); };
  const published = await v.openPublisher().publish(prepared.adoptionRequestId, human);
  assert.equal(reads, 1, "fresh path authenticates/materializes its commit once");
  assert.equal(published.status, "published"); assert.equal(published.humanAdoption, human); assert.equal(v.registrations(), 1);
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  const retried = await v.openPublisher().publish(prepared.adoptionRequestId, human);
  assert.deepEqual(retried, published); assert.equal(reads, 4, "already committed retry retains all three committed proof traversals");
  assert.equal(v.registrations(), 2); assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));

test("V2 fresh publication exposes no success or registration when closing admission fails", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID());
  const prepared = await v.publisher.prepare(randomUUID(), validated.resultRef!), human = await v.adopt(prepared);
  let reads = 0, failed = false;
  const readCommitted = v.reader.readCommitted, admit = f.options.admit;
  v.reader.readCommitted = async ref => { reads++; return readCommitted(ref); };
  f.options.admit = async operation => {
    const result = await admit(operation);
    if (reads > 0 && !failed) { failed = true; throw Error("closing admission failed after replay"); }
    return result;
  };
  await assert.rejects(v.openPublisher().publish(prepared.adoptionRequestId, human), /closing admission failed after replay/);
  assert.equal(reads, 1); assert.equal(v.registrations(), 0);
  assert.ok(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)));
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  f.options.admit = admit;
  assert.equal((await v.openPublisher().publish(prepared.adoptionRequestId, human)).status, "published");
  assert.equal(reads, 4); assert.equal(v.registrations(), 1);
  assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
  assert.equal(await readFile(v.counter, "utf8"), "check\n");
}));

test("V2 registration failure retries through signed recovery without another replay on fresh success", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID());
  const prepared = await v.publisher.prepare(randomUUID(), validated.resultRef!), human = await v.adopt(prepared);
  let reads = 0, failed = false;
  const readCommitted = v.reader.readCommitted, register = v.reviews.registerPinnedRevision.bind(v.reviews);
  v.reader.readCommitted = async ref => { reads++; return readCommitted(ref); };
  v.reviews.registerPinnedRevision = async (...args) => {
    if (!failed) { failed = true; throw Error("current Review registration failed"); }
    return register(...args);
  };
  await assert.rejects(v.openPublisher().publish(prepared.adoptionRequestId, human), /current Review registration failed/);
  assert.equal(reads, 1); assert.equal(v.registrations(), 1);
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  assert.equal((await v.openPublisher().publish(prepared.adoptionRequestId, human)).status, "published");
  assert.equal(reads, 4); assert.equal(v.registrations(), 2);
  assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));


function installSourceScope(f: Awaited<ReturnType<typeof setup>>, failClosing = false) {
  const verify = f.options.verifyBinding;
  let depth = 0, opens = 0, closes = 0, borrowedChecks = 0, borrowedReplays = 0;
  f.options.verifyBinding = async () => { throw Error("source used the old connection verifier"); };
  f.options.withBindingReplay = async operation => {
    assert.equal(depth, 0, "source used the old connection replay"); return operation();
  };
  f.options.withConnectedRead = async read => {
    opens++; depth++; let active = true;
    try {
      const value = await read({
        verifyBinding: async review => { assert.equal(active, true); borrowedChecks++; return verify(review); },
        withBindingReplay: async operation => { assert.equal(active, true); borrowedReplays++; return operation(); },
      });
      if (failClosing) throw Error("readonly source closing rejected");
      return value;
    } finally { active = false; depth--; closes++; }
  };
  return { depth: () => depth, opens: () => opens, closes: () => closes,
    borrowedChecks: () => borrowedChecks, borrowedReplays: () => borrowedReplays };
}

test("source scope uses the borrowed binding and closes before every caller check and human sign", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validation = await v.validator.validate(randomUUID());
  const prepared = await v.publisher.prepare(randomUUID(), validation.resultRef!);
  const scope = installSourceScope(f), sign = v.humanProofs.createCommitted.bind(v.humanProofs);
  v.humanProofs.createCommitted = async receipt => { assert.equal(scope.depth(), 0); return sign(receipt); };
  const validator = versionedTaskRevisionValidator({ runner: f.options, title: v.title, reviews: v.reviews, revisionReader: v.reader });
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  const result = await validator.withCurrentCandidate(validation.resultRef!, async (_value, checkAgain) => {
    assert.equal(scope.depth(), 0); await checkAgain(); assert.equal(scope.depth(), 0);
    await checkAgain(); assert.equal(scope.depth(), 0); return v.adopt(prepared);
  });
  assert.match(result, /^user:http-review:/); assert.equal(scope.opens(), 3); assert.equal(scope.closes(), 3);
  assert.ok(scope.borrowedChecks() > 0); assert.ok(scope.borrowedReplays() > 0);
  assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
  assert.equal(await readFile(v.counter, "utf8"), "check\n");
}));

test("source scope reads a changed checkout on the next check without reusing a previous observation", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validation = await v.validator.validate(randomUUID());
  const scope = installSourceScope(f);
  const validator = versionedTaskRevisionValidator({ runner: f.options, title: v.title, reviews: v.reviews, revisionReader: v.reader });
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  await assert.rejects(validator.withCurrentCandidate(validation.resultRef!, async (_value, checkAgain) => {
    assert.equal(scope.depth(), 0); await writeFile(join(f.config.checkout, "src/result.txt"), "external source change");
    await checkAgain(); assert.fail("changed source cannot pass");
  }), /adoption source, checkout or validation lease changed/);
  assert.equal(scope.opens(), 2); assert.equal(scope.closes(), 2); assert.equal(scope.depth(), 0);
  assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
  assert.equal(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)), null);
}));

test("source scope closing rejection withholds the candidate and caller operation", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), validation = await v.validator.validate(randomUUID());
  const scope = installSourceScope(f, true); let entered = false;
  const validator = versionedTaskRevisionValidator({ runner: f.options, title: v.title, reviews: v.reviews, revisionReader: v.reader });
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  await assert.rejects(validator.withCurrentCandidate(validation.resultRef!, async () => { entered = true; }), /readonly source closing rejected/);
  assert.equal(entered, false); assert.equal(scope.opens(), 1); assert.equal(scope.closes(), 1); assert.equal(scope.depth(), 0);
  assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
}));

test("source scope host factory supplies this scoped connection instead of its original methods", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f);
  const scopedVerify = async () => true, scopedReplay = async <T>(read: () => Promise<T>) => read();
  let mismatch = false, calls = 0;
  const receiver = { contracts: new Map(), scheduler: f.options.scheduler,
    participant: { proofs: f.proofs, turnTimeoutMs: f.options.turnTimeoutMs, revisionReader: v.reader,
      authority: { withConnectedReplay: async <T>(config: VersionedTaskExecutionConfig, read: (value: unknown) => Promise<T>) => {
        assert.deepEqual(config, f.config); calls++;
        return read({ ...f.options, configSha256: mismatch ? "0".repeat(64) : f.options.configSha256,
          verifyBinding: scopedVerify, withBindingReplay: scopedReplay });
      } } } };
  const factory = (VersionedTaskService.prototype as unknown as {
    connectedOptions: (run: unknown, connected: unknown) => VersionedTaskRunnerOptions }).connectedOptions;
  const options = factory.call(receiver, { config: f.config, configSha256: f.options.configSha256 }, f.options);
  assert.equal(await options.withConnectedRead!(async binding => {
    assert.equal(binding.verifyBinding, scopedVerify); assert.equal(binding.withBindingReplay, scopedReplay); return 7;
  }), 7);
  mismatch = true; let entered = false;
  await assert.rejects(options.withConnectedRead!(async () => { entered = true; }), /registered readonly digest changed/);
  assert.equal(entered, false); assert.equal(calls, 2);
}));


test("source scope preserves an existing signed revision while checking the next candidate", windowsValidation, async () => fixture(async f => {
  const v = await publicationFixture(f), first = await v.validator.validate(randomUUID());
  const prepared = await v.publisher.prepare(randomUUID(), first.resultRef!), published = await v.publisher.publish(prepared.adoptionRequestId, await v.adopt(prepared));
  const previous = await v.reader.readCommitted(published.commitRef!);
  await v.reviews.feedback(v.manifest.review.id, { artifactSha256: previous.payload.artifactRef.slice(-64), requestId: randomUUID(),
    text: "Second correction to the same result", kind: "correction", scope: "current_task" });
  await writeFile(join(f.config.checkout, "src/result.txt"), "Second corrected result");
  const next = await v.validator.validate(randomUUID()); assert.equal(next.revision, 2);
  const scope = installSourceScope(f);
  const validator = versionedTaskRevisionValidator({ runner: f.options, title: v.title, reviews: v.reviews, revisionReader: v.reader });
  const paths = [join(f.config.outputDir, "run.jsonl"), f.config.schedulerPath, v.manifest.review.ledgerPath];
  const before = await Promise.all(paths.map(path => readFile(path)));
  await validator.withCurrentCandidate(next.resultRef!, async (value, checkAgain) => {
    assert.equal(value.request.source.revision, 2); assert.equal(scope.depth(), 0);
    await checkAgain(); assert.equal(scope.depth(), 0);
  });
  assert.equal(scope.opens(), 2); assert.equal(scope.closes(), 2); assert.ok(scope.borrowedChecks() > 0);
  assert.deepEqual(await Promise.all(paths.map(path => readFile(path))), before);
  assert.equal(await readFile(v.counter, "utf8"), "check\ncheck\n");
  assert.equal(f.trace.filter(item => item === "launch").length, 1);
}));


const replayScopeCleanups = new WeakMap<object, () => void>();
async function replayFixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  return fixture(async f => { try { await run(f); } finally { replayScopeCleanups.get(f)?.(); } });
}
function installReplayReadIsland(f: Awaited<ReturnType<typeof setup>>, failAt: number | null = null) {
  const verify = f.options.verifyBinding, replay = f.options.withBindingReplay;
  let depth = 0, opens = 0, closes = 0, borrowedChecks = 0, borrowedReplays = 0, committed = false;
  const assertOutside = () => assert.equal(depth, 0, "publication writer/sign/registration entered a readonly scope");
  const sign = f.proofs.createTaskResultRevisionReceipt;
  f.proofs.createTaskResultRevisionReceipt = async (...args) => {
    assertOutside(); const result = await sign.apply(f.proofs, args);
    if (args[0].action === "commit") committed = true;
    return result;
  };
  const schedule = f.options.scheduler.append;
  f.options.scheduler.append = async event => { assertOutside(); return schedule.call(f.options.scheduler, event); };
  const reviewAppend = FileReviewChain.prototype.append;
  FileReviewChain.prototype.append = async function(event) { assertOutside(); return reviewAppend.call(this, event); };
  const appendBinding = f.options.withBindingAppendReview;
  const runner: VersionedTaskRunnerOptions = { ...f.options,
    ...(appendBinding ? { withBindingAppendReview: async operation => { assertOutside(); return appendBinding(operation); } } : {}),
    withConnectedRead: async read => {
      // Preparation/current-candidate reads remain separate. The stored commit
      // marks the replay boundary; do not inject failures into validation.
      if (!committed) return read({ verifyBinding: verify, withBindingReplay: replay });
      const island = ++opens; depth++; let active = true;
      try {
        const result = await read({
          verifyBinding: async value => { assert.ok(active); assert.equal(depth, 1); borrowedChecks++; return verify(value); },
          withBindingReplay: async operation => { assert.ok(active); assert.equal(depth, 1); borrowedReplays++; return replay ? replay(operation) : operation(); },
        });
        if (failAt === island) throw Error(`replay read island ${island} closing rejected`);
        return result;
      } finally { active = false; depth--; closes++; }
    },
  };
  replayScopeCleanups.set(f, () => { f.proofs.createTaskResultRevisionReceipt = sign;
    f.options.scheduler.append = schedule; FileReviewChain.prototype.append = reviewAppend; });
  return { runner, assertOutside, depth: () => depth, opens: () => opens, closes: () => closes,
    borrowedChecks: () => borrowedChecks, borrowedReplays: () => borrowedReplays };
}

function lines(raw: Buffer) {
  return raw.toString("utf8").trimEnd().split("\n").filter(Boolean).map(value => JSON.parse(value) as { key: string; action?: { type?: string } });
}

async function publicationFiles(f: Awaited<ReturnType<typeof setup>>, v: Awaited<ReturnType<typeof publicationFixture>>) {
  const paths = { task: join(f.config.outputDir, "run.jsonl"), scheduler: f.config.schedulerPath, review: v.manifest.review.ledgerPath };
  return { paths, bytes: await Promise.all(Object.values(paths).map(path => readFile(path))) };
}

function assertPublishedAppendState(snapshot: Awaited<ReturnType<typeof publicationFiles>>, expected: { review: number; task: number; scheduler: number }) {
  const [task, scheduler, review] = snapshot.bytes.map(lines);
  assert.equal(review.filter(event => event.key === "task-revision:1:review" || event.key === "task-revision:1:verify").length, expected.review);
  assert.equal(task.filter(event => event.key === "task-revision:1:verify").length, expected.task);
  assert.equal(scheduler.filter(event => event.key === "task-revision:1:revalidate" || event.key === "task-revision:1:settle").length, expected.scheduler);
}

async function preparePublication(f: Awaited<ReturnType<typeof setup>>) {
  const v = await publicationFixture(f), validated = await v.validator.validate(randomUUID());
  const prepared = await v.publisher.prepare(randomUUID(), validated.resultRef!), human = await v.adopt(prepared);
  return { v, prepared, human };
}

test("replay read islands fresh publication uses three scoped reads and keeps writes outside", { ...windowsValidation, timeout: 120_000 }, async () => replayFixture(async f => {
  const { v, prepared, human } = await preparePublication(f), scope = installReplayReadIsland(f);
  const before = await publicationFiles(f, v), published = await v.openPublisher(scope.runner, scope.assertOutside).publish(prepared.adoptionRequestId, human);
  const after = await publicationFiles(f, v);
  assert.equal(published.status, "published"); assert.equal(published.reviewId, v.manifest.review.id); assert.equal(published.humanAdoption, human);
  assert.equal(scope.opens(), 3); assert.equal(scope.closes(), 3); assert.equal(scope.depth(), 0);
  assert.ok(scope.borrowedChecks() > 0); assert.ok(scope.borrowedReplays() > 0);
  assertPublishedAppendState(after, { review: 2, task: 1, scheduler: 2 });
  assert.equal(v.registrations(), 1); assert.ok(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)));
  assert.equal(after.bytes[0].subarray(0, before.bytes[0].length).equals(before.bytes[0]), true);
  assert.equal(after.bytes[1].subarray(0, before.bytes[1].length).equals(before.bytes[1]), true);
  assert.equal(after.bytes[2].subarray(0, before.bytes[2].length).equals(before.bytes[2]), true);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "turn").length, 1);
}));

test("replay read islands A closing failure leaves immutable publication bytes and signed retry repairs once", { ...windowsValidation, timeout: 120_000 }, async () => replayFixture(async f => {
  const { v, prepared, human } = await preparePublication(f), scope = installReplayReadIsland(f, 1), before = await publicationFiles(f, v);
  await assert.rejects(v.openPublisher(scope.runner, scope.assertOutside).publish(prepared.adoptionRequestId, human), /replay read island 1 closing rejected/);
  const failed = await publicationFiles(f, v); assert.deepEqual(failed.bytes, before.bytes); assert.equal(v.registrations(), 0);
  assertPublishedAppendState(failed, { review: 0, task: 0, scheduler: 0 });
  assert.ok(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)));
  assert.equal(scope.opens(), 1); assert.equal(scope.closes(), 1); assert.equal(scope.depth(), 0);
  const published = await v.openPublisher(f.options, scope.assertOutside).publish(prepared.adoptionRequestId, human), after = await publicationFiles(f, v);
  assert.equal(published.status, "published"); assert.equal(published.reviewId, v.manifest.review.id); assert.equal(v.registrations(), 1);
  assertPublishedAppendState(after, { review: 2, task: 1, scheduler: 2 });
  assert.equal(after.bytes[0].subarray(0, before.bytes[0].length).equals(before.bytes[0]), true);
  assert.equal(after.bytes[1].subarray(0, before.bytes[1].length).equals(before.bytes[1]), true);
  assert.equal(after.bytes[2].subarray(0, before.bytes[2].length).equals(before.bytes[2]), true);
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "turn").length, 1);
}));

test("replay read islands B closing failure preserves only Review suffix until signed retry", { ...windowsValidation, timeout: 120_000 }, async () => replayFixture(async f => {
  const { v, prepared, human } = await preparePublication(f), scope = installReplayReadIsland(f, 2), before = await publicationFiles(f, v);
  await assert.rejects(v.openPublisher(scope.runner, scope.assertOutside).publish(prepared.adoptionRequestId, human), /replay read island 2 closing rejected/);
  const failed = await publicationFiles(f, v); assert.equal(v.registrations(), 0); assertPublishedAppendState(failed, { review: 2, task: 0, scheduler: 0 });
  assert.equal(failed.bytes[0].equals(before.bytes[0]), true); assert.equal(failed.bytes[1].equals(before.bytes[1]), true);
  assert.equal(failed.bytes[2].subarray(0, before.bytes[2].length).equals(before.bytes[2]), true);
  assert.ok(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)));
  assert.equal(scope.opens(), 2); assert.equal(scope.closes(), 2); assert.equal(scope.depth(), 0);
  const published = await v.openPublisher(f.options, scope.assertOutside).publish(prepared.adoptionRequestId, human), after = await publicationFiles(f, v);
  assert.equal(published.status, "published"); assert.equal(published.reviewId, v.manifest.review.id); assert.equal(v.registrations(), 1);
  assertPublishedAppendState(after, { review: 2, task: 1, scheduler: 2 });
  assert.equal(await readFile(v.counter, "utf8"), "check\n"); assert.equal(f.trace.filter(item => item === "turn").length, 1);
}));

test("replay read islands C closing failure keeps signed append and retries without duplicate publication", { ...windowsValidation, timeout: 120_000 }, async () => replayFixture(async f => {
  const { v, prepared, human } = await preparePublication(f), scope = installReplayReadIsland(f, 3), before = await publicationFiles(f, v);
  await assert.rejects(v.openPublisher(scope.runner, scope.assertOutside).publish(prepared.adoptionRequestId, human), /replay read island 3 closing rejected/);
  const failed = await publicationFiles(f, v); assert.equal(v.registrations(), 0); assertPublishedAppendState(failed, { review: 2, task: 1, scheduler: 2 });
  assert.equal(failed.bytes[0].subarray(0, before.bytes[0].length).equals(before.bytes[0]), true);
  assert.equal(failed.bytes[1].subarray(0, before.bytes[1].length).equals(before.bytes[1]), true);
  assert.equal(failed.bytes[2].subarray(0, before.bytes[2].length).equals(before.bytes[2]), true);
  assert.ok(await f.proofs.readTaskResultRevisionReceiptById(revisionCommitId(v.context, 1)));
  assert.equal(scope.opens(), 3); assert.equal(scope.closes(), 3); assert.equal(scope.depth(), 0);
  const published = await v.openPublisher(f.options, scope.assertOutside).publish(prepared.adoptionRequestId, human), after = await publicationFiles(f, v);
  assert.equal(published.status, "published"); assert.equal(published.reviewId, v.manifest.review.id); assert.equal(v.registrations(), 1);
  assertPublishedAppendState(after, { review: 2, task: 1, scheduler: 2 });
  assert.deepEqual(after.bytes, failed.bytes); assert.equal(await readFile(v.counter, "utf8"), "check\n");
  assert.equal(f.trace.filter(item => item === "turn").length, 1);
}));

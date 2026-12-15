import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, resolveTaskRolePin, canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { taskExecutionConfigSha256, type VersionedTaskExecutionConfig } from "../src/server/orchestration/taskExecutionConfig.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../src/server/orchestration/taskExecutionPolicy.ts";
import { captureVersionedGitResult, captureVersionedTaskReview, pinVersionedVerifiedResult } from "../src/server/orchestration/versionedTaskReview.ts";
import { reduceVersionedTask, versionedTaskEvent, type VersionedContractRef, type VersionedTaskEvent, type VersionedTaskSnapshot } from "../src/server/orchestration/versionedTaskLedger.ts";
import { versionedTaskDispatchEnvelope } from "../src/server/orchestration/versionedTaskLedgerEvidence.ts";
import { readArchivedTaskLedgerReviewEvidence } from "../src/server/orchestration/archivedTaskLedgerReview.ts";
import type { ArchiveFileInfo, ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { versionedTaskScheduledWork, versionedTaskSchedulerEvent, versionedTaskRevisionWorkFromId } from "../src/server/orchestration/scheduler.ts";
import { bindArchivedTaskScheduler } from "../src/server/orchestration/archivedRuntimeScheduler.ts";

const QA_ROOT = "E:\\Negi-Teams\\.qa-temp";
const windows = { skip: process.platform !== "win32" };
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const at = "2026-10-11T00:00:00.000Z";

function assertFixturePath(root: string): void {
  const rel = relative(resolve(QA_ROOT), resolve(root));
  assert.ok(rel && !rel.startsWith("..") && !isAbsolute(rel), `fixture escaped QA root: ${root}`);
  assert.ok(basename(root).startsWith("archive-task-ledger-review-"), `fixture name is not isolated: ${root}`);
}

type ArchiveValue = Buffer | null;
type ArchiveReader = ReadOnlyArchive & { files: Map<string, ArchiveValue>; expire(): void };
type ArchiveFixture = {
  archive: ArchiveReader;
  files: Map<string, ArchiveValue>;
  config: VersionedTaskExecutionConfig;
  configSha256: string;
  contract: VersionedContractRef;
  plan: { text: string; outputRef: string };
  context: Buffer;
  title: string;
  taskPath: string;
  reviewPath: string;
  registrationPath: string;
  outputDir: string;
  proofRoot: string;
  reviewProofRoot: string;
  events: VersionedTaskEvent[];
  state: VersionedTaskSnapshot;
};

function git(cwd: string, args: string[]) {
  return execFileSync("git", args, { cwd, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function captureTree(root: string, files: Map<string, ArchiveValue>): Promise<void> {
  const info = await lstat(root);
  files.set(root, info.isDirectory() ? null : await readFile(root));
  if (!info.isDirectory()) return;
  for (const name of await readdir(root)) await captureTree(join(root, name), files);
}

function archiveFrom(files: Map<string, ArchiveValue>): ArchiveReader {
  let active = true;
  const normalize = (path: string) => resolve(path);
  const lookup = (path: string) => files.get(normalize(path));
  const snapshot = {
    units: [{ id: "setup", logicalRoot: [...files.keys()].find(path => /\\setup$/.test(path)) ?? "" }],
    canExecute: false as const, canApply: false as const, canRollback: false as const,
    assertActive() { if (!active) throw Error("Archive read session: expired"); },
    async readFile(path: string, limit: number) {
      this.assertActive();
      if (!Number.isSafeInteger(limit) || limit < 1) throw Error("archive limit invalid");
      const value = lookup(path);
      if (value === undefined || value === null) throw Error(`archive file missing: ${path}`);
      if (value.length > limit) throw Error("archive file exceeds bound");
      return Buffer.from(value);
    },
    async readArtifact(root: string, reference: string, limit = 2_000_000) {
      this.assertActive();
      const marker = reference.lastIndexOf("#sha256=");
      if (marker <= 0 || !isAbsolute(root) || !isAbsolute(reference.slice(0, marker))) throw Error("archive artifact reference invalid");
      const path = reference.slice(0, marker), bytes = await this.readFile(path, limit);
      if (hash(bytes) !== reference.slice(marker + 8)) throw Error("archive artifact digest differs");
      return bytes;
    },
    async names(directory: string) {
      this.assertActive();
      const prefix = normalize(directory).replace(/[\\/]$/, "") + sep;
      return [...new Set([...files.keys()].filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length).split(/[\\/]/)[0]))].sort();
    },
    async stat(path: string): Promise<ArchiveFileInfo | null> {
      this.assertActive();
      const value = lookup(path);
      if (value === undefined) return null;
      return value === null ? { kind: "directory", size: null, sha256: null } : { kind: "file", size: value.length, sha256: hash(value) };
    },
    async readConversation() { this.assertActive(); return { status: "missing" as const, conversation: null, head: null }; },
    files,
    expire() { active = false; },
  };
  return snapshot;
}

function replaceArchiveFile(f: ArchiveFixture, path: string, bytes: Buffer): void {
  assert.ok(f.archive.files.has(path), `captured archive file missing: ${path}`);
  f.archive.files.set(path, Buffer.from(bytes));
}

function taskBytes(events: VersionedTaskEvent[]): Buffer {
  return Buffer.from(events.map(event => JSON.stringify(event) + "\n").join(""));
}

async function fixture(): Promise<ArchiveFixture> {
  await mkdir(QA_ROOT, { recursive: true });
  const root = await mkdtemp(join(QA_ROOT, "archive-task-ledger-review-"));
  const setupRoot = join(root, "setup"), checkout = join(root, "checkout"), vault = join(root, "vault");
  const outputDir = join(root, "output"), proofRoot = join(root, "execution-proofs"), reviewProofRoot = join(setupRoot, "reviews");
  const contextPath = join(root, "context.txt"), snapshotPath = join(root, "contract.json"), planPath = join(root, "approved-plan.md");
  await mkdir(checkout); await mkdir(vault); await mkdir(setupRoot); await mkdir(outputDir); await mkdir(proofRoot); await mkdir(reviewProofRoot);
  git(checkout, ["init", "--quiet"]); await writeFile(join(checkout, ".gitignore"), ".env\n");
  git(checkout, ["add", ".gitignore"]); git(checkout, ["-c", "user.name=Archive Fixture", "-c", "user.email=archive@example.invalid", "commit", "--quiet", "-m", "base"]);
  const baseSha = git(checkout, ["rev-parse", "HEAD"]);
  const context = Buffer.from("original archived context"); await writeFile(contextPath, context);
  const planText = "approved archived plan"; await writeFile(planPath, planText);
  const accountRef = "account-" + "a".repeat(64), model = "archive-model", effort = "archive-effort";
  const catalog = savedSetupCodexCatalog([{ model, efforts: [effort], inputModalities: ["text"] }], at, accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "archive-profile", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef, model, effort, requiredInputModalities: ["text"] }, [catalog]);
  const profile = registry.profiles[0]!;
  for (const role of ["coordinator", "implementer"] as const)
    registry = setRoleBinding(registry, { scope: { kind: "global" }, role, profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash }, ["archive-project"]);
  const roles = { coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "archive-project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "archive-project" }) };
  const binding = createFinalizedRunBinding({ runId: "archive-ledger-run", projectId: "archive-project", taskClass: "code",
    permissionPolicy: CODE_TASK_PERMISSION_POLICY, configuration: { version: 1, hash: "b".repeat(64) }, roles,
    contractSha256: hash("original archived contract"), contextSha256: hash(context), baseSha,
    planner: { masterId: "archive-master", threadId: "archive-planner-thread", turnId: "archive-planner-turn", callId: "archive-planner-call",
      workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: "c".repeat(64), turnRequestSha256: "d".repeat(64), profileHash: profile.hash } });
  const config: VersionedTaskExecutionConfig = { schema: "negi-task-execution/2", runId: binding.runId, checkout, vault, snapshot: snapshotPath,
    outputDir, schedulerPath: join(setupRoot, "scheduler.jsonl"), binding,
    adapterLaunch: { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, executable: process.execPath },
    contextPack: { path: contextPath, sha256: hash(context) }, verification: [{ requirement: "fixed-check", program: process.execPath, args: ["--version"], timeoutMs: 1000 }],
    resources: [], approvedPlan: { proofDirectory: proofRoot, requestId: randomUUID() } };
  const contract: VersionedContractRef = { vaultId: "NT-ARCHIVE-LEDGER", version: 1, sha256: binding.contractSha256, project: binding.projectId,
    taskClass: "code", objective: "archive the original result", acceptance: ["original result remains reviewable"], baseSha, contextPack: config.contextPack,
    approvedPlan: { approvalRef: "user:http-task-plan:" + config.approvedPlan.requestId, threadId: binding.planner.threadId, turnId: binding.planner.turnId, callId: binding.planner.callId },
    scope: { in: ["docs"], out: ["other"], allowedPaths: ["docs"] }, verification: ["fixed-check"], limits: { maxAttempts: 1, timeLimitMinutes: 1 } };
  const snapshotBytes = Buffer.from(JSON.stringify({ schema: "negi-task-contract/2", contract }) + "\n"); await writeFile(snapshotPath, snapshotBytes);
  const configSha256 = taskExecutionConfigSha256(config, hash(snapshotBytes));
  const title = "元のアーカイブ結果";
  const registrationPath = join(setupRoot, "task-state", "versioned-tasks", config.runId, "registration.json");
  await mkdir(dirname(registrationPath), { recursive: true });
  await writeFile(registrationPath, JSON.stringify({ schema: "negi-task-service-registration/2", config, configSha256, title }) + "\n");
  await mkdir(join(checkout, "docs")); await writeFile(join(checkout, "docs", "archive-result.txt"), "original reviewed result 🌟\n");
  const result = await captureVersionedGitResult(checkout);
  const proofs = await HumanReviewProofStore.open(proofRoot);
  const events: VersionedTaskEvent[] = [];
  let state: VersionedTaskSnapshot | null = null;
  const append = (key: string, action: Parameters<typeof versionedTaskEvent>[3], eventAt = at) => {
    const event = versionedTaskEvent({ runId: config.runId, configSha256, binding }, key, eventAt, action);
    state = reduceVersionedTask(state, event); events.push(event); return event;
  };
  append("task:create", { type: "create", configSha256, binding, contract });
  append("task:plan", { type: "adopt_approved_plan", approvalRef: contract.approvedPlan.approvalRef, outputRef: `${planPath}#sha256=${hash(planText)}` });
  const envelope = versionedTaskDispatchEnvelope(config, configSha256, contract, planText, context.toString("utf8"));
  const attemptId = "archive-attempt", dispatchKey = "task-dispatch:archive-attempt";
  const request = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: binding.hash, attemptId, intentId: dispatchKey,
    action: "request", data: { requestSha256: envelope.requestSha256, permissionPolicySha256: binding.permissionPolicy.sha256 } });
  const artifactRoot = join(outputDir, "artifacts"); await mkdir(artifactRoot, { recursive: true });
  const requestPath = join(artifactRoot, `${attemptId}.request.json`);
  await writeFile(requestPath, JSON.stringify({ request: envelope.request, evidenceRef: request.evidenceRef }) + "\n");
  append(dispatchKey, { type: "dispatch_intent", attemptId, requestSha256: envelope.requestSha256 });
  const threadId = "archive-thread", threadKey = "task-thread:archive-attempt", threadData = { threadId };
  const thread = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: binding.hash, attemptId, intentId: dispatchKey,
    action: "thread", data: threadData });
  append(threadKey, { type: "bind_thread", attemptId, threadId, responseSha256: canonicalTaskBindingHash(threadData), evidenceRef: thread.evidenceRef });
  const settingsKey = "task-settings:archive-attempt", settingsData = { providerId: profile.providerId, model: profile.model, effort: profile.effort, accountRef: profile.accountRef };
  const settings = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: binding.hash, attemptId, intentId: dispatchKey,
    action: "settings", data: settingsData });
  append(settingsKey, { type: "observe_dispatch", attemptId, ...settingsData, responseSha256: canonicalTaskBindingHash(settingsData), evidenceRef: settings.evidenceRef });
  const turnId = "archive-turn", turnKey = "task-turn:archive-attempt", turnData = { threadId, turnId };
  const turn = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: binding.hash, attemptId, intentId: dispatchKey,
    action: "turn", data: turnData });
  append(turnKey, { type: "bind_provider", attemptId, threadId, turnId, responseSha256: canonicalTaskBindingHash(turnData), evidenceRef: turn.evidenceRef });
  const outputPath = join(artifactRoot, "archive-output.txt"), outputBytes = Buffer.from("original worker output\n"); await writeFile(outputPath, outputBytes);
  const outputRef = `${outputPath}#sha256=${hash(outputBytes)}`, usage = undefined;
  const completionData = { threadId, turnId, outputRef, status: "completed", usageSha256: canonicalTaskBindingHash(usage ?? null) } as const;
  const completion = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: binding.hash, attemptId, intentId: dispatchKey,
    action: "completion", data: completionData });
  append("task:complete", { type: "complete_attempt", attemptId, threadId, turnId, outputRef, responseSha256: canonicalTaskBindingHash(completionData), evidenceRef: completion.evidenceRef });
  const evidencePath = join(outputDir, "verification.json");
  const evidence = Buffer.from(JSON.stringify({ runId: config.runId, baseSha, baseMatches: true, changedPaths: result.files.map(file => file.path), outsideScope: [],
    requiredVerification: contract.verification, mechanicalChecksPassed: true, humanAcceptance: null, stoppedDuringVerification: false,
    checks: [...config.verification.map(item => ({ ...item, passed: true })), { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }] }) + "\n");
  await writeFile(evidencePath, evidence); const evidenceRef = `${evidencePath}#sha256=${hash(evidence)}`;
  const verification = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: binding.hash, attemptId, intentId: dispatchKey,
    action: "verification", data: { outcome: "passed", evidenceRef } });
  const verifiedState = state!;
  await pinVersionedVerifiedResult(config, configSha256, verifiedState, result, verification.evidenceRef, proofs);
  append("task:verify", { type: "verify", outcome: "passed", evidenceRef: verification.evidenceRef });
  const manifest = await captureVersionedTaskReview(config, configSha256, title, state!, proofs);
  const humanProofs = await HumanReviewProofStore.open(reviewProofRoot);
  const artifactSha256 = manifest.review.verifiedArtifactSha256;
  const reviewEvents: Array<{ key: string; at: string; action: Record<string, unknown> }> = [
    { key: "pinned-result:create", at, action: { type: "create", caseId: manifest.review.id, runId: config.runId,
      artifact: { ref: manifest.artifactRef.slice(0, manifest.artifactRef.lastIndexOf("#sha256=")), sha256: artifactSha256, objectiveId: config.runId } } },
    { key: "pinned-result:verify", at, action: { type: "verify", artifactSha256, evidenceRef: manifest.review.evidencePath, outcome: "passed" } },
  ];
  const firstFeedbackId = randomUUID();
  const firstFeedback = await humanProofs.createCommitted({ id: firstFeedbackId, action: "feedback", caseId: manifest.review.id, runId: config.runId,
    artifactSha256, verificationRef: null, data: { text: "Original evidence remains clear", kind: "praise", scope: "current_task" } });
  reviewEvents.push({ key: `http-review:${firstFeedback.id}:feedback`, at: firstFeedback.at, action: { type: "feedback", feedback: {
    id: `http-feedback:${firstFeedback.id}`, source: "user", kind: "praise", scope: "current_task", targetSha256: artifactSha256,
    textRef: `user:http-review:${firstFeedback.id}` } } });
  const acceptId = randomUUID();
  const reviewAccept = await humanProofs.createCommitted({ id: acceptId, action: "accept", caseId: manifest.review.id, runId: config.runId,
    artifactSha256, verificationRef: manifest.review.evidencePath, data: { evidenceSha256: manifest.review.evidenceSha256 } });
  reviewEvents.push({ key: `http-review:${reviewAccept.id}:accept`, at: reviewAccept.at,
    action: { type: "accept", artifactSha256, approvalRef: `user:http-review:${reviewAccept.id}` } });
  const acceptReceipt = await humanProofs.read(acceptId); assert.ok(acceptReceipt);
  append(`task-human:${acceptId}:accept`, { type: "accept", reviewer: `user:http-review:${acceptId}` }, acceptReceipt.at);
  const revokeId = randomUUID();
  const reviewRevoke = await humanProofs.createCommitted({ id: revokeId, action: "revoke", caseId: manifest.review.id, runId: config.runId,
    artifactSha256, verificationRef: null, data: { reason: "Historical acceptance withdrawn for audit" } });
  reviewEvents.push({ key: `http-review:${reviewRevoke.id}:revoke`, at: reviewRevoke.at,
    action: { type: "revoke", reasonRef: `user:http-review:${reviewRevoke.id}` } });
  const revokeReceipt = await humanProofs.read(revokeId); assert.ok(revokeReceipt);
  append(`task-human:${revokeId}:revoke`, { type: "revoke_acceptance", reasonRef: `user:http-review:${revokeId}` }, revokeReceipt.at);
  const laterFeedbackId = randomUUID();
  const laterFeedback = await humanProofs.createCommitted({ id: laterFeedbackId, action: "feedback", caseId: manifest.review.id, runId: config.runId,
    artifactSha256, verificationRef: null, data: { text: "Keep the original receipt available", kind: "correction", scope: "current_task" } });
  reviewEvents.push({ key: `http-review:${laterFeedback.id}:feedback`, at: laterFeedback.at, action: { type: "feedback", feedback: {
    id: `http-feedback:${laterFeedback.id}`, source: "user", kind: "correction", scope: "current_task", targetSha256: artifactSha256,
    textRef: `user:http-review:${laterFeedback.id}` } } });
  const taskPath = join(outputDir, "run.jsonl"), reviewPath = manifest.review.ledgerPath;
  await writeFile(taskPath, taskBytes(events));
  await writeFile(reviewPath, reviewEvents.map(event => JSON.stringify(event) + "\n").join(""));
  const files = new Map<string, ArchiveValue>(); await captureTree(setupRoot, files); await captureTree(outputDir, files); await captureTree(proofRoot, files);
  const archive = archiveFrom(files);
  assertFixturePath(root);
  await rm(root, { recursive: true, force: true });
  return { archive, files, config, configSha256, contract, plan: { text: planText, outputRef: `${planPath}#sha256=${hash(planText)}` }, context,
    title, taskPath, reviewPath, registrationPath, outputDir, proofRoot, reviewProofRoot, events, state: state! };
}

async function withFixture(operation: (fixture: ArchiveFixture) => Promise<void>): Promise<void> {
  const f = await fixture();
  try { await operation(f); } finally { f.archive.expire(); }
}

test("archived evidence replays a real HMAC Task and Review lifecycle after original roots disappear", windows, async () => withFixture(async f => {
  await assert.rejects(lstat(f.config.checkout), /ENOENT|no such file|cannot find/i);
  await assert.rejects(lstat(f.config.outputDir), /ENOENT|no such file|cannot find/i);
  const result = await readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
    plan: f.plan, context: f.context, title: f.title });
  assert.equal(result.status, "authenticated_ledger_review_inputs");
  assert.equal(result.applications?.status,"authenticated_application_history");
  assert.deepEqual(result.applications?.entries,[]);
  assert.ok(!result.missingChecks.includes("application_undo_history"));
  assert.equal(result.semanticState, "held"); assert.equal(result.ledgerState?.status, "ready_for_review");
  assert.equal(result.reviewState?.revoked?.reasonRef?.startsWith("user:http-review:"), true);
  assert.equal(result.reviewState?.acceptance?.approvalRef?.startsWith("user:http-review:"), true);
  assert.equal(result.reviewState?.feedback.length, 2); assert.equal(result.feedback.length, 2);
  assert.deepEqual(result.feedback.map(item => ({ kind: item.kind, text: item.text })), [
    { kind: "praise", text: "Original evidence remains clear" },
    { kind: "correction", text: "Keep the original receipt available" },
  ]);
  assert.ok(result.feedback.every(item => item.authenticated)); assert.equal(result.canExecute, false);
  assert.equal(result.canAccept, false); assert.equal(result.canApply, false); assert.equal(result.canRollback, false);
  assert.ok(result.ledgerBytes && result.reviewBytes); assert.ok(result.budget.reads > 0);
}));

test("archived Task binds original scheduler work, claim and verification while owner remains held", windows, async()=>withFixture(async f=>{
  const work=versionedTaskScheduledWork(f.config,f.configSha256),setupRoot=f.archive.units[0].logicalRoot;
  const rows=[{key:"original:configure",at,action:{type:"configure",maxConcurrent:1,budgetUsd:1}},
    versionedTaskSchedulerEvent(work,"original:submit",at,{type:"submit",work}),
    versionedTaskSchedulerEvent(work,"original:claim",at,{type:"claim",workId:work.id}),
    versionedTaskSchedulerEvent(work,"original:settle",at,{type:"settle",workId:work.id,outcome:"verified",evidenceRef:f.state.verification!.evidenceRef,actualCostUsd:null})];
  const encode=(values:unknown[])=>Buffer.from(values.map(row=>JSON.stringify(row)+"\n").join(""));
  let bytes=encode(rows),pending=false;
  f.archive.readRuntime=async()=>({status:pending?"held_pending_storage":"authenticated_indexed",context:{turnRoot:join(setupRoot,"task-state","master-turns"),schedulerPath:f.config.schedulerPath},
    head:{seq:10,sha256:"a".repeat(64)},schedulerSha256:hash(bytes),schedulerBytes:bytes.length,missingCount:0,stagePending:pending,schedulerMaterialized:true,bytes:Buffer.from(bytes)});
  const read=()=>readArchivedTaskLedgerReviewEvidence(f.archive,{config:f.config,configSha256:f.configSha256,contract:f.contract,plan:f.plan,context:f.context,title:f.title});
  const result=await read();assert.equal(result.runtimeScheduler?.status,"authenticated_task_scheduler");
  assert.equal(result.taskOwner?.status,"held_missing_task_owner");assert.equal(result.status,"held_ledger_review_inputs");
  assert.equal(result.runtimeScheduler?.entry?.claimKey,"original:claim");assert.equal(result.operationalState,null);
  assert.ok(result.missingChecks.includes("original_task_execution_owner"));assert.ok(!result.missingChecks.includes("original_runtime_scheduler_owner"));
  for(const key of ["canExecute","canAccept","canApply","canRollback"] as const)assert.equal(result[key],false);
  const other={...work,id:"unrelated-task",checkout:join(setupRoot,"other-checkout")},candidate=versionedTaskRevisionWorkFromId(other,other.id+":local-revision-1");
  const otherRows=[versionedTaskSchedulerEvent(other,"other:submit",at,{type:"submit",work:other}),
    versionedTaskSchedulerEvent(other,"other:claim",at,{type:"claim",workId:other.id}),
    versionedTaskSchedulerEvent(other,"other:settle",at,{type:"settle",workId:other.id,outcome:"verified",evidenceRef:"other:verification",actualCostUsd:null}),
    versionedTaskSchedulerEvent(candidate,"other:candidate:submit",at,{type:"submit",work:candidate}),
    versionedTaskSchedulerEvent(candidate,"other:candidate:claim",at,{type:"claim",workId:candidate.id})];
  for(const revision of [
    versionedTaskSchedulerEvent(candidate,"other:abandon",at,{type:"abandon_revision_candidate",workId:candidate.id,evidenceRef:"other:abandon"}),
    versionedTaskSchedulerEvent(other,"other:revalidate",at,{type:"revalidate",workId:other.id,evidenceRef:"other:revision-check",validationWorkId:candidate.id})]) {
    const journal=[...rows,...otherRows,revision];bytes=encode(journal);
    assert.equal((await read()).runtimeScheduler?.status,"authenticated_task_scheduler","unrelated revision must not hold this Task");
    pending=true;assert.equal((await read()).runtimeScheduler?.status,"held_runtime_storage");
    const wrong=structuredClone(journal);const action=wrong[3].action;assert.equal(action.type,"settle");
    if(action.type==="settle")action.evidenceRef="original:wrong-check";
    bytes=encode(wrong);await assert.rejects(read(),/original Task verification differs/);
    pending=false;await assert.rejects(read(),/original Task verification differs/);
  }
  const ownCandidate=versionedTaskRevisionWorkFromId(work,work.id+":local-revision-1");
  const ownRows=[...rows,versionedTaskSchedulerEvent(ownCandidate,"own:submit",at,{type:"submit",work:ownCandidate}),
    versionedTaskSchedulerEvent(ownCandidate,"own:claim",at,{type:"claim",workId:ownCandidate.id})];
  bytes=encode([...ownRows,versionedTaskSchedulerEvent(ownCandidate,"own:abandon",at,{type:"abandon_revision_candidate",workId:ownCandidate.id,evidenceRef:"own:abandon"})]);
  assert.equal((await read()).runtimeScheduler?.status,"held_scheduler_revision_authority");
  bytes=encode([...ownRows,versionedTaskSchedulerEvent(work,"own:revalidate",at,{type:"revalidate",workId:work.id,evidenceRef:"own:wrong-revision-check",validationWorkId:ownCandidate.id})]);
  await assert.rejects(read(),/original Task verification differs/);
  rows.push(versionedTaskSchedulerEvent(work,"original:invalidate",at,{type:"invalidate",workId:work.id,evidenceRef:"original:revision-request",reason:"correct this result"}));
  bytes=Buffer.from(rows.map(row=>JSON.stringify(row)+"\n").join(""));
  const invalidated=await read();assert.equal(invalidated.runtimeScheduler?.status,"held_task_scheduler_revision");
  assert.equal(invalidated.ledgerState?.status,"ready_for_review");assert.equal(invalidated.operationalState,null);
  const failedState={...f.state,status:"blocked" as const,verification:{...f.state.verification!,outcome:"failed" as const,evidenceRef:"original:failed-check"}};
  const failedProof=structuredClone(result.runtimeScheduler!);
  failedProof.schedulerState!.entries[0].status="failed";failedProof.schedulerState!.entries[0].evidenceRef=failedState.verification.evidenceRef;
  // Trusted component boundary: the public reader verifies Task events first.
  // This checks the independent status/evidence join for a failed fixed check.
  failedProof.status="authenticated_runtime_scheduler";
  assert.equal(bindArchivedTaskScheduler(failedProof,f.config,f.configSha256,failedState,f.events).status,"authenticated_task_scheduler");
  failedProof.schedulerState!.entries[0].evidenceRef="original:wrong-failure";
  assert.throws(()=>bindArchivedTaskScheduler(failedProof,f.config,f.configSha256,failedState,f.events),/failure evidence differs/);
  failedProof.status="held_runtime_storage";
  assert.throws(()=>bindArchivedTaskScheduler(failedProof,f.config,f.configSha256,failedState,f.events),/failure evidence differs/);
  failedProof.schedulerState!.entries[0].claimKey=null;
  assert.throws(()=>bindArchivedTaskScheduler(failedProof,f.config,f.configSha256,failedState,f.events),/lacks original scheduler claim/);
  const changed={...work,accountRef:"account-"+"f".repeat(64)};
  bytes=Buffer.from([rows[0],versionedTaskSchedulerEvent(changed,"changed:submit",at,{type:"submit",work:changed}),
    versionedTaskSchedulerEvent(changed,"changed:claim",at,{type:"claim",workId:changed.id}),
    versionedTaskSchedulerEvent(changed,"changed:settle",at,{type:"settle",workId:changed.id,outcome:"verified",evidenceRef:f.state.verification!.evidenceRef,actualCostUsd:null})]
    .map(row=>JSON.stringify(row)+"\n").join(""));
  await assert.rejects(read(),/original Task work differs/);
}));

test("archived passing Task retains publication hold before original scheduler settlement",windows,async()=>withFixture(async f=>{
  const work=versionedTaskScheduledWork(f.config,f.configSha256),setupRoot=f.archive.units[0].logicalRoot;
  const rows=[{key:"configure",at,action:{type:"configure",maxConcurrent:1,budgetUsd:1}},
    versionedTaskSchedulerEvent(work,"submit",at,{type:"submit",work}),versionedTaskSchedulerEvent(work,"claim",at,{type:"claim",workId:work.id})];
  const bytes=Buffer.from(rows.map(row=>JSON.stringify(row)+"\n").join(""));
  f.archive.readRuntime=async()=>({status:"authenticated_indexed",context:{turnRoot:join(setupRoot,"task-state","master-turns"),schedulerPath:f.config.schedulerPath},
    head:{seq:10,sha256:"a".repeat(64)},schedulerSha256:hash(bytes),schedulerBytes:bytes.length,missingCount:0,stagePending:false,schedulerMaterialized:true,bytes:Buffer.from(bytes)});
  const result=await readArchivedTaskLedgerReviewEvidence(f.archive,{config:f.config,configSha256:f.configSha256,contract:f.contract,plan:f.plan,context:f.context,title:f.title});
  assert.equal(result.runtimeScheduler?.status,"held_task_scheduler_publication");assert.equal(result.status,"held_ledger_review_inputs");
  assert.equal(result.ledgerState?.status,"ready_for_review");assert.equal(result.operationalState,null);assert.equal(result.canExecute,false);
}));

test("archived replay rejects forged request, wrong-scope HMAC, output, verification, and preview evidence", windows, async () => {
  for (const kind of ["request", "settings", "scope", "output", "verification", "preview", "review-ref"] as const) await withFixture(async f => {
    const target = kind === "request" ? join(f.outputDir, "artifacts", "archive-attempt.request.json") :
      kind === "output" ? join(f.outputDir, "artifacts", "archive-output.txt") :
      kind === "verification" ? join(f.outputDir, "verification.json") : kind === "preview" ? join(f.outputDir, "review-result.md") : null;
    if (kind === "review-ref") {
      const bytes = f.archive.files.get(f.reviewPath); assert.ok(bytes instanceof Buffer);
      const rows = bytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
      rows[0].action.artifact.ref += "-forged";
      replaceArchiveFile(f, f.reviewPath, Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join("")));
    } else if (kind === "scope") {
      const settings = f.events.find(event => event.action.type === "observe_dispatch")!;
      assert.equal(settings.action.type, "observe_dispatch");
      const oldRef = settings.action.evidenceRef;
      const id = oldRef.slice("task-execution:".length, oldRef.indexOf("#sha256="));
      const proof = join(f.proofRoot, `task-execution-${id}.json`);
      const original = f.archive.files.get(proof), key = f.archive.files.get(join(f.proofRoot, "server-signing-key"));
      assert.ok(original instanceof Buffer); assert.ok(key instanceof Buffer);
      const envelope = JSON.parse(original.toString("utf8")) as { receipt: { schema: string; data: Record<string, unknown> }; signature: string };
      envelope.receipt.data.accountRef = "account-" + "b".repeat(64);
      envelope.signature = createHmac("sha256", key).update(envelope.receipt.schema + "\0").update(JSON.stringify(envelope.receipt)).digest("hex");
      const changedProof = Buffer.from(JSON.stringify(envelope) + "\n");
      replaceArchiveFile(f, proof, changedProof);
      const changedRef = `task-execution:${id}#sha256=${hash(changedProof)}`;
      const task = f.archive.files.get(f.taskPath); assert.ok(task instanceof Buffer);
      const rows = task.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line) as VersionedTaskEvent);
      const changedRows = rows.map(event => event.key === settings.key ? { ...event,
        action: { ...event.action, evidenceRef: changedRef } } as VersionedTaskEvent : event);
      replaceArchiveFile(f, f.taskPath, taskBytes(changedRows));
    } else if (target) {
      const original = f.archive.files.get(target); assert.ok(original instanceof Buffer);
      replaceArchiveFile(f, target, Buffer.concat([original, Buffer.from(" forged")]));
    } else {
      const settings = f.events.find(event => event.action.type === "observe_dispatch")!;
      assert.equal(settings.action.type, "observe_dispatch");
      const id = settings.action.evidenceRef.slice("task-execution:".length, settings.action.evidenceRef.indexOf("#sha256="));
      const proof = join(f.proofRoot, `task-execution-${id}.json`);
      const bytes = f.archive.files.get(proof); assert.ok(bytes instanceof Buffer);
      replaceArchiveFile(f, proof, Buffer.concat([bytes, Buffer.from(" forged")]));
    }
    await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
      plan: f.plan, context: f.context, title: f.title }), /digest|signature|changed|operation evidence|receipt|preview|artifact|JSON|Review differs/i);
  });
});

test("missing signed receipt holds while retaining captured Task and Review bytes", windows, async () => withFixture(async f => {
  const requestProof = [...f.archive.files.keys()].find(path => /task-execution-.*\.json$/.test(path)); assert.ok(requestProof);
  f.archive.files.delete(requestProof);
  const result = await readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
    plan: f.plan, context: f.context, title: f.title });
  assert.equal(result.status, "held_missing_evidence"); assert.equal(result.ledgerState, null);
  assert.ok(result.missingChecks.includes("original_task_execution_owner"));
  assert.ok(result.ledgerBytes && result.reviewBytes); assert.equal(result.reference, requestProof);
}));

test("malformed human reference IDs are corruption rather than missing receipts", windows, async () => {
  for (const kind of ["task-accept", "task-revoke", "review-accept", "review-revoke", "feedback"] as const) await withFixture(async f => {
    const invalid = "user:http-review:" + "a".repeat(36);
    const path = kind.startsWith("task-") ? f.taskPath : f.reviewPath;
    const original = f.archive.files.get(path); assert.ok(original instanceof Buffer);
    const rows = original.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    const row = rows.find(event => event.action.type === (kind === "task-accept" || kind === "review-accept" ? "accept" :
      kind === "task-revoke" ? "revoke_acceptance" : kind === "review-revoke" ? "revoke" : "feedback"));
    assert.ok(row);
    if (kind === "task-accept") row.action.reviewer = invalid;
    else if (kind === "task-revoke" || kind === "review-revoke") row.action.reasonRef = invalid;
    else if (kind === "review-accept") row.action.approvalRef = invalid;
    else row.action.feedback.textRef = invalid;
    replaceArchiveFile(f, path, Buffer.from(rows.map(event => JSON.stringify(event) + "\n").join("")));
    await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256,
      contract: f.contract, plan: f.plan, context: f.context, title: f.title }), /human decision reference invalid/);
  });
});

test("future Review actions and extensions hold without masking malformed known payloads", windows, async () => withFixture(async f => {
  const original = f.archive.files.get(f.reviewPath); assert.ok(original instanceof Buffer);
  const rows = original.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const future = { key: "future-review-action", at, action: { type: "future_review_action", format: 2 } };
  const read = () => readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256,
    contract: f.contract, plan: f.plan, context: f.context, title: f.title });
  const save = (value: unknown[]) => replaceArchiveFile(f, f.reviewPath, Buffer.from(value.map(event => JSON.stringify(event) + "\n").join("")));
  save([rows[0], future, ...rows.slice(1)]);
  const held = await read(); assert.equal(held.status, "held_unknown_review_schema");
  assert.equal(held.ledgerState, null); assert.ok(held.ledgerBytes && held.reviewBytes); assert.equal(held.canExecute, false);
  const extended = structuredClone(rows); extended[1].action.futureField = { version: 2 };
  save(extended); assert.equal((await read()).status, "held_unknown_review_schema");
  const malformed = structuredClone(rows); malformed.find(row => row.action.type === "feedback").action.feedback.scope = "malformed";
  save([malformed[0], future, ...malformed.slice(1)]); await assert.rejects(read(), /Review feedback invalid/);
  const incomplete = structuredClone(rows); delete incomplete[1].action.outcome;
  save([incomplete[0], future, ...incomplete.slice(1)]); await assert.rejects(read(), /journal fields invalid/);
}));

test("structural corruption rejects before an unsupported approval hold, which retains the raw journals", windows, async () => withFixture(async f => {
  const bytes = f.archive.files.get(f.taskPath); assert.ok(bytes instanceof Buffer);
  const rows = bytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line) as VersionedTaskEvent);
  const completeIndex = rows.findIndex(event => event.action.type === "complete_attempt"); assert.ok(completeIndex > 0);
  let beforeComplete: VersionedTaskSnapshot | null = null;
  for (const event of rows.slice(0, completeIndex)) beforeComplete = reduceVersionedTask(beforeComplete, event);
  assert.ok(beforeComplete);
  const approvalId = randomUUID();
  const approval = { id: approvalId, attemptId: "archive-attempt", threadId: "archive-thread", turnId: "archive-turn",
    operation: "archive-test-operation", target: "docs/archive-result.txt", targetKnown: true, expiresAt: "2026-10-12T00:00:00.000Z" } as const;
  const requested = versionedTaskEvent(beforeComplete, `task-approval:${approvalId}`, at, { type: "request_approval", approval });
  const afterRequest = reduceVersionedTask(beforeComplete, requested);
  const decision = versionedTaskEvent(afterRequest, `task-operation:${approvalId}`, at, { type: "decide_approval", approvalId,
    attemptId: approval.attemptId, threadId: approval.threadId, turnId: approval.turnId, operation: approval.operation,
    target: approval.target, decision: "deny", approvalRef: "user:signed-operation" });
  const withApproval = [...rows.slice(0, completeIndex), requested, decision, ...rows.slice(completeIndex)];
  const forged = structuredClone(withApproval.at(-1)!); forged.key = "forged-after-unsupported"; forged.taskBinding.configSha256 = "f".repeat(64);
  replaceArchiveFile(f, f.taskPath, taskBytes([...withApproval, forged]));
  await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
    plan: f.plan, context: f.context, title: f.title }), /event differs from fixed run binding|binding mismatch|fixed binding differs/i);
  replaceArchiveFile(f, f.taskPath, taskBytes(withApproval));
  const held = await readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
    plan: f.plan, context: f.context, title: f.title });
  assert.equal(held.status, "held_operation_approval_authority"); assert.equal(held.ledgerState, null);
  assert.ok(held.ledgerBytes && held.reviewBytes); assert.equal(held.canExecute, false);
}));

test("incomplete and duplicate archive journals are rejected before any held result is returned", windows, async () => withFixture(async f => {
  const originalTask = f.archive.files.get(f.taskPath); assert.ok(originalTask instanceof Buffer);
  replaceArchiveFile(f, f.taskPath, Buffer.concat([originalTask, Buffer.from("{\"tail\":")]));
  await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
    plan: f.plan, context: f.context, title: f.title }), /incomplete journal tail/i);
  replaceArchiveFile(f, f.taskPath, originalTask);
  const review = f.archive.files.get(f.reviewPath); assert.ok(review instanceof Buffer);
  const line = review.toString("utf8").split("\n")[0]! + "\n";
  replaceArchiveFile(f, f.reviewPath, Buffer.from(review.toString("utf8") + line));
  await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
    plan: f.plan, context: f.context, title: f.title }), /duplicate event key/i);
}));

test("expired snapshots and oversized journals remain unavailable", windows, async () => {
  await withFixture(async f => {
    f.archive.expire();
    assert.throws(() => f.archive.assertActive(), /expired/);
    await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
      plan: f.plan, context: f.context, title: f.title }), /expired/);
  });
  await withFixture(async f => {
    replaceArchiveFile(f, f.taskPath, Buffer.alloc(4_000_001, 0x20));
    await assert.rejects(readArchivedTaskLedgerReviewEvidence(f.archive, { config: f.config, configSha256: f.configSha256, contract: f.contract,
      plan: f.plan, context: f.context, title: f.title }), /bound|exceeds|file kind/i);
  });
});

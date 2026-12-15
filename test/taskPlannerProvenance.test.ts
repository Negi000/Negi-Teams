import assert from "node:assert/strict";
import { test } from "node:test";
import { access, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { CodexAppServerBrain } from "../src/server/master/codexAppServerBrain.ts";
import { observeActiveDynamicCall } from "../src/server/master/appServerClient.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { TaskPlannerProvenance } from "../src/server/orchestration/taskPlannerProvenance.ts";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, type ExecutionProfileVersion } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import type { VersionedContractRef } from "../src/server/orchestration/versionedTaskLedger.ts";
import { TaskPlannerDraftAuthority, parseTaskPlannerDraft, plannerDraftId } from "../src/server/orchestration/taskPlannerDraft.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { setup, git } from "./helpers/taskAuthoringFixture.ts";
import { VersionedTaskAuthoring } from "../src/server/orchestration/versionedTaskAuthoring.ts";
import { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import { createTaskHttp } from "../src/server/orchestration/taskHttp.ts";
import { createReviewHttp } from "../src/server/orchestration/reviewHttp.ts";
import { LocalReviewService } from "../src/server/orchestration/reviewService.ts";
import type { ProcessTreeIdentity } from "../src/server/master/windowsProcessTree.ts";
import { publishStagedTaskContract } from "../src/server/orchestration/taskContractStaging.ts";
import type { VersionedTaskApprovalInput } from "../src/server/orchestration/versionedTaskAuthority.ts";
const proposal = { profile_id: "project-execution", task: { title: "Bounded proposal", objective: "Implement bounded change",
  inScope: ["one document"], outOfScope: ["publishing"], allowedPaths: ["docs/result.txt"], invariants: ["preserve existing files"],
  acceptance: ["requested document exists"], escalation: ["stop on scope change"], implementationPlan: ["Read original contract", "Implement bounded change"],
  references: [{ id: "spec", version: 1, sha256: "a".repeat(64) }], maxAttempts: 1, timeLimitMinutes: 5 } };

// A child Node process speaks the protocol; no Codex executable/model is used.
const provider = String.raw`
let buffer="",thread,active=false;
const mode=process.argv[1];
const changedAccount=()=>active&&(mode==="changed"||(mode==="publication-account-change"&&require("node:fs").existsSync(process.argv[4])));
const send=value=>process.stdout.write(JSON.stringify(value)+"\n");
process.stdin.on("data",chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf("\n"))>=0){
 const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
 if(message.id===undefined)continue;
 if(!message.method){
  require("node:fs").writeFileSync(process.argv[2],JSON.stringify(message));
  send({method:"item/completed",params:{threadId:"thread",turnId:"turn",item:{type:"agentMessage",phase:"final_answer",text:"proposal checked"}}});
  send({method:"turn/completed",params:{threadId:"thread",turn:{id:"turn",status:"completed"}}});continue;
 }
 let result={};
 if(message.method==="initialize")result={userAgent:"fixture-planner"};
 if(message.method==="account/read")result={account:{type:"chatgpt",id:changedAccount()?"private-b":"private-a"},requiresOpenaiAuth:true};
 if(message.method==="account/rateLimits/read")result={accountId:changedAccount()?"private-b":"private-a"};
 if(message.method==="model/list")result={data:[{model:"fixture-model",supportedReasoningEfforts:[{reasoningEffort:"medium"}],inputModalities:["text"]},...(mode==="override"?[{model:"fixture-next-model",supportedReasoningEfforts:[{reasoningEffort:"high"}],inputModalities:["text"]}]:[])],nextCursor:null};
 if(message.method==="thread/start"){
  thread={id:"thread",cwd:message.params.cwd,model:"fixture-model",modelProvider:"openai",reasoningEffort:"medium",ephemeral:false,status:{type:"idle"},turns:[]};
  result={cwd:thread.cwd,model:thread.model,modelProvider:thread.modelProvider,reasoningEffort:"medium",approvalPolicy:"on-request",approvalsReviewer:"user",sandbox:{type:"readOnly",networkAccess:false},thread};
  if(mode==="missing-effort"){delete result.reasoningEffort;delete thread.reasoningEffort;}
 }
 if(message.method==="thread/read")result={thread};
 if(message.method==="thread/turns/list")result={data:[],nextCursor:null};
 if(message.method==="turn/start"){active=true;result={turn:{id:"turn"}};}
 send({id:message.id,result});
 if(message.method==="turn/start"){
  send({method:"turn/started",params:{threadId:"thread",turn:{id:"turn",status:"inProgress"}}});
  send({id:"tool-rpc",method:"item/tool/call",params:{threadId:"thread",turnId:"turn",callId:"call",tool:"negi_propose_task",arguments:JSON.parse(process.argv[3])}});
 }
}});
`;

async function fixture(mode: string, run: (f: {
  brain: CodexAppServerBrain; proofs: HumanReviewProofStore; provenance: TaskPlannerProvenance;
  wire: string; dir: string; getInvocations: () => number; registry: ReturnType<typeof emptyModelRegistry>;
  catalog: ReturnType<typeof savedSetupCodexCatalog>;
  failures: string[];
  proposal: typeof proposal; configuration: LocalProjectConfiguration; drafts: TaskPlannerDraftAuthority;
  repo: string; spec: string; apply: (change: unknown) => Promise<unknown>;
  reopen: (profile: ExecutionProfileVersion | (() => ExecutionProfileVersion)) => TaskPlannerProvenance;
  forgetCatalog: () => void;
}) => Promise<void>) {
  const old = await setup(); await old.tasks.close();
  const dir = old.root, cwd = old.repo, state = join(dir, "state"), turnRoot = join(state, "turns");
  await mkdir(state);
  const local = await LocalProjectSetup.open(join(dir, "settings"), [old.repo]);
  const settings = { id: "stable-project", title: "Original project", project: "fixture", repository: old.repo,
    vault: old.vault, executable: process.execPath, allowedPaths: ["docs"], astra: old.config.astra, sol: old.config.sol,
    verification: old.config.verification, maxAttempts: 1, timeLimitMinutes: 5 };
  const initial = await local.preview(settings); await local.save(initial.settings, initial.hash, randomUUID());
  const configuration = await LocalProjectConfiguration.open(local);
  const scheduler = new FileScheduler(join(state, "scheduler.jsonl"));
  const conversations = new MasterConversationAuthority({ root: join(state, "conversations"), turnRoot, masterId: "master", scheduler });
  const proofs = await HumanReviewProofStore.open(join(local.root, "authoring", "approvals"));
  const accountRef = await local.accountReference("openai", "private-a");
  const catalog = savedSetupCodexCatalog([{ model: "fixture-model", efforts: ["medium"], inputModalities: ["text"] },
    ...(mode === "override" ? [{ model: "fixture-next-model", efforts: ["high"], inputModalities: ["text"] }] : [])], new Date().toISOString(), accountRef);
  const apply = async (change: unknown) => {
    const current = (await configuration.current())!, preview = await configuration.preview(change, current.hash, [catalog]);
    return configuration.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
  };
  await apply({ kind: "register_profile", profile: { id: "chosen", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model: "fixture-model", effort: "medium", requiredInputModalities: ["text"] } });
  const registered = (await configuration.current())!;
  if (registered.schema !== "negi-project-configuration/2") throw Error("registry missing");
  const profile = registered.modelRegistry.profiles[0]!;
  for (const role of ["coordinator", "implementer"] as const) await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
    profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
  if (mode === "override") await apply({ kind: "register_profile", profile: { id: "worker-next", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model: "fixture-next-model", effort: "high", requiredInputModalities: ["text"] } });
  await apply({ kind: "upsert", settings: { ...settings, title: "Registered execution version" } });
  const current = (await configuration.current())!;
  if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
  const registry = current.modelRegistry, actualProposal = { ...structuredClone(proposal), profile_id: current.projects[0]!.executionId };
  actualProposal.task.references = mode === "invalid-references" ? [] : old.fields.references;
  let observedCatalog: typeof catalog | null = null;
  const lateCatalog = mode === "late-catalog";
  const drafts = new TaskPlannerDraftAuthority({ configuration, bootHash: current.hash,
    catalogs: lateCatalog ? () => observedCatalog ? [observedCatalog] : [] : [catalog] });
  const provenance = new TaskPlannerProvenance({ proofs, conversations, turnRoot, masterId: "master",
    profile: lateCatalog ? () => { assert.ok(observedCatalog, "profile cannot be selected before provider discovery"); return profile; } : profile,
    ...(lateCatalog ? { reviewAvailable: true as const } : {}), drafts });
  const failures: string[] = [], record = provenance.record.bind(provenance);
  provenance.record = async (...args) => { try { return await record(...args); } catch (error) { failures.push(String(error)); throw error; } };
  let invocations = 0;
  const wire = join(dir, "wire.json");
  const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", provider, mode, wire, JSON.stringify(actualProposal), join(dir, "account-switch")], effort: "medium", turnTimeoutMs: 30000,
    conversations, masterId: "master", subscriptionOnly: true, accountReference: id => local.accountReference("openai", id), plannerProvenance: provenance,
    ...(lateCatalog ? { onModelCatalog: (models, accountRef) => { observedCatalog = savedSetupCodexCatalog(models, new Date().toISOString(), accountRef); } } : {}),
    admission: { reserve: request => conversations.admitTurn({ ...request, requestId: randomUUID() }, { resident: true }),
      assertStorageCompatible: () => conversations.assertStorageCompatible(), withStorage: operation => conversations.withStorage(operation) },
    taskTools: { definitions: [{ type: "function", name: "negi_propose_task", description: "Propose", inputSchema: {} }],
      invoke: async () => {
        invocations++;
        assert.equal((await readdir(proofs.root)).filter(name => name.startsWith("task-planner-")).length, 1, "receipt precedes authoring side effects");
        return { success: true, text: JSON.stringify({ draftId: "draft", executionStarted: false }) };
      } } });
  try {
    await brain.start({ cwd, model: "fixture-model", permissionMode: "plan", systemPrompt: null, mcpConfigPath: null, controlMcp: null, resumeSessionId: null, extraArgs: [] });
    await run({ brain, proofs, provenance, wire, dir, getInvocations: () => invocations, registry, catalog, failures,
      proposal: actualProposal, configuration, drafts, repo: old.repo, spec: old.spec, apply,
      reopen: profile => new TaskPlannerProvenance({ proofs, conversations, turnRoot, masterId: "master", profile, drafts }),
      forgetCatalog: () => { observedCatalog = null; } });
  } finally { await brain.stop(); await old.close(); }
}

async function finish(brain: CodexAppServerBrain) {
  const result = await brain.send({ text: "create bounded proposal" }); assert.equal(result.acked, true);
  for await (const event of brain.events()) if (event.kind === "turnEnd") { assert.equal(event.ok, true); return; }
  assert.fail("turn did not finish");
}

test("live provider discovery supplies the startup planner and authenticated review link", async () => fixture("late-catalog", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), view = JSON.parse(reply.result.contentItems[0].text);
  assert.equal(reply.result.success, true, f.failures.join("\n"));
  assert.equal(view.reviewAvailable, true); assert.equal(view.url, `/task-plans/v2?id=${view.draftId}`);
  assert.equal(view.executionStarted, false); assert.equal(f.getInvocations(), 0);
  const saved = await f.provenance.savedDraft(view.plannerEvidenceRef);
  assert.equal(saved.roles.coordinator.profile.model, "fixture-model");
  assert.equal(saved.catalogs[0].accountRef, f.catalog.accountRef);
  // Replay needs only original artifacts, even when today's provider is absent.
  f.forgetCatalog();
  const replay = f.reopen(() => { throw Error("current provider is unavailable"); });
  assert.deepEqual(await replay.savedDraft(view.plannerEvidenceRef), saved);
}));

test("planner replay uses the historical conversation source while live recording keeps the normal status", async () => {
  const status = MasterConversationAuthority.prototype.status, sourceStatus = MasterConversationAuthority.prototype.sourceStatus;
  let live = 0, historical = 0;
  MasterConversationAuthority.prototype.status = async function (this: MasterConversationAuthority, requestId: string) { live++; return status.call(this, requestId); };
  MasterConversationAuthority.prototype.sourceStatus = async function (this: MasterConversationAuthority, requestId: string) { historical++; return sourceStatus.call(this, requestId); };
  try {
    await fixture("stable", async f => {
      await finish(f.brain);
      const reply = JSON.parse(await readFile(f.wire, "utf8")), view = JSON.parse(reply.result.contentItems[0].text);
      assert.equal(reply.result.success, true, f.failures.join("\n")); assert.ok(live > 0, "live record must use public status");
      await f.provenance.savedDraft(view.plannerEvidenceRef);
      assert.ok(historical > 0, "saved replay must use historical source");
    });
  } finally {
    MasterConversationAuthority.prototype.status = status;
    MasterConversationAuthority.prototype.sourceStatus = sourceStatus;
  }
});

test("live planner callback saves one V2 draft without legacy authoring and verifies original immutable pins", async () => fixture("stable", async f => {
  await finish(f.brain); assert.equal(f.getInvocations(), 0, "V2 draft must not create a second legacy draft");
  const reply = JSON.parse(await readFile(f.wire, "utf8")); assert.equal(reply.result.success, true);
  const result = JSON.parse(reply.result.contentItems[0].text), evidenceRef = result.plannerEvidenceRef;
  assert.equal(result.saved, true, f.failures.join("\n")); assert.equal(result.executionStarted, false);
  const receipt = await f.proofs.readTaskPlannerReceipt(evidenceRef), data = receipt.data;
  const proposal = f.proposal, draft = parseTaskPlannerDraft(JSON.parse(data.draftJson));
  assert.equal(receipt.schema, "negi-task-planner-receipt/2");
  assert.equal(result.draftId, receipt.id); assert.equal(result.runId, draft.runId); assert.equal(result.title, proposal.task.title);
  assert.equal(result.humanConfirmationRequired, true); assert.equal(result.reviewAvailable, false); assert.equal(result.url, null);
  assert.equal(Object.hasOwn(result, "configuration"), false); assert.equal(Object.hasOwn(result, "sources"), false);
  assert.equal(Object.hasOwn(result, "proposal"), false); assert.ok(Buffer.byteLength(JSON.stringify(result)) < 2000);
  assert.equal(await f.proofs.createTaskPlannerDraftReceipt(data), evidenceRef, "exact retry reuses original immutable draft and receipt");
  const secondCall = { ...data, callId: "second-call" };
  const secondDraft = { ...draft, runId: `task-${plannerDraftId(secondCall)}` };
  await assert.rejects(f.proofs.createTaskPlannerDraftReceipt({ ...secondCall, draftJson: JSON.stringify(secondDraft) }), /turn already owns/);
  assert.equal((await readdir(f.proofs.root)).filter(name => name.startsWith("task-planner-")).length, 1);
  assert.equal(JSON.stringify(receipt).includes("private-a"), false);
  const coordinator = resolveTaskRolePin(f.registry, [f.catalog], { role: "coordinator", projectId: "stable-project" });
  await assert.rejects(f.drafts.withDraft(proposal, secondCall, coordinator.profile.hash, async () => assert.fail("second draft published"),
    () => f.proofs.assertTaskPlannerTurnAvailable(secondCall)), /turn already owns/);
  await assert.rejects(access(join(f.configuration.setup.root, "authoring", "runs", secondDraft.runId)), { code: "ENOENT" });
  const implementer = resolveTaskRolePin(f.registry, [f.catalog], { role: "implementer", projectId: "stable-project" });
  const binding = createFinalizedRunBinding({ runId: draft.runId, projectId: "stable-project", taskClass: "code",
    permissionPolicy: { id: "code-default", sha256: "1".repeat(64) }, configuration: draft.configuration, roles: { coordinator, implementer },
    contractSha256: "3".repeat(64), contextSha256: "4".repeat(64), baseSha: draft.baseSha,
    planner: { masterId: data.masterId, threadId: data.threadId, turnId: data.turnId, callId: data.callId, workId: data.workId,
      settingsSha256: data.settingsSha256, turnRequestSha256: data.turnRequestSha256, profileHash: data.profileHash } });
  const task = proposal.task;
  const contract: VersionedContractRef = { vaultId: "task-source", version: 1, sha256: binding.contractSha256, project: "vault-namespace", objective: task.objective,
    acceptance: task.acceptance, baseSha: binding.baseSha, taskClass: "code", contextPack: { path: join(f.dir, "context"), sha256: binding.contextSha256 },
    approvedPlan: { approvalRef: "user:fixture", threadId: data.threadId, turnId: data.turnId, callId: data.callId },
    scope: { in: task.inScope, out: task.outOfScope, allowedPaths: task.allowedPaths }, invariants: task.invariants, escalation: task.escalation,
    limits: { maxAttempts: task.maxAttempts, timeLimitMinutes: task.timeLimitMinutes }, sourceNotes: draft.sources };
  const request = { binding, contract, proposal, projectExecutionId: proposal.profile_id, catalogsRef: draft.catalogsRef,
    plan: { text: "Read original contract\nImplement bounded change", outputRef: "not-authority" }, evidenceRef };
  assert.notEqual(binding.projectId, proposal.profile_id);
  assert.equal(await f.provenance.verify(request), true);
  assert.equal(await f.provenance.verify({ ...request, catalogsRef: "different-catalog" }), false);
  await assert.rejects(f.drafts.assertProofStore(join(f.dir, "state")), /original authoring proof store/);
  const withoutCatalog = new TaskPlannerDraftAuthority({ configuration: f.configuration, bootHash: draft.configuration.hash, catalogs: [] });
  assert.deepEqual((await withoutCatalog.loadArtifacts(draft)).catalogs, [f.catalog], "restart uses saved catalog rather than a current in-memory observation");
  const catalogPath = draft.catalogsRef.split("#sha256=")[0]!, catalogBytes = await readFile(catalogPath);
  await writeFile(catalogPath, "[]"); assert.equal(await f.provenance.verify(request), false);
  await writeFile(catalogPath, catalogBytes);
  assert.equal(await f.provenance.verify({ ...request, binding: { ...binding, runId: "another-run" } }), false, "one call cannot authorize a second run");
  const movedBase = { ...draft, baseSha: "5".repeat(40) };
  await assert.rejects(f.proofs.createTaskPlannerDraftReceipt({ ...data, draftJson: JSON.stringify(movedBase) }), /already owns a different/);
  assert.equal(await f.provenance.verify({ ...request, binding: { ...binding, baseSha: movedBase.baseSha }, contract: { ...contract, baseSha: movedBase.baseSha } }), false);
  assert.equal(await f.provenance.verify({ ...request, binding: { ...binding, configuration: { ...binding.configuration, version: binding.configuration.version + 1 } } }), false);
  assert.equal(await f.provenance.verify({ ...request, contract: { ...contract, sourceNotes: draft.sources.map(source => ({ ...source, path: "other.md" })) } }), false);
  const origin = { masterId: data.masterId, threadId: data.threadId, turnId: data.turnId, callId: data.callId };
  const traversal = structuredClone(proposal); traversal.task.allowedPaths = ["docs/../outside"];
  await assert.rejects(f.drafts.withDraft(traversal, origin, coordinator.profile.hash, async () => assert.fail("invalid path admitted")), /scope or limits/);
  await writeFile(join(f.repo, "docs", "base.txt"), "next committed baseline\n");
  git(f.repo, ["add", "."]); git(f.repo, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "next baseline"]);
  await assert.rejects(f.drafts.withDraft(proposal, origin, coordinator.profile.hash, saved =>
    f.proofs.createTaskPlannerDraftReceipt({ ...data, draftJson: JSON.stringify(saved) })), /already owns a different/,
    "same live call cannot be rebound to a later actual Git baseline");
  const verifyPlanner = f.provenance.verify;
  assert.equal(await verifyPlanner(request), true, "host may register the verifier callback directly");
  assert.equal(await f.provenance.verify({ ...request, projectExecutionId: "different-execution" }), false);
  const old = coordinator.profile, updated = registerExecutionProfile(f.registry, { id: old.id, version: 2,
    adapterId: old.adapterId, adapterVersion: old.adapterVersion, providerId: old.providerId, accountRef: old.accountRef,
    model: old.model, effort: old.effort, requiredInputModalities: old.requiredInputModalities }, [f.catalog]);
  const next = updated.profiles.find(profile => profile.version === 2)!;
  assert.notEqual(next.hash, old.hash);
  await f.apply({ kind: "register_profile", profile: { id: next.id, version: next.version, adapterId: next.adapterId,
    adapterVersion: next.adapterVersion, providerId: next.providerId, accountRef: next.accountRef,
    model: next.model, effort: next.effort, requiredInputModalities: next.requiredInputModalities } });
  for (const role of ["coordinator", "implementer"] as const) await f.apply({ kind: "set_role_binding", binding: {
    scope: { kind: "global" }, role, profileId: next.id, profileVersion: next.version, profileHash: next.hash } });
  assert.equal(await f.reopen(next).verify(request), true, "current profile changes do not rewrite original planner pins");
  assert.deepEqual((await withoutCatalog.loadArtifacts(draft)).roles, { coordinator, implementer });
  await assert.rejects(f.drafts.withDraft(proposal, origin, next.hash, async () => assert.fail("old boot admitted")), /再起動/);
  assert.equal(await f.provenance.verify({ ...request, plan: { ...request.plan, text: "changed" } }), false);
  assert.equal(await f.provenance.verify({ ...request, binding: { ...binding, planner: { ...binding.planner, callId: "invented" } } }), false);
  assert.equal(await f.provenance.verify({ ...request, contract: { ...contract, objective: "different contract with same plan" } }), false);
  assert.equal(await f.provenance.verify({ ...request, contract: { ...contract, sourceNotes: [] } }), false);
  const transplanted = structuredClone(proposal); transplanted.task.objective = "different contract with same plan";
  assert.equal(await f.provenance.verify({ ...request, proposal: transplanted, contract: { ...contract, objective: transplanted.task.objective } }), false);
  assert.equal(await f.provenance.verify({ ...request, proposal: { ...proposal, unknown: true } }), false);
  await assert.rejects(f.proofs.readTaskExecutionReceipt(evidenceRef), /reference invalid/);
  assert.equal(await f.proofs.read(receipt.id), null);
  const proofPath = join(f.proofs.root, `task-planner-${receipt.id}.json`), original = await readFile(proofPath);
  const envelope = JSON.parse(original.toString()); envelope.receipt.data.model = "forged";
  const tampered = JSON.stringify(envelope) + "\n"; await writeFile(proofPath, tampered);
  const changedRef = evidenceRef.split("#sha256=")[0] + "#sha256=" + createHash("sha256").update(tampered).digest("hex");
  await assert.rejects(f.proofs.readTaskPlannerReceipt(changedRef), /signature invalid/);
  await writeFile(proofPath, original);
  await writeFile(data.requestRef.split("#sha256=")[0], "changed input\n");
  assert.equal(await f.provenance.verify(request), false);
}));

test("saved draft survives source change during publication and reports reconciliation without legacy authoring", async () => fixture("stable", async f => {
  const create = f.proofs.createTaskPlannerDraftReceipt.bind(f.proofs);
  f.proofs.createTaskPlannerDraftReceipt = async data => {
    const reference = await create(data);
    await writeFile(f.spec, (await readFile(f.spec, "utf8")) + "\nchanged after draft publication\n");
    return reference;
  };
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")); assert.equal(reply.result.success, false);
  const result = JSON.parse(reply.result.contentItems[0].text);
  assert.equal(result.saved, true); assert.equal(result.requiresReconciliation, true); assert.equal(result.noAutomaticRetry, true);
  assert.equal(result.executionStarted, false); assert.equal(f.getInvocations(), 0);
  const saved = await f.provenance.savedDraft(result.plannerEvidenceRef);
  assert.equal(saved.id, result.draftId); assert.deepEqual(saved.proposal, f.proposal);
}));

test("lost publication acknowledgement preserves one draft and reports unknown rather than unsaved", async () => fixture("stable", async f => {
  const create = f.proofs.createTaskPlannerDraftReceipt.bind(f.proofs);
  f.proofs.createTaskPlannerDraftReceipt = async data => { await create(data); throw Error("fixture acknowledgement lost"); };
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), result = JSON.parse(reply.result.contentItems[0].text);
  assert.equal(reply.result.success, false); assert.equal(result.saved, "unknown"); assert.equal(result.plannerEvidenceRef, null);
  assert.equal(result.requiresReconciliation, true); assert.equal(result.noAutomaticRetry, true); assert.equal(result.executionStarted, false);
  assert.equal(result.inputReason, undefined);
  assert.equal(f.getInvocations(), 0);
  assert.deepEqual((await readdir(f.proofs.root)).filter(name => name.startsWith("task-planner-")), [`task-planner-${result.draftId}.json`]);
  const reopened = f.reopen(f.registry.profiles[0]!);
  const recovered = await reopened.recoverDraft(result.draftId);
  assert.ok(recovered); assert.equal(recovered.id, result.draftId); assert.deepEqual(recovered.proposal, f.proposal);
  assert.deepEqual(recovered.catalogs, [f.catalog]); assert.deepEqual(recovered.roles.coordinator.profile, f.registry.profiles[0]);
  assert.equal(await reopened.recoverDraft(randomUUID()), null);
}));

test("invalid proposal reports the rejected input before saving and cannot invoke legacy authoring", async () => fixture("invalid-references", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), result = JSON.parse(reply.result.contentItems[0].text);
  assert.equal(reply.result.success, false);
  assert.deepEqual(result, { error: "計画案の参照欄が無効です。読み取った資料のID、版、SHA-256を重複なく指定してください。",
    saved: false, inputReason: "references", executionStarted: false, noAutomaticRetry: true });
  assert.equal(f.getInvocations(), 0);
  assert.equal((await readdir(f.proofs.root)).some(name => name.startsWith("task-planner-")), false);
}));

test("failed public view after commit returns the exact saved draft identity for recovery", async () => fixture("stable", async f => {
  f.provenance.savedDraftView = async () => { throw Error("fixture saved view unavailable"); };
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), result = JSON.parse(reply.result.contentItems[0].text);
  assert.equal(reply.result.success, false); assert.equal(result.saved, true); assert.equal(result.requiresReconciliation, true);
  assert.equal(result.noAutomaticRetry, true); assert.equal(result.executionStarted, false); assert.equal(f.getInvocations(), 0);
  const recovered = await f.reopen(f.registry.profiles[0]!).recoverDraft(result.draftId);
  assert.ok(recovered); assert.equal(recovered.plannerEvidenceRef, result.plannerEvidenceRef);
}));

test("account change during publication preserves the original draft and requires reconciliation", async () => fixture("publication-account-change", async f => {
  const create = f.proofs.createTaskPlannerDraftReceipt.bind(f.proofs);
  f.proofs.createTaskPlannerDraftReceipt = async data => {
    const reference = await create(data); await writeFile(join(f.dir, "account-switch"), "switch"); return reference;
  };
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), result = JSON.parse(reply.result.contentItems[0].text);
  assert.equal(reply.result.success, false); assert.equal(result.saved, true); assert.equal(result.requiresReconciliation, true);
  assert.equal(result.noAutomaticRetry, true); assert.equal(result.executionStarted, false); assert.equal(f.getInvocations(), 0);
  assert.match(f.failures.join("\n"), /publication requires reconciliation/);
  const receipt = await f.proofs.readTaskPlannerReceipt(result.plannerEvidenceRef);
  assert.equal(receipt.data.accountRef, f.registry.profiles[0]!.accountRef);
}));

test("changed account holds proposal before authoring or planner receipt publication", async () => fixture("changed", async f => {
  await finish(f.brain); assert.equal(f.getInvocations(), 0);
  assert.match(f.failures.join("\n"), /observed coordinator differs/);
  const reply = JSON.parse(await readFile(f.wire, "utf8")); assert.equal(reply.result.success, false);
  assert.equal(JSON.parse(reply.result.contentItems[0].text).saved, false);
  assert.equal((await readdir(f.proofs.root)).filter(name => name.startsWith("task-planner-")).length, 0);
}));

test("missing effective effort cannot mint planner evidence", async () => {
  await assert.rejects(fixture("missing-effort", async () => assert.fail("startup must be held")), /conversation|held|照合/);
});

test("well-formed caller IDs cannot forge the live provider capability", () => {
  assert.throws(() => observeActiveDynamicCall({ kind: "live-codex-tool-call" }, {
    threadId: "thread", turnId: "turn", callId: "call", tool: "negi_propose_task", arguments: {} }), /no matching live/);
});

test("saved live V2 draft composes exact review, human approval and one recoverable checkout with original model pins", async () => fixture("stable", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), saved = JSON.parse(reply.result.contentItems[0].text);
  const knowledgeProofDirectory = join(f.configuration.setup.root, "knowledge");
  await HumanReviewProofStore.open(knowledgeProofDirectory);
  const options = { configuration: f.configuration, bootHash: (await f.configuration.current())!.hash,
    proofs: f.proofs, planner: f.provenance, versionedTasks: true as const, knowledgeProofDirectory };
  const authoring = new VersionedTaskAuthoring(options), review = await authoring.review(saved.draftId);
  assert.equal(review.requestId, saved.draftId); assert.equal(review.executionStarted, false);
  assert.equal(review.binding.roles.implementer.profile.model, "fixture-model");
  const root = join(f.configuration.setup.root, "authoring", "runs", saved.runId);
  const input = JSON.parse(await readFile(join(root, "execution.json"), "utf8")) as VersionedTaskApprovalInput;
  assert.ok(input.compilerManifestRef?.startsWith(join(root, "compiler", "manifest.json") + "#sha256="));
  assert.ok(input.knowledgeSelectionRef?.startsWith(join(root, "knowledge.json") + "#sha256="));
  const selectedKnowledge = JSON.parse(await readFile(join(root, "knowledge.json"), "utf8"));
  assert.deepEqual(selectedKnowledge.lessons, []); assert.deepEqual(selectedKnowledge.receipts, []);
  const { knowledgeSelectionRef: _selectionRef, ...unselected } = input;
  await assert.rejects(authoring.authority.preview(unselected), /requires fixed Knowledge selection/);
  const { compilerManifestRef: _compilerManifestRef, ...unretained } = input;
  await assert.rejects(authoring.authority.preview(unretained), /new staged approval requires retained compiler/);
  const { stagedTaskRef: _stagedTaskRef, stagingRef: _stagingRef, ...unstaged } = unretained;
  await assert.rejects(authoring.authority.preview(unstaged), /new staged approval requires retained compiler/);
  await assert.rejects(authoring.authority.confirm(unstaged, review.previewSha256), /new staged approval requires retained compiler/);
  assert.equal(await f.proofs.read(saved.draftId), null);
  const taskPath = join(input.config.vault, "80_Tasks", `NT-TASK-${saved.draftId}.md`);
  await assert.rejects(access(taskPath)); await assert.rejects(access(input.config.checkout));
  await assert.rejects(authoring.authority.completeStaged(input, review.previewSha256), /ENOENT/);
  assert.equal((await authoring.review(saved.draftId)).previewSha256, review.previewSha256);
  await assert.rejects(new VersionedTaskAuthoring({ ...options, versionedTasks: undefined }).confirm(saved.draftId, review.previewSha256), /writer is held/);
  await assert.rejects(authoring.confirm(saved.draftId, "0".repeat(64)), /preview changed/);
  await assert.rejects(access(taskPath));
  // A lost acknowledgement after receipt publication does not approve twice or
  // resend the original planner call. Reopening finishes those exact artifacts.
  const complete = authoring.authority.completeStaged.bind(authoring.authority);
  authoring.authority.completeStaged = async () => { throw Error("lost approval acknowledgement"); };
  await assert.rejects(authoring.confirm(saved.draftId, review.previewSha256), /lost approval acknowledgement/);
  const approvedReceipt = await f.proofs.read(saved.draftId);
  assert.equal(approvedReceipt?.data.domain, "task-authoring-v2");
  assert.equal(approvedReceipt?.data.compilerManifestRef, input.compilerManifestRef);
  assert.equal(approvedReceipt?.data.knowledgeSelectionRef, input.knowledgeSelectionRef);
  assert.deepEqual(await authoring.status(saved.draftId), { registered: false, status: "confirmation_pending", executionStarted: false });
  await assert.rejects(access(taskPath)); await assert.rejects(access(input.config.checkout));
  authoring.authority.completeStaged = complete;
  const prepared = await new VersionedTaskAuthoring(options).confirm(saved.draftId, review.previewSha256);
  assert.equal(prepared.status, "prepared"); assert.equal(prepared.executionStarted, false);
  assert.equal(await readFile(taskPath, "utf8"), await readFile(join(root, "task.md"), "utf8"));
  assert.equal(git(input.config.checkout, ["rev-parse", "HEAD"]), input.config.binding.baseSha);
  assert.equal((await authoring.authority.connect(prepared.config)).contract.vaultId, `NT-TASK-${saved.draftId}`);
  const receiptPath = join(f.proofs.root, `${saved.draftId}.json`), receiptBytes = await readFile(receiptPath);
  const retainedPath = join(root, "compiler", "negi_vault.py"), retainedBytes = await readFile(retainedPath);
  await writeFile(retainedPath, Buffer.concat([retainedBytes, Buffer.from("\n# tampered retained compiler\n")]));
  await assert.rejects(new VersionedTaskAuthoring(options).authority.load(prepared.config), /Retained Task compiler source hash differs/);
  assert.deepEqual(await readFile(receiptPath), receiptBytes, "failed replay must not rewrite original approval");
  await writeFile(retainedPath, retainedBytes);
  assert.equal((await new VersionedTaskAuthoring(options).authority.load(prepared.config)).configSha256, prepared.configSha256);
  // Simulate the add succeeding before the created marker was acknowledged.
  await unlink(join(root, "worktree-created.json"));
  await unlink(taskPath); // intent recovery restores only the exact signed note
  await authoring.confirm(saved.draftId, review.previewSha256);
  assert.equal(await readFile(taskPath, "utf8"), await readFile(join(root, "task.md"), "utf8"));
  const registry = git(f.repo, ["worktree", "list", "--porcelain"]);
  assert.equal(registry.split(input.config.checkout.replaceAll("\\", "/")).length - 1, 1);
  await writeFile(join(input.config.checkout, "docs", "result.txt"), "preserved existing work");
  await writeFile(join(f.configuration.setup.root, "authoring", "writer.lock"), "unknown later writer");
  await authoring.confirm(saved.draftId, review.previewSha256); // completed retry is read-only
  assert.equal(await readFile(join(input.config.checkout, "docs", "result.txt"), "utf8"), "preserved existing work");
  assert.equal(f.getInvocations(), 0);
  assert.equal((await readdir(f.proofs.root)).filter(name => name === `${saved.draftId}.json`).length, 1);
}));

test("Task implementer selection preserves planner evidence, supports reselect and restart, and rejects stale approval races", async () => fixture("override", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), saved = JSON.parse(reply.result.contentItems[0].text);
  const options = { configuration: f.configuration, bootHash: (await f.configuration.current())!.hash,
    proofs: f.proofs, planner: f.provenance, versionedTasks: true as const };
  const authoring = new VersionedTaskAuthoring(options), root = join(f.configuration.setup.root, "authoring", "runs", saved.runId);
  const filesBefore = await readdir(root), inventory = await authoring.models(saved.draftId);
  assert.equal(inventory.mutable, true); assert.equal(inventory.selected, null);
  assert.deepEqual(await readdir(root), filesBefore, "model GET must not stage a contract or selection");
  const next = inventory.choices.find(choice => choice.model === "fixture-next-model")!;
  assert.ok(next); const override = { profileId: next.profileId, profileVersion: next.profileVersion, profileHash: next.profileHash };
  const original = await authoring.review(saved.draftId), originalExecution = await readFile(join(root, "execution.json"));
  const planner = await f.provenance.recoverDraft(saved.draftId), plannerPath = join(f.proofs.root, `task-planner-${saved.draftId}.json`), plannerBytes = await readFile(plannerPath);
  await assert.rejects(authoring.review(saved.draftId, { ...override, profileHash: "0".repeat(64) }), /profile|Profile|hash/);
  const changed = await authoring.review(saved.draftId, override);
  assert.notEqual(changed.previewSha256, original.previewSha256);
  assert.equal(changed.binding.roles.implementer.selectionSource, "task");
  assert.equal(changed.binding.roles.implementer.profile.model, "fixture-next-model");
  assert.deepEqual(changed.binding.roles.coordinator, original.binding.roles.coordinator);
  assert.deepEqual(changed.binding.planner, original.binding.planner);
  assert.deepEqual(changed.contract, original.contract); assert.deepEqual(changed.proposal, original.proposal);
  assert.deepEqual(await f.provenance.recoverDraft(saved.draftId), planner);
  assert.deepEqual(await readFile(plannerPath), plannerBytes);
  assert.deepEqual(await readFile(join(root, "execution.json")), originalExecution, "legacy execution stays immutable");
  await assert.rejects(authoring.confirm(saved.draftId, original.previewSha256), /preview changed/);
  assert.equal(await f.proofs.read(saved.draftId), null);
  const reopened = new VersionedTaskAuthoring(options);
  assert.deepEqual((await reopened.models(saved.draftId)).selected, override);
  assert.equal((await reopened.review(saved.draftId)).previewSha256, changed.previewSha256);
  const chainBefore = (await readdir(root)).filter(name => name.startsWith("selection-"));
  await reopened.review(saved.draftId, override);
  assert.deepEqual((await readdir(root)).filter(name => name.startsWith("selection-")), chainBefore, "identical preview adds no selection");
  const firstSelection = join(root, "selection-000001.json"), aliasSelection = join(root, "SELECTION-000001.json");
  await rename(firstSelection, aliasSelection);
  await assert.rejects(reopened.models(saved.draftId), /selection chain is incomplete/);
  await assert.rejects(reopened.review(saved.draftId), /selection chain is incomplete/);
  await assert.rejects(reopened.confirm(saved.draftId, original.previewSha256), /selection chain is incomplete/);
  assert.equal(await f.proofs.read(saved.draftId), null);
  await rename(aliasSelection, firstSelection);
  const reset = await reopened.review(saved.draftId, null);
  assert.equal(reset.previewSha256, original.previewSha256);
  assert.equal((await reopened.models(saved.draftId)).selected, null);
  const selected = await reopened.review(saved.draftId, override);
  // Replace the selection between the concrete host's read and the authority's
  // writer acquisition. The original preview is valid, but no longer selected.
  const confirm = reopened.authority.confirm.bind(reopened.authority);
  reopened.authority.confirm = async (input, digest, guard) => { await reopened.review(saved.draftId, null); return confirm(input, digest, guard); };
  await assert.rejects(reopened.confirm(saved.draftId, selected.previewSha256), /selection changed before approval/);
  assert.equal(await f.proofs.read(saved.draftId), null);
  reopened.authority.confirm = confirm;
  const final = await reopened.review(saved.draftId, override);
  const prepared = await reopened.confirm(saved.draftId, final.previewSha256);
  assert.equal(prepared.config.binding.roles.implementer.profile.hash, next.profileHash);
  assert.equal(prepared.config.binding.roles.implementer.selectionSource, "task");
  assert.deepEqual(prepared.config.binding.roles.coordinator, original.binding.roles.coordinator);
  const approvalBytes = await readFile(join(f.proofs.root, saved.draftId + ".json"));
  assert.equal((await reopened.models(saved.draftId)).mutable, false);
  await assert.rejects(reopened.review(saved.draftId, null), /selection is fixed/);
  await new VersionedTaskAuthoring(options).confirm(saved.draftId, final.previewSha256);
  assert.deepEqual(await readFile(join(f.proofs.root, saved.draftId + ".json")), approvalBytes);
  assert.equal(f.getInvocations(), 0, "model selection never invokes a worker or legacy authoring tool");
}));

test("V2 context-only changes during approval or after human approval hold before Vault publication", async () => fixture("stable", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), saved = JSON.parse(reply.result.contentItems[0].text);
  const settings = (await f.configuration.current())!.projects[0]!.preview.settings;
  const optional = join(settings.vault, "10_Projects", "optional.md");
  const initial = (await readFile(f.spec, "utf8")).replace("NT-SPEC-FIXTURE", "NT-OPTIONAL")
    .replace("required: true", "required: false") + "\nImplement bounded change context selected by objective.\n";
  await writeFile(optional, initial);
  const options = { configuration: f.configuration, bootHash: (await f.configuration.current())!.hash,
    proofs: f.proofs, planner: f.provenance, versionedTasks: true as const };
  const authoring = new VersionedTaskAuthoring(options), review = await authoring.review(saved.draftId);
  const root = join(f.configuration.setup.root, "authoring", "runs", saved.runId);
  assert.match(await readFile(join(root, "context.txt"), "utf8"), /NT-OPTIONAL/);
  const input = JSON.parse(await readFile(join(root, "execution.json"), "utf8")) as VersionedTaskApprovalInput;
  const task = join(settings.vault, "80_Tasks", `NT-TASK-${saved.draftId}.md`), verify = f.provenance.verify.bind(f.provenance);
  f.provenance.verify = async request => { const valid = await verify(request); await writeFile(optional, initial + "changed after first staged read\n"); return valid; };
  // The retained compiler can detect the changed note before the closing provenance check.
  await assert.rejects(authoring.confirm(saved.draftId, review.previewSha256), /context or authority changed|依存インベントリの元資料と不一致/);
  await assert.rejects(access(join(f.proofs.root, `${saved.draftId}.json`))); await assert.rejects(access(task));
  f.provenance.verify = verify; await writeFile(optional, initial);
  await authoring.authority.confirm(input, review.previewSha256);
  await writeFile(optional, initial + "changed after human confirmation\n");
  await assert.rejects(publishStagedTaskContract(settings.vault, f.proofs.root, saved.draftId), /仕様または契約が変更|依存インベントリの元資料と不一致/);
  await assert.rejects(authoring.confirm(saved.draftId, review.previewSha256), /staged Vault or compiler authority changed|依存インベントリの元資料と不一致/);
  await assert.rejects(access(task)); await assert.rejects(access(input.config.checkout));
  await writeFile(optional, initial); await authoring.confirm(saved.draftId, review.previewSha256);
  await unlink(join(root, "worktree-created.json"));
  await writeFile(join(input.config.checkout, "docs", "unexpected.txt"), "preserve partial checkout");
  await assert.rejects(authoring.confirm(saved.draftId, review.previewSha256), /exact clean original base/);
  await assert.rejects(access(join(root, "worktree-created.json")));
  assert.equal(await readFile(join(input.config.checkout, "docs", "unexpected.txt"), "utf8"), "preserve partial checkout");
  assert.equal(f.getInvocations(), 0);
}));

test("approved V2 selection remains fixed while original preparation finishes after a default revision", async () => fixture("stable", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), saved = JSON.parse(reply.result.contentItems[0].text);
  const options = { configuration: f.configuration, bootHash: (await f.configuration.current())!.hash,
    proofs: f.proofs, planner: f.provenance, versionedTasks: true as const };
  const authoring = new VersionedTaskAuthoring(options), review = await authoring.review(saved.draftId);
  const root = join(f.configuration.setup.root, "authoring", "runs", saved.runId);
  const input = JSON.parse(await readFile(join(root, "execution.json"), "utf8")) as VersionedTaskApprovalInput;
  await authoring.authority.confirm(input, review.previewSha256);
  const profile = input.config.binding.roles.implementer.profile;
  await f.apply({ kind: "register_profile", profile: { id: profile.id, version: 2, adapterId: profile.adapterId,
    adapterVersion: profile.adapterVersion, providerId: profile.providerId, accountRef: profile.accountRef,
    model: profile.model, effort: profile.effort, requiredInputModalities: ["text"] } });
  const current = (await f.configuration.current())!;
  const reopened = new VersionedTaskAuthoring({ ...options, bootHash: current.hash });
  await assert.rejects(reopened.review(saved.draftId), /approved Task selection is fixed/);
  const completed = await reopened.confirm(saved.draftId, review.previewSha256);
  assert.equal(completed.config.binding.roles.implementer.profile.version, 1);
  assert.equal(completed.config.binding.hash, input.config.binding.hash);
  assert.equal(f.getInvocations(), 0);
}));

test("signed live V2 proposal registers with normal Task and Review HTTP, notifies its conversation and reopens accepted with original pins", { timeout: 1_200_000 }, async t => fixture("stable", async f => {
  await finish(f.brain);
  const reply = JSON.parse(await readFile(f.wire, "utf8")), saved = JSON.parse(reply.result.contentItems[0].text);
  const options = { configuration: f.configuration, bootHash: (await f.configuration.current())!.hash,
    proofs: f.proofs, planner: f.provenance, versionedTasks: true as const };
  const authority = new VersionedTaskAuthoring(options).authority;
  const loadAuthority = authority.load.bind(authority); let authorityLoads = 0;
  authority.load = async config => { authorityLoads++; return loadAuthority(config); };
  const catalog = { stateRoot: join(f.dir, "v2-service"), schedulerPath: join(f.configuration.setup.root, "scheduler.jsonl"), runs: [] };
  let launches = 0, checkout = "", outputDir = "";
  const tree: ProcessTreeIdentity = { schema: "negi-windows-job/1", id: randomUUID(), rootPid: process.pid,
    supervisorPid: process.pid + 1, helperSha256: "3".repeat(64) };
  const participant = { authority, proofs: f.proofs, turnTimeoutMs: 180_000,
    // The real planner callback, signatures, Vault compiler, scheduler, ledger and
    // service are used. Worker model and fixed verification are explicit fixtures.
    launch: async () => { launches++;
      return { pid: tree.rootPid, treeIdentity: tree, client: {
        initialize: async () => {},
        discoverModels: async () => [{ model: "fixture-model", efforts: ["medium"], inputModalities: ["text"] }],
        readChatgptAccountReference: async (reference: (id: string) => Promise<string>) => reference("private-a"),
        startThread: async (request: { model: string }) => {
          assert.equal(request.model, "fixture-model");
          return { threadId: "worker-thread", requestedModel: request.model, resolvedModel: request.model,
            modelProvider: "openai", observedEffort: "medium", rerouted: false };
        },
        startTurn: async () => { await writeFile(join(checkout, "docs", "result.txt"), "bounded original-pin result"); return "worker-turn"; },
        waitForTurn: async () => ({ turnId: "worker-turn", status: "completed" as const,
          finalText: "Implemented bounded document", contextInputTokens: null, contextWindow: null, lastUsage: null }),
        waitForTurnOperations: async () => ({ turnId: "worker-turn", status: "completed" as const,
          finalText: "Implemented bounded document", contextInputTokens: null, contextWindow: null, lastUsage: null }),
      }, stop: async () => ({ code: 0, signal: null, error: null, stderrBytes: 0,
        treeReceipt: { ...tree, activeProcesses: 0, rootCode: 0, at: new Date().toISOString() } }) };
    },
    verify: async () => { const file = join(outputDir, "fixed-verification.json"), contract = JSON.parse(await readFile(prepared.config.snapshot, "utf8")).contract;
      const bytes = JSON.stringify({ runId: saved.runId, baseSha: prepared.config.binding.baseSha, baseMatches: true,
        changedPaths: ["docs/result.txt"], outsideScope: [], requiredVerification: contract.verification,
        stoppedDuringVerification: false, mechanicalChecksPassed: true, humanAcceptance: null,
        checks: [...prepared.config.verification.map(({ requirement, program, args }) => ({ requirement, program, args, passed: true })),
          { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }] });
      await writeFile(file, bytes); return { outcome: "passed" as const, evidenceRef: `${file}#sha256=${createHash("sha256").update(bytes).digest("hex")}` }; },
  };
  let tasks = await LocalTaskService.open(catalog, undefined, { versionedTasks: participant });
  const authoring = new VersionedTaskAuthoring({ ...options, tasks });
  const review = await authoring.review(saved.draftId), prepared = await authoring.confirm(saved.draftId, review.previewSha256);
  checkout = prepared.config.checkout; outputDir = prepared.config.outputDir;
  assert.equal(prepared.registered, true); assert.equal(prepared.executionStarted, false);
  assert.equal(tasks.dispatchCatalog()[0]?.id, saved.runId); assert.equal(tasks.list()[0]?.title, f.proposal.task.title);
  const handler = createTaskHttp(tasks, { token: "fixture-http-auth" });
  const reviews = await LocalReviewService.open({ storageRoot: join(f.dir, "human-reviews"), writableRoots: [], cases: [] });
  const reviewHandler = createReviewHttp(reviews, { token: "fixture-http-auth" });
  const server = createServer(async (req, res) => { try {
    const url = new URL(req.url!, "http://fixture");
    if (!await handler(req, res, url) && !await reviewHandler(req, res, url)) { res.writeHead(404); res.end(); }
  } catch { res.writeHead(500); res.end(); } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`, cookie = "ebi_auth=fixture-http-auth";
  const post = (hash: string, requestId: string, requestOrigin = url) => fetch(`${url}/api/tasks/${saved.runId}/start`, {
    method: "POST", headers: { cookie, origin: requestOrigin, "content-type": "application/json" },
    body: JSON.stringify({ configSha256: hash, requestId }),
  });
  try {
    assert.equal((await fetch(`${url}/api/tasks`)).status, 401);
    const listed = await (await fetch(`${url}/api/tasks`, { headers: { cookie } })).json();
    assert.equal(listed[0].id, saved.runId);
    const initial = await tasks.snapshot(saved.runId); assert.equal(initial.canStart, true);
    assert.ok("roleProfiles" in initial); assert.equal("astra" in initial, false);
    assert.equal(initial.roleProfiles.implementer.profileVersion, 1);
    const requestId = randomUUID();
    assert.equal((await post(initial.configSha256, requestId, "https://foreign.invalid")).status, 403);
    assert.equal((await post("0".repeat(64), requestId)).status, 409);
    const started = await post(initial.configSha256, requestId); assert.equal(started.status, 200, await started.text());
    let view = await tasks.snapshot(saved.runId), deadline = Date.now() + 180_000;
    while (view.live || "completionPending" in view && view.completionPending || view.status === "queued") { assert.ok(Date.now() < deadline, "worker settlement deadline");
      await wait(100); view = await tasks.snapshot(saved.runId); }
    assert.equal(view.status, "ready_for_review", JSON.stringify({ status: view.status, error: view.error, attempts: view.attempts }));
    assert.equal(view.acceptedBy, null); assert.equal(view.reviewId, null); assert.equal(view.verificationOutcome, "passed");
    assert.equal(view.attempts[0].role, "implementer"); assert.equal(launches, 1);
    assert.equal((await post(initial.configSha256, requestId)).status, 200);
    assert.equal((await post(initial.configSha256, randomUUID())).status, 409);
    await tasks.connectReviews(reviews);
    const linked = await tasks.snapshot(saved.runId); assert.ok(linked.reviewId);
    const artifact = await (await fetch(`${url}/api/reviews/${linked.reviewId}`, { headers: { cookie } })).json();
    assert.equal(artifact.canAccept, true); assert.match(artifact.content, /bounded original-pin result/);
    assert.match(artifact.content, /fixture-model/); assert.ok(artifact.presentation);
    const acceptId = randomUUID();
    const accepted = await fetch(`${url}/api/reviews/${linked.reviewId}/accept`, { method: "POST",
      headers: { cookie, origin: url, "content-type": "application/json" },
      body: JSON.stringify({ artifactSha256: artifact.artifactSha256, requestId: acceptId }) });
    assert.equal(accepted.status, 200, await accepted.text());
    await tasks.close();
    await assert.rejects(LocalTaskService.open(catalog), /participant required/);
    tasks = await LocalTaskService.open(catalog, undefined, { versionedTasks: { ...participant, reviews } });
    const recovered = await tasks.snapshot(saved.runId); assert.equal(recovered.status, "accepted");
    assert.equal(recovered.acceptedBy, `user:http-review:${acceptId}`); assert.equal(recovered.reviewId, linked.reviewId);
    assert.ok("roleProfiles" in recovered); assert.deepEqual(recovered.roleProfiles, initial.roleProfiles);
    assert.equal(recovered.canStart, false); assert.equal(launches, 1);
    assert.equal(await readFile(join(checkout, "docs", "result.txt"), "utf8"), "bounded original-pin result");
    let checkpointAt = performance.now(), checkpointLoads = authorityLoads;
    const resultContext = (await tasks.prepareResultContext(prepared.config.binding.planner.masterId,
      prepared.config.binding.planner.threadId, "Review the accepted delegated result"))!;
    t.diagnostic(JSON.stringify({ checkpoint: "prepare-result-context", durationMs: Math.round(performance.now() - checkpointAt), authorityLoads: authorityLoads - checkpointLoads }));
    assert.ok(resultContext);
    const notification = JSON.parse(resultContext.text.split("\n").at(-1)!)[0];
    assert.equal(notification.runId, saved.runId); assert.equal(notification.status, "accepted");
    assert.equal(notification.acceptedBy, recovered.acceptedBy);
    assert.equal(notification.origin.kind, "browser"); assert.equal(notification.createdBy.threadId, prepared.config.binding.planner.threadId);
    assert.equal(notification.execution.bindingHash, prepared.config.binding.hash);
    assert.equal(notification.execution.roles.implementer.profileHash, prepared.config.binding.roles.implementer.profile.hash);
    assert.equal(notification.execution.roles.implementer.model, "fixture-model");
    checkpointAt = performance.now(); checkpointLoads = authorityLoads;
    await resultContext.dispatching(); await resultContext.unknown();
    t.diagnostic(JSON.stringify({ checkpoint: "result-currentness-before-dispatch", durationMs: Math.round(performance.now() - checkpointAt), authorityLoads: authorityLoads - checkpointLoads }));
    assert.equal(await tasks.prepareResultContext(prepared.config.binding.planner.masterId,
      prepared.config.binding.planner.threadId, "Never replay uncertain delivery"), null);
    assert.equal(launches, 1);
  } finally { await tasks.close(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}));

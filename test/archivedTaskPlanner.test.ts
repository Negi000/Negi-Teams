import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { join, relative } from "node:path";
import { test } from "node:test";
import { readArchivedTaskPlanner } from "../src/server/orchestration/archivedTaskPlanner.ts";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { canonicalTaskBindingHash, createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import { plannerDraftId } from "../src/server/orchestration/taskPlannerDraft.ts";
import type { VersionedPlannerAuthorityRequest } from "../src/server/orchestration/versionedTaskAuthority.ts";
import type { ProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import type { ArchivedConversationEvidence, ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import type { TaskPlannerReceipt } from "../src/server/orchestration/humanReviewProof.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
// Bounded mapped IO fixture. This does not substitute for native index/HMAC proof.
function fixture() {
  const root = process.platform === "win32" ? "E:\\unavailable-original\\settings" : "/unavailable-original/settings";
  const workId = "master-" + randomUUID(), masterId = "negi-master", origin = { masterId, threadId: "thread", turnId: "turn", callId: "call" };
  const id = plannerDraftId(origin), runId = "task-" + id, runRoot = join(root, "authoring", "runs", runId), turnRoot = join(root, "task-state", "master-turns");
  const proofRoot = join(root, "authoring", "approvals"), key = Buffer.alloc(32, 7), files = new Map<string, Buffer>();
  const accountRef = "account-" + "a".repeat(64);
  const catalog = savedSetupCodexCatalog([{ model: "original", efforts: ["medium"], inputModalities: ["text"] },
    { model: "next-worker", efforts: ["high"], inputModalities: ["text"] }], new Date().toISOString(), accountRef);
  let registry = emptyModelRegistry();
  for (const [profileId, model, effort] of [["original", "original", "medium"], ["future", "next-worker", "high"]])
    registry = registerExecutionProfile(registry, { id: profileId, version: 1, adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion,
      providerId: catalog.providerId, accountRef, model, effort, requiredInputModalities: ["text"] }, [catalog]);
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, { scope: { kind: "global" }, role,
    profileId: registry.profiles.find(p=>p.id==="original")!.id, profileVersion: 1, profileHash: registry.profiles.find(p=>p.id==="original")!.hash }, ["project"]);
  const roles = { coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "project" }) };
  const history: ProjectConfiguration[] = [{ schema: "negi-project-configuration/2", version: 7, hash: "b".repeat(64),
    previousHash: "c".repeat(64), modelRegistry: registry, projects: [{ id: "project", executionId: "execution", preview: {} as never }] }];
  const source = { id: "spec", kind: "Spec", version: 1, path: "20_Specs/spec.md", sha256: "d".repeat(64) };
  const baseSha = "e".repeat(40), cwd = join(root, "..", "repo");
  const put = (path: string, value: unknown) => { const bytes = Buffer.from(typeof value === "string" ? value : JSON.stringify(value)); files.set(path, bytes); return path + "#sha256=" + hash(bytes); };
  const requestBytes = { schemaVersion: "negi-master-turn/1", masterId, workId, threadId: origin.threadId, cwd, model: "original", effort: "medium",
    text: "保存した元の依頼 🌟", inputSha256: hash("保存した元の依頼 🌟"), at: new Date().toISOString() };
  const requestRef = put(join(turnRoot, workId, "request.json"), requestBytes), providerRef = put(join(turnRoot, workId, "provider.json"), { workId, threadId: origin.threadId, turnId: origin.turnId });
  let conversation: ArchivedConversationEvidence = { status: "authenticated_indexed", head: { seq: 5, sha256: "f".repeat(64) },
    conversation: { request: { requestId: randomUUID(), masterId, mode: "start", oldThreadId: null, cwd, model: "original", effort: "medium", provider: "openai", settingsSha256: history[0].hash },
      stage: "completed", identity: { threadId: origin.threadId, requestedModel: "original", resolvedModel: "original", modelProvider: "openai", rerouted: false }, reason: null } };
  const draft = { schema: "negi-task-planner-draft/1", runId, projectId: "project", projectExecutionId: "execution", configuration: { version: 7, hash: history[0].hash },
    baseSha, rolesSha256: canonicalTaskBindingHash(roles), rolesRef: put(join(runRoot, "roles.json"), roles), catalogsRef: put(join(runRoot, "catalogs.json"), [catalog]), sources: [source] };
  const plan = "元の資料を読む\n文書を追加する", task = { title: "元の案", objective: "文書を追加する", inScope: ["docs"], outOfScope: ["release"], allowedPaths: ["docs/result.md"],
    invariants: ["保存を保つ"], acceptance: ["文書がある"], escalation: ["範囲変更で停止"], implementationPlan: plan.split("\n"), references: [{ id: source.id, version: source.version, sha256: source.sha256 }], maxAttempts: 1, timeLimitMinutes: 5 };
  const proposal = { profile_id: "execution", task };
  const data = { ...origin, workId, settingsSha256: history[0].hash, turnRequestSha256: requestRef.slice(-64), profileHash: roles.coordinator.profile.hash,
    conversationRequestId: conversation.conversation!.request.requestId, conversationSha256: canonicalTaskBindingHash(conversation.conversation), requestRef, providerRef,
    projectExecutionId: "execution", planSha256: hash(plan), argumentsSha256: hash(JSON.stringify(proposal)), argumentsJson: JSON.stringify(proposal),
    model: "original", providerId: "openai", effort: "medium", accountRef, cwd, tool: "negi_propose_task", draftJson: JSON.stringify(draft) };
  const binding = createFinalizedRunBinding({ runId, projectId: "project", taskClass: "code", configuration: draft.configuration, baseSha, roles,
    permissionPolicy: { id: "fixture", sha256: "1".repeat(64) }, contractSha256: "2".repeat(64), contextSha256: "3".repeat(64),
    planner: { ...origin, workId, settingsSha256: data.settingsSha256, turnRequestSha256: data.turnRequestSha256, profileHash: data.profileHash } });
  const contract = { vaultId: "NT-TASK-" + id, version: 1, project: "vault-project", taskClass: "code" as const, sha256: binding.contractSha256, baseSha,
    objective: task.objective, scope: { in: task.inScope, out: task.outOfScope, allowedPaths: task.allowedPaths }, acceptance: task.acceptance, invariants: task.invariants,
    escalation: task.escalation, limits: { maxAttempts: 1, timeLimitMinutes: 5 }, sourceNotes: [source],
    contextPack: { path: join(runRoot, "context.txt"), sha256: binding.contextSha256 }, approvedPlan: { approvalRef: "user:fixture", ...origin } };
  const request: VersionedPlannerAuthorityRequest = { binding, projectExecutionId: "execution", catalogsRef: draft.catalogsRef, contract,
    plan: { text: plan, outputRef: join(runRoot,"plan.txt")+"#sha256="+hash(plan) }, proposal, evidenceRef: "" };
  files.set(join(proofRoot, "server-signing-key"), key);
  const receipt: TaskPlannerReceipt = { schema: "negi-task-planner-receipt/2", id, at: new Date().toISOString(), source: "server-task-planner", data };
  function sign() {
    const bytes = Buffer.from(JSON.stringify({ receipt, signature: createHmac("sha256", key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex") }));
    files.set(join(proofRoot, "task-planner-" + id + ".json"), bytes); request.evidenceRef = "task-planner:" + id + "#sha256=" + hash(bytes);
  }
  sign();
  let active = true, reads = 0;
  const snapshot: ReadOnlyArchive = { units: [{ id: "setup", logicalRoot: root }], canExecute: false, canApply: false, canRollback: false,
    assertActive() { assert.ok(active, "reader expired"); },
    async stat(path) { this.assertActive(); const bytes = files.get(path); return bytes ? { kind: "file", size: bytes.length, sha256: hash(bytes) } : path === proofRoot ? { kind: "directory", size: null, sha256: null } : null; },
    async readFile(path, limit) { this.assertActive(); reads++; const bytes = files.get(path); assert.ok(bytes, "original missing"); assert.ok(bytes.length <= limit); return Buffer.from(bytes); },
    async readArtifact(scope, ref, limit = 2_000_000) { const path = ref.split("#sha256=")[0], rel = relative(scope, path); assert.ok(rel && !rel.startsWith("..")); const bytes = await this.readFile(path, limit); assert.equal(hash(bytes), ref.slice(-64), "original digest differs"); return bytes; },
    async readConversation(master, id) { this.assertActive(); assert.equal(master, masterId); assert.equal(id, data.conversationRequestId); return structuredClone(conversation); },
    async names() { assert.fail("unbounded discovery is not needed"); } };
  return { request, snapshot, history, files, proofRoot, receipt, sign, roles, registry, catalog, reads: () => reads,
    conversation: () => conversation, setConversation: (value: ArchivedConversationEvidence) => { conversation = value; }, expire: () => { active = false; } };
}

test("archive planner authenticates original draft, source, role pins and conversation without current model lookup", async () => {
  const f = fixture(), result = await readArchivedTaskPlanner(f.snapshot, f.request, f.history);
  assert.equal(result.status, "authenticated_planner_origin"); assert.ok("roles" in result);
  assert.equal(result.roles.coordinator.profile.model, "original"); assert.equal(result.canExecute, false); assert.equal(result.canAccept, false); assert.equal(result.canApply, false); assert.equal(result.canRollback, false);
  assert.equal(result.receipt.data.conversationSha256, result.conversationSha256); assert.equal("create" in result, false);
  assert.deepEqual(await readArchivedTaskPlanner(f.snapshot, f.request, [...f.history, { ...f.history[0], version: 8, hash: "9".repeat(64), modelRegistry: emptyModelRegistry() }]), result);
  f.expire(); await assert.rejects(readArchivedTaskPlanner(f.snapshot, f.request, f.history), /expired/);
});

test("archive planner allows original-registry Task implementer override and rejects coordinator/source substitution", async () => {
  const f = fixture(), override = structuredClone(f.request);
  const future = f.registry.profiles.find(p=>p.id==="future")!; override.binding.roles.implementer = resolveTaskRolePin(f.registry, [f.catalog], { role: "implementer", projectId: "project",
    override: { profileId: future.id, profileVersion: future.version, profileHash: future.hash } });
  assert.equal(override.binding.roles.implementer.selectionSource,"task"); assert.equal(override.binding.roles.implementer.profile.model,"next-worker");
  assert.equal((await readArchivedTaskPlanner(f.snapshot, override, f.history)).status, "authenticated_planner_origin");
  const changed = structuredClone(override); changed.binding.roles.coordinator = changed.binding.roles.implementer as never;
  await assert.rejects(readArchivedTaskPlanner(f.snapshot, changed, f.history), /plan binding differs|coordinator differs/);
  override.contract.sourceNotes![0].sha256 = "4".repeat(64);
  await assert.rejects(readArchivedTaskPlanner(f.snapshot, override, f.history), /proposal|sources/i);
});

test("archive planner rejects altered receipt/key/artifact bytes, validly signed foreign binding and conversation digest", async () => {
  for (const target of ["receipt", "key", "turn", "provider", "binding", "conversation", "path"]) {
    const f = fixture();
    if (target === "receipt") { const path = join(f.proofRoot, "task-planner-" + f.receipt.id + ".json"); f.files.set(path, Buffer.from(f.files.get(path)!.toString().replace("server-task-planner", "wrong-task-planner"))); }
    if (target === "key") f.files.set(join(f.proofRoot, "server-signing-key"), Buffer.alloc(32, 8));
    if (target === "turn" || target === "provider") { const ref = f.receipt.data[target === "turn" ? "requestRef" : "providerRef"]; f.files.set(ref.split("#sha256=")[0], Buffer.from("{}")); }
    if (target === "binding") { f.receipt.data.profileHash = "5".repeat(64); f.sign(); }
    if (target === "conversation") { f.conversation().conversation!.request.settingsSha256 = "6".repeat(64); }
    if (target === "path") { f.receipt.data.providerRef = f.receipt.data.requestRef; f.sign(); }
    await assert.rejects(readArchivedTaskPlanner(f.snapshot, f.request, f.history), undefined, target);
  }
});

test("archive planner preserves unsupported/pending originals as held and never promotes a nonterminal conversation", async () => {
  for (const status of ["held_legacy_storage", "held_pending_storage", "missing"] as const) {
    const f = fixture(); f.setConversation({ status, head: null, conversation: null });
    const result = await readArchivedTaskPlanner(f.snapshot, f.request, f.history); assert.equal(result.status, "held_planner_conversation");
    assert.ok("receipt" in result); assert.deepEqual(result.receipt, f.receipt);
  }
  const f = fixture(); f.request.evidenceRef = randomUUID();
  assert.equal((await readArchivedTaskPlanner(f.snapshot, f.request, f.history)).status, "held_planner_receipt_format"); assert.equal(f.reads(), 0);
  f.sign(); f.receipt.schema = "negi-task-planner-receipt/1"; delete f.receipt.data.draftJson; f.sign();
  assert.equal((await readArchivedTaskPlanner(f.snapshot, f.request, f.history)).status, "held_planner_draft_version");
  const incomplete = fixture(); incomplete.conversation().conversation!.stage = "bound";
  await assert.rejects(readArchivedTaskPlanner(incomplete.snapshot, incomplete.request, incomplete.history), /signed conversation differs/);
});


test("archive planner retains original draft when signed runtime has missing request or provider materialization", async () => {
  for (const field of ["requestRef", "providerRef"]) {
    const f=fixture(); f.files.delete(f.receipt.data[field].split("#sha256=")[0]);
    const selected=f.conversation(); selected.status="held_pending_storage"; f.setConversation(selected);
    const result=await readArchivedTaskPlanner(f.snapshot,f.request,f.history);
    assert.equal(result.status,"held_planner_conversation");assert.ok("receipt" in result);assert.deepEqual(result.receipt,f.receipt);
    assert.equal(result.conversation?.status,"held_pending_storage");
  }
});

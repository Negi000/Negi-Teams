import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setup, git } from "./taskAuthoringFixture.ts";
import { HumanReviewProofStore } from "../../src/server/orchestration/humanReviewProof.ts";
import { LocalProjectSetup } from "../../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../../src/server/orchestration/projectConfiguration.ts";
import type { RuntimeModelGenerations } from "../../src/server/orchestration/runtimeModelGenerations.ts";
import { savedSetupCodexCatalog } from "../../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, canonicalTaskBindingJson, canonicalTaskBindingHash } from "../../src/server/orchestration/taskModelBinding.ts";
import { VersionedTaskAuthority, type VersionedPlannerAuthorityRequest, type VersionedTaskApprovalInput } from "../../src/server/orchestration/versionedTaskAuthority.ts";
import { renderTaskContractMarkdown } from "../../src/server/orchestration/taskAuthoring.ts";
import { retainTaskCompiler, stageTaskContract, publishStagedTaskContract, taskKnowledgeProofRef } from "../../src/server/orchestration/taskContractStaging.ts";
import { taskExecutionConfigSha256 } from "../../src/server/orchestration/taskExecutionConfig.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../../src/server/orchestration/taskExecutionPolicy.ts";
import type { VersionedTaskExecutionConfig } from "../../src/server/orchestration/taskExecutionConfig.ts";
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const ref = async (path: string) => `${path}#sha256=${hash(await readFile(path))}`;

export async function authorityFixture(old: Awaited<ReturnType<typeof setup>>, legacy: boolean, knowledge = false, legacyContext?:string, inventory=true, unselected=false) {
  const local = await LocalProjectSetup.open(join(old.root, "settings"), [old.repo]);
  const settings = { id: "docs-project", title: "Signed project", project: "fixture", repository: old.repo,
    vault: old.vault, executable: process.execPath, allowedPaths: ["docs"], astra: old.config.astra, sol: old.config.sol,
    verification: old.config.verification, maxAttempts: 1, timeLimitMinutes: 5 };
  const initial = await local.preview(settings); await local.save(initial.settings, initial.hash, randomUUID());
  const configuration = await LocalProjectConfiguration.open(local), rawAccount = "private-fixture-account";
  const accountRef = await local.accountReference("openai", rawAccount);
  const model = "arbitrary-future-model", effort = "arbitrary-future-effort";
  const models = [{ model, efforts: [effort, "medium"], inputModalities: ["text"] }];
  const catalog = savedSetupCodexCatalog(models, new Date().toISOString(), accountRef);
  const apply = async (change: unknown) => {
    const current = (await configuration.current())!, preview = await configuration.preview(change, current.hash, [catalog]);
    return configuration.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
  };
  await apply({ kind: "register_profile", profile: { id: "shared", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort, requiredInputModalities: ["text"] } });
  const registered = (await configuration.current())!;
  if (registered.schema !== "negi-project-configuration/2") throw Error("registry missing");
  const profile = registered.modelRegistry.profiles[0]!;
  for (const role of ["coordinator", "implementer"] as const)
    await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
      profileId: profile.id, profileVersion: 1, profileHash: profile.hash } });
  const bootHash = (await configuration.current())!.hash;
  const selected = await configuration.resolveTaskModelSettings({ configurationHash: bootHash, projectId: settings.id }, [catalog]);
  const requestId = randomUUID(), runId = `task-${requestId}`, root = join(local.root, "authoring", "runs", runId), worktrees = join(local.root, "worktrees");
  await mkdir(root, { recursive: true }); await mkdir(worktrees);
  const proofs = await HumanReviewProofStore.open(join(local.root, "authoring", "approvals"));
  const previous = JSON.parse(await readFile(old.config.snapshot, "utf8"));
  const knowledgeRoot = join(local.root, "knowledge"), knowledgeProofs = knowledge ? await HumanReviewProofStore.open(knowledgeRoot) : null;
  const knowledgeEntries = new Map<string, { content: string; version: number; sourceVersion: string }>();
  const knowledgeFields = JSON.stringify({ title: "承認済みの助言", taskClass: "code", recommendation: "根拠を示す。",
    nonApplicability: "創作には適用しない。", counterexample: "短い創作文にはコード位置を付けない。" });
  const origin = JSON.stringify({ kind: "unclear", scope: "future_preference", text: "出典を記す", artifactSha256: "a".repeat(64) });
  const writeKnowledge = async (noteId: string, op: "candidate" | "activate" | "deprecate", publish = true) => {
    assert.ok(knowledgeProofs);
    const oldEntry = knowledgeEntries.get(noteId), version = (oldEntry?.version ?? 0) + 1, request = randomUUID();
    const source = previous.sourceNotes.find((row: { kind: string }) => row.kind === "Spec");
    assert.ok(source);
    const sourceVersion = oldEntry?.sourceVersion ?? `${source.id}@${source.version}:${source.sha256}`;
    const status = op === "activate" ? "active" : op === "deprecate" ? "deprecated" : "candidate";
    const content = `---\nid: "${noteId}"\nkind: Lesson\nproject: fixture\nscope: project\nstatus: ${status}\nversion: ${version}\n` +
      `updated: 2026-10-11\nsensitivity: local\ntask_classes:\n  - code\nsource_versions:\n  - "${sourceVersion}"\n` +
      `source_refs:\n  - "negi-knowledge:${noteId}"\nroles:\n  - sol\n` +
      (status === "active" ? `approval_ref: user:http-knowledge:${request}\n` : "") +
      "---\n# 承認済みの助言\n推奨: 根拠を示す。\n非適用: 創作には適用しない。\n反例: 短い創作文にはコード位置を付けない。\n";
    await knowledgeProofs.createCommitted({ id: request, action: "operation", caseId: `knowledge:${noteId}`, runId: "knowledge-origin",
      artifactSha256: hash(content), verificationRef: null, data: { domain: "knowledge", op, vaultRoot: old.vault, noteId,
        notePath: `40_Lessons/${noteId}.md`, project: "fixture", previousSha256: oldEntry ? hash(oldEntry.content) : "0".repeat(64),
        content, fields: knowledgeFields, origin, inputHash: hash(op), reason: op === "deprecate" ? "以後の参照を止める" : "" } });
    knowledgeEntries.set(noteId, { content, version, sourceVersion });
    if (publish) { await mkdir(join(old.vault, "40_Lessons"), { recursive: true }); await writeFile(join(old.vault, "40_Lessons", `${noteId}.md`), content); }
    return content;
  };
  const initialLesson = `NT-LESSON-${randomUUID()}`;
  if (knowledge) { await writeKnowledge(initialLesson, "candidate"); await writeKnowledge(initialLesson, "activate"); }
  const nestedLesson=knowledge?{id:"NT-UNMANAGED-NESTED",path:"40_Lessons/共有 知識/補助.md"}:null;
  if(unselected){
    await mkdir(join(old.vault,"30_Patterns"),{recursive:true});
    await writeFile(join(old.vault,"30_Patterns","unselected.md"),"---\nid: NT-UNSELECTED-ORIGINAL\nkind: Pattern\nproject: fixture\nscope: project\nstatus: active\nversion: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\nroles:\n  - luna\n---\nUnrelated original candidate.\n");
  }
  if(nestedLesson){
    await mkdir(join(old.vault,"40_Lessons","共有 知識"),{recursive:true});
    await writeFile(join(old.vault,nestedLesson.path),`---\nid: ${nestedLesson.id}\nkind: Lesson\nproject: fixture\nscope: project\nstatus: active\nversion: 1\n`+
      `updated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\nroles:\n  - sol\n---\n${previous.objective}の助言。\n`);
  }
  const contextPath = join(root, "context.txt"), planPath = join(root, "plan.txt"), catalogsPath = join(root, "catalogs.json"), sourcePath = join(root, "source.json");
  const plan = "承認された文書を1件作る", planner = { masterId: "master", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
    workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: "1".repeat(64), turnRequestSha256: "2".repeat(64), profileHash: profile.hash };
  const proposalPath = join(root, "proposal.json"), proposal = { profile_id: (await configuration.current())!.projects.find(project => project.id === settings.id)!.executionId,
    task: { title: "Fixture proposal", objective: previous.objective, inScope: previous.scope.in, outOfScope: previous.scope.out,
      allowedPaths: previous.scope.allowedPaths, invariants: previous.invariants, acceptance: previous.acceptance, escalation: previous.escalation,
      implementationPlan: [plan], references: previous.sourceNotes.filter((note: { id: string }) => note.id !== previous.vaultId)
        .map(({ id, version, sha256 }: { id: string; version: number; sha256: string }) => ({ id, version, sha256 })),
      maxAttempts: previous.limits.maxAttempts, timeLimitMinutes: previous.limits.timeLimitMinutes } };
  const stagedPath = join(root, "task.md"), stagingPath = join(root, "staging.json");
  let source = previous, context = legacy&&legacyContext!==undefined?legacyContext:"Fixture Context Pack", compilerManifestRef: string | undefined, knowledgeSelectionRef: string | undefined,dependencyInventoryRef:string|undefined;
  if (!legacy) {
    await writeFile(stagedPath, renderTaskContractMarkdown({ id: requestId, createdAt: new Date().toISOString(), fields: proposal.task,
      sources: previous.sourceNotes.filter((note: { id: string }) => note.id !== previous.vaultId), baseSha: previous.baseSha, origin: planner },
      { project: settings.project, config: { verification: settings.verification } }, requestId));
    compilerManifestRef = await retainTaskCompiler(root);
    const retained = { compilerManifestRef, current: true, published: false,
      ...(knowledge ? { knowledgeProofRef: await taskKnowledgeProofRef(knowledgeRoot) } : {}) };
    let staged = await stageTaskContract(old.vault, stagedPath, settings.project, requestId, retained);
    if (staged.knowledge) {
      const path = join(root, "knowledge.json"); await writeFile(path, JSON.stringify(staged.knowledge));
      knowledgeSelectionRef = await ref(path);
      staged = await stageTaskContract(old.vault, stagedPath, settings.project, requestId, { ...retained, knowledgeSelectionRef });
    }
    if(inventory){
      staged=await stageTaskContract(old.vault,stagedPath,settings.project,requestId,{...retained,
        ...(knowledgeSelectionRef?{knowledgeSelectionRef}:{}),captureDependencyInventory:true});
      assert.ok(staged.dependencyInventory);const path=join(root,"dependency-inventory.json");
      await writeFile(path,canonicalTaskBindingJson(staged.dependencyInventory));dependencyInventoryRef=await ref(path);
    }
    source = staged.source; context = staged.context; await writeFile(stagingPath, JSON.stringify(staged.authority));
  }
  await writeFile(contextPath, context); await writeFile(planPath, plan);
  await writeFile(catalogsPath, JSON.stringify([catalog])); await writeFile(sourcePath, JSON.stringify(source));
  const binding = createFinalizedRunBinding({ runId, projectId: settings.id, taskClass: "code", permissionPolicy: CODE_TASK_PERMISSION_POLICY,
    configuration: selected.configuration, roles: selected.roles, contractSha256: source.sha256, contextSha256: hash(await readFile(contextPath)),
    baseSha: source.baseSha, planner });
  const config: VersionedTaskExecutionConfig = { schema: "negi-task-execution/2", runId, checkout: join(worktrees, runId), vault: old.vault,
    snapshot: join(root, "contract.json"), outputDir: join(root, "output"), schedulerPath: join(local.root, "scheduler.jsonl"),
    adapterLaunch: { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, executable: settings.executable },
    contextPack: { path: contextPath, sha256: binding.contextSha256 }, binding, verification: settings.verification,
    resources: [], approvedPlan: { proofDirectory: proofs.root, requestId } };
  const { schemaVersion: _schema, taskClass: _class, ...core } = source;
  const contract = { ...core, taskClass: "code", contextPack: config.contextPack,
    approvedPlan: { approvalRef: `user:http-task-plan:${requestId}`, threadId: planner.threadId, turnId: planner.turnId, callId: planner.callId } };
  await writeFile(config.snapshot, JSON.stringify({ schema: "negi-task-contract/2", contract }) + "\n");
  await writeFile(proposalPath, JSON.stringify(proposal));
  // Separate fixture-only signing authority. This is not a real Master/provider
  // observation; production must install the durable live call participant.
  const plannerProofs = await HumanReviewProofStore.open(join(old.root, "fixture-planner-proof")), plannerId = randomUUID();
  const plannerData = { domain: "fixture-planner-only", planner: canonicalTaskBindingJson(binding.planner),
    profileHash: profile.hash, planSha256: hash(plan), argumentsSha256: hash(JSON.stringify(proposal)) };
  await plannerProofs.createCommitted({ id: plannerId, action: "operation", caseId: "fixture-planner", runId,
    artifactSha256: hash(plan), verificationRef: null, data: plannerData });
  const verifyPlanner = async (request: VersionedPlannerAuthorityRequest) => {
    if (request.evidenceRef !== plannerId) return false;
    const receipt = await plannerProofs.read(plannerId);
    return receipt?.action === "operation" && receipt.runId === request.binding.runId &&
      receipt.data.planner === canonicalTaskBindingJson(request.binding.planner) &&
      receipt.data.profileHash === request.binding.roles.coordinator.profile.hash && receipt.data.planSha256 === hash(request.plan.text) &&
      receipt.data.argumentsSha256 === hash(JSON.stringify(request.proposal));
  };
  const authority = (enabled = true, revision = bootHash, modelGenerations?: RuntimeModelGenerations) => new VersionedTaskAuthority({ configuration, bootHash: revision, proofs, verifyPlanner, modelGenerations,
    ...(enabled ? { versionedTasks: true as const } : {}), ...(knowledge ? { knowledgeProofDirectory: knowledgeRoot } : {}) });
  const input: VersionedTaskApprovalInput = { config, sourceSnapshotRef: await ref(sourcePath), catalogsRef: await ref(catalogsPath),
    planRef: await ref(planPath), proposalRef: await ref(proposalPath), plannerEvidenceRef: plannerId,
    ...(compilerManifestRef ? { compilerManifestRef, stagedTaskRef: await ref(stagedPath), stagingRef: await ref(stagingPath) } : {}),
    ...(knowledgeSelectionRef ? { knowledgeSelectionRef } : {}),...(dependencyInventoryRef?{dependencyInventoryRef}:{}) };
  // Simulate an already signed legacy approval. The current authority must
  // only read/retry it; no public new-approval path may issue this format.
  const seedLegacy = async () => {
    const snapshotSha256 = hash(await readFile(config.snapshot));
    const data = { domain: "task-authoring-v2", config: JSON.stringify(config), configSha256: taskExecutionConfigSha256(config, snapshotSha256),
      executionId: proposal.profile_id, project: settings.project, snapshotSha256, sourceSnapshotRef: input.sourceSnapshotRef,
      catalogsRef: input.catalogsRef, planRef: input.planRef, proposalRef: input.proposalRef, plannerEvidenceRef: input.plannerEvidenceRef,
      ...(input.stagedTaskRef?{stagedTaskRef:input.stagedTaskRef,stagingRef:input.stagingRef!}:{}),
      ...(input.compilerManifestRef?{compilerManifestRef:input.compilerManifestRef}:{}),...(input.knowledgeSelectionRef?{knowledgeSelectionRef:input.knowledgeSelectionRef}:{}) };
    await proofs.createCommitted({ id: requestId, action: "operation", caseId: `task-plan:${runId}`, runId,
      artifactSha256: binding.contractSha256, verificationRef: null, data });
    return canonicalTaskBindingHash(data);
  };
  const confirm = async () => {
    const a = authority(), previewSha256 = legacy||!inventory ? await seedLegacy() : (await a.preview(input)).previewSha256;
    await a.confirm(input, previewSha256); return a;
  };
  const createCheckout = async () => {
    if (!legacy && await proofs.read(requestId)) await publishStagedTaskContract(old.vault, proofs.root, requestId);
    git(old.repo, ["worktree", "add", "--quiet", "--detach", config.checkout, binding.baseSha]);
    if (!legacy && await proofs.read(requestId)) await writeFile(join(root, "worktree-created.json"), JSON.stringify({
      schema: "negi-task-worktree/2", configSha256: (await authority().load(config)).configSha256, bindingHash: binding.hash, baseSha: binding.baseSha }));
  };
  return { ...old, local, configuration, apply, settings, config, input, authority, confirm, createCheckout,
    plannerProofs, plannerId, proofs, verifyPlanner, model, effort, rawAccount, models, planPath, sourcePath, catalogsPath, proposalPath, proposal, contract, bootHash,
    knowledgeRoot, initialLesson, writeKnowledge,nestedLesson };
}

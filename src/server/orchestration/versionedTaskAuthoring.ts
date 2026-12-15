// Concrete V2 draft composition. Staging writes only immutable control artifacts;
// a human receipt is required before any Vault or Git mutation.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { HumanReviewProofStore } from "./humanReviewProof.ts";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";
import { renderTaskContractMarkdown, taskContractSourceSnapshot, type TaskContractDocumentDraft } from "./taskAuthoring.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import { readTaskAuthoringSelection, saveTaskAuthoringSelection } from "./taskAuthoringSelection.ts";
import { retainTaskCompiler, stageTaskContract, taskKnowledgeProofRef } from "./taskContractStaging.ts";
import { parseVersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { CODE_TASK_PERMISSION_POLICY } from "./taskExecutionPolicy.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { canonicalTaskBindingJson, createFinalizedRunBinding, resolveTaskRolePin, type ResolveTaskRolePinInput } from "./taskModelBinding.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import type { TaskPlannerProvenance } from "./taskPlannerProvenance.ts";
import { VersionedTaskAuthority, type VersionedTaskApprovalInput } from "./versionedTaskAuthority.ts";
import type { LocalTaskService } from "./taskService.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 Task authoring: " + reason); }
async function directory(path: string) {
  await mkdir(path, { recursive: true });
  const info = await lstat(path);
  check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "control directory alias");
}
async function save(root: string, name: string, value: string): Promise<string> {
  const path = join(root, name), ref = `${path}#sha256=${hash(value)}`;
  try { await readTaskArtifactRef(root, ref); return ref; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(value); await file.sync(); } finally { await file.close(); }
  await readTaskArtifactRef(root, ref); return ref;
}
export interface VersionedTaskAuthoringOptions {
  configuration: LocalProjectConfiguration;
  bootHash: string;
  modelGenerations?: import("./runtimeModelGenerations.ts").RuntimeModelGenerations;
  proofs: HumanReviewProofStore;
  planner: TaskPlannerProvenance;
  versionedTasks?: true;
  tasks?: Pick<LocalTaskService, "registerVersionedRun">;
  /** Server-owned saved-setup root, never a planner/browser supplied path. */
  knowledgeProofDirectory?: string;
}
export type TaskImplementerOverride = NonNullable<ResolveTaskRolePinInput["override"]>;
export class VersionedTaskAuthoring {
  private get activeHash() { return this.options.modelGenerations?.activeHash ?? this.options.bootHash; }
  readonly authority: VersionedTaskAuthority;
  constructor(private readonly options: VersionedTaskAuthoringOptions) {
    this.options = Object.freeze({ ...options });
    this.authority = new VersionedTaskAuthority({ ...options, verifyPlanner: request => options.planner.verify(request) });
  }
  private root(id: string) {
    check(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id), "draft identity invalid");
    return join(this.options.configuration.setup.root, "authoring", "runs", `task-${id}`);
  }
  /** Reconcile the original signed registration without publishing or retrying. */
  async status(id: string) {
    this.root(id);
    const runId = `task-${id}`;
    const path = join(this.options.configuration.setup.root, "task-state", "versioned-tasks", runId, "registration.json");
    try { await lstat(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const approval = await this.options.proofs.read(id);
      if (approval) {
        check(approval.action === "operation" && approval.caseId === `task-plan:${runId}` && approval.runId === runId &&
          approval.data.domain === "task-authoring-v2",
          "pending approval identity differs");
        return { registered: false, status: "confirmation_pending", executionStarted: false };
      }
      return { registered: false, executionStarted: false };
    }
    const original = await this.authority.loadRegistered(runId);
    return { registered: true, executionStarted: false, config: original.config };
  }
  /** Read-only, original draft profile inventory; no live model discovery. */
  async models(id: string) {
    const root = this.root(id), saved = await this.options.planner.recoverDraft(id);
    check(saved, "original draft missing");
    const original = (await this.options.configuration.history()).find(row => row.version === saved.configuration.version && row.hash === saved.configuration.hash);
    check(original?.schema === "negi-project-configuration/2", "original signed settings missing");
    const choices = original.modelRegistry.profiles.flatMap(profile => {
      const pin = { profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash };
      try {
        resolveTaskRolePin(original.modelRegistry, saved.catalogs, { role: "implementer", projectId: saved.projectId, override: pin });
        return [{ ...pin, model: profile.model, effort: profile.effort }];
      } catch { return []; }
    });
    const selected = await readTaskAuthoringSelection(root, id), role = selected?.input.config.binding.roles.implementer ?? saved.roles.implementer;
    check(role.selectionSource !== "task" || choices.some(choice => choice.profileHash === role.profile.hash), "selected profile missing");
    return { choices, selected: role.selectionSource === "task" ? { profileId: role.profile.id, profileVersion: role.profile.version, profileHash: role.profile.hash } : null,
      defaultModel: saved.roles.implementer.profile.model, defaultEffort: saved.roles.implementer.profile.effort,
      mutable: saved.configuration.hash === this.activeHash && (await this.options.configuration.current())?.hash === this.activeHash && !await this.options.proofs.read(id) };
  }
  /** No model calls, Vault writes, Git changes or human approval occur here. */
  async review(id: string, implementerOverride?: TaskImplementerOverride | null) {
    const root = this.root(id), setup = this.options.configuration.setup, activeHash = this.activeHash;
    const input = await this.options.configuration.admit(activeHash, () =>
      withTaskAuthoringWriter(join(setup.root, "authoring"), async () => {
        check(!await this.options.proofs.read(id), "approved Task selection is fixed");
        const saved = await this.options.planner.recoverDraft(id);
        check(saved && saved.configuration.hash === activeHash, "new review requires original current draft revision");
        const original = (await this.options.configuration.history()).find(row =>
          row.version === saved.configuration.version && row.hash === saved.configuration.hash);
        check(original?.schema === "negi-project-configuration/2", "original signed settings missing");
        const registration = original.projects.find(project => project.id === saved.projectId && project.executionId === saved.projectExecutionId);
        check(registration, "original execution registration missing");
        const selected = await readTaskAuthoringSelection(root, id);
        const implementer = implementerOverride === undefined ? selected?.input.config.binding.roles.implementer ?? saved.roles.implementer :
          implementerOverride === null ? saved.roles.implementer : resolveTaskRolePin(original.modelRegistry, saved.catalogs,
            { role: "implementer", projectId: saved.projectId, override: implementerOverride });
        const settings = registration.preview.settings, proposal = readTaskPlannerProposal(saved.proposal);
        const draft: TaskContractDocumentDraft = { id, createdAt: saved.createdAt, fields: proposal.task, sources: saved.sources,
          baseSha: saved.baseSha, origin: saved.planner };
        const profile = { project: settings.project, config: { verification: settings.verification } };
        const content = renderTaskContractMarkdown(draft, profile, id);
        await directory(root); await directory(join(setup.root, "worktrees"));
        const stagedTaskRef = await save(root, "task.md", content);
        const compilerManifestRef = await retainTaskCompiler(root);
        let knowledgeSelectionRef = selected?.input.knowledgeSelectionRef;
        let knowledgeProofRef: string | undefined;
        if (this.options.knowledgeProofDirectory) {
          check(normalized(this.options.knowledgeProofDirectory) === normalized(join(setup.root, "knowledge")), "Knowledge root differs from saved setup");
          knowledgeProofRef = await taskKnowledgeProofRef(this.options.knowledgeProofDirectory);
          if (!knowledgeSelectionRef) {
            // Recover an immutable artifact left before selection-head publication.
            // Reuse its exact original choice rather than selecting new Lessons.
            try {
              const bytes = await readFile(join(root, "knowledge.json"));
              knowledgeSelectionRef = `${join(root, "knowledge.json")}#sha256=${hash(bytes)}`;
              await readTaskArtifactRef(root, knowledgeSelectionRef, 400_000);
            } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
          }
        }
        const compiler = { compilerManifestRef, current: true, published: false,
          ...(knowledgeProofRef ? { knowledgeProofRef } : {}), ...(knowledgeSelectionRef ? { knowledgeSelectionRef } : {}) };
        let staged = await stageTaskContract(settings.vault, join(root, "task.md"), settings.project, id, compiler);
        if (staged.knowledge) {
          const { knowledge, ...initial } = staged;
          knowledgeSelectionRef = await save(root, "knowledge.json", JSON.stringify(knowledge));
          staged = await stageTaskContract(settings.vault, join(root, "task.md"), settings.project, id, { ...compiler, knowledgeSelectionRef });
          check(same(staged, initial), "Knowledge selection changed before immutable staging");
        }
        // Capture after the exact Knowledge choice is retained. Reopening a
        // review preserves an already saved inventory, including an artifact
        // left before selection-head publication; it never silently recaptures.
        let dependencyInventoryRef=selected?.input.dependencyInventoryRef;
        if(!dependencyInventoryRef){
          try {const bytes=await readFile(join(root,"dependency-inventory.json"));
            dependencyInventoryRef=`${join(root,"dependency-inventory.json")}#sha256=${hash(bytes)}`;
            await readTaskArtifactRef(root,dependencyInventoryRef,400_000);
          }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
        }
        const captured=await stageTaskContract(settings.vault,join(root,"task.md"),settings.project,id,{
          ...compiler,...(knowledgeSelectionRef?{knowledgeSelectionRef}:{}),
          ...(dependencyInventoryRef?{dependencyInventoryRef}:{captureDependencyInventory:true})});
        check(same(captured.source,staged.source)&&captured.context===staged.context,"source or context changed before inventory capture");
        check(captured.dependencyInventory,"new Task dependency inventory missing");
        if(!dependencyInventoryRef)dependencyInventoryRef=await save(root,"dependency-inventory.json",canonicalTaskBindingJson(captured.dependencyInventory));
        staged=captured;
        check(same(staged.source, taskContractSourceSnapshot(draft, profile, content)), "draft source closure changed");
        const sourceSnapshotRef = await save(root, "source.json", JSON.stringify(staged.source));
        const stagingRef = await save(root, "staging.json", JSON.stringify(staged.authority));
        const contextPath = join(root, "context.txt"); await save(root, "context.txt", staged.context);
        const binding = createFinalizedRunBinding({ runId: saved.runId, projectId: saved.projectId,
          taskClass: "code", permissionPolicy: CODE_TASK_PERMISSION_POLICY, configuration: saved.configuration,
          roles: { coordinator: saved.roles.coordinator, implementer }, baseSha: saved.baseSha, contractSha256: hash(content), contextSha256: hash(staged.context), planner: saved.planner });
        const worker = binding.roles.implementer.profile;
        const config = parseVersionedTaskExecutionConfig({ schema: "negi-task-execution/2", runId: saved.runId,
          checkout: join(setup.root, "worktrees", saved.runId), vault: settings.vault, snapshot: join(root, "contract.json"),
          outputDir: join(root, "output"), schedulerPath: join(setup.root, "scheduler.jsonl"),
          adapterLaunch: { adapterId: worker.adapterId, adapterVersion: worker.adapterVersion, executable: settings.executable },
          contextPack: { path: contextPath, sha256: binding.contextSha256 }, binding, verification: settings.verification,
          resources: [], approvedPlan: { proofDirectory: this.options.proofs.root, requestId: id } });
        const { schemaVersion: _schema, taskClass: _class, ...core } = staged.source;
        const contract = { ...core, taskClass: "code", contextPack: config.contextPack,
          approvedPlan: { approvalRef: `user:http-task-plan:${id}`, threadId: saved.planner.threadId, turnId: saved.planner.turnId, callId: saved.planner.callId } };
        await save(root, "contract.json", JSON.stringify({ schema: "negi-task-contract/2", contract }) + "\n");
        const prepared: VersionedTaskApprovalInput = { config, sourceSnapshotRef, stagedTaskRef, stagingRef, compilerManifestRef, dependencyInventoryRef,
          ...(knowledgeSelectionRef ? { knowledgeSelectionRef } : {}),
          catalogsRef: saved.catalogsRef, planRef: await save(root, "plan.txt", proposal.task.implementationPlan.join("\n")),
          proposalRef: await save(root, "proposal.json", JSON.stringify(saved.proposal)), plannerEvidenceRef: saved.plannerEvidenceRef };
        await saveTaskAuthoringSelection(root, id, prepared);
        return prepared;
      }));
    const preview = await this.authority.preview(input);
    return { draftId: id, requestId: id, title: readTaskPlannerProposal(preview.proposal).task.title,
      ...preview, saved: true, executionStarted: false, humanConfirmationRequired: true };
  }
  /** Called only by an authenticated, concrete human confirmation route. */
  async confirm(id: string, expectedPreviewSha256: string) {
    const root = this.root(id), selected = await readTaskAuthoringSelection(root, id);
    check(selected, "staged execution missing");
    const input = selected.input;
    await this.authority.confirm(input, expectedPreviewSha256, async () => {
      const current = await readTaskAuthoringSelection(root, id);
      check(current?.headSha256 === selected.headSha256 && same(current.input, input), "selection changed before approval");
    });
    const prepared = await this.authority.completeStaged(input, expectedPreviewSha256);
    if (this.options.tasks) await this.options.tasks.registerVersionedRun(prepared.config);
    return { ...prepared, registered: Boolean(this.options.tasks) };
  }
}

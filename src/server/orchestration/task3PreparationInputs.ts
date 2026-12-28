// Retained content generation and independent preparation verification. This
// participant publishes no Vault note and creates no executable Task authority.
import { createHash } from "node:crypto";
import { task3PlannerBaseline } from "./task3PlannerBaseline.ts";
import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { Task3PlannerSourceProvenance } from "./task3PlannerSourceProvenance.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { renderTaskContractMarkdown, taskContractSourceSnapshot, type TaskContractDocumentDraft } from "./taskAuthoring.ts";
import { retainTaskCompiler, stageTaskContract, taskKnowledgeProofRef } from "./taskContractStaging.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import { createSourcedExecutionAssignment, type TaskExecutionOverride } from "./sourcedExecutionAssignment.ts";
import { assertTask3PlannerEvidence, assertTask3PlannerPreparedSource, task3InputNames, parseTask3AssignmentPreparation, type Task3PreparationArtifacts } from "./taskExecutionAssignmentEvidence.ts";
import type { PreparationHistory, Task3PreparationRequest, Task3PreparationVerifier } from "./taskExecutionAssignmentPreparation.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { task3GitBaseTree } from "./task3WorktreeGit.ts";

const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 inputs: " + reason); }
async function directory(path: string) {
  const info = await lstat(path); check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "directory alias");
}
async function save(root: string, name: string, bytes: Buffer | string) {
  const content = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), path = join(root, name), reference = path + "#sha256=" + sha(content);
  await directory(dirname(path));
  try { const file = await open(path, "wx", 0o600); try { await file.writeFile(content); await file.sync(); } finally { await file.close(); } }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  check(content.equals(await readTaskArtifactRef(root, reference, 2_000_000)), "immutable input differs"); return reference;
}
async function retained(root: string, name: string, maximum = 400_000) {
  const path = join(root, name);
  try {
    await directory(dirname(path)); const info = await lstat(path);
    check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size <= maximum, "retained input invalid");
    const bytes = await readFile(path), reference = path + "#sha256=" + sha(bytes);
    await readTaskArtifactRef(root, reference, maximum); return reference;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
type Resident = Awaited<ReturnType<Task3PlannerSourceProvenance["savedSource"]>>;
export type OfficialPreparationSource = {
  project:Resident["project"]; inputSchema:"negi-official-plan/1";
  receipt:{id:string;at:string;data:Pick<Resident["receipt"]["data"],
    "projectId"|"projectExecutionId"|"baseSha"|"runId"|"settingsSource"|"argumentsJson"|"planSha256"> &
    {planner:Omit<import("./executionAssignment.ts").OfficialAssignmentPlanner,"evidenceRef">}};
};
export type Original = Resident | OfficialPreparationSource;
export type OfficialHistory = (preview:ReturnType<typeof parseTask3AssignmentPreparation>, history?:PreparationHistory)=>Promise<OfficialPreparationSource>;

export function preparationParticipants(configuration:LocalProjectConfiguration,planner:Task3PlannerSourceProvenance,
  official:OfficialHistory|undefined,observe:boolean){
  const inputs=new Task3PreparationInputs({configuration,planner,official});
  const verifyPlanner:Task3PreparationVerifier["verifyPlanner"]=async(preview,bytes,history)=>{
    if(!("kind" in preview.assignment.planner))return planner.verifyPreparation(preview,bytes);
    check(official,"official plan history unavailable");
    assertTask3PlannerEvidence(preview,bytes);
    const original=await official(preview,history);
    assertTask3PlannerPreparedSource(preview.assignment,original.receipt.data,bytes);
    return original;
  };
  const verifier:Task3PreparationVerifier={verifyPlanner,verifyInputs:inputs.verifyInputs};
  if(observe)verifier.withPlannerObservation=(preview,bytes,inspect)=>
    "kind" in preview.assignment.planner?inspect(verifyPlanner):planner.withPreparationObservation(preview,bytes,inspect);
  return {inputs,verifier};
}
function boundSource(original:Original,reference:string){
  if(original.inputSchema==="negi-official-plan/1"){
    const {id,data}=original.receipt;
    return data.planner.requestId===id && reference==="official-plan:"+id+"#sha256="+data.planner.receiptSha256;
  }
  return original.inputSchema==="negi-task3-planner-input/2" && reference.startsWith("task3-planner:");
}
function registration(original: Original, current: ProjectConfiguration) {
  const data = original.receipt.data, project = current.projects.find(row => row.id === data.projectId && row.executionId === data.projectExecutionId);
  check(project && project.preview.hash === original.project.preview.hash, "project differs from original planner registration"); return project;
}
function document(original: Original, source: VaultTaskContract, current: ProjectConfiguration) {
  const data = original.receipt.data, proposal = readTaskPlannerProposal(JSON.parse(data.argumentsJson)), project = registration(original, current);
  const sources = source.sourceNotes.filter(row => row.id !== "NT-TASK-" + original.receipt.id);
  const references = sources.map(({ id, version, sha256 }) => ({ id, version, sha256 }));
  const ordered = (rows: typeof references) => [...rows].sort((a, b) => a.id.toLowerCase() < b.id.toLowerCase() ? -1 : a.id.toLowerCase() > b.id.toLowerCase() ? 1 : 0);
  check(isDeepStrictEqual(ordered(references), ordered(proposal.task.references)), "proposal references differ from current compiler closure");
  const draft: TaskContractDocumentDraft = { id: original.receipt.id, createdAt: original.receipt.at, fields: proposal.task,
    sources, baseSha: data.baseSha, origin: data.planner };
  const profile = { project: project.preview.settings.project, config: { verification: project.preview.settings.verification } };
  return { draft, profile, content: renderTaskContractMarkdown(draft, profile, original.receipt.id) };
}
export class Task3PreparationInputs {
  readonly root: string;
  constructor(private readonly options: { configuration: LocalProjectConfiguration; official?:OfficialHistory; planner: {savedSource(reference:string):Promise<Original>} }) {
    this.options = Object.freeze({ ...options });
    this.root = join(options.configuration.setup.root, "authoring", "task3-preparations", "inputs");
  }
  private runRoot(id: string) { return join(this.root, id); }
  /** Called by trusted composition after preparation storage is initialized.
   * Reopening uses exact immutable siblings and never silently selects again. */
  async stage(sourceProofRef: string, configurationHash: string, taskOverrides: TaskExecutionOverride[] = []): Promise<Task3PreparationRequest> {
    assertExecutionContractDataBudget([sourceProofRef, configurationHash, taskOverrides]); const overrides = structuredClone(taskOverrides);
    const original = await this.options.planner.savedSource(sourceProofRef), data = original.receipt.data;
    check(boundSource(original,sourceProofRef), "project-bound planning input required for new preparation");
    await directory(this.root);
    return withTaskAuthoringWriter(this.root, () => this.options.configuration.withSavedExecutionSettings(
      { configurationHash, projectId: data.projectId, source: data.settingsSource }, async (saved, current) => {
        const project = registration(original, current), settings = project.preview.settings, root = this.runRoot(original.receipt.id);
        const knowledgeProofRef = await taskKnowledgeProofRef(join(this.options.configuration.setup.root, "knowledge"));
        await task3PlannerBaseline(settings.repository, data.baseSha);
        await mkdir(root).catch(error => { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }); await directory(root);
        // Original referenced bytes are resolved by the retained semantic compiler.
        // The initial rendering needs only the authenticated reference IDs; paths
        // and note metadata are compared against its actual closure below.
        const proposal = readTaskPlannerProposal(JSON.parse(data.argumentsJson));
        const draft: TaskContractDocumentDraft = { id: original.receipt.id, createdAt: original.receipt.at, fields: proposal.task,
          sources: proposal.task.references.map(row => ({ ...row, kind: "Spec", path: "" })), baseSha: data.baseSha, origin: data.planner };
        const profile = { project: settings.project, config: { verification: settings.verification } };
        const content = renderTaskContractMarkdown(draft, profile, original.receipt.id), taskRef = await save(root, task3InputNames.taskRef, content);
        const compilerManifestRef = await retainTaskCompiler(root);
        let knowledgeSelectionRef = await retained(root, task3InputNames.knowledgeSelectionRef);
        // The retained content compiler's original format requires knowledge.json.
        // Preserve the Task3 slot and bind an exact immutable content sibling;
        // neither filename nor the compiler's old approval label grants authority.
        let compilerKnowledgeSelectionRef = knowledgeSelectionRef ? await save(root, "knowledge.json", await readTaskArtifactRef(root, knowledgeSelectionRef, 400_000)) : undefined;
        const compiler = { compilerManifestRef, current: true, published: false, knowledgeProofRef };
        let staged = await stageTaskContract(settings.vault, join(root, task3InputNames.taskRef), settings.project, original.receipt.id,
          { ...compiler, ...(compilerKnowledgeSelectionRef ? { knowledgeSelectionRef: compilerKnowledgeSelectionRef } : {}) });
        if (staged.knowledge) {
          const { knowledge, ...before } = staged;
          knowledgeSelectionRef = await save(root, task3InputNames.knowledgeSelectionRef, JSON.stringify(knowledge));
          compilerKnowledgeSelectionRef = await save(root, "knowledge.json", JSON.stringify(knowledge));
          staged = await stageTaskContract(settings.vault, join(root, task3InputNames.taskRef), settings.project, original.receipt.id, { ...compiler, knowledgeSelectionRef: compilerKnowledgeSelectionRef });
          check(isDeepStrictEqual(staged, before), "Knowledge changed while retained");
        }
        check(knowledgeSelectionRef && compilerKnowledgeSelectionRef, "original Knowledge selection missing");
        let dependencyInventoryRef = await retained(root, task3InputNames.dependencyInventoryRef);
        const captured = await stageTaskContract(settings.vault, join(root, task3InputNames.taskRef), settings.project, original.receipt.id,
          { ...compiler, knowledgeSelectionRef: compilerKnowledgeSelectionRef, ...(dependencyInventoryRef ? { dependencyInventoryRef } : { captureDependencyInventory: true }) });
        check(isDeepStrictEqual(captured.source, staged.source) && captured.context === staged.context && captured.dependencyInventory, "source/context changed before inventory capture");
        if (!dependencyInventoryRef) dependencyInventoryRef = await save(root, task3InputNames.dependencyInventoryRef, canonicalTaskBindingJson(captured.dependencyInventory));
        const semantic = document(original, captured.source, current);
        check(semantic.content === content && isDeepStrictEqual(captured.source, taskContractSourceSnapshot(semantic.draft, semantic.profile, content)), "compiled content differs from original proposal");
        const sourceRef = await save(root, task3InputNames.sourceRef, JSON.stringify(captured.source)), contextRef = await save(root, task3InputNames.contextRef, captured.context);
        const planRef = await save(root, task3InputNames.planRef, proposal.task.implementationPlan.join("\n")), proposalRef = await save(root, task3InputNames.proposalRef, data.argumentsJson);
        const plannerEvidenceRef = await save(root, task3InputNames.plannerEvidenceRef, JSON.stringify({ schema: "negi-task3-planner-evidence/2", runId: data.runId,
          projectId: data.projectId, configuration: { version: current.version, hash: current.hash }, settingsSource: data.settingsSource, planner: data.planner,
          baseSha: data.baseSha, contractSha256: sha(content), contextSha256: sha(captured.context), planSha256: sha(proposal.task.implementationPlan.join("\n")),
          proposalSha256: sha(data.argumentsJson), sourceProofRef }));
        const stagingRef = await save(root, task3InputNames.stagingRef, JSON.stringify(captured.authority));
        const artifacts = { taskRef, sourceRef, contextRef, planRef, proposalRef, plannerEvidenceRef, compilerManifestRef, knowledgeSelectionRef, dependencyInventoryRef, stagingRef };
        const assignment = { runId: data.runId, projectId: data.projectId, baseSha: data.baseSha, contractSha256: sha(content), contextSha256: sha(captured.context),
          planner: { ...data.planner, evidenceRef: plannerEvidenceRef } };
        // Close overrides with the original settings now; confirmation repeats it.
        createSourcedExecutionAssignment({ ...assignment, configuration: { version: current.version, hash: current.hash } }, saved, overrides);
        await task3PlannerBaseline(settings.repository, data.baseSha);
        check(await taskKnowledgeProofRef(join(this.options.configuration.setup.root, "knowledge")) === knowledgeProofRef, "Knowledge original key changed");
        return { requestId: original.receipt.id, configurationHash: current.hash, source: data.settingsSource, assignment, taskOverrides: overrides, artifacts };
      }));
  }
  readonly verifyInputs: Task3PreparationVerifier["verifyInputs"] = async (preview, bytes, current, mode = "preparation", history) => {
    const pinned = parseTask3AssignmentPreparation(preview), root = this.runRoot(pinned.requestId), artifacts = pinned.artifacts;
    await directory(this.root); await directory(root);
    check(pinned.assignment.configuration.version === current.version && pinned.assignment.configuration.hash === current.hash, "admission revision differs");
    for (const [key, name] of Object.entries(task3InputNames)) {
      const reference = artifacts[key as keyof Task3PreparationArtifacts];
      check(normalized(reference.split("#sha256=")[0]) === normalized(join(root, name)) && reference.endsWith("#sha256=" + sha(bytes[key as keyof typeof bytes])), "input slot or digest differs");
    }
    const evidence = JSON.parse(bytes.plannerEvidenceRef.toString("utf8"));
    check(evidence.schema === "negi-task3-planner-evidence/2", "independent planner source missing");
    const original = "kind" in pinned.assignment.planner && this.options.official ? await this.options.official(pinned, history) : await this.options.planner.savedSource(evidence.sourceProofRef), project = registration(original, current), settings = project.preview.settings;
    check(boundSource(original,evidence.sourceProofRef), "project-bound planning input required for fresh execution authority");
    const verifyBase = async () => {
      if (mode === "execution") await task3GitBaseTree(settings.repository, original.receipt.data.baseSha);
      else await task3PlannerBaseline(settings.repository, original.receipt.data.baseSha);
    };
    await verifyBase();
    const knowledgeDirectory = join(this.options.configuration.setup.root, "knowledge"), knowledgeProofRef = await taskKnowledgeProofRef(knowledgeDirectory);
    const compilerKnowledgeSelectionRef = join(root, "knowledge.json") + "#sha256=" + sha(bytes.knowledgeSelectionRef);
    check(bytes.knowledgeSelectionRef.equals(await readTaskArtifactRef(root, compilerKnowledgeSelectionRef, 400_000)), "compiler Knowledge sibling differs from fixed Task3 slot");
    const staged = await stageTaskContract(settings.vault, join(root, task3InputNames.taskRef), settings.project, pinned.requestId, {
      compilerManifestRef: artifacts.compilerManifestRef, current: mode === "preparation", published: false, knowledgeProofRef,
      ...(mode === "execution" ? { historicalKnowledge: true } : {}),
      knowledgeSelectionRef: compilerKnowledgeSelectionRef, dependencyInventoryRef: artifacts.dependencyInventoryRef });
    const source = JSON.parse(bytes.sourceRef.toString("utf8")), authority = JSON.parse(bytes.stagingRef.toString("utf8"));
    const semantic = document(original, staged.source, current);
    check(semantic.content === bytes.taskRef.toString("utf8") && sha(bytes.taskRef) === pinned.assignment.contractSha256 &&
      sha(bytes.contextRef) === pinned.assignment.contextSha256 && isDeepStrictEqual(staged.source, source) && staged.context === bytes.contextRef.toString("utf8") &&
      isDeepStrictEqual(staged.authority, authority) && isDeepStrictEqual(staged.source, taskContractSourceSnapshot(semantic.draft, semantic.profile, semantic.content)),
      "retained contract/context/staging differs from current semantic compiler");
    for (const key of Object.keys(task3InputNames) as (keyof Task3PreparationArtifacts)[])
      check(bytes[key].equals(await readTaskArtifactRef(root, artifacts[key], 2_000_000)), "input changed during semantic verification");
    await readTaskArtifactRef(root, compilerKnowledgeSelectionRef, 400_000);
    check(await taskKnowledgeProofRef(knowledgeDirectory) === knowledgeProofRef, "Knowledge original key changed");
    await verifyBase();
  };
}

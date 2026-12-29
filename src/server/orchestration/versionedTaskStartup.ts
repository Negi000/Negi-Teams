// Complete saved-setup host composition. Historical readers authenticate their
// original artifacts; only new plans need a live admitted provider catalog.
import { join, resolve } from "node:path";
import type { StartupTrace } from "../startupTrace.ts";
import type { CodexModelCapability } from "../master/appServerClient.ts";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { TaskSettingsHold } from "./taskStartupHold.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import { parseExecutionProfile, savedSetupCodexCatalog, type ExecutionProfileVersion } from "./modelRegistry.ts";
import { RuntimeModelGenerations } from "./runtimeModelGenerations.ts";
import { TaskPlannerDraftAuthority } from "./taskPlannerDraft.ts";
import { TaskPlannerProvenance } from "./taskPlannerProvenance.ts";
import { MasterConversationAuthority } from "./masterConversations.ts";
import { FileScheduler } from "./scheduler.ts";
import { correctionRestoreSchedulerVerifier } from "./taskCorrectionRestoreStore.ts";
import { RuntimeJournalInventory } from "./runtimeJournalInventory.ts";
import { VersionedTaskAuthoring } from "./versionedTaskAuthoring.ts";
import { versionedTaskRevisionReader, type VersionedTaskRevisionReader } from "./versionedTaskRevision.ts";
import type { VersionedTaskServiceParticipant } from "./versionedTaskService.ts";
import type { LocalTaskService, TaskStorageRegistration } from "./taskService.ts";
import type { LocalReviewService } from "./reviewService.ts";
import { existingTask3SchedulerHistory } from "./task3AuthoringStartup.ts";
import type { Task3ExecutionAuthority } from "./task3ExecutionAuthority.ts";
type SchedulerRecoveryParticipants = Pick<NonNullable<ConstructorParameters<typeof FileScheduler>[1]>,
  "versionedTasks" | "verifyResultRevision" | "verifyRevisionCandidateAbandon" | "verifyCorrectionRestore" | "task3Source">;

function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 startup: " + reason); }
function requireSettings(current: ProjectConfiguration | null, bootHash:string):
  asserts current is Extract<ProjectConfiguration,{schema:"negi-project-configuration/2"}> {
  if(!current)throw new TaskSettingsHold("settings-missing");
  if(current.hash!==bootHash)throw new TaskSettingsHold("settings-changed");
  if(!current.projects.length)throw new TaskSettingsHold("settings-empty");
  if(current.schema!=="negi-project-configuration/2")throw new TaskSettingsHold("settings-legacy");
}
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
export function versionedTaskStartupEnabled(value: string | undefined): boolean {
  if (value === undefined || value === "") return false;
  check(value === "saved-setup/1", "activation invalid"); return true;
}
function checkedRegistration(setupRoot:string, stored:TaskStorageRegistration) {
  const registration = structuredClone(stored), root = join(setupRoot, "task-state");
  check(normalized(registration.root) === normalized(join(root, "master-conversations")) &&
    normalized(registration.turnRoot) === normalized(join(root, "master-turns")) &&
    normalized(registration.schedulerPath) === normalized(join(setupRoot, "scheduler.jsonl")), "existing runtime roots differ");
  return registration;
}

// A first model assignment can follow signed T3 work. Only the maintenance
// conversation check needs that history. Never enable V2 recovery or dispatch.
export async function initialModelSettingsSource(configuration:LocalProjectConfiguration,
  bootHash:string, stored:TaskStorageRegistration, official?:import("./task3PreparationInputs.ts").OfficialHistory) {
  const current=await configuration.current();
  check(current?.schema==="negi-project-configuration/1" && current.hash===bootHash && current.projects.length,
    "original first model settings required");
  const registration=checkedRegistration(configuration.setup.root,stored);
  return (await existingTask3SchedulerHistory(configuration,registration,official)).task3Source;
}
/** Existing signed history readers only. Safe to compose during maintenance:
 * no provider/catalog admission, writable proof store, runner, review service,
 * queued recovery or scheduler pump is opened. Proof reads are lazy. */
export async function existingVersionedSchedulerParticipants(options: {
  configuration: LocalProjectConfiguration; bootHash: string; official?:import("./task3PreparationInputs.ts").OfficialHistory; registration: TaskStorageRegistration;
  reviewProofDirectory: string; coordinator?: ExecutionProfileVersion; drafts?: TaskPlannerDraftAuthority;
  modelGenerations?: RuntimeModelGenerations;
}): Promise<SchedulerRecoveryParticipants & { task3Authority: Task3ExecutionAuthority | null }> {
  const current = await options.configuration.current(), setup = options.configuration.setup;
  requireSettings(current,options.bootHash);
  const registration = checkedRegistration(setup.root, options.registration);
  const projectId = current.projects[0]!.id;
  const binding = current.modelRegistry.bindings.find(b => b.role === "coordinator" && b.scope.kind === "project" && b.scope.projectId === projectId) ??
    current.modelRegistry.bindings.find(b => b.role === "coordinator" && b.scope.kind === "global");
  const raw = options.coordinator ?? (binding && current.modelRegistry.profiles.find(p => p.id === binding.profileId &&
    p.version === binding.profileVersion && p.hash === binding.profileHash));
  check(raw, "existing coordinator profile missing"); const coordinator = parseExecutionProfile(raw);
  const knowledgeProofDirectory = join(setup.root, "knowledge"), drafts = options.drafts ?? new TaskPlannerDraftAuthority({
    configuration: options.configuration, bootHash: options.bootHash, catalogs: [], knowledgeProofDirectory });
  let existingReader: Promise<VersionedTaskRevisionReader> | undefined, existingProofs: Promise<HumanReviewProofStore> | undefined;
  const readExistingProofs = () => existingProofs ??= HumanReviewProofStore.openExisting(join(setup.root, "authoring", "approvals"));
  const readExisting = () => existingReader ??= (async () => {
    const proofs = await readExistingProofs(), humanProofs = await HumanReviewProofStore.openExisting(options.reviewProofDirectory);
    const conversations = new MasterConversationAuthority({ root: registration.root, turnRoot: registration.turnRoot,
      masterId: "negi-master", scheduler: new FileScheduler(registration.schedulerPath, participants),
      stageStorage: "indexed", runtimeStorage: "indexed" });
    const planner = new TaskPlannerProvenance({ proofs, conversations, turnRoot: registration.turnRoot,
      masterId: "negi-master", profile: coordinator, drafts });
    const authoring = new VersionedTaskAuthoring({ configuration: options.configuration, bootHash: options.bootHash,
      proofs, planner, versionedTasks: true, knowledgeProofDirectory, modelGenerations: options.modelGenerations });
    return versionedTaskRevisionReader({ proofs, humanProofs, loadRun: runId => authoring.authority.loadRegistered(runId) });
  })();
  const { task3Source, task3Authority } = await existingTask3SchedulerHistory(options.configuration, registration,options.official);
  const participants: SchedulerRecoveryParticipants = { task3Source, versionedTasks: true,
    verifyResultRevision: async request => (await readExisting()).verifyScheduler(request),
    verifyRevisionCandidateAbandon: async request => (await readExisting()).verifySchedulerCandidateAbandon(request),
    verifyCorrectionRestore: async request => correctionRestoreSchedulerVerifier(await readExistingProofs())(request) };
  return { ...participants, task3Authority };
}
export async function openVersionedTaskStartup(options: {
  configuration: LocalProjectConfiguration; bootHash: string; official?:import("./task3PreparationInputs.ts").OfficialHistory;
  registration: TaskStorageRegistration; openReviews: () => Promise<LocalReviewService>;
  reviewProofDirectory: string;
  admitStorage: (participants: SchedulerRecoveryParticipants & { task3Authority: Task3ExecutionAuthority | null }) => Promise<void>;
  registerRun: LocalTaskService["registerVersionedRun"];
  trace?: StartupTrace;
}) {
  const current = await (options.trace ? options.trace.measure("versioned-current",()=>options.configuration.current()) : options.configuration.current()), setup = options.configuration.setup;
  requireSettings(current,options.bootHash);
  const registration = checkedRegistration(setup.root, options.registration), root = join(setup.root,"task-state");
  const runtime = new RuntimeJournalInventory({ root: join(root, "master-conversations"), turnRoot: registration.turnRoot,
    schedulerPath: registration.schedulerPath });
  const selected = (projectId: string, role: "coordinator" | "implementer"): ExecutionProfileVersion => {
    const binding = current.modelRegistry.bindings.find(b => b.role === role && b.scope.kind === "project" && b.scope.projectId === projectId) ??
      current.modelRegistry.bindings.find(b => b.role === role && b.scope.kind === "global");
    const raw = binding && current.modelRegistry.profiles.find(p => p.id === binding.profileId && p.version === binding.profileVersion && p.hash === binding.profileHash);
    if(!raw)throw new TaskSettingsHold(role==="coordinator"?"coordinator-missing":"implementer-missing");
    const profile = parseExecutionProfile(raw);
    check(profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" &&
      profile.providerId === "openai" && profile.effort !== null && profile.capabilityEvidence.accountIdentity === "verified",
      "role requires a supported verified profile"); return profile;
  };
  const selections = current.projects.map(project => ({ project, coordinator: selected(project.id, "coordinator"), implementer: selected(project.id, "implementer") }));
  const coordinator = selections[0]!.coordinator;
  check(selections.every(selection => selection.coordinator.hash === coordinator.hash), "active projects require the same resident coordinator profile");
  let admittedCatalog: ReturnType<typeof savedSetupCodexCatalog> | null = null;
  const modelGenerations = new RuntimeModelGenerations({ configuration: options.configuration, boot: current,
    coordinatorHash: coordinator.hash, catalogs: () => admittedCatalog ? [admittedCatalog] : [] });
  // Available before queued recovery/pump; this is a read-only identity, not a
  // late-bound Knowledge service or permission to create a missing key.
  const knowledgeProofDirectory = join(setup.root, "knowledge");
  const drafts = new TaskPlannerDraftAuthority({ configuration: options.configuration, bootHash: options.bootHash,
    catalogs: () => admittedCatalog ? [admittedCatalog] : [], knowledgeProofDirectory, modelGenerations });
  // Existing revision history must authenticate before any writable authority
  // opens. Missing proof stores are an error only if replay needs those proofs.
  const existingParticipants = await runtime.withStartupInspection(async () => {
    const audit = await (options.trace ? options.trace.measure("versioned-runtime-audit", () => runtime.audit()) : runtime.audit());
    check(audit.state === "clean", "runtime inventory requires reconciliation");
    const participants = await existingVersionedSchedulerParticipants({ ...options, coordinator, drafts, modelGenerations });
    if (options.trace) await options.trace.measure("versioned-storage-admission", () => options.admitStorage(participants));
    else await options.admitStorage(participants);
    return participants;
  });
  const reviews = await (options.trace ? options.trace.measure("versioned-reviews-open",()=>options.openReviews()) : options.openReviews());
  const openProofs = ()=>HumanReviewProofStore.open(join(setup.root, "authoring", "approvals"));
  const proofs = await (options.trace ? options.trace.measure("versioned-proofs-open",openProofs) : openProofs());
  let revisionReader: VersionedTaskRevisionReader;
  const { task3Source, task3Authority } = existingParticipants;
  const task3History = { task3Source };
  const schedulerParticipants: SchedulerRecoveryParticipants = { ...task3History, versionedTasks: true,
    verifyResultRevision: request => revisionReader.verifyScheduler(request),
    verifyRevisionCandidateAbandon: request => revisionReader.verifySchedulerCandidateAbandon(request),
    verifyCorrectionRestore: correctionRestoreSchedulerVerifier(proofs) };
  const conversations = new MasterConversationAuthority({ root: join(root, "master-conversations"), turnRoot: registration.turnRoot,
    masterId: "negi-master", scheduler: new FileScheduler(registration.schedulerPath, schedulerParticipants),
    stageStorage: "indexed", runtimeStorage: "indexed" });
  const planner = new TaskPlannerProvenance({ proofs, conversations, turnRoot: registration.turnRoot,
    masterId: "negi-master", profile: coordinator, drafts, reviewAvailable: true });
  const authoring = new VersionedTaskAuthoring({ configuration: options.configuration, bootHash: options.bootHash,
    proofs, planner, versionedTasks: true, tasks: { registerVersionedRun: options.registerRun }, knowledgeProofDirectory, modelGenerations });
  revisionReader = versionedTaskRevisionReader({ proofs, humanProofs: reviews.revisionAuthority(),
    loadRun: runId => authoring.authority.loadRegistered(runId) });
  const participant: VersionedTaskServiceParticipant = { authority: authoring.authority, proofs, reviews,
    revisionReader, applicationReleaseRecovery: "signed-native-finish/1", applicationNativeRecovery:"signed-terminal-dead-process/1",
    applicationActions:"accepted-native-object/1", modelCorrectionActions:"authenticated-model-revision/1",
    turnTimeoutMs: Math.max(...current.projects.map(p => p.preview.settings.timeLimitMinutes)) * 60_000 };
  const admitModelCatalog = (models: CodexModelCapability[], accountRef: string | null) => {
    const catalog = savedSetupCodexCatalog(models, new Date().toISOString(), accountRef);
    modelGenerations.assertActiveCatalog([catalog]);
    admittedCatalog = structuredClone(catalog);
  };
  return { authoring, planner, participant, schedulerParticipants, task3History, task3Authority, admitModelCatalog, modelGenerations, coordinator, reviews, conversations, turnRoot: registration.turnRoot,
    readProjectReferences: (executionId: string, references: string[]) => drafts.readProjectReferences(executionId, references),
    requiredModels: selections.flatMap(selection => [selection.coordinator, selection.implementer]).map(p => ({ model: p.model, effort: p.effort! })) };
}

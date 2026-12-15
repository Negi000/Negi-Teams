// Live proposal participant with independent Task3 source proof. Host startup
// opts in explicitly; recording a proposal grants no Task execution authority.
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { lstat, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { observeActiveDynamicCall, type CodexDynamicToolCall, type CodexDynamicCallAuthority } from "../master/appServerClient.ts";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";
import type { MasterConversationAuthority, MasterConversationStatus } from "./masterConversations.ts";
import { HumanReviewProofStore, task3PlannerSourceReference } from "./humanReviewProof.ts";
import { PlannerProposalInputError, readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { assertTaskPlannerTurnPaths } from "./taskPlannerEvidence.ts";
import { PlannerDraftPublicationError, type LivePlannerContext } from "./taskPlannerProvenance.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
import type { ExecutionSettingsSource } from "./sourcedExecutionAssignment.ts";
import { parseTask3PlannerSourceData, task3PlannerSourceId, assertTask3PlannerSavedSettings, task3PlannerConversationEvidence,
  task3PlannerInputPrefix, type Task3PlannerSourceData, type Task3PlannerSourceReceipt } from "./task3PlannerSourceEvidence.ts";
import type { Task3PreparationVerifier } from "./taskExecutionAssignmentPreparation.ts";
import { assertTask3PlannerEvidence, assertTask3PlannerPreparedSource, parseTask3AssignmentPreparation } from "./taskExecutionAssignmentEvidence.ts";
import { task3PlannerMasterId } from "./task3PlannerOwners.ts";

const exec = promisify(execFile), sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const normalize = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 planner: " + reason); }
export interface Task3PlannerChoice { configurationHash: string; projectId: string; source: ExecutionSettingsSource }
export interface Task3SavedPlannerSource {
  receipt: Task3PlannerSourceReceipt; evidenceRef: string; original: SavedExecutionSettings;
  project: ProjectConfiguration["projects"][number]; selected: ReturnType<typeof assertTask3PlannerSavedSettings>;
  inputSchema: "negi-task3-planner-input/1" | "negi-task3-planner-input/2";
}
type PlannerStageRead = {
  reference: string; masterId: string; requestId: string;
  owner: MasterConversationAuthority; proofRoot: string; turnRoot: string;
  read: () => Promise<MasterConversationStatus | null>;
};
type PreparationRead = PlannerStageRead & { active: boolean; failure: Error | null };
// Only the same host configuration object may carry a live observation between
// separate history and authoring participants. Nothing survives its callback.
const configurationReads = new WeakMap<LocalProjectConfiguration, AsyncLocalStorage<PreparationRead>>();
export class Task3PlannerSourceProvenance {
  private readonly preparationReads: AsyncLocalStorage<PreparationRead>;
  private readonly options: Readonly<{ configuration: LocalProjectConfiguration; proofs: HumanReviewProofStore;
    conversations: MasterConversationAuthority; turnRoot: string; masterId: string;
    choice: (executionId: string) => Promise<Task3PlannerChoice>; reviewAvailable?: boolean;
    withSavedSettings?: LocalProjectConfiguration["withSavedExecutionSettings"];
    projectConversations?: (masterId: string) => MasterConversationAuthority }>;
  constructor(options: Task3PlannerSourceProvenance["options"]) {
    check(isAbsolute(options.turnRoot) && /^[A-Za-z0-9_-]{1,100}$/.test(options.masterId) && typeof options.choice === "function", "host registration invalid");
    this.options = Object.freeze({ ...options, turnRoot: resolve(options.turnRoot) });
    let reads = configurationReads.get(options.configuration);
    if (!reads) { reads = new AsyncLocalStorage<PreparationRead>(); configurationReads.set(options.configuration, reads); }
    this.preparationReads = reads;
  }
  private async store() {
    const path = join(this.options.configuration.setup.root, "authoring", "task3-planner-proofs"), info = await lstat(path);
    check(info.isDirectory() && !info.isSymbolicLink() && normalize(await realpath(path)) === normalize(path) &&
      normalize(this.options.proofs.root) === normalize(path), "dedicated original proof store required");
  }
  private async baseline(repository: string, expected?: string): Promise<string> {
    const info = await lstat(repository); check(info.isDirectory() && !info.isSymbolicLink() && normalize(await realpath(repository)) === normalize(repository), "repository alias");
    const git = async (args: string[]) => (await exec("git", args, { cwd: repository, windowsHide: true, timeout: 10_000,
      maxBuffer: 1_000_000, env: withoutControlPlaneEnv() })).stdout.trim();
    check(normalize(await git(["rev-parse", "--show-toplevel"])) === normalize(repository) && !await git(["status", "--porcelain", "--untracked-files=all"]), "repository is dirty or differs");
    const value = await git(["rev-parse", "HEAD"]); check(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value) && (!expected || value === expected), "repository base changed"); return value;
  }
  private async conversation(data: Task3PlannerSourceData, requireInput: string, historicalRequest?: Buffer, observed?: PlannerStageRead) {
    assertTaskPlannerTurnPaths({ ...data.context }, this.options.turnRoot, this.options.masterId);
    const request = historicalRequest ?? await readTaskArtifactRef(this.options.turnRoot, data.context.requestRef);
    const provider = await readTaskArtifactRef(this.options.turnRoot, data.context.providerRef);
    check(JSON.parse(request.toString("utf8")).text.startsWith(requireInput), "selected role instructions not delivered in fixed turn input");
    const conversation = historicalRequest
      ? await (observed ? observed.read() : this.options.conversations.sourceStatus(data.context.conversationRequestId))
      : await this.options.conversations.status(data.context.conversationRequestId);
    const digest = task3PlannerConversationEvidence(data, request, provider, conversation);
    await readTaskArtifactRef(this.options.turnRoot, data.context.requestRef); await readTaskArtifactRef(this.options.turnRoot, data.context.providerRef);
    return digest;
  }
  async record(rawCall: CodexDynamicToolCall, authority: CodexDynamicCallAuthority, rawContext: LivePlannerContext,
    accountReference: () => Promise<string>): Promise<string> {
    assertExecutionContractDataBudget([rawCall, rawContext]); const call = structuredClone(rawCall), context = structuredClone(rawContext);
    check(call.tool === "negi_propose_task" && context.masterId === this.options.masterId, "operation or master differs");
    const observation = observeActiveDynamicCall(authority, call), proposal = readTaskPlannerProposal(call.arguments);
    const rawChoice = await this.options.choice(proposal.profile_id); assertExecutionContractDataBudget(rawChoice); const choice = structuredClone(rawChoice);
    check(choice && Object.keys(choice).sort().join() === "configurationHash,projectId,source", "choice fields invalid");
    await this.store(); let attempted = false, published: string | null = null;
    const id = task3PlannerSourceId({ masterId: context.masterId, ...observation });
    try {
      const admit = this.options.withSavedSettings ?? this.options.configuration.withSavedExecutionSettings.bind(this.options.configuration);
      return await admit(choice, async (saved, current) => {
        const project = current.projects.find(row => row.id === choice.projectId && row.executionId === proposal.profile_id); check(project, "selected project execution differs");
        const settings = project.preview.settings, task = proposal.task;
        check(normalize(observation.cwd) === normalize(settings.repository), "selected project repository differs from observed planner checkout");
        if (!task.allowedPaths.every(path => !/[\\:*?\[\]{}\0\r\n]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git") &&
          settings.allowedPaths.some(root => path === root || path.startsWith(root + "/")))) throw new PlannerProposalInputError("scope");
        if (task.maxAttempts > settings.maxAttempts || task.timeLimitMinutes > settings.timeLimitMinutes) throw new PlannerProposalInputError("limits");
        const resolved = resolveExecutionSettings(saved.settings, choice.projectId), role = resolved.planner;
        const binding = [...resolved.sources.project, ...resolved.sources.global].find(row => row.role.id === role.id)!;
        const data: Task3PlannerSourceData = { runId: "task-" + id, projectId: choice.projectId, projectExecutionId: project.executionId,
          configuration: { version: current.version, hash: current.hash }, settingsSource: saved.source,
          baseSha: await this.baseline(settings.repository), accountRef: await accountReference(), observation,
          planner: { role, masterId: context.masterId, threadId: observation.threadId, turnId: observation.turnId, callId: observation.callId,
            workId: context.workId, settingsSha256: context.settingsSha256, turnRequestSha256: context.requestRef.slice(-64), profileHash: binding.profile.hash },
          context: { ...context, conversationSha256: "" }, argumentsJson: JSON.stringify(call.arguments), planSha256: sha(task.implementationPlan.join("\n")) };
        data.context.conversationSha256 = await this.conversation(data, task3PlannerInputPrefix(saved, choice.projectId));
        assertTask3PlannerSavedSettings(data, saved); parseTask3PlannerSourceData(data);
        return this.options.proofs.withTaskAuthority(async () => {
          check(await accountReference() === data.accountRef, "account changed before signing"); observeActiveDynamicCall(authority, call);
          await this.baseline(settings.repository, data.baseSha); attempted = true;
          published = await this.options.proofs.createTask3PlannerSourceReceipt(data);
          check(await accountReference() === data.accountRef, "account changed during signing"); observeActiveDynamicCall(authority, call);
          await this.baseline(settings.repository, data.baseSha); await this.conversation(data, task3PlannerInputPrefix(saved, choice.projectId));
          return published;
        });
      });
    } catch (error) { if (attempted) throw new PlannerDraftPublicationError(id, published, error); throw error; }
  }
  private sourceOwner(data: Task3PlannerSourceData) {
    if (data.planner.masterId === this.options.masterId) return this.options.conversations;
    check(this.options.projectConversations && data.planner.masterId === task3PlannerMasterId(data.projectId), "unregistered project planner identity");
    return this.options.projectConversations(data.planner.masterId);
  }
  /** Original signed settings/conversation replay. Today's choice, provider and
   * repository working state are not required to inspect an old proposal. */
  savedSource(reference: string): Promise<Task3SavedPlannerSource> {
    const observation = this.sourceObservation(reference);
    return observation
      ? this.inPreparationRead(observation, () => this.readSavedSource(reference, observation))
      : this.readSavedSource(reference);
  }
  private sourceObservation(reference: string) {
    const observation = this.preparationReads.getStore();
    return observation?.reference === reference && normalize(observation.proofRoot) === normalize(this.options.proofs.root) &&
      normalize(observation.turnRoot) === normalize(this.options.turnRoot) ? observation : undefined;
  }
  private async inPreparationRead<T>(observation: PreparationRead, read: () => Promise<T>): Promise<T> {
    check(observation.active && !observation.failure, "planner source observation ended or failed");
    try {
      const result = await read();
      check(observation.active && !observation.failure, "planner source observation ended or failed");
      return result;
    } catch (error) {
      observation.failure ??= error instanceof Error ? error : new Error("Planner source observation failed", { cause: error });
      throw error;
    }
  }

  private async readSavedSource(reference: string, observed?: PlannerStageRead): Promise<Task3SavedPlannerSource> {
    await this.store(); const receipt = await this.options.proofs.readTask3PlannerSourceReceipt(reference), data = receipt.data;
    if (observed) check(observed.reference === reference && observed.masterId === data.planner.masterId &&
      observed.requestId === data.context.conversationRequestId, "observed planner source differs");
    if (observed && !this.sourceOwner(data).sameSourceRegistration(observed.owner))
      return this.readSavedSource(reference);
    if (data.planner.masterId !== this.options.masterId)
      return new Task3PlannerSourceProvenance({ ...this.options, masterId: data.planner.masterId,
        conversations: this.sourceOwner(data) }).readSavedSource(reference, observed);
    const { revision, saved: original } = await this.options.configuration.readHistoricalExecutionSources(data.configuration, data.settingsSource);
    check(original, "original settings source missing"); const selected = assertTask3PlannerSavedSettings(data, original);
    const project = revision?.projects.find(row => row.id === data.projectId && row.executionId === data.projectExecutionId); check(project, "original project registration missing");
    const requestBytes = await readTaskArtifactRef(this.options.turnRoot, data.context.requestRef);
    const request = JSON.parse(requestBytes.toString("utf8"));
    check(typeof request.text === "string", "original planner input missing");
    const header = JSON.parse(request.text.split("\n\n", 1)[0]);
    check(header?.schema === "negi-task3-planner-input/1" || header?.schema === "negi-task3-planner-input/2", "original planner input unsupported");
    const inputSchema = header.schema as "negi-task3-planner-input/1" | "negi-task3-planner-input/2";
    await this.conversation(data, task3PlannerInputPrefix(original, data.projectId, inputSchema === "negi-task3-planner-input/1" ? 1 : 2), requestBytes, observed);
    if (inputSchema === "negi-task3-planner-input/2")
      check(normalize(data.observation.cwd) === normalize(project.preview.settings.repository), "original project checkout differs");
    return { receipt, evidenceRef: reference, original, project, selected, inputSchema };
  }
  async findDraftReference(id: string) {
    await this.store();
    return (await this.options.proofs.findTask3PlannerSource(id))?.evidenceRef ?? null;
  }
  async recoverDraft(id: string) {
    const reference = await this.findDraftReference(id);
    return reference ? this.savedSource(reference) : null;
  }
  /** Discover only authenticated sources for the original durable user request.
   * Provider text and tool reply URLs never select a plan or a filesystem path. */
  async sourcesForPlanningRequest(projectId: string, requestId: string): Promise<Task3SavedPlannerSource[]> {
    const { names, matching } = await this.planningRequestReferences(projectId, requestId);
    const result = matching.length ? [await this.savedSource(matching[0]!)] : [];
    check(isDeepStrictEqual(names, (await readdir(this.options.proofs.root)).sort()), "source catalog changed");
    return result;
  }
  /** A lookup key only. The project reader independently verifies its registration. */
  async registeredTaskCandidate(projectId: string, requestId: string) {
    const { matching } = await this.planningRequestReferences(projectId, requestId);
    return matching[0] ? task3PlannerSourceReference(matching[0]).id : null;
  }
  /** Share only the original signed source for this request. Turn/runtime
   * inventories remain independent; publication waits for the source closing. */
  async withPlanningRequestObservation<T>(projectId: string, requestId: string, inspect: () => Promise<T>): Promise<T> {
    const { names, matching } = await this.planningRequestReferences(projectId, requestId);
    const result = matching.length ? await this.withSourceObservation(matching[0]!, inspect) : await inspect();
    check(isDeepStrictEqual(names, (await readdir(this.options.proofs.root)).sort()), "source catalog changed");
    return result;
  }
  private async planningRequestReferences(projectId: string, requestId: string) {
    check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId), "request identity invalid");
    const masterId = task3PlannerMasterId(projectId); await this.store();
    const matching: string[] = [];
    const names = await this.options.proofs.forEachTask3PlannerSource(source => {
      const data = source.receipt.data;
      if (data.planner.workId === "master-" + requestId) {
        check(data.projectId === projectId && data.planner.masterId === masterId, "source belongs to a different planner");
        matching.push(source.evidenceRef);
      }
    });
    check(matching.length <= 1, "request has multiple sources");
    return { names, matching };
  }
  async savedDraftView(reference: string) {
    const saved = await this.savedSource(reference), proposal = readTaskPlannerProposal(JSON.parse(saved.receipt.data.argumentsJson));
    return { draftSchema: saved.receipt.schema, draftId: saved.receipt.id, runId: saved.receipt.data.runId, title: proposal.task.title,
      hash: reference.slice(-64), status: "draft" as const, plannerEvidenceRef: reference,
      reviewAvailable: this.options.reviewAvailable === true,
      url: this.options.reviewAvailable === true ? "/task-plans/v3?id=" + saved.receipt.id : null,
      saved: true as const, executionStarted: false as const, humanConfirmationRequired: true as const };
  }
  /** Actual independent verifier for the preparation participant. Contract,
   * compiler/Knowledge/base acceptance still belongs to verifyInputs. */
  readonly verifyPreparation: Task3PreparationVerifier["verifyPlanner"] = (preview, bytes) => this.verifyPreparedSource(preview, bytes);

  readonly withPreparationObservation: NonNullable<Task3PreparationVerifier["withPlannerObservation"]> = async (preview, bytes, inspect) => {
    const reference = this.preparationSource(preview, bytes).reference;
    return this.withSourceObservation(reference, async () => {
      const observation = this.preparationReads.getStore()!;
      let active = true;
      const verify: Task3PreparationVerifier["verifyPlanner"] = async (current, inputs) => {
        check(active, "preparation observation ended or failed");
        return this.inPreparationRead(observation, async () => {
          const result = await this.verifyPreparedSource(current, inputs, observation);
          check(active, "preparation observation ended or failed");
          return result;
        });
      };
      try { return await inspect(verify); } finally { active = false; }
    });
  };

  private async withSourceObservation<T>(reference: string, inspect: () => Promise<T>): Promise<T> {
    await this.store();
    const { data } = await this.options.proofs.readTask3PlannerSourceReceipt(reference);
    const requestId = data.context.conversationRequestId, owner = this.sourceOwner(data);
    const current = this.sourceObservation(reference);
    if (current && owner.sameSourceRegistration(current.owner)) return this.inPreparationRead(current, async () => {
      check(current.masterId === data.planner.masterId && current.requestId === requestId, "observed planner source differs");
      const result = await inspect();
      await readTaskArtifactRef(this.options.turnRoot, data.context.requestRef);
      await readTaskArtifactRef(this.options.turnRoot, data.context.providerRef);
      return result;
    });
    return owner.withStorage(async () => {
      let opened!: (read: PlannerStageRead["read"]) => void, openingFailed!: (error: unknown) => void, inspected!: () => void;
      const opening = new Promise<PlannerStageRead["read"]>((resolve, reject) => { opened = resolve; openingFailed = reject; });
      const inspectionDone = new Promise<void>(resolve => { inspected = resolve; });
      void opening.catch(() => {});
      const observation: PreparationRead = { reference, masterId: data.planner.masterId, requestId,
        owner, proofRoot: this.options.proofs.root, turnRoot: this.options.turnRoot, active: true, failure: null,
        read: async () => {
          const read = await opening;
          check(observation.active && !observation.failure, "planner source observation ended or failed");
          return read();
        } };
      // Open the original source alongside the independent turn/runtime readers.
      // A participant cannot use it until the native opening authenticates it;
      // the native closing waits until every inspected reader has drained.
      const native = owner.withSourceStatus(requestId, async read => { opened(read); await inspectionDone; });
      void native.catch(openingFailed);
      const inspection = this.preparationReads.run(observation, async () => {
        try {
          const result = await inspect();
          if (observation.failure) throw observation.failure;
          return result;
        } finally { observation.active = false; inspected(); }
      });
      const [result, closed] = await Promise.allSettled([inspection, native]);
      if (closed.status === "rejected") throw closed.reason;
      if (result.status === "rejected") throw result.reason;
      // The final turn artifacts still get checked after the native stage closes.
      await readTaskArtifactRef(this.options.turnRoot, data.context.requestRef);
      await readTaskArtifactRef(this.options.turnRoot, data.context.providerRef);
      return result.value;
    }, true);
  }

  private preparationSource(preview: Parameters<Task3PreparationVerifier["verifyPlanner"]>[0], bytes: Parameters<Task3PreparationVerifier["verifyPlanner"]>[1]) {
    const pinned = parseTask3AssignmentPreparation(preview); assertTask3PlannerEvidence(pinned, bytes);
    for (const key of ["plannerEvidenceRef", "planRef", "proposalRef"] as const)
      check(pinned.artifacts[key].endsWith("#sha256=" + sha(bytes[key])), "planner input bytes differ from fixed ref");
    const evidence = JSON.parse(bytes.plannerEvidenceRef.toString("utf8"));
    check(evidence.schema === "negi-task3-planner-evidence/2" && typeof evidence.sourceProofRef === "string", "independent source proof required");
    return { assignment: pinned.assignment, reference: evidence.sourceProofRef };
  }

  private async verifyPreparedSource(preview: Parameters<Task3PreparationVerifier["verifyPlanner"]>[0],
    bytes: Parameters<Task3PreparationVerifier["verifyPlanner"]>[1], observed?: PlannerStageRead) {
    const { assignment, reference } = this.preparationSource(preview, bytes);
    const saved = await (observed ? this.readSavedSource(reference, observed) : this.savedSource(reference)), data = saved.receipt.data;
    assertTask3PlannerPreparedSource(assignment, data, bytes);
    // Preparation may target a later configuration with the same signed project.
    // Authenticate that revision after reading the original conversation.
    const version = (await this.options.configuration.history()).find(row => row.version === assignment.configuration.version && row.hash === assignment.configuration.hash);
    const project = version?.projects.find(row => row.id === data.projectId && row.executionId === data.projectExecutionId);
    check(project && project.preview.hash === saved.project.preview.hash, "admitted project differs from original planner registration");
    return saved;
  }
}

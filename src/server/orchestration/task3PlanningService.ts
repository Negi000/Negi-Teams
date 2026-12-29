// Normal planning intake. A durable user request precedes any model activity;
// retained intent without authoritative terminal evidence is never resent.
import { ModelCatalogMismatch } from "../master/codexAppServerBrain.ts";
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseTask3PlanningRequest, task3PlanningHoldMessages, task3PlanningProjectId, type Task3ArchiveFollowUp, type Task3PlanningCatalog,
  type Task3PlanningHostHold,
  type Task3BridgeImagePin, type Task3PlanningRequest, type Task3PlanningStatus } from "../../shared/task3Planning.ts";
import { readTask3ContinuationHead } from "./task3WorktreeGit.ts";
import { initializeTask3Store } from "./task3StoreOpening.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { ProjectTaskStatusRead } from "./scheduler.ts";
import type { MasterConversationAuthority } from "./masterConversations.ts";
import type { Task3PlannerSession } from "./task3PlannerSession.ts";
import type { Task3PlannerChoice, Task3PlannerSourceProvenance } from "./task3PlannerSourceProvenance.ts";
import { task3PlannerMasterId } from "./task3PlannerOwners.ts";
import { sameTask3PlannerProject } from "./task3PlannerGeneration.ts";
import { verifyOfficialObservation } from "./officialPlanEvidence.ts";
import { prepareOfficialProposalCandidate, inspectOfficialRequestDispatch, prepareOfficialPlanInput, compareOfficialRequestDraft, inspectOfficialPlanningRequest, type OfficialPlanFacts } from "./task3OfficialPlanning.ts";
import { task3PlannerInput } from "./task3PlannerSourceEvidence.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";
import { assertExecutionContractDataBudget, type TypedExecutionProfile, type TypedProviderCatalog } from "./providerExecutionContract.ts";
import { parsePlanningImagePin, planningRequestId, planningTurnText, Task3PlanningRequests, type Task3PlanningIntent } from "./task3PlanningRequests.ts";
import { verifyBridgePng } from "./fileBridgePng.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import type { CodexSubscriptionConnection, ManagedSubscriptionTaskAccount } from "./codexSubscription.ts";

function check(value: unknown, message: string): asserts value { if (!value) throw Error("Task3 planning: " + message); }
const identity = (choice: Task3PlannerChoice) => createHash("sha256").update(JSON.stringify(choice)).digest("hex");
const terminal = (phase: Task3PlanningStatus["phase"]) => ["completed", "failed", "interrupted", "not-sent"].includes(phase);
const overviewPageSize = 10;
const overviewRecentLimit = 6;

/** Early warning only. The actual writer also checks both Git directories under its own pins. */
async function applicationVolumeWarnings(setupRoot: string, projects: ProjectConfiguration["projects"]) {
  const flagged = new Set<string>();
  if (process.platform !== "win32") return flagged;
  const storage = await lstat(setupRoot, { bigint: true }).catch(() => null);
  if (!storage?.isDirectory()) return flagged;
  await Promise.all(projects.map(async project => {
    const target = await lstat(project.preview.settings.repository, { bigint: true }).catch(() => null);
    if (target?.isDirectory() && target.dev !== storage.dev) flagged.add(project.id);
  }));
  return flagged;
}
type OverviewDraft = { id: string; title: string };
interface PlanningOverview {
  projects: { id: string; title: string; hasRequest: boolean; applicationStorage?: "different-volume" }[];
  recent: { projectId: string; title: string; requestId: string; at: string }[];
  tasks?: (OverviewDraft & { projectId: string; projectTitle: string; at: string })[];
  selected: {
    projectId: string;
    receipt: { requestId: string; phase: Task3PlanningStatus["phase"]; drafts: OverviewDraft[] } | null;
    conversation?: { request: string; response: string | null; image?: Task3BridgeImagePin };
    history: { requestId: string; at: string }[];
    newer: string | null;
    older: string | null;
  } | null;
}
type PlanningImage = { pin: Task3BridgeImagePin; data: Buffer };
function supportsImage(catalog: TypedProviderCatalog | null | undefined, profile: TypedExecutionProfile) {
  return catalog?.accountIdentity === "verified" && catalog.accountRef === profile.accountRef && catalog.providerId === profile.providerId &&
    catalog.adapterId === profile.adapterId && catalog.adapterVersion === profile.adapterVersion &&
    catalog.models.some(model => model.model === profile.model && model.inputModalities.includes("image"));
}
function plannerSelection(settings: ReturnType<typeof resolveExecutionSettings>) {
  const binding = [...settings.sources.project, ...settings.sources.global].find(row => row.role.id === settings.planner.id);
  return binding && { role: binding.role.hash, profile: binding.profile.hash, workflow: settings.workflow.hash, policy: settings.policy.hash };
}

/** Subscription planning starts a fresh owned session per request. Reusing
 * the project and planner allows a new worker configuration after a terminal
 * receipt, while a different planner still needs an explicit handoff. */
function previousSubscriptionPlanner(previous: Task3PlannerChoice, current: ProjectConfiguration,
  versions: readonly ProjectConfiguration[], saved: readonly SavedExecutionSettings[]) {
  const projectId = previous.projectId;
  const previousProject = versions.find(row => row.hash === previous.configurationHash)?.projects.find(row => row.id === projectId);
  const currentProject = current.projects.find(row => row.id === projectId);
  const previousSource = saved.find(row => isDeepStrictEqual(row.source, previous.source));
  if (!previousProject || !currentProject || !previousSource || !sameTask3PlannerProject(previousProject,currentProject)) return undefined;
  return plannerSelection(resolveExecutionSettings(previousSource.settings, projectId));
}
async function archiveTargetMatches(source: Task3ArchiveFollowUp, projectId: string, configuration: ProjectConfiguration | null) {
  if (configuration?.hash !== source.targetConfigurationSha256) return false;
  const repository = configuration.projects.find(project => project.id === projectId)?.preview.settings.repository;
  return Boolean(repository && await readTask3ContinuationHead(repository, source.targetHead).catch(() => null) === source.targetHead);
}
export class Task3PlanningRejected extends Error {
  readonly notAccepted = true;
  constructor(readonly status: 400 | 409 | 503, message: string) { super(message); }
}
function parseRequest(value: unknown): Task3PlanningRequest {
  try {
    assertExecutionContractDataBudget(value);
    return parseTask3PlanningRequest(value);
  } catch { throw new Task3PlanningRejected(400, "プロジェクト・計画担当・依頼内容を確認してください。"); }
}
type Options = {
  configuration: LocalProjectConfiguration; planner: Task3PlannerSourceProvenance;
  conversations: (masterId: string) => MasterConversationAuthority;
  createSession: (choice: Task3PlannerChoice, account?: ManagedSubscriptionTaskAccount, residentChoice?: Task3PlannerChoice) => Promise<Task3PlannerSession>;
  releaseSession?: (session: Task3PlannerSession) => void;
  subscription?: Pick<CodexSubscriptionConnection, "status" | "withSelectedAccount"> & Partial<Pick<CodexSubscriptionConnection, "taskPlanningCatalog">>;
  hostHold: () => Task3PlanningHostHold | null;
};
type Job = { intent: Task3PlanningIntent; image?: Buffer; phase: "starting" | "running"; done: Promise<void> };
export class Task3PlanningService {
  private closed = false;
  private admitting: { id: string; done: Promise<unknown> } | null = null;
  private readonly jobs = new Map<string, Job>();
  private readonly sessions = new Map<string, { choice: Task3PlannerChoice; session: Task3PlannerSession }>();
  private readonly uncertain = new Set<string>();
  private releaseFailure: unknown = null;
  private constructor(private readonly options: Options, private readonly requests: Task3PlanningRequests) {}
  static async open(options: Options) {
    const requests = await initializeTask3Store(options.configuration, () => Task3PlanningRequests.open(
      join(options.configuration.setup.root, "authoring", "task3-planning-requests")));
    return new Task3PlanningService(options, requests);
  }
  private hostHold() { return this.closed || this.releaseFailure ? "host-held" : this.options.hostHold(); }
  private writable() { return this.hostHold() === null; }
  private admissionHold() { return this.hostHold() ?? (this.accountReady() ? null : "subscription-held"); }
  private catalogHold() { return this.admitting || this.jobs.size ? "busy" : this.admissionHold(); }
  private accountReady() {
    const subscription = this.options.subscription;
    if (!subscription) return true;
    const state = subscription.status();
    return state.phase === "ready" && state.selectedAccount?.ready === true;
  }
  private view(intent: Task3PlanningIntent, phase: Task3PlanningStatus["phase"], text = "", draftIds: string[] = []): Task3PlanningStatus {
    return { requestId: intent.requestId, projectId: intent.choice.projectId, phase, text, draftIds, executionStarted: false, noAutomaticRetry: true };
  }
  private async choices() {
    const { history, executionSettings: saved } = await this.options.configuration.executionSettingsSnapshot();
    const configuration = history.at(-1);
    check(configuration && configuration.projects.length <= 20, "current project registration unavailable");
    return { configuration, history, saved };
  }
  async overview(projectId?: string, requestId?: string, includeTasks = false,
    projectTask?: ProjectTaskStatusRead & { projectId: string; requestId: string }): Promise<PlanningOverview> {
    const configuration = await this.options.configuration.current();
    check(configuration && configuration.projects.length <= 20, "current project registration unavailable");
    // This is a readonly lookahead, not membership or execution authority.
    // Publish only after the full chain binds its exact envelope and closes.
    const preliminary = requestId && configuration.projects.some(project => project.id === projectId) ?
      this.requests.observeIntentForRead(requestId).then(async observed => {
        if (!observed || observed.intent.choice.projectId !== projectId) return null;
        const drafts: OverviewDraft[] = [];
        return { ...observed, status: await this.resolveStatus(observed.intent, drafts), drafts };
      }) : undefined;
    void preliminary?.catch(() => {});
    try {
    const read = async (inventory?: Awaited<ReturnType<Task3PlanningRequests["verifiedInventory"]>>) => {
    const [histories, applicationWarnings] = await Promise.all([inventory?.histories ?? this.requests.histories(),
      applicationVolumeWarnings(this.options.configuration.setup.root, configuration.projects)]);
    const projects = configuration.projects.map(project => ({ id: project.id, title: project.preview.settings.title,
      hasRequest: histories.has(project.id),
      ...(applicationWarnings.has(project.id) ? { applicationStorage: "different-volume" as const } : {}) }));
    const recent = projects.flatMap(project => {
      const head = histories.get(project.id)?.[0];
      return head ? [{ projectId: project.id, title: project.title, requestId: head.requestId, at: head.at }] : [];
    }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.projectId.localeCompare(b.projectId)).slice(0, overviewRecentLimit);
    const homeTasks: Array<OverviewDraft & { projectId: string; projectTitle: string; at: string }> = [];
    if(includeTasks){
      check(inventory,"verified inventory required for Task shortcuts");
      for(const entry of recent){
        const intent=await inventory.readIntent(entry.requestId);
        check(intent?.choice.projectId===entry.projectId,"Task shortcut project differs");
        const recorded:OverviewDraft[]=[];
        await this.resolveStatus(intent,recorded);
        homeTasks.push(...recorded.map(draft=>({...draft,projectId:entry.projectId,projectTitle:entry.title,at:entry.at})));
      }
    }
    const home = includeTasks ? { tasks: homeTasks } : {};
    const project = projectId ? projects.find(row => row.id === projectId) : undefined;
    const history = (project && histories.get(project.id)) ?? [];
    const index = requestId ? history.findIndex(row => row.requestId === requestId) : 0;
    const drafts: OverviewDraft[] = [];
    const row = history[index];
    const early = await preliminary;
    const selected = row && await inventory?.readIntent(row.requestId, early?.receiptSha256);
    let status: Task3PlanningStatus | undefined;
    if (selected && early) {
      check(isDeepStrictEqual(selected, early.intent), "observed planning intent differs from inventory");
      status = early.status; drafts.push(...early.drafts);
    } else if (selected) {
      const observation = !requestId && projectTask && projectTask.projectId === selected.choice.projectId &&
        projectTask.requestId === selected.requestId ? projectTask : undefined;
      status = await this.resolveStatus(selected, drafts, observation);
    }
    // The selected intent came from the signed inventory. The display is
    // withheld if any of those exact bytes changed while reading status.
    await inventory?.confirmUnchanged();
    check((await this.options.configuration.current())?.hash === configuration.hash, "project overview changed");
    if (!project || index < 0) return { ...home, projects, recent, selected: null };
    const offset = Math.floor(index / overviewPageSize) * overviewPageSize;
    return { ...home, projects, recent, selected: { projectId: project.id,
      receipt: status ? { requestId: status.requestId, phase: status.phase, drafts } : null,
      ...(requestId && selected && status ? { conversation: { request: selected.text, response: status.text || null,
        ...(selected.image ? { image: selected.image } : {}) } } : {}),
      history: history.slice(offset, offset + overviewPageSize).map(({ requestId, at }) => ({ requestId, at })),
      newer: history[offset - overviewPageSize]?.requestId ?? null,
      older: history[offset + overviewPageSize]?.requestId ?? null } };
    };
    return includeTasks || configuration.projects.some(project => project.id === projectId)
      ? await this.requests.withVerifiedInventory(read) : await read();
    } finally { if (preliminary) await Promise.allSettled([preliminary]); }
  }
  async catalog(): Promise<Task3PlanningCatalog> {
    const { configuration, history, saved } = await this.choices();
    const [heads, applicationWarnings] = await Promise.all([this.requests.heads(),
      applicationVolumeWarnings(this.options.configuration.setup.root, configuration.projects)]);
    const imageCatalog = this.catalogHold() === null ? await this.options.subscription?.taskPlanningCatalog?.(true) : null;
    const unavailableReason = this.catalogHold();
    return { available: unavailableReason === null, unavailableReason,
      projects: configuration.projects.map(project => {
        const head = heads.get(project.id), owned = this.sessions.get(project.id);
        const previous = owned?.choice ?? head?.choice;
        const retainedPlanner = !owned && this.options.subscription && previous ?
          previousSubscriptionPlanner(previous, configuration, history, saved) : undefined;
        return { id: project.id, title: project.preview.settings.title, latestRequestId: head?.requestId ?? null,
          ...(applicationWarnings.has(project.id) ? { applicationStorage: "different-volume" as const } : {}),
          choices: saved.flatMap(row => {
            try {
              const resolved = resolveExecutionSettings(row.settings, project.id), role = resolved.roleDefinitions.find(r => r.id === resolved.planner.id)!;
              const binding = [...resolved.sources.project, ...resolved.sources.global].find(r => r.role.id === role.id)!;
              if (role.access !== "read-only") return [];
              const choice: Task3PlannerChoice = { configurationHash: configuration.hash, projectId: project.id, source: row.source };
              const compatible = retainedPlanner && isDeepStrictEqual(retainedPlanner, plannerSelection(resolved));
              const handoffRequired = Boolean(previous && !isDeepStrictEqual(previous, choice) && !compatible ||
                owned && owned.session.status().state !== "ready");
              return [{ id: identity(choice), version: row.source.configuration.version, role: role.title,
                model: binding.profile.model, effort: String(binding.profile.parameters.effort ?? ""),
                ...(unavailableReason === null && supportsImage(imageCatalog, binding.profile) ? { imageSupported: true as const } : {}),
                handoffRequired }];
            } catch { return []; }
          }).reverse() };
      }) };
  }
  private async recorded(intent: Task3PlanningIntent, drafts?: OverviewDraft[], projectTask?: ProjectTaskStatusRead): Promise<Task3PlanningStatus> {
    if (await this.requests.wasNotSent(intent)) return this.view(intent, "not-sent");
    const { history, executionSettings: saved } = await this.options.configuration.executionSettingsSnapshot();
    const original = history.find(row => row.hash === intent.choice.configurationHash), project = original?.projects.find(row => row.id === intent.choice.projectId);
    const source = saved.find(row => isDeepStrictEqual(row.source, intent.choice.source));
    check(original && project && source, "original planning configuration missing");
    const resolved = resolveExecutionSettings(source.settings, project.id), role = resolved.roleDefinitions.find(row => row.id === resolved.planner.id)!;
    const binding = [...resolved.sources.project, ...resolved.sources.global].find(row => row.role.id === role.id)!;
    check(role.access === "read-only" && typeof binding.profile.parameters.effort === "string", "original planner codec unavailable");
    const effort = binding.profile.parameters.effort;
    const conversations = this.options.conversations(task3PlannerMasterId(project.id));
    const [recorded, proofs] = await conversations.withRecordedTurnRead(() =>
      this.options.planner.withPlanningRequestObservation(project.id, intent.requestId, async () => {
      // Independent turn/runtime readers retain their closing audits. Only the
      // exact signed source observation is shared while its native lease lives.
      // Drain both readers before closing that observation or propagating failure.
      const results = await Promise.allSettled([
        conversations.recordedTurn(intent.requestId, {
          text: task3PlannerInput(source, project.id, planningTurnText(intent), intent.schema !== "negi-task3-planning-intent/1"), cwd: project.preview.settings.repository,
          model: binding.profile.model, effort }, projectTask),
        this.options.planner.sourcesForPlanningRequest(project.id, intent.requestId),
      ]);
      const [turn, sources] = results;
      if (turn.status === "rejected") throw turn.reason;
      if (sources.status === "rejected") throw sources.reason;
      return [turn.value, sources.value] as const;
    }));
    if (!recorded || !terminal(recorded.phase)) return this.view(intent, "needs-reconciliation");
    for (const proof of proofs) check(proof.inputSchema === "negi-task3-planner-input/2" &&
      isDeepStrictEqual(proof.receipt.data.configuration, { version: original.version, hash: original.hash }) &&
      isDeepStrictEqual(proof.receipt.data.settingsSource, intent.choice.source), "saved plan differs from original user selection");
    if (drafts) drafts.push(...proofs.map(({ receipt }) => ({ id: receipt.id, title: readTaskPlannerProposal(JSON.parse(receipt.data.argumentsJson)).task.title })));
    return this.view(intent, recorded.phase, recorded.text, proofs.map(proof => proof.receipt.id));
  }
  async status(requestId: string): Promise<Task3PlanningStatus | null> {
    check(planningRequestId.test(requestId), "request identity invalid");
    const row = await this.requests.lookup(requestId);
    if (!row) {
      check(this.admitting?.id !== requestId, "planning request admission still in progress");
      return null;
    }
    if ("closed" in row) return { ...row.closed, phase: "not-sent", text: "", draftIds: [], executionStarted: false, noAutomaticRetry: true };
    return this.resolveStatus(row.intent);
  }
  private async resolveStatus(intent: Task3PlanningIntent, drafts?: OverviewDraft[], projectTask?: ProjectTaskStatusRead): Promise<Task3PlanningStatus> {
    const job = this.jobs.get(intent.requestId);
    if (job) { check(isDeepStrictEqual(job.intent, intent), "active intent changed"); return this.view(intent, job.phase); }
    if (this.uncertain.has(intent.requestId)) return this.view(intent, "needs-reconciliation");
    // Fail closed for missing/partial/invalid retained state; a claimed request
    // is never downgraded into permission for another provider submission.
    try { return await this.recorded(intent, drafts, projectTask); } catch { return this.view(intent, "needs-reconciliation"); }
  }
  submit(value: unknown, archiveFollowUp?: Task3ArchiveFollowUp, image?: PlanningImage): Promise<Task3PlanningStatus> {
    const input = parseRequest(value);
    const source = archiveFollowUp && { taskId: archiveFollowUp.taskId, reviewSha256: archiveFollowUp.reviewSha256,
      archiveSha256: archiveFollowUp.archiveSha256, targetConfigurationSha256: archiveFollowUp.targetConfigurationSha256,
      targetHead: archiveFollowUp.targetHead };
    let approved: PlanningImage | undefined;
    if (image) {
      const pin = parsePlanningImagePin(image.pin);
      check(!source && Buffer.isBuffer(image.data) && image.data.length === pin.bytes, "attachment data or source differs");
      const data = Buffer.from(image.data);
      check(createHash("sha256").update(data).digest("hex") === pin.sha256, "attachment hash differs");
      verifyBridgePng(data);
      approved = { pin, data };
    }
    return this.serialize(input.requestId, () => this.admit(input, source, approved));
  }
  inspectOfficialRequest(projectId: string, requestId: string) {
    return inspectOfficialPlanningRequest(this.options.configuration,this.requests,projectId,requestId);
  }

  compareOfficialDraft(projectId: string, requestId: string, facts: OfficialPlanFacts, marker: unknown, preview: unknown) {
    return compareOfficialRequestDraft(this.options.configuration,this.requests,projectId,requestId,facts,marker,preview);
  }

  inspectOfficialDispatch(projectId: string, requestId: string, facts: OfficialPlanFacts, marker: Buffer, fingerprint: string, publicKey: string) {
    return inspectOfficialRequestDispatch(this.options.configuration,this.requests,projectId,requestId,facts,marker,fingerprint,publicKey);
  }

  async verifyOfficialDraft(projectId: string, requestId: string, facts: OfficialPlanFacts, bytes: Buffer, fingerprint: string, marker: Buffer) {
    check(Buffer.isBuffer(bytes) && bytes.length <= 512_000 && Buffer.isBuffer(marker) && marker.length <= 16_384,
      "invalid official planning evidence");
    const original = Buffer.from(bytes), dispatch = Buffer.from(marker);
    const input = await prepareOfficialPlanInput(this.options.configuration,this.requests,projectId,requestId,facts,"");
    return verifyOfficialObservation(input,original,fingerprint,dispatch);
  }

  prepareOfficialCandidate(projectId: string, requestId: string, facts: OfficialPlanFacts, bytes: Buffer, fingerprint: string, marker: Buffer) {
    return prepareOfficialProposalCandidate(this.options.configuration,this.requests,projectId,requestId,facts,bytes,fingerprint,marker);
  }

  async originalRequest(projectId:string, requestId:string) {
    const intent=await this.requests.read(requestId);
    check(intent && intent.choice.projectId===projectId, "original planning request unavailable");
    return intent.text;
  }
  authorityId() { return this.requests.authorityId(); }

  closeMissing(requestId: string, projectId: string, authority: string) {
    check(planningRequestId.test(requestId) && task3PlanningProjectId.test(projectId), "request identity invalid");
    return this.serialize(requestId, async () => {
      let publicationAttempted = false;
      const result = await this.options.configuration.withStableHistory(history => this.requests.closeMissing(requestId, projectId, authority, () => {
        check(this.writable(), "planning request closure held");
        check(history.some(version => version.projects.some(project => project.id === projectId)), "planning project not registered");
        publicationAttempted = true;
      })).catch(error => {
        if (publicationAttempted) this.releaseFailure = new Error("Planning request closure publication or release unconfirmed", { cause: error });
        throw error;
      });
      if (result === "closed") return { requestId, projectId, outcome: "closed" as const };
      const status = await this.status(requestId);
      check(status && status.projectId === projectId, "recorded request differs");
      return { requestId, projectId, outcome: "recorded" as const, status };
    });
  }
  private serialize<T>(id: string, operation: () => Promise<T>): Promise<T> {
    // No receipt lookup has happened yet. The ID may belong to a previous
    // accepted request, so busy alone cannot prove notAccepted:true.
    if (this.admitting) return Promise.reject(Error("Planning request admission still in progress; inspect the original request"));
    const done = operation(); this.admitting = { id, done };
    void done.finally(() => { if (this.admitting?.done === done) this.admitting = null; }).catch(() => {});
    return done;
  }
  private async admit(input: Task3PlanningRequest, archiveFollowUp?: Task3ArchiveFollowUp, image?: PlanningImage) {
    if (await this.requests.mayHaveRequest(input.requestId)) {
      const existing = await this.existingRequest(input, archiveFollowUp, image);
      if (existing) return existing;
    }
    try { return await this.admitNew(input, archiveFollowUp, image); }
    catch (error) {
      if (!(error instanceof Task3PlanningRejected)) throw error;
      // An optimistic miss cannot support a confirmed refusal. A receipt may
      // have been published by another owner while preparing admission.
      const existing = await this.existingRequest(input, archiveFollowUp, image);
      if (existing) return existing;
      throw error;
    }
  }
  private async existingRequest(input: Task3PlanningRequest, archiveFollowUp?: Task3ArchiveFollowUp, image?: PlanningImage) {
    const existing = await this.requests.lookup(input.requestId);
    if (!existing) return null;
    if ("closed" in existing) {
      check(existing.closed.projectId === input.projectId, "request project differs");
      throw new Task3PlanningRejected(409, "この受付IDは終了しています。必要であれば新しい依頼を作成してください。");
    }
    const { intent } = existing;
    check(intent.choice.projectId === input.projectId && identity(intent.choice) === input.selectionId && intent.text === input.text &&
      isDeepStrictEqual(intent.archiveFollowUp, archiveFollowUp) && isDeepStrictEqual(intent.image, image?.pin), "request ID already belongs to another input");
    return this.resolveStatus(intent);
  }
  private async admitNew(input: Task3PlanningRequest, archiveFollowUp?: Task3ArchiveFollowUp, image?: PlanningImage) {
    const hold = this.admissionHold();
    if (hold) throw new Task3PlanningRejected(503, task3PlanningHoldMessages[hold]);
    if (this.jobs.size) throw new Task3PlanningRejected(409, "先の依頼が進行中です。完了後に新しい依頼を送ってください。");
    const { configuration, saved } = await this.choices();
    if (archiveFollowUp && configuration.hash !== archiveFollowUp.targetConfigurationSha256)
      throw new Task3PlanningRejected(409, "新しい保存先の設定が変わりました。復元履歴を開き直してください。");
    const source = saved.find(row => identity({ configurationHash: configuration.hash, projectId: input.projectId, source: row.source }) === input.selectionId);
    if (!source || !configuration.projects.some(row => row.id === input.projectId)) throw new Task3PlanningRejected(409, "保存設定が変わりました。担当の一覧を更新してください。");
    const choice: Task3PlannerChoice = { configurationHash: configuration.hash, projectId: input.projectId, source: source.source };
    const owned = this.sessions.get(input.projectId);
    if (!owned && this.sessions.size >= 20) throw new Task3PlanningRejected(409, "計画担当の利用枠を確認してください。");
    if (owned && (!isDeepStrictEqual(owned.choice, choice) || owned.session.status().state !== "ready"))
      throw new Task3PlanningRejected(409, "この計画担当は確認が必要です。元の依頼と会話を保持して、保存状態を確認してください。");
    const subscription = this.options.subscription;
    if (image) {
      const resolved = resolveExecutionSettings(source.settings, input.projectId);
      const binding = [...resolved.sources.project, ...resolved.sources.global].find(row => row.role.id === resolved.planner.id)!;
      if (!supportsImage(await subscription?.taskPlanningCatalog?.(true), binding.profile))
        throw new Task3PlanningRejected(409, "選んだ計画担当の画像対応を確認できません。担当の一覧を更新してください。");
    }
    if (subscription) return this.admitWithAccount(subscription, input, choice, archiveFollowUp, image);
    const intent = await this.claim(input, choice, archiveFollowUp);
    if (!this.writable()) return this.finishBeforePlanner(intent);
    const job: Job = { intent, phase: "starting", done: Promise.resolve() };
    this.jobs.set(input.requestId, job);
    job.done = this.run(job); void job.done.finally(() => this.jobs.delete(input.requestId)).catch(() => {});
    return this.view(intent, "received");
  }
  private admitWithAccount(subscription: NonNullable<Options["subscription"]>, input: Task3PlanningRequest, choice: Task3PlannerChoice,
    archiveFollowUp?: Task3ArchiveFollowUp, image?: PlanningImage) {
    return new Promise<Task3PlanningStatus>((resolve, reject) => {
      let job: Job | undefined;
      const notStarted = () => new Task3PlanningRejected(503, "アカウントを利用できる状態になってから依頼してください。");
      let lease: Promise<void>;
      try {
        lease = subscription.withSelectedAccount(async (account, signal) => {
          let intent: Task3PlanningIntent;
          try {
            intent = await this.claim(input, choice, archiveFollowUp, image?.pin);
            if (!this.writable() || signal.aborted) { resolve(await this.finishBeforePlanner(intent)); return; }
          }
          catch (error) { reject(error); return; }
          job = { intent, ...(image ? { image: image.data } : {}), phase: "starting", done: lease };
          this.jobs.set(input.requestId, job);
          resolve(this.view(intent, "received"));
          await this.runWithAccount(job, account, signal);
        });
      } catch { reject(notStarted()); return; }
      void lease.then(() => this.jobs.delete(input.requestId), () => {
        if (!job) reject(notStarted());
        else { this.uncertain.add(input.requestId); this.jobs.delete(input.requestId); }
      });
    });
  }
  private async finishBeforePlanner(intent: Task3PlanningIntent) {
    try {
      await this.requests.recordNotSent(intent);
      return this.view(intent, "not-sent");
    }
    catch (error) {
      this.releaseFailure = new Error("Planning no-send proof publication or release unconfirmed", { cause: error });
      throw error;
    }
  }
  private async claim(input: Task3PlanningRequest, choice: Task3PlannerChoice, archiveFollowUp?: Task3ArchiveFollowUp, image?: Task3BridgeImagePin) {
    const observation = this.requests.observeInventoryForClaim();
    let released = false;
    type Outcome = { intent: Task3PlanningIntent } | { error: unknown };
    try {
      const outcome = await this.options.configuration.withSavedExecutionSettings<Outcome>(choice, async (selected, configuration) => {
        try {
          if (archiveFollowUp && !await archiveTargetMatches(archiveFollowUp, input.projectId, configuration))
            throw new Task3PlanningRejected(409, "新しい作業先のGit状態が変わりました。復元履歴を開き直してください。");
          const resolved = resolveExecutionSettings(selected.settings, input.projectId), role = resolved.roleDefinitions.find(row => row.id === resolved.planner.id)!;
          const binding = [...resolved.sources.project, ...resolved.sources.global].find(row => row.role.id === role.id)!;
          if (role.access !== "read-only" || binding.profile.adapterId !== "codex-app-server" || binding.profile.adapterVersion !== "negi-codex-adapter.1" ||
            binding.profile.providerId !== "openai" || Object.keys(binding.profile.parameters).join() !== "effort" || typeof binding.profile.parameters.effort !== "string")
            throw new Task3PlanningRejected(409, "選択した計画担当には、対応する接続設定が必要です。");
          // Box business failures inside the request-store guard. Rejection of
          // the outer native guard is a separate sticky cleanup failure, even
          // when the surrounding configuration lease releases successfully.
          try { return await this.requests.withStorage<Outcome>(async () => {
            try {
              if (!this.writable()) throw new Task3PlanningRejected(503, "新しい依頼を保留しています。");
              const intent = await this.requests.claimForProject(input.requestId, input.projectId, async head => {
                if (head) {
                  const sameChoice = isDeepStrictEqual(head.choice, choice);
                  const priorSources = !sameChoice && this.options.subscription ? await this.options.configuration.executionSettingsSnapshot() : undefined;
                  const priorPlanner = priorSources && previousSubscriptionPlanner(head.choice, configuration, priorSources.history, priorSources.executionSettings);
                  const canSwitch = priorPlanner && isDeepStrictEqual(priorPlanner, plannerSelection(resolved));
                  if ((!sameChoice && !canSwitch) || !terminal((await this.recorded(head)).phase)) {
                    throw new Task3PlanningRejected(409, "先の依頼または担当の切替を確認してください。依頼は再送していません。");
                  }
                }
                return { schema: image ? "negi-task3-planning-intent/5" : archiveFollowUp ? "negi-task3-planning-intent/3" : "negi-task3-planning-intent/2",
                  requestId: input.requestId, previousRequestId: head?.requestId ?? null, choice, text: input.text,
                  ...(archiveFollowUp ? { archiveFollowUp } : {}), ...(image ? { image } : {}) };
              }, observation);
              check(intent, "request was already claimed");
              return { intent };
            } catch (error) { return { error }; }
          }); } catch (error) {
            this.releaseFailure = new Error("Planning request storage lease release unconfirmed", { cause: error });
            return { error };
          }
        } catch (error) { return { error }; }
      });
      released = true; if ("error" in outcome) throw outcome.error;
      return outcome.intent;
    } catch (error) {
      if (!released) this.releaseFailure = new Error("Planning source lease release unconfirmed", { cause: error });
      throw error;
    } finally { await observation; }
  }
  private async run(job: Job) {
    try {
      if (!this.writable()) return;
      const { intent } = job; let owned = this.sessions.get(intent.choice.projectId);
      if (!owned) {
        const session = await this.options.createSession(intent.choice);
        owned = { choice: structuredClone(intent.choice), session }; this.sessions.set(intent.choice.projectId, owned);
        if (!this.writable()) return;
        await session.start();
      }
      if (!this.writable()) return;
      check(isDeepStrictEqual(owned.choice, intent.choice), "session selection changed");
      await this.send(job, owned.session);
    } catch { this.uncertain.add(job.intent.requestId); /* Preserve the original request without automatic resend. */ }
  }
  private async runWithAccount(job: Job, account: ManagedSubscriptionTaskAccount, signal: AbortSignal) {
    let session: Task3PlannerSession | undefined;
    const interrupt = () => { void session?.stop().catch(() => {}); };
    signal.addEventListener("abort", interrupt, { once: true });
    try {
      try {
        const history = (await this.requests.histories()).get(job.intent.choice.projectId);
        check(history?.[0]?.requestId === job.intent.requestId, "resident origin requires the original request chain");
        const residentChoice = history.at(-1)!.choice;
        session = await this.options.createSession(job.intent.choice, account, residentChoice);
        if (!this.writable() || signal.aborted) throw Error("Planning admission closed");
        await session.start();
      } catch (error) {
        // Session startup may open or resume a thread, but has no request body.
        // Once send() is attempted, this proof can no longer be issued here.
        await this.finishBeforePlanner(job.intent);
        if (error instanceof ModelCatalogMismatch) {
          // Do not expose raw provider errors, account details or the request body.
          console.warn("[Task3] planner catalog mismatch", job.intent.requestId, error.reason);
        }
        return;
      }
      if (!this.writable() || signal.aborted) {
        await this.finishBeforePlanner(job.intent);
        return;
      }
      await this.send(job, session);
    } catch { this.uncertain.add(job.intent.requestId); }
    finally {
      signal.removeEventListener("abort", interrupt);
      if (session) {
        try { await session.stop(); } catch (error) { this.releaseFailure = error; throw error; }
        this.options.releaseSession?.(session);
      }
    }
  }
  private async send(job: Job, session: Task3PlannerSession) {
    if (!this.writable()) return;
    const { archiveFollowUp, choice } = job.intent;
    if (archiveFollowUp && !await archiveTargetMatches(archiveFollowUp, choice.projectId, await this.options.configuration.current())) {
      await this.finishBeforePlanner(job.intent);
      return;
    }
    if (!this.writable()) return;
    if (job.intent.image && (!job.image || !session.supportsImages())) { await this.finishBeforePlanner(job.intent); return; }
    const sent = await session.send(job.intent.requestId, planningTurnText(job.intent), job.intent.schema !== "negi-task3-planning-intent/1", job.image); job.phase = "running";
    if ((await sent.completion).state === "needs-reconciliation") this.uncertain.add(job.intent.requestId);
  }
  /** Seal intake before the startup owner stops its sessions; drain afterwards. */
  async seal() { this.closed = true; await this.admitting?.done.catch(() => {}); }
  async drain() {
    await Promise.allSettled([...this.jobs.values()].map(job => job.done));
    if (this.releaseFailure) throw this.releaseFailure;
  }
}

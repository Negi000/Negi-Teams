// The live provider capability is consumed before publishing a durable planner
// receipt. Receipt replay checks original signed conversation and turn artifacts.
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { observeActiveDynamicCall, type CodexDynamicCallAuthority, type CodexDynamicToolCall } from "../master/appServerClient.ts";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import type { MasterConversationAuthority } from "./masterConversations.ts";
import { parseExecutionProfile, type ExecutionProfileVersion } from "./modelRegistry.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { assertTaskPlannerReceiptBinding, assertTaskPlannerTurnPaths, taskPlannerConversationEvidence } from "./taskPlannerEvidence.ts";
import type { VersionedPlannerAuthorityRequest } from "./versionedTaskAuthority.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { parseTaskPlannerDraft, plannerDraftId, type TaskPlannerDraftAuthority } from "./taskPlannerDraft.ts";

const hash = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Planner provenance: " + message); }
type PlannerTracePhase = "planner-proof-store" | "planner-receipt" | "planner-binding" | "planner-final-binding" |
  "planner-historical-authenticate" | "planner-conversation-source" | "planner-pinned-artifact-reread";
export interface LivePlannerContext {
  masterId: string; workId: string; conversationRequestId: string; settingsSha256: string;
  requestRef: string; providerRef: string;
}
export class PlannerDraftPublicationError extends Error {
  constructor(readonly draftId: string, readonly evidenceRef: string | null, cause: unknown) {
    super("Planner draft publication requires reconciliation", { cause }); this.name = "PlannerDraftPublicationError";
  }
}
export class TaskPlannerProvenance {
  private readonly trace = new TaskExecutionTrace();
  private readonly profile: () => ExecutionProfileVersion;
  private readonly root: string;
  constructor(private readonly options: { proofs: HumanReviewProofStore; conversations: MasterConversationAuthority;
    turnRoot: string; masterId: string; profile: ExecutionProfileVersion | (() => ExecutionProfileVersion);
    drafts: TaskPlannerDraftAuthority; reviewAvailable?: true }) {
    check(isAbsolute(options.turnRoot), "registered turn root required");
    this.root = resolve(options.turnRoot);
    const source = options.profile;
    if (typeof source === "function") this.profile = () => this.supportedProfile(source());
    else { const saved = this.supportedProfile(source); this.profile = () => structuredClone(saved); }
    this.options = Object.freeze({ ...options });
    check(/^[a-zA-Z0-9_-]{1,100}$/.test(options.masterId), "Master registration invalid");
  }
  private supportedProfile(raw: ExecutionProfileVersion) {
    const profile = parseExecutionProfile(raw);
    check(profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" &&
      profile.providerId === "openai" && profile.effort !== null &&
      profile.capabilityEvidence.accountIdentity === "verified", "verified supported coordinator profile required");
    return profile;
  }
  /** Called only from the Brain's validated live dynamic-tool callback. */
  async record(call: CodexDynamicToolCall, authority: CodexDynamicCallAuthority, context: LivePlannerContext,
    accountReference: () => Promise<string>): Promise<string> {
    call = structuredClone(call); context = structuredClone(context);
    check(call.tool === "negi_propose_task", "unsupported planner operation");
    await this.options.drafts.assertProofStore(this.options.proofs.root);
    const args = readTaskPlannerProposal(call.arguments), lines = args.task.implementationPlan;
    const observation = observeActiveDynamicCall(authority, call), profile = this.profile();
    check(observation.model === profile.model && observation.providerId === profile.providerId &&
      observation.effort === profile.effort && await accountReference() === profile.accountRef, "observed coordinator differs");
    const data = { ...structuredClone(context), ...observation, profileHash: profile.hash,
      projectExecutionId: args.profile_id, planSha256: hash(lines.join("\n")), accountRef: profile.accountRef, argumentsJson: JSON.stringify(call.arguments),
      conversationSha256: "", turnRequestSha256: context.requestRef.slice(-64) };
    data.conversationSha256 = await this.authenticate(data);
    check(await accountReference() === profile.accountRef, "account changed before publication");
    observeActiveDynamicCall(authority, call);
    let attempted = false, published: string | null = null;
    const origin = { ...observation, masterId: context.masterId };
    try {
      return await this.options.drafts.withDraft(call.arguments, origin, profile.hash, draft => this.options.proofs.withTaskAuthority(async () => {
        check(await accountReference() === profile.accountRef, "account changed while capturing draft");
        observeActiveDynamicCall(authority, call);
        attempted = true;
        published = await this.options.proofs.createTaskPlannerDraftReceipt({ ...data, draftJson: JSON.stringify(draft) });
        check(await accountReference() === profile.accountRef, "account changed during publication");
        observeActiveDynamicCall(authority, call);
        return published;
      }), () => this.options.proofs.assertTaskPlannerTurnAvailable(data));
    } catch (error) {
      if (attempted) throw new PlannerDraftPublicationError(plannerDraftId(origin), published, error);
      throw error;
    }
  }
  /** Read the exact saved V2 draft. The signed receipt is the draft record;
   * creating it does not also invoke the legacy V1 authoring writer. */
  async savedDraft(reference: string) {
    await this.options.drafts.assertProofStore(this.options.proofs.root);
    const receipt = await this.options.proofs.readTaskPlannerReceipt(reference);
    check(receipt.schema === "negi-task-planner-receipt/2", "saved versioned draft required");
    const draft = parseTaskPlannerDraft(JSON.parse(receipt.data.draftJson)), artifacts = await this.options.drafts.loadArtifacts(draft);
    check(artifacts.roles.coordinator.profile.hash === receipt.data.profileHash, "saved coordinator differs");
    await this.authenticate(receipt.data, "historical");
    return { id: receipt.id, createdAt: receipt.at, ...draft, ...artifacts,
      planner: { masterId: receipt.data.masterId, threadId: receipt.data.threadId, turnId: receipt.data.turnId,
        callId: receipt.data.callId, workId: receipt.data.workId, settingsSha256: receipt.data.settingsSha256,
        turnRequestSha256: receipt.data.turnRequestSha256, profileHash: receipt.data.profileHash },
      proposal: JSON.parse(receipt.data.argumentsJson) as unknown, plannerEvidenceRef: reference };
  }
  async recoverDraft(id: string) {
    await this.options.drafts.assertProofStore(this.options.proofs.root);
    const saved = await this.options.proofs.findTaskPlannerDraft(id);
    return saved ? this.savedDraft(saved.evidenceRef) : null;
  }
  async savedDraftView(reference: string) {
    const draft = await this.savedDraft(reference), proposal = readTaskPlannerProposal(draft.proposal);
    return { draftSchema: draft.schema, draftId: draft.id, runId: draft.runId, title: proposal.task.title, hash: reference.slice(-64), status: "draft" as const,
      plannerEvidenceRef: reference, reviewAvailable: this.options.reviewAvailable === true,
      url: this.options.reviewAvailable ? `/task-plans/v2?id=${draft.id}` : null,
      saved: true, executionStarted: false, humanConfirmationRequired: true };
  }
  private measurePlanner<T>(diagnostic: boolean, phase: PlannerTracePhase, operation: () => Promise<T>): Promise<T> {
    return diagnostic ? this.trace.measure(phase, operation) : operation();
  }
  private async authenticate(data: Record<string, string>, source: "live" | "historical" = "live",
    diagnostic = false): Promise<string> {
    assertTaskPlannerTurnPaths(data, this.root, this.options.masterId);
    const requestBytes = await readTaskArtifactRef(this.root, data.requestRef), providerBytes = await readTaskArtifactRef(this.root, data.providerRef);
    const conversation = source === "historical"
      ? await this.measurePlanner(diagnostic, "planner-conversation-source", () => this.options.conversations.sourceStatus(data.conversationRequestId))
      : await this.measurePlanner(diagnostic, "planner-conversation-source", () => this.options.conversations.status(data.conversationRequestId));
    const digest = taskPlannerConversationEvidence(data, requestBytes, providerBytes, conversation);
    await this.measurePlanner(diagnostic, "planner-pinned-artifact-reread", async () => {
      await readTaskArtifactRef(this.root, data.requestRef); await readTaskArtifactRef(this.root, data.providerRef);
    });
    return digest;
  }
  /** Pass directly as VersionedTaskAuthority.verifyPlanner. Old pins are checked
   * against their receipt, not this instance's current default profile. */
  readonly verify = async (request: VersionedPlannerAuthorityRequest): Promise<boolean> => {
    try {
      await this.measurePlanner(true, "planner-proof-store", () => this.options.drafts.assertProofStore(this.options.proofs.root));
      const { receipt, data } = await this.measurePlanner(true, "planner-receipt", async () => {
        const receipt = await this.options.proofs.readTaskPlannerReceipt(request.evidenceRef), data = receipt.data;
        check(receipt.schema === "negi-task-planner-receipt/2", "saved proposal-time draft required");
        return { receipt, data };
      });
      const binding = request.binding;
      const draft = await this.measurePlanner(true, "planner-binding", async () => {
        const draft = parseTaskPlannerDraft(JSON.parse(data.draftJson));
        assertTaskPlannerReceiptBinding(request, receipt);
        return draft;
      });
      await this.measurePlanner(true, "planner-final-binding", () => this.options.drafts.assertFinalBinding(draft, binding, request.projectExecutionId,
        request.contract.sourceNotes?.filter(note => note.id !== request.contract.vaultId) ?? []));
      await this.measurePlanner(true, "planner-historical-authenticate", () => this.authenticate(data, "historical", true));
      return true;
    } catch { return false; }
  };
}

// V2 is a participant in the existing run.jsonl, not a separate approval store.
// Structural replay never grants authority: signed origin/configuration and
// operation-specific evidence must be checked on every read and append.
import { isAbsolute } from "node:path";
import { FileTaskJournal, type TaskJournalReview } from "./taskJournal.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson, parseFinalizedRunBinding, type FinalizedRunBinding } from "./taskModelBinding.ts";
import { reduceTask, type Approval, type Attempt, type ContractRef, type TaskAction,
  type TaskSnapshot, type TaskStatus } from "./singleTask.ts";

export type VersionedContractRef = Omit<ContractRef, "contextPacks" | "workerProfileSelection" | "taskClass" | "approvedPlan"> & {
  taskClass: "code";
  contextPack: { path: string; sha256: string };
  approvedPlan: { approvalRef: string; threadId: string; turnId: string; callId: string };
};
export interface VersionedAttempt extends Pick<Attempt, "id" | "threadId" | "turnId" | "state" | "outputRef" | "usage"> {
  logicalRole: "implementer";
  profileHash: string;
  requested: { adapterId: string; adapterVersion: string; providerId: string; accountRef: string; model: string; effort: string | null };
  dispatch: { intentId: string; operation: "worker_dispatch"; previousStateSha256: string;
    requestSha256: string; permissionPolicySha256: string };
  observed: { providerId: string; model: string; effort: string | null; accountRef: string;
    responseSha256: string; evidenceRef: string } | null;
  providerReceipts: {
    thread: { threadId: string; responseSha256: string; evidenceRef: string } | null;
    turn: { threadId: string; turnId: string; responseSha256: string; evidenceRef: string } | null;
    completion: { threadId: string; turnId: string; outputRef: string; responseSha256: string; evidenceRef: string } | null;
  };
}
export interface VersionedTaskSnapshot extends Omit<TaskSnapshot, "contract" | "attempts"> {
  schema: "negi-task-state/2";
  configSha256: string;
  binding: FinalizedRunBinding;
  contract: VersionedContractRef;
  attempts: VersionedAttempt[];
}
type CommonAction = Exclude<TaskAction, { type: "create" | "start_attempt" | "bind_thread" | "bind_provider" | "complete_attempt" | "fail_attempt" }>;
export type VersionedTaskAction = CommonAction
  | { type: "create"; configSha256: string; binding: FinalizedRunBinding; contract: VersionedContractRef }
  | { type: "dispatch_intent"; attemptId: string; requestSha256: string }
  | { type: "observe_dispatch"; attemptId: string; providerId: string; model: string; effort: string | null;
      accountRef: string; responseSha256: string; evidenceRef: string }
  | { type: "bind_thread"; attemptId: string; threadId: string; responseSha256: string; evidenceRef: string }
  | { type: "bind_provider"; attemptId: string; threadId: string; turnId: string; responseSha256: string; evidenceRef: string }
  | { type: "complete_attempt"; attemptId: string; threadId: string; turnId: string; outputRef: string;
      responseSha256: string; evidenceRef: string; usage?: Attempt["usage"] }
  | { type: "fail_attempt"; attemptId: string; reason: string; evidenceRef: string };
export interface VersionedTaskEvent {
  schema: "negi-task-event/2";
  key: string;
  at: string;
  taskBinding: { runId: string; configSha256: string; bindingHash: string };
  action: VersionedTaskAction;
}
export type VersionedTaskReview = TaskJournalReview<VersionedTaskSnapshot, VersionedTaskEvent>;
export type VersionedTaskVerifier = (review: VersionedTaskReview) => Promise<boolean>;
export type VersionedTaskBindingReplay = <T>(operation: () => Promise<T>) => Promise<T>;
export interface VersionedTaskLedgerOptions {
  versionedTasks?: true;
  now?: () => number;
  // Required even for replay. This verifies the original signed configuration,
  // fixed contract/context and origin, not today's role defaults.
  verifyBinding?: VersionedTaskVerifier;
  /** Optional bounded replay authority; never spans a provider call or an append check. */
  withBindingReplay?: VersionedTaskBindingReplay;
  /** Prefix and incoming proof checks only; closes before a physical append.
   * This is independent of readonly scopes and never contains provider IO. */
  withBindingAppendReview?: VersionedTaskBindingReplay;
  verifyReconciliation?: VersionedTaskVerifier;
  verifyAcceptance?: VersionedTaskVerifier;
  verifyOperationApproval?: VersionedTaskVerifier;
  verifyResultRevision?: VersionedTaskVerifier;
  verifyDispatchObservation?: VersionedTaskVerifier;
  verifyProviderIdentity?: VersionedTaskVerifier;
  verifyCompletion?: VersionedTaskVerifier;
  verifyProviderObservation?: VersionedTaskVerifier;
  verifyVerification?: VersionedTaskVerifier;
}
const SHA = /^[0-9a-f]{64}$/;
function requireV2(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(`Versioned Task transition rejected: ${message}`);
}
function object(value: unknown): Record<string, unknown> {
  requireV2(value && typeof value === "object" && !Array.isArray(value), "object required");
  return value as Record<string, unknown>;
}
function fields(value: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  const row = object(value), allowed = [...required, ...optional];
  requireV2(required.every(key => Object.hasOwn(row, key)) && Object.keys(row).every(key => allowed.includes(key)), "fields invalid");
  return row;
}
const safeText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\0\r\n]/.test(value);
function hash(value: unknown): asserts value is string { requireV2(typeof value === "string" && SHA.test(value), "hash invalid"); }
function strings(value: unknown, nonempty = false): void {
  requireV2(Array.isArray(value) && (!nonempty || value.length > 0) && value.every(safeText), "string list invalid");
}
export function parseVersionedTaskContract(value: unknown, binding: FinalizedRunBinding): VersionedContractRef {
  const row = fields(value, ["vaultId", "version", "sha256", "project", "objective", "acceptance", "baseSha", "taskClass", "contextPack", "approvedPlan"],
    ["scope", "invariants", "verification", "escalation", "limits", "sourceNotes"]);
  // projectId is a registered settings identity; project is the Vault namespace.
  // The signed binding authority verifies their mapping in the original revision.
  requireV2(row.sha256 === binding.contractSha256 && row.baseSha === binding.baseSha && safeText(row.project) &&
    row.taskClass === binding.taskClass && Number.isSafeInteger(row.version) && Number(row.version) > 0 &&
    safeText(row.vaultId) && safeText(row.objective), "contract differs from fixed binding");
  strings(row.acceptance, true);
  const context = fields(row.contextPack, ["path", "sha256"]), plan = fields(row.approvedPlan, ["approvalRef", "threadId", "turnId", "callId"]);
  requireV2(safeText(context.path) && isAbsolute(context.path) && context.sha256 === binding.contextSha256,
    "context differs from fixed binding");
  requireV2(safeText(plan.approvalRef) && plan.approvalRef.startsWith("user:http-task-plan:") &&
    plan.threadId === binding.planner.threadId && plan.turnId === binding.planner.turnId && plan.callId === binding.planner.callId,
    "plan differs from pinned planner provenance");
  for (const key of ["invariants", "verification", "escalation"]) if (row[key] !== undefined) strings(row[key]);
  if (row.scope !== undefined) {
    const scope = fields(row.scope, ["in", "out", "allowedPaths"]);
    for (const value of Object.values(scope)) strings(value);
  }
  if (row.limits !== undefined) {
    const limits = fields(row.limits, ["maxAttempts", "timeLimitMinutes"]);
    requireV2(Object.values(limits).every(value => Number.isSafeInteger(value) && Number(value) > 0), "limits invalid");
  }
  if (row.sourceNotes !== undefined) {
    requireV2(Array.isArray(row.sourceNotes), "source notes invalid");
    for (const note of row.sourceNotes) {
      const source = fields(note, ["id", "kind", "version", "sha256", "path"]); hash(source.sha256);
      requireV2([source.id, source.kind, source.path].every(safeText) && Number.isSafeInteger(source.version) && Number(source.version) > 0, "source note invalid");
    }
  }
  return structuredClone(row) as unknown as VersionedContractRef;
}
const ACTION_FIELDS: Record<VersionedTaskAction["type"], [string[], string[]?]> = {
  create: [["configSha256", "binding", "contract"]],
  adopt_approved_plan: [["approvalRef", "outputRef"]],
  dispatch_intent: [["attemptId", "requestSha256"]],
  observe_dispatch: [["attemptId", "providerId", "model", "effort", "accountRef", "responseSha256", "evidenceRef"]],
  bind_thread: [["attemptId", "threadId", "responseSha256", "evidenceRef"]],
  bind_provider: [["attemptId", "threadId", "turnId", "responseSha256", "evidenceRef"]],
  complete_attempt: [["attemptId", "threadId", "turnId", "outputRef", "responseSha256", "evidenceRef"], ["usage"]],
  provider_unknown: [["attemptId", "reason"]], observe_provider: [["attemptId", "inspection"]],
  fail_attempt: [["attemptId", "reason", "evidenceRef"]],
  reconcile: [["attemptId", "outcome", "evidenceRef"], ["outputRef"]],
  close_uncertain_attempt: [["attemptId", "evidenceRef"]],
  request_approval: [["approval"]],
  decide_approval: [["approvalId", "attemptId", "threadId", "turnId", "operation", "target", "decision"], ["approvalRef"]],
  discard_approval: [["approvalId", "reason"]], stop: [["reason"]], resume: [[]],
  verify: [["outcome", "evidenceRef"]], reverify_result: [["fromEvidenceRef", "evidenceRef", "revisionRef"]],
  accept: [["reviewer"]], revoke_acceptance: [["reasonRef"]],
};
export function assertVersionedTaskEvent(value: unknown): void {
  const row = fields(value, ["schema", "key", "at", "taskBinding", "action"]);
  requireV2(row.schema === "negi-task-event/2" && safeText(row.key) && typeof row.at === "string" && !Number.isNaN(Date.parse(row.at)), "event identity invalid");
  const pin = fields(row.taskBinding, ["runId", "configSha256", "bindingHash"]);
  requireV2(safeText(pin.runId), "run identity invalid"); hash(pin.configSha256); hash(pin.bindingHash);
  const action = object(row.action), spec = typeof action.type === "string" && Object.hasOwn(ACTION_FIELDS, action.type)
    ? ACTION_FIELDS[action.type as VersionedTaskAction["type"]] : null;
  requireV2(spec, "action unsupported"); fields(action, ["type", ...spec[0]], spec[1]);
  for (const key of ["attemptId", "threadId", "turnId", "outputRef", "approvalRef", "evidenceRef", "fromEvidenceRef", "revisionRef",
    "approvalId", "operation", "target", "reason", "reasonRef", "reviewer"]) if (Object.hasOwn(action, key)) requireV2(safeText(action[key]), `${key} invalid`);
  if (Object.hasOwn(action, "responseSha256")) hash(action.responseSha256);
  if (action.type === "reconcile") requireV2(["completed", "abandoned"].includes(String(action.outcome)), "reconciliation outcome invalid");
  if (action.type === "verify") requireV2(["passed", "failed", "unknown"].includes(String(action.outcome)), "verification outcome invalid");
  if (action.type === "decide_approval") requireV2(["allow", "deny"].includes(String(action.decision)), "approval decision invalid");
  if (action.type === "discard_approval") requireV2(["expired", "provider_turn_ended"].includes(String(action.reason)), "discard reason invalid");
  if (action.type === "request_approval") {
    const approval = fields(action.approval, ["id", "attemptId", "threadId", "turnId", "operation", "target", "expiresAt"], ["targetKnown"]);
    requireV2([approval.id, approval.attemptId, approval.threadId, approval.turnId, approval.operation, approval.target, approval.expiresAt].every(safeText) &&
      Number.isFinite(Date.parse(String(approval.expiresAt))) && (approval.targetKnown === undefined || typeof approval.targetKnown === "boolean"), "approval fields invalid");
  }
  if (action.type === "complete_attempt" && action.usage != null) fields(action.usage,
    ["scope", "inputTokens", "outputTokens", "cachedInputTokens", "reasoningOutputTokens", "billing", "costUsd", "sourceRef"]);
}

function legacyContract(value: VersionedContractRef): ContractRef {
  const { contextPack: _contextPack, ...rest } = value;
  return rest;
}
// The historical lifecycle reducer is shared internally. Its legacy role labels
// never leave this adapter or select a model, permission policy, or scheduler slot.
function lifecycle(state: VersionedTaskSnapshot): TaskSnapshot {
  const { schema: _schema, configSha256: _config, binding: _binding, ...rest } = state;
  return { ...rest, contract: legacyContract(state.contract), attempts: state.attempts.map(attempt => ({
    id: attempt.id, role: "sol", requestedModel: attempt.requested.model,
    ...(attempt.requested.effort !== null ? { requestedEffort: attempt.requested.effort } : {}),
    resolvedModel: attempt.observed?.model ?? null, threadId: attempt.threadId, turnId: attempt.turnId,
    state: attempt.state, outputRef: attempt.outputRef, usage: attempt.usage,
  })) };
}
function applyLifecycle(state: VersionedTaskSnapshot, event: VersionedTaskEvent, action: TaskAction): VersionedTaskSnapshot {
  const next = reduceTask(lifecycle(state), { key: event.key, at: event.at, action });
  return { ...state, status: next.status, approvals: next.approvals, providerObservations: next.providerObservations,
    verification: next.verification, stopReason: next.stopReason, stoppedFrom: next.stoppedFrom, acceptedBy: next.acceptedBy,
    ...(next.resultRevisions ? { resultRevisions: next.resultRevisions } : {}),
    attempts: next.attempts.map(attempt => ({ ...state.attempts.find(saved => saved.id === attempt.id)!,
      threadId: attempt.threadId, turnId: attempt.turnId, state: attempt.state, outputRef: attempt.outputRef, usage: attempt.usage })) };
}

export function reduceVersionedTask(state: VersionedTaskSnapshot | null, event: VersionedTaskEvent): VersionedTaskSnapshot {
  assertVersionedTaskEvent(event);
  const action = event.action, pin = event.taskBinding;
  if (action.type === "create") {
    requireV2(state === null, "run already exists");
    const binding = parseFinalizedRunBinding(action.binding); hash(action.configSha256);
    requireV2(pin.runId === binding.runId && pin.bindingHash === binding.hash && pin.configSha256 === action.configSha256, "create binding mismatch");
    const fixedContract = parseVersionedTaskContract(action.contract, binding);
    const base = reduceTask(null, { key: event.key, at: event.at, action: { type: "create", runId: binding.runId, contract: legacyContract(fixedContract) } });
    return { ...base, schema: "negi-task-state/2", configSha256: action.configSha256, binding, contract: fixedContract, attempts: [] };
  }
  requireV2(state !== null && pin.runId === state.runId && pin.configSha256 === state.configSha256 && pin.bindingHash === state.binding.hash,
    "event differs from fixed run binding");
  const next = structuredClone(state), active = next.attempts.find(attempt => attempt.state === "running");
  if (action.type === "dispatch_intent") {
    hash(action.requestSha256);
    requireV2(next.status === "ready_for_worker" && !active && safeText(action.attemptId) &&
      !next.attempts.some(attempt => attempt.id === action.attemptId), "dispatch requires a ready Task and new attempt");
    requireV2(!next.contract.limits || next.attempts.length < next.contract.limits.maxAttempts, "attempt limit reached");
    const profile = next.binding.roles.implementer.profile;
    next.attempts.push({ id: action.attemptId, logicalRole: "implementer", profileHash: profile.hash,
      requested: { adapterId: profile.adapterId, adapterVersion: profile.adapterVersion, providerId: profile.providerId,
        accountRef: profile.accountRef, model: profile.model, effort: profile.effort },
      dispatch: { intentId: event.key, operation: "worker_dispatch", previousStateSha256: canonicalTaskBindingHash(state),
        requestSha256: action.requestSha256, permissionPolicySha256: next.binding.permissionPolicy.sha256 },
      observed: null, providerReceipts: { thread: null, turn: null, completion: null },
      threadId: null, turnId: null, state: "running", outputRef: null, usage: null });
    next.status = "working";
    return next;
  }
  if (action.type === "observe_dispatch") {
    hash(action.responseSha256);
    requireV2(active?.id === action.attemptId && active.threadId !== null && active.observed === null &&
      action.providerId === active.requested.providerId && action.model === active.requested.model && action.accountRef === active.requested.accountRef &&
      (action.effort === null || (active.requested.effort === null
        ? next.binding.roles.implementer.profile.capabilityEvidence.efforts.includes(action.effort)
        : action.effort === active.requested.effort)), "observed provider settings mismatch");
    active.observed = { providerId: action.providerId, model: action.model, effort: action.effort, accountRef: action.accountRef,
      responseSha256: action.responseSha256, evidenceRef: action.evidenceRef };
    return next;
  }
  if (action.type === "bind_thread" || action.type === "bind_provider") {
    requireV2(active?.id === action.attemptId, "provider identity requires a running attempt");
    if (action.type === "bind_thread") requireV2(active.providerReceipts.thread === null, "provider thread receipt already fixed");
    else requireV2(active.observed && active.providerReceipts.thread && active.providerReceipts.turn === null,
      "observe provider settings before turn binding");
    if (action.type === "bind_provider") requireV2(active.requested.effort === null || active.observed?.effort === active.requested.effort,
      "explicit effort must be observed before turn binding");
    const { responseSha256, evidenceRef, ...identity } = action;
    const updated = applyLifecycle(next, event, identity), attempt = updated.attempts.find(attempt => attempt.id === action.attemptId)!;
    if (action.type === "bind_thread") attempt.providerReceipts.thread = { threadId: action.threadId, responseSha256, evidenceRef };
    else attempt.providerReceipts.turn = { threadId: action.threadId, turnId: action.turnId, responseSha256, evidenceRef };
    return updated;
  }
  if (action.type === "complete_attempt") {
    requireV2(active?.observed && active.providerReceipts.turn, "observed provider settings and turn receipt required for completion");
    const { responseSha256, evidenceRef, ...completion } = action;
    const updated = applyLifecycle(next, event, { ...completion, resolvedModel: active.observed.model });
    updated.attempts.find(attempt => attempt.id === action.attemptId)!.providerReceipts.completion = {
      threadId: action.threadId, turnId: action.turnId, outputRef: action.outputRef, responseSha256, evidenceRef };
    return updated;
  }
  if (action.type === "fail_attempt") {
    requireV2(safeText(action.evidenceRef), "known failure requires evidence");
    const { evidenceRef: _evidenceRef, ...failure } = action;
    return applyLifecycle(next, event, failure);
  }
  if (action.type === "reconcile" && action.outcome === "completed") {
    const attempt = next.attempts.find(attempt => attempt.id === action.attemptId);
    requireV2(attempt?.observed && attempt.threadId && attempt.turnId, "completion reconciliation requires bound provider provenance");
  }
  if (action.type === "resume") requireV2(next.stoppedFrom !== null &&
    !(["planning", "working", "needs_reconciliation"] as TaskStatus[]).includes(next.stoppedFrom), "no safe resumable checkpoint");
  const updated = applyLifecycle(next, event, action);
  if (action.type === "close_uncertain_attempt") updated.stoppedFrom = null;
  return updated;
}

/** Header is derived from the persisted run; callers cannot choose today's profile. */
export function versionedTaskEvent(state: Pick<VersionedTaskSnapshot, "runId" | "configSha256" | "binding">,
  key: string, at: string, action: VersionedTaskAction): VersionedTaskEvent {
  const event: VersionedTaskEvent = { schema: "negi-task-event/2", key, at,
    taskBinding: { runId: state.runId, configSha256: state.configSha256, bindingHash: state.binding.hash }, action };
  assertVersionedTaskEvent(event);
  return structuredClone(event);
}

export class VersionedFileTaskLedger {
  private readonly journal: FileTaskJournal<VersionedTaskSnapshot, VersionedTaskEvent>;
  private readonly options: Readonly<VersionedTaskLedgerOptions>;
  constructor(path: string, options: VersionedTaskLedgerOptions = {}) {
    this.options = Object.freeze({ ...options });
    this.journal = new FileTaskJournal(path, { assertEvent: assertVersionedTaskEvent, reduce: reduceVersionedTask,
      duplicateMatches: (saved, incoming) => canonicalTaskBindingJson({ ...saved, at: null }) === canonicalTaskBindingJson({ ...incoming, at: null }),
      beforeAppend: () => requireV2(this.options.versionedTasks === true && this.options.verifyBinding,
        "writer held until matching participants and signed binding authority are installed"),
      withReadReview: this.options.withBindingReplay,
      withAppendReview: this.options.withBindingAppendReview,
      beforeWrite: this.options.withBindingAppendReview ? review => this.checkAppendTime(review) : undefined,
      check: (review, phase) => this.check(review, phase) });
  }
  read(): Promise<{ state: VersionedTaskSnapshot | null; events: VersionedTaskEvent[] }> { return this.journal.read(); }
  readCompleteBytes(raw: Buffer) { return this.journal.readCompleteBytes(Buffer.from(raw)); }
  append(event: VersionedTaskEvent): Promise<VersionedTaskSnapshot> { return this.journal.append(event); }

  private async check(review: VersionedTaskReview, phase: "read" | "append"): Promise<void> {
    const { event, state } = review;
    requireV2(this.options.verifyBinding && await this.options.verifyBinding(structuredClone(review)) === true, "signed binding review unavailable or rejected");
    if (phase === "append") this.checkAppendTime(review);
    const action = event.action.type;
    const verifier = action === "observe_dispatch" ? this.options.verifyDispatchObservation :
      ["bind_thread", "bind_provider"].includes(action) ? this.options.verifyProviderIdentity :
      action === "complete_attempt" ? this.options.verifyCompletion :
      action === "observe_provider" ? this.options.verifyProviderObservation :
      action === "verify" ? this.options.verifyVerification :
      ["reconcile", "close_uncertain_attempt", "fail_attempt"].includes(action) ? this.options.verifyReconciliation :
      ["accept", "revoke_acceptance"].includes(action) ? this.options.verifyAcceptance :
      action === "decide_approval" ? this.options.verifyOperationApproval :
      action === "reverify_result" ? this.options.verifyResultRevision : null;
    if (["bind_thread", "bind_provider", "complete_attempt", "observe_dispatch", "observe_provider", "verify", "reconcile", "close_uncertain_attempt", "fail_attempt", "accept", "revoke_acceptance", "decide_approval", "reverify_result"].includes(action))
      requireV2(state && verifier && await verifier(structuredClone(review)) === true, "operation evidence review unavailable or rejected");
  }
  private checkAppendTime({ event, state }: VersionedTaskReview): void {
    const now = this.options.now ?? Date.now;
    if (event.action.type === "request_approval")
      requireV2(Date.parse(event.action.approval.expiresAt) > now(), "approval already expired");
    if (event.action.type === "decide_approval") {
      const approvalId = event.action.approvalId, approval: Approval | undefined = state?.approvals.find(approval => approval.id === approvalId);
      requireV2(approval && now() <= Date.parse(approval.expiresAt), "approval expired");
    }
  }
}

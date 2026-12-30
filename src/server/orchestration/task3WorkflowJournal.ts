// Dedicated /3 step claims use server-execution signatures in their own root/key.
// Registration/human approval, model output, and successful verification remain distinct.
import { verifyHistoricalStop, type HistoricalStop } from "./task3HistoricalStop.ts";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { HumanReviewProofStore, type TaskExecutionReceipt } from "./humanReviewProof.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { parseTypedTaskExecutionConfig, type TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { parseTask3PreTurnFailureOutcome, parseTask3StepJournalOutcome, parseTask3StepOutcome, task3StepIdentity, task3StepRequest, task3WorkflowOrder, workflowCheck as check,
  workflowFreeze, type Task3NativeProgressPhase, type Task3PreTurnFailureOutcome, type Task3StepJournalOutcome, type Task3StepOutcome, type Task3StepOutput, type Task3StepRequest } from "./task3Workflow.ts";
import { consumeTask3NativeStartupFailure } from "./task3RuntimeLaunch.ts";
import { inspectTaskExecutionOwner } from "./taskExecutionOwner.ts";
import { isProcessTreeIdentity, processTreeExitEvidencePath, readProcessTreeExitEvidence, type ProcessTreeReceipt, type SignedProcessTreeIdentity } from "../master/windowsProcessTree.ts";

const norm = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function directory(path: string) {
  const info = await lstat(path, { bigint: true });
  check(info.isDirectory() && !info.isSymbolicLink() && norm(await realpath(path)) === norm(path), "directory alias"); return info;
}
async function present(path: string) {
  try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
async function localBytes(path: string, limit: number) {
  await directory(dirname(path)); const before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(limit) &&
    norm(await realpath(path)) === norm(path), "unsafe origin file");
  const file = await open(path, "r");
  try {
    const first = await file.stat({ bigint: true });
    const same = (a: typeof first, b: typeof first) => a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
      a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.nlink === 1n && b.nlink === 1n;
    check(same(before, first), "origin replaced");
    const buffer = Buffer.alloc(Number(first.size) + 1); let length = 0;
    while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    const last = await file.stat({ bigint: true }), current = await lstat(path, { bigint: true });
    check(length <= limit && BigInt(length) === first.size && same(first, last) && same(first, current) &&
      current.isFile() && !current.isSymbolicLink(), "origin changed during read"); return Buffer.from(buffer.subarray(0, length));
  } finally { await file.close(); }
}
async function writeNew(path: string, bytes: Buffer) {
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check((await localBytes(path, bytes.length)).equals(bytes), "origin publication unconfirmed");
}
export interface Task3WorkflowView {
  runId: string; configSha256: string; phase: "ready" | "waiting-for-capacity" | "needs-reconciliation" | "failed" | "interrupted" | "awaiting-verification";
  steps: { id: string; status: "waiting" | "needs-reconciliation" | Task3StepOutcome["status"]; claimId: string }[];
  executionAccepted: false; verificationAccepted: false; humanAccepted: false;
  nativeProgress?: { phase: Task3NativeProgressPhase; at: string; processExitConfirmed: boolean };
  recovery?: { status: "shared-claim-open" | "multiple-claims" | "result-unavailable" | "result-ready"; stepId?: string };
  recoverySha256?: string;
}
type RecordedOutcome = Task3StepJournalOutcome | HistoricalStop;
type Task3TerminalEvidence = { outcome: RecordedOutcome; outputRef: string };
const statusTerminals = new WeakMap<Task3WorkflowView, {
  root: string; configSha256: string; evidence: ReadonlyMap<string, Task3TerminalEvidence>;
}>();

/** Only a successfully authenticated journal status can supply this opening.
 * Consuming the exact view does not replace a fresh closing authentication. */
export function takeTask3StatusTerminals(view: Task3WorkflowView, root: string, configSha256: string) {
  const snapshot = statusTerminals.get(view);
  if (!snapshot) return undefined;
  statusTerminals.delete(view);
  check(norm(snapshot.root) === norm(root) && snapshot.configSha256 === configSha256, "Task3 terminal status opening differs");
  return snapshot.evidence;
}
type ActivityEvent = { kind: "claimed" | Task3NativeProgressPhase | Task3StepOutcome["status"]; at: string };
export type Task3ActivityStep = Pick<Task3WorkflowView["steps"][number], "id" | "status"> & { events: ActivityEvent[];
  startupFailure?: Pick<Task3PreTurnFailureOutcome,"stage"> & {termination: Task3PreTurnFailureOutcome["termination"]["kind"]};
  approved?: { role: string; model: string; filesystem: Task3StepRequest["effectiveFilesystem"] } };
export interface Task3ActivityView {
  schema: "negi-task3-activity/1"; id: string; configSha256: string;
  steps: Task3ActivityStep[];
  selected: { stepId: string; outputs: Task3StepOutput[] | null } | null;
}
const nativeProgressPhases = ["process-bound", "turn-requesting", "turn-acknowledged", "result-observed"] as const;
function nativeProcessBinding(detail: string) {
  const value = JSON.parse(detail) as { identity: SignedProcessTreeIdentity; evidenceRoot: string; rootProofSha256: string };
  check(value && Object.keys(value).sort().join() === "evidenceRoot,identity,rootProofSha256" && json(value) === detail &&
    isProcessTreeIdentity(value.identity) && value.identity.schema === "negi-windows-job/2" &&
    typeof value.evidenceRoot === "string" && isAbsolute(value.evidenceRoot) && resolve(value.evidenceRoot) === value.evidenceRoot &&
    typeof value.rootProofSha256 === "string" && /^[0-9a-f]{64}$/.test(value.rootProofSha256), "native process binding differs");
  return value;
}
interface NativeObservation { phase: Task3NativeProgressPhase; detail: string; at: string }
interface Snapshot { view: Task3WorkflowView; completed: Map<string, Task3StepOutcome>; outcomes: Map<string, RecordedOutcome>;
  recovered: Set<string>;
  nativeObservations: Map<string, NativeObservation[]>; next: string | null }
interface LegacyCheckoutVerification { verificationSha256: string; ownerSha256: string }
interface CheckoutIntent { schema: "negi-task3-checkout-intent/1"; configSha256: string; terminalSha256: string; deltaSha256: string;
  legacyVerification?: LegacyCheckoutVerification }
/** Original live pending step, never reconstructible from a signed receipt or
 * diagnostic copy. It grants no process/account/model authority. */
export interface Task3PendingStep { readonly schema: "negi-task3-pending-step/1" }
interface PendingState {
  journal: Task3WorkflowJournal; config: TypedTaskExecutionConfig; request: Task3StepRequest;
  startedAt: string; launchActive: boolean; finishing: boolean; finished: boolean; invalid: boolean;
  nativeProgress?: Task3WorkflowView["nativeProgress"];
}
const pendingSteps = new WeakMap<object, PendingState>();
function pendingState(value: Task3PendingStep) {
  const state = value && typeof value === "object" ? pendingSteps.get(value) : undefined;
  check(state && state.launchActive && !state.invalid && !state.finishing && !state.finished, "original active pending step required");
  state.journal.assertHealthy(); return state;
}
function completingPendingState(value: Task3PendingStep) {
  const state = value && typeof value === "object" ? pendingSteps.get(value) : undefined;
  check(state && !state.launchActive && state.finishing && !state.invalid && !state.finished,
    "original completing pending step required");
  state.journal.assertHealthy(); return state;
}
export function readOriginalTask3PendingStep(value: Task3PendingStep) {
  const state = pendingState(value);
  return workflowFreeze({ config: state.config, request: state.request, startedAt: state.startedAt });
}
export function readOriginalTask3CompletingPendingStep(value: Task3PendingStep) {
  const state = completingPendingState(value);
  return workflowFreeze({ config: state.config, request: state.request, startedAt: state.startedAt });
}
export function assertTask3PendingStepActive(value: Task3PendingStep) { pendingState(value); }
export async function assertOriginalTask3PendingStep(value: Task3PendingStep) {
  const state = pendingState(value);
  try { await state.journal.assertPending(value); pendingState(value); }
  catch (error) { state.invalid = true; throw error; }
}
/** Bounded observations only. Neither a request marker nor an observed
 * result supplies a terminal receipt, scheduler release or replay authority. */
export async function recordTask3NativeProgress(value: Task3PendingStep, phase: Task3NativeProgressPhase, detail: string) {
  const state = pendingState(value);
  const at = await state.journal.recordNativeProgress(value, phase, detail);
  pendingState(value).nativeProgress = Object.freeze({ phase, at, processExitConfirmed: false });
}
export async function recordTask3NativeResult(value: Task3PendingStep, raw: unknown) {
  const state = pendingState(value), outcome = parseTask3StepOutcome(raw, state.request);
  const at = await state.journal.recordNativeProgress(value, "result-observed", hash(outcome), outcome);
  pendingState(value).nativeProgress = Object.freeze({ phase: "result-observed", at, processExitConfirmed: false });
}
export function liveTask3NativeProgress(value: Task3PendingStep): Task3WorkflowView["nativeProgress"] {
  const state = pendingSteps.get(value);
  if (state?.launchActive && !state.invalid) return state.nativeProgress;
}
export async function assertOriginalTask3CompletingPendingStep(value: Task3PendingStep) {
  const state = completingPendingState(value);
  try { await state.journal.assertCompletingPending(value); completingPendingState(value); }
  catch (error) { state.invalid = true; throw error; }
}
/** Revocation does not manufacture a completion or release a scheduler slot. */
export function revokeTask3PendingStep(value: Task3PendingStep) {
  const state = value && typeof value === "object" ? pendingSteps.get(value) : undefined;
  check(state, "original pending step required for revocation"); state.launchActive = false;
}
interface Task3WorkflowReadStorage {
  names(path: string): Promise<string[]>;
  present(path: string): Promise<boolean>;
  readArtifact(root: string, reference: string, limit?: number): Promise<Buffer>;
  readJobExit(root: string, identity: SignedProcessTreeIdentity): Promise<{ receipt: ProcessTreeReceipt; sha256: string } | null>;
  validateRecovery?: true;
}

class Task3WorkflowReplay {
  constructor(private readonly root: string, private readonly config: TypedTaskExecutionConfig,
    private readonly proofs: Pick<HumanReviewProofStore, "readTaskExecutionReceiptById">,
    private readonly storage: Task3WorkflowReadStorage) {}
  private checkoutId(phase: "result" | "accept") {
    return task3StepIdentity(this.config, ":checkout-" + phase, "outcome");
  }
  outcomePath(stepId: string) { return join(this.root, "outcome-" + task3StepIdentity(this.config, stepId, "claim") + ".json"); }
  claimPath(stepId: string) { return join(dirname(this.root), "workflow-claim-" + task3StepIdentity(this.config, stepId, "claim") + ".json"); }
  scope(stepId: string) {
    const claimId = task3StepIdentity(this.config, stepId, "claim");
    return { runId: this.config.runId, configSha256: this.config.configSha256, bindingHash: this.config.assignment.hash,
      attemptId: "task3-step-" + claimId, intentId: claimId };
  }
  assertReceipt(receipt: TaskExecutionReceipt, stepId: string, action: TaskExecutionReceipt["action"], data: TaskExecutionReceipt["data"]) {
    const { id, at, source, schema, ...scope } = receipt; void id; void at; void source; void schema;
    check(json(scope) === json({ ...this.scope(stepId), action, data }), "step receipt differs from original assignment");
  }
  async assertSignedPreTurnTermination(outcome: Task3PreTurnFailureOutcome) {
    if (outcome.termination.kind === "not-started") return;
    const termination = outcome.termination, marker = termination.evidenceRef.lastIndexOf("#sha256="),
      evidencePath = termination.evidenceRef.slice(0, marker), evidenceSha256 = termination.evidenceRef.slice(marker + 8),
      identity = termination.identity as SignedProcessTreeIdentity;
    check(marker > 0 && evidenceSha256 === termination.evidenceSha256 && identity.schema === "negi-windows-job/2" &&
      norm(evidencePath) === norm(processTreeExitEvidencePath(dirname(evidencePath), identity)), "signed Job-zero path differs");
    const evidence = await this.storage.readJobExit(dirname(evidencePath), identity);
    check(evidence && evidence.sha256 === termination.evidenceSha256 && evidence.receipt.activeProcesses === 0,
      "signed Job-zero evidence unavailable or changed");
  }
  private async names() {
    const allowed = new Set(["server-signing-key", "task-execution-" + this.checkoutId("result") + ".json", this.checkoutId("accept") + ".json"]);
    for (const step of this.config.assignment.workflow.steps) {
      for (const phase of ["claim", "outcome", "recovery", ...nativeProgressPhases] as const) allowed.add("task-execution-" + task3StepIdentity(this.config, step.id, phase) + ".json");
      allowed.add("outcome-" + task3StepIdentity(this.config, step.id, "claim") + ".json");
    }
    const names = (await this.storage.names(this.root)).sort();
    check(names.length <= allowed.size && names.every(name => allowed.has(name)), "partial publication or foreign journal entry; preserve for reconciliation");
    return names;
  }
  progressId(stepId: string, phase: Task3NativeProgressPhase) { return task3StepIdentity(this.config, stepId, phase); }
  validateNativeDetail(phase: Task3NativeProgressPhase, detail: string) {
    check(typeof detail === "string" && detail.length <= 4096, "native progress detail exceeds bound");
    if (phase === "process-bound") nativeProcessBinding(detail);
    else check(/^[0-9a-f]{64}$/.test(detail), "native progress digest invalid");
  }
  private async nativeProgress(names: readonly string[], request: Task3StepRequest) {
    const receipts: NativeObservation[] = [];
    for (const [index, phase] of nativeProgressPhases.entries()) {
      const id = this.progressId(request.stepId, phase);
      if (!names.includes("task-execution-" + id + ".json")) continue;
      const saved = await this.proofs.readTaskExecutionReceiptById(id), detail = saved?.receipt.data.detail;
      check(saved && typeof detail === "string" && receipts.length === index, "native progress receipt missing or out of order");
      this.assertReceipt(saved.receipt, request.stepId, "task3-native-progress", { phase, requestSha256: hash(request), detail });
      this.validateNativeDetail(phase, detail); receipts.push({ phase, detail, at: saved.receipt.at });
    }
    return receipts;
  }
  assertNativeOutcome(progress: readonly NativeObservation[], outcome: Task3StepJournalOutcome) {
    if (progress.length === 0) return;
    if ("threadId" in outcome) {
      check(progress[2]?.detail === hash([outcome.threadId, outcome.turnId]) && progress[3]?.detail === hash(outcome),
        "terminal result differs from original native observations");
    } else {
      check(progress.length === 1, "pre-turn failure conflicts with native turn attempt");
      const bound = nativeProcessBinding(progress[0]!.detail), termination = outcome.termination;
      check(termination.kind === "signed-job-zero" && json(bound.identity) === json(termination.identity) &&
        termination.evidenceRef.startsWith(processTreeExitEvidencePath(bound.evidenceRoot, bound.identity) + "#sha256="),
      "pre-turn termination differs from original process binding");
    }
  }
  private async validateArchivedRecovery(request: Task3StepRequest, progress: readonly NativeObservation[]) {
    const result = progress[3];
    check(result, "native recovery without original result observation");
    const bound = nativeProcessBinding(progress[0]!.detail);
    const outputRef = this.outcomePath(request.stepId) + "#sha256=" + result.detail;
    const bytes = await this.storage.readArtifact(this.root, outputRef, 128_000);
    const outcome = parseTask3StepOutcome(JSON.parse(bytes.toString("utf8")), request);
    check(bytes.equals(Buffer.from(json(outcome))), "retained native result is not canonical");
    this.assertNativeOutcome(progress, outcome);
    const receipt = await this.proofs.readTaskExecutionReceiptById(task3StepIdentity(this.config, request.stepId, "recovery"));
    check(receipt, "native recovery receipt missing");
    const exit = await this.storage.readJobExit(bound.evidenceRoot, bound.identity);
    check(exit, "native recovery Job exit unconfirmed");
    this.assertReceipt(receipt.receipt, request.stepId, "task3-native-recovery",
      { requestSha256: hash(request), outputRef, exitEvidenceSha256: exit.sha256 });
  }
  async snapshot(observeExit = false, activity?: Map<string, ActivityEvent[]>): Promise<Snapshot> {
    const names = await this.names(), completed = new Map<string, Task3StepOutcome>(), outcomes = new Map<string, RecordedOutcome>(),
      nativeObservations = new Map<string, NativeObservation[]>(), steps: Task3WorkflowView["steps"] = [], providerTurns = new Set<string>();
    const nativeJobs = new Set<string>(), recovered = new Set<string>();
    let phase: Task3WorkflowView["phase"] = "ready", next: string | null = null, stopped = false;
    let nativeProgress: Task3WorkflowView["nativeProgress"];
    for (const step of task3WorkflowOrder(this.config)) {
      const claimId = task3StepIdentity(this.config, step.id, "claim");
      const claim = await this.proofs.readTaskExecutionReceiptById(claimId);
      const terminal = await this.proofs.readTaskExecutionReceiptById(task3StepIdentity(this.config, step.id, "outcome"));
      const artifact = names.includes("outcome-" + claimId + ".json");
      const hasProgress = nativeProgressPhases.some(mark => names.includes("task-execution-" + this.progressId(step.id, mark) + ".json"));
      const hasRecovery = names.includes("task-execution-" + task3StepIdentity(this.config, step.id, "recovery") + ".json");
      const anchor = await this.storage.present(this.claimPath(step.id));
      check(!claim || anchor, "signed claim without original intent anchor");
      check(!terminal || claim, "outcome without original claim"); check(!artifact || anchor, "artifact without original claim");
      check(!hasProgress || claim, "native progress without original claim");
      check(!hasRecovery || claim && artifact && hasProgress, "native recovery without original result");
      if (!anchor) { steps.push({ id: step.id, claimId, status: "waiting" }); if (!stopped && next === null) { next = step.id; stopped = true; } continue; }
      check(!stopped, "step dispatched after an unfinished predecessor");
      const request = task3StepRequest(this.config, step.id, completed);
      const original = Buffer.from(json(request));
      await this.storage.readArtifact(dirname(this.root), this.claimPath(step.id) + "#sha256=" + sha(original));
      if (!claim) { steps.push({ id: step.id, claimId, status: "needs-reconciliation" }); phase = "needs-reconciliation"; stopped = true; continue; }
      this.assertReceipt(claim.receipt, step.id, "request", { requestSha256: hash(request), permissionPolicySha256: this.config.assignment.policy.hash });
      const progress = hasProgress ? await this.nativeProgress(names, request) : [];
      const events: ActivityEvent[] | undefined = activity && [
        { kind: "claimed", at: claim.receipt.at }, ...progress.map(({ phase, at }) => ({ kind: phase, at })),
      ];
      if (events) activity?.set(step.id, events);
      const bound = hasProgress ? nativeProcessBinding(progress[0]!.detail) : null;
      if (bound) {
        check(!nativeJobs.has(bound.identity.id), "native Job reused across steps");
        nativeJobs.add(bound.identity.id); nativeObservations.set(step.id, progress);
      }
      if (hasRecovery && this.storage.validateRecovery) {
        await this.validateArchivedRecovery(request, progress);
        recovered.add(step.id);
      }
      if (!terminal) {
        const latest = progress.at(-1);
        if (observeExit && latest && bound) {
          nativeProgress = { phase: latest.phase, at: latest.at,
            processExitConfirmed: Boolean(await this.storage.readJobExit(bound.evidenceRoot, bound.identity)) };
        }
        steps.push({ id: step.id, claimId, status: "needs-reconciliation" }); phase = "needs-reconciliation"; stopped = true; continue;
      }
      const reasonCode = terminal.receipt.data.reasonCode;
      const reference = terminal.receipt.action === "completion" ? terminal.receipt.data.outputRef :
        terminal.receipt.action === "failure" && typeof reasonCode === "string" && /^task3-(?:native-startup|expired-stop|retained-document):[0-9a-f]{64}$/.test(reasonCode) ?
          this.outcomePath(step.id) + "#sha256=" + reasonCode.slice(-64) : null;
      check(typeof reference === "string" && reference.startsWith(this.outcomePath(step.id) + "#sha256="), "outcome path differs");
      const bytes = await this.storage.readArtifact(this.root, reference, 128_000);
      const raw = JSON.parse(bytes.toString("utf8"));
      let outcome: RecordedOutcome;
      if (raw?.schema === "negi-task3-expired-stop/1" || raw?.schema === "negi-task3-retained-document/1") {
        const retained = raw.schema === "negi-task3-retained-document/1";
        check(this.config.assignment.workflow.steps.length === 1 && !hasRecovery &&
          (retained || !names.includes("task-execution-" + this.checkoutId("result") + ".json") &&
            !names.includes(this.checkoutId("accept") + ".json")), "historical stop conflicts with workflow history");
        this.assertReceipt(terminal.receipt, step.id, "failure", { knownNoTurn: false,
          reasonCode: (retained ? "task3-retained-document:" : "task3-expired-stop:") + sha(bytes) });
        outcome = verifyHistoricalStop(raw, { claimId, requestSha256: hash(request), claimSha256: hash(claim.receipt),
          claimedAt: claim.receipt.at, closedAt: terminal.receipt.at, editor: request.role.access === "workspace-write",
          progress, exit: bound ? await this.storage.readJobExit(bound.evidenceRoot, bound.identity) : null });
        recovered.add(step.id);
      } else {
        outcome = parseTask3StepJournalOutcome(raw, request);
        this.assertNativeOutcome(progress, outcome);
      }
      check(bytes.equals(Buffer.from(json(outcome))), "noncanonical outcome");
      if ("threadId" in outcome) {
        if (bound && outcome.status === "interrupted") check(await this.storage.readJobExit(bound.evidenceRoot, bound.identity),
          "original interrupted Task3 Job exit unconfirmed");
        const turn = json([request.binding.profile.accountRef, outcome.threadId, outcome.turnId]);
        check(!providerTurns.has(turn), "provider turn reused across steps"); providerTurns.add(turn);
        this.assertReceipt(terminal.receipt, step.id, "completion", { threadId: outcome.threadId, turnId: outcome.turnId,
          outputRef: reference, status: outcome.status, usageSha256: hash(null) });
      } else if ("termination" in outcome) {
        this.assertReceipt(terminal.receipt, step.id, "failure", { knownNoTurn: true, reasonCode: "task3-native-startup:" + sha(bytes) });
        await this.assertSignedPreTurnTermination(outcome);
      }
      steps.push({ id: step.id, claimId, status: outcome.status });
      events?.push({ kind: outcome.status, at: terminal.receipt.at });
      outcomes.set(step.id, outcome);
      if (outcome.status === "completed") completed.set(step.id, outcome);
      else { phase = outcome.status; stopped = true; }
    }
    if (completed.size === this.config.assignment.workflow.steps.length) phase = "awaiting-verification";
    check(json(await this.names()) === json(names), "journal inventory changed");
    return { view: workflowFreeze({ runId: this.config.runId, configSha256: this.config.configSha256, phase, steps,
      ...(nativeProgress ? { nativeProgress } : {}),
      executionAccepted: false as const, verificationAccepted: false as const, humanAccepted: false as const }), completed, outcomes, nativeObservations,
    next: phase === "ready" ? next : null, recovered };
  }
}

export interface ArchivedTask3WorkflowTerminal {
  stepId: string; outputRef: string; status: Task3StepJournalOutcome["status"]; recovered: boolean; historicalStop?: true;
}

export async function replayArchivedTask3Workflow(root: string, config: TypedTaskExecutionConfig,
  proofs: Pick<HumanReviewProofStore, "readTaskExecutionReceiptById">, storage: Omit<Task3WorkflowReadStorage, "validateRecovery">) {
  const replay = new Task3WorkflowReplay(root, config, proofs, { ...storage, validateRecovery: true });
  const { view, completed, outcomes, recovered } = await replay.snapshot();
  return {
    phase: view.phase, steps: view.steps.map(({ id, status }) => ({ id, status })),
    terminalSha256: view.phase === "awaiting-verification" ? hash([...completed.values()]) : null,
    terminals: [...outcomes].map(([stepId, outcome]): ArchivedTask3WorkflowTerminal => ({
      stepId, outputRef: replay.outcomePath(stepId) + "#sha256=" + hash(outcome), status: outcome.status, recovered: recovered.has(stepId),
      ...(outcome.schema === "negi-task3-expired-stop/1" || outcome.schema === "negi-task3-retained-document/1"
        ? { historicalStop: true as const } : {}),
    })),
  };
}

export function task3WorkflowOriginIntentBytes(root: string, config: TypedTaskExecutionConfig) {
  return Buffer.from(json({ schema: "negi-task3-workflow-origin-intent/1", configSha256: config.configSha256, root }));
}

export function task3WorkflowOriginBytes(root: string, config: TypedTaskExecutionConfig,
  identity: { dev: number; ino: number } | { dev: string; ino: string }, key: Buffer) {
  const schema = typeof identity.dev === "string" ? "negi-task3-workflow-origin/2" : "negi-task3-workflow-origin/1";
  return Buffer.from(json({ schema, configSha256: config.configSha256,
    root, dev: identity.dev, ino: identity.ino, keySha256: sha(key) }));
}

export class Task3WorkflowJournal {
  private failure: unknown;
  private readonly replay: Task3WorkflowReplay;
  private constructor(readonly root: string, private readonly config: TypedTaskExecutionConfig,
    private readonly proofs: HumanReviewProofStore, private readonly identity: { dev: bigint; ino: bigint },
    private readonly originRef: string, private readonly intentRef: string) {
    this.replay = new Task3WorkflowReplay(root, config, proofs, {
      names: readdir, present, readArtifact: readTaskArtifactRef, readJobExit: readProcessTreeExitEvidence,
    });
  }
  /** The caller supplies only the authenticated registration's run directory.
   * A status reader never creates keys, roots or claims. */
  static open(root: string, value: TypedTaskExecutionConfig, create = false): Promise<Task3WorkflowJournal | null> {
    return this.access(root, value, create, journal => journal);
  }
  /** Authenticate an existing journal and read it under the same native lease. */
  static readExisting<T>(root: string, value: TypedTaskExecutionConfig, read: (journal: Task3WorkflowJournal | null) => Promise<T>): Promise<T> {
    return this.access(root, value, false, read, true);
  }
  private static async access<T>(root: string, value: TypedTaskExecutionConfig, create: boolean,
    read: (journal: Task3WorkflowJournal | null) => T | Promise<T>, reuseHelper = false): Promise<T> {
    const config = parseTypedTaskExecutionConfig(value); await directory(dirname(root));
    check(norm(root) === norm(join(dirname(config.snapshot), "workflow")), "journal outside approved run");
    let prior = true;
    try { await directory(root); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; prior = false; }
    const parent = dirname(root), intentPath = join(parent, "workflow-intent.json"), originPath = join(parent, "workflow-origin.json");
    const intent = task3WorkflowOriginIntentBytes(root, config);
    const intentRef = intentPath + "#sha256=" + sha(intent);
    const hasIntent = await present(intentPath), hasOrigin = await present(originPath);
    const fresh = !prior && !hasIntent && !hasOrigin;
    if (fresh && !create) return read(null);
    check(fresh || prior && hasIntent && hasOrigin, "partial or missing original journal; preserve for reconciliation");
    // The outside intent survives a missing journal/key. Initialization never
    // silently resets a previous execution after deletion or a partial open.
    if (fresh) await writeNew(intentPath, intent);
    await readTaskArtifactRef(parent, intentRef);
    return withMasterStorageGuard(root, async () => {
      const proofs = fresh ? await HumanReviewProofStore.open(root) : await HumanReviewProofStore.openExisting(root);
      const journal = await proofs.withTaskAuthority(async () => {
        const identity = await directory(root), key = await localBytes(join(root, "server-signing-key"), 32);
        check(key.length === 32, "original key missing");
        const legacy = { dev: Number(identity.dev), ino: Number(identity.ino) };
        const exact = { dev: String(identity.dev), ino: String(identity.ino) };
        const legacyBytes = task3WorkflowOriginBytes(root, config, legacy, key);
        const exactBytes = task3WorkflowOriginBytes(root, config, exact, key);
        // Keep the original representation when it preserves the entire identity.
        const defaultBytes = Number.isSafeInteger(legacy.dev) && Number.isSafeInteger(legacy.ino) ? legacyBytes : exactBytes;
        const saved = fresh ? defaultBytes : await localBytes(originPath, 4096);
        if (fresh) await writeNew(originPath, saved);
        else check(saved.equals(exactBytes) || saved.equals(legacyBytes), "original journal identity or key differs");
        const originRef = originPath + "#sha256=" + sha(saved);
        await readTaskArtifactRef(parent, originRef); await readTaskArtifactRef(parent, intentRef);
        return new Task3WorkflowJournal(root, config, proofs, identity, originRef, intentRef);
      });
      return read(journal);
    }, { createIfMissing: !prior, reuseHelper });
  }
  assertHealthy() { if (this.failure) throw Error("Task3 workflow native storage outcome unconfirmed", { cause: this.failure }); }
  /** Box operation errors so a native acquire/release failure cannot be mistaken
   * for an ordinary rejection. Once uncertain this instance never dispatches. */
  private async storage<T>(operation: () => Promise<T>, reuseHelper = false): Promise<T> {
    this.assertHealthy();
    let boxed: { ok: true; value: T } | { ok: false; error: unknown };
    try { boxed = await withMasterStorageGuard(this.root, async () => {
      try {
        const info = await directory(this.root); check(info.dev === this.identity.dev && info.ino === this.identity.ino, "journal replaced");
        await readTaskArtifactRef(dirname(this.root), this.originRef); await readTaskArtifactRef(dirname(this.root), this.intentRef);
        const value = await this.proofs.withTaskAuthority(operation);
        await readTaskArtifactRef(dirname(this.root), this.originRef); await readTaskArtifactRef(dirname(this.root), this.intentRef);
        const closing = await directory(this.root); check(closing.dev === info.dev && closing.ino === info.ino, "journal replaced during operation");
        return { ok: true as const, value };
      } catch (error) { return { ok: false as const, error }; }
    }, { createIfMissing: false, reuseHelper }); }
    catch (error) { this.failure = error; throw error; }
    if (!boxed.ok) throw boxed.error; return boxed.value;
  }
  private snapshot(observeExit = false, activity?: Map<string, ActivityEvent[]>) {
    return this.replay.snapshot(observeExit, activity);
  }
  async status() {
    const snapshot = await this.storage(() => this.snapshot(true));
    if (snapshot.outcomes.size) {
      const evidence = this.terminalResults(snapshot.outcomes);
      statusTerminals.set(snapshot.view, { root: this.root, configSha256: this.config.configSha256, evidence });
    }
    return snapshot.view;
  }
  activity(stepId?: string): Promise<Pick<Task3ActivityView, "steps" | "selected">> {
    return this.storage(async () => {
      const activity = new Map<string, ActivityEvent[]>();
      const { view, outcomes } = await this.snapshot(false, activity);
      check(stepId === undefined || view.steps.some(step => step.id === stepId), "step not approved");
      return {
        steps: view.steps.map(({ id, status }) => {
          const outcome = outcomes.get(id);
          // Only a verified no-turn receipt establishes that the model was never called.
          const step: Task3ActivityStep = { id, status, events: activity.get(id) ?? [] };
          if (outcome?.schema === "negi-task3-pre-turn-failure/1")
            step.startupFailure = { stage: outcome.stage, termination: outcome.termination.kind };
          return step;
        }),
        selected: stepId === undefined ? null : { stepId, outputs: outcomes.get(stepId)?.outputs ?? null },
      };
    });
  }
  /** Read-only signed terminal evidence for a shared scheduler participant.
   * snapshot authenticates both the original request and completion receipt. */
  private terminalResult(stepId: string, outcome: RecordedOutcome): Task3TerminalEvidence {
    return workflowFreeze({ outcome, outputRef: this.replay.outcomePath(stepId) + "#sha256=" + hash(outcome) });
  }

  private terminalResults(outcomes: Snapshot["outcomes"]): ReadonlyMap<string, Task3TerminalEvidence> {
    return new Map([...outcomes].map(([stepId, outcome]) => [stepId, this.terminalResult(stepId, outcome)]));
  }

  /** One authenticated snapshot supplies the ordinary terminals of this run. */
  completedEvidence() {
    return this.storage(async () => this.terminalResults((await this.snapshot()).outcomes));
  }

  terminalEvidence(stepId: string) { return this.storage(async () => {
    check(this.config.assignment.workflow.steps.some(step => step.id === stepId), "step not approved");
    const outcome = (await this.snapshot()).outcomes.get(stepId);
    return outcome ? this.terminalResult(stepId, outcome) : null;
  }); }

  private async recoveryCandidate(before: Snapshot, stepId: string) {
    const observations = before.nativeObservations.get(stepId), result = observations?.[3];
    const path = this.replay.outcomePath(stepId);
    if (!result || !await present(path)) return null;
    const request = task3StepRequest(this.config, stepId, before.completed);
    const outputRef = path + "#sha256=" + result.detail;
    const bytes = await readTaskArtifactRef(this.root, outputRef, 128_000);
    const outcome = parseTask3StepOutcome(JSON.parse(bytes.toString("utf8")), request);
    check(bytes.equals(Buffer.from(json(outcome))), "retained native result is not canonical");
    this.replay.assertNativeOutcome(observations!, outcome);
    this.assertUniqueProviderTurn(before, request, outcome);
    const terminal = before.outcomes.get(stepId);
    check(!terminal || json(terminal) === json(outcome), "retained native result differs from terminal outcome");
    const bound = nativeProcessBinding(observations![0]!.detail);
    const exit = await readProcessTreeExitEvidence(bound.evidenceRoot, bound.identity);
    if (!exit) return null;
    const data = { requestSha256: hash(request), outputRef, exitEvidenceSha256: exit.sha256 };
    const confirmationSha256 = hash({ configSha256: this.config.configSha256, stepId, ...data });
    const id = task3StepIdentity(this.config, stepId, "recovery");
    const signed = await this.proofs.readTaskExecutionReceiptById(id);
    if (signed) this.replay.assertReceipt(signed.receipt, stepId, "task3-native-recovery", data);
    return { id, outcome, outputRef, data, confirmationSha256, signed: Boolean(signed), terminal: Boolean(terminal) };
  }
  recoveryPreview(stepId: string) { return this.storage(async () =>
    (await this.recoveryCandidate(await this.snapshot(), stepId))?.confirmationSha256 ?? null); }
  /** The scheduler must independently confirm the original claim is held for
   * reconciliation. This local write cannot claim or contact a provider. */
  recoverNativeResult(stepId: string, expectedHash: string, assertWritable: () => void) { return this.storage(async () => {
    const before = await this.snapshot(), candidate = await this.recoveryCandidate(before, stepId);
    check(candidate && candidate.confirmationSha256 === expectedHash, "original native recovery evidence unavailable or changed");
    check(candidate.terminal || before.view.steps.find(step => step.id === stepId)?.status === "needs-reconciliation",
      "native recovery has no original pending result");
    assertWritable();
    if (!candidate.signed) await this.proofs.createTaskExecutionReceipt({ ...this.replay.scope(stepId), action: "task3-native-recovery", data: candidate.data }, candidate.id);
    assertWritable();
    if (!candidate.terminal) await this.publishCompletion(stepId, candidate.outcome, candidate.outputRef);
    const settled = await this.recoveryCandidate(await this.snapshot(), stepId);
    check(settled?.signed && settled.terminal && settled.confirmationSha256 === expectedHash, "native recovery publication unconfirmed");
    return { outcome: settled.outcome, outputRef: settled.outputRef };
  }); }
  reconciledEvidence(stepId: string) { return this.storage(async () => {
    const snapshot = await this.snapshot(), terminal = snapshot.outcomes.get(stepId);
    if (terminal?.schema === "negi-task3-expired-stop/1" || terminal?.schema === "negi-task3-retained-document/1")
      return this.terminalResult(stepId, terminal);
    const candidate = await this.recoveryCandidate(snapshot, stepId);
    return candidate?.signed && candidate.terminal ? { outcome: candidate.outcome, outputRef: candidate.outputRef } : null;
  }); }

  private checkoutId(phase: "result" | "accept") {
    return task3StepIdentity(this.config, ":checkout-" + phase, "outcome");
  }
  private checkoutScope() {
    const intentId = this.checkoutId("result");
    return { runId: this.config.runId, configSha256: this.config.configSha256, bindingHash: this.config.assignment.hash,
      attemptId: "task3-checkout-" + intentId, intentId };
  }
  private get checkoutIntentPath() { return join(dirname(this.root), "checkout-verification-intent.json"); }
  private checkoutVerificationPath(intent: CheckoutIntent) {
    return join(this.config.outputDir, intent.legacyVerification ? "verification-r1.json" : "verification.json");
  }
  private async legacyCheckoutVerification(): Promise<LegacyCheckoutVerification | null> {
    if (process.platform !== "win32") return null;
    const ownerRoot = join(this.config.outputDir, "verify");
    if (!await present(ownerRoot)) return null;
    await directory(ownerRoot);
    const owner = await inspectTaskExecutionOwner(ownerRoot, this.config.runId, this.config.configSha256, this.config.runId + ":verification");
    if (owner.status !== "finished" || owner.guardPresent || owner.jobExit !== "confirmed") return null;
    const verification = await localBytes(join(this.config.outputDir, "verification.json"), 128_000);
    return { verificationSha256: sha(verification), ownerSha256: owner.sha256 };
  }
  private async checkoutIntent(deltaSha256: string, legacyVerification?: LegacyCheckoutVerification): Promise<CheckoutIntent> {
    check(/^[0-9a-f]{64}$/.test(deltaSha256), "checkout delta hash invalid");
    const snapshot = await this.snapshot();
    check(snapshot.view.phase === "awaiting-verification", "original workflow is not ready for checkout verification");
    return { schema: "negi-task3-checkout-intent/1", configSha256: this.config.configSha256,
      terminalSha256: hash([...snapshot.completed.values()]), deltaSha256, ...(legacyVerification ? { legacyVerification } : {}) };
  }
  beginCheckoutVerification(deltaSha256: string) { return this.storage(async () => {
    check(!await this.resultState(), "original verification already exists or requires reconciliation");
    const originalPresent = await present(join(this.config.outputDir, "verification.json"));
    const legacyVerification = originalPresent ? await this.legacyCheckoutVerification() : null;
    check(!originalPresent || legacyVerification, "original verification termination unconfirmed");
    const intent = await this.checkoutIntent(deltaSha256, legacyVerification ?? undefined);
    check(!await present(this.checkoutVerificationPath(intent)), "original verification output already exists");
    await writeNew(this.checkoutIntentPath, Buffer.from(json(intent)));
    return legacyVerification ? "verification-r1.json" as const : "verification.json" as const;
  }); }
  private async resultState() {
    const result = await this.proofs.readTaskExecutionReceiptById(this.checkoutId("result"));
    const acceptance = await this.proofs.readTaskAuthorityReceipt(this.checkoutId("accept"));
    if (!await present(this.checkoutIntentPath)) {
      check(!result && !acceptance, "checkout review has no original intent");
      for (const file of ["checkout-review.json", "verification-r1.json", "v1"]) {
        if (await present(join(this.config.outputDir, file))) return { phase: "unbound" as const };
      }
      const originalPresent = await present(join(this.config.outputDir, "verification.json"));
      if (originalPresent) return await this.legacyCheckoutVerification() ? null : { phase: "unbound" as const };
      return await present(join(this.config.outputDir, "verify")) ? { phase: "unbound" as const } : null;
    }
    const bytes = await localBytes(this.checkoutIntentPath, 4096);
    const parsed = JSON.parse(bytes.toString("utf8")) as CheckoutIntent;
    const legacyVerification = parsed.legacyVerification ? await this.legacyCheckoutVerification() : null;
    const intent = await this.checkoutIntent(parsed.deltaSha256, legacyVerification ?? undefined);
    check(bytes.equals(Buffer.from(json(intent))), "checkout verification intent differs");
    if (!result) {
      check(!acceptance, "checkout acceptance has no signed result");
      return { phase: "pending" as const, intent };
    }
    const { resultRef, verificationRef } = result.receipt.data;
    const { id, at, source, schema, ...signed } = result.receipt; void id; void at; void source; void schema;
    check(typeof resultRef === "string" && resultRef.startsWith(join(this.config.outputDir, "checkout-review.json") + "#sha256=") &&
      typeof verificationRef === "string" && verificationRef.startsWith(this.checkoutVerificationPath(intent) + "#sha256=") &&
      json(signed) === json({ ...this.checkoutScope(), action: "result", data: { resultRef, verificationRef } }), "signed checkout result differs");
    const resultBytes = await readTaskArtifactRef(this.config.outputDir, resultRef, 256_000);
    const verificationBytes = await readTaskArtifactRef(this.config.outputDir, verificationRef, 128_000);
    if (acceptance) {
      const { at: _at, source: _source, schema: _schema, ...decision } = acceptance.receipt;
      check(json(decision) === json(this.checkoutDecision(resultRef, verificationRef)), "checkout acceptance differs from its signed result");
    }
    return { phase: "recorded" as const, intent, resultRef, verificationRef, acceptanceId: acceptance?.receipt.id ?? null,
      verifiedAt: result.receipt.at, acceptedAt: acceptance?.receipt.at ?? null,
      resultBytes, verificationBytes };
  }
  readCheckoutResult() { return this.storage(async () => {
    const state = await this.resultState();
    if (state?.phase !== "recorded") return state;
    const { resultBytes: _result, verificationBytes: _verification, ...recorded } = state;
    return recorded;
  }); }
  readCheckoutEvidence(expectedConfigSha256: string) {
    check(this.config.configSha256 === expectedConfigSha256, "Task3 checkout journal registration changed");
    return this.storage(() => this.resultState(), true);
  }
  finishCheckoutVerification(deltaSha256: string, resultRef: string, verificationRef: string) { return this.storage(async () => {
    const pending = await this.resultState();
    check(pending?.phase === "pending" && pending.intent.deltaSha256 === deltaSha256, "checkout verification intent changed");
    check(resultRef.startsWith(join(this.config.outputDir, "checkout-review.json") + "#sha256=") &&
      verificationRef.startsWith(this.checkoutVerificationPath(pending.intent) + "#sha256="), "checkout evidence path differs");
    await readTaskArtifactRef(this.config.outputDir, resultRef, 256_000);
    await readTaskArtifactRef(this.config.outputDir, verificationRef, 128_000);
    await this.proofs.createTaskExecutionReceipt({ ...this.checkoutScope(), action: "result", data: { resultRef, verificationRef } }, this.checkoutId("result"));
  }); }
  private checkoutDecision(resultRef: string, verificationRef: string) {
    return { id: this.checkoutId("accept"), action: "accept" as const, caseId: "task3-checkout:" + this.config.runId,
      runId: this.config.runId, artifactSha256: resultRef.slice(-64), verificationRef, data: { domain: "task3-checkout/1" } };
  }
  acceptCheckoutResult<T>(expectedHash: string, authorize: (evidence: {
    resultBytes: Buffer; verificationBytes: Buffer; intent: CheckoutIntent;
  }) => Promise<T>) { return this.storage(async () => {
    const saved = await this.resultState();
    check(saved?.phase === "recorded" && saved.resultRef.slice(-64) === expectedHash, "checkout review changed before acceptance");
    if (!saved.acceptanceId) {
      // Only the evidence authenticated in this storage scope can authorize the decision.
      const value = await authorize({resultBytes:saved.resultBytes,verificationBytes:saved.verificationBytes,intent:saved.intent});
      await this.proofs.createCommitted(this.checkoutDecision(saved.resultRef, saved.verificationRef));
      return value;
    }
  }); }
  /** Authenticate the original signed request and still-pending outcome. The
   * first step's signed timestamp bounds the entire workflow, not each role. */
  assertPending(value: Task3PendingStep) { return this.storage(async () => {
    const state = pendingState(value); check(state.journal === this, "pending step belongs to another journal");
    const snapshot = await this.snapshot();
    check(snapshot.view.phase === "needs-reconciliation" && snapshot.view.steps.find(step => step.id === state.request.stepId)?.status === "needs-reconciliation",
      "original step is no longer pending");
    const first = task3WorkflowOrder(this.config)[0]!;
    const started = await this.proofs.readTaskExecutionReceiptById(task3StepIdentity(this.config, first.id, "claim"));
    check(started && started.receipt.at === state.startedAt, "original workflow start differs");
    await readTaskArtifactRef(dirname(this.root), this.replay.claimPath(state.request.stepId) + "#sha256=" + hash(state.request));
    pendingState(value);
  }); }
  assertCompletingPending(value: Task3PendingStep) { return this.storage(async () => {
    const state = completingPendingState(value); check(state.journal === this, "completing pending step belongs to another journal");
    const snapshot = await this.snapshot();
    check(snapshot.view.phase === "needs-reconciliation" && snapshot.view.steps.find(step => step.id === state.request.stepId)?.status === "needs-reconciliation",
      "original step is no longer completing");
    const first = task3WorkflowOrder(this.config)[0]!;
    const started = await this.proofs.readTaskExecutionReceiptById(task3StepIdentity(this.config, first.id, "claim"));
    check(started && started.receipt.at === state.startedAt, "original workflow start differs");
    await readTaskArtifactRef(dirname(this.root), this.replay.claimPath(state.request.stepId) + "#sha256=" + hash(state.request));
    completingPendingState(value);
  }); }
  recordNativeProgress(value: Task3PendingStep, phase: Task3NativeProgressPhase, detail: string, retainedResult?: Task3StepOutcome) { return this.storage(async () => {
    const state = pendingState(value), request = state.request;
    check(state.journal === this, "native progress belongs to another journal");
    const snapshot = await this.snapshot();
    check(snapshot.view.steps.find(step => step.id === request.stepId)?.status === "needs-reconciliation", "native progress has no pending claim");
    const prior = snapshot.nativeObservations.get(request.stepId) ?? [];
    check(nativeProgressPhases.includes(phase) && nativeProgressPhases[prior.length] === phase, "native progress already recorded or out of order");
    this.replay.validateNativeDetail(phase, detail);
    if (phase === "process-bound") {
      const { identity } = nativeProcessBinding(detail);
      for (const observations of snapshot.nativeObservations.values())
        check(nativeProcessBinding(observations[0]!.detail).identity.id !== identity.id, "native Job reused across steps");
    }
    pendingState(value);
    if (retainedResult) {
      const result = parseTask3StepOutcome(retainedResult, request);
      check(phase === "result-observed" && detail === hash(result) && prior[2]?.detail === hash([result.threadId, result.turnId]),
        "retained result differs from original native observations");
      this.assertUniqueProviderTurn(snapshot, request, result);
      await this.retainOutcome(request.stepId, result, false); pendingState(value);
    }
    const id = this.replay.progressId(request.stepId, phase);
    const data = { phase, requestSha256: hash(request), detail };
    const saved = await this.proofs.createTaskExecutionReceipt({ ...this.replay.scope(request.stepId), action: "task3-native-progress", data }, id);
    const closing = await this.proofs.readTaskExecutionReceipt(saved.evidenceRef);
    this.replay.assertReceipt(closing, request.stepId, "task3-native-progress", data); pendingState(value);
    return closing.at;
  }); }
  /** The claim is committed and the native guard released before returning a
   * runnable request. Every retained claim, including a lost ACK, is status-only. */
  claim() { return this.storage(async () => {
    const before = await this.snapshot(); if (!before.next) return null;
    const request = task3StepRequest(this.config, before.next, before.completed);
    // An outside unsigned anchor is also a durable no-resend fence. Deleting
    // journal receipts never turns a dispatched step back into fresh work.
    const file = await open(this.replay.claimPath(request.stepId), "wx", 0o600);
    try { await file.writeFile(Buffer.from(json(request))); await file.sync(); } finally { await file.close(); }
    await this.proofs.createTaskExecutionReceipt({ ...this.replay.scope(request.stepId), action: "request",
      data: { requestSha256: hash(request), permissionPolicySha256: this.config.assignment.policy.hash } }, request.claimId);
    const saved = await this.snapshot(); check(saved.view.phase === "needs-reconciliation", "claim publication unconfirmed");
    const first = task3WorkflowOrder(this.config)[0]!;
    const started = await this.proofs.readTaskExecutionReceiptById(task3StepIdentity(this.config, first.id, "claim"));
    check(started && Number.isFinite(Date.parse(started.receipt.at)), "original workflow start unavailable");
    const pending = Object.freeze({ schema: "negi-task3-pending-step/1" as const });
    const state: PendingState = { journal: this, config: this.config, request, startedAt: started.receipt.at, launchActive: true,
      finishing: false, finished: false, invalid: false };
    pendingSteps.set(pending, state);
    return { request, pending, finish: async (outcome: unknown) => {
      check(!state.invalid && !state.finishing && !state.finished, "original pending completion already attempted");
      state.launchActive = false; state.finishing = true;
      try { const view = await this.finish(request, outcome); state.finished = true; return view; }
      catch (error) { state.invalid = true; throw error; }
    }, failBeforeTurn: async (error: unknown) => {
      check(!state.invalid && !state.finishing && !state.finished, "original pending completion already attempted");
      state.launchActive = false; state.finishing = true;
      try {
        const outcome = await consumeTask3NativeStartupFailure(error, pending);
        const view = await this.failPreTurn(request, outcome); state.finished = true; return view;
      } catch (failure) { state.invalid = true; throw failure; }
    } };
  }); }
  private failPreTurn(request: Task3StepRequest, raw: Task3PreTurnFailureOutcome) { return this.storage(async () => {
    const outcome = parseTask3PreTurnFailureOutcome(raw, request), before = await this.snapshot();
    check(before.view.phase === "needs-reconciliation" && before.view.steps.find(step => step.id === request.stepId)?.status === "needs-reconciliation",
      "step is not the original pending claim");
    this.replay.assertNativeOutcome(before.nativeObservations.get(request.stepId) ?? [], outcome);
    const bytes = Buffer.from(json(outcome)); await this.retainOutcome(request.stepId, outcome, false);
    await this.proofs.createTaskExecutionReceipt({ ...this.replay.scope(request.stepId), action: "failure", data: {
      knownNoTurn: true, reasonCode: "task3-native-startup:" + sha(bytes) } }, task3StepIdentity(this.config, request.stepId, "outcome"));
    const saved = await this.snapshot(); check(saved.view.steps.find(step => step.id === request.stepId)?.status === "failed", "pre-turn failure publication unconfirmed");
    return saved.view;
  }); }
  private finish(request: Task3StepRequest, raw: unknown) { return this.storage(async () => {
    const outcome = parseTask3StepOutcome(raw, request), before = await this.snapshot();
    check(before.view.phase === "needs-reconciliation" && before.view.steps.find(step => step.id === request.stepId)?.status === "needs-reconciliation", "step is not the original pending claim");
    const progress = before.nativeObservations.get(request.stepId) ?? [];
    this.replay.assertNativeOutcome(progress, outcome);
    if (progress.length && outcome.status === "interrupted") {
      const bound = nativeProcessBinding(progress[0]!.detail);
      check(await readProcessTreeExitEvidence(bound.evidenceRoot, bound.identity), "original interrupted Task3 Job exit unconfirmed");
    }
    this.assertUniqueProviderTurn(before, request, outcome);
    const reference = await this.retainOutcome(request.stepId, outcome, before.nativeObservations.has(request.stepId));
    await this.publishCompletion(request.stepId, outcome, reference);
    const saved = await this.snapshot(); check(saved.view.steps.find(step => step.id === request.stepId)?.status === outcome.status, "outcome publication unconfirmed");
    return saved.view;
  }); }
  private assertUniqueProviderTurn(before: Snapshot, request: Task3StepRequest, outcome: Task3StepOutcome) {
    for (const [stepId, prior] of before.outcomes) {
      if (stepId === request.stepId || !("threadId" in prior)) continue;
      const roleId = this.config.assignment.workflow.steps.find(step => step.id === stepId)!.role.id;
      const account = this.config.assignment.roles.find(role => role.definition.id === roleId)!.binding.profile.accountRef;
      check(account !== request.binding.profile.accountRef || prior.threadId !== outcome.threadId || prior.turnId !== outcome.turnId,
        "provider turn reused across steps");
    }
  }
  private async retainOutcome(stepId: string, outcome: Task3StepJournalOutcome, allowRetained: boolean) {
    const bytes = Buffer.from(json(outcome)), path = this.replay.outcomePath(stepId);
    check(bytes.length <= 128_000, "native result exceeds journal bound");
    if (!allowRetained || !await present(path)) await writeNew(path, bytes);
    const reference = path + "#sha256=" + sha(bytes);
    check(bytes.equals(await readTaskArtifactRef(this.root, reference, 128_000)), "retained outcome changed");
    return reference;
  }
  private async publishCompletion(stepId: string, outcome: Task3StepOutcome, reference: string) {
    await this.proofs.createTaskExecutionReceipt({ ...this.replay.scope(stepId), action: "completion", data: {
      threadId: outcome.threadId, turnId: outcome.turnId, outputRef: reference, status: outcome.status, usageSha256: hash(null) } },
    task3StepIdentity(this.config, stepId, "outcome"));
  }
}

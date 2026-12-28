// Host-only bridge to the existing shared scheduler. The approved scheduler3
// path remains a contract namespace; it is not a second capacity ledger.
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { withStageBatch } from "./task3StageBatch.ts";
import { withRegistrationHistory, type RegistrationReader } from "./projectConfiguration.ts";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { dirname, join, resolve } from "node:path";
import type { Task3ExecutionAuthority, Task3RegistrationDisplay } from "./task3ExecutionAuthority.ts";
import { FileScheduler, currentStartupCheckpoint, verifyIndependentTask3Reads, type Task3SchedulerStepVerifier, type Task3SchedulerReadScope } from "./scheduler.ts";
import { matchesTask3RecordedWork, task3ScheduledWork, task3SchedulerEvent, isTask3ScheduledWork, task3SharedSchedulerIntent, task3SharedWorkAnchor,
  type Task3ScheduledWork } from "./task3SchedulerWork.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { Task3WorkflowJournal, takeTask3StatusTerminals, type Task3WorkflowView } from "./task3WorkflowJournal.ts";
import { task3StepIdentity, workflowCheck as check, workflowFreeze, type Task3StepRequest } from "./task3Workflow.ts";
import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import type { Task3Registration, Task3WorkflowAdmission, Task3WorkflowStepAdmission } from "./task3WorkflowAdmission.ts";

const trace = new TaskExecutionTrace();
const norm = (p: string) => process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
const registrations = new WeakMap<Task3ExecutionAuthority, { path: string; verify: Task3SchedulerStepVerifier; readScope: Task3SchedulerReadScope }>();
const originalAdmissions = new WeakMap<object, {
  config: TypedTaskExecutionConfig; stepId: string; invalid: boolean;
  refresh(request: Task3StepRequest): Promise<void>;
  claimEvidence(request: Task3StepRequest, inspect?: () => Promise<void>): Promise<unknown>;
}>();
/** A callback-shaped object or saved scheduler record cannot replace the actual
 * active slot issued by this scheduler's original acquire operation. */
export async function assertOriginalTask3StepAdmission(value: Task3WorkflowStepAdmission,
  config: TypedTaskExecutionConfig, request: Task3StepRequest): Promise<void> {
  const state = value && typeof value === "object" ? originalAdmissions.get(value) : undefined;
  check(state && !state.invalid && json(state.config) === json(config) && state.stepId === request.stepId,
    "original matching shared admission required");
  try { await state.refresh(request); check(!state.invalid, "shared admission invalidated"); }
  catch (error) { state.invalid = true; throw error; }
}
/** Fresh original shared-ledger observation for the native issuer. Optional
 * local inspection is read-only and must finish before authenticating the slot.
 * The returned copy cannot replace the original handle. */
export async function readOriginalTask3StepClaim(value: Task3WorkflowStepAdmission,
  config: TypedTaskExecutionConfig, request: Task3StepRequest, inspect?: () => Promise<void>): Promise<unknown> {
  const state = value && typeof value === "object" ? originalAdmissions.get(value) : undefined;
  check(state && !state.invalid && json(state.config) === json(config) && state.stepId === request.stepId,
    "original matching shared admission required");
  const requestSha256 = hash(request);
  try {
    const evidence = await state.claimEvidence(request, inspect);
    check(!state.invalid && json(state.config) === json(config) && hash(request) === requestSha256,
      "shared admission invalidated or arguments changed");
    return workflowFreeze(evidence);
  } catch (error) { state.invalid = true; throw error; }
}

type TerminalEvidence = NonNullable<Awaited<ReturnType<Task3WorkflowJournal["terminalEvidence"]>>>;
type CompletedReads = Map<string, Promise<ReadonlyMap<string, TerminalEvidence>>>;
interface StatusOpening {
  authority: Task3ExecutionAuthority;
  id: string;
  registration: Task3Registration;
  terminals?: ReadonlyMap<string, TerminalEvidence>;
  recheckRegistration?: true;
  available: boolean;
}
interface OriginalReadScope {
  observe: RegistrationReader;
  authority: Task3ExecutionAuthority;
  active: boolean;
  statusOpening?: StatusOpening;
  registrations: Map<string, Promise<Task3Registration>>;
  completed: CompletedReads;
  terminals: Map<string, { config: TypedTaskExecutionConfig; stepId: string; reconciled: boolean; value: Promise<TerminalEvidence> }>;
  binding?: Promise<boolean>;
  works: Map<string, { config: TypedTaskExecutionConfig; work: Task3ScheduledWork }>;
  pending: Set<Promise<unknown>>;
}
const originalReads = new AsyncLocalStorage<OriginalReadScope>();
const statusOpenings = new AsyncLocalStorage<StatusOpening>();
const closedStatusConfigs = new WeakMap<Task3WorkflowView, { authority: Task3ExecutionAuthority; id: string; config: TypedTaskExecutionConfig }>();

/** Only the exact status returned by a successful closing can be used. */
export function takeTask3ClosedStatusConfig(authority: Task3ExecutionAuthority, id: string, view: Task3WorkflowView) {
  const closed = closedStatusConfigs.get(view);
  if (!closed) return undefined;
  closedStatusConfigs.delete(view);
  check(closed.authority === authority && closed.id === id && closed.config.configSha256 === view.configSha256 &&
    closed.config.runId === view.runId, "Task3 closing registration does not match this status");
  return closed.config;
}
async function present(p: string) {
  try { await lstat(p); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; }
}
async function directory(p: string) {
  const stat = await lstat(p, { bigint: true });
  check(stat.isDirectory() && !stat.isSymbolicLink() && norm(await realpath(p)) === norm(p), "shared scheduler directory alias"); return stat;
}
async function raw(p: string, limit = 64_000): Promise<Buffer> {
  await directory(dirname(p));
  const before = await lstat(p, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(limit), "unsafe scheduler anchor");
  const file = await open(p, "r");
  const same = (s: typeof before) => s.dev === before.dev && s.ino === before.ino && s.size === before.size &&
    s.mtimeNs === before.mtimeNs && s.ctimeNs === before.ctimeNs && s.nlink === 1n;
  try {
    check(same(await file.stat({ bigint: true })), "scheduler anchor replaced");
    const buffer = Buffer.alloc(limit + 1); let n = 0;
    while (n < buffer.length) { const r = await file.read(buffer, n, buffer.length - n, n); if (!r.bytesRead) break; n += r.bytesRead; }
    const named = await lstat(p, { bigint: true });
    check(BigInt(n) === before.size && n <= limit && same(await file.stat({ bigint: true })) && same(named) &&
      named.isFile() && !named.isSymbolicLink() && norm(await realpath(p)) === norm(p), "scheduler anchor changed during read");
    return Buffer.from(buffer.subarray(0, n));
  } finally { await file.close(); }
}
async function publish(p: string, value: unknown) {
  const bytes = Buffer.from(json(value)), file = await open(p, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check((await raw(p)).equals(bytes), "scheduler anchor publication unconfirmed");
}

export class Task3StepScheduler implements Task3WorkflowAdmission {
  readonly scheduler: FileScheduler;
  private closed = false;
  private failure: unknown;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly held = new Set<string>();
  constructor(private readonly authority: Task3ExecutionAuthority, shared: FileScheduler) {
    // One stable authority participant is shared by old and new host readers.
    const prior = registrations.get(authority);
    check(!prior || norm(prior.path) === norm(shared.path), "authority already bound to its original shared scheduler");
    const verify = prior?.verify ?? this.verify;
    const readScope = prior?.readScope ?? this.readScope;
    this.scheduler = shared.usingTask3Step(verify, readScope, { independentTasks: true });
    if (!prior) registrations.set(authority, { path: shared.path, verify, readScope });
  }
  assertStartConfigured(): void {
    check(!this.closed && !this.failure, "shared Task3 admission unavailable");
    this.scheduler.assertTask3Writer();
  }
  private track<T>(operation: () => Promise<T>): Promise<T> {
    check(!this.closed && !this.failure, "shared Task3 admission unavailable");
    return this.observe(operation);
  }
  private observe<T>(operation: () => Promise<T>): Promise<T> {
    check(!originalReads.getStore(), "Task3 admission requires a fresh boundary outside scheduler read scope");
    const promise = operation().catch(error => { this.failure ??= error; throw error; }); this.pending.add(promise);
    void promise.then(() => this.pending.delete(promise), () => this.pending.delete(promise)); return promise;
  }
  private async original(work: Task3ScheduledWork) {
    const scope = this.currentRead();
    let pending = scope?.registrations.get(work.requestId);
    if (!pending) {
      const opening = scope?.statusOpening;
      const read = () => trace.measure("task3-registration-read", () => this.authority.readRegistration(work.requestId));
      pending = opening?.id === work.requestId ? Promise.resolve(opening.registration) :
        (scope ? scope.observe(read) : read()).then(value => workflowFreeze(structuredClone(value)));
      if (scope) { scope.registrations.set(work.requestId, pending); scope.pending.add(pending); }
    }
    const registration = await pending;
    if (scope) check(scope.active, "Task3 scheduler original read expired");
    const config = workflowFreeze(structuredClone(registration.config));
    check(registration.registered && registration.humanConfirmed && registration.dispatchHeld && !registration.executionStarted &&
      matchesTask3RecordedWork(task3ScheduledWork(config, work.stepId), work), "shared work differs from original approved Task"); return config;
  }
  private currentRead() {
    const scope = originalReads.getStore();
    check(!scope || scope.active && scope.authority === this.authority, "Task3 scheduler original read expired or authority differs");
    return scope;
  }
  private async confirmRegistration(id: string, original: Task3Registration) {
    const closing = await trace.measure("task3-registration-read", () => this.authority.readRegistration(id));
    check(json(original) === json(closing), "original signed Task changed during scheduler read");
    return closing;
  }
  /** Only replay shares openings. Expire the scope before independently
   * rereading every signed original, terminal receipt, and physical anchor.
   * Incoming event checks and provider admission always use ordinary reads. */
  private readonly readScope: Task3SchedulerReadScope = async read => {
    check(!originalReads.getStore(), "recursive Task3 scheduler original read");
    const statusOpening = statusOpenings.getStore();
    if (statusOpening) {
      check(statusOpening.authority === this.authority && statusOpening.available, "Task3 status opening expired or authority differs");
      statusOpening.available = false;
    }
    const registrations = new Map<string, Promise<Task3Registration>>();
    const checkpoint = currentStartupCheckpoint();
    const shared: Omit<OriginalReadScope, "active" | "observe"> = { authority: this.authority, statusOpening, registrations,
      completed: new Map(), terminals: new Map(), works: new Map(), pending: new Set<Promise<unknown>>() };
    try {
      return await withStageBatch(() => withRegistrationHistory(async observe => {
        const scope: OriginalReadScope = { ...shared, active: true, observe };
        try {
          // Even when every work item was settled, pin the original physical ledger.
          if (checkpoint) {
            scope.binding = this.binding(false);
            check(await scope.binding, "original shared scheduler binding unavailable");
          }
          return await originalReads.run(scope, read);
        }
        finally {
          scope.active = false;
          await Promise.allSettled([...scope.pending]);
        }
      }));
    } finally {
      // Never reuse the opening history for the independent closing pass.
      await withStageBatch(() => withRegistrationHistory(observe =>
        verifyIndependentTask3Reads(registrations, ([id]) => id, async ([id, opening]) => {
          if (id === statusOpening?.id) statusOpening.recheckRegistration = true;
          else {
            const registration = await opening;
            await observe(() => this.confirmRegistration(id, registration));
            checkpoint?.workflow(id,registration.config.assignment.workflow.steps.map(step=>step.id));
          }
        })));
      const closingCompleted: CompletedReads = new Map();
      await verifyIndependentTask3Reads(shared.terminals.values(), entry => entry.config.approvedPlan.requestId,
        async ({ config, stepId, reconciled, value }) => {
          const opening = await value;
          const closing = await this.readReplayTerminal(config, stepId, reconciled, closingCompleted);
          check(json(opening) === json(closing), "original signed terminal changed during scheduler read");
        });
      if (shared.works.size || checkpoint) {
        await verifyIndependentTask3Reads(shared.works.values(), entry => entry.work.requestId,
          ({ config, work }) => this.verifyAnchorFile(config, work, false));
        check(await this.binding(false), "original shared scheduler binding unavailable");
      }
    }
  };
  private anchorPath(config: TypedTaskExecutionConfig, stepId: string) {
    return join(this.authority.root, "runs", config.approvedPlan.requestId, "scheduler3-work-" + task3StepIdentity(config, stepId, "claim") + ".json");
  }
  private async binding(create: boolean): Promise<boolean> {
    const root = this.authority.root, intent = join(root, "shared-scheduler-intent.json"), origin = join(root, "shared-scheduler-origin.json");
    const checkBinding = async () => {
      const haveIntent = await present(intent), haveOrigin = await present(origin);
      if (!haveIntent && !haveOrigin) {
        const runs = await readdir(join(root, "runs")); check(runs.length <= 1000, "scheduler run catalog exceeds bound");
        for (const id of runs) {
          task3PreparationRequestId(id); await directory(join(root, "runs", id));
          const names = await readdir(join(root, "runs", id)); check(names.length <= 1000, "scheduler run inventory exceeds bound");
          check(!names.some(name => name.startsWith("scheduler3-work-") || name.startsWith("workflow-claim-")),
            "original shared scheduler binding missing or existing workflow unaccounted; no replacement ledger");
        }
        if (!create) return false;
      } else check(haveIntent && haveOrigin, "partial shared scheduler binding; preserve original");
      const parent = await directory(dirname(this.scheduler.path)), file = await lstat(this.scheduler.path, { bigint: true });
      check(file.isFile() && !file.isSymbolicLink() && file.nlink === 1n && norm(await realpath(this.scheduler.path)) === norm(this.scheduler.path), "shared scheduler file alias");
      const expected = task3SharedSchedulerIntent(root, this.scheduler.path,
        { parentDev: String(parent.dev), parentIno: String(parent.ino), dev: String(file.dev), ino: String(file.ino) });
      const terminal = { schema: "negi-task3-shared-scheduler-origin/1", intentSha256: hash(expected) };
      if (!haveIntent) { await publish(intent, expected); await publish(origin, terminal); }
      check((await raw(intent)).equals(Buffer.from(json(expected))) && (await raw(origin)).equals(Buffer.from(json(terminal))),
        "original shared scheduler path or physical identity differs"); return true;
    };
    if (!create) return checkBinding();
    await directory(root);
    const fresh = !await present(intent) && !await present(origin);
    return withMasterStorageGuard(root, () => withTaskAuthoringWriter(root, checkBinding), { createIfMissing: fresh });
  }
  private async anchor(config: TypedTaskExecutionConfig, work: Task3ScheduledWork, create: boolean) {
    // All work in this replay belongs to the same registered ledger. Share
    // its opening only, never the individual work files or the closing read.
    const scope = create ? undefined : this.currentRead();
    const binding = scope ? scope.binding ??= this.binding(false) : this.binding(false);
    check(await binding, "original shared scheduler binding unavailable");
    if (scope) check(scope.active, "Task3 scheduler original read expired");
    await this.verifyAnchorFile(config, work, create);
  }
  private async verifyAnchorFile(config: TypedTaskExecutionConfig, work: Task3ScheduledWork, create: boolean) {
    const path = this.anchorPath(config, work.stepId), expected = task3SharedWorkAnchor(this.scheduler.path, work);
    const verify = async () => {
      if (!await present(path)) { check(create, "original shared work anchor missing"); await publish(path, expected); }
      check((await raw(path)).equals(Buffer.from(json(expected))), "original shared work anchor differs");
    };
    if (create) await withMasterStorageGuard(this.authority.root,
      () => withTaskAuthoringWriter(this.authority.root, verify), { createIfMissing: false }); else await verify();
  }
  private async journal(config: TypedTaskExecutionConfig) {
    return Task3WorkflowJournal.open(join(this.authority.root, "runs", config.approvedPlan.requestId, "workflow"), config, false);
  }
  private terminal(config: TypedTaskExecutionConfig, stepId: string, reconciled = false) {
    return Task3WorkflowJournal.readExisting(join(this.authority.root, "runs", config.approvedPlan.requestId, "workflow"), config, async journal => {
      check(journal, "original workflow journal missing");
      const evidence = await (reconciled ? journal.reconciledEvidence(stepId) : journal.terminalEvidence(stepId));
      check(evidence, "signed workflow terminal evidence missing"); return evidence;
    });
  }
  private async readReplayTerminal(config: TypedTaskExecutionConfig, stepId: string, reconciled: boolean, reads: CompletedReads) {
    if (reconciled) return this.terminal(config, stepId, true);
    const id = config.approvedPlan.requestId;
    let pending = reads.get(id);
    if (!pending) {
      pending = Task3WorkflowJournal.readExisting(join(this.authority.root, "runs", id, "workflow"), config, async journal => {
        check(journal, "original workflow journal missing");
        return journal.completedEvidence();
      });
      reads.set(id, pending);
    }
    const evidence = (await pending).get(stepId);
    check(evidence, "signed workflow terminal evidence missing");
    return evidence;
  }

  private async replayTerminal(config: TypedTaskExecutionConfig, stepId: string, reconciled: boolean) {
    const scope = this.currentRead();
    if (!scope) return this.terminal(config, stepId, reconciled);
    const key = config.approvedPlan.requestId + ":" + stepId + ":" + reconciled;
    let entry = scope.terminals.get(key);
    if (!entry) {
      const opening = scope.statusOpening;
      const saved = !reconciled && opening?.id === config.approvedPlan.requestId &&
        opening.registration.config.configSha256 === config.configSha256 ? opening.terminals?.get(stepId) : undefined;
      const value = saved ? Promise.resolve(saved) : this.readReplayTerminal(config, stepId, reconciled, scope.completed);
      scope.pending.add(value);
      entry = { config, stepId, reconciled, value }; scope.terminals.set(key, entry);
    }
    const value = await entry.value; check(scope.active, "Task3 scheduler terminal read expired");
    return workflowFreeze(structuredClone(value));
  }
  private readonly verify: Task3SchedulerStepVerifier = async review => {
    check(norm(review.path) === norm(this.scheduler.path), "shared scheduler verifier path differs");
    const config = await this.original(review.work), scope = this.currentRead();
    // The two replays authenticate every event, but the physical work anchor
    // has one opening per distinct work and a fresh closing read in readScope.
    const workKey = scope ? hash(review.work) : "";
    if (!scope?.works.has(workKey)) {
      await this.anchor(config, review.work, false);
      this.currentRead()?.works.set(workKey, { config, work: workflowFreeze(structuredClone(review.work)) });
    }
    const action = review.event.action;
    if (action.type === "settle" || action.type === "reconcile") {
      if (action.type === "reconcile" && (review.event.key !== "task3-recover-" + review.work.id ||
        review.previous?.status !== "needs_reconciliation" || review.previous.claimKey !== "task3-claim-" + review.work.id)) return false;
      const evidence = await this.replayTerminal(config, review.work.stepId, action.type === "reconcile");
      if (action.type !== "reconcile" && (evidence.outcome.schema === "negi-task3-expired-stop/1" ||
        evidence.outcome.schema === "negi-task3-retained-document/1")) return false;
      return action.evidenceRef === evidence.outputRef && action.actualCostUsd === null &&
        action.outcome === (evidence.outcome.status === "completed" ? "verified" : "failed");
    }
    return true;
  };
  readStatus(id: string, readView: (registration: Task3Registration) => Promise<Task3WorkflowView>, display?: Task3RegistrationDisplay): Promise<Task3WorkflowView> {
    // The indexed host's planner and scheduler have the same storage root.
    // Keep the lease across this one status read, including the independent
    // registration after the scheduler audit, but release before projection.
    return this.track(async () => {
      const { value: status, closing } = await this.authority.withStatusRegistration(id, async original => {
        const registration = workflowFreeze(structuredClone(original));
        const view = await readView(registration), config = registration.config;
        check(view.runId === config.runId && view.configSha256 === config.configSha256, "Task3 status does not match the original registration");
        const terminals = takeTask3StatusTerminals(view, join(this.authority.root, "runs", id, "workflow"), config.configSha256);
        const opening: StatusOpening = { authority: this.authority, id, registration, terminals, available: true };
        try {
          const value = await statusOpenings.run(opening, () => this.checkedStatus(config, view));
          return { value, recheck: opening.recheckRegistration === true };
        } finally { opening.available = false; }
      }, display);
      if (!closing || status.phase !== "awaiting-verification") return status;
      const closed = workflowFreeze({ ...status });
      closedStatusConfigs.set(closed, { authority: this.authority, id, config: workflowFreeze(structuredClone(closing.config)) });
      return closed;
    });
  }
  status(config: TypedTaskExecutionConfig, view: Task3WorkflowView): Promise<Task3WorkflowView> {
    return this.track(() => this.checkedStatus(config, view));
  }
  private async checkedStatus(config: TypedTaskExecutionConfig, view: Task3WorkflowView): Promise<Task3WorkflowView> {
    if (!await this.binding(false)) return view;
    const state = await this.scheduler.readTask3Status(config.approvedPlan.requestId);
    check(state, "shared scheduler configuration missing");
    const entries = state.entries.filter(entry => isTask3ScheduledWork(entry.work) && entry.work.configSha256 === config.configSha256);
    const unresolved = entries.filter(entry => entry.status === "running" || entry.status === "needs_reconciliation");
    if (unresolved.length) {
      if (unresolved.length !== 1) return workflowFreeze({ ...view, phase: "needs-reconciliation" as const,
        recovery: { status: "multiple-claims" as const } });
      const entry = unresolved[0]!;
      const stepId = isTask3ScheduledWork(entry.work) ? entry.work.stepId : null;
      const step = view.steps.find(row => row.id === stepId);
      const recoverySha256 = entry.status === "needs_reconciliation" && step && (view.nativeProgress?.phase === "result-observed" ||
        ["completed", "failed", "interrupted"].includes(step.status)) ? await (await this.journal(config))?.recoveryPreview(step.id) : null;
      const status = recoverySha256 ? "result-ready" : entry.status === "running" ? "shared-claim-open" : "result-unavailable";
      return workflowFreeze({ ...view, phase: "needs-reconciliation" as const, recovery: { status, ...(step ? { stepId: step.id } : {}) },
        ...(recoverySha256 ? { recoverySha256 } : {}) });
    }
    if (entries.some(entry => entry.status === "queued")) return workflowFreeze({ ...view, phase: "waiting-for-capacity" as const });
    return view;
  }
  reconcile(id: string, expectedHash: string, assertWritable: () => void): Promise<void> {
    return this.track(async () => {
      task3PreparationRequestId(id);
      const { config } = await this.authority.readRegistration(id);
      check(await this.binding(false), "original shared scheduler binding unavailable");
      const state = (await this.scheduler.read()).state;
      const unresolved = state?.entries.filter(entry => isTask3ScheduledWork(entry.work) && entry.work.configSha256 === config.configSha256 &&
        (entry.status === "running" || entry.status === "needs_reconciliation")) ?? [];
      const entry = unresolved[0];
      check(unresolved.length === 1 && entry?.status === "needs_reconciliation" && isTask3ScheduledWork(entry.work) &&
        entry.work.requestId === id && entry.claimKey === "task3-claim-" + entry.work.id, "original shared claim is not held for reconciliation");
      const work = entry.work, journal = await this.journal(config);
      check(journal && json(task3ScheduledWork(config, work.stepId)) === json(work), "original native recovery work changed");
      const evidence = await journal.recoverNativeResult(work.stepId, expectedHash, assertWritable);
      assertWritable();
      await this.scheduler.append(task3SchedulerEvent(work, "task3-recover-" + work.id, new Date().toISOString(), {
        type: "reconcile", workId: work.id, outcome: evidence.outcome.status === "completed" ? "verified" : "failed",
        evidenceRef: evidence.outputRef, actualCostUsd: null,
      }));
    });
  }
  acquire(config: TypedTaskExecutionConfig, stepId: string): Promise<Task3WorkflowStepAdmission | null> {
    return this.track(async () => {
      const work = task3ScheduledWork(config, stepId); check(json(await this.original(work)) === json(config), "Task config changed");
      const journal = await this.journal(config), view = journal ? await journal.status() : null;
      check(!view || view.phase === "ready" && view.steps.find(step => step.status === "waiting")?.id === stepId,
        "step already claimed or not next; inspect original result");
      // The host supplies an existing, configured shared ledger. No configure,
      // capacity expansion, alternate ledger or implicit inventory adoption.
      const claimKey = "task3-claim-" + work.id;
      let claim;
      try {
        claim = await trace.measure("task3-capacity-claim", () => this.scheduler.submitAndTryClaimTask3(work, async () => {
          await this.binding(true);
          await this.anchor(config, work, true);
        }));
      } catch (error) { this.failure = error; this.held.add(work.id); throw error; }
      if (!claim) return null;
      this.held.add(work.id); let finished = false;
      const assertClaim = async () => {
        // Indexed replay authenticates the signed registration and work anchor
        // before and after reading the ledger. Match that exact work below.
        const state = await trace.measure("task3-claim-recheck", () => this.scheduler.readRunningTask3(claim));
        const { entry } = state;
        check(state && state.budgetUsd === 0 && state.roleLimits && entry && entry.status === "running" && entry.claimKey === claimKey && json(entry.work) === json(work), "original shared claim changed");
        return workflowFreeze({ schema: "negi-task3-original-shared-claim/1",
          capacity: { maxConcurrent: state.maxConcurrent, budgetUsd: state.budgetUsd, roleLimits: state.roleLimits }, entry });
      };
      const admission: Task3WorkflowStepAdmission = Object.freeze({
        assertRequest: (request: Task3StepRequest) => this.observe(async () => {
          check(!this.closed && !this.failure && !finished && request.configSha256 === config.configSha256 && request.stepId === stepId && request.binding.profile.hash === work.bindingHash &&
            request.policy.hash === work.permissionPolicy.sha256 && norm(request.cwd) === norm(work.checkout), "admitted request differs");
          await assertClaim();
          const path = join(dirname(config.snapshot), "workflow-claim-" + request.claimId + ".json");
          await readTaskArtifactRef(dirname(config.snapshot), path + "#sha256=" + hash(request));
        }),
        finish: () => this.observe(async () => {
          check(!finished, "shared claim already finished"); await assertClaim();
          const evidence = await this.terminal(config, stepId);
          await this.scheduler.append(task3SchedulerEvent(work, "task3-finish-" + work.id, new Date().toISOString(), { type: "settle", workId: work.id,
            outcome: evidence.outcome.status === "completed" ? "verified" : "failed", evidenceRef: evidence.outputRef, actualCostUsd: null }));
          finished = true; this.held.delete(work.id);
        }),
        unknown: () => this.observe(async () => {
          if (finished) return;
          this.failure ??= Error("Task3 shared step result or cleanup unconfirmed");
          const entry = (await this.scheduler.read()).state?.entries.find(row => row.work.id === work.id);
          if (entry?.status === "running" && entry.claimKey === claimKey)
            await this.scheduler.append(task3SchedulerEvent(work, "task3-unknown-" + work.id, new Date().toISOString(),
              { type: "unknown", workId: work.id, reason: "Original workflow result or cleanup requires reconciliation; do not resend." }));
        }),
      });
      originalAdmissions.set(admission, { config: workflowFreeze(config), stepId, invalid: false,
        claimEvidence: (request, inspect) => this.observe(async () => {
          const requestSha256 = hash(request);
          const assertRequestScope = () => check(!this.closed && !this.failure && !finished &&
            request.configSha256 === config.configSha256 && request.stepId === stepId && request.binding.profile.hash === work.bindingHash &&
            request.policy.hash === work.permissionPolicy.sha256 && norm(request.cwd) === norm(work.checkout) && hash(request) === requestSha256,
            "admitted request differs");
          const path = join(dirname(config.snapshot), "workflow-claim-" + request.claimId + ".json"), reference = path + "#sha256=" + requestSha256;
          assertRequestScope(); await readTaskArtifactRef(dirname(config.snapshot), reference);
          if (inspect) { assertRequestScope(); await inspect(); assertRequestScope(); }
          // Read the live slot after local inspection. The indexed read checks
          // the signed registration and anchor on both sides of ledger replay.
          const evidence = await assertClaim();
          await readTaskArtifactRef(dirname(config.snapshot), reference); assertRequestScope();
          return evidence;
        }),
        refresh: async request => {
          check(!this.closed && !this.failure && !finished, "shared admission no longer active");
          await admission.assertRequest(request);
          check(!this.closed && !this.failure && !finished, "shared admission changed during read");
        } });
      return admission;
    });
  }
  async close() {
    check(!originalReads.getStore(), "Task3 close requires a fresh boundary outside scheduler read scope");
    this.closed = true; await Promise.allSettled([...this.pending]);
    check(!this.failure && this.held.size === 0, "unresolved shared Task3 claim prevents clean close");
  }
}

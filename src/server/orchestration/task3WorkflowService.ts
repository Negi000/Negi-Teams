// The trusted adapter enforces the approved worktree, account, tool policy and
// native process lifecycle. A reader may open the same signed history.
import { join, resolve } from "node:path";
import type { Task3ExecutionAuthority, Task3RegistrationDisplay } from "./task3ExecutionAuthority.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { parseTypedTaskExecutionConfig, type TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { Task3WorkflowJournal, liveTask3NativeProgress, revokeTask3PendingStep, type Task3PendingStep, type Task3WorkflowView } from "./task3WorkflowJournal.ts";
import { task3StepIdentity, task3WorkflowOrder, workflowCheck as check, workflowFreeze, type Task3StepRequest } from "./task3Workflow.ts";
import type { Task3Registration, Task3WorkflowAdmission, Task3WorkflowDispatch } from "./task3WorkflowAdmission.ts";
import type { Task3CommandOutput } from "./task3NativeTurn.ts";
import { task3LiveStage, type Task3LiveStage } from "./task3LiveStage.ts";

export interface Task3WorkflowRuntime {
  /** Must reject every unsupported role, profile, parameter and policy before
   * any claim. Local validation only: no process allocation or provider RPC.
   * This callback is a host factory, never a browser/model choice. */
  assertSupported(config: TypedTaskExecutionConfig): Promise<void>;
  execute(request: Task3StepRequest, signal: AbortSignal, dispatch: Task3WorkflowDispatch): Promise<unknown>;
  /** Ask only the current acknowledged native turn to stop. */
  requestInterrupt?(): boolean;
  liveCommandOutput?(): (Task3CommandOutput & { stepId: string }) | null;
  liveStage?(): Task3LiveStage | null;
  /** Called only after the original journal authenticated a known terminal,
   * before shared capacity is released. Retain worktree/account ownership
   * through startup-failure authentication as well as ordinary completion. */
  afterTerminal?(request: Task3StepRequest): Promise<void>;
  /** Stop and drain owned processes/transports; reject uncertain cleanup. */
  close(): Promise<void>;
}
const norm = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
export class Task3WorkflowService {
  private closed = false;
  private closing: Promise<void> | null = null;
  // In-flight Promise settlement is not provider/native termination. Keep a
  // separate poison fence after any ambiguous claim/dispatch/publication.
  private unresolvedId: string | null = null;
  private dispatching: Task3PendingStep | null = null;
  private stopRequested = false;
  private pauseRequested = false;
  // Do not abort a claimed step. Its admission and signed result must settle first.
  requestPause() { this.pauseRequested = true; }
  private stage: Task3LiveStage | null = null;
  private current: { id: string; promise: Promise<Task3WorkflowView>; stop: AbortController } | null = null;
  private readonly journals = new Map<string, Task3WorkflowJournal>();
  private readonly readings = new Set<Promise<unknown>>();
  constructor(private readonly authority: Task3ExecutionAuthority, private readonly runtime: Task3WorkflowRuntime | null,
    private readonly assertWritable: () => void, private readonly admission?: Task3WorkflowAdmission) {}
  private writable() { check(!this.closed, "runner closed"); this.assertWritable(); }
  private registeredConfig(id: string, registration: Task3Registration) {
    const config = parseTypedTaskExecutionConfig(registration.config);
    check(registration.registered && registration.humanConfirmed && registration.dispatchHeld && !registration.executionStarted &&
      config.approvedPlan.requestId === id && norm(config.schedulerPath) === norm(join(this.authority.root, "scheduler3.jsonl")) &&
      norm(config.snapshot) === norm(join(this.authority.root, "runs", id, "contract.json")), "registered execution namespace differs");
    return config;
  }
  private async journal(config: TypedTaskExecutionConfig, create: boolean) {
    const prior = this.journals.get(config.configSha256); if (prior) return prior;
    const journal = await Task3WorkflowJournal.open(join(this.authority.root, "runs", config.approvedPlan.requestId, "workflow"), config, create);
    if (journal) this.journals.set(config.configSha256, journal); return journal;
  }
  private untouched(config: TypedTaskExecutionConfig): Task3WorkflowView {
    return workflowFreeze({ runId: config.runId, configSha256: config.configSha256, phase: "ready" as const,
      steps: task3WorkflowOrder(config).map(step => ({ id: step.id, status: "waiting" as const, claimId: task3StepIdentity(config, step.id, "claim") })),
      executionAccepted: false as const, verificationAccepted: false as const, humanAccepted: false as const });
  }
  nativeProgress() { return this.dispatching ? liveTask3NativeProgress(this.dispatching) : undefined; }
  liveCommandOutput() { return this.dispatching ? this.runtime?.liveCommandOutput?.() ?? null : null; }
  liveStage() {
    if (!this.current) return null;
    return (this.dispatching ? this.runtime?.liveStage?.() : null) ?? this.stage;
  }
  /** Reading a registration/status never creates a journal or invokes a runtime. */
  status(id: string): Promise<Task3WorkflowView> {
    return this.statusWithJournal(id, view => view);
  }
  statusWithJournal<T>(id: string, project: (view: Task3WorkflowView, journal: Task3WorkflowJournal | null) => T | Promise<T>,
    display?: Task3RegistrationDisplay): Promise<T> {
    check(!this.closed, "runner closed"); task3PreparationRequestId(id);
    let journal: Task3WorkflowJournal | null = null;
    const readView = async (registration: Task3Registration) => {
      const config = this.registeredConfig(id, registration);
      const cached = this.journals.get(config.configSha256);
      if (cached) { journal = cached; return cached.status(); }
      const result = await Task3WorkflowJournal.readExisting(join(this.authority.root, "runs", id, "workflow"), config,
        async opened => ({ opened, view: opened ? await opened.status() : this.untouched(config) }));
      journal = result.opened;
      if (journal && !this.journals.has(config.configSha256)) this.journals.set(config.configSha256, journal);
      return result.view;
    };
    const reading = (async () => {
      const view = await (this.admission ? this.admission.readStatus(id, readView, display) : readView(await this.authority.readRegistration(id)));
      return project(view, journal);
    })();
    this.readings.add(reading);
    void reading.then(() => this.readings.delete(reading), () => this.readings.delete(reading)); return reading;
  }
  /** One explicit host start traverses the exact approved dependency graph.
   * Same-ID calls share the existing job; retained claims only return status.
   * Production hosts must supply the shared admission participant as well as
   * an independently verified native runtime. */
  run(id: string,singleStep=false): Promise<Task3WorkflowView> {
    this.writable(); check(this.runtime, "workflow runtime unavailable"); task3PreparationRequestId(id);
    if (this.current) { check(this.current.id === id, "another workflow owns this runner"); return this.current.promise; }
    if (this.unresolvedId) {
      check(this.unresolvedId === id, "unresolved workflow owns this runtime; reconcile and close before new work");
      return this.status(id);
    }
    const stop = new AbortController();
    const promise = this.execute(id, stop.signal,singleStep);
    this.current = { id, promise, stop };
    void promise.then(() => { if (this.current?.promise === promise) this.current = null; },
      () => { if (this.current?.promise === promise) this.current = null; });
    return promise;
  }
  private async execute(id: string, signal: AbortSignal,singleStep:boolean): Promise<Task3WorkflowView> {
    const runtime = this.runtime;
    check(runtime, "workflow runtime unavailable");
    // Even opening/replaying storage can lose a native acquire/release ACK.
    // A failed read must not release this runtime for a different workflow.
    this.stage = task3LiveStage("checking-registration");
    this.unresolvedId = id;
    const config = this.registeredConfig(id, await this.authority.readRegistration(id)); this.writable();
    const existing = await this.journal(config, false);
    if (existing) {
      const view = await existing.status(), retained = this.admission ? await this.admission.status(config, view) : view;
      if (retained.phase !== "ready" && retained.phase !== "waiting-for-capacity") {
        if (retained.phase !== "needs-reconciliation") this.unresolvedId = null;
        return retained;
      }
    }
    this.unresolvedId = null;
    this.stage = task3LiveStage("checking-runtime");
    await runtime.assertSupported(config); this.writable();
    this.unresolvedId = id;
    const journal = await this.journal(config, true); check(journal, "journal unavailable"); this.writable();
    for (let index = 0; index < config.assignment.workflow.steps.length; index++) {
      this.writable(); check(!signal.aborted, "workflow stopped");
      this.unresolvedId = id;
      const before = await journal.status(), next = before.steps.find(step => step.status === "waiting");
      if (this.pauseRequested && before.phase === "ready") {
        this.unresolvedId = null;
        return before;
      }
      if (before.phase !== "ready" || !next || this.stopRequested) return before;
      this.stage = task3LiveStage("checking-capacity", next.id);
      const admitted = this.admission ? await this.admission.acquire(config, next.id) : undefined;
      if (admitted === null) {
        this.unresolvedId = null;
        return workflowFreeze({ ...before, phase: "waiting-for-capacity" as const });
      }
      try {
        this.stage = task3LiveStage("checking-step", next.id);
        const lease = await journal.claim();
        check(lease || !admitted, "admitted step claim unavailable; reconcile original slot");
        if (!lease) {
          const retained = await journal.status(); if (retained.phase !== "needs-reconciliation") this.unresolvedId = null;
          return retained;
        }
        // Native storage release and original registration revalidation both
        // precede the runtime call. A failure leaves the same unknown claim.
        check(json(this.registeredConfig(id, await this.authority.readRegistration(id))) === json(config), "registration changed before dispatch");
        if (admitted) await admitted.assertRequest(lease.request);
        this.writable(); check(!signal.aborted, "workflow stopped before dispatch");
        this.dispatching = lease.pending;
        let result: unknown = undefined, preTurnView: Task3WorkflowView | null = null;
        try { result = await runtime.execute(lease.request, signal, Object.freeze({ pending: lease.pending, admission: admitted })); }
        catch (error) {
          try { preTurnView = await lease.failBeforeTurn(error); }
          catch { throw error; }
        }
        finally { revokeTask3PendingStep(lease.pending); if (this.dispatching === lease.pending) this.dispatching = null; }
        this.stage = task3LiveStage("settling-step", next.id);
        const view = preTurnView ?? await lease.finish(result);
        await runtime.afterTerminal?.(lease.request);
        if (admitted) await admitted.finish();
        this.unresolvedId = null;
        if (singleStep || view.phase !== "ready" || this.pauseRequested || this.stopRequested || signal.aborted || this.closed) return view;
      } catch (error) {
        if (admitted) await admitted.unknown();
        throw error;
      }
    }
    return journal.status();
  }
  requestStop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    try { if (this.runtime?.requestInterrupt?.()) return; }
    catch { /* An unavailable interrupt falls back to draining the owned process. */ }
    void this.close().catch(() => {});
  }
  /** Abort is a request, not proof of provider/native termination. An unresolved
   * claim prevents clean close; the adapter's stop/observation is still required. */
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true; const current = this.current; current?.stop.abort();
    if (this.dispatching) revokeTask3PendingStep(this.dispatching);
    this.closing = (async () => {
      // A synchronous adapter throw must still drain the job and status reads.
      const settled = await Promise.allSettled([Promise.resolve().then(() => this.runtime?.close()), ...(current ? [current.promise] : []), ...this.readings]);
      const admissionClosed = await Promise.allSettled([Promise.resolve().then(() => this.admission?.close())]);
      if (settled[0]!.status === "rejected") throw settled[0]!.reason;
      if (admissionClosed[0]!.status === "rejected") throw admissionClosed[0]!.reason;
      if (this.runtime) for (const journal of this.journals.values()) {
        journal.assertHealthy(); check((await journal.status()).phase !== "needs-reconciliation", "unresolved step prevents clean close");
      }
    })(); return this.closing;
  }
}

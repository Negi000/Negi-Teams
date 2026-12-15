// Production composition of the existing original worktree, shared admission,
// selected account and native session. No alternate executable/RPC/test seam.
import { dirname } from "node:path";
import { TASK3_RUNTIME_PROFILE, verifyTask3RuntimePackage } from "../master/task3RuntimePackage.ts";
import { readManagedAccountEnrollment } from "./codexAccountEnrollment.ts";
import { readManagedSubscriptionTaskAccount, type ManagedSubscriptionTaskAccount } from "./codexSubscription.ts";
import { assertTask3NativeConfiguration } from "./task3NativePolicy.ts";
import { readOriginalTask3PendingStep } from "./task3WorkflowJournal.ts";
import { workflowCheck as check, type Task3StepOutcome, type Task3StepRequest } from "./task3Workflow.ts";
import { canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import type { Task3WorkflowDispatch } from "./task3WorkflowAdmission.ts";
import type { Task3WorkflowRuntime } from "./task3WorkflowService.ts";
import { task3LiveStage, type Task3LiveStage } from "./task3LiveStage.ts";
import { Task3WorktreeAuthority, claimPreparedTask3Worktree, releasePreparedTask3WorktreeClaim,
  type PreparedTask3WorktreeClaim } from "./task3WorktreeAuthority.ts";
import { assertSelectedSourceCheckoutDisjoint } from "./selectedAccountSource.ts";
import { assertProtectedAccountCheckoutDisjoint } from "./protectedAccountReference.ts";
import { issueTask3RuntimeLaunchContext, launchTask3NativeRuntime, closeTask3RuntimeLaunchContext,
  Task3NativeLaunchError, inspectTask3NativeLaunchFailure, type Task3RuntimeLaunchContext, type Task3NativeRuntime } from "./task3RuntimeLaunch.ts";

type Account = Awaited<ReturnType<typeof readManagedAccountEnrollment>>;
type Active = { request: Task3StepRequest; abort: AbortController; context: Task3RuntimeLaunchContext | null;
  claim: PreparedTask3WorktreeClaim | null; native: Task3NativeRuntime | null; nativeAttempted: boolean;
  job: Promise<Task3StepOutcome> | null; finished: boolean; error: unknown; stage: Task3LiveStage };

/** The outer host retains its managed-account operation for the whole workflow,
 * including journal publication and this participant's afterTerminal hook. */
export class Task3NativeWorkflowRuntime implements Task3WorkflowRuntime {
  private closed = false;
  private closing: Promise<void> | null = null;
  private current: Active | null = null;
  private lastProviderError: ReturnType<Task3NativeRuntime["inspect"]>["providerError"] = null;
  private lastSamplingTrace: ReturnType<Task3NativeRuntime["inspect"]>["samplingTrace"] = Object.freeze([]);
  private readonly accounts = new Map<string, { config: string; account: Account }>();
  private readonly attempted = new Set<string>();
  constructor(private readonly worktrees: Task3WorktreeAuthority,
    private readonly selected: ManagedSubscriptionTaskAccount) {}
  providerErrorDiagnostic() { return this.lastProviderError; }
  samplingTraceDiagnostic() { return this.lastSamplingTrace; }
  private open() { check(!this.closed, "native workflow runtime closed"); return readManagedSubscriptionTaskAccount(this.selected); }
  async assertSupported(config: TypedTaskExecutionConfig) {
    this.open(); const profiles = assertTask3NativeConfiguration(config);
    check(TASK3_RUNTIME_PROFILE.modelTurnsEnabled, "native Task3 model execution is held");
    await verifyTask3RuntimePackage(); this.open();
    const account = await readManagedAccountEnrollment(this.open().enrollment); this.open();
    check(profiles.every(profile => profile.accountRef === account.source.accountRef),
      "native workflow account differs from approved roles");
    // The /3 pool is lazy. Protect the existing setup root before creating a
    // checkout; issueTask3RuntimeLaunchContext checks the full physical leaf.
    const setupRoot = dirname(dirname(config.checkout));
    await assertProtectedAccountCheckoutDisjoint(account.authority, setupRoot); this.open();
    await assertSelectedSourceCheckoutDisjoint(account.source, setupRoot); this.open();
    this.accounts.set(config.configSha256, { config: json(config), account });
  }
  execute(request: Task3StepRequest, signal: AbortSignal, dispatch: Task3WorkflowDispatch): Promise<Task3StepOutcome> {
    const selectedScope = this.open();
    check(!this.current && !this.attempted.has(request.claimId) && signal instanceof AbortSignal && !signal.aborted,
      "native workflow step already attempted or stopped");
    const original = readOriginalTask3PendingStep(dispatch.pending), selected = this.accounts.get(request.configSha256);
    check(dispatch.admission && selected && selected.config === json(original.config) && json(request) === json(original.request),
      "native workflow original configuration or shared admission missing");
    this.attempted.add(request.claimId);
    this.lastProviderError = null;
    this.lastSamplingTrace = Object.freeze([]);
    const active: Active = { request, abort: new AbortController(), context: null, claim: null, native: null,
      nativeAttempted: false, job: null, finished: false, error: null, stage: task3LiveStage("checking-step", request.stepId) };
    this.current = active;
    const signalForStep = AbortSignal.any([signal, active.abort.signal, selectedScope.signal]);
    active.job = this.perform(active, original.config, selected.account, signalForStep, dispatch);
    return active.job;
  }
  private async perform(active: Active, config: TypedTaskExecutionConfig, account: Account,
    signal: AbortSignal, dispatch: Task3WorkflowDispatch): Promise<Task3StepOutcome> {
    const live = () => { this.open(); check(this.current === active && !signal.aborted, "native workflow step stopped"); };
    const revoke = () => { if (active.context) closeTask3RuntimeLaunchContext(active.context); };
    signal.addEventListener("abort", revoke, { once: true });
    try {
      await account.authority.assertUnchanged(); await account.source.assertUnchanged(); live();
      active.stage = task3LiveStage("preparing-worktree", active.request.stepId);
      const worktree = await this.worktrees.prepare(config.approvedPlan.requestId); live();
      active.claim = claimPreparedTask3Worktree(worktree);
      active.stage = task3LiveStage("checking-launch", active.request.stepId);
      active.context = await issueTask3RuntimeLaunchContext({ pending: dispatch.pending, admission: dispatch.admission!,
        worktree, claim: active.claim, source: account.source, authority: account.authority }); live();
      active.nativeAttempted = true;
      active.stage = task3LiveStage("starting-process", active.request.stepId);
      active.native = await launchTask3NativeRuntime(active.context); live();
      active.stage = task3LiveStage("connecting-model", active.request.stepId);
      return await active.native.execute(signal);
    } catch (error) {
      active.error = error;
      if (active.native) { try { await active.native.stop(); } catch { /* close retains unconfirmed termination */ } }
      if (active.context) closeTask3RuntimeLaunchContext(active.context);
      throw error;
    }
    finally {
      signal.removeEventListener("abort", revoke);
      if (active.native) {
        const { providerError, samplingTrace } = active.native.inspect();
        this.lastProviderError = providerError;
        this.lastSamplingTrace = samplingTrace;
      }
      active.finished = true;
    }
  }
  async afterTerminal(request: Task3StepRequest) {
    const active = this.current;
    check(active && active.request === request && active.finished && active.claim && active.context,
      "native workflow terminal differs from original step");
    // Do not release in perform.finally: failBeforeTurn still authenticates
    // these original capabilities after execute has thrown.
    closeTask3RuntimeLaunchContext(active.context);
    releasePreparedTask3WorktreeClaim(active.claim);
    this.current = null;
  }
  requestInterrupt() { return this.current?.native?.requestInterrupt() ?? false; }
  liveStage() { return this.current?.stage ?? null; }
  liveCommandOutput() {
    const active = this.current;
    if (!active || active.finished) return null;
    const output = active.native?.liveCommandOutput();
    return output ? { stepId: active.request.stepId, ...output } : null;
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    const active = this.current;
    active?.abort.abort();
    if (active?.context) closeTask3RuntimeLaunchContext(active.context);
    this.closing = (async () => {
      await active?.job?.catch(() => {});
      if (active?.context) closeTask3RuntimeLaunchContext(active.context);
      if (active?.native) await active.native.stop();
      else if (active?.nativeAttempted) {
        check(active.error instanceof Task3NativeLaunchError && inspectTask3NativeLaunchFailure(active.error).terminationConfirmed,
          "native workflow termination unconfirmed; preserve original claim");
      }
      // Unknown claims remain fenced. Only authenticated afterTerminal releases
      // the worktree; the caller closes its worktree authority after service.close.
    })(); return this.closing;
  }
}

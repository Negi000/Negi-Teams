import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

const phases = ["authority-load", "authority-history", "authority-stage-before", "authority-planner", "authority-stage-after",
  "admission", "admission-before", "admission-operation", "admission-after", "runner-prepare", "runner-claim",
  "runner-sign", "runner-append", "runner-owner", "runner-launch", "runner-provider-preparation", "runner-initialize", "runner-account", "runner-models",
  "runner-thread-start", "runner-turn-start", "runner-wait", "runner-wait-operations", "runner-stop",
  "runner-capture-before", "runner-verification", "runner-capture-after", "runner-publish-result", "runner-finish",
  "task3-stage-batch", "task3-registration-read", "task3-capacity-read", "task3-capacity-submit", "task3-capacity-claim", "task3-claim-recheck",
  "task3-launch-refresh", "task3-launch-pending", "task3-launch-admission", "task3-launch-worktree", "task3-launch-account", "task3-native-renew",
  "task3-native-initialize-rpc", "task3-native-account-identity-rpc", "task3-native-root-probe",
  "task3-native-admission-challenge-rpc", "task3-native-admission-accept-rpc", "task3-native-thread-rpc", "task3-native-turn-rpc", "task3-native-interrupt-rpc",
  "snapshot", "snapshot-request", "snapshot-markers", "snapshot-task-read", "snapshot-scheduler-initial", "snapshot-owner",
  "snapshot-review-sync", "snapshot-review-replay", "snapshot-scheduler-final", "snapshot-review-snapshot", "snapshot-registration",
  "planner-proof-store", "planner-receipt", "planner-binding", "planner-final-binding", "planner-historical-authenticate",
  "planner-conversation-source", "planner-pinned-artifact-reread",
  "correction-adopt", "correction-adopt-reconcile", "correction-adoption-data", "correction-adoption-commit",
  "correction-adoption-human", "correction-adoption-publication", "revision-publish", "revision-prepared", "revision-human",
  "revision-commit-lookup", "revision-current-candidate", "revision-candidate-read", "revision-current-check",
  "revision-adoption-receipt", "revision-journal-publish", "revision-verification-receipt", "revision-commit-receipt",
  "revision-replay", "revision-recover", "revision-read-committed", "revision-review-registration"] as const;
export type TaskExecutionPhase = typeof phases[number];
let nextStream = 0;

/** Host-owned, default-off diagnostics. Only fixed phases, local span numbers
 * and durations are emitted; no Task/model/account/path/content/error values.
 * Nested spans overlap. Diagnostic failures never retry or change an operation. */
export class TaskExecutionTrace {
  private readonly origin: number | null;
  private readonly stream: number | null;
  private nextSpan = 0;
  private readonly current = new AsyncLocalStorage<number>();
  constructor(private readonly enabled: boolean = process.env.NEGI_TASK_EXECUTION_TRACE === "1",
    private readonly line: (value: string) => unknown = value => console.error(value),
    private readonly clock: () => number = () => performance.now()) {
    this.origin = enabled ? this.now() : null;
    this.stream = enabled ? ++nextStream : null;
  }
  private now() {
    try { const value = this.clock(); return Number.isFinite(value) ? value : null; }
    catch { return null; }
  }
  private difference(end: number | null, start: number | null) {
    return end === null || start === null ? null : Math.round(Math.max(0, end - start) * 1000) / 1000;
  }
  private emit(phase: TaskExecutionPhase, event: "start" | "finish", span: number, parent: number | null,
    started: number | null, outcome?: "returned" | "threw") {
    if (!this.enabled || !phases.includes(phase)) return;
    const at = this.now();
    try {
      const pending = this.line(JSON.stringify({ schema: "negi-task-execution-trace/1", stream: this.stream, phase, event, span, parent,
        elapsedMs: this.difference(at, this.origin),
        ...(event === "finish" ? { durationMs: this.difference(at, started), outcome } : {}) }));
      void Promise.resolve(pending).catch(() => { /* A failing async sink is detached from execution. */ });
    } catch { /* Diagnostics cannot alter authority or trigger a resend. */ }
  }
  async measure<T>(phase: TaskExecutionPhase, operation: () => Promise<T>): Promise<T> {
    if (!this.enabled) return operation();
    const span = ++this.nextSpan, parent = this.current.getStore() ?? null, started = this.now();
    this.emit(phase, "start", span, parent, started);
    let outcome: "returned" | "threw" = "threw";
    try { const result = await this.current.run(span, operation); outcome = "returned"; return result; }
    finally { this.emit(phase, "finish", span, parent, started, outcome); }
  }
}

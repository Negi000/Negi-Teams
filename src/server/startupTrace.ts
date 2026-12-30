import { performance } from "node:perf_hooks";

const phases = ["module-ready", "host-lease", "setup-open", "configuration-open", "configuration-current", "configuration-startup",
  "storage-registration", "legacy-storage-admission", "indexed-storage-admission", "versioned-open", "versioned-current",
  "versioned-runtime-audit", "versioned-storage-admission", "versioned-reviews-open", "versioned-proofs-open",
  "reviews-open", "tasks-open", "tasks-runtime-audit", "tasks-capacity-init", "tasks-recovery", "reviews-connect", "authoring-open", "integration-review-open", "knowledge-open",
  "integration-execution-open", "task3-authoring-open", "result-recovery", "backend-settings", "custom-roles", "dev-channel-settings",
  "supervisor-settings", "viewer-restore", "intake-listening", "progress-listening", "recovery-import", "application-import", "http-listening", "master-admission", "master-provider-ready",
  "master-results-display", "execution-ready", "master-idle-audit", "master-storage-before-launch",
  "master-resident-initial", "master-storage-after-launch", "master-client-initialize", "master-model-catalog",
  "master-storage-before-thread", "master-resident-fresh", "master-thread-start", "master-thread-resume",
  "master-resident-after-resume", "master-storage-after-thread"] as const;
export type StartupPhase = typeof phases[number];

/** Host-owned diagnostics only. No inputs, paths, errors, identities or model
 * settings are serialized. A broken diagnostic sink must not retry an operation
 * or change its result. Nested spans overlap; durations must not be summed. */
export class StartupTrace {
  private readonly origin: number | null;
  private nextSpan = 0;
  // Keep only the innermost known phase, without retaining exceptions or reading their properties.
  private readonly failures = new WeakMap<object, StartupPhase>();
  failurePhase(error: unknown) {
    return error && typeof error === "object" ? this.failures.get(error) : undefined;
  }
  constructor(private readonly enabled: boolean, private readonly line: (value: string) => void = value => console.error(value),
    private readonly clock: () => number = () => performance.now()) {
    this.origin = this.enabled ? this.now() : null;
  }
  private now() {
    try { const value = this.clock(); return Number.isFinite(value) ? value : null; }
    catch { return null; }
  }
  private difference(end: number | null, start: number | null) {
    return end === null || start === null ? null : Math.round(Math.max(0, end - start) * 1000) / 1000;
  }
  private emit(phase: StartupPhase, event: "start" | "finish" | "point", span: number | null,
    started: number | null = null, outcome?: "returned" | "threw") {
    if (!this.enabled || !phases.includes(phase)) return;
    const at = this.now();
    try {
      this.line(JSON.stringify({ schema: "negi-startup-trace/1", phase, event, span,
        elapsedMs: this.difference(at, this.origin),
        // Static imports finish before this trace exists. Keep the process
        // clock on the first point so a launcher can time that part separately.
        ...(phase === "module-ready" && event === "point" ? { processMs: this.difference(at, 0) } : {}),
        ...(event === "finish" ? { durationMs: this.difference(at, started), outcome } : {}) }));
    } catch { /* Diagnostic failure cannot acquire authority or change startup. */ }
  }
  point(phase: StartupPhase) { this.emit(phase, "point", null); }
  async measure<T>(phase: StartupPhase, operation: () => Promise<T>): Promise<T> {
    const span = ++this.nextSpan, started = this.enabled ? this.now() : null;
    this.emit(phase, "start", span);
    let outcome: "returned" | "threw" = "threw";
    try { const result = await operation(); outcome = "returned"; return result; }
    catch (error) {
      if (error && typeof error === "object" && phases.includes(phase) && !this.failures.has(error))
        this.failures.set(error, phase);
      throw error;
    } finally { this.emit(phase, "finish", span, started, outcome); }
  }
}

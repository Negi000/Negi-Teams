/** Host handoff data only; "invoked" does not prove a Task/model was executed. */
export type ExecutionScheduleOutcome = "invoked" | "held";
export type ExecutionScheduling = (operation: () => void) => void | Promise<ExecutionScheduleOutcome>;
export const EXECUTION_SCHEDULING_HELD_NOTE = "担当設定の解放を確認できないため、開始を保留しています。アプリを再起動して保存済みの要求を確認してください。";

/** Sticky for this host lifetime. Never retries a callback or repairs a lease. */
export class ExecutionSchedulingGate {
  private blocked = false;
  private sink: ExecutionScheduling = operation => operation();
  constructor(private readonly onHeld: () => void = () => {}) {}
  get held(): boolean { return this.blocked; }
  bind(sink: ExecutionScheduling): void {
    if (typeof sink !== "function") throw Error("execution scheduling sink invalid");
    this.sink = sink;
  }
  hold(): void {
    if (this.blocked) return; this.blocked = true;
    try { this.onHeld(); } catch { /* A projection cannot change the scheduling outcome. */ }
  }
  schedule(operation: () => void): ReturnType<ExecutionScheduling> {
    if (this.blocked) return Promise.resolve("held");
    try {
      const result = this.sink(operation);
      if (result === undefined) return;
      return Promise.resolve(result).then(outcome => {
        if (outcome === "invoked") return outcome;
        this.hold(); return "held";
      }, () => { this.hold(); return "held"; });
    } catch { this.hold(); return Promise.resolve("held"); }
  }
}

const phases = [
  "turn-entered", "client-bound", "sampling-entered", "policy-accepted", "request-owned",
  "https-attempt", "https-opened", "https-failed", "first-event", "stream-completed",
] as const;
type Phase = typeof phases[number];

/** Diagnostic only. The trace cannot authorize execution or establish a delivered request. */
export class Task3NativeSamplingTrace {
  private bytes = 0;
  private pending = "";
  private readonly phases: Phase[] = [];

  observe(chunk: Buffer): boolean {
    this.bytes += chunk.length;
    if (this.bytes > 65_536) {
      this.pending = "";
      return false;
    }
    if (this.phases.length === 32) return true;
    const lines = (this.pending + chunk.toString("utf8")).split("\n");
    this.pending = lines.pop() ?? "";
    for (const line of lines) {
      const marker = line.endsWith("\r") ? line.slice(0, -1) : line;
      const phase = phases.find(value => marker === `NEGI_TASK3_PHASE ${value}`);
      if (phase) this.phases.push(phase);
      if (this.phases.length === 32) {
        this.pending = "";
        break;
      }
    }
    return true;
  }

  snapshot(): readonly Phase[] {
    return Object.freeze([...this.phases]);
  }
}

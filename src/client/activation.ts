import { readHostActivation, type HostActivationDisplay } from "../shared/hostActivation.ts";

/** One reader for the whole workspace; no audit, permission cache or POST retry. */
export class HostActivationMonitor {
  private connected = false;
  private generation = 0;
  private request: AbortController | null = null;
  private timer: number | null = null;
  constructor(private readonly changed: (phase: HostActivationDisplay) => void) {
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void this.refresh(true); });
  }
  connect(): void {
    this.disconnect();
    this.connected = true;
    void this.refresh();
  }
  disconnect(): void {
    this.connected = false;
    this.generation++;
    this.request?.abort(); this.request = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.changed("checking");
  }
  async refresh(recheck = false): Promise<void> {
    if (!this.connected || document.hidden) return;
    // Explicit rechecks clear the displayed observation. Background polling
    // preserves typing focus; the server still admits every action afresh.
    if (recheck) this.changed("checking");
    if (this.request) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const generation = this.generation, request = new AbortController();
    this.request = request;
    const timeout = window.setTimeout(() => request.abort(), 5_000);
    try {
      const response = await fetch("/api/storage/activation", { credentials: "same-origin", cache: "no-store", signal: request.signal });
      if (!response.ok) throw Error("Activation unavailable");
      const observation = readHostActivation(await response.json());
      if (this.connected && generation === this.generation) this.changed(observation.phase);
    } catch {
      if (this.connected && generation === this.generation) this.changed("read_error");
    } finally {
      clearTimeout(timeout);
      if (this.request === request) this.request = null;
      if (this.connected && generation === this.generation) this.timer = window.setTimeout(() => {
        this.timer = null;
        if (document.hidden) return;
        void this.refresh();
      }, 5_000);
    }
  }
}

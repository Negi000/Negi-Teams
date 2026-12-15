// Data validation only. This scope cannot issue a Task, account admission or
// native connection. Its private owner supplies identities only after the
// existing client codec has validated the corresponding RPC response.
import { isProviderSafetyMethod, parseProviderSafetyNotice } from "./providerTurnSafety.ts";
import { isProviderHookMethod, parseProviderHookNotice } from "./providerHookNotices.ts";
type Notice = Readonly<{ method: string; params: unknown }>;
const threadMethods = new Set(["thread/started", "thread/status/changed", "warning"]);
const privateMethods = new Set(["rawResponseItem/completed", "rawResponse/completed"]);
const turnMethods = new Set(["turn/started", "turn/completed", "item/started", "item/completed",
  "thread/tokenUsage/updated", "item/agentMessage/delta", "item/plan/delta", "item/commandExecution/outputDelta",
  "item/reasoning/summaryTextDelta", "item/reasoning/summaryPartAdded", "item/reasoning/textDelta",
  "item/commandExecution/terminalInteraction", "item/fileChange/patchUpdated", "turn/diff/updated", "turn/plan/updated", "error",
  "model/verification", "model/safetyBuffering/updated", "hook/started", "hook/completed"]);
function data(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Task provider notification object required");
  return value as Record<string, unknown>;
}
function token(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 200 || /[\0\r\n]/.test(value)) throw Error("Task provider notification identity invalid");
  return value;
}

/** Fixed v24 global warning data only; never a thread, account or Task identity. */
export function isGlobalTaskProviderWarning(method: string, params: unknown): boolean {
  if (method !== "warning" || !params || typeof params !== "object" || Array.isArray(params)) return false;
  const value = params as Record<string, unknown>;
  return value.threadId === null && typeof value.message === "string";
}

export class TaskProviderNotificationScope {
  #threadId: string | null = null;
  #turnId: string | null = null;
  #threadAttempted = false;
  #turnAttempted = false;
  #pending: "thread" | "turn" | null = null;
  #queue: Notice[] = [];
  #queueBytes = 0;
  #invalid = false;

  private fail(): never {
    this.#invalid = true; this.#queue = []; this.#queueBytes = 0;
    throw Error("Task provider notification scope invalidated");
  }
  beginThread(): void {
    if (this.#invalid || this.#threadAttempted || this.#pending) this.fail();
    this.#threadAttempted = true; this.#pending = "thread";
  }
  beginTurn(): void {
    if (this.#invalid || !this.#threadId || this.#turnAttempted || this.#pending) this.fail();
    this.#turnAttempted = true; this.#pending = "turn";
  }
  acceptThread(threadId: string): readonly Notice[] {
    if (this.#invalid || this.#pending !== "thread") this.fail();
    try { this.#threadId = token(threadId); } catch { this.fail(); }
    this.#pending = null; return this.drain();
  }
  acceptTurn(turnId: string): readonly Notice[] {
    if (this.#invalid || this.#pending !== "turn") this.fail();
    try { this.#turnId = token(turnId); } catch { this.fail(); }
    this.#pending = null; return this.drain();
  }
  receive(method: string, params: unknown): readonly Notice[] {
    if (this.#invalid) this.fail();
    try {
      if (isProviderHookMethod(method)) params = structuredClone(params);
      this.validate(method, params, this.#pending !== null);
      const notice = Object.freeze({ method, params });
      if (this.#pending) {
        const bytes = Buffer.byteLength(JSON.stringify(notice));
        if (this.#queue.length >= 128 || this.#queueBytes + bytes > 4 * 1024 * 1024) this.fail();
        this.#queue.push(notice); this.#queueBytes += bytes; return [];
      }
      return privateMethods.has(method) ? [] : [notice];
    } catch { return this.fail(); }
  }
  private drain(): readonly Notice[] {
    const queue = this.#queue; this.#queue = []; this.#queueBytes = 0;
    try { for (const notice of queue) this.validate(notice.method, notice.params, false); }
    catch { return this.fail(); }
    return queue.filter(notice => !privateMethods.has(notice.method));
  }
  private validate(method: string, params: unknown, pending: boolean): void {
    if (!threadMethods.has(method) && !turnMethods.has(method) && !privateMethods.has(method)) this.fail();
    const p = data(params);
    if (isGlobalTaskProviderWarning(method, p)) return;
    const threadId = token(method === "thread/started" ? data(p.thread).id : p.threadId);
    if (this.#threadId ? threadId !== this.#threadId : this.#pending !== "thread") this.fail();
    if (method === "thread/status/changed" && !["idle", "active", "systemError", "notLoaded"].includes(String(data(p.status).type))) this.fail();
    if (method === "warning" && typeof p.message !== "string") this.fail();
    if (threadMethods.has(method)) return;
    if (isProviderHookMethod(method)) { parseProviderHookNotice(method, p); if (p.turnId === null) return; }
    const turnId = token(method === "turn/started" || method === "turn/completed" ? data(p.turn).id : p.turnId);
    if (this.#turnId ? turnId !== this.#turnId : !pending || this.#pending !== "turn") this.fail();
    if (isProviderSafetyMethod(method)) parseProviderSafetyNotice(method, p);
    if (method === "rawResponseItem/completed") data(p.item);
    if (method === "rawResponse/completed") token(p.responseId);
    if (method === "item/started" || method === "item/completed") { token(data(p.item).id); token(data(p.item).type); }
    if (method.startsWith("item/") && method !== "item/started" && method !== "item/completed") {
      token(p.itemId);
      if (method === "item/commandExecution/terminalInteraction") { token(p.processId); if (typeof p.stdin !== "string") this.fail(); }
      else if (method === "item/fileChange/patchUpdated") { if (!Array.isArray(p.changes)) this.fail(); }
      else if (method !== "item/reasoning/summaryPartAdded" && typeof p.delta !== "string") this.fail();
    }
    if (method === "error" && (typeof p.willRetry !== "boolean" || typeof data(p.error).message !== "string")) this.fail();
  }
}

// Fixed provider lifecycle data only. No command, output, path or permission is
// retained here, and a hook outcome never changes a Task or turn outcome.
import { createHash } from "node:crypto";
export type ProviderHookMethod = "hook/started" | "hook/completed";
const events = ["preToolUse", "permissionRequest", "postToolUse", "preCompact", "postCompact", "sessionStart", "sessionEnd",
  "userPromptSubmit", "subagentStart", "subagentStop", "stop", "interrupt"] as const;
const statuses = ["running", "completed", "failed", "blocked", "stopped"] as const;
const sources = ["system", "user", "project", "mdm", "sessionFlags", "plugin", "cloudRequirements", "cloudManagedConfig",
  "legacyManagedConfigFile", "legacyManagedConfigMdm", "unknown"] as const;
export interface ProviderHookRun {
  readonly id: string; readonly threadId: string; readonly turnId: string | null;
  readonly eventName: typeof events[number]; readonly status: typeof statuses[number];
  readonly handlerType: "command" | "mcpTool" | "prompt" | "agent"; readonly executionMode: "sync" | "async";
  readonly scope: "thread" | "turn"; readonly source: typeof sources[number];
  readonly displayOrder: number; readonly startedAt: number; readonly completedAt: number | null; readonly durationMs: number | null;
}
export interface ProviderHookNotice { readonly method: ProviderHookMethod; readonly threadId: string; readonly turnId: string | null; readonly run: ProviderHookRun }
export function isProviderHookMethod(method: string): method is ProviderHookMethod { return method === "hook/started" || method === "hook/completed"; }
function check(value: unknown): asserts value { if (!value) throw Error("Provider hook notice invalid; outcome needs reconciliation"); }
function object(value: unknown): Record<string, unknown> { check(value && typeof value === "object" && !Array.isArray(value)); return value as Record<string, unknown>; }
function text(value: unknown, limit: number, empty = false): string {
  check(typeof value === "string" && (empty || value.length > 0) && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value)); return value;
}
function number(value: unknown): number { check(Number.isSafeInteger(value) && (value as number) >= 0); return value as number; }
function nullableNumber(value: unknown): number | null { return value === null ? null : number(value); }
function oneOf<T extends string>(value: unknown, values: readonly T[]): T { check(values.includes(value as T)); return value as T; }
/** Snapshot only bounded metadata. Private provider output is validated then discarded. */
export function parseProviderHookNotice(method: string, raw: unknown): ProviderHookNotice {
  check(isProviderHookMethod(method)); const p = object(raw), r = object(p.run);
  const threadId = text(p.threadId, 200), turnId = p.turnId === null ? null : text(p.turnId, 200);
  text(r.sourcePath, 4096); check(r.statusMessage === null || typeof r.statusMessage === "string" && r.statusMessage.length <= 32768);
  check(Array.isArray(r.entries) && r.entries.length <= 128);
  let outputBytes = 0;
  for (const entry of r.entries) {
    const row = object(entry); oneOf(row.kind, ["warning", "stop", "feedback", "context", "error"]);
    check(typeof row.text === "string"); outputBytes += Buffer.byteLength(row.text); check(outputBytes <= 256 * 1024);
  }
  // The configured handler ID can contain its source path. It is a correlation
  // digest only, never a path, account reference or execution capability.
  const run: ProviderHookRun = Object.freeze({ id: createHash("sha256").update(text(r.id, 8192)).digest("hex"), threadId, turnId, eventName: oneOf(r.eventName, events), status: oneOf(r.status, statuses),
    handlerType: oneOf(r.handlerType, ["command", "mcpTool", "prompt", "agent"]), executionMode: oneOf(r.executionMode, ["sync", "async"]),
    scope: oneOf(r.scope, ["thread", "turn"]), source: oneOf(r.source, sources), displayOrder: number(r.displayOrder), startedAt: number(r.startedAt),
    completedAt: nullableNumber(r.completedAt), durationMs: nullableNumber(r.durationMs) });
  check(method === "hook/started" ? run.status === "running" : run.status !== "running");
  check(run.scope === (["sessionStart", "sessionEnd", "subagentStart"].includes(run.eventName) ? "thread" : "turn"));
  check(run.scope !== "turn" || turnId !== null);
  check(method === "hook/started" ? run.completedAt === null && run.durationMs === null && r.entries.length === 0 :
    run.completedAt !== null && run.durationMs !== null);
  return Object.freeze({ method, threadId, turnId, run });
}
/** Bounded passive history. Provider IDs/timestamps are not unique invocation
 * IDs. Local ordinals retain collisions and pair completions in arrival order. */
export class ProviderHookHistory {
  private readonly runs = new Map<number, ProviderHookRun>();
  private sequence = 0;
  reset(): void { this.runs.clear(); }
  read(sequence: number): ProviderHookRun | null { return this.runs.get(sequence) ?? null; }
  accept(notice: ProviderHookNotice): number {
    const run = notice.run;
    const sameInvocation = (prior: ProviderHookRun) =>
      (["threadId", "turnId", "id", "eventName", "handlerType", "executionMode", "scope", "source", "displayOrder"] as const).every(key => prior[key] === run[key]);
    const pending = notice.method === "hook/completed" ? [...this.runs].find(([, prior]) => prior.status === "running" && sameInvocation(prior)) : undefined;
    if (pending) { this.runs.set(pending[0], run); return pending[0]; }
    if (this.runs.size >= 128) {
      const settled = [...this.runs].find(([, value]) => value.status !== "running"); check(settled); this.runs.delete(settled[0]);
    }
    const sequence = ++this.sequence; check(Number.isSafeInteger(sequence)); this.runs.set(sequence, run); return sequence;
  }
}
const eventLabels: Record<typeof events[number], string> = { preToolUse: "ツール実行前", permissionRequest: "権限確認", postToolUse: "ツール実行後",
  preCompact: "文脈整理前", postCompact: "文脈整理後", sessionStart: "会話開始", sessionEnd: "会話終了", userPromptSubmit: "入力受付",
  subagentStart: "担当開始", subagentStop: "担当終了", stop: "応答終了", interrupt: "中断" };
const statusLabels: Record<typeof statuses[number], string> = { running: "処理中", completed: "完了", failed: "失敗", blocked: "保留", stopped: "停止" };
export function providerHookText(run: ProviderHookRun): string {
  return `プロバイダーのフック（${eventLabels[run.eventName]}）: ${statusLabels[run.status]}${run.executionMode === "async" ? "・非同期" : ""}。`;
}

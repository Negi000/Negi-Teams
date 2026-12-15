// Wire observations only. The original native factory owns the connection,
// admission, deadline, process termination and authenticated publication.
import { stripVTControlCharacters } from "node:util";
import { parseTask3StepOutcome, workflowCheck as check, type Task3StepOutcome, type Task3StepRequest } from "./task3Workflow.ts";
import { canonicalTaskBindingHash as hash } from "./taskModelBinding.ts";
import { isProviderSafetyMethod, parseProviderSafetyNotice } from "../master/providerTurnSafety.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const identity = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\x00-\x1f\x7f]/.test(value);
const advisoryText = (value: unknown) => typeof value === "string" && Buffer.byteLength(value) <= 16_000 && !value.includes("\0");
const LIVE_OUTPUT_LIMIT = 16_384;
export type Task3CommandOutput = Readonly<{ text: string; truncated: boolean }>;
export function task3LiveOutputEnabled() { return process.env.NEGI_TASK3_LIVE_OUTPUT === "1"; }
const progress = new Set([
  "item/started", "item/agentMessage/delta", "item/commandExecution/outputDelta", "item/commandExecution/terminalInteraction",
  "item/fileChange/outputDelta", "item/reasoning/textDelta", "item/reasoning/summaryTextDelta", "item/reasoning/summaryPartAdded",
  "item/plan/delta", "turn/plan/updated", "turn/diff/updated",
]);
const knownFailureMethods = new Set([
  ...progress, "thread/started", "thread/status/changed", "thread/settings/updated", "thread/name/updated",
  "thread/environment/connected", "thread/environment/disconnected", "thread/goal/updated", "thread/queue/changed",
  "warning", "deprecationNotice", "configWarning", "skills/changed", "mcpServer/startupStatus/updated",
  "account/rateLimits/updated", "turn/started", "turn/completed", "item/completed", "item/fileChange/patchUpdated",
  "thread/tokenUsage/updated", "turn/moderationMetadata", "error",
]);
const transportErrorKinds = ["httpConnectionFailed", "responseStreamConnectionFailed",
  "responseStreamDisconnected", "responseTooManyFailedAttempts"];
const providerErrorKinds = new Set(["contextWindowExceeded", "sessionBudgetExceeded", "usageLimitExceeded",
  "rateLimitExceeded", "flexUnavailable", "serverOverloaded", "cyberPolicy", "misalignmentPolicyViolation",
  "tooManyDenials", "internalServerError", "unauthorized", "badRequest", "threadRollbackFailed", "sandboxError"]);
type ProviderErrorDiagnostic = Readonly<{ scope: "original" | "different"; willRetry: boolean | null;
  kind: string; httpStatus: number | null; nativeSamplingGuard: boolean;
  reason: "stream-ended" | "stream-idle" | "model-rejected" | "tool-rejected" |
    "native-model-policy" | "native-tool-registry" | "native-deadline" | "native-admission" |
    "http-request" | "stream-incomplete" | null }>;

function describeProviderError(value: unknown, scope: ProviderErrorDiagnostic["scope"], willRetry: unknown): ProviderErrorDiagnostic {
  const error = row(value), info = error.codexErrorInfo, details = row(info);
  const transportKind = transportErrorKinds.find(kind => Object.hasOwn(details, kind));
  const status = transportKind ? row(details[transportKind]).httpStatusCode : null;
  const message = typeof error.message === "string" ? error.message : "";
  const reason = message.includes("sampling model or effort differs from Task3 policy") ? "native-model-policy"
    : /Task (?:model\/environment cannot provide the fixed native tool contract|native tool registry differs|native tool ceiling was relaxed)/.test(message) ? "native-tool-registry"
    : message.includes("Task3 process policy has expired") ? "native-deadline"
    : /(?:Original native Task3 admission unavailable|Task3 original admission absent|Original Task3 (?:sampler session|sampler request|session|turn) required)/.test(message) ? "native-admission"
    : /stream closed before response\.completed/i.test(message) ? "stream-ended"
    : /idle timeout waiting for SSE/i.test(message) ? "stream-idle"
    : /Incomplete response returned|response\.failed event received/i.test(message) ? "stream-incomplete"
    : /unsupported.{0,60}model|model.{0,60}(?:unsupported|not supported|unavailable)/i.test(message) ? "model-rejected"
    : /unsupported.{0,60}tool|tool.{0,60}(?:unsupported|not supported|unavailable)/i.test(message) ? "tool-rejected"
    : /error sending request|HTTP request failed|error decoding response body/i.test(message) ? "http-request" : null;
  return Object.freeze({ scope, willRetry: typeof willRetry === "boolean" ? willRetry : null,
    kind: transportKind ?? (typeof info === "string" && providerErrorKinds.has(info) ? info : "other"),
    httpStatus: typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    nativeSamplingGuard: /Native Task3 (?:sampling request|client binding) unavailable/.test(message), reason });
}

/** A single original pipe may deliver terminal events in the same stdout chunk
 * as the turn/start ACK. Buffer those events until BOTH returned IDs are bound;
 * neither a notification nor model text may select a different turn. */
export class Task3NativeTurn {
  private threadId: string | null = null;
  private turnId: string | null = null;
  private turnRequested = false;
  private threadStarted = false;
  private turnStarted = false;
  private invalid = false;
  private settled = false;
  private interruptRequested = false;
  private terminal: Task3StepOutcome | null = null;
  private final: { id: string; text: string | null } | null = null;
  private rejectedMethod: string | null = null;
  private providerError: ProviderErrorDiagnostic | null = null;
  private queued: { method: string; params: unknown }[] = [];
  private queuedBytes = 0;
  private totalBytes = 0;
  private readonly commands = new Set<string>();
  private commandOutput = "";
  private commandOutputTruncated = false;
  private resolve!: (value: Task3StepOutcome) => void;
  private reject!: (error: Error) => void;
  readonly completion = new Promise<Task3StepOutcome>((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
  constructor(private readonly request: Task3StepRequest, private readonly captureCommandOutput = false) {
    // A close can occur before the owner begins awaiting completion.
    void this.completion.catch(() => {});
  }
  assertHealthy() { check(!this.invalid, "native Task3 turn observation invalid; reconcile original step"); }
  hasTerminal() { return this.terminal !== null && !this.invalid; }
  /** Only the original returned IDs can address one interruption. An RPC
   * reply never replaces the terminal notification or prevents a racing result. */
  requestInterrupt(send: (target: { threadId: string; turnId: string }) => Promise<unknown>, fallback: () => void,
    timeoutMs = 15_000): boolean {
    if (this.hasTerminal()) return true;
    if (this.settled || !this.threadId || !this.turnId) return false;
    if (this.interruptRequested) return true;
    this.interruptRequested = true;
    const target = { threadId: this.threadId, turnId: this.turnId };
    const failIfPending = () => {
      clearTimeout(timer);
      if (!this.settled) fallback();
    };
    const timer = setTimeout(failIfPending, timeoutMs);
    timer.unref();
    const clear = () => clearTimeout(timer);
    void this.completion.then(clear, clear);
    void Promise.resolve().then(() => this.settled ? undefined : send(target)).catch(failIfPending);
    return true;
  }
  failedNotification(): string | null { return this.rejectedMethod; }
  providerErrorDiagnostic(): ProviderErrorDiagnostic | null { return this.providerError; }
  liveCommandOutput(): Task3CommandOutput | null {
    if (!this.captureCommandOutput || this.invalid || this.settled || !this.turnId) return null;
    return { text: this.commandOutput, truncated: this.commandOutputTruncated };
  }
  private clearCommandOutput() { this.commands.clear(); this.commandOutput = ""; this.commandOutputTruncated = false; }
  private observeCommandOutput(method: string, p: Row) {
    if (!this.captureCommandOutput) return;
    if (method === "item/started") {
      const item = row(p.item);
      if (item.type === "commandExecution" && identity(item.id) && this.commands.size < 256) this.commands.add(item.id);
    } else if (method === "item/completed") {
      const item = row(p.item);
      if (identity(item.id)) this.commands.delete(item.id);
    } else if (method === "item/commandExecution/outputDelta" && identity(p.itemId) && this.commands.has(p.itemId) && typeof p.delta === "string") {
      const text = stripVTControlCharacters(p.delta).replace(/\r\n/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
      this.commandOutputTruncated ||= this.commandOutput.length + text.length > LIVE_OUTPUT_LIMIT;
      this.commandOutput = (this.commandOutput + text.slice(-LIVE_OUTPUT_LIMIT)).slice(-LIVE_OUTPUT_LIMIT).replace(/^[\udc00-\udfff]/, "");
    }
  }
  fail() {
    this.invalid = true; this.queued = []; this.queuedBytes = 0; this.clearCommandOutput();
    if (!this.settled) { this.settled = true; this.reject(Error("Native Task3 result unconfirmed; reconcile original step")); }
  }
  close() { if (!this.settled) this.fail(); }
  bindThread(id: string) {
    this.assertHealthy(); check(this.threadId === null && identity(id), "native Task3 thread already bound or invalid");
    this.threadId = id; this.drain();
  }
  beginTurn() {
    this.assertHealthy(); check(this.threadId && !this.turnRequested, "native Task3 turn already attempted or thread absent");
    this.turnRequested = true;
  }
  bindTurn(id: string) {
    this.assertHealthy(); check(this.turnRequested && this.turnId === null && identity(id), "native Task3 turn already bound or invalid");
    this.turnId = id; this.drain();
  }
  notification(method: string, params: unknown) {
    try {
      this.assertHealthy();
      const bytes = Buffer.byteLength(JSON.stringify({ method, params }));
      this.totalBytes += bytes;
      check(bytes <= 2 * 1024 * 1024 && this.totalBytes <= 32 * 1024 * 1024, "native Task3 event volume exceeds bound");
      if (!this.threadId || this.turnRequested && !this.turnId) {
        check(this.queued.length < 128 && this.queuedBytes + bytes <= 2 * 1024 * 1024, "native Task3 early events exceed bound");
        this.queued.push({ method, params: structuredClone(params) }); this.queuedBytes += bytes; return;
      }
      this.apply(method, params);
    } catch (error) { this.rejectNotification(method); throw error; }
  }
  private drain() {
    const events = this.queued; this.queued = []; this.queuedBytes = 0;
    for (const event of events) {
      try { this.apply(event.method, event.params); }
      catch (error) { this.rejectNotification(event.method); throw error; }
    }
  }
  private rejectNotification(method: string) {
    this.rejectedMethod ??= knownFailureMethods.has(method) || isProviderSafetyMethod(method) ? method : "other";
    this.fail();
  }
  private apply(method: string, params: unknown) {
    this.assertHealthy(); const p = row(params);
    if (method === "error" && !this.providerError) {
      const scope = p.threadId === this.threadId && this.turnId !== null && p.turnId === this.turnId ? "original" : "different";
      this.providerError = describeProviderError(p.error, scope, p.willRetry);
    }
    // The native token-count handler also emits an account-wide quota snapshot
    // with no thread/turn IDs. Discard it; it is never account identity evidence.
    if (method === "account/rateLimits/updated") {
      check(Object.keys(p).join() === "rateLimits" && p.rateLimits !== null && typeof p.rateLimits === "object" &&
        !Array.isArray(p.rateLimits), "native Task3 quota notice invalid"); return;
    }
    if (method === "thread/started") {
      check(!this.threadStarted && row(p.thread).id === this.threadId, "native Task3 thread notification differs");
      this.threadStarted = true; return;
    }
    // Native thread initialization can emit notices after thread/start returns.
    // Deprecation notices have no thread or turn identity.
    if (method === "deprecationNotice" && !this.turnRequested) {
      check(Object.keys(p).sort().join() === "details,summary" && advisoryText(p.summary) &&
        (p.details === null || advisoryText(p.details)), "native Task3 startup advisory invalid"); return;
    }
    check(p.threadId === this.threadId, "native Task3 notification thread differs");
    // A native warning is thread-scoped, including during turn startup. It
    // carries no turn ID and cannot contribute to output or completion.
    if (method === "warning") {
      check(!this.terminal && Object.keys(p).sort().join() === "message,threadId" && advisoryText(p.message),
        "native Task3 thread warning invalid or after terminal"); return;
    }
    if (method === "thread/status/changed") {
      check(["notLoaded", "idle", "systemError", "active"].includes(String(row(p.status).type)), "native Task3 thread status invalid"); return;
    }
    const lifecycle = method === "turn/started" || method === "turn/completed";
    check(this.turnRequested && this.turnId && (lifecycle ? row(p.turn).id : p.turnId) === this.turnId &&
      (!lifecycle || p.turnId === undefined || p.turnId === this.turnId), "native Task3 notification turn differs");
    // Usage may be flushed after the terminal event. It cannot change outputs,
    // completion status, account, or the original thread/turn binding.
    if (method === "thread/tokenUsage/updated") return;
    if (method === "turn/started") {
      check(!this.turnStarted && !this.terminal && row(p.turn).status === "inProgress", "native Task3 turn start differs");
      this.turnStarted = true; return;
    }
    if (method === "turn/completed") {
      check(!this.terminal && !this.settled, "native Task3 duplicate terminal notification");
      const turn = row(p.turn); let status = turn.status;
      check(status === "completed" || status === "failed" || status === "interrupted", "native Task3 terminal status unconfirmed");
      check(status !== "completed" || (turn.error ?? null) === null, "native Task3 successful turn contains an error");
      if (status === "failed" && turn.error != null && (!this.providerError || this.providerError.kind === "other" && !this.providerError.reason)) {
        this.providerError = describeProviderError(turn.error, "original", false);
      }
      let outputs: unknown = [];
      if (status === "completed") {
        // A malformed model answer is a known failed step once the original
        // terminal is observed. It must not poison capacity as an unknown send.
        // Protocol identity/ordering violations still fail outside this block.
        try {
          check(this.final?.text !== null && this.final?.text !== undefined, "native Task3 final output missing or exceeds bound");
          const result = row(JSON.parse(this.final.text));
          check(Object.keys(result).join() === "outputs", "native Task3 final output envelope differs");
          outputs = result.outputs;
          parseTask3StepOutcome({ schema: "negi-task3-step-outcome/1", claimId: this.request.claimId,
            requestSha256: hash(this.request), profileHash: this.request.binding.profile.hash,
            status, threadId: this.threadId, turnId: this.turnId, outputs, usage: null }, this.request);
        } catch { status = "failed"; outputs = []; }
      }
      this.terminal = parseTask3StepOutcome({ schema: "negi-task3-step-outcome/1", claimId: this.request.claimId,
        requestSha256: hash(this.request), profileHash: this.request.binding.profile.hash,
        status, threadId: this.threadId, turnId: this.turnId, outputs, usage: null }, this.request);
      this.clearCommandOutput();
      this.settled = true; this.resolve(this.terminal); return;
    }
    if (method === "item/completed") {
      check(!this.terminal, "native Task3 item after terminal notification"); const item = row(p.item);
      check(identity(item.id) && typeof item.type === "string", "native Task3 item identity invalid");
      this.observeCommandOutput(method, p);
      if (item.type === "agentMessage" && item.phase === "final_answer") {
        check(!this.final && typeof item.text === "string",
          "native Task3 final item duplicated or invalid");
        this.final = { id: item.id, text: Buffer.byteLength(item.text) <= 128_000 ? item.text : null };
      }
      return;
    }
    if (method === "item/fileChange/patchUpdated") {
      // The native editor emits this while applying a patch. Its diff is
      // progress only; verification reads the actual approved checkout.
      check(!this.terminal && identity(p.itemId) && Array.isArray(p.changes), "native Task3 file change notice invalid"); return;
    }
    if (isProviderSafetyMethod(method)) {
      const notice = parseProviderSafetyNotice(method, params);
      check(!("buffering" in notice) || notice.buffering.model === this.request.binding.profile.model && notice.buffering.fasterModel === null,
        "native Task3 model safety observation differs"); return;
    }
    if (method === "turn/moderationMetadata") { check(p.metadata !== undefined, "native Task3 moderation notice invalid"); return; }
    if (method === "error") { check(p.willRetry === false && !this.terminal, "native Task3 retry or late error unconfirmed"); return; }
    check(progress.has(method) && !this.terminal, "native Task3 notification unsupported or after terminal");
    this.observeCommandOutput(method, p);
  }
}

/** Fixed host protocol appended before the prompt is hashed and signed. Model
 * text supplies only declared outputs; it never supplies completion IDs/status. */
export function task3NativeOutputInstruction(request: Task3StepRequest) {
  const node = process.platform === "win32" && request.policy.tools.some(tool => tool === "exec_command" || tool === "provider-native") ?
    "On this managed Windows worker, invoke Node.js with the fixed entrypoint & 'C:\\Program Files\\nodejs\\node.exe' in PowerShell. " +
    "The host supplies fixed Node options for the scoped filesystem. Do not replace them or search other drive roots for tools. " +
    "Windows PowerShell can strip embedded double quotes from native -e/-p arguments. " +
    "For JavaScript snippets, pipe a single-quoted PowerShell here-string to that Node entrypoint instead of using -e/-p.\n" : "";
  // The approved provider-native preset includes apply_patch for writable roles.
  const patch = request.policy.tools.includes("apply_patch") || request.policy.tools.includes("provider-native");
  const edit = patch ? "apply_patch" : "an approved edit tool";
  const apply = request.effectiveFilesystem === "workspace-write" ?
    "\nWhen this step calls for edits, use " + edit + " to make them in the actual checkout before the final answer. " +
    "Report only changes you applied. If you could not edit, report the obstacle in the declared output.\n" : "\n";
  return node + apply + "The host owns the registered fixed verification after the workflow reports its result. " +
    "Report your own actions and observations, and leave the host verification result to that separate check.\n" +
    "Return the final answer as JSON only: {\"outputs\":[{\"name\":\"declared output name\",\"text\":\"result\"}]}. " +
    "Include each of these declared output names exactly once: " + JSON.stringify(request.role.outputs) +
    ". Each text must be at most 16000 UTF-8 bytes; the whole JSON must be at most 128000 UTF-8 bytes. " +
    "Do not include thread IDs, turn IDs or execution status.";
}

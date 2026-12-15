// /3 provider codec and observed-settings gate. The host still owns the original
// signed workflow, account observation, native launch/admission and termination.
// This class grants none of those capabilities and is not an executable factory.
import { isDeepStrictEqual } from "node:util";
import type { AppServerTransport } from "../master/appServerTransport.ts";
import { encodeTask3NativeStep, type Task3NativeEncoding } from "./task3NativePolicy.ts";
import { workflowFreeze, type Task3StepRequest } from "./task3Workflow.ts";
import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Codex Task3 adapter: " + reason); }
const identity = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 1024 &&
  !/[\x00-\x1f\x7f]/.test(value);

export type CodexTask3AdapterClient = Pick<AppServerTransport, "request">;
export interface CodexTask3ThreadObservation {
  schema: "negi-task3-thread-observation/1";
  diagnosticOnly: true;
  threadId: string;
  requestSha256: string;
  policySha256: string;
  profileHash: string;
  accountRef: string;
  filesystem: "read-only" | "workspace-write";
  network: "denied" | "allowed";
  tools: string[];
}

/** One approved step, one thread attempt, one turn attempt. Even a known RPC
 * rejection consumes this adapter; retry/reconciliation belongs to its owner.
 * The client must be the original native /3 connection, never the subscription
 * smoke process or an HTTP-selected transport. */
export class CodexTask3Adapter {
  private phase: "new" | "thread-pending" | "thread-ready" | "turn-pending" | "turn-started" | "unknown" = "new";
  private readonly encoding: Task3NativeEncoding;
  private threadId: string | null = null;
  private observed = false;
  constructor(private readonly client: CodexTask3AdapterClient,
    config: TypedTaskExecutionConfig, request: Task3StepRequest, prompt: string,
    expiresAtUnixMs: number, private readonly now: () => number = Date.now) {
    this.encoding = encodeTask3NativeStep(config, request, prompt, expiresAtUnixMs, this.now());
  }
  private live() {
    const now = this.now();
    check(Number.isSafeInteger(now) && now >= 0 && now < this.encoding.policy.expiresAtUnixMs, "original deadline expired");
  }
  async startThread(): Promise<string> {
    check(this.phase === "new", "thread already attempted; reconcile original step");
    this.live(); this.phase = "thread-pending";
    try {
      const result = row(await this.client.request("thread/start", structuredClone(this.encoding.threadParameters)));
      this.live();
      const policy = this.encoding.policy, thread = row(result.thread), sandbox = row(result.sandbox);
      check(identity(thread.id) && result.model === policy.model && result.modelProvider === policy.providerId &&
        result.cwd === policy.cwd && result.approvalPolicy === "on-request" && result.approvalsReviewer === "user" &&
        (result.reasoningEffort ?? null) === (policy.parameters.effort ?? null), "observed thread settings differ");
      // Native sandboxing/src/manager.rs deliberately projects deny-path
      // profiles into legacy workspaceWrite, even for a read-only role. It
      // removes cwd from writableRoots because cwd is implicit in that codec.
      // This projection cannot prove effective filesystem or tool permissions.
      const compatibleRead = policy.filesystem === "read-only" && isDeepStrictEqual(sandbox,
        { type: "readOnly", networkAccess: policy.network === "allowed" });
      const compatibleWrite = [[], [policy.cwd]].some(writableRoots => isDeepStrictEqual(sandbox,
        { type: "workspaceWrite", writableRoots, networkAccess: policy.network === "allowed",
          excludeTmpdirEnvVar: true, excludeSlashTmp: true }));
      check(compatibleRead || compatibleWrite, "observed sandbox differs or contains extra roots");
      this.threadId = thread.id; this.phase = "thread-ready"; return thread.id;
    } catch (error) { this.phase = "unknown"; throw error; }
  }
  /** Values must come from the factory's independently authenticated native
   * account/policy observation. The returned data cannot issue admission. */
  observeThread(value: { threadId: string; accountRef: string; policySha256: string; filesystem: "read-only" | "workspace-write";
    network: "denied" | "allowed"; tools: readonly string[] }): CodexTask3ThreadObservation {
    this.observed = false;
    check(this.phase === "thread-ready" && this.threadId, "confirmed thread required"); this.live();
    const policy = this.encoding.policy;
    check(value.threadId === this.threadId && value.accountRef === policy.accountRef && value.policySha256 === this.encoding.policySha256 &&
      value.filesystem === policy.filesystem && value.network === policy.network && isDeepStrictEqual(value.tools, policy.tools),
      "observed native account or policy differs");
    this.observed = true;
    return workflowFreeze({ schema: "negi-task3-thread-observation/1", diagnosticOnly: true, threadId: this.threadId,
      requestSha256: policy.requestSha256, policySha256: this.encoding.policySha256,
      profileHash: policy.profileHash, accountRef: policy.accountRef,
      filesystem: policy.filesystem, network: policy.network, tools: policy.tools });
  }
  async startTurn(): Promise<string> {
    check(this.phase === "thread-ready" && this.threadId && this.observed,
      "turn already attempted or original native settings unobserved");
    this.live(); this.phase = "turn-pending";
    try {
      const result = row(await this.client.request("turn/start", { threadId: this.threadId, ...structuredClone(this.encoding.turnInput) }));
      const turn = row(result.turn);
      check(identity(turn.id), "turn identity unavailable; reconcile original step");
      this.phase = "turn-started"; return turn.id;
    } catch (error) { this.phase = "unknown"; throw error; }
  }
}

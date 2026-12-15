// Version-sensitive Codex App Server client, checked against locally generated
// 0.158.0-alpha.2.1 types and 0.159.2 experimental dynamic tools. It owns streams, never spawns a process.
// Account identity metadata is additionally checked against local 0.160.1 types.
import type { Readable, Writable } from "node:stream";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AppServerTransport, type AppServerTransportOptions } from "./appServerTransport.ts";
import { MetadataSnapshotChain, assertSnapshotMetadata, metadataPathIdentity, parseMetadataSnapshot,
  type ProviderMetadataSnapshot } from "./providerMetadataSnapshot.ts";
import { RESEARCH_DISABLED_FEATURES, assertResearchDispatchIsolation, researchThreadConfig } from "./researchToolPolicy.ts";
import { isProviderSafetyMethod, parseProviderSafetyNotice, updateProviderTurnSafety,
  type ProviderSafetyNotice, type ProviderTurnSafety } from "./providerTurnSafety.ts";
import { isProviderHookMethod, parseProviderHookNotice, ProviderHookHistory, type ProviderHookNotice } from "./providerHookNotices.ts";
import { assertAccountInitialization, parseAccountIdentityResponse } from "./accountIdentityResponse.ts";
import { maxTask3BridgeImageBytes } from "../../shared/task3Planning.ts";

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as RecordValue : null;
}
function string(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
function requiredString(value: unknown, field: string): string {
  const result = string(value);
  if (!result) throw new Error(`App Server response missing ${field}; outcome needs reconciliation`);
  return result;
}
function identityToken(value: unknown, field: string): string {
  const result = requiredString(value, field);
  if (result.length > 200 || /[\r\n\0]/.test(result)) throw new Error(`App Server identity invalid ${field}; outcome needs reconciliation`);
  return result;
}

/** App-owned context, never a user message or model-generated answer. */
export const CODEX_RESIDENT_HISTORY_BOOTSTRAP = {
  version: "negi-resident-history/1",
  item: { type: "message", role: "developer", content: [{ type: "input_text",
    text: "Negi-Teams resident conversation initialized. This is application context, not a user request or a task. Wait for an explicit user message before doing any work." }] },
} as const;

export interface CodexModelCapability {
  model: string;
  efforts: string[];
  inputModalities: string[];
}
export interface CodexExecutionModelObservation {
  models:CodexModelCapability[];
  held:{model:string;reason:"parameter-schema-unconfirmed"}[];
}
export function confirmedExecutionModel(data:RecordValue):CodexModelCapability|null{
  const efforts=data.supportedReasoningEfforts,modalities=data.inputModalities;
  const validToken=(value:unknown):value is string=>typeof value==="string"&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value);
  if(!Array.isArray(efforts)||!efforts.length||efforts.length>32||!efforts.every(row=>validToken(record(row)?.reasoningEffort))||
    !Array.isArray(modalities)||!modalities.length||modalities.length>16||!modalities.every(validToken))return null;
  const choices=efforts.map(row=>record(row)!.reasoningEffort as string);
  if(new Set(choices).size!==choices.length||new Set(modalities).size!==modalities.length)return null;
  return {model:data.model as string,efforts:choices,inputModalities:[...modalities]};
}
export interface CodexThreadIdentity {
  threadId: string;
  requestedModel: string;
  resolvedModel: string;
  modelProvider: string;
  rerouted: boolean;
  /** Present only for a V2 Task response; absence is never filled from request. */
  observedEffort?: string | null;
}
export interface CodexTurnObservation {
  turnId: string;
  status: "inProgress" | "completed" | "failed" | "interrupted" | "unknown";
  finalText: string | null;
  contextInputTokens: number | null;
  contextWindow: number | null;
  lastUsage: RecordValue | null;
  /** Copied provider metadata only; never execution, account or result authority. */
  safety?: ProviderTurnSafety;
}
export interface CodexProviderTurnInspection {
  threadId: string;
  turnId: string;
  found: boolean;
  status: "inProgress" | "completed" | "failed" | "interrupted" | null;
  pagesRead: number;
  completeSearch: boolean;
  observedAtMs: number;
  source: "thread/turns/list";
  /** Consistent source generations remain unauthenticated until native attestation. */
  metadataSnapshot?: ProviderMetadataSnapshot;
}
export interface CodexApprovalRequest {
  id: string | number;
  method: "item/commandExecution/requestApproval" | "item/fileChange/requestApproval";
  threadId: string;
  turnId: string;
  itemId: string;
  target: string;
  targetKnown: boolean;
  cwd: string | null;
  expiresAtMs: number;
}
export interface AppServerClientOptions {
  nativePlanner?: { descriptor: string; home: string; accountRef: string; assertAccount(): Promise<void> };
  now?: () => number;
  approvalTtlMs?: number;
  transportTimeoutMs?: number;
  onNotice?: (method: string, params: unknown) => void;
  onApproval?: (request: CodexApprovalRequest) => void;
  onClose?: (reason: Error) => void;
  /** Only server-owned function tools; never forwarded from browser/model input. */
  onDynamicToolCall?: (request: CodexDynamicToolCall, authority: CodexDynamicCallAuthority) => Promise<CodexDynamicToolResult>;
}
/** Host-only codec composition. This interface grants no process, account or
 * dispatch authority; its owner must guard the original connection. */
export type AppServerClientConnection = Pick<AppServerTransport,
  "request" | "notify" | "respond" | "rejectServerRequest" | "close" | "pendingCount">;
export type AppServerClientConnectionHandlers = Required<Pick<AppServerTransportOptions,
  "onNotification" | "onServerRequest" | "onUnknownMessage" | "onClose">>;
const internalConnectionToken = Object.freeze({});
type InternalConnection = { token: object; connect: (handlers: AppServerClientConnectionHandlers) => AppServerClientConnection };
export interface CodexDynamicToolDefinition {
  type: "function"; name: string; description: string; inputSchema: Record<string, unknown>;
}
/** Host-owned limits. These are never sent to the provider or read from tool arguments. */
export interface CodexDynamicToolLimits { argumentBytes: number; resultBytes: number }
export interface CodexDynamicToolCall {
  threadId: string; turnId: string; callId: string; tool: string; arguments: unknown;
}
export interface CodexDynamicToolResult { success: boolean; text: string }
/** Opaque, process-local capability. IDs supplied by a caller cannot mint one. */
export interface CodexDynamicCallAuthority { readonly kind: "live-codex-tool-call" }
export interface CodexDynamicCallObservation {
  threadId: string; turnId: string; callId: string; tool: string;
  argumentsSha256: string; cwd: string; model: string; providerId: string; effort: string;
}
const liveCalls = new WeakMap<CodexDynamicCallAuthority, () => CodexDynamicCallObservation>();
const activeCallChecks = new WeakMap<CodexDynamicCallAuthority, (call: CodexDynamicToolCall) => void>();
/** Recheck a pending callback after an asynchronous connection proof, before
 * beginning host work. This grants no process or account authority. */
export function assertActiveDynamicCall(authority: CodexDynamicCallAuthority, call: CodexDynamicToolCall): void {
  const check = activeCallChecks.get(authority);
  if (!check) throw Error("Dynamic tool call has no active scope");
  check(call);
}
export function observeActiveDynamicCall(authority: CodexDynamicCallAuthority,
  call: CodexDynamicToolCall): CodexDynamicCallObservation {
  const observation = liveCalls.get(authority)?.();
  if (!observation || observation.threadId !== call.threadId || observation.turnId !== call.turnId ||
      observation.callId !== call.callId || observation.tool !== call.tool ||
      observation.argumentsSha256 !== createHash("sha256").update(JSON.stringify(call.arguments)).digest("hex"))
    throw Error("Dynamic tool call has no matching live provider authority");
  return structuredClone(observation);
}
export interface CodexThreadOptions {
  cwd: string; model: string; sandbox: "read-only" | "workspace-write";
  /** Fixed research contract: no permission escalation or sandbox networking. */
  readOnlyContract?: true;
  instructions?: string; dynamicTools?: CodexDynamicToolDefinition[];
  dynamicToolLimits?: Record<string, CodexDynamicToolLimits>;
  /** Resident lifecycle pins the returned directory, policy and effort as well as the model. */
  resident?: { effort: string; modelProvider?: string };
  /** V2 code Tasks require effective provider, cwd and bounded write policy. */
  task?: { providerId: string; effort: string | null };
}

export class CodexAppServerClient {
  private readonly transport: AppServerClientConnection;
  private readonly now: () => number;
  private readonly approvalTtlMs: number;
  private initialized = false;
  private nativePlannerAccount: Promise<string> | null = null;
  // Isolated metadata proofs can establish consistency, but need a trusted
  // root-binary attestation before they can authorize reconciliation.
  private providerCurrentSelectionVerified = false;
  private metadataSnapshotRequired = false;
  private catalog: CodexModelCapability[] | null = null;
  private executionCatalogObservation:CodexExecutionModelObservation|null=null;
  private identity: CodexThreadIdentity | null = null;
  private residentObservation: { cwd: string; model: string; providerId: string; effort: string } | null = null;
  private threadRequestPending = false;
  private activeTurnId: string | null = null;
  private pendingSafety: ProviderSafetyNotice[] = [];
  private pendingSafetyBytes = 0;
  private safetyInvalid = false;
  private pendingHooks: ProviderHookNotice[] = [];
  private pendingHookBytes = 0;
  private hooksInvalid = false;
  private readonly hooks = new ProviderHookHistory();
  private turnRequestPending = false;
  private needsReconciliation = false;
  private closedReason: Error | null = null;
  private readonly observations = new Map<string, CodexTurnObservation>();
  private readonly turnWaiters = new Map<string, {
    resolve: (value: CodexTurnObservation) => void;
    reject: (reason: Error) => void;
    timer: NodeJS.Timeout;
  }>();
  private readonly approvals = new Map<string, CodexApprovalRequest>();
  private readonly approvalTimers = new Map<string, NodeJS.Timeout>();
  private dynamicToolNames = new Set<string>();
  private researchCwd:string|null=null;
  private dynamicToolLimits = new Map<string, CodexDynamicToolLimits>();
  private readonly dynamicCalls = new Map<string, { fingerprint: string; result: Promise<CodexDynamicToolResult> }>();
  /** Provider completion does not imply that host tool side effects have settled. */
  private readonly activeDynamicCalls = new Set<Promise<CodexDynamicToolResult>>();

  protected request(method:string,params:unknown):Promise<unknown>{
    return this.transport.request(method,params);
  }

  /** Internal lifecycle signal for process-owned clients; carries no authority value. */
  protected onTransportClosed(_reason:Error):void {}

  static fromConnection(connect: (handlers: AppServerClientConnectionHandlers) => AppServerClientConnection,
    options: AppServerClientOptions = {}): CodexAppServerClient {
    if (typeof connect !== "function") throw Error("App Server connection factory required");
    return new CodexAppServerClient(null as never, null as never, options, { token: internalConnectionToken, connect });
  }

  constructor(readable: Readable, writable: Writable, private readonly options: AppServerClientOptions = {}, internal?: InternalConnection) {
    this.now = options.now ?? Date.now;
    this.approvalTtlMs = options.approvalTtlMs ?? 300_000;
    if (!Number.isSafeInteger(this.approvalTtlMs) || this.approvalTtlMs < 1) {
      throw new Error("approval TTL invalid");
    }
    if (internal && internal.token !== internalConnectionToken) throw Error("App Server internal connection invalid");
    const handlers: AppServerClientConnectionHandlers = {
      onNotification: (method, params) => this.onNotification(method, params),
      onServerRequest: (id, method, params) => this.onServerRequest(id, method, params),
      // A timed-out metadata RPC can arrive late with account identity or other
      // private fields. Diagnostics need the classification, never its body.
      onUnknownMessage: () => options.onNotice?.("unknown/message", { code: "unmatched-or-malformed-message" }),
      onClose: (reason) => {
        this.closedReason = reason;
        this.providerCurrentSelectionVerified = false;
        this.metadataSnapshotRequired = false;
        this.needsReconciliation = this.activeTurnId !== null || this.needsReconciliation;
        this.approvals.clear();
        for (const timer of this.approvalTimers.values()) clearTimeout(timer);
        this.approvalTimers.clear();
        for (const waiter of this.turnWaiters.values()) {
          clearTimeout(waiter.timer);
          waiter.reject(reason);
        }
        this.turnWaiters.clear();
        this.onTransportClosed(reason);
        options.onClose?.(reason);
      },
    };
    this.transport = internal ? internal.connect(Object.freeze(handlers)) : new AppServerTransport(readable, writable, {
      timeoutMs: options.transportTimeoutMs, ...handlers,
    });
  }

  get currentThread(): CodexThreadIdentity | null { return this.identity && { ...this.identity }; }
  get activeTurn(): string | null { return this.activeTurnId; }
  get pendingDynamicTools(): number { return this.activeDynamicCalls.size; }
  assertQuiescent(): void {
    if (this.dispatchBlocked || this.threadRequestPending || this.turnRequestPending || this.activeTurnId ||
        this.activeDynamicCalls.size || this.approvals.size || this.turnWaiters.size || this.transport.pendingCount)
      throw new Error("resident provider still has active or unknown operations");
  }
  get dispatchBlocked(): boolean {
    return this.closedReason !== null || this.needsReconciliation || this.hooksInvalid || this.identity?.rerouted === true;
  }
  getHookRun(sequence: number) {
    const value = this.hooks.read(sequence);
    return value ? structuredClone(value) : null;
  }
  get pendingApprovals(): CodexApprovalRequest[] { return [...this.approvals.values()].map((p) => ({ ...p })); }
  getObservation(turnId: string): CodexTurnObservation | null {
    const value = this.observations.get(turnId);
    return value ? structuredClone(value) : null;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const result = record(await this.request("initialize", {
      clientInfo: { name: "negi-teams", title: "Negi-Teams", version: "0.1.0" },
      capabilities: this.options.onDynamicToolCall ? { experimentalApi: true } : null,
    }));
    const userAgent = requiredString(result?.userAgent, "userAgent");
    if (this.options.nativePlanner) assertAccountInitialization(result, this.options.nativePlanner.descriptor, this.options.nativePlanner.home);
    // Ordinary provider APIs keep their indexed-current-thread contract. An
    // isolated metadata-only host explicitly has no authoritative current index.
    this.providerCurrentSelectionVerified = !/^negi-isolated-app-server\/\d+;tools=(?:$|;)/.test(userAgent);
    this.metadataSnapshotRequired = userAgent === "negi-isolated-app-server/2;tools=;metadata=current-selection-v1";
    this.transport.notify("initialized", {});
    this.initialized = true;
  }

  async discoverModels(): Promise<CodexModelCapability[]> {
    this.requireInitialized();
    this.executionCatalogObservation=null;
    const models: CodexModelCapability[] = [];
    const execution:CodexExecutionModelObservation={models:[],held:[]};let unambiguous=true;
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < 20; page++) {
      const result = record(await this.request("model/list", { cursor, includeHidden: false }));
      if (!Array.isArray(result?.data)) throw new Error("App Server model/list schema mismatch");
      for (const item of result.data) {
        const data = record(item);
        const model = string(data?.model);
        if (!model || seen.has(model)) {unambiguous=false;continue;}
        seen.add(model);
        const confirmed=confirmedExecutionModel(data!);
        if(confirmed)execution.models.push(confirmed);else execution.held.push({model,reason:"parameter-schema-unconfirmed"});
        const effortRows = Array.isArray(data?.supportedReasoningEfforts) ? data.supportedReasoningEfforts : [];
        models.push({ model,
          efforts: effortRows.map((x) => string(record(x)?.reasoningEffort)).filter((x): x is string => x !== null),
          inputModalities: Array.isArray(data?.inputModalities)
            ? data.inputModalities.filter((x): x is string => typeof x === "string") : [] });
      }
      if(result.nextCursor!==null&&(!string(result.nextCursor)))unambiguous=false;
      cursor = result.nextCursor === null ? null : string(result.nextCursor);
      if (!cursor) { this.catalog = models;this.executionCatalogObservation=unambiguous?structuredClone(execution):null;return models.map((m) => ({ ...m })); }
    }
    throw new Error("App Server model/list exceeded page limit");
  }
  /** No RPC, account authority or provider defaults are supplied by this read. */
  executionModelObservation():CodexExecutionModelObservation|null{return structuredClone(this.executionCatalogObservation);}
  /** Keep account email and other identity data out of the orchestration ledger. */
  async readAccountMode(): Promise<{ type: "chatgpt" | "apiKey" | "amazonBedrock" | null; requiresOpenaiAuth: boolean }> {
    this.requireInitialized();
    const result = record(await this.request("account/read", { refreshToken: false }).catch(() => {
      throw Error("App Server account/read unavailable");
    }));
    const account = result?.account === null ? null : record(result?.account);
    if (typeof result?.requiresOpenaiAuth !== "boolean" ||
        (result?.account !== null && (!account || !["chatgpt", "apiKey", "amazonBedrock"].includes(account.type as string))))
      throw new Error("App Server account/read schema mismatch");
    return { type: account?.type as "chatgpt" | "apiKey" | "amazonBedrock" ?? null,
      requiresOpenaiAuth: result.requiresOpenaiAuth };
  }

  /** The usage API returns the active backend account ID in newer protocols.
   * Only a server-owned keyed pseudonym may leave this method. Email, plan,
   * quota and raw account identity are neither returned nor used as a fallback. */
  async readChatgptAccountReference(pseudonym: (opaqueAccountId: string) => Promise<string>): Promise<string | null> {
    this.requireInitialized();
    try {
      const planner = this.options.nativePlanner;
      if (planner) {
        if (this.closedReason) throw Error("Planner connection closed");
        await planner.assertAccount();
        this.nativePlannerAccount ??= (async () => {
          const nonce = randomBytes(32).toString("hex");
          const id = parseAccountIdentityResponse(await this.request("account/identity/read", { nonce }), nonce);
          const reference = await pseudonym(id);
          if (!/^account-[0-9a-f]{64}$/.test(reference) || reference !== planner.accountRef) throw Error("Planner account differs");
          return reference;
        })();
        const reference = await this.nativePlannerAccount;
        await planner.assertAccount();
        if (this.closedReason) throw Error("Planner connection closed");
        return reference;
      }
      const mode = await this.readAccountMode();
      if (mode.type !== "chatgpt" || !mode.requiresOpenaiAuth) throw Error("Account route unavailable");
      const result = record(await this.request("account/rateLimits/read", {
        supportsLunaReserve: false, excludeResetCreditDetails: true,
      }));
      if (!result) throw Error("Account identity schema invalid");
      // Older servers and unavailable backend metadata remain explicitly
      // unverified. A configured route alias is never evidence of an account.
      const id = result.accountId;
      if (id === null || id === undefined) return null;
      if (typeof id !== "string" || !id.length || id.length > 512 || /[\s\x00-\x1f\x7f]/.test(id))
        throw Error("Account identity invalid");
      const reference = await pseudonym(id);
      if (!/^account-[0-9a-f]{64}$/.test(reference)) throw Error("Account pseudonym invalid");
      return reference;
    } catch {
      // RPC errors and a callback exception can contain provider identity.
      throw Error("App Server account identity unavailable");
    }
  }

  async startThread(options: CodexThreadOptions): Promise<CodexThreadIdentity> {
    return this.openThread(options, null);
  }

  async rotateThread(options: CodexThreadOptions, oldThreadId: string): Promise<CodexThreadIdentity> {
    this.assertQuiescent();
    if (this.identity?.threadId !== oldThreadId) throw new Error("resident provider conversation changed");
    return this.openThread(options, oldThreadId);
  }

  private registerDynamicTools(options: Pick<CodexThreadOptions, "dynamicTools" | "dynamicToolLimits">): void {
    const tools = options.dynamicTools ?? [];
    if (tools.length > 20 || (tools.length && !this.options.onDynamicToolCall) ||
        tools.some(tool => tool.type !== "function" || !/^[a-zA-Z0-9_]{1,80}$/.test(tool.name) ||
          !tool.description.trim() || tool.description.length > 2000 || !record(tool.inputSchema)) ||
        new Set(tools.map(tool => tool.name)).size !== tools.length || JSON.stringify(tools).length > 32_000)
      throw new Error("Dynamic tool registry invalid");
    const limits = options.dynamicToolLimits ?? {};
    if (!record(limits) || Object.entries(limits).some(([name, limit]) => !tools.some(tool => tool.name === name) ||
        !record(limit) || Object.keys(limit).length !== 2 || !Object.hasOwn(limit, "argumentBytes") || !Object.hasOwn(limit, "resultBytes") ||
        !Number.isSafeInteger(limit.argumentBytes) || limit.argumentBytes < 1 || limit.argumentBytes > 64_000 ||
        !Number.isSafeInteger(limit.resultBytes) || limit.resultBytes < 1 || limit.resultBytes > 64_000))
      throw new Error("Dynamic tool limits invalid");
    this.dynamicToolNames = new Set(tools.map(tool => tool.name));
    const ownLimits = new Map(Object.entries(limits));
    this.dynamicToolLimits = new Map(tools.map(tool => [tool.name,
      { ...(ownLimits.get(tool.name) ?? { argumentBytes: 8000, resultBytes: 24_000 }) }]));
  }

  private verifyResidentResponse(result: RecordValue | null, options: CodexThreadOptions): void {
    const thread = record(result?.thread), normalized = (value: unknown) => typeof value === "string"
      ? (process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value)) : null;
    if (normalized(result?.cwd) !== normalized(options.cwd) || normalized(thread?.cwd) !== normalized(options.cwd) ||
        record(thread?.status)?.type !== "idle" || thread?.ephemeral !== false || result?.approvalPolicy !== "on-request" ||
        result.approvalsReviewer !== "user" || record(result.sandbox)?.type !== "readOnly" || record(result.sandbox)?.networkAccess !== false ||
        result.reasoningEffort !== options.resident!.effort || thread.model !== options.model ||
        thread.modelProvider !== result.modelProvider || thread.reasoningEffort !== options.resident!.effort ||
        (options.resident!.modelProvider && result.modelProvider !== options.resident!.modelProvider))
      throw new Error("resident provider returned different directory, policy, effort or state");
  }

  private residentThreadConfig(effort: string) {
    return { model_reasoning_effort: effort,
      ...(this.options.nativePlanner ? {} : { sandbox_read_only: { network_access: false } }) };
  }

  async assertResearchToolAuthority(cwd:string,threadId:string|null=null):Promise<void>{
    // Read static effective config before asking for inventory, so a configured
    // MCP command is never started merely to discover that it was disallowed.
    const response=record(await this.request("config/read",{cwd,includeLayers:false}));
    const config=record(response?.config),features=record(config?.features),servers=record(config?.mcp_servers);
    if(!config||config.web_search!=="disabled"||!features||!servers||Object.keys(servers).length||
      RESEARCH_DISABLED_FEATURES.some(name=>features[name]!==false))
      throw Error("Research external tool authority is not disabled in effective configuration");
    const inventory=record(await this.request("mcpServerStatus/list",{threadId,limit:1,cursor:null}));
    if(!inventory||Object.keys(inventory).sort().join()!=="data,nextCursor"||!Array.isArray(inventory.data)||
      inventory.data.length||inventory.nextCursor!==null)
      throw Error("Research external tool inventory is not empty");
  }
  private async openThread(options: CodexThreadOptions, oldThreadId: string | null): Promise<CodexThreadIdentity> {
    this.requireInitialized();
    if (options.task && (options.sandbox !== "workspace-write" || options.resident || options.readOnlyContract ||
        options.dynamicTools?.length || !options.task.providerId ||
        (options.task.effort !== null && !this.catalog?.find(model => model.model === options.model)?.efforts.includes(options.task.effort))))
      throw Error("Versioned Task thread options invalid");
    if(options.readOnlyContract && (options.sandbox!=="read-only"||options.resident||options.dynamicTools?.length))
      throw Error("Research thread must be read-only without resident or dynamic tool authority");
    if(options.readOnlyContract)assertResearchDispatchIsolation();
    if ((this.identity && this.identity.threadId !== oldThreadId) || this.threadRequestPending || this.needsReconciliation || !options.cwd || !options.model) {
      throw new Error("thread already started, uncertain, or options missing");
    }
    if (!this.catalog?.some((x) => x.model === options.model)) {
      throw new Error(`requested model not in discovered account catalog: ${options.model}`);
    }
    this.registerDynamicTools(options);
    const tools = options.dynamicTools ?? [];
    this.threadRequestPending = true;
    try {
      if(options.readOnlyContract)await this.assertResearchToolAuthority(options.cwd);
      const result = record(await this.request("thread/start", {
        cwd: options.cwd, model: options.model, sandbox: options.sandbox,
        approvalPolicy: options.readOnlyContract ? "never" : "on-request", approvalsReviewer: "user",
        ...(options.resident ? { ephemeral: false, config: this.residentThreadConfig(options.resident.effort),
          ...(options.resident.modelProvider ? { modelProvider: options.resident.modelProvider } : {}) } :
          options.task ? { ephemeral: false, modelProvider: options.task.providerId, config: {
            sandbox_workspace_write: { network_access: false, exclude_tmpdir_env_var: true, exclude_slash_tmp: true },
            ...(options.task.effort !== null ? { model_reasoning_effort: options.task.effort } : {}) } } :
          options.readOnlyContract?{config:researchThreadConfig()}:{}),
        ...(options.instructions ? { baseInstructions: options.instructions } : {}),
        ...(tools.length ? { dynamicTools: structuredClone(tools) } : {}),
      }));
      const threadId = identityToken(record(result?.thread)?.id, "thread.id");
      const resolvedModel = requiredString(result?.model, "model");
      const modelProvider = identityToken(result?.modelProvider, "modelProvider");
      let observedEffort: string | null = null;
      if (options.task) {
        const sandbox = record(result?.sandbox), thread = record(result?.thread);
        const normalized = (path: unknown) => typeof path === "string" ?
          (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path)) : null;
        const reported = [result?.reasoningEffort, thread?.reasoningEffort].filter(value => value !== undefined);
        const observed = reported.filter(value => value !== null);
        const effort = observed[0];
        if (resolvedModel !== options.model || modelProvider !== options.task.providerId ||
            normalized(result?.cwd) !== normalized(options.cwd) || normalized(thread?.cwd) !== normalized(options.cwd) ||
            thread?.model !== options.model || thread?.modelProvider !== options.task.providerId ||
            result?.approvalPolicy !== "on-request" || result?.approvalsReviewer !== "user" ||
            sandbox?.type !== "workspaceWrite" || sandbox.networkAccess !== false ||
            sandbox.excludeTmpdirEnvVar !== true || sandbox.excludeSlashTmp !== true ||
            !Array.isArray(sandbox.writableRoots) || sandbox.writableRoots.some(root => normalized(root) !== normalized(options.cwd)) ||
            thread?.ephemeral !== false || !Array.isArray(thread.turns) || thread.turns.length ||
            options.task.effort !== null && observed.length === 0 ||
            reported.includes(null) && observed.length > 0 ||
            observed.some(value => typeof value !== "string" || value !== effort ||
              (options.task!.effort !== null ? value !== options.task!.effort :
                !this.catalog!.find(model => model.model === options.model)!.efforts.includes(value))))
          throw Error("Versioned Task provider returned different effective settings");
        observedEffort = typeof effort === "string" ? effort : null;
      }
      if(options.readOnlyContract && (result?.approvalPolicy!=="never" ||
        record(result?.sandbox)?.type!=="readOnly"||record(result?.sandbox)?.networkAccess!==false))
        throw Error("Research provider returned different sandbox, network or approval policy");
      if (options.resident) this.verifyResidentResponse(result, options);
      if (options.resident && (!Array.isArray(record(result?.thread)?.turns) || (record(result?.thread)!.turns as unknown[]).length))
        throw new Error("new resident conversation is not empty");
      if (oldThreadId && threadId === oldThreadId) throw new Error("provider did not create a new conversation");
      if (options.resident) {
        if (resolvedModel !== options.model) throw new Error("resident provider rerouted the requested model");
        // Codex 0.159.2 defers the rollout until history is written. An empty
        // thread/start response alone cannot be resumed after process exit.
        // This fixed developer context persists history without turn/start.
        // A missing ACK is uncertain; never inject or start again automatically.
        const persisted = record(await this.request("thread/inject_items", {
          threadId, items: [structuredClone(CODEX_RESIDENT_HISTORY_BOOTSTRAP.item)],
        }));
        if (!persisted || Object.keys(persisted).length) throw new Error("resident history persistence acknowledgement differs");
        await this.verifyResidentTurns(threadId, { ...options, resident: { ...options.resident, modelProvider } }, []);
        if (this.closedReason || this.needsReconciliation || this.activeTurnId || this.activeDynamicCalls.size || this.approvals.size)
          throw new Error("resident provider changed while persisting initial history");
      }
      this.identity = { threadId, requestedModel: options.model, resolvedModel,
        modelProvider,
        rerouted: resolvedModel !== options.model, ...(options.task ? { observedEffort } : {}) };
      this.residentObservation = options.resident ? { cwd: result!.cwd as string, model: resolvedModel,
        providerId: modelProvider, effort: result!.reasoningEffort as string } : null;
      this.researchCwd=options.readOnlyContract?options.cwd:null;
      this.hooks.reset(); this.drainHooks();
      return { ...this.identity };
    } catch (error) { this.needsReconciliation = true; throw error; }
    finally { this.threadRequestPending = false; }
  }

  async resumeThread(threadId: string, expectedModel: string, resident?: CodexThreadOptions): Promise<CodexThreadIdentity> {
    this.requireInitialized();
    if (this.activeTurnId || this.threadRequestPending || this.turnRequestPending || this.needsReconciliation ||
        (this.identity && this.identity.threadId !== threadId)) {
      throw new Error("active, uncertain, or mismatched thread needs reconciliation");
    }
    if (!threadId || !expectedModel || !this.catalog?.some((x) => x.model === expectedModel)) {
      throw new Error("resume ID/model missing from catalog");
    }
    this.threadRequestPending = true;
    try {
      if (resident) this.registerDynamicTools(resident);
      const result = record(await this.request("thread/resume", {
        threadId, model: expectedModel, approvalPolicy: "on-request", approvalsReviewer: "user",
        excludeTurns: true,
        ...(resident ? { cwd: resident.cwd, modelProvider: resident.resident!.modelProvider, sandbox: "read-only",
          config: this.residentThreadConfig(resident.resident!.effort), baseInstructions: resident.instructions ?? null } : {}),
      }));
      const returnedId = identityToken(record(result?.thread)?.id, "thread.id");
      if (returnedId !== threadId) throw new Error("resumed thread ID mismatch");
      const resolvedModel = requiredString(result?.model, "model");
      if (resident) this.verifyResidentResponse(result, resident);
      this.identity = { threadId, requestedModel: expectedModel, resolvedModel,
        modelProvider: identityToken(result?.modelProvider, "modelProvider"),
        rerouted: resolvedModel !== expectedModel };
      this.residentObservation = resident ? { cwd: result!.cwd as string, model: resolvedModel,
        providerId: this.identity.modelProvider, effort: result!.reasoningEffort as string } : null;
      this.hooks.reset(); this.drainHooks();
      // A resumed thread may still have an active turn or unobserved writes.
      this.needsReconciliation = true;
      return { ...this.identity };
    } catch (error) { this.needsReconciliation = true; throw error; }
    finally { this.threadRequestPending = false; }
  }

  /** Compare all provider turns with the signed local terminal records before allowing continuation. */
  async verifyResidentTurns(threadId: string, expected: CodexThreadOptions, turns: Array<{ id: string; status: string }>): Promise<void> {
    const read = record(await this.request("thread/read", { threadId, includeTurns: false })), thread = record(read?.thread);
    const normalize = (value: unknown) => typeof value === "string" ? (process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value)) : null;
    if (thread?.id !== threadId || thread.ephemeral !== false || normalize(thread.cwd) !== normalize(expected.cwd) ||
        thread.modelProvider !== expected.resident!.modelProvider || thread.model !== expected.model ||
        thread.reasoningEffort !== expected.resident!.effort || !["idle", "notLoaded"].includes(String(record(thread.status)?.type)))
      throw new Error("saved provider conversation identity or state differs");
    const observed: Array<{ id: string; status: string }> = [], cursors = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 100; page++) {
      const result = record(await this.request("thread/turns/list", { threadId, cursor, limit: 100, sortDirection: "desc", itemsView: "notLoaded" }));
      if (!Array.isArray(result?.data) || (result.nextCursor !== null && typeof result.nextCursor !== "string")) throw new Error("provider turn inventory unavailable");
      for (const row of result.data) {
        const value = record(row), id = requiredString(value?.id, "turn.id"), status = String(value?.status);
        if (!["completed", "failed", "interrupted"].includes(status)) throw new Error("provider conversation has an unresolved turn");
        observed.push({ id, status });
      }
      if (result.nextCursor === null) {
        if (new Set(observed.map(turn => turn.id)).size !== observed.length ||
            !isDeepStrictEqual(observed.sort((a, b) => a.id.localeCompare(b.id)), [...turns].sort((a, b) => a.id.localeCompare(b.id))))
          throw new Error("provider turns differ from local terminal evidence");
        return;
      }
      if (cursors.has(result.nextCursor)) throw new Error("provider turn inventory cursor repeated");
      cursor = result.nextCursor; cursors.add(cursor);
    }
    throw new Error("provider turn inventory exceeds reconciliation limit");
  }

  supportsImageInput() {
    return this.catalog?.some(model => model.model === this.identity?.requestedModel && model.inputModalities.includes("text") &&
      model.inputModalities.includes("image")) === true;
  }

  async startTurn(text: string, effort: string | null, image?: Buffer): Promise<string> {
    this.requireInitialized();
    const identity = this.identity;
    if (!identity || this.dispatchBlocked || this.activeTurnId || this.threadRequestPending ||
        this.turnRequestPending || this.activeDynamicCalls.size > 0 || !text || (effort !== null && !effort)) {
      throw new Error("turn cannot start: missing identity, capability, or reconciliation");
    }
    const capability = this.catalog?.find((x) => x.model === identity.requestedModel);
    if (this.residentObservation && effort !== this.residentObservation.effort)
      throw Error("Resident turn effort differs from observed thread settings");
    if (!capability || effort !== null && !capability.efforts.includes(effort)) throw new Error(`effort not supported: ${effort}`);
    if (!capability.inputModalities.includes("text")) throw new Error("model does not support text input");
    if (image && (!this.supportsImageInput() || !Buffer.isBuffer(image) || !image.length || image.length > maxTask3BridgeImageBytes))
      throw new Error("PNG input is unavailable for this model or exceeds the transport limit");
    this.turnRequestPending = true;
    this.pendingSafety = []; this.pendingSafetyBytes = 0;
    this.dynamicCalls.clear();
    try {
      if(this.researchCwd)assertResearchDispatchIsolation();
      const result = record(await this.request("turn/start", {
        threadId: identity.threadId, input: [{ type: "text", text, text_elements: [] },
          ...(image ? [{ type: "image", url: "data:image/png;base64," + image.toString("base64") }] : [])], ...(effort !== null ? { effort } : {}),
      }));
      const turnId = requiredString(record(result?.turn)?.id, "turn.id");
      if (this.needsReconciliation || (this.activeTurnId && this.activeTurnId !== turnId)) {
        throw new Error("turn/start response conflicts with observed provider state");
      }
      const existing = this.observations.get(turnId);
      if (!existing) this.observations.set(turnId, { turnId, status: "inProgress", finalText: null,
        contextInputTokens: null, contextWindow: null, lastUsage: null });
      if (!existing || existing.status === "inProgress") this.activeTurnId = turnId;
      const pending = this.pendingSafety; this.pendingSafety = []; this.pendingSafetyBytes = 0;
      for (const notice of pending) {
        if (notice.turnId !== turnId) { this.invalidateSafety(); throw Error("Provider safety notice turn differs from response"); }
        this.applySafety(notice, true);
      }
      this.drainHooks();
      if (this.safetyInvalid) throw Error("Provider safety notice invalid; outcome needs reconciliation");
      return turnId;
    } catch (error) { this.needsReconciliation = true; throw error; }
    finally { this.turnRequestPending = false; }
  }

  async interrupt(): Promise<void> {
    const threadId = this.identity?.threadId;
    const turnId = this.activeTurnId;
    if (!threadId || !turnId) throw new Error("no active turn to interrupt");
    try { await this.request("turn/interrupt", { threadId, turnId }); }
    catch (error) { this.needsReconciliation = true; throw error; }
  }

  waitForTurn(turnId: string, timeoutMs: number): Promise<CodexTurnObservation> {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
      return Promise.reject(new Error("turn wait timeout invalid"));
    }
    const observation = this.observations.get(turnId);
    if (this.safetyInvalid) return Promise.reject(new Error("Provider safety notice invalid; outcome needs reconciliation"));
    if (this.hooksInvalid) return Promise.reject(new Error("Provider hook notice invalid; outcome needs reconciliation"));
    if (this.identity?.rerouted) return Promise.reject(new Error("model rerouted during turn"));
    if (!observation || (turnId !== this.activeTurnId && observation.status === "inProgress")) {
      return Promise.reject(new Error("turn ID is not active or known"));
    }
    if (observation.status !== "inProgress") return Promise.resolve(structuredClone(observation));
    if (this.closedReason) return Promise.reject(this.closedReason);
    if (this.turnWaiters.has(turnId)) return Promise.reject(new Error("turn already has a waiter"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.turnWaiters.delete(turnId);
        this.needsReconciliation = true;
        reject(new Error(`turn completion timeout: ${turnId}; outcome unknown`));
      }, timeoutMs);
      this.turnWaiters.set(turnId, { resolve, reject, timer });
    });
  }

  /** Keep the Master's claim until every accepted host tool finishes. Never cancels a tool. */
  async waitForTurnOperations(turnId: string, timeoutMs: number): Promise<CodexTurnObservation> {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error("tool drain timeout invalid");
    const threadId = this.identity?.threadId;
    const terminal = this.getObservation(turnId);
    if (!threadId || !terminal || !["completed", "failed", "interrupted"].includes(terminal.status) ||
        this.activeTurnId || this.turnRequestPending || this.threadRequestPending || this.dispatchBlocked)
      throw new Error("turn tool settlement requires a known terminal identity");
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all([...this.activeDynamicCalls]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            this.needsReconciliation = true;
            reject(new Error(`host tool settlement timeout: ${turnId}; side effects need reconciliation`));
          }, timeoutMs);
        }),
      ]);
      const current = this.getObservation(turnId);
      if (this.identity?.threadId !== threadId || this.dispatchBlocked || this.activeTurnId ||
          this.activeDynamicCalls.size > 0 || !current || current.status !== terminal.status ||
          current.finalText !== terminal.finalText)
        throw new Error("turn identity, result or host operations changed during settlement");
      return current;
    } catch (error) {
      this.needsReconciliation = true;
      throw error;
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Read provider metadata only. This never clears reconciliation or accepts artifacts. */
  async inspectProviderTurn(threadId: string, turnId: string,
                            maxPages = 20, expected?: {cwd:string;modelProvider:string;model?:string;reasoningEffort?:string|null}): Promise<CodexProviderTurnInspection> {
    this.requireInitialized();
    if (!threadId || !turnId || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 100 ||
        this.closedReason || this.threadRequestPending || this.turnRequestPending ||
        (this.identity && this.identity.threadId !== threadId)) {
      throw new Error("provider turn inspection unavailable or identity mismatch");
    }
    const read = record(await this.request("thread/read", {
      threadId, includeTurns: false,
    }));
    if (requiredString(record(read?.thread)?.id, "thread.id") !== threadId) {
      throw new Error("provider thread/read identity mismatch");
    }
    const thread=record(read?.thread);
    const snapshotChain = new MetadataSnapshotChain();
    if (this.metadataSnapshotRequired) {
      const proof = parseMetadataSnapshot(read?.metadataSnapshot, threadId, false);
      assertSnapshotMetadata(proof, thread); snapshotChain.accept(proof);
    }
    if(expected && (thread?.modelProvider!==expected.modelProvider || (expected.model !== undefined && thread?.model !== expected.model) ||
      (expected.reasoningEffort !== undefined && thread?.reasoningEffort !== expected.reasoningEffort) ||
      typeof thread.cwd!=="string" || metadataPathIdentity(thread.cwd)!==metadataPathIdentity(expected.cwd)))
      throw new Error("provider thread checkout or provider differs from registered Task");
    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    for (let page = 1; page <= maxPages; page++) {
      const result = record(await this.request("thread/turns/list", {
        threadId, cursor, limit: 100, sortDirection: "desc", itemsView: "notLoaded",
      }));
      if (!Array.isArray(result?.data) ||
          !(result.nextCursor === null || string(result.nextCursor))) {
        throw new Error("App Server thread/turns/list schema mismatch");
      }
      if (this.metadataSnapshotRequired) snapshotChain.accept(parseMetadataSnapshot(result.metadataSnapshot, threadId, true));
      for (const item of result.data) {
        const turn = record(item);
        const id = requiredString(turn?.id, "turn.id");
        const status = turn?.status;
        if (status !== "inProgress" && status !== "completed" &&
            status !== "failed" && status !== "interrupted") {
          throw new Error("App Server turn status unknown; reconciliation remains required");
        }
        if (id === turnId) {
          return { threadId, turnId, found: true, status, pagesRead: page,
            completeSearch: true, observedAtMs: this.now(), source: "thread/turns/list",
            ...(snapshotChain.snapshot ? {metadataSnapshot:snapshotChain.snapshot} : {}) };
        }
      }
      if (result.nextCursor === null) {
        return { threadId, turnId, found: false, status: null, pagesRead: page,
          completeSearch: true, observedAtMs: this.now(), source: "thread/turns/list",
          ...(snapshotChain.snapshot ? {metadataSnapshot:snapshotChain.snapshot} : {}) };
      }
      cursor = result.nextCursor as string;
      if (seenCursors.has(cursor)) throw new Error("App Server turn cursor repeated");
      seenCursors.add(cursor);
    }
    return { threadId, turnId, found: false, status: null, pagesRead: maxPages,
      completeSearch: false, observedAtMs: this.now(), source: "thread/turns/list",
      ...(snapshotChain.snapshot ? {metadataSnapshot:snapshotChain.snapshot} : {}) };
  }

  /** Reconciliation is external and must compare provider state and local artifacts first. */
  async inspectProviderTurnProcessSafety(threadId:string,turnId:string,expected:{cwd:string;modelProvider:string;model?:string;reasoningEffort?:string|null}):Promise<CodexProviderTurnInspection & {
    processSafety:{source:"thread/items/list";complete:boolean;inventoryComplete:boolean;currentSelectionVerified:boolean;pagesRead:number;itemCount:number;itemTypes:string[];sha256:string;noExecutableItems:boolean;metadataSnapshotConsistent?:boolean}
  }>{
    const before=await this.inspectProviderTurn(threadId,turnId,20,expected);
    const snapshotChain = new MetadataSnapshotChain();
    if (before.metadataSnapshot) snapshotChain.accept(before.metadataSnapshot);
    const passive=new Set(["agentMessage","userMessage","reasoning","plan","contextCompaction"]);
    const inventory=async()=>{
      const types=new Set<string>(),ids=new Set<string>(),cursors=new Set<string>(),metadata:unknown[]=[];
      let cursor:string|null=null,complete=false,pagesRead=0,noExecutableItems=true;
      for(let page=1;page<=20;page++){
        const result=record(await this.request("thread/items/list",{threadId,turnId,cursor,limit:100,sortDirection:"asc"}));
        if(!Array.isArray(result?.data)||result.data.length>100||!(result.nextCursor===null||string(result.nextCursor)))throw Error("Provider item inspection schema mismatch");
        if (this.metadataSnapshotRequired) snapshotChain.accept(parseMetadataSnapshot(result.metadataSnapshot, threadId, true));
        pagesRead=page;
        for(const raw of result.data){const entry=record(raw),item=record(entry?.item);
          if(entry?.turnId!==turnId)throw Error("Provider item belongs to another turn");
          const id=requiredString(item?.id,"item.id"),type=requiredString(item?.type,"item.type");
          if(ids.has(id))throw Error("Provider item inspection duplicated an item");
          ids.add(id);types.add(type);metadata.push([id,type]);if(!passive.has(type))noExecutableItems=false;
        }
        if(result.nextCursor===null){complete=true;break}
        cursor=result.nextCursor as string;if(cursors.has(cursor))throw Error("Provider item cursor repeated");cursors.add(cursor);
      }
      return {complete,pagesRead,itemCount:ids.size,itemTypes:[...types].sort(),metadata,noExecutableItems};
    };
    const opening=before.found&&before.completeSearch?await inventory():null;
    const closing=opening?.complete?await inventory():null;
    const after=await this.inspectProviderTurn(threadId,turnId,20,expected);
    if (after.metadataSnapshot) snapshotChain.accept(after.metadataSnapshot);
    const inventoryComplete=Boolean(opening?.complete&&closing?.complete&&isDeepStrictEqual(opening.metadata,closing.metadata)&&
      after.found===before.found&&after.status===before.status&&after.completeSearch);
    const currentSelectionVerified=this.initialized&&this.providerCurrentSelectionVerified&&this.closedReason===null;
    const complete=inventoryComplete&&currentSelectionVerified;
    // This is an absence check, not a claim that a tool's descendants exited.
    return {...after,processSafety:{source:"thread/items/list",complete,inventoryComplete,currentSelectionVerified,pagesRead:Math.max(opening?.pagesRead??0,closing?.pagesRead??0),
      itemCount:closing?.itemCount??opening?.itemCount??0,itemTypes:closing?.itemTypes??opening?.itemTypes??[],
      sha256:createHash("sha256").update(JSON.stringify(closing?.metadata??opening?.metadata??[])).digest("hex"),
      noExecutableItems:complete&&Boolean(opening?.noExecutableItems&&closing?.noExecutableItems),
      ...(this.metadataSnapshotRequired ? {metadataSnapshotConsistent:inventoryComplete&&Boolean(snapshotChain.snapshot?.historyRevision)} : {})}};
  }

  /** Reconciliation is external and must compare provider state and local artifacts first. */
  markReconciled(threadId: string, turnId: string | null, evidenceRef: string): void {
    if (!this.needsReconciliation || this.threadRequestPending || this.turnRequestPending ||
        this.identity?.threadId !== threadId ||
        (turnId !== null && this.activeTurnId !== turnId) || !evidenceRef) {
      throw new Error("reconciliation identity mismatch");
    }
    this.needsReconciliation = false;
    this.activeTurnId = null;
  }

  answerApproval(expected: CodexApprovalRequest, allow: boolean): void {
    const key = `${typeof expected.id}:${expected.id}`;
    const stored = this.approvals.get(key);
    if (stored && this.now() > stored.expiresAtMs) {
      this.transport.respond(stored.id, { decision: "decline" });
      this.approvals.delete(key);
      const timer = this.approvalTimers.get(key);
      if (timer) clearTimeout(timer);
      this.approvalTimers.delete(key);
      throw new Error("approval expired");
    }
    if (!stored ||
        this.activeTurnId !== stored.turnId || this.identity?.threadId !== stored.threadId ||
        stored.method !== expected.method || stored.threadId !== expected.threadId ||
        stored.turnId !== expected.turnId || stored.itemId !== expected.itemId ||
        stored.target !== expected.target || stored.expiresAtMs !== expected.expiresAtMs ||
        stored.targetKnown !== expected.targetKnown || stored.cwd !== expected.cwd) {
      throw new Error("approval is stale or mismatched");
    }
    if (allow && !stored.targetKnown) throw new Error("approval operation target is unavailable");
    this.transport.respond(stored.id, { decision: allow ? "accept" : "decline" });
    this.approvals.delete(key);
    const timer = this.approvalTimers.get(key);
    if (timer) clearTimeout(timer);
    this.approvalTimers.delete(key);
  }

  close(reason?: Error): void { this.transport.close(reason); }

  private requireInitialized(): void {
    if (!this.initialized) throw new Error("App Server initialize required");
  }

  private onNotification(method: string, params: unknown): void {
    if (method.startsWith("account/")) {
      this.options.onNotice?.("account/metadata", { redacted: true });
      return;
    }
    const p = record(params);
    const threadId = string(p?.threadId);
    const turnId = string(p?.turnId) ?? string(record(p?.turn)?.id);
    if (isProviderHookMethod(method)) {
      if (this.closedReason !== null || this.hooksInvalid || !this.identity && !this.threadRequestPending) return;
      if (!this.threadRequestPending && threadId && threadId !== this.identity?.threadId) return;
      try {
        const notice = parseProviderHookNotice(method, params);
        if (this.threadRequestPending || this.turnRequestPending && notice.turnId !== null) {
          const bytes = Buffer.byteLength(JSON.stringify(notice));
          if (this.pendingHooks.length + this.pendingSafety.length >= 128 || this.pendingHookBytes + this.pendingSafetyBytes + bytes > 4 * 1024 * 1024) throw Error();
          this.pendingHooks.push(notice); this.pendingHookBytes += bytes;
        } else this.applyHook(notice);
      } catch { this.invalidateHooks(); }
      return;
    }
    if (isProviderSafetyMethod(method)) {
      if (this.safetyInvalid) return;
      // Other-thread metadata cannot affect this process's selected conversation.
      if (!this.identity || threadId && threadId !== this.identity.threadId) return;
      try {
        const notice = parseProviderSafetyNotice(method, params);
        const known = this.observations.get(notice.turnId);
        if (known && known.status !== "inProgress") return;
        if (this.turnRequestPending) {
          const bytes = Buffer.byteLength(JSON.stringify(notice));
          if (this.pendingSafety.length + this.pendingHooks.length >= 128 || this.pendingSafetyBytes + this.pendingHookBytes + bytes > 4 * 1024 * 1024) throw Error();
          this.pendingSafety.push(notice); this.pendingSafetyBytes += bytes;
        } else this.applySafety(notice);
      } catch { this.invalidateSafety(); }
      return;
    }
    // Turn-scoped events must name the exact thread. A malformed or foreign
    // notification may still be reported, but it cannot complete this run.
    if (method === "model/rerouted" || method === "turn/started" ||
        method === "turn/completed" || method === "item/completed" ||
        method === "thread/tokenUsage/updated") {
      if (!this.identity || threadId !== this.identity.threadId) {
        this.options.onNotice?.(method, params);
        return;
      }
    }
    if ((method === "item/completed" || method === "thread/tokenUsage/updated") && turnId &&
        ((this.activeTurnId && this.activeTurnId !== turnId) ||
         (!this.activeTurnId && !this.turnRequestPending && !this.observations.has(turnId)))) {
      this.needsReconciliation = true;
    }
    if (method === "model/rerouted" && turnId && this.identity) {
      const toModel = string(p?.toModel);
      if (toModel) this.identity.resolvedModel = toModel;
      this.identity.rerouted = true;
      this.needsReconciliation = true;
      const waiter = this.turnWaiters.get(turnId);
      if (waiter) {
        this.turnWaiters.delete(turnId);
        clearTimeout(waiter.timer);
        waiter.reject(new Error("model rerouted during turn"));
      }
    } else if (method === "turn/started" && turnId) {
      if (!this.turnRequestPending && this.activeTurnId !== turnId) this.needsReconciliation = true;
      if (this.activeTurnId && this.activeTurnId !== turnId) this.needsReconciliation = true;
      if (!this.activeTurnId) this.activeTurnId = turnId;
      if (!this.observations.has(turnId)) this.observations.set(turnId, { turnId,
        status: "inProgress", finalText: null, contextInputTokens: null,
        contextWindow: null, lastUsage: null });
    } else if (method === "turn/completed" && turnId) {
      if ((this.activeTurnId && this.activeTurnId !== turnId) ||
          (!this.activeTurnId && !this.turnRequestPending && !this.observations.has(turnId))) {
        this.needsReconciliation = true;
      }
      const status = string(record(p?.turn)?.status);
      const observation = this.observations.get(turnId) ?? { turnId, status: "unknown" as const,
        finalText: null, contextInputTokens: null, contextWindow: null, lastUsage: null };
      observation.status = status === "completed" || status === "failed" || status === "interrupted"
        ? status : "unknown";
      if (observation.status === "unknown") this.needsReconciliation = true;
      this.observations.set(turnId, observation);
      if (this.activeTurnId === turnId) this.activeTurnId = null;
      for (const [key, approval] of this.approvals) {
        if (approval.turnId !== turnId) continue;
        this.approvals.delete(key);
        const timer = this.approvalTimers.get(key);
        if (timer) clearTimeout(timer);
        this.approvalTimers.delete(key);
        try { this.transport.respond(approval.id, { decision: "decline" }); }
        catch { /* Stream closure will invalidate the pending request. */ }
      }
      const waiter = this.turnWaiters.get(turnId);
      if (waiter) {
        this.turnWaiters.delete(turnId);
        clearTimeout(waiter.timer);
        if (this.identity?.rerouted) waiter.reject(new Error("model rerouted during turn"));
        else if (this.safetyInvalid) waiter.reject(new Error("Provider safety notice invalid; outcome needs reconciliation"));
        else if (this.hooksInvalid) waiter.reject(new Error("Provider hook notice invalid; outcome needs reconciliation"));
        else waiter.resolve(structuredClone(observation));
      }
    } else if (method === "item/completed" && turnId) {
      const item = record(p?.item);
      if (item?.type === "agentMessage" && item.phase === "final_answer" && typeof item.text === "string") {
        // A final item can arrive in the same chunk as the turn/start response,
        // before startTurn has created its observation.
        const observation = this.observations.get(turnId) ?? { turnId,
          status: "inProgress" as const, finalText: null, contextInputTokens: null,
          contextWindow: null, lastUsage: null };
        observation.finalText = item.text;
        this.observations.set(turnId, observation);
      }
    } else if (method === "thread/tokenUsage/updated" && turnId) {
      const usage = record(p?.tokenUsage);
      const last = record(usage?.last);
      const observation = this.observations.get(turnId);
      if (observation && last) {
        const window = usage?.modelContextWindow;
        observation.contextInputTokens = Number.isSafeInteger(last.inputTokens) &&
          (last.inputTokens as number) >= 0 ? last.inputTokens as number : null;
        observation.contextWindow = typeof window === "number" &&
          Number.isSafeInteger(window) && window > 0 ? window : null;
        observation.lastUsage = { ...last };
      }
    }
    this.options.onNotice?.(method, params);
  }

  private invalidateSafety(): void {
    this.safetyInvalid = true; this.needsReconciliation = true;
    this.pendingSafety = []; this.pendingSafetyBytes = 0;
    for (const [id, waiter] of this.turnWaiters) {
      this.turnWaiters.delete(id); clearTimeout(waiter.timer);
      waiter.reject(new Error("Provider safety notice invalid; outcome needs reconciliation"));
    }
  }
  private invalidateHooks(): void {
    this.hooksInvalid = true; this.needsReconciliation = true;
    this.pendingHooks = []; this.pendingHookBytes = 0;
    for (const [id, waiter] of this.turnWaiters) {
      this.turnWaiters.delete(id); clearTimeout(waiter.timer);
      waiter.reject(new Error("Provider hook notice invalid; outcome needs reconciliation"));
    }
  }
  private drainHooks(): void {
    const pending = this.pendingHooks; this.pendingHooks = []; this.pendingHookBytes = 0;
    try { for (const notice of pending) this.applyHook(notice); }
    catch { this.invalidateHooks(); }
    if (this.hooksInvalid) throw Error("Provider hook notice invalid; outcome needs reconciliation");
  }
  private applyHook(notice: ProviderHookNotice): void {
    if (this.hooksInvalid || notice.threadId !== this.identity?.threadId || notice.turnId !== null && !this.observations.has(notice.turnId)) throw Error();
    const sequence = this.hooks.accept(notice);
    try { this.options.onNotice?.(notice.method, { threadId: notice.threadId, turnId: notice.turnId, sequence }); }
    catch { /* Display failure cannot change a provider or hook outcome. */ }
  }
  private applySafety(notice: ProviderSafetyNotice, confirmedEarly = false): void {
    const observation = this.observations.get(notice.turnId);
    if (observation && observation.status !== "inProgress" && !confirmedEarly) return;
    if (this.safetyInvalid || !observation || (observation.status === "inProgress" ? this.activeTurnId !== notice.turnId : !confirmedEarly || this.activeTurnId !== null) || this.identity?.threadId !== notice.threadId ||
        "buffering" in notice && notice.buffering.model !== this.identity.resolvedModel) { this.invalidateSafety(); return; }
    const next = updateProviderTurnSafety(observation.safety, notice);
    if (isDeepStrictEqual(observation.safety, next)) return;
    observation.safety = next;
    // Notify only after exact response identity and immutable observation agree.
    try { this.options.onNotice?.(notice.method, { threadId: notice.threadId, turnId: notice.turnId }); }
    catch { /* A display observer cannot change a validated provider outcome. */ }
  }

  private onServerRequest(id: string | number, method: string, params: unknown): void {
    if (method === "item/tool/call") { this.onDynamicToolRequest(id, params); return; }
    if (method !== "item/commandExecution/requestApproval" &&
        method !== "item/fileChange/requestApproval") {
      this.transport.rejectServerRequest(id, -32601, "Unsupported server request");
      return;
    }
    const p = record(params);
    const threadId = string(p?.threadId);
    const turnId = string(p?.turnId);
    const itemId = string(p?.itemId);
    if (!threadId || !turnId || !itemId || threadId !== this.identity?.threadId ||
        turnId !== this.activeTurnId) {
      this.transport.rejectServerRequest(id, -32602, "Approval identity mismatch");
      return;
    }
    const concreteTarget = method === "item/commandExecution/requestApproval"
      ? string(p?.command) : string(p?.grantRoot);
    const target = concreteTarget ?? itemId;
    const approval: CodexApprovalRequest = { id, method, threadId, turnId, itemId,
      target, targetKnown: concreteTarget !== null, cwd: string(p?.cwd),
      expiresAtMs: this.now() + this.approvalTtlMs };
    const key = `${typeof id}:${id}`;
    if (!this.options.onApproval) {
      this.transport.respond(id, { decision: "decline" });
      return;
    }
    if (this.approvals.has(key)) {
      this.transport.rejectServerRequest(id, -32602, "Duplicate approval ID");
      return;
    }
    this.approvals.set(key, approval);
    const timer = setTimeout(() => {
      if (!this.approvals.has(key)) return;
      this.approvals.delete(key);
      this.approvalTimers.delete(key);
      try { this.transport.respond(id, { decision: "decline" }); }
      catch { /* The transport may have closed while the timer fired. */ }
    }, this.approvalTtlMs);
    this.approvalTimers.set(key, timer);
    try { this.options.onApproval?.({ ...approval }); }
    catch {
      this.approvals.delete(key);
      clearTimeout(timer);
      this.approvalTimers.delete(key);
      this.transport.rejectServerRequest(id, -32603, "Approval handler failed");
    }
  }
  private onDynamicToolRequest(id: string | number, params: unknown): void {
    const value = record(params), threadId = string(value?.threadId), turnId = string(value?.turnId);
    const callId = string(value?.callId), tool = string(value?.tool);
    const limits = tool ? this.dynamicToolLimits.get(tool) : undefined;
    if (!this.options.onDynamicToolCall || !threadId || !turnId || !callId || callId.length > 200 ||
        !tool || !this.dynamicToolNames.has(tool) || (value?.namespace !== null && value?.namespace !== undefined) ||
        threadId !== this.identity?.threadId || turnId !== this.activeTurnId || this.dispatchBlocked ||
        !limits || value?.arguments === undefined || Buffer.byteLength(JSON.stringify(value.arguments)) > limits.argumentBytes) {
      this.transport.rejectServerRequest(id, -32602, "Dynamic tool identity, registry or arguments mismatch");
      return;
    }
    const key = `${turnId}:${callId}`, fingerprint = JSON.stringify({ tool, arguments: value.arguments });
    const previous = this.dynamicCalls.get(key);
    if ((previous && previous.fingerprint !== fingerprint) || (!previous && this.dynamicCalls.size >= 128)) {
      this.transport.rejectServerRequest(id, -32602, "Dynamic call ID reused or turn call limit reached");
      return;
    }
    const authority: CodexDynamicCallAuthority = Object.freeze({ kind: "live-codex-tool-call" });
    let live = true;
    activeCallChecks.set(authority, call => {
      if (!live || this.dispatchBlocked || this.activeTurnId !== turnId || this.identity?.threadId !== threadId ||
          this.dynamicCalls.get(key)?.fingerprint !== fingerprint || call.threadId !== threadId || call.turnId !== turnId ||
          call.callId !== callId || call.tool !== tool || JSON.stringify(call.arguments) !== JSON.stringify(value.arguments))
        throw Error("Dynamic tool call is no longer active");
    });
    liveCalls.set(authority, () => {
      if (!live || this.dispatchBlocked || this.activeTurnId !== turnId || this.identity?.threadId !== threadId ||
          this.dynamicCalls.get(key)?.fingerprint !== fingerprint || !this.residentObservation)
        throw Error("Dynamic tool call is no longer active or lacks observed resident settings");
      return { threadId, turnId, callId, tool, ...this.residentObservation,
        argumentsSha256: createHash("sha256").update(JSON.stringify(value.arguments)).digest("hex") };
    });
    const result = previous?.result ?? Promise.resolve().then(() => {
      if (this.dispatchBlocked || this.activeTurnId !== turnId || this.identity?.threadId !== threadId)
        throw new Error("Dynamic tool call is no longer active");
      return this.options.onDynamicToolCall!({ threadId, turnId, callId, tool, arguments: structuredClone(value.arguments) }, authority);
    }).then(result => {
        if (!result || typeof result.success !== "boolean" || typeof result.text !== "string" ||
            Buffer.byteLength(result.text) > limits.resultBytes) throw new Error("Dynamic result invalid or exceeds limit");
        return result;
      }).catch(() => ({ success: false,
        text: "Task操作の結果を確認できません。再委任せず、Task画面で現在の状態を確認してください。" })).finally(() => {
          live = false; liveCalls.delete(authority); activeCallChecks.delete(authority);
        });
    if (!previous) {
      this.dynamicCalls.set(key, { fingerprint, result });
      this.activeDynamicCalls.add(result);
      void result.then(() => this.activeDynamicCalls.delete(result));
    }
    void result.then(result => {
      try { this.transport.respond(id, { contentItems: [{ type: "inputText", text: result.text }], success: result.success }); }
      catch { /* A disconnected provider must inspect durable Task state before another dispatch. */ }
    });
  }
}

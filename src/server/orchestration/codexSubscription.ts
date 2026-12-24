import { spawn, execFile, type ChildProcessWithoutNullStreams } from "node:child_process";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve, dirname, delimiter } from "node:path";
import { promisify } from "node:util";
import { AppServerTransport, AppServerRemoteError, AppServerTimeoutError } from "../master/appServerTransport.ts";
import { managedCodex } from "../backends/managedCli.ts";
import { probeOfficialCli, cliEnvironment, codexConnectionArgs, codexInitialize, matchesCodexVersion, selectCodexConnection } from "../backends/officialCli.ts";
import { confirmedExecutionModel, type CodexModelCapability } from "../master/appServerClient.ts";
import { TASK3_RUNTIME_PROFILE, verifyTask3RuntimePackage } from "../master/task3RuntimePackage.ts";
import { enrollManagedSubscriptionAccount, readManagedAccountEnrollment, assertManagedEnrollmentAvailable, ManagedAccountEnrollmentError,
  readSavedManagedSubscriptionSelection, assertSavedManagedSubscriptionSelection, type SavedManagedSubscriptionSelection, type ManagedAccountEnrollment } from "./codexAccountEnrollment.ts";
import { nativeTask3ExecutionCatalog, residentTask3PlanningCatalog } from "./codexExecutionCatalog.ts";
import { savedSetupCodexCatalog } from "./modelRegistry.ts";

const exec = promisify(execFile);
const LOGIN_TIMEOUT_MS = 15 * 60_000;
type Row = Record<string, unknown>;
const row = (v: unknown): Row => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const token = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/.test(v);
export type SubscriptionModel = { model: string; name: string; efforts: string[]; defaultEffort: string; isDefault: boolean };
export type SmokeResult = { outcome: "passed" | "failed" | "unknown"; model: string; at: string; durationMs: number };
type CliSelection = Awaited<ReturnType<typeof selectCodexConnection>> |
  { executable:string; version:string; decision:"managed" };
export type SubscriptionStatus = {
  phase: "disconnected" | "ready" | "login" | "checking" | "testing" | "running" | "error" | "closed";
  account: "chatgpt" | "other" | null; plan: string | null; models: SubscriptionModel[];
  login: { url: string; expiresAt: number } | null; smoke: SmokeResult | null; message: string | null;
  taskExecutionEnabled: false;
  diagnostic?: { stage: string; remoteCode?: number; detail: string };
  selectedAccount?: { ready: true; selectionRef: string };
  setupExecutable?: string;
  cliSelection?: Pick<CliSelection, "version" | "decision">;
  startupRestore?: "checking" | "ready" | "not-saved" | "held";
};
export interface ManagedSubscriptionSource { readonly schema: "negi-managed-subscription-source/1" }
export interface ManagedSubscriptionTaskAccount { readonly schema: "negi-managed-subscription-task-account/1" }
type NativeConnection = { transport: Pick<AppServerTransport, "request" | "notify" | "close">; stop: () => Promise<void> };
// Keep CLI output, account data and OS paths out of the status response.
const startupFailure = new WeakMap<NativeConnection, () => string | undefined>();
const nativeRoots = new WeakMap<object, string>();
const managedSources = new WeakMap<object, { root: string; signal: AbortSignal; assertActive(): void; savedSelection?: SavedManagedSubscriptionSelection }>();
const managedTaskAccounts = new WeakMap<object, { enrollment: ManagedAccountEnrollment; signal: AbortSignal; assertActive(): void }>();
export function readManagedSubscriptionTaskAccount(value: ManagedSubscriptionTaskAccount) {
  const state = value && typeof value === "object" ? managedTaskAccounts.get(value) : undefined;
  if (!state) throw Error("Original selected account Task operation required");
  state.assertActive(); return Object.freeze({ ...state });
}
/** Trusted native composition only. A saved/status copy cannot replace this
 * original, exclusive managed-home handoff. No credential bytes are returned. */
export function readManagedSubscriptionSource(value: ManagedSubscriptionSource) {
  const state = value && typeof value === "object" ? managedSources.get(value) : undefined;
  if (!state) throw Error("Original managed subscription source required");
  state.assertActive();
  return Object.freeze({ root: state.root, signal: state.signal, assertActive: state.assertActive,
    ...(state.savedSelection ? { savedSelection: state.savedSelection } : {}) });
}
export interface SubscriptionConnectionOptions {
  executable: string;
  /** Optional operator-approved upgrade. Never supplied by a participant or HTTP request. */
  candidateExecutable?: string;
  managedVersion?: string;
  dataRoot: string;
  /** In-memory transport seam for protocol tests; never accepted from HTTP. */
  openTransport?: (handlers: {
    notification: (method: string, params: unknown) => void;
    closed: () => void;
  }) => Promise<{ transport: Pick<AppServerTransport, "request" | "notify" | "close">; stop: () => Promise<void> }>;
  smokeTimeoutMs?: number;
}

/** Public Codex CLI connection check. It grants no Task/scheduler/issuer authority.
 * Credentials are owned by Codex in a dedicated home; host code never reads them.
 * Opening the page/status does not spawn, sign in, call a model, or retry a turn. */
export class CodexSubscriptionConnection {
  private state: SubscriptionStatus = { phase: "disconnected", account: null, plan: null, models: [], login: null,
    smoke: null, message: null, taskExecutionEnabled: false };
  private connection: Awaited<ReturnType<NonNullable<SubscriptionConnectionOptions["openTransport"]>>> | null = null;
  private busy = false;
  private closed = false;
  private loginId: string | null = null;
  private startingLogin = false;
  private earlyLogins = new Map<string, Row>();
  private loginTimer: NodeJS.Timeout | null = null;
  private active: { threadId: string; turnId: string | null; completed: Map<string, Row>;
    resolve: (turn: Row) => void; reject: (error: Error) => void; toolSeen: boolean } | null = null;
  private enrollment: Promise<SubscriptionStatus> | null = null;
  private restoration: Promise<SubscriptionStatus> | null = null;
  private enrollmentAbort: AbortController | null = null;
  private selectedEnrollment: ManagedAccountEnrollment | null = null;
  private listedExecutionModels: CodexModelCapability[] = [];
  private selectedModelObservation: { models: CodexModelCapability[]; observedAt: string } | null = null;
  private selectedWork: Promise<unknown> | null = null;
  private selectedWorkAbort: AbortController | null = null;
  private selectedWorkUncertain = false;
  private opening: Promise<NativeConnection> | null = null;
  private selection?: CliSelection;
  private readonly options: SubscriptionConnectionOptions;
  constructor(options: SubscriptionConnectionOptions) { this.options = Object.freeze({ ...options }); }
  status(): SubscriptionStatus {
    const status = structuredClone(this.state);
    if (status.phase === "ready" && status.account === "chatgpt" && status.models.length && isAbsolute(this.options.executable))
      status.setupExecutable = resolve(this.selection?.executable ?? this.options.executable);
    if (this.selection) status.cliSelection = { version: this.selection.version, decision: this.selection.decision };
    return status;
  }
  /** Original host capability only; never serialized by an HTTP route. */
  selectedAccountEnrollment(): ManagedAccountEnrollment {
    if (this.closed || !this.selectedEnrollment) throw Error("Managed account is not selected");
    return this.selectedEnrollment;
  }

  /** Configuration metadata from the original selected account observation.
   * This neither opens a resident nor grants its tool/execution authority. */
  async setupModelCatalog() {
    const enrollment = this.selectedEnrollment, observation = this.selectedModelObservation;
    const current = () => !this.closed && !this.busy && !this.selectedWork && !this.selectedWorkUncertain &&
      this.state.phase === "ready" && this.state.account === "chatgpt" &&
      enrollment === this.selectedEnrollment && observation === this.selectedModelObservation;
    if (!enrollment || !observation || !current()) return null;
    try {
      const { source } = await readManagedAccountEnrollment(enrollment);
      return current() ? savedSetupCodexCatalog(observation.models, observation.observedAt, source.accountRef) : null;
    } catch { return null; }
  }

  async taskExecutionCatalog() {
    const enrollment = this.selectedEnrollment, observation = this.selectedModelObservation;
    const current = () => !this.closed && !this.busy && !this.selectedWork && !this.selectedWorkUncertain &&
      this.state.phase === "ready" && this.state.account === "chatgpt" &&
      enrollment === this.selectedEnrollment && observation === this.selectedModelObservation;
    if (!enrollment || !observation || !current() || !TASK3_RUNTIME_PROFILE.modelTurnsEnabled ||
      process.platform !== "win32" || process.arch !== "x64") return null;
    try {
      const [account] = await Promise.all([readManagedAccountEnrollment(enrollment), verifyTask3RuntimePackage()]);
      return current() ? nativeTask3ExecutionCatalog(observation.models, account.source.accountRef, observation.observedAt) : null;
    } catch { return null; }
  }

  async taskPlanningCatalog(includeImages = false) {
    const enrollment = this.selectedEnrollment, observation = this.selectedModelObservation;
    const ready = () => !this.closed && !this.busy && !this.selectedWork && !this.selectedWorkUncertain && this.state.phase === "ready" &&
      this.state.account === "chatgpt" && enrollment === this.selectedEnrollment && observation === this.selectedModelObservation;
    if (!enrollment || !observation || !ready()) return null;
    try {
      const { source } = await readManagedAccountEnrollment(enrollment);
      return ready() ? residentTask3PlanningCatalog(observation.models, source.accountRef, observation.observedAt, includeImages) : null;
    } catch { return null; }
  }

  /** Trusted host composition only. Keep this operation around service.run AND
   * its close/drain, so login/check/smoke cannot refresh the same credential
   * home between native completion and authenticated journal publication. */
  withSelectedAccount<T>(operation: (account: ManagedSubscriptionTaskAccount, signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.closed || this.busy || this.selectedWork || this.selectedWorkUncertain || this.options.openTransport ||
      !this.selectedEnrollment || this.loginId || this.state.phase !== "ready" || this.state.account !== "chatgpt" ||
      typeof operation !== "function") throw Error("Selected account is unavailable for a Task");
    const enrollment = this.selectedEnrollment, abort = new AbortController();
    const metadata = { account: this.state.account, plan: this.state.plan, models: this.state.models };
    const account: ManagedSubscriptionTaskAccount = Object.freeze({ schema: "negi-managed-subscription-task-account/1" });
    let entered = false, drained = false;
    this.selectedWorkAbort = abort;
    const active = () => {
      if (this.closed || abort.signal.aborted || this.selectedWorkAbort !== abort || !this.busy || this.selectedEnrollment !== enrollment)
        throw Error("Selected account Task operation closed");
    };
    const pending = this.operation(async () => {
      const c = this.connection; if (c) { await c.stop(); if (this.connection === c) this.connection = null; } active();
      await readManagedAccountEnrollment(enrollment); active();
      Object.assign(this.state, metadata);
      this.state.phase = "running"; this.state.message = "接続済みアカウントでTaskを実行しています。";
      managedTaskAccounts.set(account, { enrollment, signal: abort.signal, assertActive: active });
      entered = true;
      const result = await operation(account, abort.signal); drained = true; active();
      await readManagedAccountEnrollment(enrollment); active();
      this.state.phase = "ready"; this.state.message = "Taskの接続処理を終了しました。作業結果はTask画面で確認してください。";
      return result;
    });
    this.selectedWork = pending;
    const release = () => {
      managedTaskAccounts.delete(account); abort.abort(); if (this.selectedWork === pending) this.selectedWork = null;
      if (this.selectedWorkAbort === abort) this.selectedWorkAbort = null;
    };
    void pending.then(release, () => {
      if (entered && !drained) {
        this.selectedWorkUncertain = true;
        if (!this.closed) this.state.message = "Taskの終了を確認できませんでした。記録を保持して実行状態を確認してください。";
      }
      release();
    });
    return pending;
  }

  selectAccount(): Promise<SubscriptionStatus> {
    return this.selectAccountOperation(false);
  }

  /** Normal Core startup only. One attempt, existing selection only; HTTP GETs
   * remain passive and failures never start login, a model or a Task. */
  restoreSavedAccount(): Promise<SubscriptionStatus> {
    if (!this.restoration) {
      this.state.startupRestore = "checking";
      try { this.restoration = this.selectAccountOperation(true).then(value => {
        this.state.startupRestore = value.selectedAccount?.ready ? "ready" : "not-saved";
        return this.status();
      }, error => { this.state.startupRestore = "held"; throw error; }); }
      catch (error) { this.state.startupRestore = "held"; this.restoration = Promise.reject(error); }
    }
    return this.restoration;
  }

  private selectAccountOperation(restoreOnly: boolean): Promise<SubscriptionStatus> {
    if (this.enrollment) throw Error("アカウントの接続が進行中です。");
    const operation = this.operation(async () => {
      if (this.options.openTransport || this.loginId || this.selectedEnrollment) throw Error("Native account selection is unavailable");
      const savedSelection = restoreOnly ? await readSavedManagedSubscriptionSelection(this.options.dataRoot) : null;
      if (this.closed) throw Error("Connection closed");
      if (restoreOnly && !savedSelection) return this.status();
      this.state.phase = "checking";
      this.state.message = restoreOnly ? "保存済みアカウントへの接続を復帰しています。" : "アカウントを接続しています。";
      await this.inspectAccount(!!savedSelection);
      const c = this.connection as NativeConnection | null;
      const root = c && nativeRoots.get(c);
      if (!root || this.state.account !== "chatgpt" || !c) throw Error("Managed ChatGPT native connection required");
      this.state.phase = "checking";
      // Let the official CLI own any credential refresh, before a read-only
      // native pin is acquired. No host code parses/copies its credentials.
      const account = row(await c.transport.request("account/read", { refreshToken: true }));
      if (row(account.account).type !== "chatgpt") throw Error("Managed ChatGPT authentication unavailable");
      await this.inspectAccount(!!savedSelection);
      this.state.phase = "checking";
      if (savedSelection) await assertSavedManagedSubscriptionSelection(savedSelection, root);
      if (this.connection !== c || this.state.account !== "chatgpt") throw Error("Managed connection changed");
      const models = this.state.models;
      const observation = { models: structuredClone(this.listedExecutionModels), observedAt: new Date().toISOString() };
      await c.stop(); if (this.connection === c) this.connection = null;
      if (this.closed) throw Error("Connection closed");
      this.state.phase = "checking";
      const abort = new AbortController(); this.enrollmentAbort = abort;
      const source: ManagedSubscriptionSource = Object.freeze({ schema: "negi-managed-subscription-source/1" });
      const assertActive = () => { if (this.closed || !this.busy || abort.signal.aborted || this.enrollmentAbort !== abort)
        throw Error("Managed subscription handoff closed"); };
      managedSources.set(source, { root, signal: abort.signal, assertActive, ...(savedSelection ? { savedSelection } : {}) });
      try {
        const result = await enrollManagedSubscriptionAccount(source, restoreOnly); assertActive();
        if (savedSelection) { await assertSavedManagedSubscriptionSelection(savedSelection, root); assertActive(); }
        this.selectedEnrollment = result.enrollment;
        this.selectedModelObservation = observation;
        this.state.phase = "ready"; this.state.account = "chatgpt"; this.state.models = models;
        this.state.selectedAccount = { ready: true, selectionRef: result.selectionRef };
        this.state.message = "ログイン済みアカウントの本人確認と、Task用の選択元の接続を確認しました。";
        return this.status();
      } catch (error) {
        if (error instanceof ManagedAccountEnrollmentError) this.state.diagnostic = { stage: "account-enrollment/" + error.stage,
          ...(error.remoteCode !== null ? { remoteCode: error.remoteCode } : {}), detail: error.terminationConfirmed ? "stopped-without-selection" : "termination-unconfirmed" };
        throw error;
      } finally { abort.abort(); managedSources.delete(source); if (this.enrollmentAbort === abort) this.enrollmentAbort = null; }
    });
    this.enrollment = operation;
    void operation.then(() => { if (this.enrollment === operation) this.enrollment = null; },
      () => { if (this.enrollment === operation) this.enrollment = null; });
    return operation;
  }

  private async operation<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed || this.busy || this.selectedWork || this.selectedWorkUncertain) throw Error("別の操作が進行中、または接続が終了しています。");
    this.busy = true;
    try {
      const result = await work();
      if (this.closed) { this.state.phase = "closed"; this.state.account = null; this.state.models = []; throw Error("接続は終了しています。"); }
      return result;
    }
    catch {
      this.state.message = "接続操作を完了できませんでした。自動再送はしていません。状態確認または停止を行ってください。";
      if (this.state.phase !== "closed") this.state.phase = "error";
      // Do not reflect server errors: they can contain account data or OAuth URLs.
      throw Error(this.state.message);
    } finally { this.busy = false; }
  }

  private onNotification = (method: string, params: unknown): void => {
    const p = row(params);
    if (method === "account/login/completed" && this.startingLogin && !this.loginId && typeof p.loginId === "string" && this.earlyLogins.size < 4)
      this.earlyLogins.set(p.loginId, p);
    if (method === "account/login/completed" && this.loginId && p.loginId === this.loginId) {
      this.clearLogin();
      this.state.phase = p.success === true ? "disconnected" : "error";
      this.state.message = p.success === true ? "ログインが完了しました。接続を確認してください。" : "ログインが完了しませんでした。";
    }
    const active = this.active;
    if (!active || p.threadId !== active.threadId) return;
    if ((method === "item/started" || method === "item/completed") &&
      !["userMessage", "agentMessage", "reasoning", "plan"].includes(String(row(p.item).type))) active.toolSeen = true;
    if (method === "turn/completed") {
      const turn = row(p.turn);
      if (typeof turn.id !== "string") return;
      if (active.turnId === turn.id) active.resolve(turn);
      else if (active.turnId === null && active.completed.size < 4) active.completed.set(turn.id, turn);
    }
  };
  private clearLogin(): void {
    if (this.loginTimer) clearTimeout(this.loginTimer);
    this.loginTimer = null; this.loginId = null; this.state.login = null;
  }
  private async ensure(existingOnly = false): Promise<NonNullable<CodexSubscriptionConnection["connection"]>> {
    if (this.selectedWorkUncertain) throw Error("Selected account Task result needs reconciliation");
    if (!this.options.openTransport) assertManagedEnrollmentAvailable(resolve(this.options.dataRoot));
    if (this.connection) return this.connection;
    const handlers = { notification: this.onNotification, closed: () => {
      this.active?.reject(Error("接続が終了しました。"));
      this.clearLogin(); this.connection = null;
      if (!this.closed) { this.state.phase = "error"; this.state.account = null; this.state.models = []; }
    } };
    if (this.state.diagnostic?.stage.startsWith("cli/")) delete this.state.diagnostic;
    const opening = this.options.openTransport ? this.options.openTransport(handlers) : this.openNative(handlers, existingOnly);
    this.opening = opening;
    let owned: NativeConnection | null = null;
    let stage = "cli/open";
    try {
      const connection = owned = await opening;
      if (this.closed) { await connection.stop(); throw Error("Connection closed during startup"); }
      this.connection = connection;
      stage = "cli/initialize";
      const init = row(await connection.transport.request("initialize", codexInitialize()));
      if (this.closed) throw Error("Connection closed during initialization");
      stage = "cli/response";
      if (typeof init.userAgent !== "string" || (this.selection && !matchesCodexVersion(init.userAgent, this.selection.version)))
        throw Error("Unsupported initialize response");
      connection.transport.notify("initialized", {});
      return connection;
    } catch (error) {
      this.connection = null;
      if (owned) await owned.stop();
      if (!this.closed) {
        const detail = error instanceof AppServerRemoteError ? "remote-rejected" :
          error instanceof AppServerTimeoutError ? "timeout" :
          stage === "cli/open" ? "open-failed" : stage === "cli/response" ? "invalid-response" :
          startupFailure.get(owned!)?.() ?? "transport-closed";
        this.state.diagnostic = { stage, detail,
          ...(error instanceof AppServerRemoteError && Number.isSafeInteger(error.code) ? { remoteCode: error.code } : {}) };
      }
      throw error;
    }
    finally { if (this.opening === opening) this.opening = null; }
  }
  private async inspectAccount(existingOnly = false): Promise<void> {
    const c = await this.ensure(existingOnly);
    const result = row(await c.transport.request("account/read", { refreshToken: false }));
    if (!("account" in result) || typeof result.requiresOpenaiAuth !== "boolean") throw Error("Unsupported account response");
    const account = row(result.account);
    this.state.account = result.account === null ? null : account.type === "chatgpt" ? "chatgpt" : "other";
    this.state.plan = account.type === "chatgpt" && token(account.planType) ? account.planType : null;
    // Never retain email, workspace name, account ID, or tokens.
    this.state.models = [];
    this.listedExecutionModels = [];
    if (this.state.account === "chatgpt") {
      let cursor: string | null = null;
      const seen = new Set<string>(), cursors = new Set<string>();
      for (let page = 0; page < 10; page++) {
        const list = row(await c.transport.request("model/list", { cursor, limit: 100, includeHidden: false }));
        if (!Array.isArray(list.data) || list.data.length > 100) throw Error("Unsupported model response");
        for (const raw of list.data) {
          const m = row(raw);
          if (!token(m.model) || seen.has(m.model) || !Array.isArray(m.supportedReasoningEfforts)) throw Error("Invalid model catalog");
          const efforts = m.supportedReasoningEfforts.map(e => row(e).reasoningEffort);
          if (!efforts.length || !efforts.every(token) || new Set(efforts).size !== efforts.length ||
            !token(m.defaultReasoningEffort) || !efforts.includes(m.defaultReasoningEffort)) continue;
          seen.add(m.model);
          const executionModel = confirmedExecutionModel(m);
          if (executionModel) this.listedExecutionModels.push(executionModel);
          this.state.models.push({ model: m.model, name: typeof m.displayName === "string" ? m.displayName.slice(0, 150) : m.model,
            efforts: efforts as string[], defaultEffort: m.defaultReasoningEffort, isDefault: m.isDefault === true });
        }
        if (list.nextCursor === null) break;
        if (typeof list.nextCursor !== "string" || !list.nextCursor || cursors.has(list.nextCursor) || page === 9) throw Error("Incomplete model catalog");
        cursor = list.nextCursor; cursors.add(cursor);
      }
      this.state.phase = "ready";
      this.state.message = "ChatGPTのログインを確認しました。モデル一覧は利用権の保証ではありません。応答テストで確認できます。";
    } else {
      this.state.phase = "disconnected";
      this.state.message = this.state.account === "other" ? "サブスク接続にはChatGPTでログインしてください。" : "ChatGPTでログインできます。";
    }
  }
  async check(): Promise<SubscriptionStatus> {
    return this.operation(async () => {
      if (this.loginId) throw Error("ログインが進行中です。");
      this.state.phase = "checking"; await this.inspectAccount(); return this.status();
    });
  }
  async login(): Promise<SubscriptionStatus> {
    return this.operation(async () => {
      if (this.loginId) return this.status();
      await this.inspectAccount();
      if (this.state.account === "chatgpt") return this.status();
      const c = await this.ensure();
      this.startingLogin = true;
      try {
      const result = row(await c.transport.request("account/login/start", { type: "chatgpt" }));
      if (result.type !== "chatgpt" || typeof result.loginId !== "string" || typeof result.authUrl !== "string") throw Error("Unsupported login response");
      const url = new URL(result.authUrl);
      if (url.protocol !== "https:" || !["auth.openai.com", "auth0.openai.com", "chatgpt.com"].includes(url.hostname) || url.username || url.password || url.port)
        throw Error("Unexpected OAuth host");
      this.loginId = result.loginId; this.state.phase = "login";
      this.state.login = { url: url.href, expiresAt: Date.now() + LOGIN_TIMEOUT_MS };
      this.state.message = "ChatGPTの画面でログインを完了し、この画面に戻って接続を確認してください。";
      this.loginTimer = setTimeout(() => {
        void this.cancelLogin().then(() => { this.state.message = "ログインの待機期限が切れました。ChatGPTでログインを選んで、新しいリンクを開いてください。"; }).catch(() => {});
      }, LOGIN_TIMEOUT_MS);
      if (this.earlyLogins.has(this.loginId)) this.onNotification("account/login/completed", this.earlyLogins.get(this.loginId));
      return this.status();
      } finally { this.startingLogin = false; this.earlyLogins.clear(); }
    });
  }
  async cancelLogin(): Promise<SubscriptionStatus> {
    return this.operation(async () => {
      if (this.loginId && this.connection) await this.connection.transport.request("account/login/cancel", { loginId: this.loginId });
      this.clearLogin(); this.state.phase = "disconnected"; return this.status();
    });
  }
  // A user-requested suggestion only. Same exclusive account lease as Task3;
  // fresh, tool-free connection, no workspace access or API key fallback.
  async suggestHandoff(input:{model:string;effort:string;text:string;digest:string},beforeSend:()=>Promise<void>){
    const {OfficialTask3Plan}=await import("./officialTask3Plan.ts");
    const result=await this.withSelectedAccount(async(account,signal)=>{
      const selected=readManagedSubscriptionTaskAccount(account);
      const turn=new OfficialTask3Plan();
      const session=await this.openNative({notification:turn.observe,closed:turn.reject},true,true);
      const abort=()=>{turn.reject();session.transport.close();};
      signal.addEventListener("abort",abort,{once:true});
      try{
        selected.assertActive();
        const init=codexInitialize();
        init.capabilities.experimentalApi=true;
        const reply=row(await session.transport.request("initialize",init));
        if(typeof reply.userAgent!=="string" || (this.selection&&!matchesCodexVersion(reply.userAgent,this.selection.version)))
          throw Error("CLI changed");
        session.transport.notify("initialized",{});
        return await turn.draft(session.transport,{...input,cwd:join(this.options.dataRoot,"smoke")},async()=>{
          await readManagedAccountEnrollment(selected.enrollment);
          selected.assertActive();
          await beforeSend();
          selected.assertActive();
        });
      }catch{return null;}
      finally{signal.removeEventListener("abort",abort);await session.stop();}
    });
    if(result===null)throw Error("Handoff suggestion unconfirmed");
    return result;
  }

  async smoke(model: string): Promise<SubscriptionStatus> {
    return this.operation(async () => {
      if (this.state.smoke?.outcome === "unknown") throw Error("前回の結果が不明です。自動で再実行しません。");
      await this.inspectAccount();
      const chosen = this.state.models.find(m => m.model === model);
      if (this.state.account !== "chatgpt" || !chosen) throw Error("ChatGPTでログインし、モデルを選択してください。");
      delete this.state.diagnostic;
      this.state.phase = "testing";
      const c = await this.ensure(), started = Date.now();
      let timer: NodeJS.Timeout | null = null;
      let turnSent = false;
      let stage = "thread-start";
      try {
        const cwd = join(this.options.dataRoot, "smoke");
        const thread = row(await c.transport.request("thread/start", {
          // Keep the stable 0.166 protocol: workspace roots, environments and
          // allowProviderModelFallback require experimentalApi. Exact observed
          // model/provider/cwd are checked below before any inference starts.
          model, modelProvider: "openai", cwd,
          approvalPolicy: "never", sandbox: "read-only", ephemeral: true,
          baseInstructions: "You are performing a connection check. Reply exactly NEGI_CODEX_OK. Do not use tools, read files, or run commands.",
          config: { model_reasoning_effort: chosen.defaultEffort, web_search: "disabled", mcp_servers: {},
            features: { shell_tool: false, unified_exec: false, apps: false, plugins: false, hooks: false, multi_agent: false } },
        }));
        const id = row(thread.thread).id;
        stage = "thread-settings";
        if (typeof id !== "string" || thread.model !== model || thread.modelProvider !== "openai" ||
          resolve(String(thread.cwd)) !== resolve(cwd) || thread.approvalPolicy !== "never" || row(thread.sandbox).type !== "readOnly")
          throw Error("Thread settings differ:" + JSON.stringify({ hasId: typeof id === "string", modelMatch: thread.model === model,
            providerMatch: thread.modelProvider === "openai", cwdMatch: resolve(String(thread.cwd)) === resolve(cwd),
            approvalMatch: thread.approvalPolicy === "never", sandboxType: ["readOnly", "workspaceWrite", "dangerFullAccess"].includes(String(row(thread.sandbox).type)) ? row(thread.sandbox).type : "unrecognized" }));
        let finish!: (turn: Row) => void, fail!: (error: Error) => void;
        const completion = new Promise<Row>((yes, no) => { finish = yes; fail = no; });
        // Suppress a late rejection while awaiting the turn/start acknowledgement.
        void completion.catch(() => {});
        this.active = { threadId: id, turnId: null, completed: new Map(), resolve: finish, reject: fail, toolSeen: false };
        timer = setTimeout(() => fail(Error("応答結果を確認できません。")), this.options.smokeTimeoutMs ?? 90_000);
        turnSent = true;
        stage = "turn-start";
        const response = row(await c.transport.request("turn/start", { threadId: id, model, effort: chosen.defaultEffort,
          input: [{ type: "text", text: "Reply exactly NEGI_CODEX_OK without using any tools.", text_elements: [] }] }));
        const turnId = row(response.turn).id;
        if (typeof turnId !== "string") throw Error("Missing turn ID");
        const active = this.active;
        if (!active) throw Error("Connection ended");
        active.turnId = turnId;
        if (active.completed.has(turnId)) finish(active.completed.get(turnId)!);
        const turn = await completion;
        stage = "turn-completion";
        const items = Array.isArray(turn.items) ? turn.items : [];
        const messages = items.map(row).filter(item => item.type === "agentMessage");
        const text = messages.map(m => m.text).filter(t => typeof t === "string").join("\n").trim();
        const tools = active.toolSeen || items.some(i => !["userMessage", "agentMessage", "reasoning", "plan"].includes(String(row(i).type)));
        this.state.smoke = { outcome: turn.status === "completed" && !tools && text === "NEGI_CODEX_OK" ? "passed" : "failed",
          model, at: new Date().toISOString(), durationMs: Date.now() - started };
        this.state.phase = "ready";
        this.state.message = this.state.smoke.outcome === "passed" ? "サブスク認証でモデルの応答を確認しました。" : "期待した応答を確認できませんでした。";
      } catch (error) {
        this.state.smoke = { outcome: turnSent ? "unknown" : "failed", model, at: new Date().toISOString(), durationMs: Date.now() - started };
        const message = error instanceof Error ? error.message : "";
        this.state.diagnostic = { stage, ...(error instanceof AppServerRemoteError ? { remoteCode: error.code } : {}),
          detail: stage === "thread-settings" && message.startsWith("Thread settings differ:") ? message.slice(0, 500) :
            /experimental/i.test(message) ? "experimental-field-rejected" : /invalid.*param/i.test(message) ? "invalid-parameters" : "request-not-confirmed" };
        this.state.phase = "error"; this.state.message = turnSent ? "応答テストの結果が不明です。自動再送はしません。" : "モデルへ送る前の起動条件を確認できませんでした。接続状態とCLIの対応状況を確認してください。";
        // End this connection's process rather than leaving timed-out inference
        // running behind an error screen. The outcome remains unknown.
        await c.stop(); if (this.connection === c) this.connection = null;
      } finally { if (timer) clearTimeout(timer); this.active = null; }
      return this.status();
    });
  }
  async stop(): Promise<void> {
    this.closed = true; this.clearLogin();
    this.enrollmentAbort?.abort();
    this.selectedWorkAbort?.abort();
    this.active?.reject(Error("停止しました。"));
    const c = this.connection; this.connection = null;
    if (c) await c.stop();
    if (this.opening) await this.opening.then(opened => opened.stop(), () => {});
    if (this.enrollment) await this.enrollment.catch(() => {});
    if (this.restoration) await this.restoration.catch(() => {});
    if (this.selectedWork) await this.selectedWork.catch(() => {});
    this.state.phase = "closed"; this.state.account = null; this.state.models = [];
    if (this.selectedWorkUncertain) throw Error("Selected account Task drain unconfirmed");
  }

  private async openNative(handlers: { notification: (method: string, params: unknown) => void; closed: () => void }, existingOnly = false, draft=false) {
    // Lock the choice for this service lifetime. A failed live request must never
    // switch executables or retry against another login.
    if (this.options.managedVersion && !this.selection) {
      const probe = await probeOfficialCli("codex", this.options.executable);
      if (!probe.ok || probe.version !== this.options.managedVersion) throw Error("Managed CLI changed");
      this.selection = { executable:this.options.executable, version:probe.version, decision:"managed" };
    }
    if (this.options.candidateExecutable && !this.selection) {
      this.selection = await selectCodexConnection(this.options.executable, this.options.candidateExecutable);
    }
    if (this.closed) throw Error("Connection closed during selection");
    const executable = this.selection?.executable ?? this.options.executable;
    if (!isAbsolute(executable) || !(await lstat(executable)).isFile()) throw Error("Codex CLI executable unavailable");
    await prepareConnectionRoot(this.options.dataRoot, existingOnly);
    if (this.closed) throw Error("Connection closed during startup");
    const root = this.options.dataRoot;
    const env = cliEnvironment(executable, join(root, "home"), join(root, "tmp"));
    const child: ChildProcessWithoutNullStreams = spawn(executable, draft?[...codexConnectionArgs(),"-c",'forced_login_method="chatgpt"' ]:codexConnectionArgs(),
      { cwd: join(root, "smoke"), env, windowsHide: true, stdio: "pipe" });
    const exited = new Promise<void>(yes => { child.once("exit", () => yes()); child.once("error", () => yes()); });
    let failure: string | undefined;
    const classify = (chunk: Buffer) => {
      if (failure) return;
      const text = chunk.toString("utf8");
      if (/unknown feature|unrecognized feature/i.test(text)) failure = "unsupported-feature";
      else if (/unexpected argument|unrecognized option/i.test(text)) failure = "unsupported-argument";
      else if (/unknown configuration field|failed to (load|parse) config|error (loading|parsing) config/i.test(text)) failure = "configuration";
      else if (/access is denied|permission denied|os error 5\b/i.test(text)) failure = "access-denied";
    };
    child.stderr.on("data", classify); // Classify locally, never persist or forward raw stderr.
    child.once("error", error => {
      const code = (error as NodeJS.ErrnoException).code;
      failure = code === "ENOENT" ? "not-found" : code === "EACCES" || code === "EPERM" ? "access-denied" : "spawn-error";
    });
    const transport = new AppServerTransport(child.stdout, child.stdin, { timeoutMs: 20_000, maxLineBytes: 2 * 1024 * 1024,
      onNotification: handlers.notification, onClose: handlers.closed,
      onServerRequest: id => transport.rejectServerRequest(id, -32601, "Connection checks do not approve tools") });
    child.once("error", () => transport.close(Error("Codex CLI launch failed")));
    const connection = { transport, stop: async () => {
      transport.close(); child.stdin.end();
      const timer = setTimeout(() => child.kill(), 3000);
      try { await exited; } finally { clearTimeout(timer); }
    } };
    startupFailure.set(connection, () => failure ?? (child.exitCode !== null ? "exit-" + child.exitCode : undefined));
    nativeRoots.set(connection, resolve(root)); return connection;
  }
}

/** A dedicated, persistent D home. Existing directories are never adopted without
 * this owner's marker, and existing Codex credentials/config are never copied. */
export async function prepareConnectionRoot(root: string, existingOnly = false): Promise<void> {
  if (!isAbsolute(root) || (process.platform === "win32" && !/^D:[\\/]/i.test(root))) throw Error("Connection data requires a D drive absolute path");
  root = resolve(root);
  let fresh = false;
  if (!existingOnly) {
    await mkdir(dirname(root), { recursive: true });
    try { await mkdir(root); fresh = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  const identity = await lstat(root);
  if (!identity.isDirectory() || identity.isSymbolicLink() || resolve(await realpath(root)).toLowerCase() !== root.toLowerCase()) throw Error("Connection root alias rejected");
  const marker = join(root, "connection-owner.json");
  if (fresh) {
    if (process.platform === "win32") {
      const { stdout } = await exec(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
      const sid = stdout.match(/S-1-5-21-\d+-\d+-\d+-\d+/)?.[0];
      if (!sid) throw Error("Cannot determine credential directory owner");
      await exec(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"),
        [root, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"], { windowsHide: true });
    }
    await writeFile(marker, '{"schema":"negi-codex-connection-home/1"}\n', { flag: "wx", mode: 0o600 });
  }
  const owner = await lstat(marker);
  if (!owner.isFile() || owner.isSymbolicLink() || owner.nlink !== 1 || owner.size > 128 ||
      (await readFile(marker, "utf8")).trim() !== '{"schema":"negi-codex-connection-home/1"}') throw Error("Unowned connection home");
  for (const name of ["home", "smoke", "tmp"]) {
    const directory = join(root, name); if (!existingOnly) await mkdir(directory, { recursive: true });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(directory)).toLowerCase() !== directory.toLowerCase()) throw Error("Connection directory alias rejected");
  }
}

export async function locateSubscriptionCodex(configured = process.env.NEGI_CODEX_EXECUTABLE): Promise<string> {
  const names = configured ? [configured] : (process.env.PATH ?? "").split(delimiter).map(p => join(p, process.platform === "win32" ? "codex.exe" : "codex"));
  for (const path of names) {
    if (!isAbsolute(path)) continue;
    try { const stat = await lstat(path); if (stat.isFile() && !stat.isSymbolicLink()) return path; } catch { /* next PATH entry */ }
  }
  throw Error("公式Codex CLIが見つかりません。NEGI_CODEX_EXECUTABLEで実行ファイルを指定してください。");
}

/** Shared by Core and the local connection console. Status-only startup does not run probes. */
export async function configuredCodexConnection(dataRoot: string) {
  const candidateExecutable = process.env.NEGI_CODEX_CANDIDATE;
  const baseline = process.env.NEGI_CODEX_EXECUTABLE;
  if (process.env.NEGI_CLI_UPDATE_ROOT) {
    if (candidateExecutable || baseline) throw Error("Choose either managed or explicit CLI paths");
    const { executable, version } = await managedCodex(process.env.NEGI_CLI_UPDATE_ROOT);
    return new CodexSubscriptionConnection({executable, managedVersion:version, dataRoot});
  }
  if (candidateExecutable && !baseline) throw Error("CLI selection requires a configured baseline");
  return new CodexSubscriptionConnection({
    executable: await locateSubscriptionCodex(baseline), candidateExecutable, dataRoot,
  });
}

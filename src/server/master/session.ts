// MasterSession — MasterBrain を 1 本抱え、チャット UI・mailbox・usage を繋ぐセッション管理。
//
// 設計書: docs/design/master-chat-ui-2026-09-05.md §2.2 / §5.4 / §8-R1 / §8-R3（r3）
//
// 役割:
//  - ui:"chat" の master のライフサイクル（起動 / プロセス死亡 → `--resume` 自動復帰 / 停止）
//  - MasterEvent → ワイヤ表現（MasterChatEvent）への写像と seq 採番・JSONL 永続化・snapshot
//  - ボス発話（chatSend）とエビ返信（reply_to_master / reverse-inject）を **同じ 1 本の口**
//    （brain.send）へ載せる。PTY 注入・エコー照合は chat モードでは一切使わない
//  - usage / cost / rate limit をサーバ側の UsageStore（→ contextGuard）へ供給する
//
// このファイルは PTY（node-pty）にも registry にも依存しない。サーバ配線は index.ts が持ち、
// registry へは「chat 配送先」として自分を登録してもらう（registry.setChatTarget）。

import { MAX_REPLY_EXCERPT } from "../../shared/protocol.ts";
import type {
  AgentRecord,
  ChatAttachment,
  ChatImage,
  ChatReplyRef,
  MasterChatEnvelope,
  MasterChatEvent,
  MasterChatState,
  MasterChatUsage,
  UsageRateLimits,
} from "../../shared/protocol.ts";
import type { PermissionMode } from "../backends/types.ts";
import {
  MasterCostLedger,
  type MasterBrain,
  type MasterBrainId,
  type MasterEvent,
} from "./brain.ts";
import type {
  MasterPermissionDecision,
  MasterPermissionRequest,
} from "./permission.ts";
import { ChatLog } from "./chatLog.ts";
import { createMasterBrain } from "./index.ts";
import { parseRateLimitEvent } from "./rateLimit.ts";
import { MasterInputNotSentError } from "../orchestration/masterTurnAdmission.ts";
import { taskResultRecipient, type TaskResultSummary } from "../../shared/taskResults.ts";

/**
 * プロセス死亡からの `--resume` 自動復帰ポリシー（設計書 §8-R1）。
 * 値は固定エビの DEFAULT_RESTART_POLICY（src/server/fixedEbi.ts）と揃えてある
 * （PTY 時代の自動再起動と同じ体感にするため）。fixedEbi.ts は node-pty に依存するので
 * ここでは import せず、同じ値を持つ。
 */
export interface MasterRestartPolicy {
  baseDelayMs: number;
  maxDelayMs: number;
  maxConsecutiveFailures: number;
  /** これ以上生存したら「正常に動いた」とみなし連続失敗カウンタをリセットする閾値(ms)。 */
  minHealthyMs: number;
}

export const DEFAULT_MASTER_RESTART_POLICY: MasterRestartPolicy = {
  baseDelayMs: 1_000,
  maxDelayMs: 30_000,
  maxConsecutiveFailures: 5,
  minHealthyMs: 10_000,
};

/**
 * 投入 ACK（`--replay-user-messages`）を待つ上限(ms)。
 * PoC 実測は 3.4s / 4.7s。reply_to_master の HTTP 応答をこの時間ブロックするため、
 * ClaudeHeadlessBrain の既定（60s）より短くする。**タイムアウトしても再送はしない**
 * （二重投入になる。acked:false を正直に返すだけ）。
 */
export const MASTER_ACK_TIMEOUT_MS = 20_000;

/** メモリに保持する会話イベントの上限（snapshot 用のリングバッファ）。 */
export const DEFAULT_SNAPSHOT_LIMIT = 400;

/** UsageStore へ渡す chat master の使用状況（statusLine JSON の代替）。 */
export interface MasterUsageSnapshot {
  model: string | null;
  /** プロセスを跨いだ会話としての累計コスト(USD)。 */
  costUsd: number | null;
  contextUsedPct: number | null;
  contextSize: number | null;
  tokens: {
    input: number | null;
    output: number | null;
    cacheRead: number | null;
    cacheCreation: number | null;
  };
}

export interface MasterSessionHandlers {
  /** 会話イベント 1 件（WS `chatEvent` の broadcast）。 */
  onEvent(id: string, envelope: MasterChatEnvelope): void;
  /** 状態変化（WS `chatState` の broadcast）。 */
  onState(id: string, state: MasterChatState, pending: number): void;
  /** UI notice（既存 notice 経路。起動失敗・自動復帰など運用者に見せるもの）。 */
  onNotice(id: string, text: string): void;
  /** usage の供給（UsageStore → contextGuard）。 */
  onUsage(id: string, usage: MasterUsageSnapshot): void;
  /** レート制限枠の供給（アカウント単位・latest）。 */
  onRateLimits(id: string, limits: Partial<UsageRateLimits>): void;
  /** registry 表示の更新要求（status/pid が変わったとき）。 */
  onRegistryChange(): void;
}

export interface MasterSessionOptions {
  /** master の agent id（既定 "master"）。 */
  id: string;
  brainId: MasterBrainId;
  cwd: string;
  model: string | null;
  permissionMode: PermissionMode | null;
  systemPrompt: string | null;
  /** claude 方言の `--mcp-config` に渡す JSON パス（既存 .ebi-team/master-control*.mcp.json）。 */
  mcpConfigPath: string | null;
  /** config の args（そのまま末尾へ付く）。 */
  extraArgs: readonly string[];
  /** 会話 JSONL の保存先（null ならメモリのみ）。 */
  logPath: string | null;
  handlers: MasterSessionHandlers;
  /** メモリ保持するイベント数（snapshot 用）。 */
  snapshotLimit?: number;
  restartPolicy?: MasterRestartPolicy;
  registeredConversations?: boolean;
  /** テスト用の差し替え口（既定は createMasterBrain）。 */
  createBrain?: (
    id: MasterBrainId,
    opts: {
      costLedger: MasterCostLedger;
      onRawEvent: (raw: unknown) => void;
      ackTimeoutMs: number;
      includePartialMessages: boolean;
    },
  ) => MasterBrain;
}

/**
 * MasterEvent（サーバ内部）→ MasterChatEvent（ワイヤ）の写像。
 *
 * - `ack` は send() の返り値で扱うので UI へは流さない（null）。
 * - 新しい MasterEvent の kind を足すと、この switch の `never` チェックで**コンパイルエラー**に
 *   なる（ワイヤ表現の更新漏れを型で止める）。
 */
export function toChatEvent(ev: MasterEvent, totalCostUsd: number | null): MasterChatEvent | null {
  switch (ev.kind) {
    case "ack":
      return null;
    case "session":
      return {
        kind: "session",
        sessionId: ev.sessionId,
        model: ev.model,
        apiKeySource: ev.apiKeySource,
        mcpServers: ev.mcpServers,
        capabilities: ev.capabilities,
      };
    case "text":
      return { kind: "text", text: ev.text, partial: ev.partial };
    case "thinking":
      return { kind: "thinking", text: ev.text, partial: ev.partial };
    case "toolCall":
      return { kind: "toolCall", id: ev.id, name: ev.name, input: ev.input };
    case "toolResult":
      return { kind: "toolResult", id: ev.id, ok: ev.ok, content: ev.content };
    case "permission":
      return {
        kind: "permission",
        id: ev.id,
        toolName: ev.toolName,
        input: ev.input,
        ...(ev.suggestions ? { suggestions: ev.suggestions } : {}),
      };
    case "question":
      return {
        kind: "question",
        id: ev.id,
        header: ev.header,
        question: ev.question,
        options: ev.options,
        multi: ev.multi,
      };
    case "turnEnd":
      return {
        kind: "turnEnd",
        ok: ev.ok,
        aborted: ev.aborted,
        usage: ev.usage as MasterChatUsage | null,
        costUsd: ev.costUsd,
        totalCostUsd,
        errorText: ev.errorText,
      };
    case "permissionSettled":
      return { kind: "permissionSettled", id: ev.id, outcome: ev.outcome, answer: ev.answer };
    case "notice":
      return { kind: "notice", level: ev.level, text: ev.text };
    case "exit":
      return { kind: "exit", code: ev.code, signal: ev.signal };
    default: {
      const never: never = ev;
      void never;
      return null;
    }
  }
}

/**
 * 会話ログの中で**まだ決着していない**承認/質問の id を古い順に返す純関数。
 *
 * サーバ再起動でトランスクリプトを復元したときに使う。保留は頭脳プロセスと
 * 運命を共にするので、復元された保留は例外なく「破棄」になる。
 */
export function unsettledRequestIds(envelopes: readonly MasterChatEnvelope[]): string[] {
  // **id は会話を跨いで再利用されうる**（頭脳プロセスが入れ替わると tool_use_id の採番が
  // 振り出しに戻る）。したがって「一度でも settled が出たか」ではなく
  // **その id の最後のイベントがどちらか**で判定する。
  const open = new Map<string, boolean>();
  for (const env of envelopes) {
    const ev = env.event;
    if (ev.kind === "cleared") open.clear();
    if (ev.kind === "permission" || ev.kind === "question") open.set(ev.id, true);
    else if (ev.kind === "permissionSettled") open.set(ev.id, false);
  }
  return [...open.entries()].filter(([, isOpen]) => isOpen).map(([id]) => id);
}

/** chat 配送（reply_to_master / reverse-inject）1 件分の入力。 */
export interface MasterChatDelivery {
  from: string;
  /** タグ無しの本文（UI の構造化フィールドへ入る）。 */
  message: string;
  /** `[reply] ` 等のタグ付き本文（そのまま brain の stdin へ載せる）。 */
  body: string;
  kind: "reply" | "idle" | "message";
}

function brainSupportsCost(brain: MasterBrain | null): boolean {
  return brain?.capabilities.cost === true;
}

export class MasterSession {
  readonly id: string;
  private readonly opts: MasterSessionOptions;
  private readonly handlers: MasterSessionHandlers;
  private readonly log = new ChatLog();
  private readonly ring: MasterChatEnvelope[] = [];
  private readonly costLedger = new MasterCostLedger();
  private readonly snapshotLimit: number;
  private readonly policy: MasterRestartPolicy;

  private brain: MasterBrain | null = null;
  /** イベント汲み出しループ（stop() で完了を待てるように保持する）。 */
  private pump: Promise<void> = Promise.resolve();
  private seq = 0;
  /** ring から落ちた古いイベントがあるか（chatSnapshot.hasMore 用）。 */
  private truncated = false;
  private stateValue: MasterChatState = "stopped";
  private pending = 0;
  private lastSessionId: string | null = null;
  private lastModel: string | null = null;
  private startedAt = 0;
  private consecutiveFailures = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  /** Terminal server shutdown cannot be undone by a conversation reset's finally block. */
  private shutdownRequested = false;
  private resetting = false;
  private launching = false;
  private startInvoked = false;
  private startFinished: Promise<void> = Promise.resolve();
  private startupFailureValue: unknown = null;
  private launchFinished: Promise<void> = Promise.resolve();
  private resetFinished: Promise<void> = Promise.resolve();
  private readonly brainStops = new WeakMap<MasterBrain, Promise<void>>();
  private brainGeneration = 0;
  private pid: number | null = null;
  /** Codex App Server accepts one turn at a time; keep this set until turnEnd. */
  private codexTurnPending = false;

  constructor(opts: MasterSessionOptions) {
    this.opts = opts;
    this.id = opts.id;
    this.handlers = opts.handlers;
    this.snapshotLimit = opts.snapshotLimit ?? DEFAULT_SNAPSHOT_LIMIT;
    this.policy = opts.restartPolicy ?? DEFAULT_MASTER_RESTART_POLICY;
    this.log.configure(opts.logPath);
  }

  get state(): MasterChatState {
    return this.stateValue;
  }

  get pendingCount(): number {
    return this.pending;
  }
  /** Host-only startup diagnosis. Never included in registry or chat snapshots. */
  get startupFailure(): unknown {
    return this.startupFailureValue;
  }
  get currentThreadId(): string | null {
    // A provider can create a thread before its durable binding is confirmed.
    // Keep the displayed identity until startup/rotation has actually succeeded.
    return this.opts.registeredConversations ? this.lastSessionId : this.brain?.sessionId() ?? this.lastSessionId;
  }

  /** 会話としての累計コスト(USD)。プロセスを跨いで足す（`--resume` で 0 に戻るため）。 */
  get totalCostUsd(): number {
    return this.costLedger.total();
  }

  /** registry サイドバー用の合成レコード（PTY を持たないので pid は子プロセスのもの）。 */
  record(): AgentRecord {
    return {
      id: this.id,
      cwd: this.opts.cwd,
      branch: null,
      // チャット UI の状態を registry の idle/busy へ写す（contextGuard の quiescence 判定が
      // 「master が idle か」を registry.list() から読むため、ここを埋めないとガードが死ぬ）。
      status: this.stateValue === "busy" ? "busy" : "idle",
      mode: "connected",
      pid: this.pid,
      kind: "master",
      pinned: true,
      model: this.opts.model,
      role: null,
      backend: this.opts.brainId,
    };
  }

  /**
   * 起動。プロセス死亡後の自動復帰でも同じ経路を通る（resume あり）。
   * 起動失敗は例外にせず notice + stopped 状態にする（サーバごと落とさない）。
   */
  async start(): Promise<void> {
    if (this.startInvoked || this.shutdownRequested) throw new Error("master（chat）の起動はすでに要求されています");
    this.startInvoked = true;
    let finishStart!: () => void;
    this.startFinished = new Promise(resolve => { finishStart = resolve; });
    try {
      this.setState("starting");
      // 過去ログを復元しておく（サーバ再起動後も直近の会話が snapshot で戻る）。
      if (this.ring.length === 0) {
        const past = await this.log.tail(this.snapshotLimit);
        if (this.shutdownRequested) return;
        if (past.length > 0) {
          this.ring.push(...past);
          // 上限ちょうど読めた＝それより前がまだファイルに残っている可能性がある。
          this.truncated = past.length >= this.snapshotLimit;
          this.seq = Math.max(...past.map((e) => e.seq));
          // 前回のプロセスが抱えていた承認/質問は**もう答えられない**（MCP ツール呼び出しごと
          // 消えている）。UI が永久にボタンを出したままにならないよう破棄として畳む。
          for (const id of unsettledRequestIds(this.ring)) {
            this.emit({ kind: "permissionSettled", id, outcome: "discarded", answer: null });
          }
        }
      }
      await this.launch(null);
    } finally { finishStart(); }
  }

  private async launch(resumeSessionId: string | null,
    options: { onReady?: () => void; allowRestart?: boolean } = {}): Promise<boolean> {
    if (this.shutdownRequested || this.launching) return false;
    this.launching = true;
    this.startupFailureValue = null;
    const generation = ++this.brainGeneration;
    let finishLaunch!: () => void;
    this.launchFinished = new Promise(resolve => { finishLaunch = resolve; });
    try {
      this.setState("starting");
      const create = this.opts.createBrain ?? ((id, o) => createMasterBrain(id, o));
      let brain: MasterBrain;
      try {
        brain = create(this.opts.brainId, {
          costLedger: this.costLedger,
          onRawEvent: (raw) => { if (this.brainGeneration === generation) this.onRawEvent(raw); },
          ackTimeoutMs: MASTER_ACK_TIMEOUT_MS,
          // PR-M3: チャット UI の逐次描画（partial）を有効化する。
          // 差分は `text`/`thinking` の partial:true として流れ、ブロック完了時に
          // partial:false の全文が来て置き換わる（claudeEvents.ts の正規化）。
          includePartialMessages: true,
        });
      } catch (err) {
        this.startupFailureValue = err;
        this.fail(`master 頭脳（${this.opts.brainId}）を作れませんでした: ${(err as Error).message}`);
        return false;
      }
      this.brain = brain;
      this.startedAt = Date.now();
      try {
        await brain.start({
          cwd: this.opts.cwd,
          model: this.opts.model,
          permissionMode: this.opts.permissionMode,
          systemPrompt: this.opts.systemPrompt,
          controlMcp: null,
          mcpConfigPath: this.opts.mcpConfigPath,
          resumeSessionId,
          extraArgs: this.opts.extraArgs,
        });
      } catch (err) {
        this.startupFailureValue = err;
        // A rejected start can still have created a process. Keep it owned until stop finishes.
        try { await this.stopBrain(brain); }
        catch (stopError) {
          this.startupFailureValue = stopError;
          this.stopping = true;
          this.fail(`起動失敗後の統括の終了を確認できません: ${(stopError as Error).message}`);
          return false;
        }
        this.brain = null;
        this.fail(`master（chat）の起動に失敗しました: ${(err as Error).message}`);
        if (options.allowRestart !== false) this.scheduleRestart();
        return false;
      }
      if (this.shutdownRequested) {
        await this.stopBrain(brain);
        this.brain = null;
        this.pid = null;
        this.setState("stopped");
        return false;
      }
      try {
        this.pid = brain.pid ?? null;
        if (this.opts.registeredConversations) this.lastSessionId = brain.sessionId();
        options.onReady?.();
        const boundary = brain.conversationBoundary;
        if (boundary && !this.ring.some(item => item.event.kind === "cleared" && item.event.requestId === boundary.requestId)) {
          const recorded = await this.log.boundaryRecorded(boundary.requestId);
          if (this.shutdownRequested) throw new Error("サーバ終了中です。");
          if (recorded === false) this.emitChat({ kind: "cleared", ...boundary });
          else if (recorded === null) this.handlers.onNotice(this.id, "保存済みの会話を復元しました。古い表示境界の記録は確認できないため、現在の表示履歴を保持しています。");
        }
        this.pump = this.runPump(brain, generation);
        this.setState("idle");
      } catch (error) {
        // A ready process remains owned even if local readiness setup fails.
        await this.stopBrain(brain);
        this.brain = null;
        this.pid = null;
        throw error;
      }
      if (resumeSessionId) {
        this.handlers.onNotice(
          this.id,
          `master（chat）を --resume ${resumeSessionId} で復帰させました`,
        );
      }
      return true;
    } finally { this.launching = false; finishLaunch(); }
  }

  private stopBrain(brain: MasterBrain): Promise<void> {
    const existing = this.brainStops.get(brain);
    if (existing) return existing;
    const operation = Promise.resolve().then(() => brain.stop());
    this.brainStops.set(brain, operation);
    void operation.finally(() => {
      if (this.brainStops.get(brain) === operation) this.brainStops.delete(brain);
    }).catch(() => {});
    return operation;
  }

  /** イベントの汲み出しループ。brain が終わる（プロセス exit）まで回る。 */
  private async runPump(brain: MasterBrain, generation: number): Promise<void> {
    try {
      for await (const ev of brain.events()) {
        // The current process may discard its questions after exit. Other late
        // events must not revive it or change a replacement conversation.
        if (this.brain !== brain && !(this.brain === null && this.brainGeneration === generation &&
            ev.kind === "permissionSettled")) continue;
        this.onBrainEvent(ev);
      }
    } catch (err) {
      if (this.brain === brain)
        this.emit({ kind: "notice", level: "error", text: `イベント読み取りで例外: ${(err as Error).message}` });
    }
  }

  private onBrainEvent(ev: MasterEvent): void {
    switch (ev.kind) {
      case "session": {
        this.lastSessionId = ev.sessionId;
        this.lastModel = ev.model;
        const control = ev.mcpServers.find((s) => s.name === "ebi-control");
        if ((!control || control.status !== "connected") && !ev.capabilities.includes("registered-task-tools")) {
          // R5: 「ツールが見えないまま会話が始まる」静かな故障を、文面ではなく構造で検出する。
          this.handlers.onNotice(
            this.id,
            `master（chat）の ebi-control MCP が connected ではありません（${control?.status ?? "未接続"}）。` +
              `spawn / send_message / reply_to_master が使えない状態です`,
          );
        }
        break;
      }
      case "turnEnd": {
        if (this.opts.brainId === "codex") this.codexTurnPending = false;
        this.costLedger.noteProcessTotal(this.processKey(), ev.costUsd);
        // PR-M6: usage を出す**前に**状態を落とす。contextGuard の「キリが良いか」判定は
        // registry の master status（= this.stateValue）を読むので、busy のまま usage を
        // 渡すと /clear 促し（quiescent 通知）が永久に発火しない。
        if (!this.stopping && !this.shutdownRequested && !this.resetting)
          this.setState(this.pending > 0 ? "waiting" : "idle");
        if (ev.usage) {
          this.handlers.onUsage(this.id, {
            model: this.lastModel ?? this.opts.model,
            costUsd: brainSupportsCost(this.brain) ? this.costLedger.total() : null,
            contextUsedPct: ev.usage.contextUsedPct,
            contextSize: ev.usage.contextSize,
            tokens: {
              input: ev.usage.input,
              output: ev.usage.output,
              cacheRead: ev.usage.cacheRead,
              cacheCreation: ev.usage.cacheCreation,
            },
          });
        }
        break;
      }
      case "permission":
      case "question": {
        this.pending += 1;
        if (!this.stopping && !this.shutdownRequested && !this.resetting) this.setState("waiting");
        break;
      }
      case "permissionSettled": {
        if (this.pending > 0) this.pending -= 1;
        // 保留が解けたらターンの実行へ戻る。**waiting のときだけ**動かす
        //（exit → discardAll の順で来たときに stopped を busy へ上書きしないため）。
        if (!this.stopping && !this.shutdownRequested && !this.resetting && this.stateValue === "waiting")
          this.setState(this.pending > 0 ? "waiting" : "busy");
        break;
      }
      case "notice": {
        if (ev.level !== "info") this.handlers.onNotice(this.id, `master（chat）: ${ev.text}`);
        break;
      }
      case "exit": {
        this.onExit(ev.code, ev.signal);
        break;
      }
      default:
        break;
    }
    this.emit(ev);
  }

  /** 生イベントの覗き口（rate_limit_event → UsageStore の枠情報）。 */
  private onRawEvent(raw: unknown): void {
    const limits = parseRateLimitEvent(raw);
    if (limits) this.handlers.onRateLimits(this.id, limits);
  }

  private processKey(): string {
    return this.lastSessionId ?? `pid-${this.pid ?? 0}-${this.startedAt}`;
  }

  private onExit(code: number | null, signal: string | null): void {
    this.codexTurnPending = false;
    this.brain = null;
    this.pid = null;
    this.pending = 0;
    if (this.stopping) {
      this.setState(this.resetting && !this.shutdownRequested ? "starting" : "stopped");
      return;
    }
    const aliveMs = Date.now() - this.startedAt;
    if (aliveMs >= this.policy.minHealthyMs) this.consecutiveFailures = 0;
    else this.consecutiveFailures += 1;
    this.handlers.onNotice(
      this.id,
      `master（chat）のプロセスが終了しました（code=${code} signal=${signal} 生存 ${aliveMs}ms）`,
    );
    this.setState("stopped");
    this.scheduleRestart();
  }

  /** プロセス死亡 → `--resume <sessionId>` で自動復帰（設計書 §8-R1）。 */
  private scheduleRestart(): void {
    if (this.stopping || this.shutdownRequested || this.resetting || this.restartTimer) return;
    if (this.opts.brainId === "codex") {
      // Codex App Server may have completed writes after the last observed
      // event. Resume only after provider turn and checkout reconciliation.
      this.handlers.onNotice(this.id,
        "Codex master は自動復帰しません。直前のturn、成果差分、承認状態を照合してから手動で再開してください");
      return;
    }
    if (this.consecutiveFailures >= this.policy.maxConsecutiveFailures) {
      this.handlers.onNotice(
        this.id,
        `master（chat）が短時間に ${this.consecutiveFailures} 回連続で終了したため自動復帰を停止しました` +
          `（crashloop 防止）。設定を確認してください`,
      );
      return;
    }
    const exp = Math.max(0, this.consecutiveFailures - 1);
    const delay = Math.min(this.policy.baseDelayMs * 2 ** exp, this.policy.maxDelayMs);
    this.handlers.onNotice(this.id, `master（chat）を ${delay}ms 後に自動復帰させます`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopping || this.shutdownRequested || this.resetting) return;
      void this.launch(this.lastSessionId).catch((err) => {
        this.fail(`master（chat）の自動復帰に失敗: ${(err as Error).message}`);
      });
    }, delay);
    // サーバの終了を遅らせない（復帰待ちだけでプロセスを生かさない）。
    this.restartTimer.unref?.();
  }

  private fail(text: string): void {
    this.handlers.onNotice(this.id, text);
    this.emit({ kind: "notice", level: "error", text });
    this.setState("stopped");
  }

  /**
   * ボスの発話（WS `chatSend`）。
   * ACK（`--replay-user-messages`）は 3〜5 秒かかるので**待たずに返す**（呼び出し側は投げっぱなし）。
   */
  async sendUserText(
    text: string,
    opts: {
      /** stream-json の image content block として載せる実体（サーバが読み出したもの）。 */
      images?: { mediaType: string; base64: string }[];
      /** UI 表示・master への提示用のメタ（保存先の絶対パスを含む）。 */
      attachments?: ChatAttachment[];
      /** 返信の引用元（PR-M11）。既に sanitize 済みのものを渡す。 */
      replyTo?: ChatReplyRef;
      requestId?: string;
    } = {},
  ): Promise<{ accepted: boolean; reason?: string }> {
    const brain = this.brain;
    if (!brain || this.stopping || this.shutdownRequested || this.resetting || this.launching)
      return { accepted: false, reason: "統括の起動・会話切替・停止中です。今回の入力は未送信です。" };
    if (this.opts.brainId === "codex") {
      if (this.codexTurnPending || this.stateValue !== "idle") {
        return { accepted: false, reason: "Codex master は実行中です。turn の終了を待ってください" };
      }
      if ((opts.images?.length ?? 0) > 0 || (opts.attachments?.length ?? 0) > 0) {
        return { accepted: false, reason: "Codex master の画像・添付ファイル入力は未対応です" };
      }
      this.codexTurnPending = true;
      this.markBusy();
      try {
        const delivery = await brain.send({ text: [
          ...(opts.replyTo ? [replyQuoteLine(opts.replyTo)] : []), text,
        ].join("\n") });
        if (!delivery.acked) throw new Error("App Server did not acknowledge turn/start");
      } catch (err) {
        if (err instanceof MasterInputNotSentError) {
          if (this.brain === brain && !this.stopping && !this.shutdownRequested) {
            this.codexTurnPending = false; this.setState("idle");
          }
          return { accepted: false, reason: err.message };
        }
        // An errored request may still have reached the provider. Hold this
        // session until the process exits; never allow an automatic resend.
        if (this.brain === brain) this.setState("stopped");
        return { accepted: false,
          reason: `Codex turn 投入に失敗し、再送前に照合が必要です: ${(err as Error).message}` };
      }
      this.emitChat({ kind: "user", text,
        ...(opts.requestId ? { requestId: opts.requestId } : {}),
        ...(opts.replyTo ? { replyTo: opts.replyTo } : {}) });
      return { accepted: true };
    }
    const attachments = opts.attachments ?? [];
    const replyTo = opts.replyTo;
    this.emitChat({
      kind: "user",
      text,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(replyTo ? { replyTo } : {}),
    });
    this.markBusy();
    // 画像は image ブロックとして載せるが、**絶対パスも本文に添える**。
    // master がツール（Read/Bash）で同じファイルを扱えるようにするためで、
    // 画像そのものの内容は image ブロック側から伝わる。
    // 引用ヘッダ → 本文 → 添付フッタ の順で組む。
    // 引用は master の CLI からも 1 行で読める形にする（どの発言への返答かが本文だけで分かる）。
    const body = [
      ...(replyTo ? [replyQuoteLine(replyTo)] : []),
      text,
      ...(attachments.length > 0 ? [`\n[添付ファイル]\n${attachments.map((a) => a.path).join("\n")}`] : []),
    ].join("\n");
    const images = opts.images ?? [];
    void brain.send({ text: body, ...(images.length > 0 ? { images } : {}) }).catch((err) => {
      if (this.brain === brain && !this.resetting && !this.shutdownRequested)
        this.emit({ kind: "notice", level: "error", text: `送信に失敗しました: ${(err as Error).message}` });
    });
    return { accepted: true };
  }

  /**
   * エビからの配送（reply_to_master / idle 通知 / inject_message）。
   * PTY 注入は使わず **stdin の user メッセージ 1 行**として届ける。
   * 返り値の confirmed は replay ACK（プロトコル上の投入 ACK）が取れたか。
   */
  async deliverFromEbi(d: MasterChatDelivery): Promise<{ ok: boolean; confirmed: boolean }> {
    const brain = this.brain;
    if (!brain || this.stopping || this.shutdownRequested || this.resetting || this.launching) return { ok: false, confirmed: false };
    // The read-only Codex bridge has no ebi-control delivery contract yet.
    if (this.opts.brainId === "codex") return { ok: false, confirmed: false };
    this.emitChat({ kind: "inbound", from: d.from, tag: d.kind, text: d.message });
    this.markBusy();
    try {
      const { acked } = await brain.send({ text: d.body });
      return { ok: true, confirmed: acked };
    } catch (err) {
      if (this.brain === brain && !this.resetting && !this.shutdownRequested)
        this.emit({ kind: "notice", level: "error", text: `エビ返信の投入に失敗: ${(err as Error).message}` });
      return { ok: false, confirmed: false };
    }
  }

  /**
   * master がチャットへ共有した画像を 1 件トランスクリプトへ載せる（PR-M10）。
   *
   * `user` / `inbound` と同じ「ワイヤ側にしか無い kind」なので emitChat を直接呼ぶ
   * （MasterEvent には足さない＝ backend 実装に影響しない）。seq 採番・JSONL 追記・
   * WS broadcast は既存経路に乗るので、**再起動後の snapshot 復元も追加実装ゼロ**で効く。
   * JSONL に載るのは basename と表示メタだけ（base64 は載らない＝ログが肥大しない）。
   */
  shareImage(images: readonly ChatImage[]): void {
    if (images.length === 0) return;
    this.emitChat({ kind: "image", images: [...images] });
  }
  /** Display a server-owned Task result. This neither starts a turn nor creates user speech. */
  notifyTaskResult(result: TaskResultSummary): void {
    const recipient = taskResultRecipient(result);
    if (recipient?.masterId !== this.id || recipient.threadId !== this.currentThreadId) return;
    const previous = [...this.ring].reverse().find(envelope => envelope.event.kind === "taskResult" && envelope.event.result.id === result.id);
    if (previous?.event.kind === "taskResult" && JSON.stringify(previous.event.result) === JSON.stringify(result)) return;
    this.emitChat({ kind: "taskResult", result: structuredClone(result) });
  }

  /** 実行中ターンの中断（WS `chatStop`）。会話は殺さない。 */
  async interrupt(): Promise<void> {
    if (this.stopping || this.shutdownRequested || this.resetting || this.launching) return;
    await this.brain?.interrupt();
  }

  /**
   * 承認/質問への応答（WS `chatAnswer`）。
   * pending の増減と状態遷移は **`permissionSettled` イベント側**で行う
   *（破棄・中断でも同じ経路を通るので、ここで先に引くと二重に減る）。
   */
  async answer(
    requestId: string,
    decision: { allow?: boolean; choice?: string[]; text?: string },
  ): Promise<void> {
    const brain = this.brain;
    if (!brain || this.stopping || this.shutdownRequested || this.resetting || this.launching) throw new Error("master（chat）が起動していません");
    await brain.answer(requestId, {
      ...(decision.allow === undefined ? {} : { allow: decision.allow }),
      ...(decision.choice === undefined ? {} : { choice: decision.choice }),
      ...(decision.text === undefined ? {} : { note: decision.text }),
    });
  }

  /**
   * `--permission-prompt-tool`（制御MCP の permission_prompt → `POST /control/chat-permission`）
   * から届いた承認要求。**ボスが答えるまで resolve しない**（自動拒否しない・裁定どおり）。
   * signal は HTTP 接続の切断（claude 側がツール呼び出しを諦めた）で発火する。
   */
  async handlePermissionRequest(
    req: MasterPermissionRequest,
    signal?: AbortSignal,
  ): Promise<MasterPermissionDecision> {
    const brain = this.brain;
    if (!brain || this.stopping || this.shutdownRequested || this.resetting || this.launching)
      return { behavior: "deny", message: "master（chat）が起動していません" };
    if (!brain.requestPermission) {
      return {
        behavior: "deny",
        message: `頭脳（${this.opts.brainId}）は承認 UI に対応していません`,
      };
    }
    return brain.requestPermission(req, signal);
  }

  /**
   * 新しい会話を始める（WS `chatNew`）。
   *
   * ヘッドレス CLI には `/clear` が無いので、**プロセスを止めて `--resume` 無しで起動し直す**。
   * 文脈（＝CLI 側の会話履歴）がリセットされ、区切りとして `cleared` イベントを 1 件流す。
   * UI はこれを見てトランスクリプトを畳む（＝表示も軽くなる）が、JSONL は追記のままで
   * 過去は失われない。設計書 §10 Q-3 の「手動ボタン先行」。
   *
   * 自動復帰（scheduleRestart）と競合しないよう、停止中は stopping を立てて exit を吸収する。
   */
  async newConversation(request?: { requestId: string; oldThreadId: string }): Promise<void> {
    if (this.opts.brainId === "codex") {
      const brain = this.brain;
      if (!this.opts.registeredConversations || !brain?.newConversation)
        throw new Error("Codex master の新しい会話は結果照合とrun台帳の接続後に利用できます");
      if (!request || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(request.requestId) ||
          typeof request.oldThreadId !== "string" || !request.oldThreadId || request.oldThreadId.length > 200)
        throw new Error("新しい会話の確認要求が不正です。");
      if (this.shutdownRequested || this.resetting || this.launching || this.stateValue !== "idle" || this.codexTurnPending || this.pending)
        throw new Error("統括の実行・会話切替・終了が進行中です。新しい要求は開始していません。");
      if (brain.sessionId() !== request.oldThreadId) throw new Error("確認した会話が切り替わっています。現在の会話を確認してください。");
      this.resetting = true;
      let finishReset!: () => void;
      this.resetFinished = new Promise(resolve => { finishReset = resolve; });
      this.setState("starting");
      try {
        const boundary = await brain.newConversation(request);
        if (this.shutdownRequested) throw new Error("サーバ終了中です。会話の保存結果を再接続後に確認してください。");
        this.lastSessionId = boundary.newThreadId;
        if (!this.ring.some(item => item.event.kind === "cleared" && item.event.requestId === boundary.requestId)) {
          this.costLedger.reset();
          this.emitChat({ kind: "cleared", ...boundary });
          this.emit({ kind: "session", sessionId: boundary.newThreadId, model: this.opts.model,
            apiKeySource: null, mcpServers: [], capabilities: ["read-only", "registered-conversations"] });
        }
        this.setState("idle");
      } catch (error) {
        this.setState("stopped");
        throw error;
      } finally { this.resetting = false; finishReset(); }
      return;
    }
    if (!this.startInvoked || this.shutdownRequested || this.resetting || this.launching || this.stateValue === "starting")
      throw new Error("統括の会話切替・起動・終了が進行中です。新しい要求は開始していません。");
    this.resetting = true;
    let finishReset!: () => void;
    this.resetFinished = new Promise(resolve => { finishReset = resolve; });
    this.stopping = true;
    this.setState("starting");
    try {
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      if (this.brain) await this.stopBrain(this.brain);
      await this.pump;
      // The old process is known stopped, even if its backend omitted discard events.
      for (const id of unsettledRequestIds(this.ring))
        this.emit({ kind: "permissionSettled", id, outcome: "discarded", answer: null });
      this.brain = null;
      this.pid = null;
      this.pending = 0;
      // Switch the resume identity and cost only after the replacement is ready.
      if (this.shutdownRequested) throw new Error("サーバ終了のため会話を切り替えていません。");
      this.stopping = false;
      const ready = await this.launch(null, { allowRestart: false, onReady: () => {
        this.lastSessionId = null;
        this.consecutiveFailures = 0;
        this.costLedger.reset();
        // The new process is ready. Emit the boundary before consuming its events.
        this.emitChat({ kind: "cleared" });
      } });
      if (!ready) throw new Error("新しい統括の起動を確認できません。表示と使用量は保持しています。");
    } catch (error) {
      this.stopping = true;
      this.setState("stopped");
      throw error;
    } finally {
      this.resetting = false;
      if (this.shutdownRequested) this.stopping = true;
      finishReset();
    }
  }

  /** 停止（サーバ終了時）。以降の自動復帰は行わない。 */
  async stop(): Promise<void> {
    this.shutdownRequested = true;
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.brain) await this.stopBrain(this.brain);
    await this.startFinished;
    await this.launchFinished;
    await this.resetFinished;
    await this.pump;
    this.brain = null;
    this.pid = null;
    this.setState("stopped");
  }

  /**
   * 会話の一括復元（WS `chatSnapshot`）。
   * before 指定時はその seq より前を返す。events は seq 昇順。
   */
  snapshot(opts: { before?: number; limit?: number } = {}): { events: MasterChatEnvelope[]; hasMore: boolean } {
    const limit = Math.max(1, Math.min(opts.limit ?? this.snapshotLimit, this.snapshotLimit));
    const threadId = this.opts.registeredConversations ? this.currentThreadId : null;
    const visible = threadId ? this.ring.filter(item => item.threadId === threadId ||
      item.event.kind === "cleared" && item.event.newThreadId === threadId) : this.ring;
    const pool = opts.before == null ? visible : visible.filter((e) => e.seq < opts.before!);
    const events = pool.slice(-limit);
    // まだメモリ上に古いものが残っている、または ring から溢れた分がある（＝ JSONL にはある）。
    const oldestIsRingOldest =
      events.length > 0 && this.ring.length > 0 && events[0]!.seq === this.ring[0]!.seq;
    const hasMore = pool.length > events.length || (this.truncated && oldestIsRingOldest);
    return { events, hasMore };
  }

  /** ターン開始。未応答の承認/質問があるときは waiting を優先する（UI のスティッキーバー用）。 */
  private markBusy(): void {
    if (this.pending > 0) return;
    this.setState("busy");
  }

  private setState(state: MasterChatState): void {
    if (this.shutdownRequested && state !== "stopped") return;
    if (this.stateValue === state) return;
    const wasBusy = this.stateValue === "busy";
    this.stateValue = state;
    try { this.handlers.onState(this.id, state, this.pending); }
    catch (error) { this.reportObserverError("状態表示", error); }
    // registry の status（idle/busy）にも写す（contextGuard の quiescence 判定に効く）。
    if (wasBusy !== (state === "busy")) {
      try { this.handlers.onRegistryChange(); }
      catch (error) { this.reportObserverError("チーム表示", error); }
    }
  }

  private emit(ev: MasterEvent): void {
    const chat = toChatEvent(ev, brainSupportsCost(this.brain) ? this.costLedger.total() : null);
    if (chat) this.emitChat(chat);
  }

  private emitChat(event: MasterChatEvent): void {
    this.seq += 1;
    const envelope: MasterChatEnvelope = { seq: this.seq, ts: Date.now(), event,
      ...(this.opts.registeredConversations ? { threadId: event.kind === "session" ? event.sessionId :
        event.kind === "cleared" ? event.newThreadId ?? this.currentThreadId : this.currentThreadId } : {}) };
    this.ring.push(envelope);
    if (this.ring.length > this.snapshotLimit) {
      this.ring.splice(0, this.ring.length - this.snapshotLimit);
      this.truncated = true;
    }
    this.log.append(envelope);
    try { this.handlers.onEvent(this.id, envelope); }
    catch (error) { this.reportObserverError("会話表示", error); }
  }

  private reportObserverError(label: string, error: unknown): void {
    try { this.handlers.onNotice(this.id, `${label}への通知に失敗しました。再接続して記録を確認してください: ${String(error)}`); }
    catch { /* A broken display observer must not lose process ownership or undo a known commit. */ }
  }

  /** テスト用: 会話ログの書き込み完了を待つ。 */
  flushLog(): Promise<void> {
    return this.log.flush();
  }
}

// ===== 返信（引用）ヘルパ（PR-M11）=====

/**
 * クライアント由来の引用参照を安全な形にする。
 *
 * - seq は有限の正整数だけ通す（存在しない seq でも表示は壊れないので、存在確認まではしない）
 * - excerpt は制御文字（改行・タブを含む）を空白へ潰し、`MAX_REPLY_EXCERPT` で切る
 *   ＝ CLI へ渡る行が 1 行に収まり、長さでログを汚されない
 */
export function sanitizeReplyRef(ref: unknown): ChatReplyRef | undefined {
  if (!ref || typeof ref !== "object") return undefined;
  const { seq, excerpt } = ref as { seq?: unknown; excerpt?: unknown };
  if (typeof seq !== "number" || !Number.isFinite(seq) || !Number.isInteger(seq) || seq <= 0) {
    return undefined;
  }
  const raw = typeof excerpt === "string" ? excerpt : "";
  const flat = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return { seq, excerpt: flat.slice(0, MAX_REPLY_EXCERPT) };
}

/** master の CLI へ届く引用ヘッダ 1 行。 */
export function replyQuoteLine(ref: ChatReplyRef): string {
  return `> [reply to master#${ref.seq}] ${ref.excerpt}`;
}

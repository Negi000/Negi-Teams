import { isDeepStrictEqual } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { ProviderCatalog } from "./modelRegistry.ts";
import { resolveTaskRolePin } from "./taskModelBinding.ts";
import { EXECUTION_SCHEDULING_HELD_NOTE, type ExecutionScheduleOutcome } from "./executionScheduling.ts";

type VersionedConfiguration = Extract<ProjectConfiguration, { schema: "negi-project-configuration/2" }>;
export interface ModelGenerationIdentity { version: number; hash: string }
export interface ModelGenerationTurnScope {
  /** Only the host may re-enter its live turn's already admitted generation. */
  run<T>(operation: () => Promise<T>): Promise<T>;
}
interface TurnContext {
  current: VersionedConfiguration; history: ProjectConfiguration[]; live: boolean; accepting: boolean;
  pending: Set<Promise<unknown>>;
}
type HoldReason = "settings-unavailable" | "settings-release-unconfirmed" | "project-settings-require-restart" | "coordinator-handoff-required" |
  "catalog-unavailable" | "profile-unavailable";
export interface ModelGenerationStatus {
  scope: "new-tasks";
  status: "active" | "pending" | "held";
  active: ModelGenerationIdentity;
  saved: ModelGenerationIdentity | null;
  canActivate: boolean;
  reason: string;
  holdReason: HoldReason | null;
}
const identity = (configuration: ProjectConfiguration): ModelGenerationIdentity =>
  ({ version: configuration.version, hash: configuration.hash });
const reasons: Record<HoldReason, string> = {
  "settings-release-unconfirmed": EXECUTION_SCHEDULING_HELD_NOTE,
  "settings-unavailable": "署名付きの担当設定を確認できないため、適用を保留しています。",
  "project-settings-require-restart": "作業場所・検証条件などの変更は、設定を確認して再起動してください。",
  "coordinator-handoff-required": "統括の変更には会話の引継ぎが必要です。現在の会話とTaskは保持されています。",
  "catalog-unavailable": "現在のモデル一覧とアカウントを確認できないため、適用を保留しています。",
  "profile-unavailable": "選択した担当のモデル・推論強度を利用できることを確認できません。モデル一覧と保存版を確認してください。",
};
export class ModelGenerationHeldError extends Error {
  constructor(readonly reason: HoldReason) { super(reasons[reason]); this.name = "ModelGenerationHeldError"; }
}
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Model generation: " + message); }

/** Active pointer only. Durable generations remain in the original signed
 * configuration history; activation never rewrites Task pins or compiler data. */
export class RuntimeModelGenerations {
  private activeConfiguration: VersionedConfiguration;
  private readonly boot: VersionedConfiguration;
  private readonly turns = new AsyncLocalStorage<TurnContext>();
  private schedulingHeld = false;
  private pendingTurns = 0;
  private deferredHeld = false;
  private flushQueued = false;
  private readonly deferred = new Map<() => void, {
    result: Promise<ExecutionScheduleOutcome>; settle: (outcome: ExecutionScheduleOutcome) => void;
  }>();
  constructor(private readonly options: {
    configuration: Pick<LocalProjectConfiguration, "admitWithHistory">;
    boot: VersionedConfiguration;
    coordinatorHash: string;
    catalogs: () => readonly ProviderCatalog[];
  }) {
    check(/^[0-9a-f]{64}$/.test(options.boot.hash) && /^[0-9a-f]{64}$/.test(options.coordinatorHash), "verified boot identity required");
    this.boot = structuredClone(options.boot);
    this.activeConfiguration = structuredClone(options.boot);
    this.options = Object.freeze({ ...options });
  }
  get activeHash(): string { return this.activeConfiguration.hash; }
  active(): ModelGenerationIdentity { return identity(this.activeConfiguration); }
  private borrow<T>(turn: TurnContext, operation: () => Promise<T>): Promise<T> {
    check(turn.live, "turn generation is no longer admitted");
    const result = this.turns.run(turn, async () => {
      const value = await operation();
      check(turn.live, "turn generation was released during an operation");
      return value;
    });
    turn.pending.add(result);
    void result.finally(() => turn.pending.delete(result)).catch(() => {});
    return result;
  }
  /** Server-owned scheduler release only. New queued work must acquire its own
   * native admission after this turn releases, without inheriting its ALS pin. */
  deferAfterTurn(operation: () => void): Promise<ExecutionScheduleOutcome> {
    if (this.schedulingHeld) return Promise.resolve("held");
    const previous = this.deferred.get(operation); if (previous) return previous.result;
    let settle!: (outcome: ExecutionScheduleOutcome) => void;
    const result = new Promise<ExecutionScheduleOutcome>(resolve => { settle = resolve; });
    this.deferred.set(operation, { result, settle }); this.flushDeferred(); return result;
  }
  private flushDeferred(): void {
    if (this.flushQueued || this.pendingTurns) return;
    this.flushQueued = true;
    this.turns.exit(() => queueMicrotask(() => {
      this.flushQueued = false;
      if (this.pendingTurns) return;
      const held = this.schedulingHeld || this.deferredHeld; this.deferredHeld = false;
      const deferred = [...this.deferred]; this.deferred.clear();
      for (const [operation, completion] of deferred) {
        if (held) { completion.settle("held"); continue; }
        if (this.pendingTurns) {
          const previous = this.deferred.get(operation);
          if (previous) void previous.result.then(completion.settle);
          else this.deferred.set(operation, completion);
          continue;
        }
        try { operation(); completion.settle("invoked"); }
        catch { completion.settle("held"); } // A failed wake cannot alter a provider result.
      }
    }));
  }
  private assertSchedulingAvailable(): void {
    if (this.schedulingHeld) throw new ModelGenerationHeldError("settings-release-unconfirmed");
  }

  private liveHold(configuration: VersionedConfiguration, catalogs: readonly ProviderCatalog[]): HoldReason | null {
    if (!catalogs.length) return "catalog-unavailable";
    try {
      for (const project of configuration.projects) {
        for (const role of ["coordinator", "implementer"] as const) {
          const pin = resolveTaskRolePin(configuration.modelRegistry, catalogs, { role, projectId: project.id });
          const profile = pin.profile;
          if (profile.adapterId !== "codex-app-server" || profile.adapterVersion !== "negi-codex-adapter.1" ||
              profile.providerId !== "openai" || profile.effort === null || profile.capabilityEvidence.accountIdentity !== "verified")
            return "profile-unavailable";
          if (role === "coordinator" && profile.hash !== this.options.coordinatorHash) return "coordinator-handoff-required";
        }
      }
      return null;
    } catch { return "profile-unavailable"; }
  }
  /** Read-only projection from a history revision already authenticated by the
   * settings endpoint. POST activation independently reauthenticates it. */
  inspect(current: ProjectConfiguration | null): ModelGenerationStatus {
    const base = { scope: "new-tasks" as const, active: this.active(), saved: current ? identity(current) : null };
    if (this.schedulingHeld) return { ...base, status: "held", canActivate: false,
      holdReason: "settings-release-unconfirmed", reason: reasons["settings-release-unconfirmed"] };
    if (current?.hash === this.activeHash && isDeepStrictEqual(current, this.activeConfiguration))
      return { ...base, status: "active", canActivate: false, holdReason: null,
        reason: "保存した担当設定を、新しいTaskに適用しています。既存Taskは確定時の設定を保持します。" };
    const hold = current?.schema !== "negi-project-configuration/2" ? "settings-unavailable" :
      !isDeepStrictEqual(current.projects, this.boot.projects) ? "project-settings-require-restart" :
        this.liveHold(current, this.options.catalogs());
    return hold ? { ...base, status: "held", canActivate: false, holdReason: hold, reason: reasons[hold] } :
      { ...base, status: "pending", canActivate: true, holdReason: null,
        reason: "担当設定は保存済みです。「新しいTaskに適用」でこの起動へ反映できます。既存Taskの担当は変わりません。" };
  }
  assertActiveCatalog(catalogs: readonly ProviderCatalog[]): void {
    const hold = this.liveHold(this.activeConfiguration, catalogs);
    if (hold) throw new ModelGenerationHeldError(hold);
  }
  async activate(expectedHash: string): Promise<ModelGenerationStatus> {
    this.assertSchedulingAvailable();
    check(typeof expectedHash === "string" && /^[0-9a-f]{64}$/.test(expectedHash), "saved revision required");
    check(!this.turns.getStore(), "activation cannot borrow a running turn's lease");
    return this.options.configuration.admitWithHistory(expectedHash, async (current, history) => {
      check(history.some(row => row.version === this.activeConfiguration.version &&
        isDeepStrictEqual(row, this.activeConfiguration)), "active signed revision differs");
      const state = this.inspect(current);
      if (state.holdReason) throw new ModelGenerationHeldError(state.holdReason);
      check(current.schema === "negi-project-configuration/2", "versioned revision required");
      const hold = this.liveHold(current, structuredClone([...this.options.catalogs()]));
      if (hold) throw new ModelGenerationHeldError(hold);
      // The native settings lease still owns the saved revision here. No await
      // separates final validation and the in-memory pointer publication.
      this.activeConfiguration = structuredClone(current);
      return this.inspect(current);
    });
  }
  /** Uses the existing native settings lease for the entire callback, including
   * provider I/O. Activation/configuration writers cannot invalidate its pin. */
  async admitCurrent<T>(operation: () => Promise<T>): Promise<T> {
    this.assertSchedulingAvailable();
    const captured = structuredClone(this.activeConfiguration);
    const turn = this.turns.getStore();
    if (turn) {
      check(turn.live && isDeepStrictEqual(turn.current, captured), "turn generation is no longer admitted");
      return this.borrow(turn, operation);
    }
    return this.options.configuration.admitWithHistory(captured.hash, async current => {
      check(isDeepStrictEqual(current, captured), "active signed revision differs");
      return operation();
    });
  }
  /** Keep the native settings lease through provider completion, host tools and
   * durable settlement. A tool callback explicitly re-enters this scope; neither
   * independent HTTP requests nor another broker inherit that authority. */
  async withCurrentTurn<T>(operation: (scope: ModelGenerationTurnScope) => Promise<T>): Promise<T> {
    this.assertSchedulingAvailable();
    check(!this.turns.getStore(), "nested turn admission is unavailable");
    const captured = structuredClone(this.activeConfiguration);
    let admittedTurn: TurnContext | undefined, released = false;
    type Outcome = { ok: true; value: T } | { ok: false; error: unknown };
    // This includes the acquire/release await windows. External scheduler wakes
    // have no turn ALS context and must not race the same settings lease.
    this.pendingTurns++;
    try {
      const result = await this.options.configuration.admitWithHistory<Outcome>(captured.hash, async (current, history) => {
        this.assertSchedulingAvailable();
        check(current.schema === "negi-project-configuration/2" && isDeepStrictEqual(current, captured), "active signed revision differs");
        const turn: TurnContext = { current: structuredClone(current), history: structuredClone(history), live: true,
          accepting: true, pending: new Set() };
        admittedTurn = turn;
        const scope: ModelGenerationTurnScope = Object.freeze({ run: <R>(run: () => Promise<R>): Promise<R> => {
          check(turn.live && turn.accepting, "turn generation is no longer admitted");
          return this.borrow(turn, run);
        } });
        // Box the callback error: outer rejection then cannot be mistaken for
        // release success merely because a release error reuses its identity.
        try { return { ok: true, value: await this.turns.run(turn, () => operation(scope)) }; }
        catch (error) { return { ok: false, error }; }
        finally {
          turn.accepting = false;
          // Provider loss/timeout cannot release settings while an already
          // accepted host callback is still saving its original generation.
          while (turn.pending.size) await Promise.allSettled([...turn.pending]);
          turn.live = false;
        }
      });
      released = true;
      if (!result.ok) throw result.error;
      return result.value;
    } finally {
      if (!released) {
        this.deferredHeld = true;
        if (admittedTurn) this.schedulingHeld = true;
      }
      this.pendingTurns--; this.flushDeferred();
    }
  }
  async admitTask<T>(pin: ModelGenerationIdentity, projectId: string, operation: () => Promise<T>): Promise<T> {
    this.assertSchedulingAvailable();
    const captured = structuredClone(this.activeConfiguration), requested = structuredClone(pin);
    const admitted = async (current: ProjectConfiguration, history: ProjectConfiguration[]) => {
      check(isDeepStrictEqual(current, captured), "active signed revision differs");
      const original = history.find(row => row.version === requested.version && row.hash === requested.hash);
      check(original?.schema === "negi-project-configuration/2" && original.projects.some(project => project.id === projectId),
        "original signed Task generation missing");
      check(current.projects.some(project => project.id === projectId), "Task project is no longer active");
      // The authority still authenticates exact binding/compiler/Knowledge
      // before and after work; the runner still checks the pinned live profile.
      return operation();
    };
    const turn = this.turns.getStore();
    if (turn) {
      check(turn.live, "turn generation is no longer admitted");
      return this.borrow(turn, () => admitted(turn.current, turn.history));
    }
    return this.options.configuration.admitWithHistory(captured.hash, admitted);
  }
}

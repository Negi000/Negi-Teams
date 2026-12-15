// Provider data only. None of these values authorize a model, account, tool,
// retry, or a terminal result. Versioned Task scope supplies its own identities.
export type ProviderSafetyMethod = "model/verification" | "model/safetyBuffering/updated";
export interface ProviderSafetyBuffering {
  readonly model: string; readonly useCases: readonly string[]; readonly reasons: readonly string[];
  readonly showBufferingUi: boolean; readonly fasterModel: string | null;
}
export interface ProviderTurnSafety {
  readonly verifications?: readonly "trustedAccessForCyber"[];
  readonly buffering?: ProviderSafetyBuffering;
}
export type ProviderSafetyNotice = Readonly<{ method: ProviderSafetyMethod; threadId: string; turnId: string }> &
  (Readonly<{ verifications: readonly "trustedAccessForCyber"[] }> | Readonly<{ buffering: ProviderSafetyBuffering }>);
export function isProviderSafetyMethod(method: string): method is ProviderSafetyMethod {
  return method === "model/verification" || method === "model/safetyBuffering/updated";
}
function check(value: unknown): asserts value { if (!value) throw Error("Provider safety notice invalid; outcome needs reconciliation"); }
function text(value: unknown, limit = 200): string {
  check(typeof value === "string" && value.length > 0 && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value)); return value;
}
function list(value: unknown): readonly string[] {
  check(Array.isArray(value) && value.length <= 32); return Object.freeze(value.map(item => text(item, 120)));
}
/** Copy primitive data synchronously; callers cannot change queued metadata. */
export function parseProviderSafetyNotice(method: string, raw: unknown): ProviderSafetyNotice {
  check(isProviderSafetyMethod(method) && raw && typeof raw === "object" && !Array.isArray(raw));
  const p = raw as Record<string, unknown>, threadId = text(p.threadId), turnId = text(p.turnId);
  if (method === "model/verification") {
    check(Array.isArray(p.verifications) && p.verifications.length <= 32 && p.verifications.every(value => value === "trustedAccessForCyber"));
    return Object.freeze({ method, threadId, turnId, verifications: Object.freeze([...new Set(p.verifications)]) as readonly "trustedAccessForCyber"[] });
  }
  check(typeof p.showBufferingUi === "boolean" && (p.fasterModel === undefined || p.fasterModel === null || typeof p.fasterModel === "string"));
  const buffering = Object.freeze({ model: text(p.model), useCases: list(p.useCases), reasons: list(p.reasons), showBufferingUi: p.showBufferingUi,
    fasterModel: p.fasterModel === undefined || p.fasterModel === null ? null : text(p.fasterModel) });
  return Object.freeze({ method, threadId, turnId, buffering });
}
export function updateProviderTurnSafety(prior: ProviderTurnSafety | undefined, notice: ProviderSafetyNotice): ProviderTurnSafety {
  return Object.freeze({ ...prior, ...("verifications" in notice ? { verifications: notice.verifications } : { buffering: notice.buffering }) });
}
export function providerTurnSafetyText(safety: ProviderTurnSafety, method: ProviderSafetyMethod, terminal = false): string | null {
  if (method === "model/verification") return safety.verifications ? "モデルの検証情報を受信しました。" : null;
  const value = safety.buffering; if (!value) return null;
  return (value.showBufferingUi ? (terminal ? "応答中に安全確認のための待機が報告されました。" : "安全確認のため応答を待っています。") : "応答の安全確認状態が更新されました。") +
    (value.reasons.length ? " 確認理由（モデルからの情報）: " + value.reasons.map(reason => reason === "policy-check" ? "安全ポリシーの確認" : reason).join("、") + "。" : "") +
    (value.fasterModel ? " 別モデルの候補: " + value.fasterModel + "。" : "");
}

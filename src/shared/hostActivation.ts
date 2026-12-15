/** A host observation for display. It never grants Task, model or file authority. */
export type HostActivationPhase = "warming" | "held" | "maintenance" | "ready";
export type HostActivationDisplay = HostActivationPhase | "checking" | "read_error";
export interface HostActivationObservation {
  schema: "negi-host-activation/1";
  phase: HostActivationPhase;
}
export function readHostActivation(raw: unknown): HostActivationObservation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Activation observation invalid");
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).sort().join() !== "phase,schema" || row.schema !== "negi-host-activation/1" ||
      !["warming", "held", "maintenance", "ready"].includes(String(row.phase))) throw Error("Activation observation invalid");
  return { schema: row.schema, phase: row.phase as HostActivationPhase };
}
export const hostActivationCopy: Record<HostActivationDisplay, { title: string; detail: string }> = {
  checking: { title: "起動状態を確認中", detail: "接続後に、作業を始めるための準備状態を確認します。" },
  warming: { title: "実行の準備中", detail: "準備が整うと入力できます。会話と作業の記録は引き続き確認できます。" },
  held: { title: "起動を保留中", detail: "設定や保存記録の確認が必要です。設定・保存状態を開いて理由を確認してください。" },
  maintenance: { title: "保存のメンテナンス中", detail: "新しい実行を保留しています。進行中の作業の停止と、記録の確認はできます。" },
  ready: { title: "起動状態を確認しました", detail: "作業を依頼できます。個別の実行条件は、操作時に確認します。" },
  read_error: { title: "起動状態を確認できません", detail: "入力を保持しています。状態を更新してください。進行中の作業は停止できます。" },
};

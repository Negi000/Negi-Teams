const phases = ["draft", "preparation-preview", "prepared", "approval-preview", "approved", "registered", "attention",
  "ready", "waiting-for-capacity", "running", "stopping", "needs-reconciliation", "reconciling", "failed", "interrupted",
  "awaiting-verification", "verifying", "review", "verification-failed", "accepted", "applying", "restoring", "applied", "rolled-back"] as const;
const nativePhases = ["process-bound", "turn-requesting", "turn-acknowledged", "result-observed"] as const;

export const task3StartHoldLabels = Object.freeze({
  "host-held": "Coreの保存状態または起動条件を自宅PCで確認してください。",
  "needs-reconciliation": "先の実行の照合が必要です。自宅PCで保存状態を確認してください。",
  "execution-busy": "別のTaskを実行中です。終了後に開始できます。",
  "result-busy": "別の結果を処理中です。終了後に開始できます。",
  "connection-unconfigured": "自宅PCでCodex接続を設定してください。",
  "connection-unavailable": "自宅PCで選択したCodexアカウントの接続状態を確認してください。",
});
export type Task3StartHold = keyof typeof task3StartHoldLabels;

export interface Task3MobileProgress {
  phase: typeof phases[number];
  nativePhase: typeof nativePhases[number] | null;
}

export function parseTask3MobileProgress(value: unknown): Task3MobileProgress {
  const row = value as Task3MobileProgress | null;
  if (!row || Object.keys(row).sort().join() !== "nativePhase,phase" || !phases.includes(row.phase) ||
    (row.nativePhase !== null && !nativePhases.includes(row.nativePhase))) throw Error("Invalid Task3 progress projection");
  return { phase: row.phase, nativePhase: row.nativePhase };
}

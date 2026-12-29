import type { StartupPhase } from "../startupTrace.ts";
import { StagedTaskAuthorityChangedError } from "./versionedTaskApprovalEvidence.ts";

const settingsMessages = {
  "settings-missing": "保存済みの設定を読み込めません。プロジェクト設定で登録状況を確認してください。",
  "settings-changed": "起動中に設定が変わりました。設定の保存が終わってからTeamsを再起動してください。",
  "settings-empty": "登録されたプロジェクトがありません。プロジェクト設定で作業先を登録してください。",
  "settings-legacy": "現在の設定は第1版です。プロジェクト設定の「担当モデル」で統括・計画と実装の両方を設定し、Teamsを再起動してください。",
  "coordinator-missing": "統括・計画の担当モデルを照合できません。プロジェクト設定の「担当モデル」を確認してください。",
  "implementer-missing": "実装の担当モデルを照合できません。プロジェクト設定の「担当モデル」を確認してください。",
};
type SettingsHold = keyof typeof settingsMessages;
export type TaskStartupHoldReason = "task-contract-authority-changed" | SettingsHold;

export class TaskSettingsHold extends Error {
  constructor(readonly reason: SettingsHold) { super("V2 startup: " + reason); }
}

export function settingsHoldMessage(reason: TaskStartupHoldReason | null) {
  return reason && reason !== "task-contract-authority-changed" ? settingsMessages[reason] : null;
}

/** Publish only a known diagnosis, never an exception message or private path. */
export function taskStartupHoldReason(error: unknown): TaskStartupHoldReason | null {
  if (error instanceof TaskSettingsHold && Object.hasOwn(settingsMessages,error.reason)) return error.reason;
  return error instanceof StagedTaskAuthorityChangedError ? "task-contract-authority-changed" : null;
}

const steps: Partial<Record<StartupPhase, string>> = {
  "storage-registration": "保存先の登録確認",
  "legacy-storage-admission": "従来の保存先の確認",
  "indexed-storage-admission": "索引と実行履歴の照合",
  "versioned-open": "実行設定と履歴の読み込み",
  "versioned-current": "設定版の照合",
  "versioned-runtime-audit": "実行記録の検査",
  "versioned-storage-admission": "実行権限と履歴の照合",
  "versioned-reviews-open": "レビュー記録の読み込み",
  "versioned-proofs-open": "承認記録の読み込み",
  "reviews-open": "レビューの準備",
  "tasks-open": "タスクの読み込み",
  "tasks-runtime-audit": "タスクの保存記録の検査",
  "tasks-capacity-init": "実行枠の初期設定",
  "tasks-recovery": "既存タスクの復元",
  "reviews-connect": "タスクとレビューの接続",
  "authoring-open": "依頼作成の準備",
  "integration-review-open": "統合レビューの準備",
  "knowledge-open": "仕様の読み込み",
  "integration-execution-open": "統合実行の準備",
  "task3-authoring-open": "正式な開発依頼の準備",
};

export function startupHoldMessage(reason: TaskStartupHoldReason | null, phase: StartupPhase | undefined, dirty: boolean) {
  const step = phase && Object.hasOwn(steps, phase) ? steps[phase] : undefined;
  const advice = settingsHoldMessage(reason) ?? "保存状態の画面で元の記録を確認してください。";
  return (step ? step + "で起動を保留しています。" : "保存状態・実行設定を確認できないため開始を保留しています。")
    + advice + (dirty ? " 起動時に未コミットの変更も検出しました。正式な開発依頼の画面で対象を確認してください。" : "");
}

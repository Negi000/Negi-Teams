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

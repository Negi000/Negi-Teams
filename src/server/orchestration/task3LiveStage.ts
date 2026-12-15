export const task3LiveStageLabels = {
  "checking-account": "選択済みのCodex接続を確認中",
  "checking-registration": "署名済みの契約と過去の実行を照合中",
  "checking-runtime": "このTaskを実行できるローカル環境を確認中",
  "checking-capacity": "共有実行枠を照合中",
  "checking-step": "この工程の署名と実行枠を照合中",
  "preparing-worktree": "作業ツリーを準備中",
  "checking-launch": "作業ツリーと起動条件を照合中",
  "starting-process": "Windowsプロセスの起動と実行許可を確認中",
  "connecting-model": "Codexの作業スレッドとモデル要求を準備中",
  "settling-step": "工程の結果と共有実行枠を確認中",
  "draining-runtime": "元の実行環境の終了を確認中",
} as const;

export interface Task3LiveStage {
  phase: keyof typeof task3LiveStageLabels;
  at: string;
  stepId?: string;
}

/** Process-local status. It supplies no signed evidence or permission to advance. */
export function task3LiveStage(phase: Task3LiveStage["phase"], stepId?: string): Task3LiveStage {
  return Object.freeze({ phase, at: new Date().toISOString(), ...(stepId === undefined ? {} : { stepId }) });
}

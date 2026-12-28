// Local operator diagnostics only. A checkpoint never proves delivery or authorizes a retry.
export const planningStageLabels = {
  admission: "依頼を登録しました。計画の作成条件の確認は未完了です。",
  connection: "作成条件を確認しました。Codexの初期接続を開始しました。",
  reservation: "送信前の記録を保存しました。送信要求の実行は未確認です。",
  dispatch: "Codexへの送信要求を開始しました。受付は未確認です。",
  acknowledged: "Codexが要求を受け付けました。応答の完了は未確認です。",
  response: "応答を受信しました。内容の検査は未完了です。",
  timeout: "Codexの受付後、応答の完了を待つ時間を超えました。",
  unconfirmed: "Codexの受付後、応答の完了または依頼との対応を確認できませんでした。",
  invalid: "応答が計画の形式または登録済みの工程と一致しませんでした。",
  json: "応答を計画用のJSONオブジェクトとして読み取れませんでした。",
  stepKeys: "応答の工程名または工程数が登録内容と一致しませんでした。",
  action: "各工程の内容には空でない1行の文章が必要です。コードブロックは使用できません。",
  planLimit: "計画の長さが上限を超えました。工程名を含め各500文字、全体4000文字までです。",
  validated: "計画の内容を検査しました。プロセスの終了確認は未完了です。",
  observation: "正常終了を確認しました。応答記録の保存は未確認です。",
  publication: "応答記録を保存しました。署名付き計画の登録は未確認です。",
  published: "署名付き計画を再読しました。依頼への反映を確認してください。",
} as const;
export type PlanningStage = keyof typeof planningStageLabels;
export type ReportPlanningStage = (stage: PlanningStage) => void;

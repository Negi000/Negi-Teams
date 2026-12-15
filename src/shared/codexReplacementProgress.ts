/** Equal-weight verification checkpoints, not elapsed effort or a delivery estimate.
 * An implementation alone never marks a checkpoint verified. Full R/S/Phase/NT/CR
 * requirements in the roadmap still apply to each corresponding roll-up. */
export const codexReplacementCheckpoints = [
  { id: "R1-1", title: "Task契約・保存・状態遷移の自動検証", evidence: "test/versionedTaskService.test.ts（基本一巡と再起動の2件、2026-11-05）", verified: true },
  { id: "R1-2", title: "結果不明時の自動再送拒否・安全状態の自動検証", evidence: "test/providerTurnSafety.test.ts（2026-11-05）", verified: true },
  { id: "R1-3", title: "通常画面で依頼→実行→検証→Review→反映・復旧を一巡", evidence: "2026-11-05。実アカウントと実プロジェクトの検証用コピーを使い、Chromeで同じTaskの依頼から試験用受入、反映、取り消しまで完了。元のGit状態への復元を確認", verified: true },
  { id: "R1-4", title: "起動15秒・受付p95 1秒・一覧/詳細p95 2秒と履歴規模の性能合格", evidence: "2026-11-08。署名付きTask3一件、合成の実行1,000組・受付1,000件・イベント10,000件で通常Coreを変更前後に順次測定。初回を除く各20回のp95はTask詳細2.771秒から2.545秒、過去の計画受付5.114秒から4.891秒。応答の契約・実行・受付と元ファイル6件は一致。起動は各1回で16.685秒と16.938秒。新規受付p95 1秒、起動15秒、一覧・詳細p95 2秒の全体受入と実作業規模の確認が残る", verified: false },
  { id: "R2-1", title: "ChatGPTサブスクで実ログインしモデル一覧を取得", evidence: "2026-11-05、公式CLI 0.166.0-alpha.6、ChatGPT Pro・8モデル、再起動後も再ログイン不要を確認", verified: true },
  { id: "R2-2", title: "選択した実モデルの応答テスト完了", evidence: "2026-11-05、ChatGPT Proでgpt-6.1-solの固定応答を3048msで確認（smoke-a2.json）", verified: true },
  { id: "R2-3", title: "実リポジトリ一件で契約した作業を完結", evidence: "2026-11-05。Negi-Teamsの実コミットの検証用コピーで、許可ツールで指定1ファイルを編集。固定検証と反映後の検証に合格し、取り消しまで完了", verified: true },
  { id: "R2-4", title: "その成果を通常画面でレビュー・受入・反映", evidence: "Chromeで差分表示、試験用の受入、反映を確認。実際の利用者による受入が残る", verified: false },
  { id: "R3-1", title: "五つの独立設定の編集・版整合を自動検証", evidence: "test/executionSettingsEditing.test.ts（2026-11-05）", verified: true },
  { id: "R3-2", title: "Task3準備・承認・登録を自動検証", evidence: "test/task3Authoring.test.ts（合成provider・実行保留の登録、2026-11-05）", verified: true },
  { id: "R3-3", title: "保存した担当・モデル・工程・権限を通常dispatchへ実適用", evidence: "2026-11-06。通常画面から実Codexで完走した文書編集Taskの承認・登録、工程要求とポリシー、ネイティブ側の要求受付と終端の署名を再照合。承認済み文書担当・gpt-6.1-sol・作業ツリー書き込みの1工程で一致", verified: true },
  { id: "R3-4", title: "モデル追加・切替・過去Taskの元設定維持を実モデルで確認", evidence: "2026-11-06。実ChatGPTアカウントでgpt-6.1-sol→gpt-6.1-terra→gpt-6.1-solに切り替え、切替先・復帰先で編集と固定検証に合格。復帰後も元Taskの記録4点は一致。編集→読み取り専用確認の構成では、ツールをapply_patchだけに絞った実gpt-6.1-solの2工程と成果の引き継ぎを確認。計画と承認は合成。工程順だけを変える試験、モデルと工程の同時変更、常駐統括の切替が残る", verified: false },
  { id: "R4-1", title: "会話の永続保存・再読込を自動検証", evidence: "test/masterConversations.test.ts（2026-11-05）", verified: true },
  { id: "R4-2", title: "普段使いの会話・追加指示・画像/ファイル/文脈を一巡", evidence: "照合済みのFile BridgeテキストとPNGをスマホ幅のChromeで確認し、合成の計画担当へ送信。資料変更後の受付照会と模擬App Serverの画像入力を確認。実アカウントでの画像付きUI修正と普段の一巡が残る", verified: false },
  { id: "R4-3", title: "差分・成果・履歴の表示と出典を通常画面で確認", evidence: "実リポジトリの隔離コピーで実Codexが完走したTaskを通常のTask3画面に表示。元の依頼・回答、変更前後、固定検証2件、署名付き工程の成果、反映と取り消し、レビューのSHA-256を照合。幅693pxと390px、書き込み要求とモデル再実行は0件", verified: true },
  { id: "R4-4", title: "ホスト再起動・再接続後も作業文脈と結果を復旧", evidence: "Windowsの通常Coreを再起動し、実ChatGPTアカウントを再選択した状態で署名付き合成Taskの受付・回答・固定検証を再取得。通常と同じHTTP経路の独立2プロセスでは実Taskと同じアカウントを署名で照合し、元の会話とレビューを再取得。実Taskの再送は0件", verified: true },
  { id: "R5-1", title: "Task3のモデル・tools・networkポリシーcodecを自動検証", evidence: "test/task3NativePolicy.test.ts（native実行は未受入、2026-11-05）", verified: true },
  { id: "R5-2", title: "native factory/entrypointと署名・turn所有権を実接続", evidence: "2026-11-05、Windowsの実アカウント試験a14。指定1ファイルの編集、固定検証、署名付き終端、共有枠解放と再読取を確認", verified: true },
  { id: "R5-3", title: "必要なtools・並列・共有枠・未知結果保持を実作業で確認", evidence: "2026-11-06。実gpt-6.1-solの編集→確認で、編集はapply_patchのみ、確認はツールなしと、画面データと実際の起動ポリシーを照合。成果の引き継ぎと固定検証に合格し、共有枠0件へ復帰。並列作業、禁止操作の実行中拒否、競合・部分失敗・未知結果の実作業での確認が残る", verified: false },
  { id: "R5-4", title: "待機/再試行/実行中の停止・期限・権限境界を実機検証", evidence: "実アカウントのTaskをChromeから停止し、別プロセスで元の保存結果を照合して中断済み、共有枠0件、アカウント復帰を確認。同じ環境で次の依頼は受理され、計画は照合待ち。次の実行開始、待機・期限などの検証が残る", verified: false },
  { id: "R6-1", title: "サブスク接続画面のPC/狭幅表示・操作をブラウザー検証", evidence: "2026-11-05 CUA、実測1336/520 CSS pxで横はみ出しなし。モデル選択・再確認後の選択保持・進捗への遷移を確認。実スマホは未確認", verified: true },
  { id: "R6-2", title: "Windowsの通常起動・配布・更新・終了を確認", evidence: "2026-11-06。Dの隔離環境で配布物419件を照合し、開発依存なしの導入、npm startと終了、コンパイル済みWorkerとHTTPS入口を確認。同じ実Codexの署名付きTaskを旧版・新版・旧版で読み直した", verified: true },
  { id: "R6-3", title: "全画面のM3刷新と実スマホの確認・停止・差戻しを受入", evidence: "ローカルHTTPSのChrome幅390pxで復元レビューからの依頼、再ログインと通信復帰後の受付照会、切断中の確認時刻保持を確認。ローカルのスマホ用中継で、停止応答を失った後の実行照会と、元のレビューを照合できない間の修正依頼の受付復旧を確認。自動再送は各0件。照合待ちとプロセス終了を一覧で区別。実スマホの受入が残る", verified: false },
  { id: "R6-4", title: "S01〜S12を含む運用・退避/復元・障害復旧の受入", evidence: "Windowsで合成Task3を別パスへ復元し、共有実行枠3件の解放と、別のGit作業先への後続計画の受付を確認。実Codexの保存記録は元の場所で照合し、設定外の共有台帳は照合待ち。実記録の移設と稼働再開、S01〜S12の受入が残る", verified: false },
  { id: "R7-1", title: "二つ以上の実リポジトリで利用", evidence: "", verified: false },
  { id: "R7-2", title: "十件以上の実Taskを完結", evidence: "", verified: false },
  { id: "R7-3", title: "五作業日以上の継続利用", evidence: "", verified: false },
  { id: "R7-4", title: "重大な常用障害を解消し利用者が最終受入", evidence: "", verified: false },
] as const;
export function codexReplacementProgress() {
  const verified = codexReplacementCheckpoints.filter(item => item.verified).length;
  return { schema: "negi-codex-replacement-progress/1", assessedOn: "2026-11-08", verified,
    total: codexReplacementCheckpoints.length, percent: Math.round(100 * verified / codexReplacementCheckpoints.length),
    method: "常用に向けた28項目のうち、確認が完了した項目の割合です。実装済みの工程や所要時間は、各項目の記録で確認できます。",
    dailyUseAccepted: codexReplacementCheckpoints.every(item => item.verified), checkpoints: codexReplacementCheckpoints };
}

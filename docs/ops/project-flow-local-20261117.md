# ② プロジェクト内の作業導線 — ローカル検証

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-17 JST。利用者が許可した範囲はソース実装とローカル表示検証まで。通常Coreへ配布せず、既存のREADME再試験をレビュー待ちで維持する。

## 実装した導線

- プロジェクト、計画依頼、Task詳細に共通の「依頼 → 計画 → 承認 → 実行・ログ → 成果」を設けた。現在の段階を表示し、各画面から同じプロジェクトへ戻れる。
- 「依頼」は既存のプロジェクト固定・元受付参照ルートを流用。元の文面は明示的にコピーした場合だけ入力へ入り、送信も既存のボタン操作が必要。保存した計画案へのリンクを次の入口にした。
- Taskでは保存された計画受付からプロジェクトを識別する。準備・承認・登録・実行・受入・反映の既存処理と確認条件は変更していない。
- 登録前のログ、保存前の成果などは無効表示。依頼画面ではまず計画案を開いてから承認設定へ進む。レビュー待ちでは承認済みのポリシー、ログ、差分と固定検証へ移動できる。
- 非同期でTaskを読み込んだ後も、指定した計画・設定・成果の位置へ移動する。同じTask内のログへの移動は既存の読取処理だけを呼ぶ。

実装: `task3ProjectFlow.ts`、`task3ProjectSpace.ts`、`task3PlanningPage.ts`、`task3PlanPage.ts`。新規依存、ランタイム、権限、APIの追加なし。プロジェクト画面のCSPは従来どおりscript・formを禁止する。

## 確認結果

- 関連44テスト合格、サーバーTypeScript検査合格。既存のHTTP認証・同一origin・厳密な入力検査も維持した。
- CoreからGETで取得した同じレビュー待ちTaskを、書込要求を拒否する別のローカルHTTPサーバーで表示した。PC 1280×900、スマホ相当390×844・320×720で横はみ出しなし。共通導線は1組、タップ領域は高さ60px以上。
- 依頼画面のプロジェクト固定、計画・承認済み設定への移動、ログの6件の署名付き記録、成果のREADME差分・固定検証2件合格を確認。ブラウザのerror/warnは0件。本人の実スマホ・通常HTTPS入口での②の表示確認は未実施。
- 工程の生出力はこのプレビューの選択工程fixtureに含めていない。「edit の成果を表示」では取得不可の表示となった。既存の選択工程読取の単体テストは合格しているが、今回の画面検証で生出力を確認済みとは扱わない。

既存Task: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`。実行設定SHA-256: `f3eb4be7544351781154d25aa10d42e70e02cdcf61601b5f5f567c10e534ecf1`。

## 保持した状態と未解決事項

検証サーバーの終了時に、実Coreのレビュー待ち・設定hash・実行イベント、Coreのruntime/env/起動設定、元repoとTask作業先のREADMEを前後照合し、一致を確認した。Task作成・実行・承認・受入・反映は0件。自動継続は再開せず、Coreとスマホgatewayの再起動、配布、Pi操作も0件。

実Coreの計画catalogは `available:false / storage-held` を返した。この状態は変更せず、ローカルにもそのまま表示した。新しい依頼の実送信・計画生成・実行の一巡試験はしていない。既存受付のない新規プロジェクトの初回導線も今回の対象外。

## 証跡

出力先はDドライブの既存storage policy・共通coordinatorを使用。追加ピーク8MiB＋25%余裕を予約し、依存・ソースツリーを複製せずに検証した。失敗時のログも保持し、削除は行わない。

最終runは正常終了、出力は467,960割当B、metadata計測complete。テストfixtureの不足・重複importで失敗したログも保持している。この計測はCore/Task/Vault/認証/履歴を含むD全体の容量ではなく、guardはOSのハードクォータではない。

出力ルート:
`D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/project-flow-local-qa/239dafc3ccbec4928d88f9f69dbfefe98fdec8417c54999af443d81a46e5fcb1/payload`

- `focused.log` / `types.log`: テストと型検査。
- `actual-task.json`: GETで取得した保存済みデータ。元の依頼文の代わりに、依頼フォーム部分だけ合成テキストを使用した。
- `ui-verification.json`: ローカル表示・操作の確認範囲と制限。
- `verification.json`: 実Coreと保護ファイルの前後照合、ローカルの全HTTP要求。
- `desktop-project.jpg` / `mobile-project.jpg` / `mobile-320.jpg`: プロジェクト画面。
- `mobile-approval.jpg` / `mobile-log.jpg` / `mobile-result.jpg`: 保存済みTaskの表示。

再現用のローカル検証スクリプト: `D:/NegiTeamsData/Mobile/project-flow-local-qa.mjs`。通常Coreへの反映手順ではない。今回はここで終了し、通常Coreへの反映は別の明示依頼を待つ。

その後の別の明示依頼により、②のUIだけを通常Coreへ反映した。上記はローカル検証完了時点の記録として保持する。[通常Core反映の記録](project-flow-core-20261117.md)。

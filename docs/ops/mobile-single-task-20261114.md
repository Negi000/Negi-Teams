# スマホから新規Taskを1件作成・実行する試験

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-14 JST。**本人がスマホで新規計画を依頼し、保存されたTaskを1回開始した。実行は終了したが、README編集に失敗し、固定検証は不合格。変更ファイルは0件。** 自動継続は停止したまま。再実行・別Taskの実行・受入・元リポジトリへの反映は行わず、この1件のログと結果の確認で終了した。

## 新しい計画と実行準備

本人のスマホからの依頼 `example-id-13` は、2026-11-14 11:55 UTC頃に受付、11:58 UTC頃に `completed` となり、Task `example-id-03` を1件保存した。「計画の準備中」から進まないとの申告時は実際には処理中で、約3分で完成していた。追加送信は行っていない。

README.mdのみ・1試行・10分、editor 1工程、gpt-6.1-sol/low、ネットワーク禁止を確認した。**準備・実行設定確認・登録はPC側の正規APIで担当が実施**し、この準備段階では実行を開始しなかった。登録config SHA-256は `c3907d132a32cf17eb968d2154ae9bbc062b5b87666d339276a5a95db0f65dcf`。APIと画面で `phase=ready`、`canStart=true`、工程 `edit=waiting`、実行イベント0件を確認。本人へ、スマホの同じTaskで「実行を開始」を1回押すよう案内した。その後の実行結果を下記に記録する。

証拠：計画と範囲、登録、実行待ち画面。

## 対象

登録済みの隔離プロジェクト `sample-project` を使い、割当checkoutのREADME.md末尾へこの開発機のWindows Core起動手順を追記する。保存済み固定検証を使う。既存READMEは保持し、認証キーの値を読まず、Dの元リポジトリ・Eの開発リポジトリへ変更を反映しない。上限は1試行・10分。スマホから新しい計画を依頼し、その新規Taskだけを開始する。

## 実施済みの準備

- 元のChatGPTサブスク接続を既存の選択元で復帰し、ready・8モデルを確認。
- 消失した旧Codex実行ファイルを別物で埋めず、正規のconfiguration-preview/saveで設定v4→v5を保存した。変更は公式アプリが報告したCLIパスだけ。モデルregistry・対象ファイル・検証・repository・Vaultは不変。
- 歴史上の旧CLI欠落と現在のCLI欠落を分けた。旧履歴は保持し、旧authoringと両legacy scheduler pumpを保留する。旧固定Masterも自動起動しない。新しいTask3の明示操作は元の選択アカウントと登録済みNative runtimeを使う。
- 型検査と29件の回帰を確認して3モジュールを反映。旧配布は `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/mobile-one-task-adoption/3dbf8e5f514e73f665fd72ed0878276e2e5ade99d0554b11f6e166bedc7c43ea/payload/previous` に保持。
- 実フォームのGETで、CLIパスだけの設定更新でも旧計画からの担当継続がhandoffRequiredになることを発見。署名付きのproject previewがCLIパス以外同じ場合だけ互換とする修正を反映した。元のNative planner・profile・policy・workflowのpinは維持し、plannerモデルを変えた場合の拒否も実サービス回帰で確認。型検査と追加の回帰1件が成功した。最終manifestは `c6df8d6bd7f716cfc9fcd38d720a7f8c9cb607eefde36ea9ec0a2daec61b960f`。
- 認証ready・8モデル、元プロジェクトの担当選択でhandoffRequired=falseを確認。内蔵ブラウザでは元の依頼文コピー・担当選択までを確認して、送信ボタンが有効になることを確認した。送信はせず、PC側の未送信フォームを離れている。本人へスマホでの計画送信を依頼した。

## スマホからの最初の依頼

依頼ID `example-id-09` を確認したが、署名付きの送信前終了記録により `not-sent`、計画案0件。自動再送していない。最初の失敗を one-task-first-not-sent.json に保持する。

原因は、前段の担当一覧ではCLI更新を許可したが、resident promptの起動時判定は旧project executionIdとpreview hashの完全一致を要求していたこと。署名履歴由来の同じprojectでCLIパスだけが違う場合の同一性判定を `task3PlannerGeneration.ts` に集約し、一覧と起動側の両方で使う。role/profile/workflow/policyの照合と元promptの保持、起動設定hashの照合は維持する。

回帰を実際のsession起動・計画送信まで拡張した。初回の合成試験は、fixtureがproject executionIdを起動引数へ埋め込み、CLI更新で起動設定自体が変わるため保留になった。Native本番の起動引数は固定なので、当試験だけ安定したfixture引数を使い、提案データは別の合成ファイルから読む形に修正。本番の起動設定照合を緩めていない。その後、型検査とsessionを通す回帰が成功し、scope/time-limit/modelを変えた場合の拒否も確認した。失敗receiptも保持。

3モジュールへ反映、最終manifestは `bdef6ffde06868acf39de4aa3f384fff4cd9f179f92275299622cc7c5bc02bed`。旧配布は `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/mobile-one-task-adoption/07a6dc8559e47a42ef2ae4f1ea0eb7896d787457aa3f669785a22894a5637eeb/payload/previous` に保持。旧依頼を再実行せず、修正後は本人による新しい計画依頼だけを受け付け、生成するTaskと実行は1件に限る。

既存の計画・Task結果や合成回帰を、今回の実機成功へ数えない。

証拠：CLI変更だけの設定preview、正規保存、接続・計画受付の事前確認。

## スマホから開始した1件の結果

本人から「実行を開始」を押したとの回答を受領。同じTask `example-id-03` の署名記録で、工程の取得1回・モデル要求の受付1回・結果受信1回を確認した。以下はJST。

| 時刻 | 記録 |
| --- | --- |
| 23:09:53 | 工程の実行要求を記録 |
| 23:11:30 | Windows実行プロセスの起動を確認 |
| 23:12:31 | モデル要求を受け付けたことを確認 |
| 23:13:12 | 結果を受信 |
| 23:13:34 | 工程の終了を記録 |

工程の `completed` は実行処理の終了を示す。成果作成の成功ではない。署名付きの担当出力では、PowerShell経由のNode.js引数の引用符が保持されず構文エラーとなり、ファイル操作前に失敗したと報告されている。コマンドそのものと実行経路のどちらに原因があるかは、この試験では独立に特定していない。追加のモデル実行や編集の再試行は行っていない。

既存の固定検証を1回実施した。これは追加のTask実行ではない。

| 固定検証 | 結果 |
| --- | --- |
| READMEに既存内容を保持してCore起動手順を追記 | 不合格 |
| `git diff --check` | 合格 |

最終状態は `verification-failed`、`canStart=false`、`canAccept=false`。変更ファイル一覧は空。元リポジトリと割当checkoutはいずれもGit差分なしで、READMEの改行コードを正規化した内容も一致する。生ファイルのSHA-256はCRLF/LFの差により異なるため、バイト一致とは記録しない。元Core設定・起動設定・既存Muse回答も試験前のハッシュと一致した。

内蔵ブラウザの幅390pxでも「固定検証は不合格でした。」、実行時刻、担当の失敗報告を再表示できた。実スマホでの作成依頼と開始操作は本人確認済み。今回の終了結果を実スマホで閲覧できたことは、まだ本人確認していない。

証拠：最終確認、Task詳細、署名付き工程ログ、担当出力、README比較、不合格の画面、出力本文の画面。

**終了条件：Taskの開始はこの1件のみ。自動継続の再開、再実行、受入、反映は0回。** Coreとスマホ入口は結果を閲覧するために保持する。README編集の失敗原因の特定・修正と再試験、開始からモデル要求までの待ち時間の調査は未実施の残作業。今回をスマホからの実装成功や常用合格には数えない。

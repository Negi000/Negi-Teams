# スマホTaskの編集コマンド修正と1件の再試験

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-15 JST。**本人がスマホから開始した新規Task1件は編集を完了し、固定検証2件とも合格、レビュー待ちで終了した。** 自動継続は停止したまま。前回Task `example-id-03` は再実行していない。受入・反映は行っていない。

## 原因と修正

元の実行thread `example-id-01` の保存済みJSONLで、失敗した `exec_command` と返却された構文エラーを確認した。Windows PowerShellから `node -e` に渡された `require("node:fs")` が、Node側のエラー表示では `require(node:fs)` になっていた。ファイル操作前の構文解析で失敗しており、前回のREADMEは変更されていない。

同じWindows PowerShellへ、ファイル操作をしない短いJavaScriptを渡す回帰を追加した。`-e` は同じ引用符欠落で失敗し、単一引用符のhere-stringを標準入力へ渡す方法は二重引用符・改行・バッククォートを保持して成功した。実Taskやモデルを呼ばないローカル再現である。

`task3NativeOutputInstruction` は、`provider-native` が `apply_patch` を含むにもかかわらず、明示的な `apply_patch` 選択時だけ編集ツール名を案内していた。プリセットの書込み担当にも `apply_patch` を指定するよう修正した。Windows向けには `node -e/-p` の引用符問題と標準入力の利用を案内する。権限・ネットワーク・署名・実行回数の制約は変更していない。

## 検証と配置

- `test/task3NativeTurn.test.ts` の14件が合格（今回追加した2件を含む）。
- serverの型検査と、配置候補のJavaScript構文検査が合格。
- 既存Coreの出典を検証し、`task3NativeTurn.js` の案内関数だけを更新。旧モジュール・manifest・runtime参照を保持し、437ファイルのmanifest検証を通した。
- 配置後manifest: `868ca6217c87d1c2b4632bf983b40d39dfb62c33bcee10affc51ef64820833ef`。
- 通常ランチャーでCoreを再起動。計画catalogが200・available、元の保存版v4の計画担当 `gpt-6.1-sol/low` が継続可能であることを確認した。

検証・配置のcohort: `71df685bace16005ec03e4caf6539934a97e717d052f187e87e1adb9d063d36d`。既存のDのstorage policyと共通coordinatorを使い、追加ピーク8MiBずつを予約した。検証stageは33,400割当B、旧版を含む配置stageは111,312割当B。依存・Native・SDKの追加コピー、Docker追加、既存データの削除は行っていない。

原コマンドと失敗出力、回帰結果、配置・切戻し先。

## 新規Taskの準備

最初の計画受付は `example-id-12`。担当が「editor1工程」を工程ID `editor1` と誤読し、登録済みの工程 `edit`／担当 `editor` で保存してよいか確認して終了した。計画0件・Task実行0件であり、この失敗を最初の計画結果に保持した。

「工程ID editが1件・担当ID editor、既存設定は変更不要」と訂正した新しい受付は `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`。計画用のモデル要求は合計2件であり、1件だったとは記録しない。両依頼とも送信前に固定IDで保存し、同じ依頼を重複送信していない。Taskの範囲はREADME.mdのみ・工程ID editが1件・担当ID editor・gpt-6.1-sol/low・ネットワーク禁止・1試行・10分。前回Taskの変更・再実行は禁止し、新規checkoutだけを使う。

新規Task `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa` を1件保存した。タイトルは「引用符修正後の再試験：割当checkoutのREADMEにWindows Core起動手順を追記」。上記の範囲と、工程ID edit／担当ID editor／gpt-6.1-sol・lowをPC側で照合し、正規のpreview・confirm・register経路で登録した。

config SHA-256は `f3eb4be7544351781154d25aa10d42e70e02cdcf61601b5f5f567c10e534ecf1`。APIで `phase=ready`・`canStart=true`・工程edit=waiting・実行イベント0件を確認した。登録結果・開始前の詳細を保持する。

この開始前確認後、本人へスマホの開始ボタンを1回だけ押すよう案内した。以下に実行後の結果を記録する。

## スマホから開始した1件の結果

本人から「実行を開始」を押したとの回答を受領。固定したTask・config SHA-256のまま、署名記録で開始1回・モデル要求の受付1回・終了1回を確認した。

| 2026-11-15 JST | 記録 |
| --- | --- |
| 01:19:15 | 工程の実行要求 |
| 01:21:07 | Windows実行プロセスの起動を確認 |
| 01:22:20 | モデル要求の受付を確認 |
| 01:23:32 | 編集工程終了 |

担当は `provider-native apply_patch` でREADME末尾への追記を実施したと報告した。ホスト側のGit差分でも、README.mdのみ14行追加・削除0行を確認した。既存のGit base本文44,782Bが変更後ファイル45,763Bの先頭とバイト一致しており、既存内容を保持した追記である。変更後SHA-256は `f1d92e85f1d92608a142d00e6efb21dfe5ac5d3a28a36465b3727e56fecd9952`。

保存済みの固定検証を1回実施した。Task・モデルの追加実行ではない。

| 固定検証 | 結果 |
| --- | --- |
| 既存READMEを保持し、Core起動コマンド・入口・キー保管先を案内し、キー値を掲載しない | 合格 |
| `git diff --check` | 合格 |

最終状態は `phase=review`、`canStart=false`、`canAccept=true`。レビュー可能であることと利用者が成果を受け入れたことは区別する。元リポジトリ `D:/NegiTeamsData/projects/sample-project` はGit差分なし。元README・Core認証設定・core-launch.jsonは開始前のSHA-256と一致した。成果は割当checkout `D:/NegiTeamsData/setup/worktrees3/task-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa` に保持する。

ログと結果の画面、最終確認、署名付き工程ログ、担当出力、独立したREADME比較、固定検証の受付、レビュー詳細。

**新規Taskの実行はこの1件だけ。再実行・追加Task・受入・反映・自動継続の再開は0回。** Coreとスマホ入口は結果の閲覧用に保持して、ここで停止する。今回の最終結果を実スマホで閲覧したという本人確認は未取得。開始からモデル受付まで約3分かかる起動待ちは残るが、今回の範囲では速度調査を追加しない。この1件の成功を、全体の常用受入完了には換算しない。

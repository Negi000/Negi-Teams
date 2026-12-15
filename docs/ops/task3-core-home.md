# 実用Coreのホームから計画と実行へ進む

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。旧WorkbenchはHostActivationがheldの間に「新しい作業」を隠し、実用Coreで利用できるTask3計画受付へ進む入口も表示しなかった。実機の1280×900と390×844で再現した。旧統括のツール分離保留を維持し、既存Task3一覧を標準ホームとして再利用した。Dotsが上位PMとなるv3の役割分担を変更しない。

## 操作

- 自宅PCは `http://127.0.0.1:8787/` →「計画と実行」→「新しい依頼」。前回の受付が完了済みの場合は、依頼画面で「新しい依頼を作成」を押して入力を始める。
- スマホ用gatewayの一覧は `/task-plans/v3`。「依頼するプロジェクトを選ぶ」→登録プロジェクト→受付履歴から参照元を選ぶ→「新しい依頼」。既存の受付を指定する経路で計画を依頼する。
- PCにはCodex接続・プロジェクト設定・保存状態・従来のチーム/使用状況へのリンクを表示する。従来SPAは `/index.html` に残る。gatewayではPC専用リンクを表示しない。
- File Bridgeのリンクは接続が構成された場合だけ表示する。このホーム変更の試験時点では未構成だったが、その後 [起動プロファイルへの保存先指定](core-file-bridge-profile.md) を反映し、現行Coreではローカル準備を利用できる。Drive/Museへの実転送は別途未検証。

GETの裸の `/` だけを、Task3 overviewが構成されている場合に固定の `/task-plans/v3` へ302/no-storeで転送する。未認証の場合は移動先でログインを要求する。query付きroot・他メソッド・未構成ホストの経路、認証・実行/受入権限、gatewayのallowlistは変更していない。

## 検証

server型検査と関連29件が成功。既存Chrome/Playwrightを使い、実用CoreのPC 1280×900と、loopbackで認証したgatewayを通る390×844を確認した。Browser pluginは利用できないため、この既存ランタイムを使用した。

ホームのURL/title/h1、主操作、横はみ出し・overlayがないこと、PCの従来画面へのリンク、依頼画面で合成文を入力できること、保存した受付から同じ実Taskのレビューへ進めることを確認した。受入checkboxは操作せず、受入ボタンが無効のままであることを確認。各画面のpage error・console warning/error・外部要求・Task POSTは0件。実スマホ・外部TLS/遠隔回線・実モデルへの新規送信・Owner受入の試験ではない。

初期の画面観測には、非表示の見出しを可視待ちした誤り、非表示リンクまで数えた誤りがあり、失敗receiptを保持した。Python試験ラッパーのstderr変数漏れも修正した。Core確認では、未構成のFile Bridgeを期待した誤り、既存受付の「新しい依頼を作成」を省いた誤り、同文2要素を曖昧に選んだ誤りを修正した。その後のgateway試験で、今回追加した裸の `/planning` リンクが404になる実装不備を検出。gatewayの制限を広げず、参照する受付を選ぶ導線へ修正し、29件と画面試験を再確認した。

## 実用Coreと証拠

変更した配布モジュールは `task3AuthoringHttp.js` と `task3OverviewPage.js` の2つ。最終Coreは437ファイル・282,490,754B、開始時から969B増。manifest SHA-256は `d741edcec0fae01b565d2402d12b248bdb20489ee99e6298944172295e0c309b`。新規Docker・依存導入・SDK/compiler/Native PEの複製は0件。通常の `D:/NegiTeamsData/start-core.ps1` で稼働する。

検証・反映のスクリプトと集計は `D:/NegiTeamsBuild/task3-core-home-20261108/`。最終照合・容量は final-evidence.json、画面/API証拠は check result.json を参照。未受入のREADME実Task、旧不合格2Task、認証・起動設定・履歴は保持する。

最終API照合も成功した。設定v4/pending=false、Task3計画受付available、旧統括activation=held、ChatGPT ready/8モデル、キー・起動JSON・接続選択のhash3件、Native関連6件、同じreview hash/未受入、旧不合格2件、元の計画受付のhashを確認した。再起動後の既存アカウント参照の選び直しは1件、新規モデル要求・Task受入・反映は0件。容量と保持枠の変更理由は [生成物の運用](generated-storage.md#2026-11-08-実用coreの標準ホームと依頼への入口) に記録する。

全体を切り戻す場合は、稼働中Taskと所有プロセスのidleを確認してCoreを終了し、最初の反映の previous にある旧2モジュールとmanifest・runtime参照・承認receiptを元の位置へ戻す。release検証で元のmanifest `e1f5d26b0e58e14a7cb0814203a433a3eb68102a95ed2956baaa82d61b36ecd7` を照合して通常起動する。今回この切戻し操作自体は行っていない。

## 残作業

常用受入は16/28項目（57%）、残り12項目を維持する。ホームの導線改善を常用受入に数えない。性能目標、会話・画像等の実モデル試験、2実repo・10完結Task・5作業日と利用者の最終受入、実スマホ、Drive/Muse/Dotsの外部連携が残る。README成果の受入/反映とS03画像送信は、既存のOwner承認待ちを維持する。

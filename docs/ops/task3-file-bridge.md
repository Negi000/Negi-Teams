# Task3の成果を手動コピーなしでFile Bridgeへ渡す

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。実用Coreへ反映済み。Task3の署名済み成果を読み、選択・確認したファイルだけを出典付きのFile Bridge資料にする。Inboxへ手でコピーする必要はない。既存のTask3レビュー読取、File Bridgeの検査・Local/Mock保存・冪等性を流用した。

## 操作

1. Task3の成果画面で「成果をFile Bridgeへ」を開く。
2. 対象の成果と調査の依頼内容を選び、「資料の内容を確認」を押す。
3. 元のファイル名とサイズを確認する。「元Taskとレビューの出典」「資料名とSHA-256」「依頼書と出典を確認」は必要なときに開ける。
4. 「この成果を資料として保存」→「保存済み資料を開く」。元のTask3とは別の資料IDで、ローカルとMock Driveに保存する。同じ選択と依頼内容の再保存は重複しない。

通常Coreの入口は `http://127.0.0.1:8787/`。この開発機の実Taskは `/task-plans/v3?id=example-id-15` から開ける。スマホ用gatewayにも同じ経路を追加した。物理スマホと外出先回線は今回未検証。

保存で元Taskの受入・反映を行わない。実Driveへの転送は、従来どおり宛先・送信内容と承認hashを照合する別操作である。実Drive/Muse往復は未完了。前回のGoogle Cloud画面取得の自動承認拒否を、別経路で回避していない。

## 取得元と保存の境界

通常Coreの `readTask3ReviewEvidence(task3Startup.authoring.authority, id, configSha256, reviewSha256)` を使う。クライアントが送れるのはTask UUID、設定/レビューのSHA、ファイルID、短い依頼内容、表示済み確認の証明だけで、checkoutパス・生の成果本文・別providerは受け付けない。GET/statusから保存・モデル実行・Task開始を行わない。

完全なafterテキストと署名済みdeltaのSHA-256が一致する成果だけを取り込む。Markdown/JSON/Textのほか、明示したソースコード拡張子をテキスト資料として扱う。元パスは既存の安全なsegment・保護名規則を通し、内容は既存のUTF-8/秘密情報検出規則を通す。バイナリ、削除、未取得、保護対象などは選択不可。秘密情報検出があらゆる機密情報を識別する保証ではなく、外部送信前の確認は引き続き必要になる。

資料内では `task3/<元パスのSHA-256>.txt` として、元コードのバイト列を保持する。元のファイル名、資料名、入力SHA-256、Task/設定/レビュー/固定検証の出典は、manifestにhashを固定した依頼書へ記録する。`source_type: task3_review` は由来の表示であり、Taskの実行権限やOwner受入の証拠にはならない。固定検証が不合格だった成果も、読み取り可能であれば独立解析用の資料として選べる。

元のファイルや作業ツリーを移動せず、別の入力フォルダやsource treeをコピーしない。選んだ資料の固定snapshotだけを既存Local/Mockへ保存する。最大10入力、1ファイル2MiB、入力合計8MiB、依頼内容2KiB、出典を含む依頼書8KiB。依頼書が超過する場合は、確認を発行する前に選択を減らすよう表示する。

確認は元レビュー・選択・依頼内容・manifest・保存先に結び付け、プロセス固有のHMACでpreview済みであることを確認する。POST時も元の設定/レビューを指定して読み直す。古いレビュー、変更した選択/依頼、偽造確認、再起動前の確認を拒否する。個別資料は元Task UUIDと内容から派生するIDを持ち、同名の内容不一致は上書きしない。

## 検証

サーバー型検査と、`node --import tsx --test --test-reporter=tap --test-concurrency=1 test/task3FileBridge.test.ts test/fileBridge.test.ts test/mobileTaskGateway.test.ts test/fileBridgeDrive.test.ts test/task3AuthoringHttp.test.ts` が成功した。関連65件合格、失敗・skipは0。ラベル付けとスマホ表示の修正後も同じ対象を再検証した。重複パス/ID、元byte改変、別版/保存先、保護名/secret、UTF-8、最大10件、Unicodeでの依頼書超過、偽造HMAC、再起動前の確認、CSRF、query重複/制御文字、body上限、旧File Bridge/Drive経路を確認した。

独立した読取レビューで、sourcePathをArray.mapへ直接渡す引数回帰と、依頼書上限の検査不足を発見し、反映前に修正した。再レビューで残るP1/P2はなかった。親担当は旧配布との差分を確認し、画面・実用Coreを検証した。レビュー担当自身は認証情報の読取や実行を行っていない。

Browser pluginが利用できないため、導入済みChrome/Playwrightを使った。画面試験の経路は、認証付きloopback gateway→Task3成果の選択→確認→Local/Mock保存→資料ページ→実byte取得→同じ内容の再保存。

| 画面確認 | 結果 |
| --- | --- |
| PC 1280×900 / スマホ幅390×844 | ソースと配布モジュールの両方で成功 |
| ページ識別・意味のある本文・確認/保存操作 | 合格 |
| 合成成果の保存数 | 再保存後も1資料・入力1件、元コードのbyte/SHA一致 |
| 非公開キー名の合成候補 | 選択不可 |
| 原文のファイル名・出典の表示 | 確認画面で照合可能、hash詳細は折り畳み |
| framework overlay / page error / console warning/error | 各0件 |
| 横はみ出し / 外部要求 | 各0件 |
| 物理スマホ・外出先・実Drive/Muse | 今回未検証 |

最初のブラウザ試験は、textareaの初期文がラベルに含まれて正しい名前で識別できず失敗した。`for/id` でラベルを関連付けて修正し、失敗の画面とreceiptを保持した。その後の成功画面では、スマホの最初の画面をhash表示が占めていたため、出典を折り畳み、元のファイル名と保存操作を先に表示した。UI修正後の65件と画面試験も成功している。

実用Coreでは、実Task `example-id-15` の通常画面に新しい入口があり、元の署名済みレビューからREADMEを取得し、設定/レビューのSHAが一致する保存確認画面まで進んだ。実成果の保存確認は0件、Owner受入/反映も0件。保存・冪等性・byte取得の機械検証は、合成レビューsourceを使う実Local/Mockサービスで行った。これを実Task完結や実Muse取得へ数えない。

通常再起動後も、既存サブスクは自動復帰ready・8モデル。設定v4/pending=false/operation idle、元の未受入Taskと旧不合格2件、`.env`/起動JSON/選択元のhash3点、既存File Bridge8ファイルが一致した。

## 反映物・容量・切戻し

現行Coreは439ファイル・282,523,349B、今回19,156B増。manifestは `433f1a9c036d32f326bfc1e0148208f2e8f7108877b4d36ee0c87eb05ed546d2`。変更は既存5モジュールと新規2モジュール（`task3FileBridgeHttp.js`、`shared/task3FileBridge.js`）。Native/SDK/compiler/依存/Chromeを再利用し、Docker・依存導入・Native再build・source treeの追加コピーは0件。

既存Dのpolicy・共通coordinator・保持5世代・17GiB/96MiB・metadata12,000/6,000・空き予約20GiBを維持した。テストの追加ピーク32MiBは最大8MiBの入力/Local/Mockと余裕から見積もり、その他8MiB、Chrome64MiB、さらにpolicyの25%余裕でpreflight/runした。新規10cohortは失敗画面1件を保持して2,151,744割当B。最終Native poolは35,005,632割当B・1,923entries、Core-scaleは47,205,280B・5,407entries、各metadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-runのみ、既存用途の枠超10件・当変更用途0件。retentionによる削除・移動・圧縮は0件。

上記は保護されたCore/Task/Vault/Git/認証/本人確認run/private build homeやD全体の容量ではなく、guardはOSハードクォータではない。集計は final-evidence.json、反映後の実Task確認と画面。

切戻しは所有Coreとidleを確認して終了し、退避 の既存5モジュール、manifest、runtime参照、承認receiptを戻す。新規2モジュールは現行hash・所有・参照を再確認して配布物から退避し、旧manifest `9b3c99ab473c21258e04e796af34119100dfbd51495dbfe1a55ffb3cae37a278` の437ファイルを検証する。資料・認証データは削除しない。旧readerは `task3_review` の新規snapshotを保留するが、旧 `local_file` 資料は不変。切戻しそのものは今回未実施。

常用受入は16/28（57%）・残り12項目。実Drive/Muse・実画像・物理スマホ・性能全体・Owner受入/反映・2実repo/10完結Task/5作業日などを引き続き確認する。 [残作業](../negi-teams-development-progress.md)

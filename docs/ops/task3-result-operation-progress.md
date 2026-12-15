# 結果操作を待つ間の工程表示

この後、[履歴読取の前後監査を共用する変更](task3-stage-audit-observation.md)も実用Coreへ反映した。以下のd4d8版のサイズとmanifestは工程表示を反映した時点の検証記録であり、現行Coreの参照はリンク先を使う。

2026-11-08。受入・反映先の確認・反映・取消・復旧のPOSTを待つ間、Task画面に現在の工程、確認時刻、この画面での待機時間を表示する。長いPOSTの待機方式や完了応答、受入・実行の権限は変更していない。

## 対象フロー

Task画面 → 反映先の確認 → 確認欄 → 反映 → 工程の確認 → 受信した結果で確定。応答を失った場合は再送せず、結果不明のロックを維持し、利用者の「状態を更新」で保存結果を照合する。

最初はPOSTにも30秒の期限があると見立てたが、実コードではPOST（停止以外）は既に待機期限を無効化していた。ここを変更せず、実際に再現した「長い処理中も『処理を確認しています』のままで工程が見えない」問題を修正した。変更前のPC画面で、16秒以上の待機・POST1件・工程表示なしを保存した。

## 実装と意味

- `GET /api/task-plans/v3/:id/operation` は認証・UUID・method・queryを検証し、ホストの同期 `currentOperation()` だけを読む。Task保存状態、差分、Scheduler、署名、provider、Decisionsを開かない。GETでは操作を開始しない。
- 戻り値は要求したID、観測時刻と限定した状態。別TaskのID・phaseや内部属性は返さない。既知のphaseだけを表示し、未知のphaseは取得不可にする。`idle` は完了証拠ではない。
- 結果操作のPOST中だけ2秒ごとに補助GETを行う。各GETには5秒の期限を置き、重ねて読み込まない。非表示・offline・POST終了時は補助GETを止める。POSTを再送したり、補助GETで実行状態や権限を確定したりしない。
- 読取失敗時は前回の工程と最後の確認時刻として表示する。Coreがidleになっても元POSTの結果待ちを続ける。確認欄と変更ボタンの制御は既存のまま。
- スマホ中継の厳密なGET許可一覧へ `operation` だけ追加した。POSTやquery付きの同経路は許可しない。中継の認証・Cookie・Originと既存の書込許可は変更していない。

工程は現在のCoreプロセスから得るヒントであり、保存済み成果やNative終了証拠を代替しない。Coreの再起動でメモリー上の工程が消えても、idleから処理完了を推定しない。元の実行・停止・結果不明・復旧の照合を使う。

## 検証

Browserプラグイン不在のため、既存Chrome/Playwrightを使用した。依存の追加導入は行っていない。Coreと認証付き中継は、127.0.0.1の使い捨てportに合成データで起動した。実Coreの8787への変更操作は行っていない。

| 確認 | PC 1280×900・直接Core | スマホ幅390×844・認証付き中継 |
| --- | --- | --- |
| URL・title・見出し、非空白、エラーoverlayなし | 成功 | 成功 |
| 16.5秒以上のPOST待機と工程表示 | 成功 | 成功 |
| 補助GETのHTTP503後、前回の情報として表示し復帰 | 成功 | 成功 |
| idleが先に届いても完了にしない | 成功 | 成功 |
| 元POSTの完了後に確定 | 成功 | 応答を喪失させ、手動更新で保存結果を確定 |
| 明示した反映POST | 1件 | 1件 |
| 待機中の重い状態取得 | 0件 | 0件 |
| page error・全体の横はみ出し | 0件 | 0件 |

consoleは意図的に注入した503（工程取得）と502（中継の応答喪失）だけを検出し、予期しないエラーは0件。各状態を画像に保存し、PCとスマホ幅の表示を目視した。実スマホ、外出先の接続・TLS、実モデルTaskのこのボタン操作はまだ未確認。

認証、APIの読取副作用、他Task/内部情報の非公開、method/query拒否、中継の既存操作、結果不明の手動照合など関連28件が成功。サーバー・画面の型検査も成功。独立監査では、認証境界・工程GET・POST再送防止に未解決P1/P2なし。Nativeやモデルを使う試験は追加していない。

初回の型検査driverは存在しないclient用設定名を指定して失敗した。次の試験は、VMに新しく使うperformanceを渡していないことと、中継のGET追加後の期待件数が旧値だったことで2件失敗した。fixtureを直した最終28件は全件成功。最初の画面試験はPCが成功したが、スマホの応答喪失を注入するタイミングが試験側で遅く、期待した結果不明にならず失敗した。応答完了時に切断するfixtureへ直し、両viewportが成功した。失敗記録は保持し、成功扱いへ書き換えていない。

- 変更前・preimage: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-result-progress-baseline/b8f8d12029a007bb7e27fa6f10932471a59a0b6683748bf3ef4d5824f0680d11/payload`
- 最終28件と型: `generated/task3-result-progress-test/a0b9af29f165f9abe4cc48d7a9b920ee9780fda173c235fa82d45c51caeee1a8/payload`
- 最終の画面・6画像・通信記録: `generated/task3-result-progress-browser/eaa43b90f523cd51b99db26835bd01ff9fd7aaab3a05a8a50c7e89fa353a2319/payload`

上の `generated` は同じ `D:/NegiTeamsBuild/task3-sampling-windows-20261105` 以下。

## 実用Coreへの反映

`task3AuthoringHttp`・`task3PlanPage`・`mobileTaskGateway` と新しいshared moduleの4件を反映した。437ファイル・282,487,880B、今回5,964B増。manifestは `d4d8dceac1e1ffbb59e73ca5fba3050ce3f79eae71bb5a114c2ded6f03e10613`。Nativeの反映・復旧・inspectionの6ファイルは元のhashを保持した。

通常起動で再起動し、既存ChatGPT・8モデル・設定version4・pendingなしを確認した。元の実Taskは同じreview hash・固定検証記録・未受入、旧不合格2件も不変。Coreキー・起動JSON・selectionを保持する。Native PE・compiler/SDK・依存の追加コピー、Docker追加はない。

実用Coreの認証付き工程GETをidle時に20回観測し、p95は約1.1msだった。これはこの読取経路だけの値であり、起動・新規受付・詳細・履歴規模を含む全体の性能受入ではない。常用受入は16/28項目（57%）を維持する。

- stage: `generated/task3-result-progress-stage/a0d019170ecb05aed18f5a4594c7023bfa534207ce3e24cc5998ace00e0e6b25/payload`
- 反映・旧3モジュールとmanifest/runtime参照の退避: `generated/task3-result-progress-adopt/34478f34b13ac36f5139f217ae28f6a76577389610db9af63b986ca82a495cee/payload`
- 再起動後の照合・測定: `generated/task3-result-progress-check/d4175e97730a2d4e6f0783fecbb9c45f6acc8e525608ab506196b09f8f72f120/payload/result.json`
- 最終の容量・検証要約: `D:/NegiTeamsBuild/task3-result-progress-20261108/final-evidence.json`

切戻しはidle Coreを止め、退避した3モジュール・manifest/runtime参照を照合して戻し、新shared moduleだけを退避する。ユーザーのTask・成果・署名を巻き戻さない。旧画面でもPOSTの待機・権限は同じだが、この工程表示は利用できなくなる。

元の[README成果の受入・Dへの反映](task3-git-volume-application.md)はOwner承認待ちのまま保持している。追加の承認依頼や、承認待ち成果の自動受入は行っていない。

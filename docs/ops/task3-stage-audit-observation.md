# 履歴読取の前後を同じ短命プロセスで照合する

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。計画受付の履歴を開く際、Masterの保存記録を前後で完全に照合する。2回の監査に同じ短命Pythonプロセスを使い、起動の重複を減らす。監査結果、ファイル内容、SQLite接続を次の監査へ再利用しない。

ソース実装・回帰試験・比較計測を完了し、実用Coreへ反映済み。通常起動後も、同じ実Task・ChatGPT接続・保存設定を照合した。

## 維持する条件

- `--observe-audit` は読取専用。開始時と終了時に新しい `Inventory` を作り、各回の完全監査を終えてハンドルを閉じる。既存の単発CLIと `--observe-latest-stage` は維持する。
- `recordedTurn` は監査の開始とSchedulerの開始を並行する。cleanな開始監査を確認してから本文を読む。Schedulerのauthority・runtimeの終了監査後に、保存記録の終了監査へ進む。
- 両監査の完全一致、同じturnディレクトリ、元の要求・応答・署名・Schedulerへの結び付きを確認してから結果を返す。
- 開始失敗やScheduler失敗でも、補助プロセスが実際に終了するまで待つ。タイムアウトから停止済みや成功を推定しない。
- provider、実行、承認、反映の権限を変更しない。旧形式の読取とアーカイブの読取を保持する。

## 検証

server型検査と関連132件が成功、失敗・取消・skipは0。部分的な記録、改変、Schedulerとの不一致、開始監査待ちでのScheduler失敗、応答喪失と再送拒否、PNG参照、アーカイブ移設先での読取を含む。helperの内容hashを共通のアーカイブreaderのpinへ反映した。独立した読取専用監査でもP1/P2の指摘はなかった。

試験結果: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/stage-audit-session-test/124b32c5656e51900ea6cfac727a4285b84f9174c0fd711ecf21de514ccdb9f3/payload/result.json`。

大規模比較は、既存の署名付き1,000実行グループ・10,000イベント・1,000受付を再利用する。完全なTask3検証を含むのは1件で、残りは合成ジョブ。認証付きの受付履歴HTMLを新旧交互に各20回測定し、本文hashと元の保護ファイルを照合する。新規受付、通常起動、他の一覧・詳細、実作業規模全体の性能合格とは区別する。

| 認証付き受付履歴HTML | 変更前 | 変更後 |
| --- | ---: | ---: |
| 中央値（各20回、ウォームアップを除く） | 4,231.147ms | 3,998.861ms |
| p95 | 4,806.593ms | 4,329.810ms |
| 前後2回のstage監査のプロセス数 | 2 | 1 |
| 1応答中のstage用プロセス総数 | 5 | 4 |

中央値5.5%、p95約9.9%短縮した。全応答のHTML SHA-256は `35b3ec2f9576f1ad61f9e6c829887b8a51be4039cc3ebcdc37c7ff7b5f92e6ba` で一致した。元の保護ファイルも不変。計測は、同じ登録・通常ハンドラーでcompiled `recordedTurn` を交互に差し替え、新しい監査だけ候補helperを参照する局所比較。Core全体を2版起動する比較ではない。2秒の目標には未達であり、R1-4は未確認のまま。

比較結果: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/stage-audit-session-profile/eebf03f506619a4fcf32dc514a81b6473c954103410e5994bffe46a54ed7758c/payload/result.json`。

## 実用Coreへの反映・容量・切戻し

compiled module2件とPython helper1件を反映した。Coreは437ファイル・282,489,785B、今回1,905B増。manifest SHA-256は `e1f5d26b0e58e14a7cb0814203a433a3eb68102a95ed2956baaa82d61b36ecd7`。Nativeの反映・取消・復旧に関係する6ファイルは同じhashを維持する。実際の旧3ファイルとの差分も確認した。

globalな実行と結果操作がidleで、元の計画が完了・同じREADMEが未受入であることを確認した。専用起動プロセスと子プロセスなしを照合して通常終了を通知し、元の実行ハンドルの終了後に反映した。通常ランチャーで再起動し、ChatGPT ready・8モデル・設定version4・pendingなし・Task3受付可能・同じreview hashと未受入・旧不合格2件・元の計画本文を確認した。既存sourceからの再接続1回、モデル要求・実Taskの受入・反映は各0件。キー、起動JSON、selectionは反映前のhashと一致した。

- stage: `generated/stage-audit-session-stage/eaf341d53e29b67de374c603bea353ab8c4ac5f5a608ab67594d0e68fd7ee2c3/payload`
- 旧3ファイル・manifest・runtime参照・旧receipt: `generated/stage-audit-session-adopt/e6db792ea8741f74e5316cc9f39e6a0a81c6e089d2940b4bf0677af4acde40aa/payload/previous`
- 通常再起動後の照合: `generated/stage-audit-session-check/591a2fe0f9b262bb4154028b80a7b04cf2714690496df54338aac02e89bbf2dd/payload/result.json`

上記の `generated/` は `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/`。切戻しはidle Coreの終了を確認し、旧3ファイルとmanifest/runtime/receiptを照合して戻し、同じ通常ランチャーで起動する。ユーザーのTask・実行履歴・認証は戻さない。旧manifestは `d4d8dceac1e1ffbb59e73ca5fba3050ce3f79eae71bb5a114c2ded6f03e10613`。

最終metadata計測はNative pool12,248,352割当B・867entries、Core-scale pool45,710,240割当B・5,403entries。両方complete・割当不明/外部hardlink/特殊entry/issueは0。retentionはdry-runのみ、削除・圧縮・移動0件。byte/metadata/世代/空き予約・共通coordinatorは変更していない。共有依存・保護試験領域・Core/Native・ユーザーデータを含むD全体の総量ではなく、guardはOSハードクォータではない。Native PE・compiler/SDK・依存の追加コピーやDocker追加はない。

最終要約JSONに、計測範囲、稼働Core、未受入、容量、Google画面確認の停止を記録した。

## 現行Coreと残作業

Coreは `http://127.0.0.1:8787`。実Task `example-id-15` のREADME16行は、[同じreview hashと反映先](task3-git-volume-application.md)のままOwner承認待ち。今回の計測や回帰試験で実Taskを受け入れたり反映したりしない。常用受入は16/28項目（57%）を維持する。

Google Cloudの画面確認は、Computer Useが現在URLを十分な確度で特定できず、自動安全確認によって停止された。Google側の設定変更はない。OAuth構成の完了は今回確認できていない。

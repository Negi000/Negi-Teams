# 計画履歴の照合と補助プロセスの共有

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。選択した計画の履歴を、全受付の署名・連鎖・終了時の全digest照合を維持して読むための変更。型検査・回帰・同一fixtureの比較・独立レビューを実施し、通常Coreへ反映した。

## 読取の範囲

- `Task3PlanningRequests.withVerifiedInventory` は初回の全件照合、選択受付の元bytes照合、終了時の全digest照合を一つのNative保存保護内で実施する。既存のhelper sessionを再利用し、受付や署名結果を次の表示へキャッシュしない。
- `withPlanningRequestObservation` は元受付を所有する署名済みsourceを発見する。同じ設定オブジェクト、source reference、proof/turn root、元authorityのroot/master/turn/scheduler/storage登録だけを、その読み取り中に共有する。不一致は独立読取へ戻す。
- 元sourceのNative openingと、会話・runtimeの独立した読取を同じ保存保護内で開始する。sourceを使う読取はopeningの認証完了を待ち、Native closingは全readerの終了を待つ。成功も失敗も両方のPromiseをdrainしてから返す。
- preparation verifierは各callbackの前後で有効性を確認し、callback終了時に失効する。元sourceの検証失敗をcallbackが捕捉しても、その観測から成功を公開しない。
- 設定履歴、各署名付きproof、会話/実行記録、元のrequest/provider artifactは再読する。署名形式、実行許可、モデル再送規則を変更しない。

## 測定方法

管理パケットは `D:/NegiTeamsBuild/planning-history-io-20261108`。既存の署名付きfixture（受付1,000件、runtime group 1,000件、event 10,000件、完全検証対象Task3は1件）と依存関係を再利用する。変更前の配布モジュールと候補の4モジュールを独立したmodule graphに読み、認証付き履歴HTMLを交互に各20回測る。ウォームアップを除き、全応答のHTML hash一致も条件にする。

これは局所的なサービス比較で、1,000件の実作業やCore全体の二版起動ではない。fixtureの不変確認はmanifestで指定された6ファイルに限る。provider/session生成を拒否し、実Core・実Task・認証設定・File Bridgeの既存8ファイルは前後照合する。

`run.py test/profile/stage/adopt/check` は既存storage policyと入力hashからDのcohortを取得する。source/compiler/SDK/cache一式を複製せず、DockerとNative再ビルドを追加しない。失敗したcohortは保管し、成功と取り違えない。

## 未解決項目

現在の受入は16/28項目（57%）。起動15秒、受付p95 1秒、一覧/詳細p95 2秒、実スマホ、実作業の受入/反映、複数repo・継続利用を含むR1-4等は、局所比較だけで完了にしない。Drive/Museの実中継と未回答の承認も別件として保持する。

## 検証結果と通常Coreへの反映

server型検査、44トップレベル試験（TAP 47 passed / 0 failed / 0 skipped）が通過した。別インスタンスの同じsource共有、別設定・別schedulerの独立読取、preparation終了時の失効、開始失敗後のdrain、改変を捕捉した後の拒否、全受付の終了時照合を含む。独立レビューで見つかったcallback失効と保存保護の引継ぎの問題は修正・再レビュー済み。途中の不合格2cohortは保存し、最終成功に含めない。

| 同じfixtureの履歴HTML | 変更前 | 変更後 |
| --- | ---: | ---: |
| 中央値 | 3,434.087ms | 2,405.895ms |
| p95（各20回） | 3,896.405ms | 2,750.428ms |
| 補助process起動数 / 表示 | 14 | 7 |

p95は約29.4%短縮した。全応答のHTML hashとfixtureの指定6ファイルは一致した。これは実Coreの変更前後比較ではない。

通常Coreはidle・所有プロセスを確認して正常終了し、検証した4モジュールのみ反映して通常ランチャーから再起動した。既存アカウントの自動復元がreadyとなり、8モデルを確認した。再選択・ログイン・新規モデル要求・Task受入/反映・外部ファイル送信は0件。認証/起動/接続選択のhash、設定v4/pending=false、実Taskのreview hash/未受入と旧不合格2件、File Bridgeの8ファイルは保持した。

実Coreの元受付を読む通常HTTP表示は、初回を除く5回で **5,247.306〜5,800.663ms、中央値5,554.294ms** だった。局所fixtureとの違いの原因は未特定で、通常Coreの変更前時系列も測っていない。局所比較p95も2秒を超えているため、性能と常用受入は未合格、16/28項目（57%）を維持する。次の性能調査は実Coreの通常読取を分解する。

現在のCoreは439ファイル・282,529,024B、manifest SHA-256は `81ca6cc8e38d7866cd40a6b0c5209144209341dafc68ff326f66c952918aa0a5`。差分は5,675B。Native imageは変更しない。管理生成poolは36,059,024 allocated B / 2,016 entriesで、前回機能反映後からの増分は1,053,392B。これは試験TEMP・他root・FSメタデータを含まない。Docker、SDK/source/cache一式の複製は追加していない。retentionはdry-runのみで削除0件。

比較・回帰・通常再起動・容量の集計

## 切戻し

旧4モジュール・manifest・runtime記録・承認receiptは `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/planning-history-io-adopt/63f29d164575e918b529f47837f003d296831dbd9886f849dd1ebbb87b78cdfc/payload/previous` に保管した。

切戻しはidle・所有プロセス・現在のmanifest/hashを再照合してCoreを正常終了した後に行う。各変更moduleがadopt receiptのafter hashと一致する場合だけ旧4ファイルを戻し、旧manifest/runtime/承認receiptを復元する。旧manifest `433f1a9c036d32f326bfc1e0148208f2e8f7108877b4d36ee0c87eb05ed546d2` の全ファイルを検証して通常ランチャーで起動し、自動復元と同じ不変条件を照合する。Task、認証、設定、Vault、File Bridgeのユーザーデータは巻き戻さない。新たな実作業やhashの不一致がある場合は、古い停止条件を強制適用しない。

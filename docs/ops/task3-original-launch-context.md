# Task3の元タスクに結び付く起動context

2026-11-05のhost側実装。専用native起動口の前に、どの承認・実行枠・作業場所・
アカウントから起動するのかを一つに固定する。
[進捗台帳](../negi-teams-development-progress.md)の確認済み32%（9/28）、残19項目は維持する。

`task3WorkflowJournal.ts` は署名付きpendingの確定後に、プロセス内の元参照を返す。
保存済みrequest、診断値、同じschemaのコピーから参照を作り直すことはできない。
`task3StepScheduling.ts` も実際の共有schedulerが発行した稼働中の枠を元参照として保持する。
`Task3WorkflowService` はこの二つをruntime callbackへ渡し、callback終了時とclose開始時に
pendingの起動用途を失効させる。失効だけで完了記録や枠の解放は行わない。

`task3RuntimeLaunch.ts` のissuerは次の元参照を照合する。

- 署名付きworkflowの未完了requestと、最初のstepの署名付き開始時刻。
- 同じ設定・step・requestを持つ、稼働中の共有実行枠。
- 承認済み設定から作成した物理worktreeと、その有効なclaim。
- 承認済みprofileのアカウントと一致する選択元、および元の保護されたアカウントauthority。

設定全体・contextの元byte hash・worktreeの元状態・認証元の変更有無・checkoutとの物理分離を
awaitの前後で確認する。期限は最初の署名付き開始時刻に契約の制限時間を足した値で、
後続roleの開始時に更新しない。発行後はmonotonic clockも併用し、観測した失効・期限切れ・
照合失敗でcontextを不可逆に無効化する。

pendingは最初のawaitより前に一度だけ消費する。起動callbackも一度だけ試行でき、
応答欠落後に再発行・再送しない。結果不明の共有枠は保持し、新しいreaderから元の
署名記録とschedulerを照合して調停する。callbackのPromise完了はprocess終了証明ではない。

このcontextはhost factoryへの前提条件であり、nativeが検証したアカウントやモデル実行の
許可ではない。公開診断の`executionEnabled`と`accountProvenanceVerified`はfalseのまま。
元issuerの署名、nativeの起動・予算・sampling context、同じ子processの認証確認と
終了確認、Windows package/factory、通常dispatchへの接続を別途実装・検証する。

## 検証記録

検証packetは`D:\NegiTeamsBuild\task3-launch-context-20261105`。
`validation-inputs.json`がsource/test/scriptの入力、`validation-cohort.txt`がdriverを含む
入力hash、`validation-terminal.json`が終了と入力不変の結果を保持する。
最終結果は`final-validation.json`に集約する。検証中の結果を合格として数えない。

重点14項目を確認した。初回の一括実行は13件通過・1件不一致で、結果不明になった
元schedulerから状態を読むという試験側の想定を検出した。元ownerは使用を拒否し、
新しいreaderから元の署名記録と保持枠を読む既存の復旧手順へ試験を修正した。
本体コードを変えず、その1件を再実行して通過した。14件一括が全件通ったという記録にはしない。
両実行とも682入力の実行中不変を確認し、両入力集合の差はその試験ファイル1件だけだった。
最終変更後のserver noEmitと新試験・その依存helperのstrict noEmitも通過した。

一括実行は735.75秒、修正した1件の実行は104.50秒。これは合成fixture・元データ照合を含む
自動試験の所要時間で、ロードマップの起動・受付・一覧/詳細の性能合格や実モデルの応答時間ではない。
最初の単独probeのfixture authority取り違え、型検査コマンド・helperの型修正も失敗logとともに残す。

実際の署名付きjournal・共有scheduler・Git worktreeと合成アカウントを使い、
一度限りの起動、応答欠落、認証元変更、close、期限と時計巻戻し、role間の共通期限、
データコピー拒否を試験する。実provider推論や実アカウントの資格情報は使わない。
既存workflowと共有枠の回帰試験も同じ入力固定の実行で確認する。

D上の同じNode依存を使い、Docker・Rust build・source/compiler/cache一式の複製は行わない。
storage-guardは32MiBの事前予約、25%余裕、20GiBの空き確保、256MiBの再生成poolを使う。
これはOS quotaではない。合成一時repo/homeと唯一の失敗logはpool外に保持し、
guardのpayloadだけを検証中の全増加量とみなさない。既存の認証・設定・履歴は変更しない。
終了時の再生成poolとreceiptは合計16,720Bのallocationだった。
pool外のNode/tsx cacheの終了時allocationは計9,125,888B（約8.7MiB）で、
これは開始前との差ではなく終了時の容量。合成一時repoは試験の所有範囲内で終了時に片付けた。
失敗・成功の2cohortを保持しており、次の別cohortは保持数の確認が必要。自動削除はしていない。

後続の[署名付き起動](task3-signed-startup.md)で、元contextからnative起動前の署名検証を接続した。
同じ子processの実行admissionやモデル実行の合格は、引き続き別途必要。

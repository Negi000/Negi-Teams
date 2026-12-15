# Task3 native起動口と実行枠

2026-11-05のnative候補。通常Taskへの接続・Windows配布はまだ行っていない。
進捗の集計は[進捗台帳](../negi-teams-development-progress.md)に従い、現在32%（9/28）。

ソースは既存のDツリーを使う。
`D:\NegiTeamsBuild\task3-native-factory-v82-20261023\native-source\codex-rs`。
今回の差分・前後hash・検証記録は
`D:\NegiTeamsBuild\task3-native-entrypoint-20261105`。
レビュー・保存用の[ソース差分](../../tools/negi-task3-source/README.md)もrepository内に保持する。
コンパイラ・cache・binaryをrepositoryへコピーしたものではない。
元の全9011ファイルを直前の検証済みCoreと照合してから、app-serverの7ファイルを変更し2ファイルを追加した。
変更前7ファイルの約502KBと、修正前2ファイルの約275KBを保持し、ツリー全体を版ごとに複製していない。

## 起動と条件の固定

`negi-task3-app-server` は既存の `negi-task-app-server` と別の起動口で、
`--runtime-home`・`--checkout` に加え `--policy-path`・`--policy-sha256` が必要。
後続の[署名付き起動](task3-signed-startup.md)ではgrant path/hashとissuer公開鍵も必須とし、
元host署名を認証読込前に検証する。現在のsourceはその変更を含む9015ファイル。
policyは128KiB以内のraw bytesを一度だけ読み、正規のパス、credential/runtime/checkoutとの分離、
argvに固定されたSHA-256を確認する。Windows/private-root/MXCの確認と隔離設定の導入を認証・config読込より前に行う。
既存の起動口は元のargvのままで、Task3 policyを渡さない。

policy JSONとそのhashはデータであり、署名された実行権限ではない。
元の承認・worktree・共有枠・account・起動元の結び付けは、今後のfactory/admissionが認証する必要がある。
`TASK_MODEL_TURNS_ENABLED=false` は維持している。

## native側の一度限りの実行枠

`app-server/src/negi_task3_scope.rs` は、プロセス内に一つの状態を保持する。
RPC受付時の事前確認だけでなく、RPC待機列を抜けた実際のprocessorでも条件を読み直して枠を取得する。

```mermaid
stateDiagram-v2
  [*] --> Fresh
  Fresh --> Poisoned: 接続切断
  Fresh --> ThreadPending: thread枠を取得
  ThreadPending --> ThreadReady: native予約IDと生成IDが一致
  ThreadReady --> TurnPending: 元の接続とthreadでturn枠を取得
  TurnPending --> TurnStarted: Coreが新規turnを開始してIDを返却
  ThreadPending --> Poisoned: 失敗・切断・future破棄
  ThreadReady --> Poisoned: 切断
  TurnPending --> Poisoned: 失敗・切断・future破棄
  TurnStarted --> Poisoned: 切断
```

nativeが予約したthread IDはCore起動前に保持し、作成後のIDと比較してから応答する。
生成処理を別の非同期タスクへ移す際も同じ枠を渡し、破棄時に枠を再利用できないようにする。
turnはその接続とthreadから一回だけ開始でき、既存turnへのsteerとして返った場合は拒否する。
初回応答が失われても別のthread/turnへ差し替えない。
`TurnStarted` は開始IDを固定した記録であり、処理中・完了・成功を表すTask状態ではない。
完了通知の元IDとの照合、固定検証、署名付き結果の保存、Reviewは別途必要になる。

一覧・読取・停止は同じ接続の元IDに限定する。期限後も元IDの観測と停止を可能にするが、
interrupt自体は一回だけ試行する。停止要求の応答欠落や切断は終了証明ではない。
不明な結果を保持し、所有するprocess群の停止確認は別のfactory責務として残る。

## 検証と残る条件

最終a3は正常終了し、Linuxのlibrary 13件（新scope8件・既存policy5件）と
専用bin 4件、計17件が通過した。入力9013ファイルとSDK/runtimeの変更なしを確認した。
repositoryのpatchを元の7ファイルへ適用して9ファイルを再構成し、コンパイルしたsourceと
全byte hashが一致することも確認した。最初のpatch出力の改行コード不一致をLFへ修正し、
元の失敗出力もDに保持する。native source自体の変更はなかった。
`final-validation.json`、`patch-reconstruction.json`、`ACTIVE-CHECKPOINT.md` と
各 `check-*/terminal.json` を証跡とする。
初回offline試行は `is-terminal 0.4.17` が未キャッシュで終了し、次に必要な公開crate8個を取得した。
次の試行で非同期thread生成への枠の引継ぎ漏れを検出し、生成taskまで同じ枠を渡す修正を加えた。
失敗log・入力hash・修正前bytesを保持する。

共有Dのcompiler/Cargo/target/OpenSSLを再利用し、storage-guard、16GiBの外部出力監視、
20GiBの空き確保、30分上限を使う。失敗cohortを削らず保持するため、計測済みの小さいpoolを確認して
今回の保持数を2→3へ明示的に見直した。byte上限や空き確保は変更していない。
targetのunique allocationは5,143,669,424→7,385,287,528B（差2,241,618,104B、約2.09GiB）。
これは開発用のlibrary/bin検証cacheで、通常利用時のログ増加量ではない。
既存のtarget一箇所を使い、source/toolchain/cacheを版ごとに複製していない。

| 残作業 | 現在の証拠 |
| --- | --- |
| 専用起動口とnative RPC枠 | Linuxでコンパイル・重点unit確認、Windows配置は未確認 |
| 元issuer・共有枠/予算・一度限りの起動 | [hostの元参照照合](task3-original-launch-context.md)を実装・合成試験で確認、native側への実接続が残る |
| samplingのturn/submission/generation/nonce | Coreまで届く元contextの照合が残る |
| Windows package/factory・実効権限と停止 | 実機での接続・受入が残る |
| 通常Taskでの成果保存・Review・反映 | 実repo一件の完結が残る |

Linuxのunitとコンパイルだけで、Windows PSECや実tools実行の合格にはしない。
署名されたissuer・共有枠/予算・一度限りの起動、Coreのsamplingまで届くturn/submission/generation/nonce、
下位通信のretry/queue/期限・実行中commandの停止、Windows package/factory、通常dispatchへの接続が残る。
実repoでの固定検証・Review・利用者受入・反映、継続利用の条件も保持する。

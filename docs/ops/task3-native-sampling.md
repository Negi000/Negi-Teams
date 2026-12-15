# Task3の元タスク所有と送信停止

2026-11-05。全体goalはACTIVE、確認項目9/28・32%、残19、常用未合格。
packetは`D:/NegiTeamsBuild/task3-native-sampling-20261105`。

## 今回の変更

- 元RPCで予約したThreadIdを実際のCore Sessionへ結び、Coreが発行したsubmission IDと
  非公開のキュー情報を開始専用の経路で渡す。既存ターンへの入力混入を拒否する。
- 実TurnMetadata、実client、停止token、generation/nonceを不透明な内部handleで束縛する。
  JSONや任意のIDで再作成できず、Session/Turn/requestの取り違えを拒否する。
- 一度の要求は一度だけ送信し、既知のCompletedを受け取った後だけ次の要求を許可する。
  エラー・EOF・drop・停止・切断・期限切れは元ターンを失効させる。
- nativeのresolved providerだけSDK内HTTP retryを無効化する。WebSocketでは実際の停止tokenと
  単調時計の期限をworker・stream lock・送信queue・pumpまで渡して実送信前にも確認する。
- toolsの実行前後も元Session/Turnの所有を確認する。無所有のprewarm/unary/compactionを拒否する。

## 確認できた範囲

最終a3はoffline/locked、既存Rust/SDK/targetを使って正常終了した。
API library4、app library15、専用bin20、Core library26、計65件、失敗・skip 0。
実際のpumpを使う合成socketで、書込待ち中の停止、期限切れ、待ち手の消失、
stream lock待機中の停止、通常の送信を確認した。ネットワーク/providerの実送信試験ではない。
source9017ファイルとcompiler/script/SDK入力は前後一致した。

独立レビューで発見した下位WebSocket queueの停止競合を修正した。
worker完了前にゼロ送信と判定しないよう、テストも終端を待つ。
a1は修正のため所有compilerを停止した記録、a2はE0502/E0061の失敗記録として保持する。
借用の終了と通常復旧経路の引数漏れを修正し、a3で再検証した。
テスト内の不要mut 2件と既存箇所のwarningは残る。エラーとして扱ってはいない。

`tools/negi-task3-source/native-sampling.patch`は94,343B、変更27+追加1ファイル。
元9016-file sourceからの対象28ファイルのbyte一致再構成を確認した。
これは変更を保存するソース差分で、インストーラではない。

## まだ確認していない範囲

インストール済みWindows本体は更新せず、モデル実行保留を維持している。
今回のLinux unitをWindowsのOS隔離・実provider・通常dispatchの受入へ代用しない。
元accountから実行中のauth所有・更新までの統合、参照authorityを含む実toolsのOS境界、
起動前失敗の正当な終端と共有枠解放、通常hostの実行登録が残る。
無所有のcompactionの拒否は、長いTaskでのcompaction受入ではない。

次はこれらの実接続を閉じ、実repoで編集→固定検証→Review→受入/反映・復旧を確認する。
2実repo・10完結実Task・5作業日、性能・実機・利用者受入を含む元ロードマップを保持する。
認証home・設定/MCP/Vault/Codex履歴を移行せず、実ログイン済みのD homeを継続使用する。

## 容量と再構成

新しい出力はD。Docker、source/compiler/cache一式のコピー、依存追加installはない。
既存targetの終了時auditはcomplete、22,308 entries、logical16,314,108,464B、
unique allocation15,715,103,456B。開始時との差はallocation2,587,736,136B（約2.41GiB）。
これは今回の開発用コンパイルcache増分で、通常Taskログ/配布容量の測定ではない。

共通coordinatorとD空き20GiB、外部target+run logical16GiBの周期監視を使った。
保持は失敗証跡を残す明示review後にこのpacketだけ2→3とし、17GiBのpool上限・reserveは維持した。
新たな第4cohortの前にretentionを再確認する。削除・移動・採用は行っていない。
再構成のscratch約1.7MBとreceiptは別に計測し、唯一のsource/preimage/失敗logをcacheとしない。
元の合成Git fixture poolの計測保留は維持し、その作業を移して再開していない。

`final-validation.json`、`test-summary.json`、`patch-reconstruction.json`、
`check-a3/terminal.json`、`target-after-audit.json`を参照する。

packet全体の追加auditは`check-a3/home/.codex`をprivate stateとしてskipし、不完全だった。
その内容を読まず、約20MBの観測値を全体容量とは扱わない。target・managed pool・receiptの
個別auditはcompleteである。packetへの追加生成は保留し、既存のhomeや証跡を削除・移動せず保持する。
`packet-audit-limitation.json`に境界を記録した。

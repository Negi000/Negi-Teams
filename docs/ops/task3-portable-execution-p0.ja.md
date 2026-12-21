# Task3のOS共通化と省メモリ化　P0

## ロードマップと進め方

着手時にこの表、[シリーズの責務と移行条件](https://github.com/Negi000/Negi-Teams/blob/add7d8dadd500e5e85a82ff22e299660f599077d/docs/negi/SERIES.md)、前回の検証結果を確認する。今回扱う工程、完了条件、対象外を決めてから実装する。条件を満たしたら結果と残件を更新し、対象差分だけをプッシュしてリモートの一致を確認する。

| 順 | 工程 | 現在地と完了条件 |
|---|---|---|
| 1 | Git作業先と配布物の読取 | WindowsとLinux x64で検証済み（001b537） |
| 2 | 固定検証と差分照合 | WindowsとLinux ARM64版Nodeで合成試験済み。下記の環境制限あり |
| 3 | Linuxでのプロセス所有と停止 | 固定検証で片側停止、子孫回収、重複拒否、2枠再利用、終了不明時の保留を隔離試験で確認済み |
| 4 | Task3専用ARM64配布物と実行 | 進行中。専用ホストの認証前停止をARM64で試験済み。隔離の実装と証明、配布用ビルド、実行・終了記録・固定検証が残る |
| 5 | Pi実機とNaviの同居 | 単独時と開発中のメモリ・応答・書込量を比較し、PC停止中の開発一巡と両方向の引き渡しを検証する |

## 第1段階

2026年12月21日。対象は実行前のGit作業先作成とランタイム配布物の検証。Coreだけが割当と承認を管理する。T1、File Bridge、Dotsの権限、作業枠の総数に変更はない。

## 変更点

- [Git起動処理](../../src/server/orchestration/task3GitHost.ts)を通常コマンド、cat-file、pack転送で共有する。シェルを使わず、環境変数、フック、外部通信、自動保守の既存制約を維持する。Git for Windowsの無効な設定先を避けてNULを使う。古いGitがfalseを監視フックのパスとして扱うため、コマンド実行時は空値を指定する。既存Windows作業先の固定設定は維持する。
- [作業先作成](../../src/server/orchestration/task3WorktreeGit.ts)はpack-objectsからindex-packへバックプレッシャー付きで転送する。従来は最大144 MiBのデータを保持して連結していた。総量制限は維持し、上限超過・失敗時は両プロセスの終了を待つ。失敗時に作成途中のディレクトリが残る場合は自動再利用しない。
- 物理メモリまたはプロセスの制限が8 GiB以下、あるいは利用可能な並列度が4以下なら、1走査の同時ファイル読取は2件、各Gitのpack処理は1スレッド指定とする。それ以外は4件と2スレッド。これはNaviとの同居を考えた初期値で、システム全体の上限ではない。ファイルのハッシュ用バッファは小さいファイルに合わせて縮小する。
- [ランタイムのファイル検証](../../src/server/master/task3RuntimeFiles.ts)を固定パッケージ定義から分離。現行のWindows配布物ではマニフェスト、実行ファイル、来歴21件の読取バッファを検証1回につき1個に統一した。1 MiBの確保は23回から1回になる。検証結果をキャッシュせず、ハッシュ、ファイル同一性、前後の照合を維持する。これは累計の確保量で、常駐メモリの削減実測値ではない。

## 試験記録

Node 24.22.1。今回の変更を基点 b209750 に重ねたソースで、Windows x64（Git 2.46.1）とWSL Ubuntu 22.04 x64（Git 2.34.1）の双方で次のGit関連25件が合格した。

```sh
node --experimental-transform-types --test --test-concurrency=1 test/task3StandaloneGit.test.ts test/task3WorktreeGit.test.ts
node --experimental-transform-types --test test/task3RuntimeFiles.test.ts
```

2 MiBの合成バイナリで転送上限超過時の拒否、正常時の全量連結なし、Git整合性を確認した。Linuxで当初失敗した監視情報付きインデックス3件は設定修正後に成功。未許可のインデックス拡張は引き続き拒否する。ランタイムの合成試験は両OSで成功し、LinuxでWindows配布物を拒否した。Windowsでは開発中の作業ツリーから実際の固定配布物も再照合した。

別の隔離環境で、開発中のTeamsと[PR #2](https://github.com/Negi000/Negi-Teams/pull/2)（add7d8dadd500e5e85a82ff22e299660f599077d）、[Navi v0.29.0](https://github.com/Negi000/Negi-Navi/tree/fa01c1f44f6695f86af980900b702eae642c41e4)を組み合わせた。Linux x64で `npm run test:series -- ../Navi` が終了0。失効、停止中の会話、旧経路の応答欠落を含む。PRの変更はこのコミットに含めていない。

## 第2段階　固定検証

[検証コマンドの出力処理](../../src/server/orchestration/checkoutVerification.ts)を共通化した。標準出力と標準エラーは受信したバイト列のまま別々にSHA-256へ渡す。全出力の連結とLinuxでのUTF-8再変換を省く。対象は固定コマンドと自動のgit diff --check。Gitの変更一覧・基点取得は従来どおり。

Windowsの上限に合わせて、Linuxも従来の各ストリーム別から合計1,000,000バイトまでに変更した。超過は失敗とし、成功したコマンドでも不正なUTF-8を含む場合は従来のLinux版と出力ハッシュが変わる。過去の証跡は書き換えない。

[共通試験](../../test/task3PortableVerification.test.ts)で合成リポジトリから独立した作業先を作り、1ファイルの修正、固定コマンドのOS・CPUと内容、バイナリ出力のハッシュ、合計1,000,001バイトの拒否、前後の差分一致と元リポジトリの保全を確認した。本人の受入は未設定のまま。

- Windows x64、Node 24.22.1で共通試験、readOnlyVerification、containedVerificationの計8件が合格。サーバーの型検査も合格。
- Ubuntu 22.04のWSLでQEMU経由のLinux ARM64版Node 24.22.1を使い、共通試験とreadOnlyVerificationの計5件が合格。子のNodeもARM64、Gitはホストのx64版。Linuxの停止処理は直接の子だけが対象で、子孫の終了証明には使えない。

```sh
node --experimental-transform-types --test --test-isolation=none test/task3PortableVerification.test.ts test/readOnlyVerification.test.ts
```

## 第3段階　Linux固定検証の停止と作業枠

第2段階の直接の子だけを止める処理をLinuxで更新した。[固定検証](../../src/server/orchestration/checkoutVerification.ts)は既存のTaskExecutionOwnerで起動を先に記録する。役割の予約を記録の書込待ちより前に行い、同一所有者の同一工程への同時要求を拒否する。

[Linux監視プロセス](../../scripts/negi_linux_verification.py)は固定コマンドごとに1つ起動し、常駐しない。Python 3.9以降の /usr/bin/python3、pidfd_open、PR_SET_CHILD_SUBREAPER、/proc/thread-self/children が必要。親が監視PIDを記録するまでコマンドを開始しない。停止、期限超過、親との接続断では直接の子を止める。通常終了を含め、別セッションに移った子孫も引き取って回収する。waitpidで子が残っていないことを確認して初めて終了を報告する。外部サービスに委託された処理は対象外。Windows Jobの終了証明とは区別する。

監視機能が使えない、監視プロセスが異常終了した、終了記録を保存できない場合は成功や通常の失敗に変換しない。所有記録と枠を維持し、同じ依頼を再投入せず照合する。

### 隔離試験

[並行停止試験](../../test/linuxVerification.test.ts)は一時リポジトリ、実際のFileScheduler、runScheduledVaultTask、TaskExecutionOwnerと固定検証を使用。モデル処理は合成の実行担当に置き換えた。通常CoreのTask3画面で2件の固定検証を同時に操作した試験ではない。

| 操作 | 結果 |
|---|---|
| A・Bを開始してAを再要求 | 2枠使用、再要求拒否。各コマンドの親・子・孫が各1回起動 |
| Aを停止、停止を再要求 | Aの3プロセス消滅、Bの孫の時刻更新を確認。使用1枠 |
| Bを正常終了しBを再要求 | 再要求拒否。A・B各1回取得、各1回精算。使用0枠、照合待ち0件 |
| C・Dを同時に実行 | 2枠とも再取得して両方成功。再び使用0枠、照合待ち0件 |
| 別試験で終了記録の書込失敗を注入 | 1枠を照合待ちで保持。自動再実行なし、完了結果なし |

Ubuntu 22.04のWSLでLinux x64版NodeとQEMU経由のLinux ARM64版Node（各24.22.1）で下記8件ずつ合格。監視用Python 3.10とGitはx64。Windows x64の所有者・固定検証関連19件とサーバー型検査も合格。

```sh
node --experimental-transform-types --test --test-isolation=none test/linuxVerification.test.ts test/task3PortableVerification.test.ts test/readOnlyVerification.test.ts
```

## 第4段階　起動前の確認

2026年12月21日。[ARM64試験の再現手順](../../tools/negi-task3-source/linux-arm64/README.md)。
9018ファイル版からハッシュを照合したRustの3モジュールを取り出し、検証用コピーの作業先判定だけをOS別にした。
Ubuntu 22.04のWSLでRust 1.95.0を使い、静的リンクしたAArch64の試験バイナリをQEMUで実行。次の3件が初回・再実行ともに合格した。

| 対象 | 確認したこと |
|---|---|
| 作業先とポリシー | 日本語を含むLinux絶対パスを受理。親参照、Windows形式、予約名、別の作業先のハッシュを拒否 |
| 起動署名 | 正しい署名を受理。署名後の変更、別の割当、開始前、期限到達を拒否 |
| 実行許可 | 同一の許可を別のチャレンジで使用できず、元の接続で1回だけ受理。別接続から記録を取得できず、再送時は以降の使用も拒否 |

Windows x64の既存作業ツリーでNode 24.22.1の task3NativePolicy と task3SignedStartup の計8件が合格。
ARM64試験の署名者とアカウントは合成で、作業先や共有枠の証明も合成値。実際の枠管理は第3段階の試験範囲に限る。

### 専用ホストの認証前停止

2026年12月21日。元の専用ホストのエントリーポイントに[OS別の差分](../../tools/negi-task3-source/linux-arm64/host.patch)を適用し、Linux用起動処理と上記3モジュールを静的リンクした。
試験用のAArch64バイナリは3,842,648 B、SHA-256 は `e51fc4000f6c9c4301487462dd2959aad07112e30900ddbf0994ac9c75257446`。配布物への組込みは行っていない。

WSLとQEMUで[別プロセス試験](../../tools/negi-task3-source/linux-arm64/host-test.py)の13ケースが想定したエラーで停止。実行用ディレクトリへの書込なし。Rustの3件とWindows側の既存8件も再合格。

- 署名済みの作業先と異なる実体、ディレクトリ重複、途中・末尾のリンク、複数のハードリンク、公開範囲の広い実行先、空でない実行先を拒否。
- 認証用環境変数の持込み、ポリシーハッシュ不一致、異なる署名者を拒否。
- 権限昇格抑止がない場合と、抑止済みでも隔離の証明がない場合を区別。どちらも認証前に停止。

次はLinuxでツールのファイル・通信アクセスを制限し、許可範囲内の操作と範囲外の拒否を合成試験で確認する。
専用ホストの隔離と共有枠の所有を証明するまでCoreのWindows限定条件を維持する。

## 残る確認

Pi 4実機のLinux ARM64配布物、実Codexの隔離・停止証明、反映処理、端末間の実際の作業引渡しは未完了。Windows専用ランタイムの起動制限を維持した。PiでNavi単独・待機同居・開発中の応答時間、子孫込みメモリ、CPU、SSD書込を比較してから並列度を決める。通常Coreへの展開は未実施。

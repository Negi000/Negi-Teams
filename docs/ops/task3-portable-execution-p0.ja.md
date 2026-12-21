# Task3のOS共通化と省メモリ化　P0

## ロードマップと進め方

着手時にこの表、[シリーズの責務と移行条件](https://github.com/Negi000/Negi-Teams/blob/add7d8dadd500e5e85a82ff22e299660f599077d/docs/negi/SERIES.md)、前回の検証結果を確認する。今回扱う工程、完了条件、対象外を決めてから実装する。条件を満たしたら結果と残件を更新し、対象差分だけをプッシュしてリモートの一致を確認する。

| 順 | 工程 | 現在地と完了条件 |
|---|---|---|
| 1 | Git作業先と配布物の読取 | WindowsとLinux x64で検証済み（001b537） |
| 2 | 固定検証と差分照合 | WindowsとLinux ARM64版Nodeで合成試験済み。下記の環境制限あり |
| 3 | Linuxでのプロセス所有と停止 | 次の作業。停止対象の子孫が終了し、別の作業が継続し、終了不明なら枠を保持することを隔離試験で確認する |
| 4 | Task3専用ARM64配布物と実行 | Windowsの証明を維持し、Linux版のビルド、隔離起動、終了記録、固定検証まで確認する |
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

## 残る確認

Pi 4実機のLinux ARM64配布物、子プロセスの隔離・停止証明、反映処理、端末間の実際の作業引渡しは未完了。Windows専用ランタイムの起動制限を維持した。PiでNavi単独・待機同居・開発中の応答時間、子孫込みメモリ、CPU、SSD書込を比較してから並列度を決める。通常Coreへの展開は未実施。

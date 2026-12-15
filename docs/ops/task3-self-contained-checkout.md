# Task3の自己完結したGit checkout

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。外部gitdirを持つlinked worktreeでは、Nativeのcheckout限定Readにより `git status` が失敗した。そのため新規実行だけ、承認したbase commitと必要なtree/blobをcheckout内に持つ形式へ変更した。NativeのRead範囲は広げず、旧linked履歴は保持する。

## 実装

- `task3WorktreeGit.ts` が、承認commit・root tree・子tree・blobのOIDを列挙し、対象だけをpackして新しい `.git` へ取り込む。親履歴を探索する `--revs`、ローカルclone/hardlink、delta/object再利用、元のconfig/hooks/remotes/alternatesを使わない。同じbase SHA、detached HEAD、shallow境界、objectsの過不足、raw blobを検証する。
- 許可するGit管理ファイル・ディレクトリを限定し、config/HEAD/shallow/packと祖先のidentity/hashを照合する。予期しない参照・hooks・外部設定・hardlink・aliasを拒否する。
- `task3GitIndex.ts` は、時刻等のstat-cacheだけが更新されたindexを同じ承認内容として扱う。v2、checksum、全path/OID/mode、順序・長さ・flags、承認treeを指すTREE cacheを検証する。他version、assume-unchanged、skip-worktree、intent-to-add、split/sparse/FSMN等は拒否する。captureの開始・終了ではindexのraw identity/hashも一致を要求し、途中の差替えを許容しない。[Git公式のindex形式](https://git-scm.com/docs/gitformat-index)に照合した。
- 新intent/createdは `/2` と `checkoutKind=self-contained-shallow` を明示する。旧 `/1` をファイル形状から推測・変換せず、そのまま再構成する。通常のNative実行入口だけ新方式を作成し、既存タスクの読取りは保存済み形式を使う。

新しいGit viewには今回の承認baseだけを持つ。元リポジトリの過去履歴全体をNativeへ公開する機能ではない。Git metadataはNativeからreadonlyのままで、成果の受入・反映は既存のホスト側手続きを使う。

## 検証

初回17件は14件成功・3件失敗。ホストのGitが更新するindexのstat-cacheを物理改変とみなしていたため、indexの承認内容とcapture中の物理不変性を分けた。2回目はstdin終了試験と履歴読取が成功し、indexの2件は失敗を保持した。個別のindex試験8件が成功した後、独立監査で見つけた上位bitの解釈不足を修正し、最終27件は全件成功・skip0。server型検査成功。client型検査は最初の成功を再利用し、UIコードは変更していない。

独立監査で、stdinエラー後に終了処理が早期returnする問題と、ASCII変換が不正な上位bitを消す問題の2件を修正した。生存したままstdinを閉じる子の終了、正しいchecksumを付けた不正header/extension/countの拒否を試験した。最終確認で未解決P1/P2はなし。

既存のNative image `69011a0cc495b534608b80973822b96bea3fcedc561153eecb755b8462e78a4d` のMXC helperを、合成repo・合成private領域・モデル要求0件で実行した。旧linkedでは外部Git管理先の拒否を再現し、新方式では裸のstatus/rev-parse/diffとREADME編集が成功した。source/runtime/外部Git configのReadと、config/index/index.lockのWriteを拒否。launcher変数の除去、indexのbytes/inode/時刻の前後一致、両Jobのprocess0を確認した。実provider threadや実モデルによる新Taskの証拠とは区別する。

- 最終27件: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-standalone-test/0bb3874b06103c16aa7efc965916ba29d93e5478bcc14edd46cebd7462e5f179/payload/result.json`
- 最終Native試験: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-standalone-native-probe/80d7ef07a54ec26bb95bd35c6220d5591c4f6bd523efe2479ca82c14fbee145a/payload/result.json`

## 実用Coreへの反映

4モジュールを反映し、配布物は435ファイル・282,474,050B、21,538B増。manifestは `abd1b8991626f068cb8266892e40f723b617c01db7b2afcb6f2f12a28a08aba2`。Native/SDK/compiler/dependencyの再build・コピーやDocker追加はない。

通常の起動スクリプトで再起動し、ChatGPT接続・8モデル・設定version4・適用待ちなしを確認。旧実Task2件のverification-failed、config/review SHA、検証記録・未受入・変更0件は一致した。Coreキー・起動JSON・既存選択JSONは不変。

- 配布前stage: `generated/task3-standalone-stage/baeaa0e9c7a4cd371fff4a655b8bfb1dd50644012a4ad27912e7c1ba0bdeb86d/payload`
- 旧3モジュールとmanifest/runtime参照: `generated/task3-standalone-adopt/68cc8612429a76a51765f7c5067674ae0a2b91ba685cb2ef5236d9bca6df5463/payload/previous`
- 再起動後の照合: `generated/task3-standalone-check/a08060b65dedb1ed22da709f32b098350dc6a6873b25894884d0acfe5b3b10ca/payload/result.json`

上記 `generated` は同じ `D:/NegiTeamsBuild/task3-sampling-windows-20261105/` 配下。新形式作成後は、旧形式しか読めないbinaryへ戻すと安全保留になるため、新形式を読めるコードを保持する。旧データへの逆変換は行わない。

## 実試行の保持枠

実試行の同用途3枠は、失敗した監視・旧Git起動不合格・外部Git管理先不合格の証拠を含めて埋まった。許可済みのローカル開発・サブスク試験を続けるため、Core-scale policyの有限保持枠だけ3から5へ変更した。同じ目的名を使い、失敗記録は削除・再利用しない。容量96MiB、metadata6,000件、空き予約20GiB、各TaskのmaxAttempts1は不変。この段階ではNative側の17GiB・3世代を変更していない。その後の本文レビューの検証で、同用途の失敗3件を保持して試験assert1件を訂正するため、有限保持枠を4へ変更した。byte上限・予約は維持。 [現行の検証・容量](actual-core-readme-trial.md#ローカル修正の最終確認と反映)変更前policyと理由は `generated/task3-standalone-trial-budget/adeff682d73f5bde9b21b53a927ecc1ba965c9c6d829866d3f90fadf84f9b0e0/payload` に保持する。

この反映後、新規の実Task `example-id-15` を既存ChatGPTサブスクで実行し、裸のGit status/rev-parse/diff、README末尾の16行追加、ホストの固定検証2件が成功してレビュー待ちとなった。旧Task2件は再実行していない。約45KBのREADMEが旧previewの16KB制限を超えて受入不可になる問題を特定し、元の検証記録を保持した本文再構成を別途実装した。成果の人の受入・反映は未実施で、常用受入16/28項目（57%）を維持する。 [実Task・残り12項目・レビュー](actual-core-readme-trial.md)

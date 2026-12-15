# Task3 NativeのGit参照と実機の不合格

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

現行は [自己完結したGit管理方式](task3-self-contained-checkout.md) と [実Taskの固定検証合格・受入待ち](actual-core-readme-trial.md) を参照。以下の外部Git管理先での不合格は旧方式の証拠として保持する。

2026-11-08。実用Coreの実Task `example-id-14` はモデル工程を終了したが、gitが見つからず変更0件、固定検証は不合格。未受入・未反映で保持する。実行記録は [実装報告](../negi-teams-v3/IMPLEMENTATION_REPORT.md#実用coreで最初の実プロジェクトtaskを実行する) を参照。

## 確認した境界

- 現行パッケージは `D:/NegiTeamsRuntime/task3-win-x64`、image SHA-256 `f5d6210cb732213784afc3b5151e102dd22f803f035abbe4daadbeb02ffa6024`。旧パッケージを削除・上書きしない。
- 原本とhashが一致するNativeソースは `D:/NegiTeamsBuild/task3-native-factory-v82-20261023/native-source/codex-rs/core/src/negi_isolation.rs`。`HostIsolation::enforce` の子環境で `inherit=None`、PATHを `C:\Windows\System32;C:\Windows` に固定する。
- `unified_exec/process_manager.rs` の `create_env` がこのポリシーを使用するため、ホストのPATHを足すだけでは解消しない。
- root環境のPATHを変更する案では `windowsProcessTree.ts` と、Task監督プロセスへ組み込むC# `CredentialEnvironment` の完全一致チェックも停止する。

独立監査は、この調査・旧履歴の検証経路・下記Native子限定案の確認を行った。コード編集・build・認証読取・モデル要求は行っていない。今回のCoreは旧Nativeのまま。

## 修正候補と検証途中の記録

2026-11-08、既存Nativeソースの `negi_isolation.rs` と、新規 `negi_task3_toolchain.rs` に実装した。WindowsかつTask3、`exec_command` 許可時だけ、子のPATHに `C:/Program Files/Git/cmd` と、子のPATHEXTに `.EXE;.CMD;.BAT` を渡す。rootのPATH、旧経路、環境非継承、home/tempの指定は維持する。

固定Gitと祖先の通常ファイル・ディレクトリ、canonical path、reparse非該当を確認する。Git本体をwrite/delete共有なし、祖先をdelete共有なしで開き、Nativeの存続中ハンドルを保持する。GitのDLL等は固定していない。Windows試験はGit本体のwrite拒否と祖先のrename拒否を直接確認し、Git本体のdeleteは共有モードによる拒否で、直接のdelete試験は行っていない。

単体probeは同用途の3世代を全て保持する。1回目は固定Rustの診断整形ICE、2回目はPATHを足してもPATHEXTがなく裸のGitを呼べないことを検出した。診断用harnessとテストfixtureだけを修正し、実装の子環境にPATHEXTを追加した3回目では、Linux3件とWindows5件が全件成功。Windowsでは未配置・通常ファイル以外・junctionの拒否、ハンドル保持、親の環境を持ち込まない新規PowerShellからの裸の `git --version` を確認した。全Nativeの動作や実モデルの成功を意味しない。

- probe成功証跡: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-git-toolchain-probe/7a3122fc5fb4a4fe3ba11388cc0d32553906ffd5285abaefbad9338146ebbdcb/payload/result.json`
- Native全体の関連unit: 36件成功、0件失敗。今回のLinux試験所要1.60秒、再コンパイルを含む工程10分32秒。Windows buildは8分16秒で成功し、入力の前後一致も確認した。
- build証跡: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-git-toolchain-build/f3979b4ad9d61177996335c8b5f74aad5efdb1b809d4efd9d2dbbfc5c707ee2f/payload`

原本9018ファイル、既存の通常SDK入力9277ファイル、lock/compiler/driverを照合し、SDKの既知reparse先の再検証は含めない。既存targetを共用し、生成物poolの17GiB上限と20GiB空き予約を変更していない。pool外の共有target等には従来の24GiB論理容量・20GiB空き・ログ16MiBの監視を継続する。これはOSのハードクォータではない。新規依存導入・SDK/ソースの複製・Docker追加・削除は行わない。

buildのコマンドは成功したが、guardは試験生成の `home/.codex` を非公開領域として計測せず、`PRIVATE_STATE_SKIPPED` で失敗を記録した。元receiptは失敗のまま保持する。新規生成HOME全体を、中身を読まず、同一volumeで `D:/NegiTeamsBuild/task3-git-toolchain-20261108/private-build-home` へ移して保護した。inodeの一致と元receipt不変、関連process終了を確認した。移動後のpool監査は完全・319entries・割当4,503,040B。ただし保護HOME内部は未計測であり、全生成物の総量を確定した値ではない。照合記録は同フォルダの `build-storage-reconciliation.json`。

新imageは `69011a0cc495b534608b80973822b96bea3fcedc561153eecb755b8462e78a4d`、279,027,712B。Cargo cacheではhardlink2本のため直接起動せず、別の固定先 `D:/NegiTeamsRuntime/task3-win-x64-git-20261108/bin` へ1回だけコピーし、通常ファイル・非reparse・nlink1・同じhash/sizeを確認した。最初のOS試験は試験runnerのTypeScript loader指定漏れでNative起動前に失敗した。同じinode/hashの所有する候補を再利用して再試験し、署名付きroot proof・初期化・範囲外RPC4件の拒否・Job内process0の7チェックが成功した。合成認証のみ、実モデル要求0件。成功記録は `generated/task3-git-toolchain-native-smoke/d78325e2af876391094dbb88b732679c0d0bdc39c70fe7474dfad1568b4cbb0c/payload/result.json`。

新packageは19ファイル・281,418,748B、manifest SHA-256 `e9e3db27fdb3e0516a8589335300810d97d7ea65fd03910713629ad959a3c1c2`、provenance17件。今回のhelperとpatch、今回のOS試験、元guard失敗と照合を含む。旧packageは不変。独立監査でstage/activationの照合不足2件を反映前に修正し、再監査で解消した。

sourceの固定descriptorとpackage試験を更新し、server/client型検査とpackage検証は成功した。通常factory・launch・署名の回帰13件では5件成功、8件は試験TMPが長すぎる `Filename too long` でNative起動前に失敗。失敗fixture全体を同一volumeの `D:/NegiTeamsBuild/t3g-qa-20261108/failed-a1` へ保護し、元失敗receipt/logを保持した。元のpath-bound証明を再生する際はディレクトリを元パスへ戻す必要がある。型検査と成功5件を再利用し、短い専用TMPで失敗8件のみ再試験して全件成功、計555,540ms。通常factoryから新imageを起動し、空の合成認証の拒否・署名付きJob終了の検証・実行枠の解放も成功した。実アカウントや実モデルは使っていない。成功記録は `generated/task3-git-toolchain-source-qa/7067c92b7aede6ef129948adcb39cf8aadf58d8b8eb421843ac72e72900014cc/payload/result.json`。

モデル・accountのprofileHashとNative image hashは別であり、今回の変更でadapterVersion/ABIは変えない。旧packageとsource/compiled固定値の切戻しを保持する。

## 実用Coreへの反映

通常Coreがidleであることを確認して停止し、固定descriptorのcompiled module1件を更新した。配布物は434ファイル・282,452,512B、今回431B増。manifestは `038447062b0e57cd5790b53082fc29939374f511042117921c8472dce9f0bac4`。旧module、manifest、runtime参照は `generated/task3-git-toolchain-core-adopt/c0c602592025eb7e976b601aa21e712d18c26cf01b2757d0922dd7d35125505d/payload/previous` に保持する。source固定値の旧版は `generated/task3-git-toolchain-source-activation/18520b28993d86608f63fb6b00512745e9c48e209612a6cd26a51c6120456255/payload/previous-task3RuntimePackage.ts`。

通常の `powershell.exe -NoProfile -File D:/NegiTeamsData/start-core.ps1` で再起動し、配布物全体と新Native packageを再検証。保存済みChatGPTアカウントの接続を復元し、8モデル、設定version4、適用待ちなし、Task3計画利用可を確認した。元Taskの検証不合格・未受入・変更0件、config SHAとreview SHA、署名済み検証記録は切替前後で一致した。Coreキー・起動JSON・既存選択JSONは不変。旧統括のツール分離による起動保留は維持する。実証は `generated/task3-git-toolchain-core-check/9943dc198add3ba5e2195d3a85b2d923763dcd98e3ca43468fe9429f7742c3a7/payload/result.json`。

Gitと編集の実モデル確認は、元の不合格Taskを再実行せず、新規受付 `example-id-06` から行った。実 `gpt-6.1-sol / low` の計画は128,148msで新Task `example-id-10` を1件保存し、READMEのみ・試行1回・10分・ネットワーク禁止を照合して登録・実行した。

裸の `git --version` は実モデルから成功し、`git version 2.46.1.windows.1`・終了0を返した。続く `git status --short` は `fatal: not a git repository: E:/Negi-Teams/ebi-team/.git/worktrees/task-example-id-10`・終了1で失敗した。担当は契約に従って編集せず停止。`git rev-parse` は未実行。固定検証不合格・変更0件・未受入・未反映の終端を238,949msで観測した。config SHA `65f54ed6aef88cfc4cf0093ca4bd9470043b0cabe366386009821aae10bc9d1e`、review SHA `a5eab5505fa09aafbe11a0371bbd434dde1fd3efc5d05ae536ebc9868ff64712`。元Eのdirty status/HEAD、Coreキー・起動JSON・選択JSONは不変。実行結果は `D:/NegiTeamsBuild/core-scale/g/actual-core-trial-execute/a00f8af955e401efe366fe6dd39eaed1f4d4f1cb41aa02be5ed4d566dafc4ce5/payload/result.json`。

## 残るlinked Git metadataの参照制限

ホストからの通常の `git status --short` は同じD checkoutで成功し、変更なし。通常の `git rev-parse` で、gitdirは上記Eのworktree管理先、common-dirは `E:/Negi-Teams/ebi-team/.git` と確認した。`.git` 内部の手動走査は行っていない。

独立監査で原因を確認した。Native `mxc-sandbox/src/negi_task.rs` のTask3 profileは既定Deny、最小OS/helperのReadとcheckoutのRead/Writeを許可し、source/runtimeをDenyする。`mxc-sandbox/src/policy.rs` はcheckout内の `.git` をreadonlyにするが、外部ポインタ先へのReadは追加しない。今回のPATH/PATHEXT修正は実証できた一方、有効なlinked checkoutのGit statusはこの別の境界で未対応だった。P2として未解決。Gitの再導入やPATH追加で解決する問題ではない。

次は、承認済みの同じbase commit/treeだけを持つ自己完結したshallow checkoutを新形式として準備する。Git metadataをcheckout内に閉じ、Nativeの既存readonly境界を使う。新旧のintent/created schemaとcheckoutKindを明示し、旧 `/1` linked履歴のbytes/hash・読取を維持する。source/shared config・hooks・remotes・alternates・不要な履歴・hardlinkを持ち込まず、既存のraw blob materializationを維持する。ローカルcloneのdepth無視やhardlink最適化を使わない。metadataへのwrite/lock、外部Git管理先・認証領域へのRead拒否、status/diffの実機確認を条件とする。まだ実装・採用済みではない。

`actual-core-trial-execute` は同用途3世代を使い切った。失敗記録の削除、用途名変更による迂回、旧Taskの再実行は行わない。まずローカルのモデル不要の実装・試験を進め、次の実モデル試行は世代枠を正規に見直してから行う。常用受入は16/28項目（57%）を維持する。

## 次に実装・検証するもの

1. root環境とhost/C#の最小PATHは維持する。Nativeの `self.task3.is_some()` の子シェルに限り、固定されたGit cmdディレクトリを追加する。旧実行・metadata/MCP・ホーム/一時領域の隔離・環境非継承を維持する。Node等は必要性を別に確認する。
2. 固定絶対パス `C:/Program Files/Git/cmd/git.exe` と祖先が通常ファイル/ディレクトリで、alias/reparseでないことを確認してから公開する。未配置・別パス・改変時の拒否と、検証後の差替えに対して保証できる範囲を明記する。親のPATH、任意の設定、RPC、モデル出力から実行パスを追加できる形にはしない。
3. Native unit/Windows子プロセスで、Git参照・環境非継承・ホーム分離・旧経路不変を検証する。実モデルの通常Taskで裸のgitと編集/固定検証を確認する。今回の不合格Taskを再実行して成功へ上書きしない。
4. 新image/manifest/provenanceを別の固定パッケージへ配置し、新しい既定として検証してから反映する。ABIの拡張は不要という監査結果。現在のpackage loaderはsingletonなので、複数imageの同時dispatchは未対応のまま扱う。
5. 新パッケージへ切替後も、元Taskのverification-failed・未受入・署名済み終端・config/review hashを通常APIから読めることを確認する。履歴読取は保存されたprofile/outcome/exit evidenceを検証し、現在imageを使うlaunch preflightを呼ばない。ただし保存済みprocess-bound recordだけでは旧image自体を再検証しないため、旧パッケージとprovenanceを保持する。

既存Windows build targetは `D:/NegiTeamsBuild/portable-rust-v82-20261023/target/x86_64-pc-windows-msvc/debug`。旧buildレシートのcache計測は約18.5GBで、現在値ではない。次のbuild前にmetadata、consumer/owner、入力・依存・flags、追加ピーク、policyと予約を確認し、既存targetを共用する。Native source/SDK/compiler/依存の版ごとの複製、Docker追加、未分類cacheの削除、容量枠の無断拡大を行わない。

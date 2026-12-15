# Task3のNode.js実行環境

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。実Codexに既存TypeScriptコードの回帰修正を行わせたところ、fresh shellのPATHがWindowsとGitだけで、`node --test` を実行できなかった。文書編集の成功では分からなかった開発上の不足である。最初のTaskと失敗receiptは保持し、同じTaskを再実行しない。 [試験の対象と境界](task3-real-code-pilot.md)

現在の実用Coreは、固定 `node.exe` 一件のReadと、固定したNode起動オプション、Windowsの内部指示を反映した版である。実PSECでNode自身のテスト2件・検証記録と、3 private領域のRead拒否を確認し、Native署名付き起動7件、型検査・Core起動2件・turn12件も通過した。実Codexによる回帰テストの失敗確認→コード修正→14件成功、ホスト固定検証2件、レビュー可能・共有枠0件まで確認済み。 [実コード試験と境界](task3-real-code-pilot.md)

## 修正

既存のNative sourceの `codex-rs/core/src/negi_task3_toolchain.rs` だけで、Windows / Task3 / 許可済み `exec_command` に使う固定PATHへ `C:/Program Files/nodejs` を追加する。親のPATH、NODE_OPTIONS、APIキー、HOMEを引き継がない。root認証環境、legacy runtime、ネットワーク拒否、Task3の元の署名付き起動経路は変更しない。

既存Gitと同じ方法で、Nodeの全ancestorとentrypointをcanonical・通常ファイル・非reparseとして確認し、Windows handleでancestorのrenameと `node.exe` の書換え/削除を拒否する。固定された場所が不安全・不在ならTask3のshell開始は失敗する。npmのscriptやNodeの関連DLL全体のhash固定を加える変更ではない。Nodeが不在ならGitだけのTask3も開始できないという制約がある。

PSECでの許可はNodeのdirectoryではなく `C:/Program Files/nodejs/node.exe` 一件だけ。条件は署名対象の `exec_command` と一致し、no-exec role・legacy profileは保持する。PowerShellの内部指示で固定entrypointを案内する。子の初期環境に `NODE_OPTIONS=--preserve-symlinks --preserve-symlinks-main` を設定し、Nodeの標準loaderがDドライブのrootをrealpathで調べる必要を除く。親のNODE_OPTIONSは継承しない。これはPSECのRead/Writeやprivate denyを変える設定ではないが、symlinkを使うmoduleの解決・識別はNodeの既定と異なる。

## 検証

最初のWindows probeはNode自体の実行が成功したが、自動選択されたテスト表示形式をTAPとして照合して1件失敗した。元の失敗を保持し、テスト側に `--test-reporter=tap` を明示した。修正後はWindows7件、Linuxのprobeが成功し、親の不正NODE_OPTIONS・独自PATH・合成secretを子へ引き継がないことを確認した。

既存担当による独立の読取監査でP1/P2の指摘はなかった。通常shellのprobeはNative sandbox内のモデル作業の代わりにはせず、Nativeの署名付き起動試験と、新しい実worker試験を別に行う。

実PSEC probeは `task3-node-toolchain-psec-probe/44c6b12bb7cfa24c50996702f0384cf253d197cc57ab88e9a070f8c41b4e64c7`。許可なしの拒否、許可後のNodeテスト2件、Node自身が書いたJSON、source/runtime/outsideの3読取拒否を照合した。最初のSDK指定漏れ、Windows stderrの混在文字コード、Nodeのroot lstat失敗の3世代を保持した。終了コードだけではNode未起動を見落とす試験を修正し、raw bytesのstderrとNode自身の記録を必須にした。

現行Coreのmanifestは `4521e48078864973ce7eb9348b99db7aff5275a3c255af0e12cf7918c45a5b4e`、437ファイル・282,495,469B。この作業一式で1,262B増（PATH追加版からは842B増）。現行Nativeは `D:/NegiTeamsRuntime/task3-win-x64-node-read-20261108`、image `85adf98f048e0241ae801a5b3319fc3cf347e1693e7ea52124268b82267aec71`、manifest `c5b058f61d0a027086b14d401e00ea175a49408aee475374abc4c8f67ec1ffc7`、23ファイル・281,458,842論理B。旧版は保持する。

著作したpacketは `D:/NegiTeamsBuild/task3-node-toolchain-20261108`。生成物は既存Native policyと共通coordinatorを通す。source/compiler/SDK/targetを共用してofflineでbuildし、追加のSDK・依存導入・Dockerは不要。共有targetは既存24GiBの論理容量監視、D空き20GiB、ログ16MiB、期限で制限する。これはOSハードクォータではない。Nativeの新しい固定packageは1つだけとし、旧packageを切戻し用に保持する。

## 未解決

- 日本語のPowerShell既定読取/出力に文字化けが見られた。code QAではUTF-8読取を明示するが、全コマンドの文字化けが解消したとは扱わない。
- 最初の実コードTaskは `needs-reconciliation` であり、元の共有枠・記録・不明な終端を保持する。プロセスが見つからないことだけで枠を消さない。
- PATH追加版の実コードTaskはNodeを見つけられず `verification-failed` になった。独立検証は元の不具合を拒否し、この試験の共有枠は0件へ復帰した。失敗を保持し、成功として数えない。
- R5-3全体、画像、実スマホ、Drive/Muse、Owner受入/反映、継続常用は引き続き未受入。常用受入は16/28項目（57%）、残り12項目。
- この試験はNode組込みだけで実行できるコード修正である。npm/npx、外部依存やnative addon、bundlerの明示的なrealpath、symlink依存のmodule構成まで成功したとは扱わない。

## 反映・容量・切戻し

通常ランチャー `D:/NegiTeamsData/start-core.ps1` で再起動し、現行Nativeのhash、8モデル/config4、元の実Taskと旧不合格2件、File Bridgeの8ファイル、既存キー/profile/selectionを照合した。更新対象はcompiled descriptorと内部指示の2モジュール。既存Native source/compiler/SDK/cacheを共用し、SDKや依存の追加導入・Docker追加は0件。

新Native packageは23ファイル・281,458,842論理B・281,505,792割当B。最初のPATH追加版も、失敗再現と切戻しのため保持しており、今回の新しい固定packageは2個である。Native管理poolは31,277,152割当B・1,512entries、Core-scaleは47,205,280B・5,407entries。各poolのmetadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。保護されたTask/Vault/認証/Gitや共有compiler cacheを含む全D容量ではなく、fixture/private build homeの合計は未計測である。retentionはdry-runのみ、削除・移動・圧縮0件。

切戻しはCoreがidleで停止した状態で、`task3-node-toolchain-adopt/52257b51a14670f126c90f299cd187316d0639634bdb49debac7b73c7606d880/payload/previous` の2旧module・manifest・runtime binding・承認receiptを、同じ旧hashへの照合とともに戻す。NativeのPATH追加版とその前のGit版は保持する。既存Taskの受入/反映や未知結果解除を切戻し操作へ含めない。 最終集計・保持した失敗・現在のhash

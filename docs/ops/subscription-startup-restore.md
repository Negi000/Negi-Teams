# 通常Coreの再起動で保存済みサブスク接続を復帰する

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。実用Coreへ反映済み。Coreを通常再起動した後、手動の接続POSTや再ログインなしで、既存ChatGPTアカウントの本人確認・選択元・8モデルがreadyに復帰した。

## 利用者の操作

`powershell.exe -NoProfile -File D:/NegiTeamsData/start-core.ps1` で起動し、`http://127.0.0.1:8787/codex-connection` を開く。保存済みの選択元があれば起動時に一度だけ接続し、本人確認後に「Taskの準備へ進む」を表示する。復帰のために接続ボタンを押す必要はない。復帰中は競合する接続/ログイン操作を抑える。

保存済みの選択情報がない場合は未接続のまま待つ。変更・不整合・接続失敗の場合も自動再送せず保留する。初回ログインや、問題を確認した後の手動操作は、既存の接続画面で行う。単体の `npm run codex:connect` は従来どおり明示操作による接続である。

## 保存済みの選択元だけを使う

通常CoreのHTTP待受開始後に `restoreSavedAccount()` を1回起動する。同じインスタンスへの重複呼出しは同じPromiseを返し、失敗後も自動で再試行しない。ページ/statusのGETから接続・ログイン・モデル・Taskを開始しない。

復帰は、既存のDの正規保存先・所有marker・`selection.json` を読むことから始まる。型/キー/固定schemaとsource ID、版、authority/account referenceの形式を検査し、ディレクトリ・ファイルidentity/hashを固定する。markerやselectionは単一リンクの通常ファイルに限定し、観測した変更は元capabilityを恒久的に無効にする。保存JSONをコピーしても元capabilityや本人確認済みのenrollmentを再構成できない。

元のcapabilityを既存の本人確認経路へ引き継ぎ、復帰モードとcapabilityの不一致を、保存先準備やauthority操作より前に拒否する。復帰では既存home/authorityを検査するだけで、欠落した認証設定・鍵・選択元を新規作成しない。選択元を公開する通常経路にも入らず、計算した本人確認の結果が保存済みの選択情報と同じことを確認する。

公式CLIによるアカウント/モデル確認、必要な認証更新、元のNative本人確認・credential pin・署名付きJob0・終了証拠は既存実装を使う。選択元を開いた後にも、観測したaccountRefとの一致と元pinを再照合し、サービスへの採用直前にも元pinを照合する。ホストが認証tokenを解析・コピーする処理は追加していない。公式CLI自身による認証更新はあり得る。

終了時は所有する接続・enrollment・復帰Promiseをdrainする。`startupRestore` の `checking / ready / not-saved / held` はこの起動時の復帰結果の診断であり、Task開始・成果の受入・実行権限を意味しない。既存の旧統括tool isolation holdも維持した。

## 検証結果

サーバー型検査 `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json` と、`node --import tsx --test --test-reporter=tap --test-concurrency=1 test/codexSubscriptionRestore.test.ts test/codexSubscription.test.ts test/codexAccountEnrollment.test.ts test/codexSubscriptionHttp.test.ts test/codexSubscriptionConsole.test.ts` が成功した。25件合格、失敗・skipは0件。

新しい試験では、保存なしの起動が作成やCLI起動に進まないこと、元capability/保存先の固定、変更を観測したpinの復活拒否、不正schema・別source・hardlink・owner欠落の拒否、既存専用の保存先準備、失敗後の一回制限、起動途中の終了drainを確認した。合成protocol transportと保存JSONが本人確認権限を作れないこと、単体コンソールのGETが受動的であることも維持した。

独立読取レビューで、最初の差分のcapability引継ぎ漏れと、選択元を開いた後の元pin再照合不足をP2として検出し、反映前に修正した。再レビューでは残るP1/P2指摘はなかった。レビュー担当は実行・認証情報読取を行っていない。実Nativeの本人確認成功と画面検証は親担当が実施した。

| 実用Coreでの確認 | 結果 |
| --- | --- |
| 所有Coreをidleで終了→同じlauncherで通常再起動 | 成功 |
| 手動接続POST / 新しいログイン / アプリのモデル要求 | 各0件 |
| 起動時の本人確認・選択元 | `startupRestore=ready`、`phase=ready` |
| 既存ChatGPT・モデル | 同じ選択元、8モデル |
| 設定と実Task | v4/pending=false/operation idle、未受入reviewと旧不合格2件が一致 |
| `.env` / 起動JSON / 選択元のhash3点 | 一致 |
| 既存File Bridgeの8ファイル | 一致 |
| Chrome 1280×900 / 390×844 | 接続→本人確認済み表示→Task準備画面へGETのみで移動 |
| ページ識別・本文・overlay・console/page error | 正しいページと本文、overlayなし、warning/error各0件 |
| 横はみ出し / 外部要求 / ブラウザPOST | 各0件 |

Browser pluginが利用できないため、導入済みChrome/Playwrightで実用Coreの画面を検証した。最初の状態ポーリング時には既に復帰済みであり、記録の経過時間をCore全体の起動時間として扱わない。物理スマホ、外出先回線、実アカウントの期限切れや実Task実行中の再起動は今回未検証。新規認証・期限切れ復旧・並列再接続まで合格したという意味ではない。

## 反映と容量

配布の変更は `dist/server/server/index.js` と `orchestration/codexSubscription.js`、`codexAccountEnrollment.js`、`codexSubscriptionHttp.js`、`codexSubscriptionPage.js` の5モジュール。親担当が旧配布とのコンパイル済み差分を確認し、意図した変更だけを反映した。

現行Coreは437ファイル・282,504,193B、今回7,292B増。manifestは `9b3c99ab473c21258e04e796af34119100dfbd51495dbfe1a55ffb3cae37a278`。集計は final-evidence.json、反映後の画面/状態。

既存DのNative/Core-scale policy、共通coordinator、保持5世代、17GiB/96MiB・metadata12,000/6,000・空き予約20GiBを維持した。通常工程8MiB、Chrome工程64MiBと25%余裕でpreflight/runした。新規6cohortは836,304割当B。最初のstageは `.ts` の通常文字列まで検出する過剰な検査で失敗し、ESM import指定子だけを検査するように試験側を修正した。失敗receiptを保持し、製品を試験へ合わせて変更していない。

最終Native poolは32,853,888割当B・1,748entries、Core-scaleは47,205,280B・5,407entries。両metadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-runのみ、既存用途の枠超10件・当変更用途0件。Docker・依存導入・Native/SDK/source/cache treeの追加コピー・削除・移動・圧縮は0件。既存の認証/authority/本人確認runは保護された状態であり走査・cache化せず、上記はそれらやCore/Task/Vault/履歴を含むD全体の総量ではない。guardはOSハードクォータではない。

## 切戻しと残作業

所有Coreとidleを確認して終了し、退避した旧配布 の5モジュール、`core-release.json`、`runtime.json`、`approved-core-current.json` を元へ戻す。旧manifest `67ca5b61bee178ec6011dc6bdaf27edbc90bd8227bc84c9049cccee59ac089c2` を検証して通常起動する。元の認証や資料は戻さず保持する。切戻し操作そのものは今回未実施。

常用受入は16/28（57%）・残り12項目。今回の再起動復帰を、未完の性能・実Drive/Muse・実画像・物理スマホ・Owner受入/反映・2実repo/10完結Task/5作業日へ代用しない。 [残作業](../negi-teams-development-progress.md)

## Codex CLI 0.179.0 の初期化互換性

常用Coreの接続済み表示と、新しく起動する試験プロセスの接続復帰は個別に確認する。Windowsの試験では保存済みホームと空のホームの両方で、アカウント照会前の `initialize` でCLIが終了コード1を返した。計画は送信していない。

Linux版0.179.0の空のホームで旧引数を再現すると、トップレベルの `model_max_retries` と `model_stream_max_retries` がそれぞれ未知の設定として拒否された。両方を除いたTeamsの接続確認では初期化とアカウント照会を通過し、未ログインを示す `disconnected` が返った。公式CLIの内部再試行回数はこの設定で制御できない。Teamsによる自動再送は追加せず、Task3の固定ランタイムとツール制限も変更しない。

接続状態の `diagnostic` にはCLI起動、初期通信、応答形式のどこで失敗したかと分類のみを残す。標準エラー全文や認証情報は記録しない。既に稼働しているCoreへの反映とWindowsでの再検証は別に扱う。

Windowsの試験用コピーでは、旧設定の削除後に公式CLIのアカウント照会とモデル一覧取得を通過した。続く本人確認は `account-enrollment/launch` で保留となり、計画は未送信。対象時間帯の本人確認ホストの残存と終了記録はいずれも0件だった。署名が有効なWindows標準PowerShellでも、バージョン表示が同じまま固定ハッシュと異なる場合がある。

この状態を起動後の終了不明と区別するため、実行用フォルダの予約前に `account-enrollment/supervisor-image` で固定イメージを照合する。起動直前の再照合も維持する。署名やバージョン表示だけで自動的に固定値を更新しない。

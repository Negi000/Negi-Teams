# スマホ用File BridgeでMuseの回答を保存する

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。File Bridgeに表示されていたMuse回答フォームを、スマホ用gatewayから保存できるようにした。実用Coreへ反映し、通常再起動後の配布モジュールでもローカルの合成回答の保存と再表示を確認した。

## 操作と変更

スマホ用入口でログインし、File Bridgeの資料タスクを開く。「受け付けるJSON形式」を確認し、「Museから受け取ったJSON」に回答を貼って「タスクに保存」を押す。「保存した回答」へ戻り、所見・根拠・未解決項目を確認できる。同じ回答を再送しても記録は重複しない。手動入力の記録は「手動取り込み・出所未確認」と表示し、Muse本人の作成やDriveでの取得を証明したことにはしない。

以前はフォームを表示できても保存POSTがgatewayのallowlistに含まれず404になっていた。さらに、gatewayがCoreの `Referrer-Policy: same-origin` を捨てていたため、Chromeのネイティブフォーム送信が `Origin: null` となり403になることをブラウザで発見した。

`mobileTaskGateway.ts` は、単一のASCIIタスクIDを指定した `POST /api/file-bridge/muse-result?task=...` に限ってフォームを中継する。独立Owner sessionと完全一致Originは引き続き必要。形式はURLエンコード、フォーム全体は最大74,752B、回答JSONは既存Coreの最大24,576B。宣言サイズと実読取サイズの両方を検査し、chunkedでも上限を適用する。既存Task3のJSON上限512Bと計画受付の80,000Bは維持した。

Coreの303は同一タスクの `/file-bridge?task=...#bridge-muse` と厳密に一致するものだけを返す。別タスク・外部URL・その他redirectやCore cookieは転送しない。資料画面とMuse保存の応答で、Coreが厳密に `same-origin` を指定した場合だけ同じReferrer-Policyを採用する。外部サイトへのreferrerは抑制したまま、フォームの送信元確認が働く。

`fileBridgeHttp.ts` はMuseの入力エラーを再表示するときにもmobile表示と資料付き計画の設定を引き継ぐ。既存のmanifest SHA、回答内のタスクID・入力資料ID・SHA-256、HTML escape、原文保存、冪等性の検証を流用した。新しいDrive送信・OAuth・外部公開経路は追加していない。

## 検証

- サーバーの `tsc --noEmit -p tsconfig.server.json` が成功。`mobileTaskGateway.test.ts`、`fileBridge.test.ts`、`mobilePlanningRelay.test.ts` は30件合格、失敗・skipは0件。最初の30件成功後、ブラウザで見つかったReferrer-Policy修正とchunked試験を追加したため、同じ対象を再検証した。
- 未認証、別Origin/null Origin、JSON Content-Type、過大な通常/chunked body、重複query・余分なquery・不正ID、GET、外部/別タスクredirectを拒否。別タスクの回答と古いmanifestもCoreで拒否し、エラー時は入力とmobile表示を保持した。
- Browser pluginは利用できないため、導入済みChrome/Playwrightを使用。合成fixtureの認証付きloopback gatewayで、1280×900と390×844のログイン→資料→回答入力→保存→表示→同じ回答の再保存を実施した。既存ソースと反映済み配布モジュールの両方で成功した。実用Coreそのものへの回答追加は行わず、既存資料のGETとhash保持を別に確認した。

| 画面確認 | 結果 |
| --- | --- |
| File BridgeのURL/タイトル、意味のある本文 | 合格 |
| フレームワークoverlay | なし |
| page error、console warning/error、外部要求 | 各0件 |
| PC幅/スマホ幅、横はみ出し | 両幅でなし |
| 画面からの保存/再送 | 両幅で303を2回、最終記録1件 |
| 原文とJSON、script文字列 | 実送信された原文・JSONを保持、文字として表示 |
| 物理スマホ、外出先回線、実TLS | 今回未検証 |

ブラウザ1回目はOrigin問題で失敗し、証跡を保持した。2回目は保存が成功したが、試験が入力時のLFとネイティブフォームのCRLFを同一バイト列と仮定して失敗した。試験側を実際の送信本文との完全一致とJSON内容一致の二重照合へ修正した。製品の保存内容を試験へ合わせて変更していない。成功した3回目と、反映後の同じ検証を保持している。独立した読取セキュリティレビューでは、この差分とReferrer-Policy追加差分にP1/P2の指摘はなかった。

## 実用Coreへの反映

- 入口 `http://127.0.0.1:8787/`、通常起動 `powershell.exe -NoProfile -File D:/NegiTeamsData/start-core.ps1`。
- 配布の変更は `dist/server/server/orchestration/mobileTaskGateway.js` と `fileBridgeHttp.js` の2件だけ。コンパイル済み差分もこの意図した変更だけであることを親担当が照合した。
- 現行Coreは437ファイル・282,496,901B、今回1,432B増。manifestは `67ca5b61bee178ec6011dc6bdaf27edbc90bd8227bc84c9049cccee59ac089c2`。
- idleと所有プロセスを確認して通常終了後に反映、同じlauncherで再起動した。既存のCodex接続先を1回再選択し、ChatGPT ready・8モデル・設定v4/pending=false・operation idleを確認。再ログイン、別アカウント設定、新しいモデル要求は0件。
- `.env`、起動プロファイル、Codex接続選択のhash3件、既存File Bridgeの8ファイル、同じ未受入実Taskと旧不合格2Taskの記録が一致。旧統括のtool isolation holdは維持した。

全receipt・変更hash・容量は final-evidence.json。反映後の画面/API結果。スマホの保存画面。

## 容量と切戻し

既存DのNative/Core-scale policy・共通coordinator・保持5世代・17GiB/96MiB・metadata12,000/6,000・空き予約20GiBを維持し、追加ピークは通常工程8MiB、Chrome工程64MiBと25%余裕でpreflight/runした。失敗2件を含む新規9cohortは740,432割当B。既存Native/SDK/compiler/依存/Chromeを再利用し、Docker、依存導入、Native再build、source/SDK/cache treeの複製は0件。

最終Native poolは32,017,584割当B・1,693entries、Core-scaleは47,205,280B・5,407entries。両metadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-runのみ、既存用途の枠超10件・当変更用途0件。削除・移動・圧縮は0件。保護されたCore・Task・Vault・認証・Codex履歴・private build homeを含むD全体の容量は測定しておらず、guardはOSハードクォータではない。

切戻しは所有Coreとidleを確認して終了し、反映前の退避 の旧2モジュール、`core-release.json`、`runtime.json`、`approved-core-current.json` を元へ戻す。旧manifest `4521e48078864973ce7eb9348b99db7aff5275a3c255af0e12cf7918c45a5b4e` を検証して通常起動する。認証や起動プロファイル、資料を戻す必要はない。切戻し操作そのものは今回未実施。

## 未完了

この変更は、手動で受け取ったMuse回答をスマホから記録する経路の修正である。v3の主目的である実Driveによる資料送付・Museの取得/書戻しの自動化は未検証。承認済みの検証用Google設定は未完で、過去の自動承認拒否を別経路で回避していない。

物理スマホ・外出先、実Ownerの受入/反映、実画像送信、性能基準、2実repo/10完結Task/5作業日の継続利用は未完のまま。常用受入は16/28（57%）・残り12項目を維持し、この局所修正で丸ごとの受入条件を完了扱いにしない。 [残作業](../negi-teams-development-progress.md)

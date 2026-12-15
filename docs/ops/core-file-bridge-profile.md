# File Bridgeを実用Coreの通常起動で使う

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。実装済みのFile Bridgeは環境変数だけで有効化する構成で、実用Coreの起動プロファイルから指定できなかった。現物の `/file-bridge` は404、ホームに資料のリンクもなかった。既存のLocal/Mock転送・認証・確認画面を流用し、通常起動で使えるようにした。

## 現在の操作

1. 受け渡す資料を `D:/NegiTeamsData/FileBridgeInbox` に置く。現在は合成テキスト109BとPNG886Bだけを置いている。元repo、Codexログ、認証情報を自動で取り込む設定ではない。
2. `http://127.0.0.1:8787/` →「File Bridgeの資料」→「資料を準備する」。タスクID・プロジェクトID・資料の版・依頼内容を入力して必要なファイルを選ぶ。
3. 「保存内容を確認」で選択資料・サイズ・SHA-256・依頼書を確認し、「この資料を承認して保存」を押す。ローカルとMock Driveに保存する。実Google Driveへの送信は別の承認が必要。
4. PCやスマホ入口のFile Bridgeで、準備状況・ログ・入力資料・PNGを確認する。「この資料で計画を依頼」は入力画面への移動であり、モデルへの送信は別の操作。

準備済み資料は `D:/NegiTeamsData/FileBridge` に保存する。このフォルダとInboxはユーザーデータで、生成cacheとして削除しない。試験資料のIDは `core-bridge-smoke-20261108`、プロジェクトIDは `sample-project`。これは資料の記録で、READMEのレビュー待ちTask3とは別のIDである。

## 起動設定と分離

`negi-core-launch/1` の任意項目に `fileBridgeRoot` と `fileBridgeSourceRoot` を追加した。両方とも既存の正規ローカル絶対パスだけを受け付ける。Core・Task設定・Codex接続先との重複、入力と保存先の包含、volume root、ディレクトリのリンク、存在しないフォルダを拒否する。sourceだけの指定も拒否する。保存先だけを指定する読取運用は可能。

起動時に配布物の外のパスであることも確認し、既存環境変数と競合すると一つも適用せず終了する。未指定の旧プロファイルの動作と認証方式は維持した。実用Coreの `core-launch.json` にはこの2つの非秘密項目だけを追加し、既存の全項目を保持した。旧JSONは反映前に退避済み。

## 確認した範囲

- `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json` と `node --check scripts/start-server.mjs` が成功。
- `node --import tsx --test --test-reporter=tap --test-concurrency=1 test/coreLaunchProfile.test.ts test/coreStatePaths.test.ts test/coreLaunchArguments.test.ts test/fileBridge.test.ts test/mobileTaskGateway.test.ts` は52件合格。パスの分離、旧設定、秘密の除外、原子的な競合拒否、資料準備、gatewayの経路制限を確認した。
- 実用CoreのChrome 1280×900で、ホーム→選択→確認→保存を実施した。同じ内容を再び確認・保存しても、manifest・保存時刻・イベントが一致し、資料タスクは1件・入力2件のままだった。
- 認証付きloopback gatewayのChrome 390×844でも同じ資料とPNGを開き、PNG幅320px、ダウンロードした2資料のサイズ・SHA-256が元ファイルと一致した。PCの保存POSTは `/file-bridge/new` に4件、スマホ画面のPOSTは0件。page error・console warning/error・外部要求・横はみ出しは0件。Browser pluginが利用できないため、既存のChrome/Playwrightを使った。
- さらにCoreを通常終了し、同じ起動コマンドで再起動した。2資料の元ファイル・保存済みバイト列・manifest・保存時刻・イベントが一致し、HTTPで `INPUTS_READY` を再確認した。
- 認証キーとCodex接続選択のhash2件、起動JSONの元項目、Native関連6件、設定v4/pending=false、既存ChatGPT・8モデル、同じ未受入review hash、旧不合格2Task、元の計画受付を照合した。新しいモデル要求・Task3の受入/反映・外部転送は0件。

最初のbaseline観測は、無効なFile Bridgeの応答を503と予想して失敗した。実応答は404であり、観測の期待値を訂正した。失敗receiptを保持し、製品の応答を書き換えて合格させていない。型検査・52件・反映・画面確認・再起動確認は各1回で成功した。

## 反映物と容量

配布の変更は `dist/server/server/coreLaunchProfile.js` と `scripts/start-server.mjs` の2件。実用Coreは437ファイル・282,492,025B、1,271B増。manifest SHA-256は `f4207ac893193c73606b4a8743cee8bfe117cd6884c978c8125180076b793b5e`。既存SDK/compiler/依存/Native PEを再利用し、Docker追加・既存データの移設は行っていない。

新規の永続データは、資料保存先が5,020 logical B / 17,248割当B・23entries、Inboxが995 logical B / 4,208割当B・3entries。これらは管理cache poolと区別する。最終の計測と各receiptは final-evidence.json、スクリプトは同じ作業フォルダにある。 画面/API証拠 · 再起動後の証拠

## 切戻しと未解決項目

Coreの所有プロセスとidleを確認して終了した後、反映前の退避 の旧2ファイル、manifest、runtime参照、承認receipt、`core-launch.json` を元へ戻す。旧readerは新しい任意項目を受け付けないため、起動JSONも一緒に戻す。元のmanifest `d741edcec0fae01b565d2402d12b248bdb20489ee99e6298944172295e0c309b` をrelease検証して通常起動する。資料データの削除は不要。今回、切戻し操作そのものは実施していない。

実Google Drive・Museの取得/書戻し・実Dotsからのレビュー、外出先回線・物理スマホは未検証。README成果のOwner受入/反映とS03画像の実モデル送信は承認待ちを維持する。常用受入16/28項目（57%）は変更せず、性能・実モデル一巡・2実repo/10完結Task/5作業日と利用者受入を継続する。

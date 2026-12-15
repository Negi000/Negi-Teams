# 🦐 ebi-team をスマホから使う（セットアップ手順）

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

## WindowsのNegi-Teams v3

Coreをループバックで起動し、スマホからは専用のTask3 HTTPS入口を使う。中継の「自宅PCのTask3を開く」から、処理中のTaskと各プロジェクトの直近の計画に移動できる。 [Task3の入口](negi-teams-v3/IMPLEMENTATION_REPORT.md#スマホから自宅pcで始めたtask3を開く) · [v3の構成とWindows起動定義](negi-teams-v3/IMPLEMENTATION_REPORT.md#windows起動時のcoreworkerスマホ用https入口の定義)

中継の「最近の受付」では、元のCoreで受付済みと確認できた依頼に「元の計画受付を開く」が表示される。計画案がまだできていない間も、その依頼の受付をTask3で確認できる。Task3 HTTPS入口のログイン画面が表示された場合は、入口のOwnerキーでログインすると同じ受付に戻る。

### PCの初回起動を準備する

この開発機では2026-11-07に承認済みの初回作成を完了した。`D:/NegiTeamsData/Core`・`setup`・`core-launch.json` が実用データで、初回作成コマンドを再適用しない。現在の入口は http://127.0.0.1:8787/setup。ログインキーは `D:/NegiTeamsData/Core/.env` の `EBI_AUTH_TOKEN` で、自分のPC上で確認する。キーはチャットや試験報告へ出さない。

本機の起動コマンドは次のとおり。使用中のCoreがある場合は先にその起動元で停止する。実用データ・認証・選択元は保持する。

```powershell
powershell.exe -NoProfile -File D:/NegiTeamsData/start-core.ps1
```

この起動スクリプトは配布物の434ファイルと本番依存のlockを照合してから、同じプロファイルを開く。本番依存は導入済みのものを共用し、アプリ・依存・Nativeコード一式を複製しない。`Core/runtime.json` が実行物と共用先の参照を持つ。本人確認用の既存パッケージ `E:/Negi-Teams/ebi-team/tools/negi-account-runtime`、実行用の `D:/NegiTeamsRuntime/task3-win-x64` と、参照する配布物・本番依存は実用Coreの利用中の依存であり、キャッシュとして削除しない。Coreの再起動後は `/codex-connection` の「保存済みアカウントで接続」を押して本人確認まで進める。完了後は「Taskの準備へ進む」から設定を確認する。

以下は未作成の別環境を準備する手順として保持する。

まだCoreの保存先がない場合は、配布版のフォルダで作成予定を確認できる。CoreとTask設定の親フォルダは既存のものを使い、指定する二つのフォルダとプロファイルJSONは新規のパスにする。既存のCodex接続先は参照だけで、認証を移動・コピーしない。

```powershell
$negiFirstRunArguments = @(
  '--state-root', 'D:/NegiTeamsData/Core',
  '--setup-root', 'D:/NegiTeamsData/setup',
  '--profile', 'D:/NegiTeamsData/core-launch.json',
  '--codex-connection-root', 'D:/NegiTeamsData/codex-connection'
)
npm run core:prepare -- @negiFirstRunArguments
```

通常は作成予定と `hash` を表示するだけ。内容を承認した後、同じ引数に `--apply` と表示されたハッシュを付けると、新規フォルダ、Core用のローカルログインキー、起動プロファイルを作る。既存のファイル・フォルダがある場合や、配布物・親フォルダの同一性が変わった場合は保留する。Windowsでは新規Core・Task設定フォルダを現在の利用者とSYSTEMに限定する。キーの値は標準出力へ返さず、`Core/.env` に保存する。途中で失敗した場合は選択先を保持し、作成状況を確認してから再開する。

```powershell
$negiPreviewHash = '確認して承認したhashをここへ入力'
npm run core:prepare -- @negiFirstRunArguments --apply $negiPreviewHash
npm start -- --profile 'D:/NegiTeamsData/core-launch.json'
```

既定の入口は `http://127.0.0.1:8787/login?returnTo=/setup`。PC上で `Core/.env` の `EBI_AUTH_TOKEN` を確認してログインし、「最初のプロジェクト」でリポジトリ・Vault・担当を登録する。キーをチャットへ貼り付ける必要はない。ポートは準備時の `--port` で指定できる。

この初期プロファイルはプロジェクト登録向け。Task3の実行にはプロジェクト・担当の登録、保存記録の準備、[索引方式での通常起動](negi-teams-indexed-startup.md)を続ける。作成コマンドはサーバーやモデルを自動起動しない。`EBI_AUTH_TOKEN` などの起動設定を環境から引き継いでいる場合は、設定名を示して保留する。 [実装とPC・スマホ幅の検証](negi-teams-v3/IMPLEMENTATION_REPORT.md#pcの初回起動を準備し親フォルダからも設定画面を開く)

### 同じプロファイルで保存記録の準備とTask3へ進む

2026-11-07に434ファイルの実用候補へ反映した。以下は本番依存を導入済みの配布版のコマンド。本機の共用依存を使う場合は、上記の `start-core.ps1 --phase storage-maintenance` / `start-core.ps1 --phase task3` を使う。既存のサーバーを停止してから、同じ起動プロファイルを指定する。保存済みJSON・ログインキー・Codex接続先は書き換えない。

```powershell
# 最初のプロジェクトを保存した後、保存記録を確認・登録する起動
npm start -- --profile 'D:/NegiTeamsData/core-launch.json' --phase storage-maintenance
```

ログインして `/storage` を開き、初回の保存先・会話・実行の登録をプレビューして、必要な登録を保存する。起動オプションだけでは保存記録の作成や復旧を行わない。

登録を確認したら `/codex-connection` で接続確認とTask用アカウントへの接続を行い、`/setup` の「担当モデル」で共通の「統括・計画」「実装」を順に選んでプレビュー・保存する。モデル一覧は選択済みの同じアカウントの確認結果を使う。保存記録が未準備・照合待ちの場合は担当変更を保留する。旧統括の起動は必要ない。Task3の「五設定」も表示された内容を確認して保存する。保存後は適用状態を確認し、メンテナンス用サーバーを停止して通常のTask3として起動する。 [初回設定の検証範囲](negi-teams-v3/IMPLEMENTATION_REPORT.md#初回の担当モデル設定を旧統括の起動から切り離す)

```powershell
npm start -- --profile 'D:/NegiTeamsData/core-launch.json' --phase task3

# スマホ用Coreにも同じ段階を指定できる
npm start -- --mobile-core http://127.0.0.1:8787 --profile 'D:/NegiTeamsData/core-launch.json' --phase task3
```

`--phase` は `--profile` のあるコマンドの末尾に一回指定する。両段階とも保存記録をindexed、担当を保存済み設定から選び、メンテナンス段階は実行を保留する。Task3段階でも登録・署名・担当モデル・接続などの通常の起動照合を通す。既存環境変数や選択した状態の `.env` に異なる起動設定があれば、設定名を示して保留する。`--phase` を付けない従来の起動はプロファイルの設定を使う。 [検証結果と範囲](negi-teams-v3/IMPLEMENTATION_REPORT.md#同じプロファイルで保存記録の準備とtask3へ進む)

Task3の通常起動後に `/setup` を更新し、「Task3の依頼画面を開けます」と表示されたら「新しいTaskへ」から依頼画面へ進む。旧統括の起動確認が保留でも、Task3の依頼経路は個別に判定する。未接続の場合は依頼の送信が保留になるので、同じCoreの `/codex-connection` で既存アカウントへの接続を確認する。 [PC・スマホ幅の導線試験](negi-teams-v3/IMPLEMENTATION_REPORT.md#初回設定からtask3の依頼画面へ進む)

### PCで既存の保存先を指定して起動する

本番依存を導入済みのWindows配布版のフォルダで、使用中の保存先を引数に指定できる。例のパスは、既存の保存先の絶対パスへ置き換える。

```powershell
npm start -- --state-root 'D:\NegiTeamsData\Core'
```

指定先にある `.env` と既定の `ebi-team.config.json` を読む。`.env` または明示した環境変数の `EBI_AUTH_TOKEN` が必要。ポートは `EBI_PORT`、既定は8787で、待受と内部の制御先は `127.0.0.1` に固定する。指定先が存在しない、相対パス、認証なし、不正なポートの場合は、待受とMCP定義の作成前に終了する。新しい保存先や認証情報を自動で作らない。

配布物を更新しても、同じ保存先を指定する。別のフォルダから `node 配布先/scripts/start-server.mjs --state-root 保存先` で起動した場合も、そのフォルダの `.env` と既定の設定ファイルは読まない。既定の作業フォルダは指定先の `workspace` に置く。`EBI_CONFIG_PATH` と `EBI_DEFAULT_CWD` を明示した場合は、その指定を使う。登録済みプロジェクトのリポジトリは各プロジェクトの設定に従う。

署名付きTaskやVaultを指定する `NEGI_SETUP_ROOT`、既存のCodex接続を指定する `NEGI_CODEX_CONNECTION_ROOT` などは、引き続き元の設定を使う。保存先の固定によって、それらのデータを移動・複製することはない。 [起動・再起動の検証](negi-teams-v3/IMPLEMENTATION_REPORT.md#pcの通常起動で既存の保存先を引数に固定する)

### Core・Task・Codexの保存先を一つの起動プロファイルにまとめる

配布版では `--profile` に、認証情報を含まないJSONの絶対パスを指定できる。毎回 `NEGI_SETUP_ROOT` や `NEGI_CODEX_CONNECTION_ROOT` を入力する代わりに、利用中の保存先をまとめる。以下のパスは例で、すべて既存のフォルダへ置き換える。プロファイルは配布物の外に置く。

```json
{
  "schema": "negi-core-launch/1",
  "stateRoot": "D:/NegiTeamsData/Core",
  "setupRoot": "D:/NegiTeamsData/setup",
  "codexConnectionRoot": "D:/NegiTeamsData/codex-connection"
}
```

```powershell
npm start -- --profile 'D:\NegiTeamsData\core-launch.json'
# スマホ用Coreも同じプロファイルを指定できる
npm start -- --mobile-core http://127.0.0.1:8787 --profile 'D:\NegiTeamsData\core-launch.json'
```

`stateRoot` の `.env` にある既存のCore認証を読み、`setupRoot` の署名付きプロジェクト設定を使い、指定したCodex接続画面を利用可能にする。既存のCodexログインを確認・接続する操作は従来どおり接続画面で行う。`codexConnectionRoot` は省略でき、その場合は元の環境設定に従う。PCでの既定作業先は `stateRoot/workspace`、スマホ用Coreの作業先は従来の規則を保持する。

既に索引方式へ移行済みの保存先では、必要に応じて `"storageMode": "indexed"` と `"versionedTasks": "saved-setup/1"` も明記できる。未指定なら元の環境設定を使う。プロファイルの指定自体は[索引への移行](negi-teams-indexed-startup.md)を実行しない。

プロファイルと既存の環境変数・選択先の `.env` が競合すると、待受やMCP定義の生成前に終了し、競合する設定名を表示する。`EBI_CONFIG_PATH`・`EBI_DEFAULT_CWD` などの既存の明示指定は引き続き使う。新規認証や保存先の作成、Codex認証のコピー、既存データの移設は行わない。フォルダが存在しない場合、リンク経由の参照、Codex接続先とCore・Task保存先の重複、未知のJSON項目、16KiBを超えるJSONは受け付けない。 [検証記録](negi-teams-v3/IMPLEMENTATION_REPORT.md#coretaskcodexの保存先を一つの起動プロファイルにまとめる)

### 起動プロファイルでFile Bridgeも指定する

File Bridgeも同じプロファイルへ任意の `fileBridgeRoot` と `fileBridgeSourceRoot` で指定できる。前者は準備済み資料の保存先、後者は必要な資料だけを置く入力フォルダで、あらかじめ別々の正規ローカルフォルダを用意する。実用Coreでは `D:/NegiTeamsData/FileBridge` と `D:/NegiTeamsData/FileBridgeInbox` を使用する。Core・Task設定・Codex接続先や相互に重なる指定は拒否する。既存プロファイルの他の項目と認証は保持する。

```json
"fileBridgeRoot": "D:/NegiTeamsData/FileBridge",
"fileBridgeSourceRoot": "D:/NegiTeamsData/FileBridgeInbox"
```

上の2行をJSONオブジェクトへ追加して通常起動すると、Task3ホームに「File Bridgeの資料」が表示される。保存先だけの指定では資料の閲覧に使える。ローカル/Mockの保存と実Driveへの送信承認は別操作。新しい項目に対応していない旧Coreへ戻す場合は起動JSONも退避版へ戻す。 [操作・実用Coreの検証・切戻し](ops/core-file-bridge-profile.md)

### Windows配布版の状態を別フォルダに置く

`npm start` とWindowsのスマホ用Coreは、既定で配布フォルダの隣の `<配布フォルダ名>.state` に状態を保存する。Dドライブなど別の保存先を使う場合は、Core起動時の環境変数 `NEGI_CORE_STATE_ROOT` にローカルの絶対パスを渡す。既存の親フォルダの直下に、新規または既存の状態フォルダを指定できる。次の例は親の `D:\NegiTeamsData` が存在する場合。

```powershell
$env:NEGI_CORE_STATE_ROOT = 'D:\NegiTeamsData\Core'
npm start
```

新規導入では状態フォルダに `.env` と `ebi-team.config.json` を配置できる。通常の `npm start` では、起動ディレクトリに同名の既存設定があれば優先する。`EBI_CONFIG_PATH` を明示した場合はその設定を読む。スマホ用Coreには同じ状態フォルダと従来の `EBI_AUTH_TOKEN` を指定する。既存の署名付きTaskやVaultは従来の `NEGI_SETUP_ROOT` などで指定する。

`NEGI_CORE_STATE_ROOT` と、Task3の登録・記録を含む `NEGI_SETUP_ROOT` は別の設定です。Windowsの成果反映と取り消しでは、作業ツリーとGitの管理フォルダが同じボリュームにある必要があります。Task3の記録が別ボリュームにある場合、削除したファイルと取り消しで取り除いた新規ファイルの実体は、リポジトリ側のGit管理フォルダに操作ID付きで退避します。計画依頼画面とTask3入口で退避先の構成を確認できます。既存の署名付きTaskを含むフォルダの移設は、元のパスを記録した証拠にも影響するため、[バックアップと復元](negi-teams-backup-archive.md) の手順を使ってください。

Windows起動時に使うCoreの定義では、`-Core` に `-StateRoot` を追加して、利用中の状態フォルダを固定できる。配布版のフォルダで以下を実行すると、無効状態の起動定義が出力される。

```powershell
$node = (Get-Command node.exe -CommandType Application).Source
./scripts/negi-mobile-windows-task.ps1 -NodeExe $node -CoreOrigin http://127.0.0.1:8787 -Core -StateRoot 'D:\NegiTeamsData\Core' |
  Out-File -LiteralPath 'D:\NegiTeamsData\mobile-core.xml' -Encoding Unicode -NoClobber
```

指定先は事前に用意する。起動時に指定先が見つからなければ、Coreは待受前に終了する。`.env` と既定の `ebi-team.config.json` は指定先から読む。Coreの環境変数や `EBI_CONFIG_PATH` で個別に上書きする設定は引き続き利用できる。タスクの登録と有効化は別の操作になる。

スマホ用Coreの既定の作業先は従来の起動方法に従う。明示した `EBI_DEFAULT_CWD` と登録済みプロジェクトの作業先も元の設定を使う。

旧版を配布フォルダ内の `.ebi-team` で使っていた場合、更新後の既定起動は旧状態を見つけると保留する。既存の状態を配布物の外に配置して、そのフォルダを `NEGI_CORE_STATE_ROOT` に明示する。移設前の状態と配布物は検証に使えるよう保管する。

### 通常Coreのサブスク接続を復帰する

通常Coreは再起動時に保存済みのサブスク選択元へ一度だけ接続し、本人確認後にTask準備へ進める。新しいログインやモデル/Task開始は行わない。接続失敗や選択情報の不整合は自動再送せず、接続画面で確認する。2026-11-08に実用Coreで手動接続なしの復帰とPC/スマホ幅の表示を確認した。 [接続復帰の範囲と結果](ops/subscription-startup-restore.md)

### Task3の成果を資料にする

Task3の成果画面で「成果をFile Bridgeへ」→対象ファイルと調査内容を選択→「資料の内容を確認」→「この成果を資料として保存」→「保存済み資料を開く」と進む。Inboxへ手動コピーせず、照合済みの成果だけを出典付きのLocal/Mock資料として保存できる。元Taskの受入/反映や実Drive送信は別操作。同内容の再保存は重複しない。 [操作・検証・制約](ops/task3-file-bridge.md)

### スマホからMuse回答を記録する

File Bridgeの資料タスクでは、Muse回答のJSONを「タスクに保存」し、「保存した回答」で所見・根拠・未解決項目を確認できる。同じ回答の再送は重複しない。回答は表示中の資料の版に固定され、版やタスクが一致しなければ保存しない。これは手動取り込みの記録であり、Muse本人の作成や実Driveからの取得を証明するものではない。2026-11-08にスマホgatewayの保存経路を修正済み。 [検証範囲・切戻し](ops/mobile-muse-result.md)

### Windows自動起動用の資格情報を保存する

Task3のHTTPS入口とWorkerをタスクスケジューラから起動する場合は、登録に使うWindowsユーザーで資格情報を保存する。保存先には他のユーザーが書き込めないローカルフォルダを使う。入力欄では既存のCoreトークンと、入口のOwnerキーまたはWorkerキーを順に入力する。入力はマスクされ、ファイルはそのWindowsユーザーのDPAPIで暗号化される。

```powershell
$coreOrigin = 'http://127.0.0.1:8787'
$taskUiOrigin = 'https://tasks.example'
$credentialFile = 'D:\NegiTeamsData\mobile-task-ui.dpapi'
./scripts/negi-mobile-windows-task.ps1 -SaveCredentials task-ui -CoreOrigin $coreOrigin -CredentialOrigin $taskUiOrigin -CredentialFile $credentialFile
```

`$taskUiOrigin` はスマホで使う実際のHTTPSオリジンに置き換える。Workerには `-SaveCredentials worker`、中継のオリジン、Worker専用の保存先を指定する。作成済みのファイルを上書きできないため、キーの更新時は新しいファイルを作成して起動定義を更新する。別のWindowsユーザーで起動する場合は、そのユーザーで作り直す。

HTTPS入口のXMLは、配布フォルダで次のように生成する。`$certificatePem` と `$privateKeyPem` は用意した証明書と秘密鍵の絶対パス。WorkerのXMLを作るときも、`-RelayOrigin` とあわせてWorker用の `-CredentialFile` を渡す。XMLに入るのは資格情報ファイルのパスだけで、タスクは無効状態で出力される。

```powershell
$node = (Get-Command node.exe -CommandType Application).Source
./scripts/negi-mobile-windows-task.ps1 -NodeExe $node -CoreOrigin $coreOrigin -TaskUiOrigin $taskUiOrigin `
  -ListenPort 8792 -CertificatePath $certificatePem -PrivateKeyPath $privateKeyPem -CredentialFile $credentialFile |
  Out-File -LiteralPath 'D:\NegiTeamsData\mobile-task-ui.xml' -Encoding Unicode -NoClobber
```

### 自宅PCでHTTPS入口を事前確認する

CoreとTask3 HTTPS入口を起動したあと、入口の `NEGI_MOBILE_TASK_UI_OWNER_KEY` を設定したPCのシェルで次を実行する。`HTTPS_ORIGIN` はスマホに設定する正確なオリジンで、接続は指定したループバックのポートに対して行う。

```powershell
node --import tsx scripts/negi-mobile-queue.ts task-ui-check 127.0.0.1 8792 HTTPS_ORIGIN
```

Windows配布版で暗号化ファイルを使う場合は、同じWindowsユーザーで次を実行する。

```powershell
node dist/server/server/mobileQueueCli.js task-ui-check 127.0.0.1 8792 $taskUiOrigin --credentials-file $credentialFile
```

ローカル試験用のCAを使う場合は、HTTPSオリジンの直後にCAのPEMファイルの絶対パスを指定する。`TASK_UI_LOCAL_VERIFIED` が出れば、証明書と名前、入口のログイン、Coreの計画一覧への認証付き接続をPCで確認できた。失敗した場合はJSONの `stage` と `reason` を読む。`gateway` は待受や証明書、`owner_login` は入口の認証、`core_planning` はCoreの起動・認証・計画設定の確認先。入口で一時セッションを1件使うので、導入時や障害の切り分けに使う。

既存のTailscaleを接続経路に選ぶ場合は、対象スマホに限定するアクセスルールと証明書の運用を確認したうえで、ServeのTCP転送をHTTPS入口のポートだけに向ける構成を使える。TLSの終端はNegi-Teamsの入口で行い、ブラウザが開く名前を証明書に含める。Tailscaleで公開CAの証明書を取得すると端末の完全修飾名は証明書の公開ログに記録される。PCでの確認後、実際のスマホで自宅Wi-Fiを切り、接続・ログイン・Task詳細の表示を確認する。 [ServeのTCP転送](https://tailscale.com/docs/reference/tailscale-cli/serve#use-a-tcp-forwarder) · [証明書と公開ログ](https://tailscale.com/docs/how-to/set-up-https-certificates)

### Task3詳細で待機理由と経過時間を確認する

Task3詳細では、別のTaskの実行中、別の結果の処理中、Codex接続待ち、保存状態の確認待ちを区別する。別Taskや結果処理を待っている間は、表示を開いておくと状態を更新する。Codex接続の設定が必要な場合は自宅PCで確認する。

「確認済みの経過時間」は、Coreが現在の実行または結果処理を受け付けてから、最後に状態を確認した時点までの時間。切断時は「最後に確認した経過時間」と表示する。完了や再起動後に処理を確認できない場合は、経過時間を表示しない。

### 中断した反映や取り消しを復旧する

Task3詳細の「反映と取り消しの履歴」で保留中の操作を確認し、「反映の復旧内容を確認」または「取り消しの復旧内容を確認」を選びます。記録済みの結果と今回の操作を確認したら、確認欄にチェックし、画面に表示された保存または保護解放を実行します。復旧中に通信が途切れた場合は「状態を更新」で保存結果を照合します。

自宅PCに署名付きの終了証拠がそろっていれば、Codexが未接続でも確認できます。復旧が保留された場合は、表示された内容を保持し、自宅PCの保存状態を確認します。

## Macの既存Ebi-Team

外出先（自宅の Wi-Fi の外でも）スマホから ebi-team の Web UI を開いて、エビの様子を見たり操作したりできるようにする手順です。**インフラの知識は不要**。指示どおり順にやれば動きます。

## この方式の考え方（安心のために一言だけ）

ebi-team の画面は `claude` を丸ごと操作できる強力な画面です。だから「インターネットに直接は絶対に公開しない」のが鉄則です。この手順では **2 重の鍵**で守ります。

1. **Tailscale**（テールスケール）＝「自分のデバイスだけが入れる専用の細い道」を作るアプリ。Mac とスマホを同じ“身内ネットワーク”に入れます。他人は物理的に到達できません。
2. **アクセストークン**＝ ebi-team 自身のパスワード。上の道に入れた身内でも、トークンを知らなければ画面は開けません。

この 2 つが揃うので安全です。以下、① Mac 側 → ② スマホ側 の順に進めます。

---

## ① Mac 側の準備

### 1-1. Tailscale を入れる

1. https://tailscale.com/download/mac を開き、Tailscale アプリをダウンロードして入れる（App Store 版でも可）。
2. 起動して **Log in**。Google などのアカウントでログインします（**スマホでも同じアカウントを使う**のがポイント。これで同じ身内ネットワークになります）。
3. メニューバーに Tailscale アイコンが出れば OK。アイコンをクリックすると、この Mac の名前（例: `mac-mini`）と IP（`100.x.y.z`）が確認できます。**この Mac の名前をメモ**しておいてください（あとでスマホから使います）。

### 1-2. アクセストークンを決める

ターミナルで次を実行すると、ランダムで十分に強いトークンが 1 個出ます。

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

出てきた 64 文字の文字列をコピーしてメモしておきます（例: `3f9a...c1`）。**これがスマホで入力するパスワードになります。**

### 1-3. ebi-team を「トークンあり・Tailscale 経由で待受」で起動する

まずビルド（初回や更新後のみ）:

```bash
npm run build
```

設定は **リポジトリルートの `.env` ファイル**に書きます。まず雛形をコピー:

```bash
cp .env.sample .env
```

`.env` をエディタで開き、次の 2 つの行のコメント（先頭の `#`）を外して値を入れます。

- `EBI_AUTH_TOKEN` … さっき決めたトークン
- `EBI_HOST` … `0.0.0.0`（全 IF 公開）。外部からアクセスできるようにします。

```dotenv
EBI_AUTH_TOKEN=ここにさっきのトークン
EBI_HOST=0.0.0.0
```

あとは起動するだけ:

```bash
npm start
```

> **環境変数を直接付けても動きます。** `.env` を使わず
> `EBI_AUTH_TOKEN=... EBI_HOST=0.0.0.0 npm start` のように一行で渡してもOKです
> （その場合、直接指定した値が `.env` より優先されます）。

> **なぜ `EBI_HOST` に `0.0.0.0` を入れるの？**
> `0.0.0.0` にすると外部（Tailscale・LAN）からもアクセスできるようになりますが、トークンがない相手はアクセスをはじかれるので安全です。逆に Tailscale の IP（`100.x.y.z`）など特定 IP 単独を指定すると、ローカル（`127.0.0.1`）が閉じてしまい、master のエビが制御に使っている ebi-control MCP が接続できなくなります。実際にこれで事故が起きたことがあるため、`EBI_HOST` には必ず `0.0.0.0` を使ってください。

起動ログに次の 1 行が出ていれば、トークン認証が効いています:

```
[ebi-team] 認証: EBI_AUTH_TOKEN 設定あり（非 loopback はトークン必須・/login で入力）
```

もし `EBI_AUTH_TOKEN 未設定のまま非 loopback に bind` という**警告**が出ていたら、トークンを付け忘れています。外部からのアクセスは全部はじかれる（安全側）ので害はありませんが、スマホから入れません。付け直してください。

> Mac 上のブラウザからは今までどおり `http://localhost:8787`（トークン不要）で開けます。ローカルの使い勝手は変わりません。

---

## ② スマホ側の準備（iPhone / Android 共通）

### 2-1. Tailscale アプリを入れる

1. App Store / Google Play で **Tailscale** を入れる。
2. 起動して **Mac と同じアカウント**でログイン。
3. 接続を ON にする（トグル / VPN の許可を求められたら許可）。これで Mac と同じ身内ネットワークに入りました。

### 2-2. ブラウザで開く

Safari / Chrome で次のアドレスを開きます（`<Mac名>` は 1-1 でメモした Mac の名前）:

```
http://<Mac名>:8787
```

例: `http://mac-mini:8787`

> 名前でうまく開けないときは、Tailscale の IP でも開けます: `http://100.x.y.z:8787`

### 2-3. トークンを入力

ログイン画面が出るので、**1-2 で決めたトークン**を貼り付けて「ログイン」。
一度入れれば端末に記憶される（Cookie）ので、次回からは入力不要でそのまま画面が出ます。

これで完了です。エビ一覧が見え、ペインをタップすれば入力もできます。

### スマホでの操作のコツ

- 右上の **☰** ボタンで registry（エビ一覧）の開閉。エビを選ぶと自動で閉じてメイン画面に戻ります。
- 画面下の **入力補助バー**（Esc / Tab / ↑↓←→ / Ctrl / ^C）で、スマホのキーボードに無いキーを送れます。
  - **Ctrl** を押すと光り、その直後に押した 1 文字が Ctrl 付きになります（例: Ctrl → `c` で Ctrl+C）。^C ボタンは Ctrl+C の直接送信です。
- ペインをタップするとソフトキーボードが出ます。

---

## トラブルシュート（つながらない時の確認）

順番にチェックしてください。

1. **スマホの Tailscale が ON になっているか。** 一番よくある原因です。アプリを開いて接続中か確認。
2. **Mac と同じアカウントで Tailscale にログインしているか。** 別アカウントだと同じ身内ネットワークに入れません。
3. **Mac 側で `npm start` が動いているか。** ターミナルを閉じると止まります。起動ログが出たままか確認。
4. **アドレスは合っているか。** `http://<Mac名>:8787`。`https` ではなく `http`、ポート `8787`。名前でダメなら `http://100.x.y.z:8787`（Tailscale の IP）を試す。
5. **ログイン画面は出るがトークンで弾かれる。** 1-2 でコピーしたトークンと、起動時に `EBI_AUTH_TOKEN=` に渡した値が一致しているか確認（前後の空白やコピー漏れに注意）。
6. **「試行回数が多すぎます」と出た。** 短時間に何度も失敗すると一時的にブロックされます。1 分ほど待って再試行してください。
7. **画面は開くが真っ黒／エビが出ない。** WebSocket 接続の問題の可能性。ページを再読み込み。それでもダメなら Mac 側のターミナルのログにエラーが出ていないか確認。
8. **Mac を再起動した後。** Tailscale と `npm start` を起動し直す必要があります（自動では立ち上がりません）。

---

## 補足（技術メモ）

- 通信は Tailscale（WireGuard）で暗号化されるため、平文 `http` でも経路上は保護されます。ブラウザの「保護されていない通信」警告が気になる場合は、将来 `tailscale cert` / `tailscale serve` で TLS を付けられます（任意・Phase2）。
- トークンは母艦ローカル（`localhost` / `127.0.0.1`）からのアクセスには要求されません。エビ同士の内部連携（MCP 制御）や Mac 上のローカル利用はこれまでどおり無認証で動きます。
- `EBI_AUTH_TOKEN` を設定しないまま外向き（非 loopback）に bind した場合、外部アクセスは**すべて拒否**されます（事故防止の安全側デフォルト）。
- 使うポートを変えたいときは `EBI_PORT=別番号` を付けて起動し、スマホのアドレスもそのポートに合わせます。

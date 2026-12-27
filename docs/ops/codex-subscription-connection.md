# Codexのサブスク接続

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。通常Coreは、HTTP待受開始後に保存済みの選択元へ一度だけ接続し、本人確認まで自動復帰する。既存home/authority/選択元の作成・上書きや、ログイン・モデル/Task開始には進まない。不整合・失敗は自動再送せず保留する。実用Coreの通常再起動で、手動接続0件・ready・8モデル・元の認証/実Task/資料の保持を確認した。単体の接続コンソールは以下の明示操作を維持する。 [通常Coreの操作・検証・切戻し](subscription-startup-restore.md)

この開発機で、公式Codex CLIのChatGPTログインと短い応答を確認する入口。
通常のTask/scheduler/Reviewとは別の、明示操作による接続確認である。
APIキーの発行・課金設定は不要。公式の[Authentication](https://learn.chatgpt.com/docs/auth)と[App Server認証](https://learn.chatgpt.com/docs/app-server#auth-endpoints)の管理ログインを利用する。

## 起動

```powershell
cd E:\Negi-Teams\ebi-team
npm run codex:connect
```

表示されたローカルURLを開く。待受は127.0.0.1の空きポート。
`NEGI_CONNECT_PORT` で固定できる。既に利用中のポートは奪わない。
CLIがPATHにない場合は `NEGI_CODEX_EXECUTABLE` に公式の実行ファイルの絶対パスを指定する。
`NEGI_CODEX_CONNECTION_ROOT` の既定は `D:\NegiTeamsData\codex-connection`。
専用領域を初回に作成し、現在のWindowsユーザーとSYSTEMのアクセスに絞る。既存の別データ領域を無条件で採用しない。

保存済みのログインがある場合は「保存済みアカウントで接続」を1回押す。接続状態の取得からTask用の本人確認まで、既存の同じ認証元で進める。Coreの再起動後もこの操作を使える。新しいログイン、モデルへの依頼、Task開始は行わない。認証がない場合・別の認証方式・処理中・結果不明の場合は、表示された状態を確認する。接続失敗を自動再送しない。

初回ログインが必要な場合:

1. 「ChatGPTでログイン」を押してOpenAIの画面を開く。
2. サブスクを利用するアカウントでログインする。アプリは最大15分待機し、完了後は接続状態を確認する。
3. 取得したモデルを選び「応答をテスト」を押す。一回の短文推論で利用枠を使用する。
4. 結果不明の応答を自動再送しない。画面表示・状態のポーリングは追加推論しない。
5. 「Task用のアカウントへ接続」を押す。公式CLIで認証の更新を済ませて終了した後、
   固定の本人確認用runtimeが同じhomeを読み取り、backend本人確認と署名付き終了を行う。
   元の認証pinを再検証してからTask用の選択元を保存する。この操作では推論しない。

この接続成功の表示はアカウントの選択元を確認した状態で、Task開始や成果の受入を意味しない。通常Coreでは「Taskの準備へ進む」からプロジェクト設定へ進む。Task3の準備済み設定がある場合、そこから依頼画面を開ける。単体の接続コンソールにはCoreの設定画面へのボタンを表示しない。
単体の接続コンソールを再起動した場合は「保存済みアカウントで接続」で元の選択元を再確認する。通常Coreは起動時に一度復帰し、状態確認のGETでは再送しない。通常は保存済みのログインを使う。
アカウントが変わった場合は既存の選択を上書きせず停止する。
Task実行中・結果不明・認証元を使用中の場合は、再接続・認証更新・選択切替を保留する。Taskの通常dispatchは、元の選択元を終了処理と署名付き結果の公開まで保持する。

このコンソールは、既存Negi-Teamsの `ebi_auth` Cookieを上書きしない専用のCookie名を使う。
再起動に伴うCookieの更新はローカルの接続画面で行う。認証情報の入力画面はOpenAIが提供する。
接続を終了しても、保存したChatGPT認証を勝手にlogoutしない。

## 通常のNegi-Teamsへ組み込む場合

認証済みの通常ホストで `NEGI_CODEX_CONNECTION_ROOT` を上記Dの専用領域に設定する。
`/setup` の「Codexのサブスク接続」「開発進捗」から開ける。Viteの開発用proxyにも経路を追加した。

Windows配布版で既に導入した本人確認用ランタイムを共用するには、Coreの起動環境に `NEGI_ACCOUNT_RUNTIME_ROOT` を指定する。値は既存の `manifest.json`、`bin/negi-account-host.exe`、`provenance/` があるローカルの絶対ディレクトリ。未指定なら従来のアプリ配下 `tools/negi-account-runtime` を使う。指定先のマニフェスト、実行ファイルと来歴は従来の固定値で照合し、指定先が不正・欠損・別名の場合は接続を保留する。認証・参照鍵・作業リポジトリ・Vaultとディレクトリを分け、約262 MiBの本人確認用実行ファイル1本を版間で共用する。
接続に失敗しても、任意のコマンド・path・endpoint・APIキー・promptをHTTPから指定する入口を作らない。
接続確認からTask実行を開始したり、既存の未知結果を完了扱いにしたりしない。

## データと容量

- 公式CLIが専用 `home` で認証を保存・更新する。ホスト側はauth.jsonの内容を読まない。
- 元のファイルの同一性を確かめる処理は認証ファイルを内部でhash化するが、tokenの解析・ログ保存・コピーは行わない。
- Task用の参照は `D:\NegiTeamsData\codex-connection\selection.json`、新規の参照用鍵は
  `D:\NegiTeamsData\account-reference` に保存する。既存の鍵・設定は採用/上書きしない。
  新規の鍵の領域は現在のWindowsユーザーとSYSTEMのアクセスに絞る。
- 現在のCodexのhome/config/MCP/historyは複製・移動しない。モデル子にはアプリの認証キーや管理設定を継承しない。
- テストcwdと一時領域も同じD配下で再利用する。版ごとにhome/source/compiler/cacheを複製しない。
- rawのOAuth URL・backendのエラー・アカウントID・メール・tokenをログへ保存しない。結果にはモデル、成否、日時、所要時間だけを記録する。
- この接続はnativeのTask attestationや通常Taskの権限分離の証明ではない。固定テストではread-onlyの一時threadと制限した機能設定を使い、tool実行を観測した結果を成功に数えない。

2026-11-05に、ChatGPT Pro・8モデル取得・gpt-6.1-solの実応答を確認した。最初の設定差分は修正し、失敗記録は残している。

2026-11-07に、このPCのWindows標準PowerShellが更新され、本人確認用のJobを起動する前に固定SHA-256との不一致で止まることを再現した。実ファイルのバージョンは `10.0.26100.9949`。Microsoft WindowsのAuthenticode署名、TrustedInstaller所有、リパース属性なしを確認し、ホストとWindows Jobの実行時検証が同じ固定ハッシュを使うよう修正した。現行ソースで既存のChatGPTアカウントを再選択し、8モデルが返ることを確認した。既存選択ファイルのSHA-256は一致した。 Windowsファイルの照合

## 公式CLIの更新確認

Node 24で信頼済みの公式実行ファイルを指定する。Windowsの例を示す。実際のインストール先に合わせる。シェル経由のラッパーやリンクを避けて本体を指定する。

```powershell
npm run cli:check -- codex "D:\Tools\stable\codex.exe"
npm run cli:check -- codex "D:\Tools\stable\codex.exe" "D:\Tools\next\codex.exe"
npm run cli:check -- claude "D:\Tools\claude.exe"
npm run cli:check -- gemini "D:\Tools\gemini.exe"
```

単体ではCodexは初期通信まで、Claude CodeとGemini CLIは版のみ確認する。診断は一時ホームを使い、ログイン、モデル送信、設定変更を要求しない。2本指定時は更新候補を採用できれば終了コード0、基準版を維持した場合や検査失敗は1。実行ファイルの差し替えは行わない。Windowsでnpmの.cmdだけがある場合、この診断の対象外。

接続画面でも選択する場合はCoreまたは接続コンソールの起動前に次を設定する。

```powershell
$env:NEGI_CODEX_EXECUTABLE = "D:\Tools\stable\codex.exe"
$env:NEGI_CODEX_CANDIDATE = "D:\Tools\next\codex.exe"
```

候補だけの設定は不可。両方の実行ファイルは管理者が管理し、試験中や接続中に上書きしない。初回接続時に基準版と候補を検査し、選択した版と理由を接続画面に表示する。基準版へ戻すには処理の終了を確認し、候補の環境変数を解除して再起動する。候補未設定なら従来どおり単一のCLIを使用する。T3の計画担当と実行担当の設定には影響しない。[移行条件](../negi/OFFICIAL-CLI.md)

## 最新安定版の管理

Node 24とnpmのある管理用環境で、案件やTeamsの認証領域から独立した専用フォルダを使う。所有者以外が書き換えられる共有フォルダは使わない。

```powershell
npm run cli:update -- D:\Tools\NegiCli
npm run cli:update -- D:\Tools\NegiCli codex --watch
```

1行目は3社を1回確認し、2行目はCodexだけを起動時と以後24時間ごとに確認する。3社とも定期確認する場合は2行目の `codex` を省く。常駐はプロセスが動いている間だけ有効。管理フォルダごとに更新プロセスを1本にする。OSの自動起動設定や既存のグローバルCLIには変更を加えない。

公式npmレジストリの `latest` を問い合わせ、安定版だけを版別フォルダに導入する。パッケージのライフサイクルスクリプトは実行しない。Claudeは対応OSの公式バイナリ、Geminiは公式JSをNodeで起動する。CodexはさらにApp Serverの初期通信と終了を検査する。版の巻き戻し、メジャー変更、取得や検査の失敗時には選択ファイルを更新しない。旧版やnpmキャッシュは自動削除しない。

接続サービスを管理版に切り替える場合は `NEGI_CODEX_EXECUTABLE` と `NEGI_CODEX_CANDIDATE` を解除し、`NEGI_CLI_UPDATE_ROOT` に上記の専用フォルダを設定してCoreまたは接続コンソールを起動する。起動時に `codex.version` を読み、初回接続時に版と初期通信を再検査する。利用中の接続は切り替えない。ClaudeとGeminiは取得・版検査まで。正式なT3実行担当やユーザーの通常のCLIは差し替えない。

### 通常起動でも同じ管理フォルダを使う

Core の起動プロファイルで `codexConnectionRoot` を使っている場合、同じ JSON に任意の `"cliUpdateRoot": "D:/NegiCli"` を追加できる。上の更新手順を実施した、管理者だけが書き込める専用フォルダの絶対パスを指定する。バージョン別のサブフォルダや exe のパスは指定しない。Core、Task、接続データ、File Bridge と重複する場所は使えない。起動プロファイルも同じく書き込みを制限する。

この設定は起動時に `NEGI_CLI_UPDATE_ROOT` として適用する。異なる環境変数の指定や明示的な実行ファイル指定との併用は起動前に拒否する。管理版の読み込みに失敗した場合、PATH や Store 同梱版に切り替えず、接続画面で確認箇所を案内する。更新の取得は別途上の管理コマンドで行い、次回起動時に反映する。旧版のCoreに戻すときは、旧版が認識しない `cliUpdateRoot` を起動プロファイルから外す。

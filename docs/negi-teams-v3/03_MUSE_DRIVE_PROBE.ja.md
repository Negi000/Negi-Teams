---
id: NEGI-TEAMS-MUSE-DRIVE-PROBE
created: 2026-11-06
status: not-executed
---
# Muse × Google Drive 実機疎通試験計画

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

## 目的

「Museのスマホアプリでは自宅PCのローカル解析ファイルを直接読めない」という実際の支障を解消する。**Google Driveを通せばMuseがファイルを確実に読める**と決めつけず、最短の小規模試験で可否を判定する。

## 試験環境

- Museはユーザーが今使っているスマホアプリの**同一アカウント**。
- Google Driveは専用の`Negi-Teams-Exchange/Connectivity-Test/`フォルダ。個人Drive全体への権限は与えない。
- PC Workerはテスト用に無害なテキストとJSONだけ生成する。ゲームクライアント本体・DLL・認証情報は使用しない。
- テスト結果は`not-tested / passed / failed / partial / blocked`で記録し、スクリーンショットと実際のエラー内容を保存。

## Desktop OAuthクライアントを用意する場合

2026-11-08の本人操作可能との連絡後、保存済みクライアントを再利用し、待受を15分にして内蔵ブラウザで認可画面を再表示した。最後に確認したGoogle画面は「このアプリは Google で確認されていません」で「続行」が表示された状態。認可完了を確認できないまま待受が終了し、処理は `File Bridge: Drive authorization unavailable`、終了コード1。`PRIVATE_EXCHANGE_VERIFIED` は引き続き未取得。終了後の再認証、クラウド設定変更、フォルダ作成、資料転送、自動継続の再開は0件。残る本人操作は、有効な認可待受中の警告確認と「続行」、続く `drive.file` の認可。既存設定の再作成は不要。15分待受の記録

2026-11-08の更新。Codex内蔵ブラウザでは既存プロジェクトの現在URLと画面を取得でき、従来のWindowsネイティブComputer UseのURL確認エラーは発生しなかった。本人確認後、OAuth構成、テストユーザー1名、`drive.file`のみのデータアクセス、Desktop OAuthクライアント `Negi-Teams Drive Probe Desktop` を保存した。ダウンロードは完了を確認できず再試行せず、表示中の認証項目をローカルのDesktop JSONへ保存した。保存先は `D:/NegiTeamsData/file-bridge-drive-probe-credentials/client.json`、Windows ACLは現在のユーザーのみ。秘密の本文は出力せず、既存の `readDriveDesktopClient` による読込・対象クライアント一致を確認した。

同日、既存 `drive-create-exchange` の認可画面を内蔵ブラウザで開き、本人にアカウント選択とアクセス許可を依頼した。認可完了は確認できず、既定5分の待受が終わる時点でCLIは `File Bridge: Drive authorization unavailable` を返した。`PRIVATE_EXCHANGE_VERIFIED` は未取得で、今回のフォルダ作成・資料転送は0件。再認証は実行せず停止し、作成済みクライアント一覧を表示して終了した。課金有効化、アプリ公開、自動継続の再開はしていない。次回は本人が認可画面を操作できる状態で、保存済みクライアントを使う残工程のみを行う。以下の11月6日・7日の未設定記録は過去の経過として保持する。今回の記録

Google Cloud側の設定を承認した後、試験専用プロジェクトでGoogle Drive APIを有効にする。Google Auth Platformでアプリ名と連絡先を設定し、テストユーザーにMuseで使うGoogleアカウントを指定する。データアクセスは `https://www.googleapis.com/auth/drive.file` に絞り、クライアントの種類は **Desktop app** を選ぶ。作成したJSONはリポジトリ外のアクセスを制限したローカルフォルダへ保存し、CLIにはファイルパスを指定する。所有者限定フォルダの作成、合成資料の転送、Museに渡す操作はそれぞれ別に記録する。 [Google DriveのDesktop OAuth手順](https://developers.google.com/workspace/drive/api/quickstart/nodejs) · [Drive APIの権限範囲](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

2026-11-06の状況。Ownerは所有者限定フォルダ1件の作成と検証専用Desktop OAuthの設定を承認済み。専用プロジェクト `Negi-Teams Drive Probe` を作成し、Google Drive APIの有効化を確認した。Google Auth Platformで未保存だった構成フォームは、タブを開き直すと「アプリ情報」に戻った。アプリ名を入力し、タブを次の操作用に残した。Ownerがサポートメール、対象、連絡先を入力し、ポリシーを確認して構成を作成した後に、テストユーザー、`drive.file` とDesktop OAuthクライアントを設定して、所有者限定フォルダを作成する。資料転送は、作成したフォルダのIDと転送対象を確認してから承認を受ける。 [専用プロジェクトの構成フォーム](https://console.cloud.google.com/auth/overview/create?project=corded-elevator-513905-q5) · [Googleのポリシー](https://developers.google.com/terms/api-services-user-data-policy?hl=ja)

2026-11-07に対象プロジェクトを開き直し、「プロジェクト構成」のアプリ情報が手順1/4で、サポートメールの選択待ちであることを確認した。アプリ名を入力し、Ownerが続けられるように画面を残した。同日、File Bridge・模擬Drive・Desktop OAuth・Dotsの回帰35件が通過した。 [構成フォーム](https://console.cloud.google.com/auth/overview/create?project=corded-elevator-513905-q5) · ローカル回帰試験

同日の継続で検証専用設定の承認を再確認したが、ブラウザーの現在URLを安全に判定できず、Computer Useの安全確認で停止した。この操作によるGoogle側の設定変更はない。Desktop OAuthクライアントは未作成。Ownerが構成フォームのサポートメール、対象、連絡先、ポリシーを確認して保存する工程が残る。課金の有効化とアプリ公開は承認範囲に含めない。

所有者限定フォルダの作成コマンドが `PRIVATE_EXCHANGE_VERIFIED` を返した後は、同じFile Bridge保存先を使う自宅PCでタスクの「Google Driveの送信範囲を確認」を開く。照合した専用フォルダIDと所有者の権限IDが初期入力される。既に専用フォルダを作成していて保存済み宛先が表示されない場合は、同じDesktop OAuthクライアントと同じアカウントで作成コマンドを再実行すると、予約済みのフォルダを再照合できる。タスクごとに資料、宛先、承認用SHA-256を確認し、送信前にDriveの権限を照合する。 [操作と検証](IMPLEMENTATION_REPORT.md#所有者限定のdrive宛先を新しいタスクで再利用する)

2026-11-07の接続済みGoogle Driveでの読取確認。My Driveルートの権限メタデータには所有者1件が表示されたが、アカウント名・メール・権限IDは取得できず、Museと同じアカウントとは確認できなかった。フォルダを対象にした `Negi-Teams` の検索結果は0件だった。コネクタのフォルダ作成機能は利用可能だが、Negi-Teams専用Desktop OAuthの設定を取得する機能はなく、今回は作成・共有・転送を行っていない。この結果をローカルの `PRIVATE_EXCHANGE_VERIFIED` やMuse接続の合格には数えない。Cloud設定と所有者限定フォルダの既存承認は維持する。

2026-11-08。承認済み設定の継続に向けてChromeの現在画面を確認しようとしたが、Computer UseがブラウザURLを十分な確度で特定できず、自動安全確認で停止した。アプリ一覧の読取以外の画面操作とGoogle設定変更は0件。OAuth構成の完了は今回確認できていない。別手段で画面操作を再試行せず、ローカル開発を継続した。

## 試験ケース（順序と合格基準）

| ID | 試験 | 合格基準 | 失敗時の代替 |
|---|---|---|---|
| M-01 | Museの設定にGoogle Drive/Google Workspace/Custom Connectorがあるか | 接続可能な操作がアカウント上で実際に表示される | Webブラウザから共有URLを読む方式へ |
| M-02 | Museから指定Driveフォルダを検索できるか | ファイル名・サイズ・更新日時を識別 | 依頼文に固定リンクを含める |
| M-03 | `instructions.md`を読む | 文中のランダム検証文字列を正確に返せる | Google Docsへテキスト化して再試験 |
| M-04 | `sample.json`を読む | JSONの値を抽出できる | Markdown/Google Docs表現に変換 |
| M-05 | 非公開フォルダへのアクセス | 許可したユーザー以外から取得不可、Museが認証済みで取得可 | 権限設定・接続方式を再検討 |
| M-06 | Museが用意済みの`outputs/muse/report.json`を更新できるか | 同じDriveファイルIDへの更新を確認し、File Bridgeが元のTaskへ回答を取り込める | Museの回答を1回だけ貼り付けて取り込む |
| M-07 | 新規タスクを自動で受信して開始できるか | 人間がMuseチャットで再依頼せず1件開始 | MuseへタスクIDを一度送る半自動方式 |
| M-08 | タスクIDと証拠の紐づけ | 出力にタスクID・入力SHA・未解決項目を含む | 取込み時に未確認を明記して追記 |
| M-09 | `synthetic.png`を開く | 承認済みのDrive上の合成PNGをMuseが開き、画像中にだけ置いた検証値を返す | Museで使う接続の画像対応を確認する |

M-03の合格でMuseへテキスト資料を渡せる。M-06の合格で、利用者が回収を指示すれば回答を貼り付けずに取り込める。M-07の合格で無人の新規依頼開始が可能になる。

M-09はM-03・M-04のテキスト試験後に別途行う。転送承認に合成PNGのファイル名とSHA-256を含め、Museの回答とDriveから取得した操作記録を照合する。File Bridgeのローカル表示と模擬Driveへの転送は検証済み。 [PNGのローカル試験](IMPLEMENTATION_REPORT.md#png資料の保存とスマホプレビュー)

## Museへ一度だけ送る試験メッセージ（試験実施時）

> Google Drive（または現在利用可能なコネクター）で、私が共有したフォルダの `instructions.md` と `inputs/sample.json` を開いてください。依頼書の `instructions_probe` とJSONの `probe_id` をそれぞれ正確に報告してください。アクセスできない場合は、どの操作で何が失敗したかを教えてください。ファイルを新しく公開共有しないでください。

`sample` で新しい試験フォルダを生成し、承認後に転送したら、File Bridge詳細の「Museに渡す依頼文」を使う。依頼文は回答のJSON形式と資料名を含み、検証値は各資料に置く。実機で返ったJSONを同じタスクに貼り付けると、M-03とM-04の値が個別に表示される。照合結果と併せて、実際にMuseがDriveから取得した操作の証拠を残して判定する。

PCのCLIから実施する場合、`drive-publish-plan` が `DRIVE_VERIFIED` を返したら、同じ出力にある `museHandoff.prompt` を実機のMuseへ渡す。依頼文を開き直す場合は、転送結果の `folderId`（タスクの子フォルダID）で `muse-handoff` を実行する。回答をファイルとして受け取れた場合は、依頼情報の `manifest_sha256` を指定してローカルに取り込み、`muse-probe-status` で判定を読む。

転送から時間を置いてMuseに渡すときは、保存済みの転送計画とその承認用SHA-256を使い、`muse-handoff-check` を実行する。`MUSE_HANDOFF_CHECKED` の `museHandoff.prompt` を使う。転送先の所有者と共有範囲、各資料のID・配置・SHA-256をDriveから読み直す。回答ファイル付きの計画では、承認時の回答先が初期内容のままかも確認する。回答欄が更新されていたら回収手順へ進む。同名の競合は `drive.file` で照会できる範囲を確認する。 [Driveのファイル検索](https://developers.google.com/workspace/drive/api/guides/search-files?hl=en) · [Drive APIの権限範囲](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

```powershell
node dist/server/server/fileBridgeCli.js muse-handoff-check "PLAN_JSON" "BRIDGE_DIR" "CLIENT_JSON" --approve-read SCOPE_SHA256
```

ソースから実行する場合は `node --import tsx scripts/negi-file-bridge.ts` を使う。Driveへの要求は読み取りのみ。`checkedAt` は照合が終わった時刻を示す。Muse側でのファイル取得はM-03・M-04で確認する。

```powershell
node --import tsx scripts/negi-file-bridge.ts muse-handoff MUSE-PROBE-001 BRIDGE_DIR TASK_DRIVE_FOLDER_ID
node --import tsx scripts/negi-file-bridge.ts muse-result-import MUSE-PROBE-001 BRIDGE_DIR RESULT_JSON MANIFEST_SHA256
node --import tsx scripts/negi-file-bridge.ts muse-probe-status MUSE-PROBE-001 BRIDGE_DIR
```

`muse-handoff` はローカルに残った実Drive転送の照合記録を読む。実機試験時は現在の共有範囲も確認する。`muse-probe-status` が両方 `matched` を返した場合でも、回答の出所は `producer_verified: false` として残る。M-03・M-04の実機判定には、Museが対象のDrive資料を取得した操作記録と突き合わせる。

実装担当は公開共有リンクでファイルを置かず、認証済み経路で試験すること。コネクター作成に必要なAPI情報・鍵があれば、秘密は安全な入力手段で登録し、チャット本文へ露出させない。

## Driveから回答を回収する手順

確認済みの転送記録から、File Bridgeが `outputs/muse/report.json` を1件用意する。Museには、依頼文に出るファイルIDを指定して同じJSONファイルの内容を更新してもらう。この方式は、`drive.file` がアプリに作成または選択されたファイル単位で権限を与える仕様に合わせた。Museの接続で同じファイルを更新できるかは実機で判定する。更新できない場合は既存の貼り付けを使う。 [Drive APIの権限範囲](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

転送時に回答ファイルも用意する場合は、PCの転送計画画面で「Muse回答ファイル1件も用意する」を選ぶ。選択後に表示される承認用SHA-256を使い、`drive-publish-plan` で両方を実行する。結果の `museHandoff.prompt` に回答先IDが入る。回答後は、結果の `folderId` と `museReturn.scopeSha256` を使って回収コマンドを実行する。 [転送と同時に準備する手順](IMPLEMENTATION_REPORT.md#drive転送時にmuseの回答ファイルも用意する)

転送時のCLI出力を閉じていても、自宅PCのFile Bridgeでタスクを開き、「Muse回答の回収計画」から対象ファイルIDと承認用SHA-256を確認し、回収計画JSONを保存できる。以下の `PLAN_JSON` にそのファイルを、`READ_SCOPE_SHA256` に画面で確認した回収計画の値を指定する。CLIは保存済みの資料版・転送先・回答ファイルIDを照合してからOAuthへ進む。スマホで開いた場合は自宅PCの操作を案内する。

```powershell
node --import tsx scripts/negi-file-bridge.ts muse-return-pull-plan "PLAN_JSON" "BRIDGE_DIR" "CLIENT_JSON" --approve-read-return READ_SCOPE_SHA256
```

回答を書き終わる前に自宅PCでコマンドを開始する場合は、末尾に `--wait-minutes 5` を追加する。1〜10分を指定できる。初回の確認で未回答なら、おおむね30秒間隔で承認済みの同じファイルを再確認し、保存後は終了する。上限まで未回答の場合は `MUSE_RETURN_PENDING` が返る。照合中に計画や共有範囲が変わると回収を保留する。コマンドは自宅PCで開いたままにする。

Windows配布版では、配布フォルダから次の形式で実行する。

```powershell
node dist/server/server/fileBridgeCli.js muse-return-pull-plan "PLAN_JSON" "BRIDGE_DIR" "CLIENT_JSON" --approve-read-return READ_SCOPE_SHA256 --wait-minutes 5
```

PC画面を使わずに準備する場合は、`muse-return-plan` がローカルの記録を読み、対象のTask・フォルダ・回答パスと `scopeSha256` を表示する。続くコマンドで回答ファイルの作成と取得をそれぞれ明示する。`SCOPE_SHA256` には `muse-return-plan` の値を使う。作成後に `muse-handoff` を実行すると、回答先IDを含む依頼文が得られる。

```powershell
node --import tsx scripts/negi-file-bridge.ts muse-return-plan MUSE-PROBE-001 BRIDGE_DIR TASK_DRIVE_FOLDER_ID
node --import tsx scripts/negi-file-bridge.ts muse-return-create MUSE-PROBE-001 BRIDGE_DIR TASK_DRIVE_FOLDER_ID CLIENT_JSON --approve-create-return SCOPE_SHA256
node --import tsx scripts/negi-file-bridge.ts muse-return-pull MUSE-PROBE-001 BRIDGE_DIR TASK_DRIVE_FOLDER_ID CLIENT_JSON --approve-read-return SCOPE_SHA256
```

回収はDriveを読み取り、未回答の初期内容なら `MUSE_RETURN_PENDING` を返す。回答があれば、取得前後の版とサイズ、資料のIDとSHA-256を照合し、元のTaskに記録する。File Bridge詳細から回答元、版、SHA-256を確認できる。実機試験では、Museで同じファイルIDを更新した操作を別に確認する。定期回収とMuseの自動開始は今後の検証対象。

スマホではFile Bridgeのタスクを開き、「回収状況を更新」を押す。自宅PCが保存した最後の確認結果と時刻が表示される。回収済みなら「保存した回答を開く」で原文を確認できる。「前回の確認では未回答」は表示された確認時刻の状態を指す。

`--wait-minutes` を指定したコマンドが待機上限まで未回答だった場合、同じ画面に「待機上限までに回答を確認できませんでした」と待機終了時刻を表示する。終了記録が最後の確認と一致する場合だけ表示し、後から再確認すると古い終了表示を消す。再確認するときは、自宅PCで同じ回収計画・承認値のコマンドを実行する。画面の更新は保存済み結果を読む操作で、Driveへ追加の確認は送らない。コマンドの強制終了など、待機上限の終了記録がない場合は最後の確認を表示し、実行中かどうかはこの表示では判定しない。

同じ回答を先に貼り付けていた場合も、回収後にFile Bridge詳細の「保存した回答」を開くと、Driveで確認したファイルID、版、SHA-256、回収した原文を確認できる。回答IDと最初の原文は引き続き同じものを使う。回収の表示は取得時点の記録で、Museが作成したかどうかは実機試験で照合する。

## 進め方の分岐

- **A：Drive読取＋結果書戻し＋自動開始** → 本命。Negi-Teamsがタスクを投げてMuseが解析し、結果を自動回収。
- **B：Drive読取＋結果書戻し** → Museを1回手動で開始し、回答後はFile Bridgeで回収を実行する。定期回収は別に検証する。
- **C：Drive読取のみ** → 入力ファイルは自動、Muse結果だけ一度取り込み画面へ貼る。
- **D：Driveが読めない** → Google Docs化、認証済み共有Webビュー、個人Connectorの可否を順に再検証。どれも不可ならスマホへのファイル転送自体は不要な、1リンク共有への簡略化を目指す。

## 運用上の禁則

1. 未確認のMuse内部API、ブラウザCookie、セッション資格情報を抽出して利用しない。
2. Museの有料APIや別プランへの無断切替を行わない。
3. 解析データを誰でも見られるDrive共有リンクへ自動変更しない。
4. 外部コネクターで未知のファイルを実行したり、認証情報を送信したりしない。
5. 失敗した試験の仕様を「実現済み」と記載しない。

## 公式出典

MetaがMuseのCustom Connectorをサポートすると説明している：https://about.fb.com/news/2026/09/introducing-muse-small-business/

MetaのMuse Connector Platformは一般公開に審査が必要：https://platform.muse.ai/docs

MuseのDrive連携の第三者による構築手順（公式なMuse実機保証ではない）：https://www.cdata.com/kb/tech/googledrive-cloud-muse.rst

# 停止中のbackupと履歴用の取り出し

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

## 新しい保存先へ履歴を結び付ける

通常の新しいsetup/configurationへ元archiveの参照を署名して保存し、元の設定・会話を確認しながら新規Taskを作る入口を追加した。取り出したarchiveの起動禁止fenceは維持する。元の絶対パス・鍵・署名・Task登録・claimを新setupへ移設しない。履歴参照の全操作権限はfalseで、新規Taskは新設定と通常のauthority/indexへ保存する。

1. backup/取り出しを完了し、返されたarchive絶対パスとSHA-256を保持する。
2. archiveと元setup/Vault/repositoryから離れた新しい保存先を指定する。元repositoryの復元/新しい対象repoは、この操作とは別に用意し、新しい設定画面で対象repo・Vault・モデル・検証を保存する。古い設定を自動で有効化しない。
3. 以下の追加起動設定を、既存の認証/通常起動設定と合わせて使う。片方だけのarchive指定を拒否する。最初の保存準備は既存の保守起動/画面からauthority初期化→stage登録→runtime登録の順で確認し、通常indexed起動へ進む。

```powershell
$env:NEGI_SETUP_ROOT = 'E:\NegiData\fresh-settings'
$env:NEGI_RESTORE_ARCHIVE = 'E:\NegiBackups\restored-history'
$env:NEGI_RESTORE_SHA256 = '<取り出し時に確認した64桁SHA-256>'
$env:NEGI_STORAGE_MODE = 'indexed'
$env:NEGI_VERSIONED_TASKS = 'saved-setup/1'
```

4. 認証済み画面の「保存状態」→「復元履歴」で元と新しい保存先を確認し、チェックを入れて結び付ける。previewはsource pathをブラウザーから指定できず、起動登録と元署名をnative pinの保持中に照合する。
5. 応答が失われた場合は、ブラウザーへ保持した同じ確認IDで保存を確認する。再読込は自動保存しない。別の確認IDで保存済みなら競合と保持IDを表示する。部分公開/署名不一致は元記録を保持して照合待ちになる。記録や鍵を手で削除しない。
6. 「元の設定」「元の会話記録」を参照し、現在の設定/保存が起動可能なら「作業一覧」から新規Taskを作る。新Taskの確定時に現在のモデルと設定版を固定する。再起動時もarchive path/digestと新setupの組を保持する。

参照は`negi-archive-origin/1`で、元archive digest/論理root・元設定hash/版・新setup/設定hashを新しい独立署名へ結合する。新設定を後から更新しても、保存済み参照はその元版と同じ確認IDとして読める。archiveの内容読取は毎回変更禁止の照合を通し、履歴表示だけでproviderを起動しない。

Windowsの実nativeと合成providerで、元root不在の結び付け、新しい通常会話からTask登録、保持fixtureの再起動と追加turn0を確認した。固定provider返却IDにより新旧fixtureの論理Task IDが一致したdriverの失敗を残し、異なる新登録bytes/新設定/保存先を読み戻して確認した。[実ログと限界](negi-teams-implementation-status.md#2026-10-11-復元履歴と新しい保存世代を結び付ける)を参照する。

この入口は旧Taskの実行権限/再開・受入/反映/undoの復元ではない。旧会話のproviderへの引継ぎ、全revision/結果照合/操作承認、外部undo objectとtarget対応、途中公開の汎用回復、上限規模の性能・実機/人の受入を残件に保持する。稼働restore全体とCodex代替の常用判定は未完了である。

### 復元した反映・undo履歴の照合

元Task/Reviewへ、署名付きapplication/undo catalogと通常readerのreadonly IOを接続した。元成果、反映確認時の受入、固定checkとJob終了、native/object/undo証拠を照合する。missing phaseは履歴無しとせず、既知の不一致は拒否する。合成・共有readerの重点確認、Python identity、noEmitと同じ保持archiveの元root不在の読取は成功した。先行native試験のsession扱いの失敗も残した。[実ログと限界](negi-teams-implementation-status.md)を参照する。

全capabilityはfalseで、稼働restoreではない。実nativeでの完了済み反映/undo/recoveryのarchive一巡、外部退避object、原projectとtargetの対応、全revision、新authority/index/追記/再起動と復旧UIを続ける。R2〜R7とモデル自由切替、M3全画面/実機、2repo/5作業日/10実Task・利用者受入を保持する。

identity読取は署名済みrecovery progressが要求する元dev/inoを元manifestへ照合する専用readonly RPCで行う。誤ったidentityはsession全体を失効させ、同じsessionを継続しない。元file kind、canonical ASCII uint64、元volume/file indexを照合する。変更したreader helperはLF正規化SHAを更新し、他の27既存Python scriptを保持した。

2026-10-11 / 保存形式 `negi-stopped-backup/1`。

この操作は保存済みsetup全体と、署名済み設定の全履歴に登録されたVaultを保存する。会話/Task/Review/設定、元の署名鍵と記録、compiler bundle、残存lock、stage/runtime DBとsidecar、setup配下のworktreeも対象になる。空ディレクトリを保持し、通常fileのbytes・名前付きstream・属性・LastWriteを照合する。元のnative identity・creation・owner/group/DACLのbytesもmanifestへ記録する。

取り出した物は `archive_only` で、実行・反映・undoを許可しない。元の絶対パスと署名は変更しない。新しいnative identityやACLを元objectの復元と扱わない。外部repositoryと実行/検証programは依存一覧へ記録し、コピーしない。設定と会話/依頼/応答の履歴を専用readerで読む。Task/Review/Knowledgeの移設解釈、外部repoにあるundo退避object等の追加参照保存、新index世代、新規追記、通常UIへの接続は残件である。これは稼働可能なrestoreの完成ではない。

## 2026-11-06 Task3のレビューと反映・取り消しの履歴を別の保存先から確認

バックアップの `restore` で作成した別ディレクトリと、バックアップ時のSHA-256、元のTask3 IDを指定する。復元履歴を新しい設定に結び付けた場合は、認証済みの `/storage/archive` でもTask3 IDから読める。

```powershell
node --import tsx scripts/negi-backup.mjs task3 $restoredPath $backupSha256 $task3Id
```

元の承認・登録の署名を別々に照合し、承認時の設定と固定スナップショット、署名付きレビューと固定検証、記録済みの受入を表示する。反映と取り消しは、元の受入・差分・対象リポジトリと署名付きの処理記録を照合する。処理の予約があり証拠が不足する場合は照合待ちとし、署名付き記録同士が矛盾する場合は拒否する。全操作権限は無効で、新しい保存先での実行再開には別の復旧経路が必要。

計画のタイトルと手順は、準備承認、計画担当の署名、固定された指示・計画・提案、当時のプロジェクトとモデル設定を照合して表示する。元の依頼は保存された会話索引と元の要求・モデル受付の記録まで照合する。会話索引がない旧形式や依頼が欠けた場合は、確認できた計画を表示し、元の依頼との照合を保留する。Windowsの別パス復元で、プロジェクト専用の計画担当による索引付き会話をCLIと認証済みHTTPから照合し、会話欠落時の保留と計画署名ファイルの改変拒否を確認した。保存済み実Codexタスクでは元の場所で計画3手順を確認し、旧形式の会話は保留となった。対象80ファイルは不変で、新規モデル呼び出しは0件。 [実Codexの計画照合](/D:/NegiTeamsBuild/file-bridge-v3-20261106/task3-archive-review/real-planner-result.json)

工程ごとの実行状態は、元のWindowsディレクトリの識別情報、署名付きの開始・結果記録と工程の順序を照合して表示する。全工程が完了し、レビュー開始時の記録があれば、開始時に固定した全工程のハッシュと一致することを確認する。Windowsの署名付き終了証跡が必要な中断や回復の工程では、保存された証跡が欠けていれば照合待ち、署名や対象が違えば拒否する。Windowsで合成3工程のうち1工程を署名付き終了証跡から回復し、別パスへのバックアップ復元後もCLIと認証済みHTTPの結果が一致した。保存済み実Codexタスクは元の場所から読んで、1工程の終了記録とレビュー開始時のハッシュが一致し、照合した69ファイルが不変であることを確認した。 [実Codexの工程照合](/D:/NegiTeamsBuild/file-bridge-v3-20261106/task3-archive-review/real-workflow-result.json)

新しく保存するTask3では、WindowsのディレクトリIDを数値で正確に保持できない場合、十進文字列で記録する。そのTask3を通常のジャーナルやアーカイブから開くときは対応版を使う。旧版で既に丸められたIDは復元時に照合待ちとして表示する。

共有実行枠は、バックアップ内の署名付き共有台帳、元の台帳ファイルと親フォルダの識別情報、工程ごとの枠取得記録を照合する。解放済みは署名付き工程結果と同じ証拠を指す場合に表示し、結果不明や解放処理が未確定なら台帳の保持状態を表示する。共有台帳や回復に必要な証跡が欠ける場合は照合待ちになる。表示はバックアップ取得時の状態である。

Windowsで合成Task3の3工程を共有台帳で実行し、通常終了2件と結果不明からの回復1件の解放を別パス復元後にCLIと認証済みHTTPで確認した。読取境界の試験で、結果不明のまま保持された枠を表示し、解放記録が別の工程結果を指す場合は拒否した。関連11テストと型検査が通過した。保存済み実Codexタスクは元の場所で83ファイルを照合した。共有台帳はバックアップ対象の設定フォルダ外にあり、解放は照合待ちとして残った。 [実Codexの照合結果](/D:/NegiTeamsBuild/file-bridge-v3-20261106/task3-archive-review/real-scheduler-result.json)

### 復元した結果から新しい保存先で修正を依頼

復元履歴で対象のTask3を確認し、「この結果から新しい保存先で修正を依頼」を選ぶ。署名付きレビューと全工程の共有実行枠の解放が照合できる場合に進める。新しい設定には同じプロジェクトIDとプロジェクト名で、元の基準コミットを履歴に含むクリーンなGitリポジトリが必要。元の反映履歴が照合待ちの場合は、別のリポジトリを指定する。実行可能なGitフィルターや、変更を隠すインデックス設定、通常ファイル以外の追跡項目がある作業先は保留する。

計画画面には元のTask3、レビューとバックアップのSHA-256、新旧の基準コミット、参考の変更ファイル名を表示する。差分本文は計画依頼に自動で含めない。送信時に復元元・レビュー・新しい設定版を再照合し、Gitの状態は受付保存前と計画担当への送信直前にも確認する。署名付きの新しい受付にこれらの参照を保存し、送信直前にGit状態が変わった場合は受付を「未送信」として保持する。後続の計画案は通常のTask承認に進む。PCでは元のTask3を指定した復元履歴に戻れる。

Windowsで合成Task3を別パスへ復元し、別のGitクローンを設定して、認証済みの計画画面から元のレビューを指定した依頼を受け付けた。最初はWindows標準の改行変換を使うクローンを変更ありと判定したため、安全な改行設定だけを照合に反映して再試験した。別の通常計画サービス試験では、受付後にGit状態が変わった依頼を未送信として保存し、次の依頼で合成の計画案を1件作成した。ホスト再起動後の受付再読込でモデル要求の再送は0件。関連16テストと型検査が通過した。実データからの後続Taskの実行と、元のTaskの実行再開は別の検証として残る。

#### スマホ入口で依頼と受付確認

公開先と認証の承認後、スマホ用HTTPS入口のプロセスに `NEGI_MOBILE_ARCHIVE_FOLLOW_UP=1` を指定する。Coreに `NEGI_MOBILE_ARCHIVE_FOLLOW_UP_ORIGIN` として同じHTTPSオリジンを設定すると、PCの復元履歴に「スマホ用の修正依頼リンク」が表示される。リンクにはTask3 IDとレビュー・バックアップの照合値が入り、スマホ入口のOwner認証が必要。スマホ入口から扱うのは、指定されたレビューの計画画面、通常の受付と受付状態。差分本文や復元元の設定はPCで確認する。

送信結果が分からなくなった場合は同じタブで「状態を更新」を選ぶ。ログインし直したあと、元のレビューが一時的に開けない場合も、そのレビューに結び付いた保存済みの受付IDで状態と計画案を確認できる。別のレビューやバックアップのリンクを開いた場合はその受付を表示しない。元のレビューを確認できる状態に戻ってから次の依頼を作る。

ローカルHTTPSの合成試験で、Chrome幅390pxから受付後の応答を1回落とし、セッションを失効させて再ログインした。元のレビューが開けない間に計画案リンクを表示し、Coreへの送信1回と受付照会1回を確認した。タブ内の依頼本文を壊した場合は同じ照会IDから復旧し、別のバックアップを指定すると受付照会は増えなかった。初回のブラウザ試験で見つかった担当一覧の読込漏れを修正し、再試験した。関連16テストと型検査が通過した。実スマホと外出先からの接続は未検証。 [ブラウザ検証結果](/D:/NegiTeamsBuild/file-bridge-v3-20261106/mobile-archive-follow-up/result.json) · [受付画面](/D:/NegiTeamsBuild/file-bridge-v3-20261106/mobile-archive-follow-up/output/playwright/receipt-final.png)

Windowsの合成Task3を別の保存先へ復元し、CLIと認証済みHTTPの結果が一致すること、反映の予約だけが残った履歴を照合待ちとして扱うこと、ダイジェスト違いと設定改変を拒否することを検証した。別の合成記録で反映・取り消しの完了を照合し、対象・受入時刻・差分の不一致を拒否した。関連16テストと型検査が通過した。実Codexで完了したTask3は元の保存先から読み取り専用で診断し、レビュー、固定検証2件、受入、反映・取り消しの記録と、入力59ファイルのSHA-256の一致を確認した。新規モデル呼び出しは0件。実記録を別の保存先へ移す試験は残る。 実記録の照合結果

## 2026-10-11: 元Taskの実行完了と署名付きJob終了

内部`readArchivedTaskOwner`は、同じpin sessionの元owner/3をTask/config/binding/claim/attempt/intentへ照合する。元の署名済み検証から固定コマンドと実際に開始した役割を決め、children/finishedと各RSA署名付きJob /2の終了を照合する。合格した検証はJob終了コード0を要求し、中断した不合格の終了コード0は許容する。現在PIDのprobe、保存exe、live ownerへのfallbackを使わない。共通のpure decoderを通常のpinned live readerにも使い、既存のnative fingerprintとread境界を維持する。

全役割の署名付き空Job、元childrenの退出、完了記録とguard/recovery/pending不在が一致した時だけ`authenticated_task_owner_finished`を返す。完了日時は元publisherと同じ、年0000を除いた四桁年・ミリ秒付きcanonical UTCへ限定する。欠損/legacy/終了未公開は理由付き保留、既知のscope/transition/signature/check/日時矛盾は拒否する。Task/Review/runtime全体の未合成部分を補わず、`operationalState:null`・全capability falseを維持する。known no-turn failure、全revision/反映/undo、新authority/index/追記と稼働restoreは残件。[実ログと限界](negi-teams-implementation-status.md#2026-10-11-復元taskの元実行終了と署名付きjob終了を接続)。

## 2026-10-11: 元Taskと署名済み実行台帳の同一session照合（先行工程）

内部`ReadOnlyArchive.readRuntime`は既存`ArchivedRuntime`のHMAC/index/head/native identityを同じ変更禁止sessionで照合し、元scheduler全bytesを最大64MB/8MB chunkで返す。元root/path/署名を保持し、chunkのregistration/head/digest/offsetと結合後hashを確認する。全journalを既存reducerで再構成し、`readArchivedTaskLedgerReview`で元Taskのwork/config/binding/account/policy、claim、固定検証/failure evidenceへ結合する。

対応済み元Taskでは`runtimeScheduler.status:authenticated_task_scheduler`となり、元owner/3の終了とapplication/undo履歴は別の残件である。保存途中/無効化/未対応revisionは保留、既知の改変は拒否する。ledger/Review/fixed input認証の不足をschedulerだけで補わない。`operationalState:null`と全操作権限falseを維持し、稼働restore、新index/追記、通常UI/CLIの完全なTask readerは未完了。[実ログ・先行失敗・限界](negi-teams-implementation-status.md#2026-10-11-復元taskへ元の実行台帳を接続)を参照する。

revision権限の保留は対象workと親のIDに限定する。別Taskのrevisionで正常なTaskを保留しない。認証済みindex内のscheduler bytesが存在する場合、保存途中や未対応revisionでも元work/claim/既知終端evidenceの不一致を検査して拒否する。独立監査のP2指摘と修正前の差分を保持し、最終TS14/14・noEmitと同じ保存済みarchiveの最終source再読取を確認した。

## 2026-10-11: 元Task台帳と固定Reviewの履歴（先行工程）

内部reader `readArchivedTaskLedgerReview` は元承認/契約/contextの読取後、元registration・全V2台帳の構造/bindingと、対応済みdispatch/HMAC・provider観測・完了output・固定検証/差分を照合する。同じ元human receiptに束縛されたReviewの受入/取消とTaskへの通知を比較し、利用者の指摘本文を元署名で読む。agent本文はhuman認証へ昇格させない。現在の保存先/Git/providerは使わない。

台帳4MB/Review2MB・各512event、追加読取24MB/2,048回に制限する。欠損や未対応authority、通知途中は保留し、既知形式の不正遷移・末尾/UTF-8・重複key・binding/署名/hash不一致・不正UUIDと失効は拒否する。未知Review action/追加fieldは全既知payloadの検査後に元bytes付きで保留し、未知actionを跨ぐ遷移を推測しない。[検証と先行失敗](negi-teams-implementation-status.md#2026-10-11-元task台帳とreview受入履歴のarchive照合)を参照する。

結果は `ledger_review_inputs_only` / `held` と `operationalState:null`。元signed runtime/scheduler・owner終了、成果修正版、provider結果照合/operation承認、反映/undo全履歴が未合成のため、全体の `task_ledger_review` と全操作権限falseを維持する。新indexと新Task追記、必要な外部参照、通常復旧UIを含む稼働restoreは未完了であり、この内部APIを完全なTask readerとして通常UI/CLIへ公開していない。

## 2026-10-11: 元stageのcompiler選択

内部readerは、対応済み六source hash/CPython 3.12・optimize 0の元stageの必須依存closure、候補順位、role/任意Task除外、依存先全文昇格、14,000 Unicode codepoint予算とcontext全bytesを照合する。元のhistorical flag・Knowledge選択・Task overlayと全候補の原文を使う。元候補bytes不足、inventoryなし、未知処理/runtimeと証明予算超過は理由付き保留にする。保存Python・現在journal・元root・providerは実行しない。

成功した `compiler_semantics` だけを解消する。元絶対参照先、全Task ledger/Review受入、新index/authority・追記と必要な外部undo参照は残るため、全Task操作不可と `archive_only` を維持する。これは元stageの選択証明であり、保存cache/復旧writerの実行互換や稼働restoreの完成ではない。[最終実ログと証明の限界](negi-teams-implementation-status.md#2026-10-11-元compilerの資料選択と依存closureのarchive照合)を参照する。

## 2026-10-11: 元TaskのKnowledge承認と固定選択

内部Task readerは、対応する元処理hash/CPython 3.12のKnowledgeを解釈し、元の候補→承認の全署名chain、元Lesson本文/hash/path、Task分類、contextの全ID順序とLesson集合を照合する。archiveに後日の失効/別Lessonが含まれても、元Taskの固定選択へ混入しない。現在のjournal・元root・provider・保存Pythonを実行しない。

現行manifest schemaでKnowledge/authoringの処理hash/runtimeが未知なら、元承認とraw入力を保持した早期保留にする。未来のmanifest schema自体は未対応である。Windowsの元LCMap規則は保存されていないため、非ASCII文字が異なるpathの同一性は保留する。同じ非ASCII文字、slash、ASCII case差は対応する。

成功した `knowledge_selection` 条件だけを解消し、全compilerの選択/順位・ledger/Review・新index/authorityと追記が揃うまで全Task操作は不可。完全なTask CLI/通常UIと稼働restoreは未公開。[証拠と検証範囲](negi-teams-implementation-status.md#2026-10-11-元knowledge承認とtask選択のarchive照合)を参照する。

## 操作

同じ保存領域を使うサーバーを停止してから、インストールしたcheckoutで実行する。以下の `node` はアプリに使うNode、`tsx` はインストール済みの依存を使う。各パスは実際の絶対パスへ置き換える。

```powershell
node --import tsx scripts/negi-backup.mjs backup 'E:\NegiData\settings' 'E:\NegiBackups\backup-20261011'
```

出力の `sha256` をbackup本体とは別に保持する。次の操作は保存時のdigestを指定する。内容から新しく計算したdigestを、保存時の証拠の代わりに使わない。

```powershell
node --import tsx scripts/negi-backup.mjs verify 'E:\NegiBackups\backup-20261011' '<保存時のsha256>'
node --import tsx scripts/negi-backup.mjs restore 'E:\NegiBackups\backup-20261011' '<保存時のsha256>' 'E:\NegiRestores\archive-20261011'
node --import tsx scripts/negi-backup.mjs settings 'E:\NegiRestores\archive-20261011' '<保存時のsha256>'
node --import tsx scripts/negi-backup.mjs conversations 'E:\NegiRestores\archive-20261011' '<保存時のsha256>'
node --import tsx scripts/negi-backup.mjs conversations 'E:\NegiRestores\archive-20261011' '<保存時のsha256>' 3 0
```

`settings` は全file・catalog・stream・配置markerをnativeで保持した同一読取session内で、元logical rootと元の人間署名鍵を使い設定履歴を読む。通常readerと同じ設定版・hash・model registry・未公開/欠落履歴の照合を使い、終了時の全再照合と実child終了まで待つ。元setup/Vault/repoが不在でも現在の保存先へfallbackしない。setup JSONは24KB、設定版JSONは500KB、両設定storeのhuman署名は24KBを上限にする。結果形式と実行/反映/undo不可は保持する。`conversations` は元の会話鍵、bootstrap、stage/runtime DBの署名付きheadと全chain、元native provenanceを照合する。元の絶対参照は署名比較に使い、実際の読取だけをmanifestのコピー先へ解決する。元repo、provider、live authority、保存compilerは実行しない。

会話・operation・turnは各3件まで返し、表示開始位置は共通だが独立したcollectionとして扱う。3ずつ進め、各 `total` に達したcollectionは空になる。開始位置は0〜50,000。欠損一覧の開始位置は別の引数で0〜100,000、既定0である。同じ会話ページを維持して欠損位置だけ進められる。`missingCount` と `missingOffset` を表示に使う。

物理directory全体やscheduler fileが無くても署名済みDB intentから依頼を列挙し、`materialized:false` / `pending` にする。bootstrap当時のscheduler size/prefix hashは常に署名済みintentへ照合し、元native identityは物理fileがある場合に照合する。schedulerの全Masterを全turnへ双方向照合し、元owner・claim・終端status・evidenceRef/hashを確認する。応答の保存だけでは完了にせず、scheduler確定前は `pending`、送信前停止は `not_sent`、未送信queue取消は `cancelled`、整合した応答保存は `recorded` とする。これはTaskの検証・利用者受入とは別の記録である。未認証のV2 revision authorityが含まれる場合、署名済み生の履歴は読み、`runtime.semanticState:held_v2_revision` と保留状態を返す。Task/Review verifierの接続は次の単位である。

DBはnativeのwrite/delete拒否pinを保持してreadonly/immutableで読む。`-journal` / `-wal` / `-shm` は修復・無視せず、元のsidecarを保存したまま読取を保留する。余分な未登録directory、stage/turn bytesの差、bootstrap fence欠損、署名/元identityの不一致も拒否する。保持したownerは元署名とbaselineを検証し、未知形式/回復中lockは保留として残す。通常実行APIへ渡さない。

## Task証跡と固定Reviewの接続用基盤

archive全体のnative write/delete拒否pinをcallback中に保持する内部sessionを追加した。元logical pathを変更せず、manifestが登録した物理コピーだけを読む。閉じる際は全再照合と実child終了まで待つ。read/names/statのみで、callback外へ出たreaderは失効する。trusted hostの検証処理へ渡す内部APIであり、Task全体を読む新しいCLIや通常UIはまだ公開していない。

元human/実行/修正/planner/反映/undoのreceipt schemaとHMACを通常readerと共有する。humanは既定24KB、大容量を持つ元authorityだけ明示指定で最大2MB、Taskは24KB、V2 plannerは96KBを使う。固定済みReviewのpointer/result/verification/manifest/previewをmapped IOで読む。archive IOとcurrent Git照合の併用や不完全なIOを拒否する。

同じsession内で元human Task承認・署名済み設定版・固定入力・compiler inventoryを読む内部readerを追加した。Task human承認は元native storeと同じ24KB上限であり、有効な署名でも24,001 byte envelopeを拒否する。保存compilerはmanifest64KB・source各1MB、固定六source/元hash/元filenameを照合する。元filenameはmanifest全体の上限内で保持し、元source rootを読まない。未知runtime情報を元の型と文字列で保持し、意味/実行互換は保留にする。

同じsessionへ元source/固定contract/context資料の内部readerを接続した。通常処理と共有する宣言sourceのhash・frontmatter・project・元Task承認条件、固定contract/proposal/plan、contextの必須full資料と任意資料の元bytesを照合する。staged Taskは元task.md、historical Lessonは元knowledge.json、それ以外は登録済みarchive Vaultから読む。V2 contextのTask分類は元bindingのoverrideへ照合し、KnowledgeのcontextIdsは必須集合ではなくcontext全体の順序へ照合する。legacy本文に書かれたmanifestの例示は実footerと扱わず、footerなしは履歴を保持して `held_manifest_missing` とする。

新しいTaskでは、承認時の全候補資料metadataとbefore/after fence、historical Knowledge/virtual Task置換後のeffective資料、必須依存closure、context参照をcanonical JSON・400KB以内へ保存する。human署名はinventory参照とstaging authority版2を固定する。同じarchive sessionで元hashを認証し、対応済みmetadata policyでclosureを再構成する。結果の `authenticated_producer_metadata` はraw資料全体の独立parser認証を意味しない。未知schema/parserは保留、inventoryなしの旧Taskも元署名と不足理由を保持する。新規preview/confirmは現在の全候補との一致を要求し、既存の署名済みTaskでは無関係な資料の後日追加・編集・削除を許容して元参照資料をfreshに照合する。過去承認を再署名しない。

対応済みの元 `negi_vault.py` / `negi_task_contract.py` のsource hashとCPython 3.12では、archive bytesだけを使うparser、Task本文JSONからの固定契約比較、記録済みcontextの全文/metadata・順序・manifest・本文再生成を追加した。保存Pythonは実行しない。既定の通常/legacy source条件は保持し、対応済みarchiveだけ元parserの数値版・Unicode delimiterを使う。Pythonのcasefoldは元Unicode 15の全mappingへ固定し、host更新後のUnicode規則へ変えない。

署名済みinventoryのcurrent/effective行は、archiveに元hashのbytesがある場合だけraw metadataへ照合する。後日変更された未選択資料は `missingOriginalRows` と `source_inventory_parser_semantics` を残し、元内容へ置き換えない。raw metadata一致は候補順位/Knowledge選択の認証ではない。未知source/runtime、非対応のnative表現は保留する。絶対source参照先の存在/内容は旧rootを開かず別確認に残す。

追加の資料証明は32 unique行・8MBまで、全raw noteは128件・16MBまで、context再生成は32試行までに制限する。超過した追加資料は `held_proof_budget` と不足理由を保持し、選択済みcontextを優先する。640桁を超える版は元runtimeの整数変換上限が未固定のため保留する。宣言/context資料でのUnsupportedは元承認のみを保持し、source/contract等をnullにする。改変・IO失敗・失効は保留理由で隠さず拒否する。大容量の独立raw証明と性能は後続条件である。

対応済みV2/indexedのplannerは、元96KB receipt・提案時role/catalog・元設定版・署名付き会話とturn入力/返却IDを同じnative pin sessionで照合する。元coordinatorを固定し、最終implementerのTask overrideは元registry/catalogで確認する。全Masterの元stage/runtime DB、HMAC/head/chain/native identity/materialization照合は既存historyと共有する。後の署名済みownerは過去の提案を消さず、未保存/欠損/不明ownerは保留する。request/providerの物理欠損は、署名付きindexの保留判定を先に行い元receipt/draftを保持する。存在する改変bytes、sidecar、失効は拒否する。custom/v1/legacyは対応済み出典として認定しない。[planner出典の実ログと限界](negi-teams-implementation-status.md#2026-10-11-元planner出典のarchive照合)を参照する。

結果は引き続き `fixed_contract_inputs_only` / `held`、実行・受入・反映・undoはすべて不可である。対応済みKnowledge承認/選択と元stageのcompiler選択は上記readerへ接続した。全ledger/Review受入、不足した元raw資料/参照先・未対応処理/planner、新index/authorityと追記が残り、完全なTask reader/CLI/通常UIは公開していない。[最新試験と残件](negi-teams-implementation-status.md#2026-10-11-元compilerの資料選択と依存closureのarchive照合)を参照する。

readは最大10MB、累積100MB、commandは10000件、request24KB、response14MB、既定120秒（指定1〜300秒）を上限にする。最大容量の性能は未検証である。元承認/固定入力/compiler inventoryと今回の宣言資料・固定表現の部品検証を、稼働restoreやTask権限の復元へ換算しない。

## 保存と公開の条件

- 参加するサーバーの起動・保守・idle・終了まで、別のhost lifetime lockを保持する。backupはsourceと保存先、取り出しは保存先にも同じlockを取得する。既存のoperation guardとは別である。
- 保存先は新しい名前だけを使う。source/Vault/保存物と重なる場所、リンク・junction・hardlink・名前のalias、改変した署名付き設定を拒否する。原本への上書き・手動lock削除・原署名の再作成は行わない。
- sourceのfile read handleはwrite/deleteを拒否し、親とdirectoryを保持する。前後の全catalog・内容・metadataを照合する。作業中に参加writerが変えられない条件を作り、外部変更は照合失敗として保存を保留する。
- まず一意な `.pending-<UUID>` へ作る。stage rootをDELETE権限付きのnative handleで保持し、同じobjectをno-replace renameで公開する。Windowsで子のdelete拒否handleを保持したままdirectoryをrenameできないため、切替後の公開物を再取得して全catalog・bytes・stream・manifest・markerを検証し、成功時だけ結果を返す。
- backupと取り出しの両方へ、container・setup内・setupのsiblingに起動禁止fenceを置く。通常サーバーはsetupを開く前に拒否する。
- 失敗したpendingや、公開後の照合で保留された保存物は保持する。同じコマンドの成功とみなさず、原本と保存時digestを保持して原因を確認する。保存先が既にあると再実行は上書きせず拒否する。

native copyには、stream等の保持が文書化された[Windows CopyFileExW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-copyfileexw)を使い、実際のコピー結果も比較する。コピーAPIを元file objectやundo権限の復元とは扱わない。

## この版の制限

Windowsの通常file/directoryに限定する。保存対象は合計19,994 entry以下、fileは1.5GB以下、data/streamの合計8GB以下、manifestは32MB以下、単位は64個以下。named streamはfile当たり32個・各64MB以下。directoryのnamed stream、reparse、暗号化/offline file等は保存を拒否し、原本を保持する。保存時に使ったNode/Pythonと現在の参加writerで確認した境界であり、旧hostとの混在writer参加条件は今後の保存世代移行で扱う。

manifestには署名鍵も保存される。暗号化backupや別PCでの資格情報復旧、外部repositoryの復元、元Windows objectのundo復旧は実装していない。Task/Review/Knowledgeのarchive readerと、新しいwriter/index世代への明示移行を次に接続する。

会話readerの内部IPCは最大120MB、署名付きscheduler rawは64MB、全turnのcompact bindingは20MB、公開ページは12MB以下。内部snapshotは返答前に除き、argv/env/logへ出さない。全schedulerを既存の純reducerで照合するが、各eventのsnapshot cloneは大量履歴で時間/メモリが増える。少数fixtureでの確認であり、上限容量・p95性能や別PCの受入は未完了である。大量履歴の測定・改善をR1/R6へ残す。

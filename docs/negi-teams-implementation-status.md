# Negi-Teams 実装と検証の記録

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

[2026年12月15日の開発進捗](negi-teams-progress-20261215.md)に、通常Coreの更新とPC・スマホ用入口の測定結果をまとめた。以下は各日付時点の記録。

## 2026-11-06 Negi-Teams v3.0

開発の優先順は、Museへの資料転送を支えるFile Bridge、スマホからの自宅PC管理、Dotsの独立レビュー。既存のEbi-TeamとTask3を引き継ぎ、Codexは接続済みのChatGPT Proで実装・解析を担当する。

File Bridgeは、選択した資料の承認、ローカルと模擬Driveへの保存、ハッシュ照合、再開をWindowsで確認した。Google Driveへの実転送とMuseの読み取りは承認後の検証。スマホ管理はローカル中継を検証済みで、外出先とスマホ実機での受入が残る。

以下の達成率は各時点の旧計画の確認項目率。新旧の設計の読み方と実機の残項目は[v3開発方針](negi-teams-v3/README.md)、実装と検証結果は[File Bridgeの実装記録](negi-teams-v3/IMPLEMENTATION_REPORT.md)に記録する。

## 2026-11-05 継続: Task3送信adapterとnative Core重点検証

承認済み/3設定を送信し、同じthreadの実効条件を独立したnative観測と照合する
`codexTask3Adapter.ts` を追加した。モデル/権限不一致、同時呼出、期限切れ、ACK欠落時の
再送を拒否する。関連28件とserver noEmitが通過した。
Dの既存Rust/Cargo/targetを再利用し、v83 Coreのコンパイル・isolation16件、
同じbinaryのfinal request builder4件・実router構築1件、計21件も確認した。
source/runtime/SDKとbinaryの照合を保持する。Linux unitの証拠であり、Windows PSEC、
実tools実行、/3 factory/entrypoint・issuer/turn所有、通常dispatchの受入は残る。

確認項目率は引き続き**32%（9/28）・残19・常用未合格**。通常Task/実repo完結の
証拠を追加したことにはしない。今回のRust検証出力はD、target allocation増分は約606MiB。
Docker・source/compiler/cacheの一式複製はない。詳細は[進捗台帳](negi-teams-development-progress.md)、
証跡は `D:\NegiTeamsBuild\native-core-verify-20261105`。下の接続確認と過去版の記録は履歴として保持する。

同日の継続で、専用native起動口・元thread/turnの一度限りのRPC枠を追加し、Linuxで17件を確認した。
[保存したソース差分](../tools/negi-task3-source/README.md)から対象9ファイルのbyte一致再構成も確認した。
Windows package/factory、元issuer/枠/予算、sampling context、通常dispatchは残る。
詳細と失敗履歴は[native起動口の運用](ops/task3-native-entrypoint.md)に記録した。確認項目率は32%のまま。

## 2026-11-05: 接続テストと進捗一覧を通常ソースへ追加

`npm run codex:connect` で、公式Codex CLIのChatGPTサブスクログインと固定応答を試せる。専用D home、個別Cookie、同一Originの明示POST、モデルcatalog、失敗/未知結果時の自動再送拒否を備える。通常ホストの設定画面とVite proxyにも接続/進捗経路を追加した。接続できない任意CLI機能でホスト全体を起動不能にしない。

ChatGPT Proの実ログイン、8モデル取得、CLI再起動後の認証継続、gpt-6.1-solの実応答を確認済み。PC/狭幅（実測1336/520 CSS px）でモデル選択と再確認後の選択保持、進捗への遷移を確認した。実スマホの受入ではない。チェック項目率は **32%（9/28）**。根拠と残り19項目は[進捗台帳](negi-teams-development-progress.md)に集約する。

通常Taskへの実適用とnativeの権限・停止・所有の証明は未完了。今回の疎通テストがTask実行・既存未知結果の解決・schedulerの解放を行うことはない。従来の全ロードマップと受入条件を保持する。

## 2026-10-23 v82: 担当別nativeポリシーの送受信形式を整合（実行接続は未完）

**全体goal ACTIVE・常用未合格。計画70/実行47/モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch、2実repo・5作業日・10完結実Task、性能と利用者/実機受入を保持。実アカウント検証と通常Master/runtime有効化は保留。**

Task3を旧/2へ変換せず、元config/requestから担当・工程・モデル/profile/account・五設定のhash、read/write・network・tools、instructions/prompt/request、元期限を固定するnative /3 wire encoderを追加した。未知adapter/provider/parameter/toolは代替せず拒否する。このJSONはdataだけであり、署名原本・worktree claim・共有実行枠・account/process admissionや実行capabilityを発行しない。新しいruntime factoryとnative owned thread/turnへの接続は未実装。

D上のRust policy parser/predicatesと実TS出力を突き合わせ、初回は必須schema欠落で全入力が拒否される不一致を検出した。schemaの厳密一致、Windows path/alias・C1/Unicode・2048 UTF16上限、空thread ID・prompt境界を修正し、Node20件・server build、Rust16件、実TS→Rust23入力を確認した。wire相互運用と合成RPC判定の証拠であり、実providerやOS隔離の受入ではない。元失敗と前後hashを保持する。

旧V24 native sourceの全9010 fileを照合してDへコピーし、MXCにread/write×networkの明示modeとprivate-root denyを維持する投影候補を追加した。full core/app-serverへのpolicy統合、新entrypoint/package、元署名workflow/worktree/shared schedulerを認証する/3 factory、Windows PSEC実行は未受入。旧packageのmodel turn保留を維持する。Linux実workspaceの修正版8件と同じbinaryの全29件を確認し、通信を禁止する内部FS helperの互換性も修正した。初回の依存不足・監視前処理拒否・試験fixture不足の失敗記録を保持する。Linuxのpolicy投影/transport試験であり、Windows PSEC実行やfull core/runtime接続の合格には代用しない。

Docker不使用。元の初期commitはNode/PTYからClaude CLIを直接起動しDocker構成はない。大容量3領域は開発ビルド用でCLIログの保存/読込用ではない。新規home/temp/fixture/toolchain/build/証跡はD、Dの既存コンパイラーとビルドキャッシュを再利用し16 GiB監視上限を設ける。PC全体へ開発ライブラリをinstallせず、必要なUbuntu header/static libだけ公式debのhashを照合してDに展開した。監視はOS hard quotaではない。backendRequestCount=null/backendEgressMeasured=false。

根拠: D:\NegiTeamsBuild\task3-native-factory-v82-20261023 の各check terminal、cross-language-vectors-a2/receipts/run-summary.json、native-policy-tests、native-delta、VERIFICATION-SCOPE.md。既存dirty work・認証/MCP/Codex設定/Vaultと以下の過去文書bytesを保持し、commit/pushしない。

## 2026-10-23 v81: Task3共有履歴の読み取り内で原本検証を共有

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch、実repo/完結Task・継続利用・性能・利用者/実機受入を保持する。実アカウント検証と通常Master/runtime有効化は保留。**

V80の実Windows index付き合成Taskを使って、共有schedulerの純粋なreadを先に計測した。一担当のterminal履歴1件を読むだけでも、同じ登録原本を6回、入れ子の署名authority scopeを52回検証していた。FileSchedulerには、既存の二回の意味的replayとnative journal auditを囲むhost用read scopeを追加した。元scheduler・登録前のusingJournal reader・後の派生readerは同じ一度限りのverifier/scope登録を共有し、別hookへの差替えを拒否する。

Task3StepSchedulerは、このreadの間だけ同じrequestの完全な認証済み登録と同じ工程の署名付きterminalを共有する。各eventの完全work/header照合と原本anchor照合は残す。終了時にscopeを無効化し、進行中の原本読取をdrainしてから、元のreadRegistration・terminalEvidenceを独立して呼び直して完全な戻り値を比較し、全anchorも読み直す。最後にschedulerのraw bytes・stamp・親directory identityを再確認する。署名鍵や設定/原本の確認を省略せず、長寿命cacheや現在設定による置換を作らない。

scope中または終了後に継承したcallbackからの同じschedulerの再入read、append/claim/configure/repair/再登録とTask3 admission/closeを拒否する。incoming eventの検証・実行claim・provider開始・署名terminal保存・共有枠の解放はscope外の新しい境界に残す。unknownの枠保持・再送拒否・明示reconcile待ちも保持する。純粋なread scopeではconfiguration writer lockを取得しない。既存planner履歴はsourceStatusのstage inventory経路を保ち、現在のschedulerを再帰参照しない。

同じ不変profile driver・固定runtimeを使う別processのfresh fixtureで、変更前2回は5408.97/4731.18ms、変更後2回は3166.15/3189.52msだった。平均5070.08→3177.83ms、今回観測では約37.32%減。readRegistrationは6→2、入れ子のproof scopeは52→20、Python子起動は11のまま。入れ子時間は重複し、setup時間は別計測。各2標本の合成一担当readだけであり、無作為化・負荷統制・信頼区間・p95・backend/実機・普段使いの性能合格ではない。native helper起動等の残り費用を今後の性能調査へ残す。

既存scheduler/共有枠34件、新scope7件、実Windows indexと署名原本を使うclosing改変1件、三担当/unknown/停止の結合3件、workflow4件の計49件とD出力server buildを確認した。native改変試験ではaudit後に登録・terminal・保護鍵・共有binding anchorを変更してread拒否を確認し、writer内のclosing失敗でappendIntentや新規event/追加runtime呼出しが出ないことを確認した。合成plannerとprocess内工程runtimeであり、実provider/account/native model childではない。初回scope testの二回の意味的capture期待漏れとescaped callbackの同期throwを保持し、期待3箇所とPromise拒否の1箇所を修正してa2確認した。独立reviewの未修正P1/P2は0。

全体はPROGRESSであり、通常host/index/全独立reader/native per-role factory、待機queueのwakeとhost owner、固定検証/Review/人受入/反映・復旧/undo、明示unknown reconcile/handoff、全versionのaccount/provider上限、実repo完結Taskと継続利用・性能受入は未完了。backendRequestCount=null/backendEgressMeasured=falseを保持する。

Docker不使用、新規home/temp/fixture/build/証跡はD保存。初期commit e81fc9cc48b6b4765e2654c6863855b41179d651の38 filesにDocker/Compose/devcontainerはなく、Node/PTYからClaude CLIを直接起動していた。大きいNegiボリューム3個は後から追加したRust開発ビルド用で、CLIログ保存/読込のためではない。過去の2026-10-17整理・D移行記録を確認したが、今回Docker/WSL/容量設定は操作せず、現在の容量を過去値から推定しない。

根拠: D:\NegiTeamsBuild\task3-read-scope-v81-20261023 の source-acceptance-v81.json、source-delta-v81.json/.diff、profile-comparison-v81.json、read-scope-review-v81-a2.md、各check terminal.jsonとVERIFICATION-SCOPE.md。971個の他のbaseline fileを保持し、以前の文書bytesを以下に保持する。既存dirty work・認証/MCP/Codex設定/Vaultを保持し、commit/pushしない。

## 2026-10-23 v80: Task3工程を既存の共有実行枠へ接続

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch、実repo/完結Task・継続利用・性能・利用者/実機受入を保持する。実アカウント検証と通常Master/runtime有効化は保留。**

Task3の工程を /2 に変換せず、既存FileSchedulerの /3 variantとして追加した。統括・既存Taskと同じpath/journal・global/worker枠・checkout/resource排他を使う。担当名、profile/account/provider、policy/access、元configとstepを完全work hashに結び、元の登録をreplay/append/claimで再認証する。read-only担当もTask内の作業枠として数え、legacy自動pumpから /3 を取り出さない。account resourceの保守的排他は /3 同士だけであり、版をまたぐaccount/provider別上限の完成とはしない。

host用Task3StepSchedulerをworkflow runnerの工程受付前へ接続した。枠待ちではqueued/waiting-for-capacityを返し、workflowの実行claimとprovider callbackを作らない。元authority内に共有path/inodeのintent/originと工程anchorを保存し、別ledgerへの迂回・原本欠落・無断verifier差替えを拒否する。承認済みconfigのscheduler3Pathは元namespaceとして保持し、別の容量台帳は作らない。実行前にshared claimと元workflow requestを照合し、署名済み工程terminalが確認できた後だけ共有枠を返す。結果不明はactive枠を保持して再送・自動reconcileしない。停止はruntime/job/readを待ってからadmissionを閉じ、未確定枠のclean closeを拒否する。

独立reviewで、/3 verifierを新しいschedulerだけへ渡すと既存参照が履歴を読めなくなるP1を検出・修正した。元schedulerと登録前のusingJournal派生readerが同じ一度限りの登録cellを共有する。元のV2 callback/journalを保持し、異なるverifierへの切替は明示handoff待ちとする。同authority objectのfresh serviceは元callbackを共有する。通常hostの全ての独立reader/起動factoryへの設置はまだ行わず、接続済みと偽って有効化しない。

共有枠core4件、既存scheduler30件、workflow4件、署名付き登録・実Windows indexを使う結合3件の計41件と、D出力server buildを確認した。coreは合成journal/verifierだが、実子process二つの競合で一方だけがclaimし、fresh childもunknown枠を使えないことを確認した。結合は既存Task fixture ledgerに実RuntimeJournalInventoryを設け、合成resident blockerとの競合、元scheduler/既存readerの共存、三担当/二model・依存順、未署名terminal拒否、結果不明後のfresh object再送拒否、元binding欠落、停止時の署名interrupted保存と枠解放を確認した。途中成功は加算しない。planner/工程runtime/resident終端は合成で、実provider/account/native model child・実repo完結Taskや利用者受入ではない。

初回型narrow3箇所、core試験の空配列アクセス、初期native guard lock未作成、上記P1、三担当試験が保存配列順を実行順と誤認した失敗を保持して修正した。a2でbuild/core/既存回帰が通過し、最後はtestの依存順期待2箇所だけを直してa3結合3件を確認。product全6sourceとcoretestはa2から同一。review a1→a2/a3で未修正P1/P2は0。

host再起動・実native ACK欠落/電源断・全状態rollback・全versionのaccount/provider上限、実model/backend本人性・tool/network隔離・owned child停止、固定検証/Review/人受入/反映・復旧/undo、通常index/独立reader接続・待機queueのwake/host owner、明示reconcile/handoffと性能受入が残る。履歴ごとの原本再認証には費用があり、今回の合成試験時間をp95や高速化の証拠へ換算しない。backendRequestCount=null/backendEgressMeasured=falseを保持する。

Docker不使用、新規home/temp/fixture/build/証跡はD保存。根拠: D:\NegiTeamsBuild\task3-scheduler-v80-20261023 の source-acceptance-v80.json、source-delta-v80.json/.diff、各check terminal.json、scheduler-review-v80-a1〜a3.md、VERIFICATION-SCOPE.md。既存dirty work・認証/MCP/Codex設定/Vaultを保持し、commit/pushしない。以前の文書bytesを以下に保持する。

## 2026-10-23 v79: Task3専用の作業コピー準備と所有確認

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch、実repo/完結Task・継続利用・性能・利用者/実機受入を保持する。実アカウント検証と通常Master/runtime有効化は保留。**

登録済み /3 Taskの署名済み設定履歴・承認snapshot・source/compiler/Knowledgeを読み直し、承認時のbaseと設定から専用worktreeを準備するhost用APIを追加した。後のmodel設定や元ブランチの更新でTaskを置き換えず、元repoのworking/index/ignored/untrackedを保持する。旧 /2 capabilityへの変換や通常dispatchへの接続はない。

Gitは許可した環境・固定引数で動かし、no-checkoutのworktreeとindexを用意した後、一つのcat-file batchからhashを確かめた生blobを排他的に展開する。checkout/filter/hookを実行せず、無視されたcacheや未追跡ファイルは元repoから複製しない。symlink/gitlink・Windows不正path/別名・hardlink・過大データを保留する。上限は追跡10,000file・1file16MiB・合計128MiBで、これを超えるrepoの利用受入は未確認。

元runのintent/createdとpool外側のintent/originを保存し、元checkout・Git backlink/HEAD・祖先directoryのidentityを照合する。ignored/untrackedも含むraw走査で承認scopeを確認し、走査後にGit pins/markerとpool/hooks identityを再照合する。capability/claimは元objectだけ有効で、clone・重複claim・scope外変更・metadata改変は拒否し、利用者dataを消さない。途中intentや未知結果を自動削除・Git再実行で解決しない。claimはprocess内だけで、共有scheduler/native child所有やprovider起動権限を与えない。

隔離Git・署名付き登録fixtureの新規5件と、既存workflow4件・承認登録1件の計10件、D出力server buildを確認した。初期buildの未使用import/Buffer型、Git試験準備の--add不足/Windows側の不正path拒否、初回pool作成漏れは失敗記録を残して修正した。独立review a1のP1初回作成漏れとP2走査後の所有確認不足は修正後a2でsource上解消。途中の繰返し成功は加算しない。共有3sourceは既存回帰検証後に変えていない。

planner CLIは合成で、実provider/account/model dispatch・実repo完結Taskの証拠ではない。再openは同processのfresh objectであり、host再起動ではない。未完了intentはGit実行前に注入したもので、実Git timeout/native ACK欠落ではない。走査中のmetadata/directory交換競合は専用barrierで故障注入しておらず、閉じ再照合のsource reviewと順次改変試験まで。電源断・全状態rollback、部分Gitの明示復旧、共有scheduler3・実native factory/tool/network/停止、固定検証/Review/人受入/反映・復旧/undoは残る。

通常利用・履歴保存にDockerは不要。元のebi-teamもNodeからCLIを直接起動しており、Dockerは追加した開発用Rust build環境だった。今回Docker不使用、新規home/temp/fixture/build/証跡はD保存。根拠: D:\NegiTeamsBuild\task3-worktree-authority-v79-20261023 の source-acceptance-v79.json、source-delta-v79.json/.diff、各check terminal.json、worktree-review-v79-a1/a2.md、VERIFICATION-SCOPE.md。backendRequestCount=null/backendEgressMeasured=false、既存dirty work・認証/MCP/Codex設定/Vaultを保持し、commit/pushしない。以前の文書bytesを以下に保持する。

## 2026-10-23 v78: 承認済みTask3の工程別実行・結果保存を実装

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29と全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch、実repo/完結Task・継続利用・性能・利用者/実機受入を保持する。実アカウント検証と通常Master/runtime有効化は保留。**

承認・登録済みの /3 原本を読む専用workflow runnerを追加した。既存の固定二役 /2 runtimeへ変換せず、承認済み依存順に担当・binding・model/parameters/account・policy・contract/context digestを固定し、指定したcontextFromの保存済み出力だけを次工程へ渡す。読取担当のeffective filesystemはread-onlyのまま。実行前に登録原本を再照合し、runtimeへ承認用proof pathを渡さない。

元のrun領域にjournal作成intent/originと工程ごとの元入力anchorを保存し、専用root/keyのserver-execution署名付き受付をmodel callbackより先に公開する。元のroot/key欠落・部分公開・署名/結果改変は保留し、読取や同IDから作り直さない。native guardの解放を確認してから実行用requestを返し、結果は元のstep/intent/profile・thread/turnと宣言したoutputsへ署名して結び付ける。全工程が終わってもawaiting-verificationであり、人受入/実Task完結とはしない。

独立レビューで、結果不明後に同じruntimeへ別IDを受け付けるP1を検出し修正した。Promiseの終了と実行権限の不明状態を分け、登録読取・journal open/status・claim・実行・結果公開が不確定なら、新規runをruntime全体で封鎖する。同IDは状態確認だけを行う。既存原本の読取を確認した後のpreflightはlocal validationのみとし、process/providerを割り当てない。closeは新しい読取/開始を止め、進行中読取・job・adapter.closeを待つ。未確定claimや後処理失敗を正常終了へ換算しない。

結合3件と、停止処理の追加1件、D出力server buildを確認した。実際の署名付き計画出典→準備→人承認→登録を通した隔離fixtureで、三担当/二modelの順序・context・policy・deep freeze、同ID同job、状態確認非作成、結果/署名改変、元journal欠落、誤profileによる結果不明、受付receipt欠落時のanchor保持、再open後の再送/再preflightなし、別IDの受付拒否、非対応/利用条件変化、adapter closeのsticky failure、停止後の後続抑止とinterrupted保存を確認した。途中a1/a2の3件成功は加算しない。修正後a3の3件検証に続き、closeの同期例外もPromiseへ取り込み進行中job/readを待つ訂正を加え、該当停止試験1件と最終build a4を確認した。三件を検証した元source bytesも保存した。review a1→a4で未修正must-fixは0。

検証の計画CLIと工程runtimeは合成。工程runtimeはin-process host adapterであり、実provider/実account/実modelの適用ではない。再openはfresh service objectで、OS host再起動ではない。claim前のopen不確定はservice入口での合成報告を注入した検証で、実native acquire/release故障注入ではない。追加停止試験もauthority readを合成した独立したlifecycle確認で、実Task/native終了の証拠ではない。別ID検証は構文が正しい他IDを登録照会より前に拒否する確認で、二つ目の署名済みTaskを準備した証拠ではない。電源断耐久性、全証跡の同時rollback、複数host同時claim/共有capacityは未確認。

通常index/HTTP/schedulerへの登録と通常dispatchはまだ接続していない。Task3の専用worktree/owner capability、共有scheduler3、役割別の実native runtime factory/package、実account/provider観測・権限制御・停止証明、固定検証/Review/人受入/反映・復旧/undoが残る。既存TaskRuntimePackageのmodelTurnsEnabled:falseは保持した。callbackのprofile hash照合だけでbackend本人性やtool隔離を証明したとは扱わない。backendRequestCount=null/backendEgressMeasured=false、常用未合格を保持する。

新規home/temp/fixture/build/証跡はD保存、Docker不使用。根拠: D:\NegiTeamsBuild\task3-workflow-runner-v78-20261023 の source-acceptance-v78.json、source-delta-v78.json/.diff、check-workflow-a3/terminal.json、check-lifecycle-a1/terminal.json、check-build-a4/terminal.json、workflow-review-v78-a1〜a4.md、VERIFICATION-SCOPE.md。既存dirty work・認証/MCP/Codex設定/Vaultを保持し、commit/pushしない。以前の文書bytesを以下に保持する。

## 2026-10-23 v77: 通常画面の計画依頼・保存した依頼の状態確認を接続

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch・実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

統括チャットの「作業を計画」から認証付き /planning を開き、project・保存版の計画担当/modelを選び、依頼を送る入口を追加した。既存統括チャットとは別の画面・HTTP・安定したproject ownerを使い、会話を混ぜない。サーバーが登録済みの選択肢から元の設定・project・profileを解決し、browserからpath・実行コマンド・証明書を受け取らない。計画依頼の署名付き受付は、実行承認とは別のroot/key/domainで、モデル起動より前に保存する。

同じIDは元の依頼を照合して状態確認だけを行う。元の依頼が不明なら別IDでも同projectへ迂回できない。状態確認は元の入力・cwd/model/effort・登録owner・scheduler/turn原本と署名付き計画出典を照合し、残されたrunning記録だけから現在実行中と判断しない。完了したprovider応答と、署名付き計画案の保存成功を画面で区別する。確認リンクは認証したdraft UUIDから固定local pathだけを構成する。

browserはPOST前に元の依頼を保存する。応答破棄、再読込、404や不明応答の後はGET状態確認だけを行い、依頼を再送しない。確認済み終端後の「新しい依頼を作成」も入力を開くだけで、送信を押すまで新規ID/POSTを作らない。保存不能なら送信しない。対応していない担当/sourceの切替は引継ぎ待ちとして表示する。

独立レビューで検出した受付rootのnative解放失敗の取り落としを修正した。業務上の拒否とnative guard自体の失敗を分け、後者はstop/drain/closeへ保持する。primaryの追加確認では、起動待機中の利用条件変更を専用guardでopen・登録後・起動前・送信/source callbackへ合成した。受付中というだけでは、別の保存済みIDを未受付と返さない。indexの終了成功には、HTTP/各serviceの終了に加え、共有native lease登録が空であることも要求する。純粋な追加判定で、既存native acquire/releaseの実装は変えていない。実indexで異常終了を故障注入してexit1まで再現した証拠は今回に含めない。

重点検証20件（受付3、indexed状態読取7〔子試験を含む〕、HTTP2、計画service5、既存authoring/close結合3）に加え、終了判定のnative2件、D出力server build/client noEmitを確認した。同じcaseの途中の成功や繰返しは加算しない。serviceの最終busy訂正は不明依頼caseを単独で再確認し、native acquire/release自体は追加の純粋判定以外を保持した。実登録した隔離repoと合成CLIで異model/project・同担当の別依頼・新processの会話再開・再送拒否・元記録保持・終了競合を確認した。実repoの完結Taskや利用者受入へは換算しない。

planning-a1は4件が通過したが、実行中にDの検証ラッパーを変更し固定入力条件を破った。MAIN bytesは一致し、変更はラッパーだけだったと照合して正式受入から除外し、固定したa2で4件、availability追加後のa3で5件を確認した。初期受付a1のguard初期化失敗、browser a1のdriver内model未選択も記録を残して修正した。Browserプラグイン未導入のためbundled Playwrightと既存Chromiumを使用。1280x900/390x844で実ChatPanel入口→実ページ、送信応答破棄→再読込404→不明→明示状態確認→別の新規依頼を操作し、POST増加なし、入力保存不能、計画未保存の完了表示、文字列描画を確認した。pageerrorなし。consoleの失敗3件は意図した通信破棄・404・503で、スクリーンショットを実見した。

最終sourceの通常indexを別のWindows隔離fixtureで起動し、画面200・保留中catalog200/available:false・POST503/notAccepted・受付追加なし/元provider state不変を確認した。保守モードはplanning API503、authoring全dir/file不変。通常Masterのtool-policy保留を維持し、provider wireはこのfixtureで0件だった。これは通常の実provider全一巡・全体egressの証拠ではない。独立review a1〜a4の未修正must-fixは0。

現在は同時計画1件。明示source/profile handoff、追加ownerの保守・検査/復旧、Task3 owner/scheduler/runner/Review/通常dispatchは残る。N5/R3全体、常用・実account/provider/Task、性能・継続利用・利用者/実機受入は未合格。backendRequestCount=null/backendEgressMeasured=falseを保持する。

Docker不使用、新規home/temp/fixture/build/証跡はD保存。根拠: D:\NegiTeamsBuild\task3-planning-entry-v77-20261023 の source-acceptance-v77.json、最終source-delta、各terminal.json、startup-probe-a2/result.json、check-browser-a3/browser-result.json、planning-entry-review-v77-a1〜a4.md。既存dirty work・認証/MCP/Codex設定/Vaultを保持し、commit/pushしない。以前の文書bytesを以下に保持する。

## 2026-10-23 v76: 対象project専用の計画会話と保存設定leaseを接続

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch・実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

保存したproject・計画役・profileを固定するTask3PlannerSessionを追加し、通常indexのhost factoryへ接続した。project IDから決まる一つのMaster IDを、既存の共有stage/runtime inventoryへ明示登録する。元のMasterと同じscheduler/rootを使い、stray directoryを採用せず、部分登録を自動修復・削除しない。別projectでは別の会話・選択modelを使う。設定/sourceの変更で新しいIDを作らず、既存会話と異なる設定はprovider起動前に保留する。明示handoffは未実装。

元の署名済み設定leaseを起動・model処理・受理したtool callback・署名・終端保存まで保持する。内部callbackだけが元sourceを借用し、二重native acquireを避ける。独立呼出し・別source・解放後のscopeは拒否する。toolは選択projectの一覧・仕様読取・新Task3提案の三つだけで、legacy writer/dispatch/result注入を公開しない。本番adapterはregistered-tools-onlyとcontained launcherを維持し、実account/catalogの一致を要求する。試験用の合成adapterは本番factoryと別である。

独立監査で旧統括routerが第二の新規Task3 issuerになる経路を検出し、新規typed inputを専用project会話へ集約した。旧統括のTask2と、既存署名済みTask3の履歴読取は保持する。結果不明の同projectを別issuer/別owner IDで迂回しない。同じrequest UUIDの再送は新turnもwire送信も作らず保留する。対象projectだけの履歴sourceを、元の署名・設定・会話から再認証する。

起動中stopは登録・設定leaseの終了まで待つ。登録待機後とadapter起動前、送信・予約・source callbackでhostの許可を再確認する。idleでのexit/EOF/errorも保留し、最初の正しいsession eventを受け取ってからreadyへ進む。hostは取得中・生成済みの全sessionを追跡してcloseし、終了前に確定したcapture失敗も保持する。native sourceの解放不明を、adapter停止成功で打ち消さない。通常indexの終了処理はcleanup拒否時にexit 1を返す。解放失敗試験は実native scopeが戻った後の合成エラー注入であり、実際に壊れたnative releaseからの復旧を証明したものではない。

最新重点15件（設定lease2、共有indexed storeの専用owner/停止3、source→host→HTTP確認/承認/保留登録とclose3、既存出典7）とclient noEmit・D出力server buildが成功。合成CLI/accountと隔離した実Git fixtureで異なる二model・project固有tools・署名source・共有inventoryの整合・重複送信拒否・変更設定の起動拒否・元履歴保持を確認した。実アカウント・実ユーザー受入へ換算しない。各check中の951 MAINと固定runtime入力は前後一致。独立監査の未修正must-fixは0、primaryは実差分と試験を確認した。

初回session-a1はfixtureのturn directory不足で3失敗、a3は遅いevent取得を即時判定していたため1失敗/2成功だった。記録を保持し、directory初期化とsession handshakeを修正した。途中の成功・失敗・再試行・buildを最新15件へ加算しない。UI描画sourceは変更していない。indexのcleanup失敗による実process終了を今回の結合試験で再現したとは主張しない。

通常chat/HTTPの計画入力、専用会話のUIと保留状態表示、明示project/source/profile handoff、追加ownerのmaintenance/検査/復旧、Task3 owner/scheduler/runner/Review/通常dispatchは残る。現在はhost factoryと実domain結合のsource受入であり、N5/R3・常用合格ではない。全体の実repo/Task・五作業日/十完結Task・利用者/実機・性能条件も未合格。

Docker不使用、新規home/temp/fixture/build/証跡はD保存。根拠: D:\NegiTeamsBuild\task3-planner-owner-v76-20261023 の source-acceptance-v76.json、source-delta-v76-a5.diff、各terminal.json、planner-owner-review-v76-a1〜a4.md、multi-master-storage-seam-v76.md。backendRequestCount=null/backendEgressMeasured=false。既存dirty work・認証/MCP/Codex設定/Vaultを保持し、commit/pushしない。以前の文書bytesを以下に保持する。

## 2026-10-23 v75: 計画入力を対象projectと作業場所へ固定し、旧形式を履歴専用に分離

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch・実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

通常typed planning入口の調査で、現在のWS chatSendは固定したV2統括のmodel/effort/threadへ文字列を送るだけと確認した。別の計画担当を選ぶには、保存版とprojectに対応する専用session owner・会話/共有枠・generation leaseが必要で、共有統括へprefixを追加するだけでは足りない。この接続前に、既存/1入力がproject IDを含まず、実観測cwdと対象repoも照合していない問題を修正した。N5入口・自由切替を完成したという意味ではない。

修正前sourceで合成CLIと実登録した二つの隔離repoを使い、Aの入力/作業場所からBの署名付きdraft/sourceが保存されることを再現した。両repoの初期HEADと共通設定は同じで、別pathに登録している。これは計画出典の誤結合で、実行開始ではない。初回a1はB用Spec不足、a2はinitial setupへ二度saveしたfixture誤りで失敗したため保持し、実configuration upsertと二つのrepoを用いたa3で再現した。失敗分を修正後の成功件数へ加算しない。

新規入力は/2でprojectIdをcanonical prefixへ束縛する。routerはretained原本のprojectIdで対象を選び、その登録executionIdとtoolのprofile_idを比較する。modelの戻り値から対象を選び直さない。直接呼ぶlive issuerも/2の完全prefixを独立検証し、実観測cwdと登録repoを照合してから署名する。元のlive authority/account/model/会話、clean base、設定admission、終端照合と予約namespace保留を維持し、receipt schemaとcall由来ID/saltは変えない。

旧/1は同じ元formatterで原本bytes・元署名/会話/設定を認証し、履歴として読み直せる。/2履歴は署名されたcwdと元project登録のpathを比較し、現在のrepoやproviderを要求しない。旧/1を/2へ書き換えない。新しい準備とfreshな実行承認/登録では旧/1を拒否する。共通のhistorical verifyPlanner/readは保持する。既に署名したapprovalの不足公開bytesを戻す履歴復旧と、新しい意味検証を要する登録復旧を区別し、後者は旧入力を保留する。今後の/3 runnerもこのfresh gateを通す必要がある。

重点21件（planner出典7、通常source/service/HTTP結合1、router拒否地点を特定した結合1、準備8、専用実行承認4）とD出力server buildが成功。Bの実cwdでAのprefixを渡す試験と、BのprefixをAの実cwdへ渡す試験で二つの境界を分けた。直接issuerの旧入力拒否と、実native callbackのrouter固有の拒否理由も確認した。最初のcomposition2件のうちrouter caseは独立レビューで確認項目の不足を指摘され、実routerの例外を捕捉するassertionを追加して単独で再成功した。重複する古いrouter caseを21件へ加算しない。

修正前に実際に/1 sourceと/3 approved configを保存し、合成CLIを停止してfixtureを保持した。修正後のreaderで元repo pathを一時退避し、旧source/承認済みconfig/statusを読み直して同じhashを確認した。新しいstage/approval/registrationは拒否され、元repoを戻した後のfixture全dir/file bytesと、実行前後の944 MAIN/固定入力が一致した。再署名・モデル再送・provider再起動なし。実アカウントや実ユーザーの既存Taskで試した証拠には換算しない。

独立レビューの二つのproduct指摘は修正済みで、未修正product must-fixはない。primaryが実差分を照合し、指摘されたrouter試験の弱さも強化・再検証した。UIの描画sourceは変更していないためV74の画面確認を再実行していない。通常chat typed入力の構成・専用計画session owner・project別epoch/lease/handoffと、/3 owner/scheduler/runner/Review/dispatchは残る。実repo/Task・性能/継続利用・利用者/実機受入も未合格。通常Masterのtool isolation保留は外していない。

Docker不使用、追加出力/fixture/証跡はD保存。根拠: D:\NegiTeamsBuild\task3-planning-v75-20261023 の source-acceptance-v75.json、source-delta-v75.diff、各terminal.json、check-cross-project-before-a3/repro.json、check-legacy-replay-a1/legacy-replay-result.json、project-input-boundary-review-v75-a2.md、host-input-path.md。backendRequestCount=null/backendEgressMeasured=false。記録したroot PIDは終端後に全て不在。戻す場合は停止後に今回差分だけを照合し、全署名authority/元記録を保持する。旧readerは新/2を解釈できないため、accepted-sourceのreaderを保管して新記録を旧形式へ変換しない。以前の文書bytesを以下に保持する。

## 2026-10-23 v74: Task3の通常host/APIと確認・承認・登録画面を接続

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch・実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

通常indexed/versioned startupへTask3専用serviceを接続し、認証付き /task-plans/v3 と専用APIを追加した。画面で目的・範囲/相対変更ファイル・計画・合格条件・上限・仕様・全担当の指示/モデル/パラメーター・工程/引継ぎ・policyを確認する。準備preview/確定、実行設定preview/承認、登録は別の明示操作で、登録してもdispatchHeld:true/executionStarted:falseを維持する。privateなauthority path/accountRef/receiptを表示DTOへ渡さず、文字列はtextContentで描画する。GETは署名・準備・登録・復旧を行わない。

Brainのplanner参加者は、hostが保持したhash付きrequest原本の先頭typed headerから元の保存設定sourceを呼出しごとに固定する。元producerのlive call/account/model/会話/proposal検証を保持する。先頭以外・引用・壊れた/未対応の予約namespaceは旧形式へ降格せず保留する。通常chat UIからtyped planning inputを構成し共有Master profile/sessionを切替える入口は未実装であり、N5完了ではない。

独立レビューで、既存準備authorityのkey欠落時の再生成、V3 login復帰先の欠落、GET/POST両順序での古い状態による操作再開を修正した。既存storeは元key/必須dirが必要。HTTPは同じIDのwriterをbody読取前から予約し、readerとgenerationを照合して重なった状態読取を拒否する。応答不明時は画面操作をロックし、明示的な状態更新を要する。承認/登録の自動再送・自動復旧はしない。最終独立レビューに未修正must-fixはない。

重点50件（HTTP4、実source→service→HTTP結合1、planner出典5、既存auth/起動trace32、準備8）とD出力server buildが成功。三役/三工程・異モデル、明示操作ごとの独立署名、実行保留、previewで署名しないこと、V3 login復帰/入力拒否、状態競合、missing key再open、予約namespaceの実retained request経路を確認した。初回の並列実行では出典4成功/1native storage起動失敗、準備6成功/2fixture期限・native admission失敗があり、記録を保持した。同じsource/元の制限の単独実行で出典5/準備8が成功したが、負荷が正確な原因だったとは断定しない。繰返しや失敗分は50件に加算しない。

Browserプラグイン未導入のためbundled Playwrightを使用した。最初のEdgeはprivate D profileでもDevTools起動前に失敗し、記録を保持した。既存portable Chromiumで実ページと合成serviceを操作し、初期GETのみ→準備→承認→承認応答だけを破棄→操作ロック→明示状態更新→登録/実行保留まで成功。承認POSTは1回で再送なし。1280x900と390x844で横はみ出しなし、スクリーンショットを実見した。pageerrorなし、consoleは意図的な応答破棄によるnet::ERR_FAILEDが1件のみ。合成fixtureのブラウザ検証であり、利用者/実機受入ではない。

別のWindows隔離fixtureで実index.ts source/APIを起動し、Task3 startup phase完了・画面200・存在しない署名原本のstatus409を確認した。元の統括tool isolation保留・executionHeld:true・stage/runtime clean/bootstrap readyを維持し、provider wire0とprovider state bytes不変を確認。続く保守モードはTask3 status503、Task3初期化traceなし、authoring全dir/file bytes不変だった。通常全一巡や実providerを受け入れた証拠ではない。各check中の944 MAINは前後一致し、最後の変更はこの文書prefixだけ。記録したroot PIDは全て不在、各tool handleも終端を回収した。

専用/3 owner/scheduler/runner/Review・runtime dispatch、通常typed planning入口/profile/session選択、実account/backend/実repo Task・性能/継続利用・利用者/実機受入は残る。通常Masterの保留は外していない。Docker不使用、追加fixture/出力/証跡はD保存。元のebi-teamはNodeからCLIを直接起動しDockerは通常運用/ログ保存の要件ではない。

根拠: D:\NegiTeamsBuild\task3-host-v74-20261023 の source-acceptance-v74.json、source-delta-v74.diff、各terminal.json、startup-probe-a1/result.json、check-browser-a2/browser-result.json、independent-review-v74-a2.md。backendRequestCount=null/backendEgressMeasured=false。戻す場合も停止後に今回差分だけをpreimages/新規file一覧と照合し、署名authority/既存記録を削除しない。以前の文書bytesを以下に保持する。

## 2026-10-23 v73: Task3専用の実行承認・完全設定保存・保留付き登録を実装

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、五設定の通常dispatch・実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

Task3の準備確認から独立した実行承認serviceを追加した。完全な役割・工程・profile/adapter/provider/account/model/parameter・policy・元設定出典・catalog・契約/文脈・元の固定検証を承認対象へ束縛する。receipt依存のapprovedPlan/configSha256を署名前の対象から分け、同じ呼出しでHMAC認証したreceipt実bytesから最終/3 configを生成・保存する。catalogは自己hashを含まないcanonical core bytesで保存し、参照hashと一致させる。

新規承認・登録は、元の署名済み設定を現在のadmission内で固定し、実planner/source証跡・retained compiler・Knowledge/依存・clean baseを操作の前後で再検証する。履歴読取は元設定と独立したplanner署名/会話を再認証し、現在のdefaultsへ再解決しない。独立レビューで指摘された履歴planner検証漏れを修正した。新しいreceipt読取はbounded allocationとfile identity/nlink/time、同一認証bytes、署名keyの前後を照合する。署名前にもkeyを再確認する。

準備・実行承認・登録は別の署名domain/storeである。専用registryの成功はregistered:true/dispatchHeld:true/executionStarted:falseで、旧/2 scheduler・provider・Review writable rootへ登録しない。pending/署名/最終公開後の失敗を保持し、明示復旧は同じ署名済みbytesだけを完成する。承認publicationの履歴復旧と、現在のsemantic admissionを再度要する登録復旧を区別し、再署名・再計画・暗黙再送を行わない。既存keyが欠けた再openでは生成し直さない。

重点22件（専用service結合4、準備8、typed/旧config7、既存proof3）とD出力server buildが成功。三役/三工程・異モデル、同時確認、専用署名domainの取り違え、主要subject/保存config改変、proof/config hardlink、署名key交換/欠落、資料/Knowledge/設定変更の拒否、終端検証失敗の署名済みpending復旧、登録復旧時のdirty repo拒否を確認した。実executionSettings後継版v2とmodel/binding v2を保存しても、再openした旧承認/登録config全体が元のままになる。後継設定で新Taskを承認/実行する証拠には換算しない。

最初の結合試験は2成功/2失敗（テストのplannerファイル名誤り、最後のprojectのarchive禁止）だった。失敗記録を保持し、実ファイル名と有効な設定更新へ修正した。最新は結合4成功、その後1件を実後継設定検証へ強化して再成功。繰返しは22件へ加算しない。各check中の938 MAINと固定したruntime入力は前後一致。最後の変更はテスト1件の強化だけで、a2 build/準備/他3結合caseのproduct/fixtureは不変。fixtureは合成CLI/account/modelで、helperがfixtureを削除するため失敗tree保存は主張しない。log/manifest/旧reviewは保持した。

これはhost-only専用serviceのsource受入であり、通常HTTP/index/M3確認route・planner選択・owner/scheduler/runner/Reviewへの接続は未実装である。実ユーザー承認・通常dispatch・R3完了・常用合格ではない。独立レビューの未修正must-fixは0だが、読取中の差替え/肥大化の決定的競合、全crash地点、全ての会話原本欠落、protected通常構成の証明は残る。次は同じ完全/3設定と出典を保つ通常host/HTTP/画面の接続へ進む。元のツール隔離保留を外して通常一巡を再実行しない。

Docker不使用、追加証跡/fixture/buildはD保存。根拠: D:\NegiTeamsBuild\task3-approval-v73-20261023 の source-acceptance-v73.json、source-delta-v73.diff、各check terminal.json、independent-review-v73-a3.md。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-23 v72: 現行sourceの通常一巡は統括起動保留で停止、保留理由の表示を修正

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・五設定の通常dispatch・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

V71固定935 sourceで既存indexedCorrectionRestoreを実行した。元のTask300秒/HTTP180秒/driver1800秒と全操作・期待を保持し、通常host/APIと合成CLI置換を使ったが、初回Masterのexecution-ready待ちでexit1。stage/runtimeはclean、bootstrap ready、provider wireは空、provider thread/turnは0。試験中の935 MAINと依存入力は前後一致し、失敗fixture/ログを保存した。Task・修正・復元・採用へは到達しておらず、以前の通常v12成功を現行sourceの証拠に更新しない。

実際の最初の阻害条件はBrain.startのregistered-tools-only方針による常時保留である。固定TaskRuntimeFactoryのmodelTurnsEnabled:falseとは別で、既存fixtureのAppServerProcess置換より前に止まる。初期の静的調査はこの先行条件を見落としていたため、実API・ChatLog・sourceで訂正した。専用runtime rootはさらに後段の条件であり、今回は到達していない。保留を外す・fixtureから方針を削る・モデルを再送する対応は行っていない。

保留自体は正しかったが、Sessionが起動例外を吸収した結果、APIがログイン/設定確認の汎用文言を返していた。既知のツール制限例外を型で識別し、Sessionにhost-onlyの起動失敗を保持、確認起動の例外causeとして渡す。APIは既知の二つのError classだけから固定の安全な文言を選び、任意の例外本文・private path・account値を返さない。cleanup失敗はこの診断へ置換せず、通常の成功した新起動では古い失敗を消す。registry/chat snapshotの形式と、起動禁止・Codex自動再送禁止は維持する。

重点53件（起動診断/確認/設定競合5、Session lifecycle48）とD出力server buildが成功。最初の新しい回帰試験はCodex自動復帰を誤って期待したため4成功/1失敗となり、既存の自動復帰禁止を保持して通常Claude FakeBrainの再起動へ修正した。失敗分は最新5成功へ加算しない。別の新規Windows隔離fixtureで実indexed source APIを起動し、正しい保留文言・executionHeld:true・native inventory clean/bootstrap ready・provider wire0・provider状態bytes不変を確認して停止した。936 MAIN/runner/runtime入力は前後一致。この成功は保留診断の証拠であり、通常全一巡・provider・性能の合格ではない。48件/build後の変更は未参照の追加テストのみで、製品sourceは同一である。

独立した読取調査で、五設定とTask3のsemantic準備は存在するが、/3 config builder/Task3 classesに通常hostの呼出しがなく、通常review/confirm/runnerが固定二役/2のままと確認した。次の接続は保存版を固定した/3 review・固有承認domain・専用登録/実行であり、preparation receiptを実行承認へ流用したり任意workflowを/2へ変換しない。prepared/registered:false/executionStarted:falseを実態どおり保持する。これは実装済みdispatchではない。

current通常全一巡、実account/backend/provider/Task、五設定dispatch、R1全snapshot/native protected構成・6読取とwriterの合成、利用者/実機・継続利用・性能受入は未確認。Docker不使用、追加証跡/fixture/buildはD保存。根拠: D:\NegiTeamsBuild\r1-protected-read-v72-20261023 の source-acceptance-v72.json、normal-route-result-v72.json、startup-probe-a1/result.json、r3-normal-dispatch-gap-v72.md。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-23 v71: Task読取の契約検証を二回単位の短命プロセスへ限定し、起動費用を削減

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

private readonly認証の前後二回のstageだけを、同じ短命Pythonプロセスへ送る。開始/終了の認証は別プロセスであり、要求を跨ぐcache・source/権限/署名の省略・readonly範囲の一般化は導入しない。対象は監査した六つのsourceと正確なPython runtimeのdigestが一致する固定published契約だけで、各stageで実manifest/source/runtime/資料・Knowledge・依存inventoryを再検証する。通常load・承認・writerと未対応の過去compilerは元のfresh child経路を保持する。任意の過去codeやstdlib/global状態に対するfresh interpreter同等性は主張しない。

host-onlyの一回消費する設定object identityでreadonly呼出しだけに許可し、通常loadとの重複から権限を借りない。二回の順序/argv/nonce/id・UTF8・stdout/stderr上限・起動待ちを含む25秒期限を検査し、一度dispatchした失敗をfallback/再送しない。正常EOF後の実closeを認証完了前に待つ。timeoutはkill要求後にも別途終端を待ち、不明なら明示heldとterminal promiseを保持して新起動を止める。独立レビューの終了待ち不足と起動前のhold競合を修正し、起動直前の同期検査・捕捉された失敗のsticky拒否・実descendant pipeの回帰試験を追加した。以前の指摘/失敗を保存し、最新レビューはmust-fixなし。

重点54件（Python14・通信/終了16・認証10・Task状態/競合14）とD出力server buildが成功。初回の認証試験は9成功/1失敗で、拒否自体は正しかったが期待regexに実際の資料変更エラーがなかったため修正した。最新10成功へ加算しない。Python14件はPython source/testを全て同じに保ったa1、Node側は修正後の935入力を固定した証拠である。原資料/Knowledge変更の認証拒否、未対応過去版のfresh経路、誤応答/追加出力/期限/終了未確認・保留前に受付済みの新起動拒否を確認した。

固定sourceから新しいWindows隔離fixtureを作り、単独2,099ms、6並列5,203〜5,298msを観測した。認証は単独2・並列26のまま、実compiler pair processも2・26で、各sample群の全snapshot完了時に全close/exit0とroot PID不在を確認した。並列群内の個別snapshotと子processの対応時刻までは計測していない。fixture全file bytes/link target・選択identity/nlink/mode、MAIN935・runner/runtime入力は前後一致、読取中provider起動0。初期provider/account/固定検証・Review訂正入力は合成、setupでも同じclassを先行実行する診断であり、cold-start・前版との厳密な因果比較・p95/性能合格ではない。全snapshot/native protected Task構成・writer公平性への一般化も未合格のまま。

現在sourceの通常全一巡、実account/backend/provider/Task、五設定の通常dispatch、利用者/実機・継続利用・性能受入は未確認。Docker不使用、追加証跡/fixture/buildはD保存。元のebi-teamもNodeからCLIを直接起動し、Dockerは通常運用/ログ保存の要件ではない。根拠: D:\NegiTeamsBuild\r1-compiler-scope-v71-20261023 の source-acceptance-v71.json、profile-summary-v71.json、independent-compiler-pair-review-v71-a3.md。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-23 v70: Review差分のGit起動を非同期化し、並列表示中のサーバー停止を削減

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

Review差分のcaptureVersionedGitResultがGitを同期起動し、複数表示中にサーバーのevent loopを連続占有していた。execFileをawaitする構成へ変更し、異なる読取を進行可能にした。各capture内のコマンド順序、開始/終了のHEAD・patch・tracked/untrackedとfile hash再照合、環境filter/外部diff・textconv無効、20秒期限、160KB patch・10MB blob等の上限は維持する。tracked listのPromiseは各captureの初回/終了で別々に保持し、要求間で共有しない。非同期Nodeの正確な出力超過codeも既存の制限付きfallbackへ分類するが、通常の失敗/timeoutは伝播し、実binary判定とsection/全体上限を維持する。authority/native scopeの一般化・view cache/coalescingは導入しない。

同じ新規リポジトリで旧capture本体と比較し、6同時は旧3,703〜3,721ms、修正後838〜896msだった。旧版は静的import11箇所だけを絶対参照へ移し、本体は原本一致を確認した。出力と全repo bytes/link/選択identityは一致し、5ms timerの最大観測gapは旧約1.7秒から修正後約23〜26msへ減った。これは小さいtracked変更/untracked文書の有限比較で、production/p95や全Task時間の因果証明ではない。

修正後の新規Windows隔離fixtureでは、単独2,799ms、6並列8,930〜9,054msを観測した。authority-loadは単独2・並列26のままで、契約検証の重複費用は残る。全fixture file内容/link targetと選択identity/nlink/mode、MAIN933・runner/runtime入力は前後一致し、読取中provider起動0。初期provider/account/固定検証とReview訂正入力は合成、setupでも同じclassを先行実行する診断であり、cold-start/p95/常用合格へ換算しない。

重点23件（Git差分9・状態/終了/競合14）とD出力server buildが成功。新しい実6同時capture試験は2.1MB binary削除とuntracked文書の独立した正確な結果、元HEAD/index/config/status保持を確認した。既存のbinary復元・UTF-8 text拒否・属性・容量制限も保持。独立した実差分レビューと主担当確認でmust-fixなし。今回、Pythonのsite読込を抑える案は新規fixtureで出力一致したが短縮が十数ms程度で、製品へ採用しなかった。

変更前V69の別の新規fixtureで、実native guard下の6読取/13境界と、同rootのprotected generic receipt writerが完了した（writer待ち12,687ms）。元bytes/link/選択identityを保持し、許可した署名receipt1件だけ追加した。legacy Task署名と別の合成secretのwriterという境界があり、production protected Task/Review/訂正/通知の全構成・FIFO/一般的なstarvation不在は未証明。全snapshot共有化のgateは引き続き未合格。current通常全一巡、実account/backend/provider/Task、五設定の通常dispatch、利用者/実機・継続利用・性能受入も未確認。Docker不使用、新規証跡/fixture/buildはD保存。根拠: D:\NegiTeamsBuild\r1-read-batch-v70-20261023。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-23 v69: 変更のないReviewの単独Task表示で検証境界の重複を削減

**常用合格前・全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証と通常runtime/Master有効化は保留する。**

公開snapshot自身の呼び出しで、現在のReview・manifest・bindingsと認証済み準備が一致し、読取が単独・Review操作待ちなしの場合だけ、最終pure projectionを同じreadonly境界内で実行する。終了照合をawaitしてから条件を再確認し、同期的に準備を消費して返す。再bind・追加reader・保留操作・closeは、元のreadonly外ensureReviewと独立した最終照合へ戻す。append/署名/register/providerをreadonlyへ移さず、呼出しを跨ぐcacheや全snapshot/master-storage/並列summaryへの一般化は導入しない。

独立レビューで、読取数1だけでは内部resultSourceが別の公開readerの適格性を借りられる欠落を検出した。公開snapshotのみから渡す呼出し単位のopt-inを前後両検査へ追加し、内部fallback・resultSnapshot・再帰pure projectionは既定falseに保つ。重複呼出しの再現試験はreadonly外ensureReview2回・合計3境界・原本/成果/起動数の保持を要求する。修正後の独立レビューでmust-fixなし。結果通知のpublish直前stillCurrentによる別の新しいsource照合は維持した。

最新重点14件とD出力server buildが成功し、各実行のMAIN933入力は前後一致した。単独1境界/次要求は新境界、rebind・6読取・close・終了照合拒否、後発Review操作/readerのfallbackを確認。初回REDと途中11成功/2失敗のログ/fixture/初回監査指摘を保存し、最新14件へ加算しない。途中失敗の計数はbackground pumpを除く呼出し内ALSと元の復帰経路の正確な3境界へ修正し、署名/原本/成果の要求は保持した。

固定sourceから新しいWindows隔離fixtureを作り、単独2,531ms、6並列9,289〜9,802msを観測した。単独authority-loadは2回（前回診断は4回）、6並列は26回。fixtureの全file内容/link targetと選択したidentity/nlink/modeが不変、読取中provider起動0、MAIN/runner/runtime入力前後一致。初期provider/account/固定検証・Review訂正入力は合成で、setupでも同じclassを先行実行する診断標本。cold-start・厳密な因果比較・p95・性能合格へ換算しない。単独でも一覧/詳細2秒の目標を超え、並列費用は未解消。native protected六読取/writer待機の証拠は未追加で、一般化のgateを保つ。

現在sourceの通常全一巡、実account/backend/provider/Task、五設定の通常dispatch、利用者/実機・継続利用・性能受入は未確認。Dockerを使わず、追加証跡/fixture/buildはD保存。根拠: D:\NegiTeamsBuild\r1-stable-read-v69-20261023 の source-acceptance-v69.json、profile-summary-v69.json、independent-stable-read-review-v69-a3.md。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-23 v68: R1の読取費用を再計測し、結果通知内の台帳再生を1回削減

**常用合格前。全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を維持する。実アカウント検証と通常runtime/Master有効化は保留する。**

現在の固定sourceで新しい隔離fixtureを作り、単独1件は5,503ms、6並列は11,352〜12,078msを観測した。全fixture file内容・link targetと選択したfile identity/nlink/modeが不変、読取中のprovider起動0、MAIN933 filesとrunner/runtime入力も前後一致した。初期provider/account/固定検証とReview訂正入力は合成で、setupで同じclassを先行実行する診断標本である。cold-start・変更前後の因果帰属・p95・性能gateへ換算しない。Python標準library/OS module全体やACL/全reparse tagは固定していない。

単独標本のauthority-loadは4回で各約0.96〜1.10秒、Task replayは約44〜47ms、Review snapshotは約1.25秒だった。inclusive時間は合算しない。retained compilerの追加profileは同一出力とfixture不変を確認し、plain実行約0.37秒だった。前後のVault/署名照合を省く最適化は導入しない。大きい秒単位の費用とfresh通常全一巡の確認は残る。

結果通知のresultSourceでは、snapshotで確認済みのTask状態と最終scheduler entryを同じ呼び出し内で渡し、直後の余分なTask全再生とscheduler再読を省いた。公開snapshotの返却形式・HTTP/永続schemaは維持する。authority終了とscheduler読取が成功した時だけ値を使い、失敗時は元の新しい署名付き読取へ戻す。再帰したReview同期の終了失敗でも値を破棄し、source自体の欠落とstate:null/entry:nullを区別する。呼出しを跨ぐcacheは設けず、公開直前のstillCurrentによる別のresultSource照合は維持した。

変更前に1呼出し2回のTask再生をREDで確認し、変更後は1回・別呼出しでは新しい再生・破損後の拒否を検証した。終了照合の一時/継続失敗とscheduler署名失敗のfallbackも確認。最新重点11件と結果保存17件、client/server noEmitとD出力のserver buildが成功した。既存の終了失敗注入テストは内部返却値の包みに追従させ、同じ終了境界で実際に拒否されたことを保持する。最初の重点試験10成功/1失敗とfixture/ログは保存済みで、最新28件へ加算しない。

独立レビューはproduct差分にmust-fixなし。source取得とpublish再照合の間に署名付きrevision更新を挟むservice統合競合は未追加で、一般のsource変更拒否と独立再読の試験をその専用競合の成功へ換算しない。今回の修正は通知内の小さい重複削減であり、秒単位のR1遅延や採用POST/Task GET速度が改善した証拠ではない。実account/backend/provider、current sourceの通常全一巡・実repo Task・利用者/実機・継続利用・性能受入は未確認。Dockerビルド不要、追加証跡とfixtureはD保存。根拠: D:\NegiTeamsBuild\r1-read-performance-v68-20261022。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-22 v67: 別接続callbackの所有権と管理origin制約を合成統合検証

**常用合格前。全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証は利用者指定で保留する。**

合成専用featureのapp-serverへ追加loopback RPC接続とprivate managed設定の入口を設けた。通常版は引数を受け付けず、既存descriptor/CLI互換性とproduction targetへのfeature混入拒否6件を維持する。独立レビューで見つかったrequirements siblingの外部symlink参照は、canonicalな隣接ファイルとruntime内への一致検査で修正した。これは管理テスト入力の静的な経路制約で、並行差替え・全ACL/metadata検証を証明しない。

修正版native-a2の全9,020ソース一致付きoffline Windowsビルドは終了0。全18合成ケースが成功した。ownerのcallback発行後に実際の別WebSocket接続を作り、同じ応答IDを送っても完了しないことを両接続の処理barrierで確認し、ownerの応答だけで完了・model入力/保存履歴へ反映した。完了後の別接続からの再送も新turnを作らない。管理origin不一致は正確なエラーとmodel POST 0、一致は2POST/完了、実symlink逸脱はHTTP/DB作成前の拒否を確認した。従来14件の競合・再起動・履歴・停止/エラー・ツール/経路拒否も維持。全19子processは自然終了しowned Jobが空、元source/config不変・runtime authなし。client RPC listenerとfixture readerの終了も確認した。

最初のnative-a1とF8指摘、合成synthetic-a1の17件成功後の終了処理失敗を保持する。再試行前にfixtureの受信threadを明示起床してjoinし、Windowsのrefused-connect観測待ちを1秒から5秒へ修正した。timeout/10035を成功扱いせず、実connection-refusedだけを許す。修正版fixtureと同じnative-a2を使うsynthetic-a2の全18成功が採用根拠。HTTP単体5件はP63由来証跡の引継ぎ、新規単体実行0。

独立レビュー・主担当の実差分/終端/証跡照合後、[V67追補パッチとmanifest](../tools/negi-resident-execution-source/README.md)だけをMAINへ保存した。V66比2ファイル変更、残り9,018と両lockは不変。通常provider WebSocket・全体egress・実account/provider/Task・性能/利用者/実機受入は未確認で、通常runtime/Master登録は保留。Dockerは追加した開発ビルド用で、元のNode/CLI起動や日常の履歴保存には不要。大きなソース/PE/cacheはDに保存する。根拠: D:\NegiTeamsBuild\resident-connection-boundary-v67-20261022 の native-verification-v67-a2/result.json、synthetic-a2/result.json、独立review各文書。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-22 v66: 確定したworkspace拒否の再接続を廃止、一時障害の復帰を確認

**常用合格前。全体goal ACTIVE。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証は利用者指定で保留する。**

residentの認証/送信先拒否を一時的IO障害と混同して5回再接続していた処理を修正した。installed resident executionとReadOnlyFileの両条件でだけ、確定したアカウント/経路エラーを再試行しないInvalidRequestへ分類する。通信・timeout・設定読込・cancel/shutdownの既存再試行、通常nonresidentの分類、認証/設定世代と経路検査を維持する。拒否後の別送信先への迂回や認証更新は加えない。

全9,020ソース一致付きoffline Windows通常/合成ビルド終了0、production feature混入拒否6件と通常descriptor/CLI互換性を確認した。合成HTTP/SSE全14ケースが成功。経路不正/欠落/重複/401の4件はdiscovery 6回から1回、再接続通知5回から0回になり、正確な拒否理由とmodel POST 0件を維持した。追加した503→200では1回再試行し、成功したdiscoveryの後だけ2件のmodel POST・callback応答・turn完了へ進んだ。全15子processは自然終了しowned Jobが空、元source/config不変・runtime authなし。USの競合・履歴・中断/エラー・古いcallback拒否・process再起動後の再開も通過した。これは有限fixtureの証拠で、p95や常用性能の合格ではない。

独立レビューと主担当の実差分/終端照合後、[V66追補パッチとmanifest](../tools/negi-resident-execution-source/README.md)だけをMAINへ保存した。V65比変更2ファイル、残り9,018と両Cargo.lockは不変。HTTP単体5件は元P63 PE/logの引継ぎで新規単体実行0。過去の失敗結果は保持する。大きなソース/PE/cacheはD保存、Dockerの開発専用・容量監視と通常利用非依存の方針を維持する。

現stdioホストでは別ConnectionIdの偽装JSONは所有権検証にならず、管理requirementsもruntime/envだけでは注入できないことを調査した。これら2件は未検証のまま、専用の合成テスト経路が必要。通常WebSocket・全体egress・実account/provider・実Task・利用者/実機受入も未確認で、通常runtime/Master登録は保留。根拠: D:\NegiTeamsBuild\resident-routing-errors-v66-20261022 の native-verification-v66/result.json、synthetic-a1/result.json、independent-routing-denial-review-v66.md、BOUNDARY-GAPS.md。backendRequestCount=null/backendEgressMeasured=false。以前の文書bytesを以下に保持する。

## 2026-10-22 v65: ネイティブ候補の保存・再開と12ツール広告を合成統合検証

**常用合格前。全体goal ACTIVE、計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、実repo/Task・性能/継続利用/利用者・実機受入を保持する。実アカウント検証は利用者指定で保留する。**

合成統合で見つかった3点を修正した。旧HTTP builderの実際の送信経路へテスト用TLS設定と非偽装markerを渡す。resident executionだけ専用DBで履歴を保存し、CODEX_HOME/SQLite homeを起動時に固定したruntimeへ照合する。catalogがCodeModeOnlyでも、許可済み12個のbroker関数をDirectで広告する。通常のbuiltin/wrapper拒否、認証/設定世代・turn/callback権限は維持した。

全9,020ソース照合付きoffline Windowsの通常/合成専用ビルドが終了0。既定descriptor/CLI互換性・診断時DB非作成と、6個のproduction targetによるテストfeature混入拒否を確認した。合成HTTP/SSE 13ケースが成功し、USでは会話・callback・完了/エラー/中断・古いcallback拒否・新processで保存履歴を再開し新turnを完了した。SQL-home拒否2件は期待exit1、残りと再起動分はexit0、全14子processは自然終了しowned Jobが空になった。元source/config不変・runtime authなしも照合した。

identity不一致/redirect/信頼しないCA、workspace不正/欠落/重複/401ではmodel POST 0件。workspace拒否時は既定の初回+5回の読取再試行を正確に確認したが、決定的拒否でも再接続表示を出す遅延改善は残る。旧失敗suiteは失敗のまま保持した。HTTP単体5件は同一実装のP63-origin PE/log証跡の引継ぎであり、V65で新たに実行した単体件数は0。実backendや通常WebSocket、OS全体のegressを確認した証拠にはしない。

独立レビューと主担当の実差分/証跡照合後、[V65追補ソースパッチとmanifest](../tools/negi-resident-execution-source/README.md)を保存した。V61比18変更+4追加、残り8,998と両Cargo.lockは不変。小さい差分だけをMAINに置き、大きなソース/PE/cacheはDに置く。原型ebi-teamはNodeからCLIを直接起動し、今回のDockerは開発中のRustビルド用で、普段の起動・CLI・履歴保存の必須構成ではない。容量上限なし旧build入口の停止と既存cache/容量監視の方針を保持する。

通常runtime/Masterの登録・有効化は保留。foreign connection/managed required-origin conflictの統合、実Task・実account・利用者/実機・性能受入は未確認。根拠: D:\NegiTeamsBuild\resident-tool-advertisement-v65-20261022 の native-verification-v65/result.json、synthetic-a2/result.json、final-review-v65.md、primary-input-verification-v65.json。backendRequestCount=null/backendEgressMeasured=false。既存文書の全bytesを以下に保持する。

## 2026-10-22: 容量上限なしの旧build入口を停止

再膨張防止のため、`tools/negi-host-provider-harness/build-windows.ps1` の旧clone/volume/build経路を除去した。引数を受けても外部commandやファイル作成より前に理由付きで停止する。旧READMEのEドライブへの新規build例も、D保存・既存cache共有・容量監視付き手順の説明へ更新した。旧ソースと文書はD上に原本を保存した。これは旧harnessの停止であり、新residentを通常利用へ登録する変更ではない。

Docker保存先Dと旧E VHDの除去、再生成可能cacheの整理を維持する。実行中buildのcache・他projectのDB・ゲームデータは削除しない。現行guarded buildの一件制限、source RO/network none、CPU 2・メモリ8 GiB、cache上限とD空き条件は維持する。常用時の製品全体の容量/performance受入は未合格である。

V61はWindows関連64テストと診断descriptorを通過した。さらに通常candidate PEの新規processで、使える認証を持たない合成sourceから認証前RPC拒否等20項目を確認した（child exit0、owned Job activeProcesses0、source全bytes/config不変、runtime authなし）。認証成功後のmodel/callback/中断一巡は未確認。全体goal ACTIVE・全ロードマップ/利用者受入を保持し、実アカウント検証は利用者指定の保留を継続する。

根拠: `D:\NegiTeamsBuild\retire-unbounded-build-v62-20261022` と `D:\NegiTeamsBuild\resident-routing-v61-20261022\pre-identity-smoke-a2/result.json`。commit/push・通常runtime登録・認証/MCP/Vault変更なし。backendRequestCount=null/backendEgressMeasured=false。

以下の履歴は全bytes保持する。

## 2026-10-22 v61: 通常residentのworkspace読取を修正

**常用合格前。全体goal ACTIVE、計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR、性能/継続利用/利用者受入を保持する。実アカウント検証は利用者指定で保留する。**

通常モデル要求がworkspace routingへ進むと、quiet startupの既存処理が読取を拒否して停止する不具合を修正した。確認済みアカウント・resident execution・ReadOnlyFile・明示的なrouting要求の全条件がある場合だけ、読取専用のdiscoveryを進める。元のアカウント/設定世代、再読込、必須origin照合、選択workspaceの送信先とus/us_crヘッダーを保持し、送信先のfirst-party HTTPS検査とリダイレクト拒否を追加した。credential refreshはresidentの既存拒否を維持する。

最初の固定宛先へ迂回する案はworkspace制約を失うP1としてレビューで検出し、不採用にした。修正版を再レビューして当該P1を閉鎖し、対象範囲のmust-fixなしを確認した。全9,016ソースの前後一致付きoffline Windowsビルド終了0、追加routing17件を含む関連64件と既定診断descriptorが成功した。source差分4ファイル、残り9,012ファイルとCargo.lockは不変。実account・モデルbackend・app-server全経路を通した成功へ換算しない。

小さな[追補ソースパッチとmanifest](../tools/negi-resident-execution-source/README.md)をMAINへ保存した。大きなソース/PE/cacheはDに保持し、既存V60パッチ・manifestとV53診断runtimeは変更しない。通常Masterのfactory/toolpolicy登録は保留のまま。次は専用テストバイナリでidentity・workspace discovery・model streaming・callback・完了/中断を通すfresh-process合成統合検証へ進む。runtimeにテスト用切替を追加しない。

根拠: D:\NegiTeamsBuild\resident-routing-v61-20261022 の native-a1-terminal.json、native-a1-tests/result.json、native-a1-delta.json、independent-routing-review-v61-a2.md、NEXT-E2E.md。Dockerの事前確認は一度read-only容量取得timeoutで拒否し、再観測成功後に同じ上限で実行した。上限緩和・新volume作成・認証/MCP/Vault変更・commit/pushはない。backendRequestCount=null/backendEgressMeasured=falseを保持する。

以下の履歴を全bytes保持する。

## 2026-10-22 v60: ネイティブのアカウント・ターン権限を実装、合成単体検証を完了

**Codex代替の常用合格前。全体goal ACTIVE、計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR・性能/継続利用/利用者受入を保持する。実アカウント検証は利用者指定で保留する。**

専用のcredential source/runtime引数を与えた場合だけReadOnlyFileを使うネイティブ候補を追加した。固定backend identityの確認後にアカウントを束縛し、nativeが所有する非直列化capabilityをCoreへ渡す。Core生成のsubmission IDへqueue前に束縛し、StartIfIdleだけを許可する。provider要求はthread/turn一致、dynamic callbackは接続owner・thread/turn・generation/nonce一致を検査し、完了時に権限を失効させる。通常/scoped認証はcached ChatGPT AuthManagerのaccount/user/workspaceに固定し、external/env/API key/workload/gateway/custom providerへの代替を拒否する。既定の診断モードはcredentials/model execution無効を維持する。

既存の固定Docker image/cacheと容量監視を使ったoffline Windowsビルドが終了0、全9,016ファイルの前後hashが一致した。追加の認証・権限13件と既存回帰23件の計36件、既定診断descriptor確認が成功した。初回provider型不一致と、最後の検証スクリプトのJSON階層指定誤りはログを保持して修正した。後者はnativeの失敗ではなく、成功済み36件を再実行せず保存した各exact-case出力とdescriptorを照合した。独立ソースレビューはmust-fixなしで、fresh-processのapp-server横断合成統合テストが未確認という指摘を保持する。

再現用の小さな[ソースパッチと固定manifest](../tools/negi-resident-execution-source/README.md)をMAINへ保存した。変更12ファイル、9,004ファイルとCargo.lockは不変。大きな元ソースと生成PEはDに保持し、既存の固定診断PEは変更しない。この保存はruntime登録・通常起動の許可ではなく、residentMasterToolPolicy/factoryの保留を解除しない。実provider/account/TaskやOS network isolationを証明せず、backendRequestCount=null/backendEgressMeasured=falseを維持する。

次は本番PEにテスト用切替を追加せず、専用テストバイナリと固定境界の合成transportで、identity→同時turn/start→provider metadata→owner callback→完了/失敗/中断後の次turnを検証する。実repo・五設定の実dispatch・通常一巡/復旧/性能・M3/Windows運用と継続利用の合格条件は残る。根拠: D:\NegiTeamsBuild\resident-turn-authority-v60-20261017 の native-a3-terminal.json、native-a3-tests/result.json、current-state-20261022.json、independent-native-review-v60-a1.md。認証/MCP/Vault設定の変更、commit/pushはない。

以下の履歴を全bytes保持する。

## 2026-10-17 v59: 同じ実root・stdioの照合を通常codecへ接続

**Codex代替としての常用合格前。全体goal ACTIVE、計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CR・性能と継続利用の合格条件を保持。実アカウント検証は利用者指定で保留する。**

AppServerProcess.launchContainedでrootAttestationを要求した場合、実WindowsProcessTreeが所有する元のstdout/stdinへ一度だけleaseを結び、通常CodexAppServerClientの既存codecをguard付き接続で使うようにした。別parserや外部codecへ切り替えず、各RPCの書込前/応答後、host dynamic toolの処理前/後、応答の書込前にfresh root challengeを行い、同期write/通知時にも元接続のlivenessを確認する。fresh challengeは各呼び出しごとに実行し、cache/coalesceせず直列化する。RPC応答の待機やhost処理全体は直列化しない。重複callのcached replyも新たに照合し、write待ちqueueは256件に制限する。

照合中にturnが完了した場合は、元のopaque dynamic call capability・thread/turn/call・引数をhost処理直前に再照合して、古い呼び出しの副作用を開始しない。元のresident metadata観測契約を変更せず、別のactive scope照合を追加した。コピーしたproof JSONや別streamのtreeはleaseを取得できない。一般のguard portはcodec合成用で、runtime/account/toolの許可能力ではない。

明示stopの前に停止条件の全範囲を検査し、その後に正常終了待ちへ移す。予期しないEOF・公開client.close・root終了・timeout・照合失敗では元treeを停止し、Job0でもconnection failureをAppServerExit.errorへ残す。後からstopしても先の不確実性を消さない。close observerの例外もcleanupを妨げない。一方、対応ID付きの正しいJSON-RPC errorは型で区別し、応答後のfresh照合を通して通常のremote rejectionとして返す。message文字列から分類せず、正常な拒否だけでHOME fenceを汚染しない。

新18件と既存transport/process/async/toolholdを合わせた42件、通常client全52件、専用HOMEの12件の計106件が成功。server/test strict型と最終server buildも成功。実V53固定PE・空のD専用HOMEで通常clientのinitializeとfresh root照合を実行し、既知のmodel/list拒否後の明示停止はclean、公開client.closeと自然EOFはJob0でもerrorとなる3経路を確認した。過大stop期限の拒否後も自然EOFを正常停止に誤分類しない。model/listは固定diagnostic hostがdispatch前に拒否し、実model turnやアカウント検証は行っていない。実Job証拠はDに保持する。

独立レビューで検出した予期しない終了の扱い、並列challenge競合、remote error分類、observer例外、無効stop期限、initialized書込失敗を修正した。最終checkはchecks-a7/session80382（42件・型）とchecks-a8/session71821（52件/12件/build）、ともにterminal0。新たなDocker/Rust build・volume・PEコピー、実.env/auth/MCP/Vault変更、commit/pushはない。元920入力の対象source3ファイルと文書2ファイル以外を保持し、新規はguarded codecとtestの2件。旧文書は全bytesを保持する。

通常productionのresidentMasterToolPolicyは引き続き起動前に拒否し、v58の専用HOME factoryも未登録rootAttestationを拒否する。今回のroot照合は実効tool/MCP/web policy、broker schema/callback署名、credential/account admission、既存HOME来歴、OS network sandbox/ACLを証明しない。次の実装は別のnative通常execution profileと、ReadOnlyFile credential source・account/thread/turnへ束縛するserver-owned capabilityを通常provider requestとcallbackへ接続すること。型/Job/codecの成功をその許可へ換算しない。

R1通常一巡/復旧/速度、R2実repo、R3実dispatch、R4〜R7、起動15秒・受付p95 1秒・一覧詳細p95 2秒・1000runs/10000events、2実repo/5作業日/10完結実Task・利用者/実機受入は未合格。backendRequestCount=null/backendEgressMeasured=falseを維持する。根拠: D:\NegiTeamsBuild\master-bound-protocol-v59-20261017。以下の履歴を全bytes保持する。

## 2026-10-17 v58: 通常Masterの専用HOMEとWindows使用権を接続

**Codex代替の常用合格前。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CRと全体goal ACTIVEを保持。実アカウント検証は利用者指定により保留する。**

通常codexMasterLaunchOptionsとindexの固定/初回設定経路に、host環境のNEGI_MASTER_RUNTIME_ROOTと統括IDで専用HOMEを用意する非同期factoryを接続した。constructorにはファイル作成・process起動の副作用がない。永続HOME/会話履歴は統括ごとに固定し、bootstrap/tmp/profile/appdata/evidenceは起動ごとに分ける。親の認証環境をmodel childへ継承せず、固定設定の不一致や参照先のある保存場所は上書きせず拒否する。実際の.env/auth/MCP設定は変更していない。

同じHOMEの同時利用には既存のWindows native storage guardを再利用した。Node FileHandleとwxファイルだけではshare-deleteで記録を改名できるため不十分であることを独立レビューで検出し、親process所有のdeny-write/delete handleと永続起動記録を併用する形に修正した。別processの競合拒否と、native解放helperが起動できない場合の記録保持を検証した。Job0/設定整合性/native解放が不明な場合は元の使用権と記録を保持し、自動で次のprocessを起動しない。BrainはAppServerLaunchHeldErrorをstart/stop/明示retryに引き継ぐ。

新12件と既存async launch10件・launch設定1件・tool hold3件の26件、通常Brain全40件、AppServerProcess4件の計70件が成功。server noEmit・対象test strict型・server buildも成功。実Windows Job試験はNode合成stdioを2回起動し、同じCODEX_HOMEの合成履歴を保持し、起動ごとの一時領域切替えと各Job0終了を確認した。実Job証拠はD packet内に保持し、Job0をsupervisor process終了と誤認して即時削除しない。初回の型不一致と証拠削除の競合は修正して再検証し、失敗ログも残した。

このfactoryは実root/stdioの継続証明、credential capability、account provenance、broker/callback authority、実効tool/MCP/web制限を生成しない。既存HOMEのmarkerは構造検査で追加ファイルの出自を認証しない。residentMasterToolPolicyの通常起動保留を維持し、設定追加/Job0/合成試験を保留解除に使わない。使用権の取得失敗も既存APIが既知競合と不確実性を区別しないため当該hostで保守的に保留する。復旧UI・run/stageの自動整理は残課題。

次は実runtimeのcredential capabilityとbroker/callback、同じprocess/stdioへ結び付く継続proofを、実アカウントを使わないfixtureから実装する。R1通常一巡/復旧/性能、R2実repo、R3実dispatch、R4〜R7、2実repo/5作業日/10完結実Task/利用者受入、起動15秒・受付p95 1秒・一覧詳細p95 2秒・1000runs/10000eventsは未合格。詳細は[保存先と保留](ops/resident-master-storage.md)、D:\NegiTeamsBuild\master-private-home-v58-20261017を参照する。

## 2026-10-17 v57: 通常Brainの非同期起動と停止待機を接続

**Codex代替の常用合格前。計画70・実行47・モデル設計29、全R1〜R7/S01〜S12・Phase/NT/CRと全体goal ACTIVEを保持。実アカウント検証は利用者指定により保留する。**

通常CodexAppServerBrainのhost-owned launch callbackを同期/Promiseの両方に対応させた。起動準備中の停止は元factoryにAbortSignalを通知し、その同じPromiseの終了を待つ。停止後にownerが返ってもinitialize前に拒否し、同ownerのstopを1回共有して終了まで待つ。Abortを終了の証拠にせず、factory失敗から別processを起動しない。stop失敗は同じrejectionで保持し、開始中/停止中の重複startを拒否する。childなしでcleanup済みのfactory failure後に明示startする場合は、旧stop状態を新ownerへ流用しない。

AppServerProcessOptionsにsignal/rootAttestationの転送契約を追加。contained launchは既存WindowsProcessTreeへ渡し、plain launchはrootAttestation要求をspawn前に拒否する。plain spawnもsignalを扱う。これらは要求の転送であり、実効ツール制限やアカウントの証明を生成しない。既存residentMasterToolPolicy・codexMasterLaunchOptions・indexの通常provider登録は変更していない。通常productionの既定起動は依然保留され、custom async factoryや専用HOMEは未接続。

新10件＋既存tool hold3件、通常Brain全40件、AppServerProcess既存4件、contained環境既存1件の計58件が成功。新試験では通常Brain→非同期launchContained→実Windows Job内のNode合成stdio→停止後activeProcesses=0を確認した。このJob試験はrootのenv/config所有権やstdio attestation、実provider/account/model/Taskの合格ではない。新fixtureはturn/startを送らず、既存40件のprovider/会話は合成である。server noEmit・新test strict型・server buildも成功。314 compiled filesのうち変更は当該2 JSだけで、ほか312はv56出力と一致した。client入力は変更していない。

checks-a2/session32719（新Job試験を含む13件）とchecks-a3/session48607（通常40件/既存process/ビルド）はいずれもterminal0。各runnerがHOME/USERPROFILE/CODEX_HOME/APPDATA/LOCALAPPDATA/TEMP/TMPをD packet配下へ固定したことを、controller hashと結果へ結び付けた。test source単体でD固定とは主張しない。独立read-onlyレビューmust-fix 0件、対象3ファイルhashを照合。将来のasync factoryには、生成したchildをcleanupしてからrejectする契約と個別検証が必要で、Brainは未返却ownerを直接回収できない。

次はserver-ownedな専用HOME/tmp/evidence/config、固定runtimeの実rootと同じstdio接続への継続proof、thread/start前の実効ツール/MCP/web制限を通常経路へ接続する。今回のlifecycle supportをツールguard解除やruntime/account登録へ換算しない。R1の初回replay/Reviewの大きいread、通常一巡/再起動/性能、R2実repo、R3実dispatch、R4〜R7、起動15秒/受付p95 1秒/一覧詳細p95 2秒/1000run/10000event、2実repo・5作業日・10実Task・実機/人間受入は未達を保持。

元916入力のうち上記2sourceとstatus/readiness追記以外を保持し、追加は新test1件。文書の旧全bytesはsuffixとして保持する。D保存・既存キャッシュ再利用を維持し、今回Docker/Rust build・新volume・PEコピー・認証/MCP/Vault変更・commit/pushなし。backendRequestCount=null、backendEgressMeasured=false。OS network isolationや実利用者HOME不変の受入は追加していない。

根拠: D:\NegiTeamsBuild\master-async-launch-v57-20261017 の checks-a1〜a3/result.json、各TAP、actual-source-diff-v57.patch、independent-source-review-v57.json、main-source-acceptance-v57.json。

以下の履歴を全bytes保持する。

## 2026-10-17 v56: 設定画面へ統括の起動確認を接続

**常用合格前。計画70・実行47・モデル設計29、R1〜R7/S01〜S12と全Phase/NT/CRを保持。実アカウント検証は利用者指定により保留、全体goalはACTIVE。**

プロジェクト設定に統括の起動確認を追加し、cookie認証済み・同一Origin・空JSONの明示POSTだけからDの診断用ファイルを照合する。GET/状態更新/再読込はメモリにある前回状態だけを返し、大きなファイルを再走査しない。同時確認は1件。任意path/env/実行条件を受け付けず、秘密や生の例外を表示しない。成功・未確認・確認中・照合不可と確認時刻を表示し、別タブで確認中でも状態更新できる。診断成功は起動の許可にならず、registered/execution/model/runtime/accountの保留を固定する。factoryやproviderを起動しない。

新7件のHTTP/UI構文試験、既存3件の通常Master保留試験、既存2件の設定画面試験を対象別に確認した。最初のtest型指定と検証用PATH不足による失敗を保存し、影響する型検査・既存設定の回帰だけを修正再確認した。client/server noEmit、test strict型検査、最終server build（314 files）が成功。既存client入力は変更していない。独立レビューmust-fix 0件、レビューした5ソースのhashを最終照合した。

compiled API/pageを使う一時Git・署名設定のブラウザfixtureで、1440x1000と390x844の表示・クリック・確認中の無効化・明示確認成功・失敗fixture・状態更新・再読込を確認。最終a3は実909MB payloadの読取照合1回、GETでは走査0、横溢れ0、console error/warning 0、Node/controller exit0。最初のEdge起動失敗と、次の検証成功後のPython表示文字コード失敗は別記録に残し、最終成功へ置き換えて消していない。これは隔離した設定画面の証拠で、通常サーバー全体・実アカウント・実Task・実スマホ・利用者受入の証拠ではない。

通常MasterはresidentMasterToolPolicyの保留を維持。独立調査で、次の実装課題はnormal Masterのasync contained launch、専用CODEX_HOME/環境、thread/start前の実効ツール・MCP/web制限を検証するprocess-local adapterだと確認した。設定表示でこの欠落を完了に数えない。R1の初回replay/Review大規模read・通常一巡/再起動/性能、R2実repo、R3設定の実dispatch、R4〜R7と継続利用の2repo/5作業日/10実Task・人間/実機受入は残る。起動15秒・受付p95 1秒・一覧詳細p95 2秒・1000run/10000eventは今回未計測。

元913入力はindex/setup pageへの局所追加と、このstatus/readinessの追記以外を保持。新3ファイル、PEコピー・Docker/Rust build・新volumeなし。D保存と既存キャッシュ再利用/容量監視を維持。認証・MCP・Vaultを変更せず、commit/pushなし。backendRequestCount=null、backendEgressMeasured=false。OS network isolationや実利用者HOME不変の受入は追加しない。I/OがOSで停止した場合の診断cancel/deadlineは未実装で、第二の走査を自動開始しない。

根拠: D:\NegiTeamsBuild\resident-diagnostic-settings-v56-20261017 の checks-a1〜a4、browser-qa-a3/result.json、browser-controller-a3/result.json、independent-source-review-v56.json、actual-source-diff-v56.patch、main-source-acceptance-v56.json。

以下の履歴を全bytes保持する。

## 2026-10-17 v55: Dの成果物を再利用するresident診断packageを本体へ反映

**Codex代替としての常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体Phase/NT/CRを保持する。実アカウント検証は利用者指定により保留を継続し、全体goalはACTIVE。**

resident診断のpackage verifier、artifact/protocol/factory、関連試験と小さなmanifest/provenanceを新規14ファイルとしてMAINに採用した。追加bytesは計1,904,656。元の899入力をすべて保持した状態で反映し、通常startup/registry/Master tool guardには接続していない。machine pathを持たないprofileとsource/dist共通のapplicationRoot解決を使い、codeがhash固定するmanifestだけからDのpayload/診断出力先を決める。環境変数・cwd・HTTP/model入力で実行ファイルを選ばない。

大きなPEはコピーせず、元のD成果物23ファイル計909,218,419 bytesを再利用する。元のinventory/portable identity bridgeは同じ元directoryへの証跡として保持し、実在rootのIDをfreshに照合する。manifest、license/source/build/native検証のprovenance、Dの完全集合、全ファイルのsize/hash/identityを検証する。別の配置先へのパス書換えや旧IDの流用は行っていない。package statusやsnapshotはprocessの権限付き結果にならない。

隔離候補でclient/server noEmit、試験のstrict型確認、72件の試験、server/client buildが成功した。途中のclient build失敗はTSXとViteのesbuild版指定の混同として保存し、既存のVite対応版でclientだけを修正検証した。MAINでEへ一時ファイルを作らないよう試験のtmpdir指定も直し、影響する型確認と72件を再検証した。production/build入力は変わらないため、325ファイル計6,720,393 bytesのビルド出力は前後一致を明示して再利用した。

独立レビュー後、そのcompiled JavaScriptから新しい一回のnative診断を実施した。initialize/config-read 2回、同じ実root/stdio connectionのchallenge、EOF exit0、署名付きnative Job activeProcesses=0、同processのbrandとclone拒否を確認し、終了署名をNode組込cryptoでも再検証した。実行から終端後hash照合までソース913・compiled325・runtime60・native23を含む1,332ファイルを共有制限で保持し、外側owned Jobも空を確認した。

MAINに反映後もclient/server noEmit、72/72試験（fail0/skip0）、server buildが成功し、312ファイル計4,390,415 bytesのserver出力が受入済み候補と完全一致した。MAINをapplicationRootとしてDのpayloadを検証する読み取り専用probeもpackageVerified=trueで成功した。このprobeはfactoryをimport/呼出せず、MAINからのnative再実行はしていない。独立したsource採用レビューで、元899入力・新14入力・Git可視913集合・HEAD/branch・dirty差分を再照合した。

今回Docker/Rustの再ビルド、新しいDockerボリューム作成、PEの複製はない。DのDocker data VHDファイル長は62,020,124,672 bytesで前回と同じ。今回の空き容量観測はD約360.92GB・E約128.23GB。これはファイル長と空き容量の観測であり、VHDの実割当増減や他作業の容量変化を示すものではない。D保存・単一RWキャッシュ再利用・同時1ビルド・RW16GiB監視停止・D空き開始40GiB/実行中20GiBを維持する。

合格は診断packageのsource採用と限定した検証である。runtime設置/登録、通常Master、実account/model/Task、broker/callback provenance、実利用者HOME不変、OS network isolationは未受入。backendRequestCount=null、backendEgressMeasured=false。R1の通常一巡/再起動/性能、R2以降の実repo、R3〜R6の設定dispatch・接続/実操作・全画面、R7の2repo・5作業日・10完結実Task/S01〜S12、実機/人間受入は引き続き未達。次は診断結果を起動/設定画面から確認できる導線へ接続し、通常Masterの保留と診断の合格を画面でも区別する。

根拠: `D:\NegiTeamsBuild\resident-diagnostic-package-v55-20261017\owned-native-diagnostic-acceptance-v55.json`、同packetのindependent-execution-review-v55-a2.json・independent-main-source-review-v55.json・source-checks-v55-a3/result.json・main-checks-v55-a1/result.json・main-package-probe-v55-a1/controller-result.json・main-after-source-adoption-v55.json。今回の最後の文書更新はこのstatus/readinessの2ファイルだけを追記し、旧全bytesをsuffixとして保持、ほか911入力・新14source/provenance・HEAD/branch/dirty一覧を維持する。commit/pushなし。

以下の履歴を全bytes保持する。

## 2026-10-17 v54: Windows resident候補で実プロセス照合・設定読取・署名付き正常終了を検証

**Codex代替としての常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体Phase/NT/CRを保持する。実アカウント検証は利用者指定により保留を継続し、全体goalはACTIVE。**

Dの隔離ソース候補に、固定native成果物の照合、診断専用stdio protocol、Windows Jobで所有する一回限りのresident診断と試験を追加した。元の899入力を変更せず、候補は計903ファイル。実EXEのhash・ファイルidentity・起動引数・専用cwd/env・supervisorと同じstdio接続を照合し、各RPCの前後で実rootのchallengeを更新する。外へ汎用requestや生のprocess/streamを返さない。MAINのproduction sourceへの採用・runtime設置・登録はまだ行っていない。

独立レビューで固定したsource-a6/input-a6を一回だけ実行し、実Windows native rootでinitialize、config/readを2回、stdin EOFからexit0、署名付きnative Job activeProcesses=0を確認した。同じprocess内の結果だけがbrandを持ち、cloneは権限付き結果にならない。終了署名は別のNode組込cryptoでも再検証した。実行中から終端後のhash照合まで974ファイルと83祖先directoryのWindows共有制限を保持し、全903ソース・60 runtime入力が一致、外側controller Jobも空であることを確認した。controllerがNode終了後の残りの所有memberを停止したことは、nativeのEOF正常終了と区別して記録している。

strict TypeScriptと63件の所有stream/identity試験が成功した。保存済みの実応答をfixtureに使い、layersは未要求なら項目を省略、要求時は空配列となる形式を検証する。固定EXEが返す30設定項目・167個の無効featureを含む全projectionを正規化hashで照合し、余分な項目・欠落・設定値変更を拒否する。先行3回の実失敗（Windows identity表現差、通知envelope、layers省略）と拒否レビュー・準備script失敗は別記録に残し、合格件数へ加算していない。合格は修正後の新しい一回であり、消費済みの承認を再利用していない。

これは固定候補の診断に限る。通常Master、model/実repo Task、runtime設置・登録、account/broker/callback provenance、実利用者HOME不変、OS network isolationは未受入。backendRequestCount=null、backendEgressMeasured=falseを維持する。R1の再起動/性能、R2以降の実repo、R3〜R6の接続・実操作、R7の2repo・5作業日・10完結実Task/S01〜S12、実機/人間受入は引き続き未達。次はDの実験用literalに依存するartifact/ソースlayoutを既存packageの信頼境界へ接続する実装を進める。

容量整理とD保存を維持した。今回Docker/Rustの再ビルド・新しいDockerボリューム作成はない。Dのdata VHDファイル長は62,020,124,672 bytesで前回と同じ、今回の空き容量観測はD約363.32GB・E約128.23GB。上位3ボリュームの前回Docker表示合計約18.694GBは再計測していない。再生成可能target約71.1GBの削除、旧E data VHDコピー約127.8GBの削除、D保存・既存RWキャッシュ再利用・同時1ビルド・RW16GiB監視停止・D空き開始40GiB/実行中20GiBの運用を保持する。監視はOSのハードクォータではない。

根拠: `D:\NegiTeamsBuild\resident-diagnostic-v54-20261017\owned-native-diagnostic-acceptance-v54.json`、同packetのindependent-execution-review-v54-a6.json・source-manifest-v54-a6.json・source-checks-v54-a6/result.json・owned-native-run-v54-a4/result.json・owned-native-controller-v54-a4.result.json・independent-actual-exit-verification-v54-a4.json。MAINはこの2文書だけを追記し、元の全bytesをsuffixとして保持し、ほかの897入力・HEAD/branch/dirty一覧を維持する。文書追記だけを理由に既存のMAIN関連52試験は再実行しない。commit/pushなし。

以下の履歴を全bytes保持する。

## 2026-10-17 v53: native stdio候補で設定読取・禁止RPC拒否・EOF終了を検証

**Codex代替としての常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体Phase/NT/CRを保持する。実アカウント検証は利用者指定により保留を継続し、全体goalはACTIVE。**

専用resident候補へ明示的な`--stdio`起動を追加し、許可するRPCをinitialize/config-readに制限した。client初期化設定にかかわらずaccount/model/thread/tool等の禁止要求をraw入力とtyped dispatchの境界で拒否する。設定読取は既存HOME・request cwdの設定を公開しないprojectionを返し、このprofileでSQLite・plugin・remote初期化を止める。通常profileの経路は保持し、明示的なstdio以外の通常起動は従来どおり保留する。

Dの完全な候補ソース9,015ファイルを固定し、既存容量ガードを経由したformat確認・Windows cross compileが実コンテナ終端0で成功した。ソースRO/rootfs RO・network none・実7mount・固定イメージ・8GiB/2CPU・Dのdata/WSL起動先を確認し、実成果物3つと出力一覧を独立レビューした。その後、新しいWindows実EXEで設定6・ローカルポリシー4・CLI9・resident integration4・相互排他1・直接stdio lifecycle1のfresh合計25項目がすべて成功した。禁止thread/startへの固定拒否後もconfig/readが成功し、4応答の後にstdinを閉じると親によるkillなしでexit0、stdout/stderrの読取も終了した。実行前後の全ソースと実EXE hash、各spawn前の出力一覧、実EXEのread-share-only保持も確認した。

これは隔離候補のローカル合成検証であり、MAINへのruntime導入・登録・通常Master/モデル/実repo Taskの実行や実利用者HOME不変の証明ではない。broker schema/callbackの出所、Windows Job/process-treeとOS network isolation、egress実測は未証明。account/registration/execution/model/installed-runtimeの昇格を行わず、backendRequestCount=null、backendEgressMeasured=falseを維持する。過去のA6結果を新しい実行ファイルへ流用していない。

このビルド後の上位3ボリュームはDocker表示で2.244+5.06+11.39=約18.694GB。Dのdata VHDファイル長は62,020,124,672 bytes、D空き約363.39GB、E空き約128.23GB。旧Eのdata VHDは不在、全8ボリューム・26イメージを保持する。不要な再生成可能Rust target約71.1GBの削除とD保存への移行を維持し、同時1ビルド・既存RWキャッシュ再利用・16GiB監視停止・D開始空き40GiB/実行中20GiBを継続する。容量は観測時点の値で、監視はハードクォータではない。

固定根拠: `D:\NegiTeamsBuild\resident-stdio-checks-v53-20261017\native-synthetic-acceptance-v53.json`、同packetのindependent-execution-review-v53.json・execution-contract-v53.json・local-checks-v53/record.json。ビルドと容量は`D:\NegiTeamsBuild\resident-stdio-native-v53-20261017\compile-acceptance-v53.json`・storage-after-compile-v53.json。次は同じ候補processと診断transportをWindows側で照合する実装を検討し、通常Masterの既存保留を維持する。R1の再起動/性能、R2以降の実repo、R3〜R6の接続と実操作、R7の2repo・5作業日・10完結実Task/S01〜S12、実機/人間受入は未達。MAINのproduction sourceを変更しておらず、今回の文書追記では既存の関連52試験を再実行しない。commit/pushなし。

以下の履歴を全bytes保持する。

## 2026-10-17 v51: D容量ガードでnative候補のビルドと合成検証を完了

**Codex代替としての常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体Phase/NT/CRを保持する。実アカウント検証は利用者指定により保留を継続し、全体goalはACTIVE。**

Dの隔離候補A6を既存の容量監視経路でビルドし、実コンテナ終端0、ソース9,014ファイルの前後一致、固定イメージ・network none・ソースRO・実mount・D保存先を確認した。独立レビュー後、Windows用実EXEでfresh設定6ケース・local-onlyクラウドポリシー4ケース・held/description/引数拒否/static CLI 9ケースがすべて成功した。実行後も全ソース・実EXEのhashが一致し、各起動前の出力一覧と実EXEのread-share-only保持を確認した。これはD上のnative候補の合成検証であり、本体へのruntime設置・登録・通常Master一巡・実モデル/アカウント・実repo Taskの合格には換算しない。Windows実行のOSネットワーク/Job/process-tree隔離や実利用者HOME不変は未計測。backendRequestCount=null、backendEgressMeasured=false。

前段の失敗も保存した。A3/A5で判明した設定の期待値・requirements fixtureの重なりをcfg(test)だけで修正し、productionの優先順位を変更していない。途中のrustfmt拒否と実行ファイルmetadataのWindows ctime差異も別記録に残し、失敗を成功件数に加算していない。合格は修正後A6の単一実行の6+4+9である。

再ビルド後の2026-10-17 05:42 JST時点で、上位3ビルド用ボリュームはDocker表示合計約15.93 GB（2.244+5.06+8.626）。Dのdata VHDファイル長は59,939,749,888 bytes、D空き約368.94 GB、E空き約128.23 GB。Docker data/WSL起動登録はDを参照し、旧Eのdata VHDは不在、全8ボリューム/26イメージを保持している。D保存・同時1ビルド・単一RWキャッシュ再利用・RW16 GiB監視停止・開始空き40 GiB/実行中20 GiBの運用を継続する。容量値は観測時点の値で、監視をOSのハードクォータとは扱わない。

根拠: `D:\NegiTeamsBuild\native-v43-a6-validation-v51-20261017\native-synthetic-acceptance-a6.json`、同packetのcompile-acceptance-a6.json・independent-execution-review-a6.json・local-checks-a6/record.json・storage-after-build-a1.json。次のV49 source候補は明示的なstdio起動とinitialize/config-readに限定したRPC経路、禁止RPC・クライアント初期化設定の試験を追加済みだが、format/build/実行は未受入。既存認証/global HOME/MCP/Vault、通常Master/model開始保留を保持し、次の別契約で検証する。R1の再起動/性能gate、R2以降の実repo、R3〜R6の接続・実操作、R7の2repo・5作業日・10完結実Task/S01〜S12、実機/人間受入は引き続き未達。既存のsource採用とその関連52試験は前節の根拠を再利用し、今回の文書追記だけで再実行していない。commit/pushなし。

以下の履歴を全bytes保持する。

## 2026-10-17 v46: 会話から部分修正へ戻る導線を本体へ反映、D保存と容量対策を確認

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体Phase/NT/CRを保持する。** 実アカウント検証は利用者指定により保留を継続。通常起動のresident Master境界、native Task/modelの開始保留、既存認証/global HOME/MCP/Vaultは変更していない。

固定v44候補を、別のMAIN採用契約で本体へ反映した。変更は会話共有型・会話HTTP・会話画面・Taskの読取専用判定・既存会話試験の5ファイルだけ。元の899入力を全照合し、ほかの894ファイルを保持した。会話画面は、同じrunのV2結果がquality_issue・未受入・canCorrectModelであり、現在のReviewも同じrun/Review・未受入・未変更成果・訂正指摘を示す場合だけ「このTaskの部分修正へ」を表示する。受入済み・取消済み・成果変更・照合エラー・旧い応答・別run/外部URLでは表示しない。既存の同期snapshotやReview書込・復旧・dispatchを呼ばず、実際の修正APIが改めてauthorityを照合する。未登録の古いReviewは復旧まで保留を維持する。

MAINに反映後、クライアント/サーバーnoEmit、サーバー/クライアントbuild、関連3ファイルの52試験（52pass/0fail/skip0）が成功した。各checkで899入力の不変を照合した。恒久的な検証出力はD、fixture用HOME/TEMPは所有する一時C領域に限定して終端後に除去。10秒の既存Task待機を延長していない。表示内容は既にPC/390px幅の実ブラウザーで確認した候補4製品ファイルとbyte同一で、その記録を再利用しており、MAIN版の設置済みruntimeを実操作したとの主張はしない。実V2/native Task・実provider・実アカウント・実機/人間受入・性能gateとは別のsource採用である。

利用者承認のDocker整理も完了した。上位3ビルド用ボリュームは実測約81.8→10.8 GB、再生成可能なRust target約71.1 GBだけを削除。全8ボリューム/26イメージとソース/SDK/レジストリを保持した。Dockerデータ/WSL起動登録をDへ移し、native圧縮でVHD実割当約127.9→51.6 GB。最初の再起動の一時socket不良は0-byte runtime socketの親だけを退避して復旧し、停止前11サービスと元々healthyの状態を戻した。別のA2受入で現状を確認してから旧Eの約127.8 GBコピーを削除し、E空きを約134.6 GBへ回復した。Relic DBは元の停止状態を保持し、ROの制御データが作業前とbyte一致することだけを確認した。新しい開発ビルド経路はD保存/単一RWキャッシュ再利用、RW16 GiB監視・開始時D空き40 GiB/実行中20 GiB、同時1ビルド。実Dockerの合成fixtureと実mount/終端を確認した。製品本体への容量ガード接続やOSハードクォータの証明には換算しない。

根拠: `D:\NegiTeamsBuild\main-conversation-adoption-v46-20261017\adoption-acceptance-a1.json`、同packetのpreimage/契約/MAIN差分/各check。容量整理は `D:\NegiTeamsBuild\docker-storage-migration-20261016\COMPLETION.md`。native v43 A3のsourceは別候補のままで、format/build/testsは未受入。次は検証済みD容量ガードを使ってnative候補の検証を再開し、通常Master初回起動の保留を解く実装へ進む。v40通常一巡未合格、v39速度採用保留、実repo一件、2repo・5作業日・10完結実Task/S01〜S12・利用者受入は未達。全体goal ACTIVE、runtime登録・設置・実モデル開始・commit/pushなし。backendRequestCount=null、backendEgressMeasured=false。

以下の履歴を全bytes保持する。

## 2026-10-16 v42: resident Masterの認証境界と実設定読込の候補を実装

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従い、固定v41とは別のnative候補を開発した。MAINの実行開始ガード、Taskのモデル実行保留、既存image、認証/global HOME/MCP/Vaultを保持し、runtimeの登録・設置や実Task起動には進めていない。

resident profileはconfig/auth初期化前に認証Disabledを導入する。File読込は資格情報なし、それ以外の保存方式は拒否し、保存・削除・更新・revoke・再ログイン・OAuth/device/PAT/Agent/external経路を入口と保存層で閉じる。将来の信頼するRust呼出元用ReadOnlyFileは、所有する合成ファイルだけで試験した。Windowsで1MiB以下の通常ファイルを一度開き、書込/削除共有なしのhandleへ固定し、任意homeへの差替えを受け付けない。祖先reparse・hardlink・mapped-volume・実アカウント由来やJob制約の証明には換算しない。専用binは引き続き表示後に終了し、このReadOnlyFileを選ぶCLIや実行モードは追加しない。

通常/metadata/account/Taskとresidentの導入は、loginが所有する単一の状態とlockで排他的に予約し、成功後だけcoreのHOSTを公開する。既存profileだけの挙動を保持し、両方の順序と競合呼出しを検証する。実ConfigBuilderの所有fixtureでは、ユーザー/プロジェクト設定を読まないこと、全feature/MCP/web/networkの制限、File保存方式と全OTEL exporterのNone、管理者要件との衝突拒否を確認した。managed/login要件を無視して成功させていない。Web許可一覧が常にDisabledを許す既存仕様も、要件のsourceとCached拒否を保持したまま確認した。これは設置済みApp Serverや任意cwdのconfig/read応答の受入ではない。

native9013 fileを照合し、変更は既存9/追加2の許可11ファイルだけ。MAIN899 file/status461の維持を確認後、今回の状態を3文書の先頭へ追記し、過去の全bytesを保持した。初回compileは新規テストの存在しないDefault呼出しでexit101、独立a1レビューはprofile混在とcompile阻害の2件を指摘した。元source/logを保持して修正した。実ConfigBuilder試験でUnifiedExecが通常の正規化により再有効化される問題を見つけ、residentだけに持続するsource ceilingを追加した。管理者が有効を必須にすれば拒否し、enable/setでの再有効化も防ぐ。試験側のUser layer表示、Web要件、合成JWT形式とrunnerのハッシュ名/旧契約参照も修正し、全失敗source/log/fixture/runnerを保持した。最終a5の独立レビューMustFix0後に新規環境で検証した。A4の個別診断26pass/3failや先行試行は最終合格数に合算しない。固定IDの既存image、network none、source read-only、cargo offline/lockedでWindows用binと試験をビルドした。合成fresh processの公開config/認証/互換/競合29条件、private保存層2policy、表示CLI9条件が成功した。試行を合算せず、全suite・実アカウント・実機/人間・性能や常用gateの合格と区別する。

表示schemaはpolicy/descriptionとも2。effectiveConfigObserved/registered/executionEnabled/modelTurnsEnabled/accountProvenanceVerified/brokerSchemaProvenanceVerified/callbackProvenanceVerified/processJobAttestedは引き続きfalse。合成fixture内の有効設定だけを観測したので、この値をruntimeのreceiptへ昇格しない。backendRequestCount=null、backendEgressMeasured=falseを保持し、外向き要求ゼロを実測したとは主張しない。

次はconfig/readのraw layer読込とorigin/include_layersの秘匿、全RPC入口/起動処理、実際のbroker schema加工とcallbackの出所、process/Job制約を別の契約で確認する。現状のConfigManagerはcoreのConfigBuilderと別にlayerを読むため、今回の試験だけで接続可としない。v40通常一巡の初回Master未合格、v39速度採用保留、2repo・5作業日・10完結実Task/S01〜S12/利用者受入を含む未達を保持する。全体goalはACTIVE、MAIN commit/pushなし。

固定証跡: v42認証・設定候補の記録。以下の履歴を保持する。

## 2026-10-16 v41: resident Master専用profileの表示候補を実装、実行は保留

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従い、固定v24から別のnative source候補を作った。MAINの実行開始ガードや既存imageは変更していない。v40の通常一巡は初回Master起動で未合格のままで、旧v12成功を現在sourceの合格へ換算しない。

専用resident profileは既存producerと一致する固定12 broker名だけを許可し、全featureを無効化、RPCをinitialize/config-readだけへ制限する。新しい専用binは--describe-policyでpolicyを導入し、実registryに合成handlerを登録して境界を自己検査し、JSONを出して終了する。config/auth/App Server runtimeやモデルには進まない。通常起動・任意tools・認証opt-in・設定上書き・server modeは拒否する。

native9011 fileを照合し、変更はcore policyとCargoの既存2ファイル、新bin1ファイルのみ。MAIN899 file/status461の不変も確認した。独立read-onlyレビューはsourceMustFix0。IDを固定した既存Docker imageと所有する既存toolchain/cacheを使い、network none、source read-only、cargo offline/lockedでWindows用binとcore試験をビルドした。Windows上で既存8件を含むpolicy11試験と、fresh processのCLI9条件が成功した。CLIは合成の壊れたconfig/authを置いた専用HOMEだけを使い、その内容を保持した。実アカウント、実Task、通常Master起動、全suite、速度・実機・人間受入の合格ではない。

出力はインストール済みprocess profileと要求policyの説明であり、実設定観測、schema/callbackの出所、Job制約や実行権限のreceiptではない。effectiveConfigObserved/registered/executionEnabled/modelTurnsEnabled/accountProvenanceVerified/brokerSchemaProvenanceVerified/callbackProvenanceVerified/processJobAttestedはすべてfalse。backendRequestCount=null、backendEgressMeasured=falseを保持し、外向き要求ゼロを実測したとは主張しない。

初回unitは11件成功後、検証側の専用HOME全体不変assertで失敗した。既存の試験起動constructorがCODEX_HOME内にarg0用のlockと2つのbatch aliasを生成するためだった。元log/fixture/runnerを保持し、fresh HOMEで再実行して全inventoryを除外なしで保存した。合成auth/configの不変、追加3ファイルだけであること、aliasの参照先が当該試験exeであることを確認した。11件へ両試行を合算せず、unit HOME全体の不変も主張しない。

次の接続には実ConfigBuilderによる最終設定、全RPC入口、認証の無効化またはread-only化、任意cwdでのconfig/read秘匿を確認する必要がある。MAINの実際のschemaはplanner用加工や旧会話設定を含み、callbackには計画保存専用経路があるため、名前の一致だけで出所確認済みとしない。既存のMAIN保留を維持したまま、これらを別の実装・検証として進める。v39のsource重点18試験/noEmit/build合格と速度採用保留、実repo/2repo・5作業日・10完結実Task/S01〜S12/利用者受入の未達を保持する。

固定証跡: v41表示専用候補の記録。以下の履歴を保持する。

## 2026-10-16 v40: 通常一巡はMasterの初回起動で未合格

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従い、v39固定sourceでfresh通常一巡を試した。旧v12の成功は当時の履歴として保持し、現在sourceの通常一巡へ再認定しない。

現在の通常testを旧v12と同じabsolute import・GET間隔15秒・metadata traceだけで外部packet化した。元の全操作/期待、Task300秒（既定5分）・HTTP180秒・stage600秒・node:test1800秒の判定は保持した。結果は1試験0pass/1fail、wrapper wall 641.359秒。preparedの後、initial-execution-readyを満たせず627.031秒で失敗し、Task承認・実行・修正・復元・採用へ進んでいない。967対象入力の前後hash、MAIN899 files、HEAD/branch/status461の一致を確認した。失敗fixtureは保持し、再送・再利用・強制解放しない。

runtimeではmaster-provider-readyが3.205msでthrow、起動helperが「Project setup Master startup did not reach ready state」を報告し、provider wireは0bytesだった。sourceではsaved-setupがregistered-tools-onlyを指定し、CodexAppServerBrain.startがprovider作成前にresidentMasterToolIsolationを確認する。現行policyはprocess内empty MCP allowlist/web境界が未検証のため無条件にthrowする。このsource上の通過不能条件と観測したgeneric失敗を区別し、下位のエラー本文をstdoutで直接回収できたとは主張しない。既存の安全保留を変更・迂回しない。旧runnerとの互換事前確認が不足していたため、次回のpreflightへ含める。

実行は所有HOME/USERPROFILE/CODEX_HOME/APPDATA/LOCALAPPDATA/TEMP/TMP/PS cacheと合成provider/accountだけを使った。native local restore用fixtureを含むrunnerだが、その段階へは到達せず、native Task/model activation・実account/backend/modelの受入ではない。Node/Python/Gitとtsx/esbuild/@esbuildの対象fileはhash固定したが、ws/node-ptyなど他installed packageやOS/DLLの実体は未固定。1800秒はnode:testの受入deadlineで、parent wrapperによる不明processの強制kill期限ではない。p95・性能gate・全suite・人/実機の合格へ換算しない。

次は専用native resident Master profile/receiptの実装候補を検討する。固定broker名/schema/callbackの出所、process-owned allowlist、empty MCP/plugin、builtin/web/networkの強制を扱い、metadata tools=[]をturn権限へ昇格しない。固定v24の既存primitiveを根拠にするが、MAIN接続・実account/model実行は未証明のまま保持する。v39のsource重点18試験/noEmit/build合格と、速度採用保留は別状態のまま維持する。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。real repo Task・人/実機・5営業日/10実Task/2repoを含む常用gateは未受入。認証/global HOME/MCP/Vault・旧imageを保持し、MAIN commit/pushなし。旧R2や不明claimの再送・force close・capacity releaseなし。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v40起動保留の記録。以下の履歴を保持する。

## 2026-10-16 v39: Taskの単独読取で重い照合の重複を減らす

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従い、N1b/R1の初回replayとReview準備を改善した。

単独の公開snapshotでは、初回Task/owner確認と純粋なReview準備だけを同じ読取の終了時照合へまとめる。登録・署名・decision追記の前にそのscopeを閉じ、公開後の結果は従来の新しい照合で読む。準備値は元run/Review serviceに結び付けて一度だけ使用し、登録bindingが変われば読み直す。同時読取は既存のensureReviewによる準備共有を維持する。要求をまたぐauthority/result cacheや全snapshotのauthority scopeは導入しない。

公開snapshotを終了待ちへ登録し、途中でcloseしても準備と公開が終わるまで待つ。終了開始後の新しい読取は保存済み結果の純粋な表示を維持し、Review登録やdecision追記を行わない。照合拒否は要照合として元の成果と履歴を保持する。旧R2や不明claimを再送・強制終了・解放しない。

元署名/authoring worktree/Reviewを使う同型のfresh fixtureで、単独2回は変更前 6.92 / 7.41 秒、変更後 7.29 / 9.27 秒。authority-loadは1読取6回から4回。同じTaskへの6並列は変更前 12.32〜13.00 秒、変更後 27.32〜28.09 秒、照合回数は両方26回だった。初期provider/account/catalog/固定チェックと修正入力は合成境界、stageごとに別fixture、host負荷は制御していない。全journal/scheduler bytes不変、読取によるprovider起動0。初回の常時融合案では並列が13.54〜16.93秒へ遅くなったため採用せず、元source/log/fixtureを保持した。これらの標本をp95や性能gateの合格へ換算しない。

最新sourceで重点18試験（Task/close10・authority6・Review終了境界2）、client/server noEmit、build、source/dist guardが通過した。独立レビューの未追跡preparationと終了後読取互換の2件を修正済み。以前のa1/a2試験は最新18件へ加算しない。全suite、summary一覧6並列/writer待機、fresh通常全一巡と起動/受付/一覧詳細/公開の性能確認は残る。

別fixtureの最終測定は変更前より遅くなったため、速度改善の採用を保留した。同一fixtureの初回比較a2も、Afterだけの事前実行・実行入力固定・全fixture不変確認が不足し、厳密な速度帰属には使わない。追加a3では各service instanceに同数の事前読取を行い、各modeを変更前→後→後→前の順に測定し、同時に接続するserviceを1つへ制限した。単独は変更前 6.67 / 6.83 秒、変更後 4.99 / 4.83 秒。6並列group全体は変更前 17.02 / 15.12 秒、変更後 31.26 / 18.03 秒。旧service sourceは元preimageからimport先の解決だけを変え、元bytesへのroundtripを確認した。MAIN899 filesと比較器/runner/依存/fixture/実行runtimeの対象入力を前後hash照合し、setup/事前読取/closeを標本時間に含めず、各open/事前読取/read/close後のfixture全file/link inventoryを除外なしで32回比較した。linkは追跡せず、全viewも一致した。この追加比較もhost負荷を制御しておらず、cold-startや常用性能・全体性能gateは未合格のまま保持する。

a3にもfixture生成によるAfter classの先行実行が残り、各instanceの事前読取回数だけではclass単位のJIT履歴を揃えられない。hash対象runtimeはNode/tsx CLI/packageまでで、tsx/esbuildの全chunkやPython/Git実行fileは未固定。fixture照合はpath/kind/file内容とsymbolic-link targetの一致で、ACL・hardlink・file identity・任意のWindows reparse tagの不変証明ではない。これらを未証明として記録し、a3も限定的な参考測定に留め、source変更だけへの速度帰属は受け入れない。次は現在sourceでfresh通常全一巡を実行し、既存のTask300秒/HTTP180秒/driver1800秒と全操作・期待を確認する。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。実account/backend/model/native Task・実repo Task、人/実機、5営業日/10実Task/2repoは未受入。guardian/review・auth recovery、provider-active Factory/native・改変/停止競合、全admission/長パス/全OS、signer provisioning・profile移行・startup有効化も残る。認証/global HOME/MCP/Vault・旧imageを保持し、MAIN commit/pushなし。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v39候補記録。source hash・測定と未達範囲は同記録を参照し、以下の履歴を保持する。

## 2026-10-16 v38: providerのhook開始・完了をチャットで確認する

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。R1/R4の状態表示として、固定v24のhook/started・hook/completedを受動的なmetadata通知へ接続した。

必須fieldと既知enum、文字列・配列・数値を制限し、eventに対応するscope・turn専用hookの非null turn・開始/完了の時刻項目も照合する。開始時entriesは空とする。thread/turnの応答が確定するまで早期通知を保留する。Task側は元のthread/turnに一致するものだけを通し、明示的nullのturnはnullのまま保持して現在turnへ補わない。codecは既知thread・既知turnまたはnullに限り、完了済みturnのhook通知からturnを再開しない。未知turn、不正schema、予算超過は要照合となり、元claimを再送・解放しない。安全確認通知と合わせた早期queueは128件/4MiB、hook履歴は128件までとし、完了済みmetadataだけを追い出して長い会話でも保持数を制限する。close後のcallbackを無視する。

run.idには設定pathが含まれ、実行ごとのUUIDではない。startedAtも秒精度で一意ではないため、識別子をSHA256へ変換し、local ordinalで同一秒・同一IDの通知を別々に保持する。開始previewと実commandが別々に採ったstartedAtは一致を要求せず、完了との対応付けは受信順によるmetadata上の扱いで、実行主体の証明や一回配送保証ではない。開始なしの完了も受動的な報告として保持し、権限やprovider/Task結果を変更しない。sourcePath・statusMessage・entries本文は形式/サイズを確認した後metadata履歴と表示から除き、Task側の早期raw payloadは複製して既存queue上限内だけで扱う。

画面は既存のnotice/wire/ChatTranscript経路を使い、「プロバイダーのフック（会話開始）: 処理中/完了/失敗/保留/停止」のように表示する。hookのfailedはTaskの失敗を意味せず、model/account/tool/permission・利用者受入の権限にもならない。通知表示側の例外でprovider結果を変更しない。

最新7 source/testで選択90試験（新規hook12・Task通知15・既存codec52・安全確認8・Brain新規3、Brain残り37はskip）、client/server noEmit、ビルド、source/dist guardが通過した。合成Node protocolから公開MasterSession・wire・ChatTranscript・再接続を通し、private path/output非表示、hook failedでも元Taskがverified、malformedでは元claimがneeds_reconciliationでturn/start一回のまま、通知がない通常経路ではhook記録を作らないことを確認した。全suite、実browser/実機、実hook実行、native Task/実provider/model/account、性能の合格ではない。

固定v24のschema/sender/helper/feature/test等29ファイルを9010-file full source manifestへsize/hash照合し、candidate recordとMAIN package templateの参照hashまで結び付けた。v24 senderはcustom sync hookだけを通知し、builtin/async lifecycleは抑止する。さらにnegi isolation時はhook configを空にするため、今回の対応はhookを有効化・設定・実行した証拠ではない。native/profileは保留を維持する。

初回a1の88試験は通過したが、独立レビューでscope/timestampの項目間検査不足とpreview/commandの時刻差による処理中残留を検出した。a1のsource/log/fixtureを保持し、修正後のa2で90試験を通した。a1を最終合格に重複加算しない。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。guardian/review・auth recovery、provider-active Factory/nativeと登録後改変/停止競合、全admission・長パス/全OS、signer provisioning・profile/accountRef移行・startup登録/有効化は残る。実repo Task、人/実機、実account/backend/model、性能、5営業日/10実Task/2repoの常用gateは未合格。認証/global HOME/MCP/Vault・旧ABI2/3 imageを変更せず、MAIN commit/pushを行わない。旧R2は再送・force close・capacity releaseしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v38候補記録。現在のsource hash・検証・レビュー・測定範囲は同記録を正とし、以下の各版履歴を保持する。

## 2026-10-16 v37: 担当設定の解放が不明なとき、保存済み要求を保持して開始を保留する

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。R1の復旧について、v36でOPENだったMaster turnの設定解放失敗を、hostへの明示的なheld応答につないだ。

turnの設定取得前から解放応答後まで待機数を管理し、ALS外のscheduler hintもこの区間では実行しない。同じcallbackをまとめ、別turnを開始したcallback以降の残件はそのturnの解放まで待たせる。callback自身の例外はdataに包み、解放エラーと同じError objectでも解放成功と誤認しない。解放が確認できればcallbackを呼び、確認できなければheldを返す。この応答は実行権限でもTask/modelの実行証拠でもない。

実際に入ったturnの解放が不明なhostでは、担当設定の適用と新しいTask/修正/復元の開始・再開を保留する。facadeとV2のconsumer gateは再bindで解除できない。画面には「担当設定の解放を確認できないため、開始を保留しています。アプリを再起動して保存済みの要求を確認してください。」を表示する。新規/待機中と未受入のquality_issueだけを対象にし、実行中の停止、完了成果・過去受入、元のエラー表示とread/adoption操作を保持する。queued correctionのnoteにも保留理由を出し、canResumeをfalseにする。close後の遅延callbackからpump/launchを再開しない。

native configurationAdmissionのprocess内登録は変更しない。解放応答不明の登録を解除・再試行・adopt・強制解放せず、Node終了とfresh hostでの照合を必要とする。保存済み要求のbytesと元schedulerを保持し、再open/GET/外部capacity hintでは再開意図を復元しない。新しいhostで保存内容を確認した後の明示的resumeだけが次の試行を作る。取得前の拒否は待機hintにheldを返すが、実callbackに到達していないbrokerのactive世代を書き換えない。

最新8 source/testで選択35試験（generation19・scheduling/facade5・元の修正要求を使う統合2・Windows設定lease8・ビルド済み設定lease1）、client/server noEmit、ビルド、source/dist guardが通過した。統合では元署名/承認worktree/Reviewを使用し、hold後の外部capacity変更で開始しないこと、再open後に明示resumeが必要なこと、解放成功/不明の両方でclose後の要求とscheduler bytesが変わらないことを確認した。初期provider/account/catalog/固定チェック、correction初期化拒否と終了receiptは合成境界である。設定lease試験は所有Node childの実native helper応答だけを故障注入し、同processの再取得抑止とfresh hostの再取得を確認した。native Taskや実provider/model/accountの受入ではない。全suite・実browser/実機・性能gateは未検証。

generation初回は16pass/1fail（同期scope拒否を非同期assertで受けた試験を修正）。queue初回は1pass/1fail/5skip（quality_issueの保留表示が既存errorに隠れるsource不具合を修正）。元source/log/fixtureを保持し、既存結果のerrorは別途保持した。snapshot-a3の補助script誤記で作られた1ファイルも残し、a4で最新8ファイルを固定した。以前の正常wakeの合格は当時の証跡として保存し、35件へ重複加算しない。未知claim/writerを削除・再送・強制解放しない。

この変更の受入は、既存Master turn解放境界からのheld通知と明示復旧のsource/fixture範囲に限る。全admission経路・全OSや通知の永久配送保証は主張しない。TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。hooks・guardian/review・auth recovery、provider-active Factory/native、登録後改変/停止競合、長パス/全OS、signer provisioning・profile/accountRef移行・startup登録/有効化は残る。実repo Task、人/実機、実account/backend/model、性能、5営業日/10実Task/2repoの常用gateは未合格。認証/global HOME/MCP/Vault・旧ABI2/3 imageは変更せず、MAIN commit/pushを行わない。旧R2は再送・force close・capacity releaseしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v37候補記録。現在のsource hash・検証・レビュー・測定範囲は同記録を正とし、以下の各版履歴を保持する。

## 2026-10-16 v36: 別processの空き枠変更で待機中の修正Taskを再確認する

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。R1の待機・停止・復旧について、v33に残っていた別processのscheduler変更通知を接続した。

既存の同一process通知を保持し、正規化した保存先ごとに共有する外部変更監視を追加した。1秒ごとの重複しないmetadata検査でparent/file identity・サイズ・更新時刻だけを確認する。scheduler本文の定期読取、watch専用sidecar、lock取得/削除は行わない。最初の状態から通知を発火せず、lockがある間やunsafe path・複数リンク・過大file・読取エラーでは前回のstampを保持して待つ。存在しないparent/fileの作成やrename/recreate後も監視を続ける。新しい変更のhintは既存のService pumpへ渡し、署名・元要求・worktree・scheduler・claimの照合を経て開始を判断する。metadata自体は実行・再開・claim解放の権限にならない。

Serviceがこのhostで明示的に待機させている要求だけを再確認する。closeは購読を外し、通知から遅れて実行されたhost callbackもclosing/closedで拒否する。再openした保存済みqueued要求やGETだけで作成した状態に実行意図を付け直さない。atomic claimの取得結果が不明な元writerは、別processの空き枠変更が届いても再送・強制解放しない。通知はまとめた再確認のhintで、commitごとの一回配送や署名済みreadの成功を保証しない。facadeのgeneration release失敗後に最後の通知が失われる場合の保証は引き続きOPENである。

最新5 source/testで選択48試験（外部監視7・既存process内通知5・scheduler回帰30・修正queue/失敗/不明claim6）、client/server noEmit、ビルド、source/dist guardが通過した。実際の合成Node child processによるcapacity変更、lock保持中の抑止→解放後の最終状態、購読共有/例外隔離/解除、hardlink・junctionの保留、部分tail読取拒否と復元を確認した。修正Task fixtureでは元署名・承認worktree・Reviewを使い、別processの解放で一回だけ合成provider初期化へ進むこと、close後の保留callbackと再open後の外部変更で再送しないこと、claim commit前/後の例外でも元writerを保持することを確認した。provider/account/catalog/固定チェックと初期化拒否・終了receiptは明示的な合成境界で、native Task・実account/backend/modelの受入ではない。全suite・性能gateの合格は主張しない。

初回external-a1は4pass/2fail。試験がjournal専用のalias/nlink拒否をlegacy readにも期待していた境界の相違を確認した。helperはunsafe metadataでもhintを出す初期案から保留へ修正し、legacy readerの契約を広げず、新規a2の7件を通した。初回source/ログ/fixtureを保持する。junctionは参照先を辿らずdataとして記録し、要照合writerを含む所有fixtureは削除・再送・強制解放しない。v35以前のFactory/protocol結果は当時の固定証跡で、今回のnative/実provider受入へ転用しない。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。hooks・guardian/review・auth recovery、provider-active Factory/native、登録後の改変/停止競合、facade release失敗後の最終通知保証、長パス/全OS、signer provisioning・profile/accountRef移行・startup登録/有効化は残る。監視はmetadata snapshotで、外部raceのOS隔離や改ざんを完全検出する保証はない。実repo Task、人/実機、実account/backend/model、性能、5営業日/10実Task/2repoの常用gateは未合格。認証/global HOME/MCP/Vault・旧ABI2/3 imageの設定変更、MAIN commit/pushを行わない。旧R2は再送・force close・capacity releaseしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v36候補記録。現在のsource hash・検証結果・レビュー・測定範囲は同記録を正とし、以下は各版時点の履歴として保持する。

## 2026-10-16 v35: 同じ応答の安全確認状態をチャットへ表示し、不明な通知で再送しない

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。今回も実account/backend/modelを使わず、R1の復旧境界とR4の応答状態表示をソース段階で進めた。

固定v24のmodel/verificationとmodel/safetyBuffering/updatedを、同じthread/turnに限る通知として追加した。応答IDが返る前は上限付きの複製済みdataとして保留し、確定IDに一致した後だけobservationへ結合する。早期の完了が先着した場合もmetadataだけを結合し、終端状態を再開しない。終端後の有効な遅延通知は無視する。verificationは既知enumだけを許可し、32件まで、重複を除いて凍結する。bufferingのmodelは実際の選択モデルと一致する必要がある。件数・文字列・pending 128件/4MiBの制約を保ち、外部から返却値を書き換えて内部状態を変更できない。

安全確認中の待機と理由、別モデルの候補を既存のnotice経路で表示する。policy-checkは「安全ポリシーの確認」、理由は「モデルからの情報」と明示する。検証情報を受信したことから安全性やアカウント権限を認定せず、候補モデルへ切り替えない。MasterSessionの公開イベントからチャット履歴へ届き、再接続時の履歴復元でも重複しない。rendererは既存のtextContent経路を使用する。ブラウザ・実機の表示観察は行っていない。

不正な自thread/turn・未知enum・過大通知・model不一致ではwaiterを拒否し、要照合として再利用を止める。開始済みの要求を自動再送せず、元scheduler claimを保持する。通知の表示側が例外になっても、確認済みprovider結果を変更しない。既存のmodel/rerouted拒否とv34の明示的null global warning対応は保持する。

最新の7 source/testを固定した後の選択76試験（safety 8・通知13・既存codec52・Brain新規3、Brain残り34件はskip）、client/server noEmit、ビルド、source/dist guardが通過した。Brainでは合成Node protocolから公開MasterSession・wire・ChatTranscriptの適用と復元を確認し、不正通知で元claimがneeds_reconciliationのまま再送されないことも確認した。in-memory接続と所有する合成Node processを使う試験で、native Taskや実providerの受入ではない。全suite合格、実ブラウザ表示、性能gate合格は主張しない。

関係する固定v24 source/schema/sender/testの9ファイルを既存manifestと再照合した。nativeテストは実行していない。初回safety-a1は既存の完了通知まで空であると期待した試験assertで7pass/1failとなった。初回bytesとfixtureを保持し、最新のparser・日本語表示・重複除去・上限検査を含む新規revisionで76件を通した。要照合の合成Master fixtureも削除・再送・強制解放せず保存する。v34の合成Factory5ケースとv32以前のprotocol合格は各版時点の固定証跡で、v35の新しいFactory/native統合結果に転用しない。v31a7のexact gateはUNKNOWNのまま保持する。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。hooks・guardian/review・auth recoveryの条件付き通知、provider-active Factory/native上での今回の通知、登録後の改変/停止競合、別processのscheduler通知・facade release失敗後の最後の通知到達保証、長パス/全OS、signer provisioning・旧profile/accountRefの移行・startup選択/登録/有効化は残る。実repo Task、人/実機、実account/backend/model、性能、5営業日/10実Task/2repoの常用gateは未合格。認証/global HOME/MCP/Vault・旧ABI2/3 imageの設定変更、MAIN commit/pushを行わない。旧R2は再送・force close・capacity releaseしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v35候補記録。現在のsource hash・検証結果・レビュー・測定範囲は同記録を正とし、以下は各版時点の履歴として保持する。

## 2026-10-16 v34: 固定v24のglobal warningによる初期化接続の切断を修正

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。

固定v24のglobal warningはthreadId:nullと文字列messageで送られる。従来はthread identityの検査で拒否され、初期化応答後〜codec/account admission前にはscopeの手前でも接続を閉じていた。共有の固定data判定を追加し、hostがまだprovider-activeでない、またはcodec未作成の期間はこの形式だけを破棄する。readiness、account結果、署名記録、実行権限を発行せず、messageを保存・UI公開しない。provider-activeかつcodecがある場合は、既存scopeとcodecへ渡す。scope側はglobal warningだけthread identity照合を省き、通常の文字列threadIdは既存の照合を維持する。

threadId省略、message欠落/非文字列、foreign thread、guardian/unknown methodは引き続き拒否する。JSON schemaが省略を許していても、今回の対応は実際のv24 senderが送る明示的nullに限定する。pending通知の128件/4MiB上限、drain時の再照合、無効化済みscopeの再利用拒否は保持した。global warning自体はcodecのactiveTurn・observation・dispatchBlockedを変更しない。

固定source manifestと関係するv24の9ファイルを再照合した。native routerは初期化前のbroadcastを落とすが、initialize応答後にはhostのcodec/account admission前に通知が届き得る。このためscopeだけの修正にはせず、Factoryの早期guardも対応した。これはソース上の互換性確認で、v24 native imageの実通知を観測した証拠ではない。

選択テスト63件（通知11・既存codec52）、client/server noEmit、ビルド、source/distの偽造拒否・global warning・poison拒否・固定model無効profile検査が通過した。通知テストは3件を追加し、既存codec統合も各global warningの前後でstateが変わらないassertへ拡張した。独立read-onlyレビューの残るsource must-fixは0件。全suite合格ではない。

public factory.launch(worktree)→session.initializeを通す合成5ケースも通過した。正例はinitialize reply前、reply後のinitialized通知時、ready後に発火し、接続を維持する。負4例はreply後かつinitializingの同じ時点でのみ発火し、初期化失敗/切断を確認した。全ケースのRPCはinitializeだけで、accountの試行/identity RPC・署名admission・model開始はない。元の署名付きprepared worktreeと合成protected selected sourceは実装を通し、Task dispatch contextは持たないpassive sessionである。native process/root/exit、package verifier、handshake/notification transportは明示的に模擬し、bundleのimport.meta pathだけ固定する。実行・権限のguard関数は書き換えない。mock Job-zeroと元source再照合の後に今回のclaimを解放し、owned fixtureは保存する。実provider-activeのFactory経路やnative/実account/実Taskの受入にはしない。

初回protocol-a1はfixture用secret長が既存条件を満たさず、Factory launch前に失敗した。製品コードを変えず、新規a2のfixture値だけを訂正して5ケースを通した。初回bytesとfixtureは保持し、再実行・再送・不明claimの強制解放をしない。v33以前の合格/失敗も当時の固定証跡として保持する。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。hooks・guardian/review・model verification・safety buffering・auth recoveryの条件付き通知、native登録後の改変/停止競合、別processのscheduler通知・facade release失敗後の最後の通知到達保証、長パス/全OS、signer provisioning・旧profile/accountRefの明示的移行・startup選択/登録/有効化は残る。実account/backend/model、実repo Task、人/実機、性能、5営業日/10実Task/2repoの常用gateは未合格。認証/global HOME/MCP/Vault・旧ABI2/3 imageの設定変更、MAIN commit/pushを行わない。旧R2は再送・force close・capacity releaseしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v34候補記録。現在の結果・測定範囲・最終source hashは同記録を正とし、以下は各版時点の履歴として保持する。

## 2026-10-16 v33: 待機中の修正Taskを空き枠の変更で再開し、開始前の停止理由を表示

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。

同じprocessで同じ保存先を使うschedulerに、保存・lock解放後の変更通知を追加した。Serviceは通知をまとめて既存のpumpへ渡し、そのhostが保持する待機中の修正要求だけを再確認する。Actionsの処理中に届いた通知は一回分保持し、実際のclaimがnullを返した後にも空き枠の通知で再試行できる。読取、拒否、冪等な再保存、null claim自体は通知しない。closeで購読と実行意図を外し、restart/GETだけでは保存済みの修正を再送しない。再開には明示的な操作が必要である。別processからの変更通知は未対応。facadeのgeneration releaseが失敗してcallbackを落とす場合は、後の変更で再armできる構成だが、最後の一通知の到達保証と専用動的試験は未合格である。

開始前の失敗、実行枠待ち、claim取得結果が不明な場合をhost内部の型で分けた。tryClaimを呼ぶ直前に取得試行を記録し、返り値を受け取る前に例外になった場合は、後のscheduler読取がqueuedでも元のdurable writerを保持する。owner/start/providerを仮に発行せず、自動再試行・再送・capacity releaseを行わない。元署名request、元成果/Review/feedback、承認済みworktree、admission、claim/ownerとTaskの期限の照合は保持する。

停止理由は既存の修正stateのnoteへ固定文で表示する。診断記録は既存の署名request directoryに限定した、件数・サイズ上限付きのdataである。raw error・prompt・account値は保存/公開せず、scopeと値を最初のawait前に複製し、返り値も凍結する。診断JSON自身は署名・claim・no-turn証明・再開権限にならない。canonicalな保存状態を読めない場合は、needs_reconciliationとして停止/再開を保留する。

最新sourceの選択テスト44件（既存scheduler30、新規通知5、既存correction dispatch3、新規queue/失敗/不明claim6）、client/server noEmit、ビルド、source/distの偽造拒否と固定model無効profileの確認が通過した。独立read-onlyレビューの残るsource must-fixは0件。新規6件は、Service経由の再開とclose/restart、genuine null claim後のactive中通知、開始前のadmission拒否とcanonical記録破損、atomic claimのcommit前/後の例外と元writer保持を検証する。試験fixtureには元の署名・承認・worktree・review経路を使い、初期provider/account/catalog/固定チェック/Review入力と修正providerの初期化拒否・終了receiptは明示的な合成境界である。実Taskやnative Task runtimeの受入ではない。全suite合格、性能gate合格とは主張しない。

初回queue-a1は旧5件のsourceを読み込んだ試験で、schedulerのfailed保存直後にpublic viewを一度だけ読み、まだeditingだったため1件失敗した。終端public viewを待つ試験へ直し、最新6件を新規fixtureで通した。初回の失敗と元fixtureも保持し、不明writer/claimの削除や再送はしない。v32の合成protocol通常/署名記録改変拒否の通過は当時の固定証跡であり、v33で新たなprotocol/native統合試験は行っていない。v31a7のexact gateもUNKNOWNのまま保持する。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。実account/backend/model、専用signer rootのprovisioning、旧profile/accountRefの明示的移行、startup登録/有効化、条件付き通知、全OS・長パス、実repo Task、人/実機、性能、5営業日/10実Task/2repoの常用gateは未合格である。認証/global HOME/MCP/Vault・旧ABI2/3 imageを変更せず、MAIN commit/pushを行わない。旧R2は再送・force close・capacity releaseしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v33候補記録。現在の結果・測定範囲・最終source hashは同記録を正とし、以下は各版時点の履歴として保持する。

## 2026-10-16 v32: 読取中の承認再認証を削減し、実ファイル・前後境界の照合を保持

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。修正Taskの元dispatch・署名request/start・元成果/Review/feedback・scheduler claim・ownerを照合する経路を継続整備した。

タイミング診断では、通常の元launch context照合1回にprepared worktreeの完全照合3回・実際の物理capture6回・承認load8回が含まれていた。戻った8 spanの中央値は約15.1秒だったが、計測用に関数を包んだ診断bundleの観測であり、診断a2自身はTERMINAL FAILで統合合格ではない。診断a1は計測wrapperの非async関数にawaitを挿入したため評価前に構文失敗した。両方の失敗を保持し、性能gateの証拠にしない。

Runner内の固定された読取だけをprivate AsyncLocalStorageの元worktree/元claimへ結び、前後の完全な承認・物理・claim照合を保った。中央の照合は、元の固定repository/rootを使って承認済みmarker・実directory identity・Git HEAD/metadata/backlinks等を2回取得し、元pinsと比較する。中央の承認再loadだけを省き、通常経路の承認loadは8回から6回となる構成である。実ファイルのcaptureは6回を保持する。実行時間の改善量は未確認で、5分の元Task期限・12秒通信上限・固定model無効profileは変更しない。

読取scopeはhost内部のRunner一箇所からprivate state.refreshへ渡すだけで、Factory/participant/session/browser/HTTP/shared APIへ公開しない。scope/tokenをcallbackへ渡さず、異なるcapability・コピーclaim・再入・終了後の非同期継続・claim解放を拒否する。callbackが失敗してもfinallyでscopeを閉じて完全照合し、物理改変は元capabilityを恒久無効にする。scopeを継承したadmission/authoring writer/append writerをprotected operation前に拒否する。

今回の関連テスト17件（新規prepared読取9件、既存dispatch8件）、client/server noEmit、ビルド、source/distの偽造拒否は通過した。9件は一度通過した後に未使用importだけを削除しており、独立レビューが現在のsource hashと挙動同一性を確認した。初回noEmit/buildの未使用importエラーと古いhashの編集記録は履歴として残し、最終記録を正とする。全suite合格ではない。独立read-onlyレビューの新たなblocking source問題は0件。中央の2回目capture固有の競合、private writerと各inactive branchの個別動的試験は残る。

現sourceの合成protocol通常経路=通過、保存直後の署名記録改変拒否=通過。通常a4と改変a5は現sourceを束ね、診断用の関数変換を施さない。改変試験は、元のprotected readerが改変を実際に拒否したことをassertし、時間切れ等だけを合格にしない。Task子process/root/connection/exit・package検査・transport応答と初期Taskのprovider/account/catalog/固定チェック・Review指摘は明示的なfixture境界で、実アカウント・native image・実model turnの成功証拠ではない。新規native否定試験はv32で未実行。a3はimport整理前のbundleとして未実行のまま保持する。

元participant、同じ子のnonce付きaccount結果、専用署名記録と元publicationの再照合、S1→target→S2とraw pins2回、終了時の同じ子の署名Job-zero/private exitを必要とする条件は保持する。不確実なguard/claimと旧R2は保持し、再送・force close・capacity releaseしない。queued/no-startのscheduler変更時再開とpreclaim失敗の可視化は未実装で、v31a7のexact gateはUNKNOWNのままである。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse、MAIN Task packageはtemplateのみ。signer root provisioning・旧profile/accountRefの明示的移行・startup選択/登録/有効化、実account/backend/model/実repo Task、人/実機、条件付き通知・全OS・長パス・性能、5営業日/10実Task/2repoの常用gateは残る。認証/global HOME/MCP/Vault・旧ABI2/3 imageを変更せず、MAIN commit/pushを行わない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v32候補記録。検証・失敗・測定範囲・最終source hashは同記録を正とする。以下は各版の時点の履歴で、現在の判定は本節と固定記録を優先する。

## 2026-10-16 v31: 署名付き修正Taskの元dispatchをfactoryへ接続、実アカウント検証は保留

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。修正Taskは元の署名付きrequest/start、実scheduler claim、元owner、承認済みworktreeが揃った後だけ、Correction内のprivate capabilityから一回限りの元launch contextを発行する。解析済みJSON・診断値・任意callback・コピーから権限を再構成できない。修正専用prompt hash・provider設定・期限と元成果/Review/feedbackを固定し、初期Taskのpromptや実行権限は流用しない。

元成果が残るdirty worktreeは同じauthoring authorityから再認証する。開始前は元resultとGit target/pinsを一致させ、同じ修正turnの開始後だけ許可範囲内の編集を認める。GitのHEAD/ref/物理directory/raw metadata、元成果・Review・指摘・署名request/start・scheduler claim・ownerは継続照合し、改変や期限切れで無効になったdispatchを復活させない。終了の確定はfactoryが同じ子へ記録した署名Job-zeroとprivate exit状態を必要とする。不確実なguard/claimは保持する。旧R2を再送・force close・capacity releaseしない。

Serviceにtrusted-host限定のlaunchPrepared接続口を加え、サービス自身が発行した元worktreeとworkflowの元contextを渡す。legacy launchとの混在はcallback実行前に拒否する。これはstartup/indexへの登録・package設置・実行有効化の完了ではない。prepared correctionではfactory発行の元participantを初期化前に要求し、同じ子のアカウント確認、専用の署名記録保存/再照合、元admissionを通す。任意のraw account読取へのfallbackは許可しない。

元dispatchのあるsessionは、初期化・アカウント確認・署名記録の保存・待機を元Taskの絶対期限までの残時間で管理する。通信の12秒上限と、dispatchなしの60秒/30秒上限は保持する。元Taskの期限は延長しない。同じ署名記録保存を囲む外側の重複照合は同期の元capability metadata照合に置き換え、内側の保存前後のfresh照合と、保存後の署名記録再照合は残す。型付きprovider操作自身の前後照合も保持する。

現在の終端結果: 選択テスト28件はpacket内の累積通過証拠で、変更後の全suite合格ではない。期限修正後のFactory8件・型チェック・build・source/dist拒否チェックは通過した。合成protocol通常経路=未合格、保存直後の記録改変拒否=未合格/未実行、現sourceのnative否定試験=未合格/未実行。a10は元participantで初期化・合成アカウント確認・署名記録保存まで進んだが、後続照合/終了を完了せずneeds_reconciliation/claim保持で未合格。a12も記録の改変までは行ったが、元の署名記録readerが改変を実際に拒否したという追加assertを満たさず未合格で、単なる時間切れ等を改変拒否成功と数えない。元Taskの5分上限を延長せず、model RPCは発行していない。nativeはidentity RPC前の否定経路だけを予定し、v31では未実行。a1/a6/a7/a8等の失敗も保持する。a8は旧60秒初期化timeoutを確認した診断専用bundle、a7はqueuedのまま観測期限に達しexact gateはUNKNOWN。scheduler変更でqueued/no-startだけ再開する仕組みとpreclaim失敗の可視化は未実装で、常用前の残課題である。

検証結果・失敗・測定範囲は固定候補記録のvalidation/measurementScope欄を正とする。初回Taskのprovider/account/catalog/固定チェックとReview指摘の入力は明示的な合成fixtureで、実Task・人の受入を表さない。合成protocolはTask子process/connection/exit、package verifier、transport応答と改変タイミングを模擬し、署名・private capability・ソース照合・専用記録保存は実装を通す。native試験も実アカウントの証拠にしない。失敗attemptを保持し、観測時間やfixtureの通過を性能gateの合格としない。

独立read-onlyレビューでは固定無効profileについて7 sourceに新たなmust-fixは0件だった。稼働中のファイル更新とsource照合の競合で安全側にneeds_reconciliationへ落ちる可能性は可用性上の残課題である。global warningのnull threadId、hooks/guardian/model verification/safety buffering/auth recovery等の条件付き通知、native登録後の改変/停止競合、長いWindows path、全OS境界/同一user race、実Task-host handler/execは未合格。

TASK_RUNTIME_PROFILE.modelTurnsEnabled/native TASK_MODEL_TURNS_ENABLEDはfalse。MAIN Task packageはtemplateのみ。専用signer rootのprovisioning、旧unprotected profile/originの明示的移行、startup/indexの接続・有効化、実account/backend/model、実repo Task、人/実機、性能、5営業日/10実Task/2repoの常用gateは残る。既存承認・accountRef・認証/global HOME/MCP/Vault・旧ABI2/3 imageを変更せず、commit/pushしない。backendRequestCount=null、backendEgressMeasured=false。全体goalはACTIVE。

固定証跡: v31候補記録。以下は各版の時点の履歴で、現在の判定は本節と固定記録を優先する。

## 2026-10-16 v30: factory発行の参加者をrunnerへ接続、実アカウント検証は保留

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。承認済みworktreeのrunnerは、factoryが発行した元の凍結participant/clientだけを受け付け、初期化→同じ子のnonce付きアカウント確認→専用の署名記録保存と再照合→モデル照会の順へ接続した。コピー・proxy・JSON・診断値・任意callbackから元参加者を再構成できない。process/stream/任意RPC/raw account IDは公開せず、clientは6つのtyped操作に限定する。

後続provider操作の前後も、元participant/context/worktree/claim/native tree/lease/source/authority/account result/publicationと、元の署名済みprofile・prompt hash・固定provider設定・期限を照合する。threadとturnの開始は各一回だけ予約し、完了後も同じTask入力を再送できない。旧参加者の通常経路は明示的なlegacy分岐として保持する。correctionには独自の元dispatch issuerがまだないため、prepared-worktree経路はwriter lock・scheduler claim・launch前に旧アカウント読取へのfallbackを拒否する。

単一transportへ既存codecを接続し、固定v24の既知thread/turn/item/progress通知を正確なthread/turnへ照合する。RPC応答より早い通知は128件/4MiBまで待機し、既存codecが応答を検証した後に順序通り渡す。rawResponse2種は照合後に破棄し、account/rateLimits metadataもprivateに破棄する。未知通知・foreign ID・reroute・malformed frame・server requestは閉鎖する。global warningのnull threadId、hooks/guardian/model verification/safety buffering/auth recovery等の条件付き通知は未対応であり、将来のnative実行互換性の条件として残す。

TASK_RUNTIME_PROFILE.modelTurnsEnabledとnative TASK_MODEL_TURNS_ENABLEDはfalse。正しい合成アカウント記録を発行してもmodel/list・thread/start・turn/startは固定profileで保留される。サービス/indexへの選択登録、correction専用issuer、専用signer rootのprovisioning、旧unprotected profile/originの明示的移行は未完了。既存承認署名・accountRefは自動移行しない。MAINのTask packageはtemplateだけである。

検証: 関連83件、client/server noEmit、ビルド、source/distの偽造拒否と固定profile検査が成功。合成protocol5ケースは元participantをrunnerへ返し、runner自身のinit/verify/publish経路を通す。native process/lease・package verifier・transport応答と、記録保存直後の改変タイミングだけを明示的に模擬し、Task署名/private capability/専用保護記録保存は実装を通す。通常記録後のモデル保留、nonce不一致、参加者コピー、元source改変、記録改変の拒否と終了/保持を確認した。実account/native image authority/実model turnの成功証拠ではない。

最終productionと同一bytesの195-file closureと固定v24 imageによるnative2ケースでは、元participantの初期化後の署名profile不一致をidentity RPC前に拒否し、signed Job-zero後もguard/claimを保持した。コピー参加者はclient初期化前に拒否し、今回新規Taskだけをsigned Job-zero/owner終了後にfailedへ確定してclaimを解放した。実identity/backend/model RPCは要求しない。独立read-onlyレビューの未解決must-fixは固定無効profileについて0件で、activation受入ではない。

失敗証跡も保持する。最初のcodec試験は合成final itemのphase不足をfixtureで訂正した。最初のlegacy correction2件は長いfixture配下でowner確立前にneeds_reconciliationとなり、同じproduct source・同じ試験は短い専用TEMPで成功した。独立したowned probeは122文字rootで成功、267文字rootでmkdtemp ENOENTを再現した。元のcatch内例外は捕捉していないため、初回失敗との厳密な因果までは主張しない。Windows長パス互換性は未合格のままである。

実account/backend/model RPC、package設置・登録/実行/account provenance/live admission/常用readyの有効化、既存認証・global HOME・MCP・Vault・旧ABI2/3 imageの変更、commit/pushは行わない。backendRequestCount=null、backendEgressMeasured=false。旧R2の結果不明turnは再送・force close・capacity releaseしない。native登録後のrequest/ledger/scheduler改変とstop/idle競合、長い署名済みGitの$GIT_DIR too big、全OS・同一user race・実Task-host handler/exec・実repo/account、人/実機、性能、5営業日/10実Task/2repoの常用gateも未合格。全体goalはACTIVE。

固定証跡: v30候補記録。次の実装は、修正要求の署名・review source・prompt・専用scheduler claimへ結ぶ元correction dispatchとサービス接続である。以下は各版時点の履歴で、現在の判定は本節と固定記録を優先する。

## 2026-10-16 v29: 同じTask子のアカウント結果と専用署名記録を実装、実アカウント検証は保留

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。Task専用factoryに、同じ子への一回限りのnonce付きaccount/identity/read、元のprivate result、署名付きadmission記録と元publicationの再確認を追加した。raw account ID・process・stream・任意RPCは公開せず、同じ元session/context/worktree/claim/source/authority・固定image/native lease・元signed profileのaccountRefへ前後で結ぶ。選択元と署名済みprofileの不一致はidentity RPC前に拒否する。コピー・proxy・JSON・診断値・署名記録だけでは生存中capabilityを再構成できない。

アカウント記録は選択元のProtectedAccountReferenceAuthorityが持つprivate root/keyから発行する。署名鍵はnegi-protected-account-admission/1の追加HMAC領域へ分離し、従来のHumanReviewProofStoreの汎用Task記録とは相互認証しない。専用のtask-account-admission namespaceへ固定ID・canonical JSON・上限24,000bytes・native guard下のhandle-pinned no-replace renameで保存し、署名・全context・元結果を再読する。同じ結果の再試行は元ID/時刻/bytesを保持する。署名不一致、記録・元source・Taskの変更、停止、期限切れ、並行処理中のauthority無効化は恒久拒否する。既存Taskの承認storeや署名・accountRefを自動移行しない。

検証は固定候補記録のvalidation欄を正とする。合成protocolは本番ソースをbundleし、native Task process/lease、package verifier、transport応答の3境界を明示的に模擬する。Task署名・元context・private result・専用の保護記録保存は実装を通すが、real account/backend、native image authority、統合runnerでのadmission成功の証拠にはしない。native試験は同一bytesのsource closureと固定v24 imageで初期化・停止、署名済みprofile不一致によるidentity RPC前の拒否とJob-zero後の保持を確認する範囲で、実identity RPCを送信しない。失敗した旧attemptも証跡として保持する。

**本番接続は未完了。** runVersionedTaskにはverifyAccount/publishAdmissionの型と元resultを検査するhost接続口があるが、production runner/index/correctionからこの経路を呼ぶ参加者は未接続。protocolは注入したlaunch内で手動で呼び、その後の従来client account経路を保留する。Task packageはMAINでtemplateのみ。旧unprotected設定storeのaccountRefとprotected authority由来のaccountRefは同じIDでも一致を仮定せず、専用signer rootのprovisioning、明示的なprofile/origin移行と保存・承認をactivation前の条件とする。

TASK_MODEL_TURNS_ENABLED、登録/実行/account provenance/live admission/常用readyはfalse。実account/backend/model RPC、package設置、既存認証・global HOME・MCP・Vault・旧ABI2/3 imageの変更、commit/pushは行わない。backendRequestCount=null、backendEgressMeasured=false。旧R2の結果不明turnは再送・force close・capacity releaseしない。長い署名済みGit worktreeの$GIT_DIR too big、native登録後のrequest/ledger/scheduler改変・stop/idle競合の専用native試験、全OS境界・同一user race・実Task-host handler/exec、実repo/account、人/実機、性能、5営業日/10実Task/2repoの常用gateは未合格。全体goalはACTIVE。

固定証跡: v29候補記録。以下は各版の時点の履歴で、現在の判定は本節と固定記録を優先する。

## 2026-10-16: 元dispatchからTask子プロセスの所有・終了記録へ接続、実アカウント保留を継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留に従い、モデル実行を有効化せず、署名済みTaskのdispatchとTask専用factoryの子プロセスを接続した。元のowner instance、署名request本体・receipt、認証済みledgerの実行中attempt/intent、schedulerの実claim、承認済みworktreeから、runner内だけで生存中contextを発行する。物理checkout claimと一回限り結び、コピー・proxy・JSON・診断値からの再構成、改変後の復活、runner終了後の再利用を拒否する。

factoryは元のWindowsProcessTreeと固定Task image/profile/checkout/証跡先を確認して、同じownerへstartedを記録する。停止はmatching signed Job-zeroとdurable再読、元context等のfreshnessを経てexitedを記録し、物理claimを解放する。不確実ならguard/claimを保持する。owner自体の根拠は元のfile handle・owner/guard bytes・全祖先identityとprivate stateであり、別publication層のNativeOwnerLeaseControlを保持しているという主張ではない。子プロセスのnative /4 connection leaseはfactory内部に保持する。

MAINのbuild・client/server noEmit・source/dist guards、factory6件、owner8件・従来owner3件・exit証跡4件が通過した。dispatch7件は改変等6件の通過と、状態名を訂正した先頭1件の再検証を合わせて確認。既存runner71件は24/24/23件の重複しない分割で確認した。一括実行は900秒のharness上限で終了し未完了。既存2件の古い期待値はpreimageへ戻した専用copyでも失敗を再現し、receipt/schema不足拒否とscope拒否を保つtest修正後の専用2件も通過した。独立read-onlyレビューの未解決must-fixは0。

最終productionと同一bytesの194-file closure＋固定v24 imageを専用fixtureで実行した。通常caseは元signed dispatch→実native child初期化→account RPC前のhost fixture保留→signed Job-zero/owner終了→今回新規Taskのfailed確定・claim解放を確認。ownerをnative登録後に閉じるcaseは初期化を拒否し、Job-zero確認後もguard/claimとneeds_reconciliationを保持した。通常caseはa1の保存済み部分記録、owner-close caseは状態名修正後a2の記録を使う。a1の失敗も保持し、a2の共有console labelを未実行caseの証明へ流用しない。v28固定記録

MAINはopt-inのrunner接続口までで、productionのrunner/index/correction参加者は未接続、Task packageもtemplateだけ。公開factoryは引き続きinit/stop/診断のみ。次は同じ子のnonce応答からprivate result brandを作り、元context/claim/source/authority/account pin/leaseへ結び、署名sidecarのlive消費へ接続する。固定v24 childのnonce-bound account handlerは既存。今回も実account/backend/model RPC、登録/実行/live admission有効化、既存認証・global HOME・MCP・Vault・旧imageの変更、commit/pushを行わない。全activation/常用ready flagとTASK_MODEL_TURNS_ENABLEDはfalse。backendRequestCountはnull、egress未計測。旧R2結果不明turnを再送・force close・capacity releaseしない。

実native登録後のrequest/ledger/scheduler改変とstop/idle競合の専用native試験、長い署名済みGit worktree（v27の$GIT_DIR too big）、全OS境界・同一user race・実Task-host handler/exec、実repo/account、人/実機、性能、5日/10Task/2repoは未合格。fixture経過時間をstartup/p95や実利用合格へ読み替えない。全体goalはACTIVE。

## 2026-10-16: 承認済みTask worktreeの元capabilityへfactory接続、実行保留を継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持し、MAINのTask専用factoryを任意のcheckout文字列から `PreparedTaskWorktree` の元capabilityへ変更した。VersionedTaskAuthorityが元の署名済み承認・prepared markerを前後検証し、固定run/config/binding/base、Git共通管理領域・detached HEAD・双方向のgitdir対応、directory/file identityを保持する。コピー・proxy・JSON・診断データ・余分な引数は起動権限にならない。issuerのoptions/trace/認証処理はJS `#private` とし、通常propertyの差替えで検証元を変更できない。

同じ物理checkoutにはcapabilityを再発行しても、別account factoryでも、最初のawait前にprocess-local claimを1つだけ取得する。正常停止は署名付きJob-zero・durable再読・最終freshness後にclaimを解放し、native未試行の安全な失敗も解放する。native試行後の不確実な失敗・最終freshness失敗は元claimと元runを保持する。`ownedWorktreeClaims` はpending/active/保持中claimを含む。これはscheduler/ledgerのdispatch claimではなく、プロセス内のcheckout占有である。factoryは元account authority/sourceのprivate rootと固定runtime packageとの字句・物理ancestry重複を拒否し、excludedRootsは許可された外部除外先として扱う。

Task承認回帰39/39、factory 6/6、root/source検査29/29、MAIN build・client/server noEmit・source/dist guardが通過した。既存authority fixtureは共通test helperへ関数bodyを同一bytesで移した。最終sourceと同一bytesの194-file closureを専用fixtureへcopyし、通常186文字・日本語191文字checkoutで元capability→native /4初期化→署名付きJob-zero/再読を確認。marker改変時も初期化を拒否し、Job-zero確認後にruntime/証跡と無効化済みcapabilityのclaimを保持した。account authorityまたはselected sourceがcheckoutに含まれる2ケースはrun準備前に拒否した。独立レビューの未解決must-fixは0。v27固定記録

**長い署名済みworktreeの互換性は未合格。** fixture準備でGit for Windowsの`$GIT_DIR too big`を記録し、longpaths設定と短い共通repoでも準備を完了できなかった。前版v26の長いraw checkout成功を、今回の署名済みGit経路の成功へ読み替えない。Git実行ファイルのPATH依存、全Windows reparse tag・同一user race、native試行後の保持claimの自動回復、全OS読取境界・実Task-host handler/exec統合・実repo互換性も残る。fixtureの経過時間は署名/コンパイラ再検証・hash・起動・停止等を含み、startup/p95や性能gateの証拠ではない。

MAINのTask packageはtemplateだけでimage/manifest/provenance未配置、factoryはrunner/index/correction未接続。既存認証・global HOME・MCP・Vault・旧ABI2/3 image・v26固定証跡を保持し、commit/pushは行わない。登録/実行/account provenance/live admission/常用readyとprivate TASK_MODEL_TURNS_ENABLEDはfalseのまま。同じTask childのnonce-bound account handlerは固定v24 sourceに既存だが、host側のprivate result brand、元dispatch context、署名sidecarのlive消費・runner/correction接続は未実装で、実アカウントRPCは実施しない。backend egressは未計測。旧R2結果不明turnを再送・force close・capacity releaseしない。実account・実repo・人/実機・性能・5日/10Task/2repoは未合格で、全体goalをACTIVEに保つ。

## 2026-10-16: MAINへ同じ子プロセスに結ぶTask専用factoryを実装、実行保留を継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持し、MAINへ `taskRuntimeFactory.ts` を追加した。元のprotected account authority/sourceだけを受け取り、固定v24 packageを認証読取・run準備より前に検証する。起動用cwd、外部checkout、runtime、終了証跡を分離し、固定10キー環境・固定引数で `/4` 起動する。同じchildのstdout/stdinとlive leaseを内部に保持し、initializeの前後と通知後にroot/source/authority/credential/Task paths/packageをfresh確認する。公開APIは初期化・診断・停止だけで、process/stream/client/任意RPC/account/modelは公開しない。

停止はmatching signed Job/2 activeProcesses0とdurable証跡の再読一致を要求し、Task runtime/history/終了証跡を保持する。最初のnative attempt以後は元のPreparedSelectedAccountRunをprivate Setで強参照し、tree取得前の不確実な失敗でも保持対象と管理capabilityを失わない。retainedRunsはactiveを含む保持対象数で、終了件数ではない。起動がtreeを返さない場合はownerをpoisonし、自動再試行・run解放を行わない。

新規unit6/6、MAIN build・client/server noEmit・source/dist guard検査が通過。最終sourceと同一bytesの17-file closureと固定imageを専用fixtureへcopyし、通常116文字・日本語317文字checkoutの実factory初期化→fresh `/4` 接続→署名付きJob-zero/再読を確認した。選択元変更は初期化前に拒否し、終了確認後もrunを保持した。native APIがtreeを返さず拒否する第4ケースはterminationUnconfirmed=true・retainedRuns1・再試行/解放なしを確認。独立レビューの残るmust-fixは0。v26固定記録

**checkoutは現在canonicalなstringで、承認済みworktreeの元capabilityではない。** tool/model実行を有効にする前に、署名済みprepared Task worktreeの元capabilityへ結び付け、authority/package/credential/その他protected rootsとの物理的分離を検証する。既存ApprovedTaskPlan/config/scopeのparsed dataやboolean確認だけをcapabilityにしない。次はVersionedTaskAuthorityのprepared-worktree検証から元brandを発行する接続へ進む。同じTask childのnonce-bound backend identity、live admission brand、認証済みsidecar、runner/correction接続も残る。

MAINのTask packageはtemplateだけでimage/manifest/provenance未配置、factoryはrunner/index未接続。全実行/account/admission/登録/常用readyはfalse、private TASK_MODEL_TURNS_ENABLED=falseを維持する。実Task-host handler→MXC/exec child、全OS読取境界、実repo、実account、人/実機、性能、5日/10Task/2repoは未合格。fixtureのtimingはstartup/p95証拠にせず、backend egressも未計測。旧R2結果不明turnを再送・force close・capacity releaseしない。

## 2026-10-16: MAINにTask候補パッケージ検証を実装、実行保留を継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持し、MAINへTask runtime専用のcode-owned profile・固定配置検証・fresh unchanged検査・read-only statusを追加した。v24で検証したimageのSHA256/278096384bytes、ABI、`image=checkout-noalias-v1` を含むdescriptor、引数codec、source/差分/候補記録/licenseのhashとsizeをsource定数に固定する。runtime JSONやcwd/envで認めるimageを変更できない。各fileを同じhandleでhash・identity確認し、directory alias、hardlink、改変、サイズ超過、前後のidentity変更を拒否する。返るsnapshotは診断値で、live admissionではない。

MAINへ追加した配置データは `manifest.template.json` のみで、manifest.json/image/provenanceは未配置。現在のstatusはpackageVerified=false・保留である。別のowned fixtureへ同一sourceと検証済みimageをcopyしてpositive検査を行い、packageVerified=trueでも登録/Task実行/モデルturn/account provenance/live admissionがfalseのままであることを確認した。hardlink、alias解除後の古いsnapshot、旧v23 ABI1 image、partial imageも拒否した。新規unit・MAIN build・client/server noEmitが通過。v25固定記録

独立レビューのmust-fixは修正後0件。Nodeのmetadata検査で、名前を変えない全Windows reparse tagの不存在までは証明しない。起動時はnative属性検査と同じhandleの保持が必要で、snapshotのみをlaunch権限にしない。検証成功時はimage約278MBを再読するため、外部status APIへ接続する前に呼出制御が必要である。

パッケージ検証のMAIN実装と、実runtimeの配置・起動・runner接続・original account照合は別段階である。private Task factory、同じchildのnonce-bound backend identity producer、live brand、認証済みsidecar、runner/correction freshness接続は未実装。v24の実Task-host handler→MXC/exec child統合、全OS読取境界・実repo互換性・実account・人/実機・性能・5日/10Task/2repoも未合格。`TASK_MODEL_TURNS_ENABLED=false` と実行保留を維持し、旧R2結果不明turnを再送・force close・capacity releaseしない。backend egressは未計測。次はprivate factoryを同じ保留条件下で接続する。

## 2026-10-16: Task画像読取のリンク拒否をnative helperで検証、実行保留は継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持し、v24の独立候補へ画像読取の `reject_task_aliases` を実装した。Taskのview_imageはcheckoutを固定し、metadataをno-follow、readをprotected指定にする。helperへその指定を渡し、同じhandleでregular file・link count1・reparse属性を確認してからbytesを読む。Windowsは途中のreparseと、handle保持中のrename/deleteも拒否する。通常読取は既定false、wireはfalseを省略し互換を保持する。protected remote読取は接続前に拒否する。

Task filesystem helperのcwdと10個の環境変数をcheckout/固定Windowsへ限定した。旧v23の親TEMP等は権限を増やしていなかったが、拒否されたruntimeを指す環境とroot cwdで実helperが起動する証拠がなかった。新しい分岐はprocess-ownedで解除不能なTask modeに従い、通常helperを変更しない。

Windows重点41/41・ignored0と、別ビルドの実候補imageを用いたnative helper統合1/1が成功した。fixture専用testを `--ignored` で明示実行し、実行済みpositive markerを必須とした。LocalFS→SandboxedFS→typed helper→MXCで通常file成功、hardlink/junction/source/runtime拒否、通常hardlinkのpositive controlを確認した。handler自体は別のDirectFS試験で正常画像・hardlink拒否・checkout外拒否・通常互換を確認した。実候補の起動/RPC負例8件、通常と309文字の日本語checkoutで `/4` fresh renewal・matching signed Job0も成功。v24固定記録

実Task hostのhandlerからMXCまでの一体検証、ExecCommandHandlerから子環境までの統合、他tool/default FS読取、OS ambient tree・same-user race、writable cwd/DLL探索、scratch/toolchain/大きいsource tree互換性、実account/repo・人/実機・性能・5日/10Task/2repoは残る。Unixの保護readはsource確認のみで、このWindows packetでの実行証拠にしない。PE依存snapshotもDLL探索のattestationではない。

private `TASK_MODEL_TURNS_ENABLED=false` を維持し、descriptorへ `image=checkout-noalias-v1` を追加した。候補はMAIN未導入・runner/private producer/sidecar未接続。MAINは3文書への追記のみで旧bytesを保持する。登録/実行/account provenance/configured match/original dispatch/閉鎖/settlement/再送/常用readyはfalse、backend egressは未計測。旧R2結果不明turnを再送・force close・capacity releaseしない。全常用条件を保持し、次は実handler/native childまでの統合と残る読取境界を進める。

## 2026-10-16: Taskの読取制限をnative検証、残る隔離条件のため実行保留を継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持し、v23の独立候補へsource/runtime/checkout/helper固定の読取policyを実装した。TaskではWindows MXCとdeny-path capabilityを必須とし、root deny・checkout write・helper read・source/runtime denyを指定する。任意shell/login/remote/cwd外へのexecとcheckout外imageを拒否し、子環境は継承せず固定する。通常MXCは既存経路を保持する。

Windows上の重点Rustはcore/login/app-server 28/28、MXC 12/12（ignored0）。合成sandbox子でcheckout読書き、source/runtime/外部への直接読取・書込拒否、junction、子cmd、後からのリンク、loopback拒否を確認した。レジストリは親で存在/ACLを確認したprivate HKCU keyのopen拒否とpublic HKLM controlだけを検査し、値は読まず変更もしない。実候補imageの負例/RPC 8ケースと、通常path・313文字の日本語checkoutで署名付き `/4` 起動・fresh renewal・matching signed Job0が成功した。v23固定記録

**事前hardlinkではnative directory/exact-file denyが迂回された。** その失敗記録を保持し、認証読取前と各native起動前にprivate source/runtimeの複数リンク・reparse・上限超過を拒否するmetadata検査を追加した。これはsnapshotで、同一userによる外部raceを遮断しない。OS loader/CLR subtreeにはambient fileが残り、view_imageのcheckout判定も現段階はlexicalで一般の外部hardlinkを閉じていない。実ExecCommandHandlerから子までの統合、専用scratch/toolchain/実repo互換性も未合格。全OS読取隔離が成立したとは扱わない。

private `TASK_MODEL_TURNS_ENABLED=false` は維持し、account照合が成功してもthread/start・turn/start・turn/interruptを拒否する。新descriptorは `read=checkout-mxc-deny-v1;execution=held-admission-v1`。候補runtimeはMAIN未導入・runner/private producer/sidecar未接続、MAIN変更は3文書への追記のみで旧bytesとdirty workを保持する。登録/実行/account provenance/configured match/original dispatch/閉鎖/settlement/再送はfalse、backend egressは未計測。旧R2結果不明turnは再送・force close・capacity releaseしない。実account・実repo・利用者/実機・性能・5日/10Task/2repoは未合格。次は画像readを同一handleでリンク検査する別版へ進む。

## 2026-10-16: Task runtime候補をビルド、読取隔離が成立するまでnative実行gateを固定

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持し、v22の専用runtime基盤を独立source候補へ実装した。起動時のcredential sourceを固定し、config/state/HOMEを別のwritable outputへ移す。認証は固定sourceからの1MiB以下のFile読取だけとし、保存・削除・keyring/Auto・refresh/reload/logout・外部認証を拒否する。cwdと唯一のworkspace root、thread/turnの入力codec、4つのnative toolと必要featureを固定した。

独立監査でcheckout上書き、tool feature不足、任意account routing通信を修正した。現在のunelevated Windows backendとview_imageはcredentialの読取隔離を保証できないため、private定数によりaccount照合が成功してもthread/start・turn/start・turn/interruptを拒否する。RPC・環境変数・configで解除できず、descriptorも `execution=held-read-isolation-v1` とする。managed/cloud requirementsは維持し、ゼロ通信とは扱わない。

Windows候補imageのofflineビルド、重点Rust 19/19・ignored0、合成起動/RPC 6ケースが成功。実候補imageの署名付き `/4` 起動・fresh renewal・matching signed Job0を通常pathと306文字の日本語checkoutで確認した。source auth bytes/entriesは保持しruntimeへコピーしない。これはthread/turnの成功・backend account成功・OS読取隔離の証拠ではない。不足dev依存26個・680,815bytesだけをCargo.lock checksum照合して専用cacheへ取得し、compilerはnetwork noneとした。v22固定記録

MAINのruntime/test source、旧ABI2/ABI3 package、v14/v20/v21の固定記録を保持する。v22 source/imageは候補で、MAINへのruntime採用・package導入・runner/private producer/sidecar消費への接続は行わない。登録/実行/account provenance/configured match/original dispatch/閉鎖/settlement/再送はfalse。旧R2結果不明turnを保持し、実account・実repo・人/実機・性能・5日/10Task/2repoは未合格。次はcredential/runtimeのdeny-readとcheckout外image読取拒否を実装・native検証した別版で、実行hold解除の可否を審査する。

## 2026-10-16: Task account証跡の署名保存・再読取を実装、Task runtimeは未成立

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持してv21を実装した。元Task/source/processを結ぶv19データを、独立した署名domain/schemaと保存namespace `task-account-admission`へ記録する。期待contextをawait前に固定し、canonical UTF-8 JSON+LF・24k上限・ID/hash/HMAC・全contextを照合する。保護された既存proof authorityだけを使い、disk keyだけの偽造を拒否する。

保存IDを予約し、既存native guard下でflush済みpendingをhandle付きno-replace renameし、committed readbackを検証する。同じ内容の再試行は元の時刻・署名・bytesを返す。別内容、破損、別context、鍵差し替えは上書きせず拒否し、pendingだけでは証跡にしない。新規8グループと既存22件の重点30/30・skip0、strict型検査・MAIN build、dist/cwd独立の実native保存・再起動読取・再試行が成功。独立監査未解消must-fixは0。v21固定記録

署名はhostが記録した内容を認証するだけで、backend観測・元process・live admissionを証明しない。公開writer/runner consumerは追加せず、旧receipt/request/invocation/owner形式とhashを保持する。調査で、現在のadapterLaunchにTask image/ABI/descriptor/引数の固定契約がなく、信頼済みTask-capable runtimeも未導入と確定した。ABI3読取hostや合成harnessを流用せず、次はcredential sourceとwritable runtime homeを分けた専用Task runtimeを実装し、その後private同一process照合とdispatch前gateを接続する。[実装境界](ops/task-account-admission.md)

全昇格flagはfalse。元R2結果不明turnを再送・force close・capacity releaseしない。HMAC鍵導出は既存仕様を保持しroot-boundではないため、将来consumerは元storeと独立したfresh contextを保持する。電源断時のdirectory-entry永続性は未主張。実account/backend・実repo・利用者/実機・性能・5日/10Task/2repoは未合格。

## 2026-10-16: Task起動の4ルートを署名へ固定、元account admissionは次段階

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 利用者指定の実アカウント検証保留を維持し、v20では新しいTask用 `/4` 起動基盤を実装した。短いbootstrap cwd、Task checkout、credential output、durable owner evidenceを別々の既存directory identityへ固定し、homeを含め物理・字句両方で分離する。起動用cwdは259文字、checkoutは既存ProviderInvocationと同じ2048文字まで。新しい明示opt-inとdecoderだけが使用し、旧 `/2`・`/3` のC# sourceとwire形状を保持する。

compiler利用前に実directoryと期待pinを照合し、junction・差し替え・root/env不一致を拒否する。Task evidenceを新規作成せず、全宣言rootを短いapp-owned supervisor workspaceから除外する。nativeはimage/auth/全directory ancestryをhandleで保持し、起動前後とfresh proofで更新確認する。合成Task native 8グループ（provider fixture 2件・両方matching signed Job0）、旧account native 7グループ、最終重点59/59・skip0、strict型検査・MAIN build・cwd独立dist smokeが成功。独立監査の未解消must-fixは0。v20固定記録

長い日本語checkoutへの読書きは合成exeの証拠で、実AppServer thread/start・model実行ではない。現在のTask runnerにはまだ接続せず、same-process account/private producer・thread前必須検査・durable issuer/replay認証は未実装。登録/実行/account provenance/configured match/original dispatch/閉鎖/settlement/再送flagはfalse。旧結果不明turnと全常用条件を保留する。controlled filesystemであり、同一userのmemory/mappingやcheck-to-spawn間隔をOS隔離とは扱わない。[境界と次の実装](ops/task-account-admission.md)

## 2026-10-16: 新規Taskのaccount証跡形式を実装、live発行・実行接続は未実装

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を保持する。** 実アカウント検証の利用者保留を維持して実装を継続。v19は新schema `negi-task-account-admission-evidence/1`のstrict parser、canonical JSON+LF、16KiB上限、hash、context完全比較を実装した。Task/config/binding/claim/attempt/intent/request、source版と保護reference/authority、schema2のJob identityとstart/image/launch/env/credential hashを別形式へ結ぶ。

親レビューでextra `__proto__`を隠せるcaptureを修正し、独自JSON scannerを削除した。22種類の構文上有効なTask/source/process差し替え（別の有効なRSA公開鍵を含む）、getter非実行、余分な項目、UTF-8/canonical/total-sizeを確認した。新規6/6と既存provider invocation/Master admission 17/17、skip0、server/test strict型検査が成功。独立監査の未解消must-fixは0。固定記録

この形式のparse/context一致は発行元の認証でも実プロセス証明でもない。live capabilityを作らず、旧Task receipt/owner/ledger/request/provider invocation hashesは変更しない。現在のTaskはJob/tree終了を証明するが、image/credential pinを証明しない。読取専用ABI3をTask providerへ代用しない。次はdurable owner evidence rootとselected credential output rootを明示して分離したattested Task launchと、同じprovider接続のprivate producer・thread前の必須検査を実装する。[実装境界](ops/task-account-admission.md)

登録/実行/account provenance/original dispatch/閉鎖/settlement/再送flagはfalse。実backend・positive brand・実repo・利用者/実機・性能/常用は未受入。v18の選択元・手動照合UIと合成検証の証拠、元R2の結果不明turn保留を維持する。

## 2026-10-16: 選択した認証元の照合をMAINへ接続、実アカウント検証は利用者指定で保留

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12を継続する。** 利用者の「実アカウント検証を保留し、実装を先に進める」に従う。現在の実認証情報を読まず・変えず、v18では既存server選択元のoriginal capability、同じsourceを使うABI3 private observer、手動照合画面を実装した。

`NEGI_ACCOUNT_SOURCE_ROOT`は既存selection/home/runsだけを開き、保護authority、設定版、credential、物理祖先を固定する。ブラウザからはopaque selectionRefだけをcookie認証・同一Origin・有界JSONのPOSTで受け取る。画面の表示・更新から観測を起動せず、失敗・保留中は操作を無効にする。選択sourceは既知のmodel writable rootと分離し、環境変数のcase aliasも子環境から除外する。

同一authorityのbusy/終了未確認を共有し、元run capability以外のpath指定を拒否する。正常終了を示すmatching signed Job0とsupervisor exit後だけscratch runを解放する。Windows削除は元targetと全祖先のhandle identityを確認し、rename/write共有を拒否して同じhandleを削除する。独立監査で見つかったpathname削除競合、Runs表記、階層上限、長いpath、日本語文字コードを修正し、最終未解消must-fixは0。監査

重点89/89・失敗0・skip0、重点test strict型検査、serverを含むMAIN build、dist/cwd独立smokeが成功。MAIN sourceのnative合成7グループ（6実プロセス事例、意図的な終了未確認1を含む）が通過した。UI componentはChromeの1280×900と390×844で明示クリック、状態更新、保留/失敗、overflowを確認した。UI成功表示は制御した合成DTOでありbackend成功ではない。固定記録

新しいselected observationのselectedAccountMatched:trueは、過去TaskのaccountProvenanceVerified/configuredAccountMatched/originalDispatchAccountVerifiedへ昇格しない。登録・実行・閉鎖・settlement・再送flagはfalseを保持する。実backend成功とpositive brand生成は未検証、egress計測なし。元R2の結果不明turnを再送・force close・capacity releaseしない。次は新規Task自身の元認証元と実provider processを結ぶ新しいadmission/receiptを実装する。実repo・利用者/実機・速度/常用条件は未合格。

## 2026-10-15: 保護されたaccount参照とABI3候補をMAINへ統合、実account・実Taskは未受入

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v17は保護された既存keyを開く小さなoriginal capability、別ABI3 package、private current-account clientをMAINへ接続した。既存key/ref/Task履歴を移行・生成せず、未設定時はunconfiguredで起動しない。server compositionは保護rootをsetup storageの除外へ渡し、既知のmodel writable root・authority・packageを操作前後に検査する。追加環境変数はcase aliasを含めmodel子環境から除外し、shutdownは所有observerの取消・終了を待つ。

HTTPはcookie認証付きGET `/api/account-identity/status`だけで、loopbackにも認証を要求する。状態確認からbackend要求・native起動は行わず、HTTPからpath/secret/callback/nonceを受け取らない。private観測はMAIN所有fixture namespace内の3directoryに限定し、物理ancestor identity、固定image/ABI3、credential pin、fresh署名proofと終了後source照合を要求する。結果はfixtureOnly:true/taskProvenance:noneであり、全登録/実行/照合閉鎖flagはfalseのまま。

独立監査でobserver間のbusy/終了未確認迂回、停止中の起動競合、並行鍵検査の失効競合、Windows case-sensitive siblingのlexical prefix問題を発見した。authorityRef単位の共有owner、native resume前までの取消伝播、最終invalid再検査、物理祖先identity比較へ修正し、再レビューで未解消must-fixなし。raw disk key bufferも導出後に長期保持しない。監査

重点102/102、移植したcredential/wire/parser 28/28、既存WindowsProcessTree 13/13、skip0、server noEmit・重点test strict型検査・MAIN build・dist/cwd独立smokeを確認した。Windows MAIN統合7グループでは即時/25ms admission取消、同一owner/busy/one-shot、不正token、observe中server owner停止、鍵置換後の永久失効、終了proof競合の共有hold、既存ABI2互換を通過した。ABI3 native4件は3件matching signed Job0、1件意図的未確認、ABI2停止1件は成功。source/type-onlyを含む相対static import graph268fileをnative実行前後と最終状態で一致確認した。固定記録

**MAINのsource/build統合まで。実account成功未確認・profile未登録・executionEnabled:false・default native hold継続。** 合成credential/keyだけで検証し、backend egressは未計測、GET未送信は不正token経路のsource推論として区別する。成功した観測結果、元dispatch account/process証明、実repo Task完結、人受入/実機/本番、速度/規模は未合格。prepared/resumeの正確な境界での取消と、NTFS case-sensitive実siblingは追加実機ケースとして残る。legacy dynamic agentは同一ユーザー権限の非sandboxであり、root除外/Job/FileShare.Readはcontrolled filesystemの保証に限る。[運用境界](ops/account-identity-candidate.md)

既存ABI2 image、旧package13file、凍結v8〜v16のsource/image/記録を保持した。MAINの旧source hashは意図した統合差分を持つため、v17の事前154fileとnative source snapshotを別保存し、旧記録自体の不変性と区別する。旧R2閉鎖/再送/枠解放/証明後付け、実認証の読込・変更、commit/pushはない。次はapp-owned credential sourceと新登録版のaccount admissionをMAINで具体化し、新しい実repo Taskの元証明と受入経路へ接続する。R1速度/規模、五設定実dispatch、日常入力/tools/並列、Windows/M3全画面/実機、2実repo/5作業日/10完結実Task/利用者受入を保持する。次packet

## 2026-10-15: 固定ABI3のprivate account client候補を接続し、鍵変更と終了証跡競合を拒否

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v16はv15とは別sourceへ、固定v14 image/ABI3・3つのfixture directory入力だけを持つmodule-private clientを実装した。tree/stream/transport・環境・endpoint・nonce・signer callbackをcallerへ渡さず、各initialize/account identity要求の前後でfresh /3 proof・private credential binding・署名用ストアを検査する。内部nonceと厳密な応答を要求し、raw account IDは既存保護HMACで即時pseudonym化する経路へ接続した。最終結果はmatching signed Job0後だけprivate brandを持ち、fixtureOnly:true/taskProvenance:noneと全登録/実行/閉鎖holdを保持する。

重点単体14/14・skip0・strict TypeScript、Windows統合matrix 8グループを通過した。native起動は6ケースで、5件はmatching signed Job0、1件は意図的な終了proof競合を未確認として扱った。鍵欠落時の未作成/未起動、既存保護導出の安定性/複製拒否、one-shot/入力捕捉、不正token拒否、observe中停止、鍵置換後の永久失効、hardlink拒否、30秒idle停止を確認した。proof競合は固定public error・観測結果なし・signedJobZeroConfirmed:false・瞬間的root不在を確認し、署名付きtree終了へ換算していない。native source/type-onlyを含む相対static import graph 162 file hashを実行前後と最終状態で一致確認した。固定記録 SHA256 `e99982d01c1b4f16de220164c48eb5ba52cd4b1a50376a9bf051460f9e633b20`。

独立監査で明示stopの内部error公開経路を指摘され、固定errorへ修正して最終nativeで再検証した。起動errorの固定化・stderr非保持/上限超過時失効も追加した。監査 本体runtime、凍結v14/v15、v8 source/image、旧packageを保持した。

**本体未統合・実account成功未確認・profile未登録・executionEnabled:false・default native hold継続。** 現行setupのaccount storeは無保護で、保護されたpolicy storeは別authorityだった。今回clientは固定QA namespaceに事前配置した合成keyをopenExistingで開くだけで、key/人受入/Task authorityを自動生成しない。保護された元server account authorityと本体composition/ABI3 packageの接続、実backend成功、成功結果の最終化は残る。実credential投入/model要求はなく、egressは未計測、GET未送信は不正token経路のsource推論として区別する。Task provenance、旧R2閉鎖/再送/枠解放、人受入/実機/本番、commit/pushはない。

次は保護されたaccount-reference capabilityをserver compositionで所有し、既存key/ref/config/Task履歴を保持した新しい登録版の境界を実装する。別ABI3 packageとprivate clientを本体へ接続してsource/build監査を通し、実current-account観測から新しい実repo Taskの元account/process証明・idempotent照合閉鎖・全作業一巡へ進む。R1速度/規模・五設定実dispatch・日常入力/tools/並列・Windows/M3全画面/実機・2実repo/5作業日/10完結実Task/利用者受入を保持する。次packet

## 2026-10-15: credentialのnative handle固定候補をWindowsで検証し、停止中照合の競合を修正

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v15は本体とは別のQA sourceで、credential HOMEからdrive rootまでの全祖先とauth.jsonのfile identity・SHA・サイズを捕捉し、native read-only handleを起動前から署名付きJob0/親ACKまで保持する候補を実装した。署名付きroot proof /3へ固定情報を含め、各fresh challengeと終了前に再検査する。private bindingは複製を拒否し、三つのdirectoryを同一fixture namespace内で分離する。環境は固定10変数に限定する。

重点単体16/16・skip0とstrict TypeScriptを通過。Windows native 9グループで、/3起動・合成cached auth読込・書込/削除/改名/hardlink拒否・fresh nonce・署名付きJob0・終了後handle解放・mutable input捕捉、誤SHA/leaf identity/祖先identity/祖先差替え/trace環境拒否、既存ABI2 /2互換を確認した。停止とfresh照合の競合を再現し、取消済みnonceの署名付き応答だけを破棄して終了確認を続ける修正後に再検証した。権限は停止時に永久失効し、複製proofで復活しない。修正前失敗も保存した。固定記録 SHA256 `43f0e04f5532b357e8f8cef588efdd14067176801d8ba8cf3e5c38bfc3f6cc39`。

独立source監査と本体/凍結版のhash保持確認を保存した。監査 本体runtime・v14 source/image・旧package・旧証跡は保持し、この追記以外のMAIN変更は今回行っていない。

**QA source候補のnative合成検証まで。本体未統合・profile未登録・executionEnabled:false・default native hold継続。** 実credentialの投入やmodel要求はなく、backend egressは未計測である。該当GETの未送信は、レビュー済みhandlerの不正token拒否経路からの推論として区別した。現在accountのprivate factory/receiptと保護されたserver signerとの接続は未実装である。FileShare.Read/Jobはcontrolled filesystemの保証であり、OS sandboxや同権限memory/mapping攻撃の連続防止ではない。実account/元dispatch証明、旧R2閉鎖/再送/枠解放、人受入/実機/本番、commit/pushはない。

次は固定ABI3 profileとmodule-private clientへ接続し、各RPC前後のnative/binding検査・内部nonce・厳密response検査・既存保護server signerによる即時pseudonym化・署名付きJob0後の現在account専用観測を成立させる。Task provenanceを混ぜず、新しい実repo Taskの元account/process証明とidempotent照合閉鎖へ進む。R1速度/規模・五設定実dispatch・日常入力/tools/並列・Windows/M3全画面/実機・2実repo/5作業日/10完結実Task/利用者受入を保持する。次packet

## 2026-10-15: cached credential専用のsingle-GET account RPC候補を実装し、Windowsで検証

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v14は凍結v8から別sourceへ分岐し、固定HTTPS endpointへの単一GETだけでbackend account IDを観測する候補を実装した。明示した `--verify-account` と空tools・File storeを必須にし、cached ChatGPT credentialだけを使う。proxy/custom CA/config、redirect、retry、refresh/reload/persistを継承せず、8秒/64KiB本文上限・固定エラー・sensitive headerを持つ。選択IDとbackend ID、送信前後のcached token/accountが一致しなければ拒否する。

WindowsでHTTP 9・RPC引数/Debug 2・schema/埋込み整合6の重点17/17、失敗/ignored0。schema生成2回は件数へ加算しない。最終schema入りsourceから専用hostもビルドした。native policy 4グループで、空でないtoolsの起動拒否、従来ABI2 descriptor/新RPC拒否、明示ABI3、未知引数/nonce拒否、同時2要求でも最初の1回だけ試行し以後消費済み、通常account変更・rate-limit・model/turn RPCの契約拒否を確認した。合成cached authの読込、全HOME file hash不変、全起動rootの終了を確認した。固定記録

独立source監査はCritical/High/Medium指摘なし。監査9 source hashが一致し、候補全9,005 fileを基底8,999 fileと照合してコード9・生成schema11・固定lock1の21変更以外は0だった。元v8の65 source、旧provider package13 file、固定image、本体関連18 fileを保持した。ビルド準備のmemory圧迫とSDK/cache指定の失敗は記録に残し、今回所有containerだけを操作した。元cacheはread-onlyのまま、incremental複製を省き、専用registry/SDK/targetとmemory上限で継続した。監査

**source候補のbuild/合成検証まで。本体runtime未統合・profile未登録・executionEnabled:false・default native hold継続。** HTTP成功はloopback TLSであり、native account RPCは不正な合成tokenを送信前に拒否した証跡である。Popen root終了は署名付きJob0や子孫containmentではない。実HOME/auth/backend、model turn、旧R2の閉鎖/再送、実account/元dispatch証明・人受入・本番・commit/pushはない。File store指定やbackend IDだけをTask証明へ昇格しない。

次はlogical credential HOMEの全祖先とauth.jsonのidentity/SHAを読込前から署名付きJob0後までnative handleで固定し、固定環境・nonce・現在accountのprivate receiptへ接続する。その後、新しい実repo Taskの元account/process証明、署名付きidempotent照合閉鎖・途中保存復旧へ進む。R1速度/規模、五設定実dispatch、日常入力/tools/並列、Windows運用/M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入を完成条件に保持する。

## 2026-10-15: managed-homeの論理/物理保存先を専用sessionへ結び、account読取の副作用を確認

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v13でmetadata用homeと `sessions` / `archived_sessions` の論理directory・direct junction target・物理root・全祖先identityをfactory内部で捕捉した。アプリのfixture namespace外、run output/checkout/active/archive rootの重複、間接junction、非canonicalなselected pathを拒否する。callerからbindingを受けず、元の三directory入力とprivate admission/resultを保持した。

起動前後、各RPC前後のfresh native確認、署名付きJob0後に同じmappingを再検証し、最終selectedPathをarchived flagに対応する物理rootへ限定する。native6項目でactive/archiveのdirect junction各121受動item・保存元全file hash不変・署名付きJob0、output/checkout重複拒否、RPC中/closing中の付替え拒否と全owned root死亡を確認した。重点102/102・skip0、server noEmit、build、ビルド済みobserverの別cwd/junction/121item/home不変/Job0も成功。初期unit8件は最終102件と重複するため加算しない。固定記録

独立監査はcontrolled filesystem内のsource consistencyとしてsource acceptance、未解消Critical/High/Mediumなしと判定した。点検間に同権限local writerが付替えて復元する一時readそのものの完全防止や、OS sandbox・実home一般の保証ではない。より強い境界にはlogical rootと祖先のnative handle pinが必要である。監査

固定v8のaccount sourceを独立調査し、65 source hashも再照合した。metadata-onlyのaccount/readはcached email/planの表示に限られ、backend account IDを返さない。既存rateLimits handlerは通信とtoken refresh/persistを伴い得るため接続しない。JWT claim・local HMAC・package statusを実account証明へ代用しない。次はcached credentialだけを使い、固定HTTPS origin/path・redirect禁止・proxy/config非継承・応答/時間上限を持つ専用single-GET経路を実装する。調査と次の接続点

**本体sourceへ反映・fixture検証済み、profile未登録・executionEnabled:false・default native hold継続。** 実home/auth/network/model/旧R2/installed CLIへの操作、実account証明・人受入・本番・commit/pushはない。v12 package/binaryと凍結v8–v12証跡、既存dirty work、exact rollback preimageを保持した。新しい実repo Taskの元account/process証明、署名付きidempotent照合閉鎖・途中保存復旧、R1速度/規模、五設定実dispatch、日常入力/tools/並列、Windows運用/M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入を完成条件に保持する。

## 2026-10-15: 固定metadata runtimeをアプリ管理packageへ移し、配置・改変・導入競合を検証

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v12で専用metadata runtimeの固定exe・manifest・65 sourceのprovenance・上流licenseをアプリ管理packageへ配置した。source/ビルド済みmodule自身から場所を決め、MAIN runtimeの一時QA directoryへの依存を除いた。入力は既存の `.ebi-team/metadata-fixtures/` 内三directoryに限定し、実homeや元R2へは広げない。[packageと導入・回復手順](../tools/negi-metadata-runtime/README.md)

起動前・native起動後・署名付きJob0後にcanonical親、通常単一link file、size/SHA、file/directory identityを再検査する。manifest/provenance/licenseも必須。native image/祖先handleのpin、各RPCのfresh証明、private session/resultとconsumerのexact object検査を保つ。installerは既存の固定binaryを明示指定してexclusive作成・flush/close・再読込し、既存fileを上書き/削除しない。同時導入は最大10秒のread-only検証へ収束し、partial fileは保存して明示的な単一file回復手順へ委ねる。

最終sourceでnative13項目、installer6項目（同時2caller成功）、既存経路を含む重点96/96・skip0、client/server noEmit、buildが成功。ビルド済みコードも別cwdから121受動itemを読み、保存先全file hash不変・署名付きJob0・account/閉鎖のfalse維持を確認した。manifest書き戻し、起動間隙/検査中/終了時の改変、Job0後のimage置換、link/alias、partial/競合、偽status/factory、実行item、stop競合を拒否する。固定記録

先行a1は終了後のimage write試験で一時的なWindows EBUSY、license追加後のa3は並行検証中に15秒supervisor起動期限で拒否された。期限を緩めず、分離したa4を最終確認に使った。先行合格や再実行を最終件数へ加算せず、速度/p95合格とも扱わない。installerの親directory検査は排他的lockではなく、controlled app directoryを前提とする。失敗したpartialを自動削除せず、同時読取receiptをdurable publication proofへ昇格しない。

独立静的監査はこの限定package差分に未解消Critical/Highなしと判定した。**MAIN統合・local package検証済み、profile未登録・executionEnabled:false・default native hold継続。** account/元dispatch未証明、実account/model turn/人受入/本番は0。凍結v8–v11証跡・旧package13fileをhash照合し、既存dirty workと今回のpreimageを保持した。旧installed CLI baseline pathは現在存在せず、別配置をread-onlyで計測したため、過去CLIのhash連続性は未確認として記録する。本作業によるCLI変更、commit/pushはない。監査

次は意図した登録とmanaged home/junctionのcanonical読取、現在/元dispatchのaccount/process証明を接続し、新しい実repo Taskの完結、署名付きidempotent照合閉鎖、途中保存復旧へ進む。R1速度/規模、五設定の実dispatch、日常入力/tools/並列、Windows運用・M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入は完成条件として保持する。

## 2026-10-14: 専用検査sessionを本体へ統合、PowerShellの保存先cache副作用を解消

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v10の起動証明・fresh native確認・完全なv8履歴検査・署名付きJob0をMAINの7 runtime fileへ統合した。起動profile/admissions/接続client/成功resultの証明はprocess module内に限定し、公開factoryは一度だけ使えるsessionだけを返す。普通のclientには内部RPC/lifecycle hookだけを設け、public authority option・raw起動factory・renew APIを追加しない。本体統合と境界

統括側の専用consumerは本物のfactoryを固定して呼び、clone前に本体で発行したresultそのものを検証する。返すのは別の観測schemaで、accountProvenanceVerified/configuredAccountMatched/canClose/schedulerSettled/executionStarted/automaticResendはfalse。旧reconcilerのaccount一致証明へ変換しない。installed nativeの起動保留とindex compositionは維持し、旧R2の再送・閉鎖・枠解放・証明の後付けは行わない。

移植時の先行native試験はTEMP/TMP不足のgeneric fixtureで失敗し、fixtureだけを修正した。次に長いRPC timeoutでPowerShellが履歴保存先へModuleAnalysisCacheを作る実副作用を検出した。期待を緩めず、監督プロセスには履歴読取envを継承させず、home/appdata/tempを所有する終了証跡rootへ固定し、PS cache/cleanupを無効化した。target envは従来どおり署名付きbootstrapでRootへ渡す。v10の短い合格を長時間の不変保証へ換算しない。

修正後のMAIN専用session17項目・監督プロセス13回の実env・全home hash（実30秒idle待機も含む）不変、起動14項目、renewal9項目、署名5件、既存重点77/77が成功。consumer/reconciler16/16は旧inspector3件が77件と重複するため加算しない。noEmit/buildも成功し、ビルド済みJavaScriptから121受動itemを読み、保存先不変・Job終了確認・account/閉鎖のfalse維持を確認した。強制control失敗時のroot死亡を署名付き終了確認へ換算せず、先行失敗・再実行を最終件数へ加算しない。固定記録

独立監査は限定したoffline観測のMAIN統合をsource acceptanceと判定し、未解消Critical/Highなし、cache副作用の解消と非公開境界・consumer・起動保留を確認した。**本体コードへ統合済みだが、profile未登録・executionEnabled:false・account未証明、実account/model turn/人受入/本番は0。** v10/v9の固定source・旧package13file・installed CLI・既存dirty work/auth/MCP/Vaultを保全し、rollback用preimageを保存。commit/pushなし。監査

次は固定profileのpackagingと意図した登録、managed home/junctionのcanonical読取と現在/元dispatchのaccount/process証明へ進め、新しい実repo Taskの完結・署名付きidempotent照合閉鎖・途中保存復旧を接続する。R1速度/規模、五設定の実dispatch、日常入力/tools/並列、Windows運用・M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入を完成条件として保持する。

## 2026-10-14: 起動profile・fresh生存確認・専用検査sessionのv10候補を実装、重大3件を解消

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v9に残った完全なcode-owned起動profile、native rootのfresh生存確認、AppServerProcess/client/full-v8検査へのprivate接続統合を外部候補で実装した。固定imageのpath/size/SHA・args・protocol ABI・descriptor・supervisor/source SHA・env policy/digest・timeoutを束ね、入力は所有packet内のcanonical三directoryに限定する。Windowsのcase-only・親子path重複・junction・非canonical表記を拒否し、終了証跡が履歴保存先やTask checkoutへ書き込まれないようにした。候補の構成と境界

各RPCの前後に新しいnonceを送り、保持した実root process handleから生存・start identity・Job所属を署名付きで確認する。nonce再利用、別起動proof、改変署名、並行renew、root/control/supervisor/stream終了、RPC/transport失敗、stopで接続を永久失効させる。専用sessionはraw client/tree/streamを返さず、固定descriptor・全v8 snapshot鎖・二回の完全inventory・Task期待値・受動itemを照合し、最終renewと署名付きJob0を終えてから別schemaのprocess-local resultを返す。公開isolated clientの旧booleanはfalse、accountProvenanceVerifiedはfalseのまま。未使用30秒・検査全体120秒の期限とtransport-only closeからの所有Job終了も追加した。

Windows native起動14項目、renewal9項目、専用session14項目、互換性61/61、署名wire5/5、noEmitが成功。121受動itemを2ページで読み、全RPCの異なるnonce、履歴保存先の全file hash不変、署名付きJob0を確認した。最終sourceでaccount未証明のpositive routeも再確認。強制control/supervisor失敗では権限拒否と所有root死亡を確認したが、署名付き終了証跡へ換算しない。再試行や先行型検査の失敗は件数へ合算しない。fake HOMEのみで実account/model turn/人受入は0。固定記録

独立監査は固定10 sourceの外部candidateをsource acceptanceと判定し、F1/F2/F3のCritical3件を閉鎖、新規Critical/Highなしを確認した。native保存ログの確認と独立noEmitの証拠であり、独立native再実行ではない。**MAIN runtime未反映・未登録・executionEnabled:false・default native hold継続。** MAIN採用前にはlow-level raw factoryをprivate/test seamへ狭め、専用consumerへ直接接続する。account/元dispatch/managed home・junctionの保証、本採用、利用者受入、本番を今回のsource acceptanceへ換算しない。実装監査

次はholdを保ったMAIN private consumerへの統合と、そのexact差分の否定試験を進める。新しい実repo Taskと元送信時のaccount/process証拠から署名付きidempotent照合閉鎖・途中保存復旧へつなぐ。旧R2依頼の再送・強制閉鎖・枠解放・証明の後付けは行わない。R1速度/規模、五設定の実dispatch、日常入力/tools/並列、Windows運用・M3全画面/実機、2実repo・5作業日・10完結実Task・人受入は引き続き完成条件。v9源・旧package13file・v8 binary・MAIN runtimeを保全し、commit/pushなし。

## 2026-10-14: 起動binary証明のv9外部prototypeをnative検証、本体の登録保留を継続

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** v8のsource整合性確認に続き、固定System32 PowerShellとin-memory C#による起動証明の外部prototypeを実装した。実PowerShell・root imageのSHA/file identity、親/supervisor/rootのprocess identity、args/cwd/env digest/ABI/descriptor/fresh nonceを署名付きproofへ束ねる。rootをJobに所属した停止状態で作り、親のprepared proof検証とnonce付きresume後に再開する。root file上書き・root/親directory renameをhandleで拒否する。

秘密鍵/config/envはowned anonymous stdinのbase64一行に限定し、named pipeへ渡さない。正しいtokenで先着したfake peerにも秘密を渡さず、改変されたprepared proofでは作成済みrootを再開せず終了した。bootstrap後の最初の入力とUnicode/空/quote/backslash引数を保持した。不要なlegacy helper compileをattested経路から除き、bootstrap write callback/close/errorを監視する修正を加えた。元のJob/2経路は非attestedとして維持する。候補と境界

最終外部candidateでnative13項目、wire/signature4テスト（skip0）とnoEmitが成功した。固定v8 a5 binary（SHA256 2505ab604f317a853fb43eddc3bf809077262a41bf48753b0ec7cf23b93e8190）の初期化も同経路で確認。最終provider起動5,786msは単一観測で、速度改善/p95合格ではない。fake HOMEのみで実account/model turn/人受入は0。全成功scopeの最終Jobは空。初期compiler/command-length/detached起動とfixture分類/schema順序の失敗は成功へ換算しない。固定記録

**MAIN未反映・source acceptance未到達、candidate未登録・executionEnabled:false・default native hold。** 独立監査でunused compile・bootstrap writeの2件を解消したが、完全なcode-owned profile、fresh native root liveness、AppServerProcess/client/transport/full-v8 inspectionへのprivate lease統合のCritical3件と、全lifecycle/cleanup否定試験が残る。cached event state・plain proofのprofileMatches・lease tagだけでcurrentSelectionVerifiedをtrueにしない。監査

次はnative保持handleでroot PID/start token/Job所属をfresh challengeへ署名し、全RPC前後・transport close・stop/exitでleaseを検査/失効する。path/size/cwd/envを所有するprofileを整え、全関連検査と独立acceptance後に本体へ接続する。実account/catalog・broker相関・実turn containment・実repo一巡、速度/規模、五設定の実dispatch、日常入力/tools/並列、Windows運用/M3全画面/実機、2実repo/5作業日/10完結実Task/人受入は継続する。

旧R2 request/turn/枠を再送・終了・解放せず、新しいproofで元provenanceを補完していない。本体v8の3ファイル・Windows既存2ファイル・v5配布13ファイル・installed CLI・HEADをhash再照合し保持した。全dirty作業の再検証とは扱わない。commit/pushなし。

## 2026-10-14: 履歴の世代と現在設定を全RPCで照合するv8候補を検証

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** R2の履歴確認に、現在のSQLite行のprovider/model/effort/cwd/明示nameと、管理root・選択file・履歴内容を束ねる世代証明を追加した。本体は最初のheader、全turn pages、2回のitem inventory、最後のheader/turn pagesを同じ証明で照合する。同じ論理thread/turn/item IDでも、保存先の交換、A→B→A、行設定・内容・root identityの変更や空ページの証明欠落を拒否する。revert filenameと圧縮履歴の物理保存先も保持する。

Windowsでは管理root・親directory・選択fileのhandleを保持し、DELETE共有を許可しない。元DB/WAL/SHMをSQLiteで開かず、確定済みsourceの専用コピーから読む。raw SQLite cohortと、APIへ正規化したmetadata行のdigestを分け、空model/未設定effort/nameの通常互換性を保持する。これはsourceの整合性確認であり、応答したbinaryの認証にはならない。隔離接続の`currentSelectionVerified:false`・`complete:false`・`noExecutableItems:false`とdefault native holdを維持する。実装と境界

公式LF archiveへ累積patchと固定lockを適用し、65 source/schema hashを照合したlocked Windows dev-small buildは270秒で成功。binary SHA256は`2505ab604f317a853fb43eddc3bf809077262a41bf48753b0ec7cf23b93e8190`。1,312第三者依存と内部161 version補正を保持する。生成TS/JSON・stable/experimental埋込schemaを更新し、4 schema回帰とrequired-nullable wire契約1件を通過した。上流全suite合格は主張しない。固定記録

同binaryで世代16項目、SQLite/WAL19項目、履歴32項目、native生成空履歴・合成pointer切替、policy17項目/16自然終了/10plan拒否、署名付きJobのEOF/metadata停止/active候補停止3条件が成功した。本体重点53テスト（skip0）と最後のsource変更後のclient/server noEmit・production buildはexit0。独立監査はsource consistencyとsynthetic native fixtureの範囲でPASS。root-binary attestationがないためauthority/採用/自動完了/実行の昇格は未合格である。監査

20MiB DBの4同時要求は全応答まで23,279ms、続く履歴1問は6,030ms。速度目標・p95・release性能は未合格。ライブSHM不変は公開header先頭96bytesの観測に限り、Windows lock bytesを含まない。fixture ownerの意図した更新と各RPC自身のwriteを区別した。途中の古いbinary/buildとJob起動前のUTF-8/SQL fixture準備失敗を最終成功へ換算しない。

候補未登録・executionEnabled:false、実account/model turn/人受入は0。旧R2 request/turn/枠を再送・強制終了・解放していない。既存CLI・v5配布13ファイル・HEADをhash再照合し保持した。本体の累積diffには以前の作業を含み、全dirty作業の再検証とは扱わない。commit/pushなし。

次は固定binary/args/ABIをWindows supervisorの署名付きroot image証拠へ結び、同じ生存connectionに限定した内部leaseを実装する。旧R2の不足した元account/containmentを新しい証拠で補完しない。実account/catalog・broker相関・実turn containmentからfresh実repo一巡へ進み、Full/legacy、取消/競合、速度/規模、五設定の実dispatch、日常入力/tools/並列、Windows運用、M3全画面/実機、2実repo以上・5作業日以上・10完結実Task以上・利用者受入を継続する。次の契約

## 2026-10-14: 現在のSQLite保存先から履歴を読むv7候補を実装・固定検証

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12を継続する。** R2の履歴確認用に、元のDB/WAL/SHMをSQLiteで開かず、確定フレーム・checksum・同一file identity・管理rootを照合して専用コピーから現在の保存先を選ぶ経路を追加した。各履歴RPCの前後でselectionを確認し、索引欠落や不整合では旧filenameへfallbackしない。祖先探索と内容読取を制限し、同時source読取は1件、コピー書込みと後片付けをblocking workerへ移した。

公式LF archiveから36 source hash・固定lockを照合したWindows dev-small buildは216秒で成功。binary SHA256は `964e034f00e81ea7efb8028810e683cf53761b75b27c47c8be28ad56668250b2`。1,312第三者依存と内部161 version修正を保持し、既存固定file-id/same-file/sha2参照だけを追加。19 SQLite/WAL項目、32履歴項目、native生成データの空履歴読取と合成pointer切替による新履歴選択・旧turn除外、16 policy exit0・10 plan拒否、署名付きJob EOF/metadata停止/active候補停止の3条件が成功した。最終Jobは空・元root dead。実account・model turn・thread/revert RPC・人受入は0。固定記録

20MiB DBの4同時読取要求は全応答したが約25.9秒、その後の履歴1問は約6.8秒。速度・p95・release性能は未合格。24要求の先行診断は30秒timeoutでprovider側の未処理要求が残り、取消成功へ換算しない。単一RPCの現在pointer確認は進んだが、本体の複数turn/item RPCを同じ世代へ束ねる証明と、同じSQLite行のmodel metadata照合は未接続である。`currentSelectionVerified:false`・default native hold・v5配布候補・旧R2 request/枠を保持する。候補未登録・executionEnabled:false。Full/includeTurns/legacy、取消・swapの決定的試験、実account/catalog・broker相関・実turn Job証拠・実repo完結と常用受入が残る。次の契約・独立監査

本体guard2ファイルとv5配布13ファイルのSHA、HEADを再照合し、変更なし。全dirty作業を再検証したという主張はしない。commit/pushなし。次は上記の世代証明とmodel行を本体照合へ結び、実account/catalog・許可tool call/応答・exact binary登録から新しい実repo一巡へ進める。

# Negi-Teams 実装と受入の現在地


## 2026-10-14: 履歴候補v6のnative検証と、現在の保存先が未確認の場合の本体ガード

R2の安全な確認経路を進めた。読み取りが完了したことと、現在の保存先を確認できたことを本体で分け、隔離metadata-only接続では `currentSelectionVerified:false` の間、`processSafety.complete` / `noExecutableItems` をfalseに保つ。接続終了で確認状態を消し、dispatchや旧R2依頼は変更しない。本体の関連49テスト（skip0）、client/server noEmit、buildが通過した。本体差分と原本

公式固定sourceからの累積33ファイルのv6候補は、clean LF archive→standalone patch→全33hash照合→locked Windows dev-small buildを340秒で通過した。binary SHA256は `59a1d2434066bf101c2bd0b715f1d7d8fc516fdda382a4bb7fc835df2656d16e`。1,312第三者依存を保持し、local thread-storeに既存固定sha2 0.10.9参照を1件追加した。通常のuser/agent/reasoning、先行review item、反復snapshot、rollbackのscoped ID、forkの正確なbyte/ordinal cutoff・active境界、未完了turn、JSONL/zstd、同サイズ/mtime改変、未知/不整合記録拒否、raw tool/control/outputの保守的な実行証拠を含む32 native項目を確認した。内容読取は32MiB/行4MiB/圧縮window32MiB等を制限し、12並行要求で1件だけ受理（337ms）。ファイル不変・署名付きJob空・元PID identityのdeadも確認した。固定記録

nativeのidle起動が作った正規paginated保存データを別のmetadata-only Jobで読めた。さらに同じnative製SQLite schemaを用い保存先pointerを合成切替し、旧ファイルが返る欠陥を再現した。本体ガードが `inventoryComplete:true` と `currentSelectionVerified:false` を分け、自動完了扱いを止めることを確認した。これは実thread/revert RPCや実モデル作業ではない。policy/auth回帰は16 fake-home exit0・10 plan拒否、Job EOF/metadata停止/active候補停止の3条件も通過した。実アカウント・実モデルturn・利用者受入は0。

**authoritative metadata採用は未合格。** 現在のSQLite pointerまたは別の検証済みownerの保存先を前後で照合する経路、ファイル探索の件数/時間上限、Full/includeTurns/legacy互換が残る。独立監査は本体ガードの封じ込めを確認したが、この保存先の権威性をP1 BLOCKとして保持した。v6は未登録・実行許可falseで、既存v5配布候補とdefault native holdを保持する。監査

次は現在の保存先を保証したread-only選択と探索上限を実装し、実account/catalog・call ID/応答・exact binary登録と実turnのJob終了を確認してR2の実repo一巡へ接続する。旧R2依頼を今回のfixtureで閉鎖・枠解放・再送しない。R1速度/規模、五設定の実dispatch、日常入力/tools/並列、Windows運用・M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入を全体の完成条件として保持する。commit/pushなし。

## 2026-10-14: 専用provider候補を固定ビルドし、metadata副作用とWindows Job終了を検証

**Codex代替として常用合格前。計画版70・実行プラン47・モデル設計29、全R1〜R7/S01〜S12の目標を継続する。** 公式Codexの固定commitに26-file差分を加えた別名のprovider候補を作り、再現用patch/固定lock/build手順/native検証を `tools/negi-host-provider-harness` へ保存した。host未登録・executionEnabled:false・既存native起動保留を保持する。候補と証跡

process-ownedなtool/RPC/config制限に加え、metadata起動の認証更新・共有SQLite復旧/保存・cache更新・Windows Desktop共有登録・analytics/OTELを抑止した。独立監査の追加3件はsource上で閉鎖。cached認証は既知の個人/Team系9プランだけを許可し、管理系・未知・欠落したプランを起動前に拒否する。Linux check/locked check、Windows dev-small build、正規tagへのpatch適用、全26 source hashが一致。release buildや本採用へ換算しない。 保存したbuild scriptの新規clone/archiveからの全手順も成功し、別hashの新binaryで同じnative/Job条件を確認した。繰り返しを別ケース数へ合算しない。

exact候補binaryのnative検証は16 fake-homeプロセスのexit0と10件のplan起動拒否を確認した。Desktop名・期限切れ偽OAuth・禁止RPC・破損SQLite/WAL/SHM・認証/cache/projectファイル不変を確認した。Windows Jobのmetadata EOF/metadata停止/active候補停止の3条件で署名付きdurable exit receipt、activeProcesses:0、元PID/start identityのdeadを確認した。別のsystem-layer試験入口では既定/明示有効HTTP OTLP/gRPC OTLPの3条件で接続0・ファイル不変を確認した。canonical外部analyticsと共有provisioning service記録は動的監視しておらず、source guardの監査証拠と区別する。実アカウント・実モデルturnは0。固定記録

次は正規JSONLの一貫スナップショットから既存のページ化turn/itemを完全に読む経路を実装し、実call ID/応答・account・exact binary登録と実turnのJob終了を確認する。旧R2未確定依頼は当初のcontainment証拠を欠き、今回の証拠で閉鎖・枠解放・再送しない。実repo一巡、五設定の実dispatch、速度/規模、日常入力/tools/並列、Windows運用、M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入は残る。commit/pushなし。次の履歴設計

## 2026-10-14: 統括の未確定依頼を照合する画面・APIを追加、native起動は隔離harness待ち

**Codex代替として常用合格前。R1〜R7/S01〜S12の完成目標を継続する。** 保存状態から `/storage/master-turn` へ進み、メンテナンス中に未確定の依頼を選んで同じthread/turnの状態を確認する読み取り専用経路を追加した。元のrequest/dispatch/provider hash・scheduler owner・署名付き設定・canonical directoryを前後で照合する。現在設定のアカウント一致を元の送信時の証拠へ換算しない。`canClose:false` / `schedulerSettled:false` / `executionStarted:false` / `automaticResend:false` を保持し、旧実依頼の枠解放・再送・復旧・outcome/proof保存は追加していない。変更・検証・限界・戻し方

独立レビューで、メンテナンス起動のV2履歴verifier不足、provider item inventoryのclosing不足、画面のexecutionStarted検証漏れを指摘された。既存証跡だけのlazy readerを実行サービスから分離してメンテナンスへ接続し、完全なitem ID/type列を二回照合し、画面の安全フラグ検証を修正した。重点14ケース、provider回帰8ケース（ほか37名はskip）、署名/native indexed1ケース、実indexメンテナンス1ケース、既存V2履歴3ケースが成功。実index試験のV2 semantic proof gateは制御fixtureで、実署名V2成果の受入証拠ではない。1440/320・明暗の描画4条件でkeyboard/reduced-motion・失敗/空/保留/unsafe応答拒否を確認し、型検査/buildはexit0。fixtureの先行失敗を成功数へ加算しない。

read-only調査の対象は `codex-cli 0.162.0-alpha.17.2`。`exec --ignore-user-config` はproject/managed等の層とplugin状態を排除せず、動的tool callも拒否するため採用しない。installed app-serverはthread作成前にplugin更新処理を開始し得る。最終managed feature状態をCLI overlayだけで保証できないため、新しいmetadata inspectorもnative起動前にcode-owned holdを置いた。今回、実provider・実モデル・旧hostの再起動・新Task編集・人受入・repo反映・commit/pushは行っていない。

次は専用harnessで `PluginStartupTasks::Skip`、全reloadの設定・外部runtime制限、thread/turn両方のcode-owned ToolPolicy、実call IDとWindows Job終了証拠を固定する。検証したexact binaryでのみ起動保留を解除し、元の送信時のaccount/process identityを持つ新記録から署名付き・idempotentな照合閉鎖と途中保存復旧を完成させる。旧実turnは当初のcontainment証拠がなく実行MCPを含むため、今回の中断metadataだけで解放しない。次の実装packet。実repo一件の完結、五設定の実dispatch、速度/規模、日常入力/tools/並列、Windows運用、M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入は残る。

## 2026-10-14: 変更後の通常一巡は成功、実UI作業の計画turnは結果不明で照合へ

**Codex代替として常用合格前。** 計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体の残要件を保持する。

変更後の通常v13は1ケース/exit0、約29.16分で、失敗した修正の復元/解放→再起動/モデル再送なし→新修正の固定検証→同じReviewの新未受入成果版まで通過した。終端で全795 launch hashとHEADが一致した。採用POST139,386ms、その後のTask GET122,496msで、速度は未合格。別のR2準備やmetadata probe/サーバー起動を並行した単一fixtureであり、p95や純粋な改善効果とは扱わない。終端と計測

利用者が選択したNegi-TeamsのUI改善用に、同じHEADの独立クローン、専用Vault/設定、実ログインで照合した版付きモデル登録を用意した。対象2ファイルと型チェック2種/buildを固定し、元クローンの事前検証は全成功・Git cleanを保持した。初回configuration/1の起動保留は、実カタログからconfiguration/2の登録を揃えて解決し、実providerの統括起動とexecutionHeld:falseを確認した。モデル/推論強度は既存host設定から選び、役割へモデル名を固定する規則は追加していない。準備・モデル登録

実統括へ契約案作成を一度依頼し、要求の永続化とnegi_list_projects/negi_read_projectの成功を確認したが、120秒のturn completion timeoutで結果不明になり、provider接続はSIGTERMで終了した。契約案保存・worker編集・利用者受入・repo反映は未確認/未実施。別要求へ再送・ホスト再起動・状態の強制解除は行わず、同じthread/turnの照合を次に行う。保存したWS履歴では二つのtool結果までが確認範囲で、tool表示区間は0ms/223ms。停止理由をtoolの遅さと断定しない。結果不明の記録

R3の完全なSourcedExecutionAssignment・catalog・契約/文脈/計画参照を保持する純粋な/3設定候補は外部packetで実装し、重点3ケース/virtual noEmitを確認した。独立監査ではコードのmust-fixなし、記録のsource hash誤記を指摘。元記録を保持して親manifestへ実bytesの64桁hashと依存4ファイルを固定した。本体への反映と通常の登録/dispatchは未接続で、五設定の保存を実適用済みにしない。訂正した候補記録

速度・規模/native競合、実repo一件の完結、五設定の自由変更と実dispatch、日常入力/tools/並列、Windows運用、M3全画面/実機、2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入は残る。commit/push・人の成果受入は追加していない。

## 2026-10-13: 採用と成果表示の読み取りをまとめ、本体の重点確認を通過

**Codex代替として常用合格前。** 計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と全体の残要件を保持する。

修正版の再読込を3つの純粋な読み取り区間に分け、各終了確認の後にReview/Task/schedulerへ保存する。借りた接続やledgerを区間外へ持ち出さない。成果表示は修正版がある場合のmanifest/実行証拠の読み取りをまとめ、受入直前の再照合も終了確認後に署名・保存へ進む。原成果の表示へ余分な共有接続は追加しない。既存の署名済み記録からの再試行、途中保存の修復、履歴、HTTP/保存形式を保持する。

候補12ケース（再読込7・サービス5）、候補2ファイルのserver noEmit、独立sourceレビューのmust-fixなしを確認し、主担当が条件を満たしたと判断して本体へ反映した。独立レビューの結論は条件付き採用のままであり、更新された無条件承認とは扱わない。本体では新しい失敗境界6ケースと認証採用HTTP1ケースの計7ケースを再確認し、client/server noEmitとbuildはexit0。候補と本体の重複確認を19ケースへ合算しない。変更はsource2/test2で、ほか791パスとHEADを保持した。反映と検証・実差分

3区間それぞれの終了確認が失敗した場合、成功を返さず、保存済みの署名記録から再試行で一度だけ公開できた。書込・署名・登録は共有読み取りの外で、重複公開やモデルの再実行を防いだ。authority/provider/確認操作は制御したfixtureであり、実provider・実利用者の受入へ換算しない。

変更前の通常v12は約29.18分で一巡成功したが、採用POST166,254ms/その後のTask GET165,597msで速度は未合格。今回の変更後の通常一巡・native 6-reader競合・p95・規模試験は未確認。次は同じ期限のfresh通常経路を測り、必要な速度改善後に実repo一件の依頼→受入→元repo反映→次依頼へ進む。全体の完了日はその実測後に見積もる。五設定の実dispatch/自由変更、日常入力/tools/並列、Windows運用、M3全画面/実機、2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入は残る。五設定保存はstaged/実適用false、Task3準備は登録/実行false。commit/pushは行っていない。

## 2026-10-13: 通常v12の全一巡が成功、読み取り共有を本体へ反映、常用と速度は未合格

**常用合格前。** 計画版70・実行プラン47・モデル設計29、R1〜R7/S01〜S12と既存の全Phase/NT/CRを保持する。

通常v12はexit0、1ケース成功、試験1,750,785.955ms（約29.18分）。初回Task→修正失敗→署名付きnative復元/解放→再起動時のモデル再送なし→新修正の固定検証→採用応答→同じReviewの新しい未受入成果版を確認した。元成果bytes、Task/Reviewの履歴prefix、元repo、合成providerの正確な回数も保持した。終端で全795 launch hashとHEADが一致した。終端

採用POSTは166,254ms、その後のTask GETは165,597ms。工程別の初回revision-replayは51,477.762ms、Review登録は28,538.926msで、順序付きtrace区間内にauthority-loadをそれぞれ18回/10回観測した。採用後区間では83回を観測した。区間の観測数を構造的な因果帰属や削減効果とは扱わず、入れ子のinclusive時間は合算しない。単一・合成providerのfixtureで、p95や通常速度合格ではない。工程別記録

終端・795 hash照合後、純粋な採用source確認に限るconnected readonlyの4ファイルをMAINへ反映した。実際のscoped verifyBinding/withBindingReplayをTask ledgerへ渡し、各checkAgainを別の新しい境界で開閉する。元runnerの別connectionを使わず、caller/署名/receipt/公開/replay/appendをscope外に保持する。loadRegisteredは同じ完全configの有効な祖先scopeでだけ再利用し、title/digestと登録bytesの再読を保持する。unscoped/expired/foreignは元の一接続経路を保持し、汎用cacheを増やさない。実差分と結果

候補のauthority3件/source5件、MAINでのsource5件再確認と認証採用HTTP1件、client/server noEmit/buildが成功し、独立監査は採用可/must-fixなし。重複を除く候補9ケースで、MAINは6ケース。HTTP fixtureのauthorityはcontrolled objectであり、候補authorityの実装動作は別の3ケースで確認した。外部HTTP overlayのauthority直接importも動作証明と扱わない。現在の4ファイル変更後へ、変更前の通常v12成功を移し替えない。現在sourceの通常一巡・速度効果は未確認。

次は初回replay/Review登録の大きい純粋なreadを絞り、append/署名/register/providerの前にscopeを閉じる改善へ進む。public snapshot全体のscopeはsummary6並列・writer待機が未検証のため広げない。必要な改善後のfresh通常試験、起動15秒・受付p95 1秒・一覧/詳細p95 2秒・1000run/10000event、実repo一件の依頼→受入→元repo反映→次依頼、五設定の実dispatch/自由変更/復帰、日常入力/tools/並列、Windows運用、M3全画面/実機、2実repo/5作業日/10完結実Task/S01〜S12/利用者受入を継続する。五設定保存はstaged/実適用false、Task3準備は登録/実行false。新しい実provider・人受入・commit/pushは追加していない。

## 2026-10-13: 採用成功後の重複照合を削減、通常一巡と常用は未合格

**常用合格前。** 計画版69・実行プラン46・モデル設計29、R1〜R7/S01〜S12を保持する。通常v11の180秒timeoutは失敗のまま保持し、旧fixtureを再起動・再送・復旧しない。

修正版を初めて保存する成功経路で、最初の認証済みreplayを現在候補とadmissionのclosing完了後に使い、直後のrecover→再replayを省いた。再読したprepared payloadと返却されたadoption/commit receipt、replay内のpayload/journal/verificationと入力human authorityを一致確認する。Review登録はsource gate外で、restored.currentの時だけ一回。既存commit、再試行、部分保存、repair、初回replay失敗、closing失敗、登録失敗/ACK喪失後の再試行は従来のfull recoverを保持する。HTTP schemaと永続形式は変わらない。実差分・証拠

比較試験はpreimageのfresh readCommitted 3回を再現し、候補は1回、再試行は従来の追加3回を確認した。外部候補8ケース、MAINでの重点3ケース再確認と認証採用HTTP1ケースは成功。重複を除く計9ケースで、noEmit/client・serverとbuildはexit0、独立監査は採用可/must-fixなし。認証HTTPでもfresh publication内のreplay一回・recoverなし、同じReview ID、新旧成果hash、未受入、再起動時のモデル再送なしを確認した。元provider/元verifierは合成で、revision固定検証は既存contained Windows verifierを使う。単一fixtureの時間を速度目標や実利用合格へ換算しない。

最初の比較試験はperformance assertion前に、古い合成元verifierの検証owner不足で失敗した。そのlogを保持し、validationFixtureだけを全設定コマンドとdiff-checkの終了記録を持つ現在の仕様へ合わせた。製品の終了確認条件は弱めていない。

採用前のconnected read候補はMAIN未適用。コピーしたauthorityの3ケースは通るが、通常のloadRegisteredを一照合から開閉二照合へ増やし、source確認が元runnerの別connectionを使う可能性が残る。同じconnected runnerのverifyBinding/withBindingReplayをpure source captureへ渡す接続と実load回数を確認してから採否を決める。13→2の削減は主張しない。途中報告と判断

次は工程別計測を有効にしたfresh通常v12。Task300秒/HTTP180秒/driver1800秒/stage600秒を保持し、採用ACKとTask投影を個別保存する。初回Task→修正失敗→native復元/解放→再起動→新修正→未受入の新成果版Reviewの全一巡と、remaining反復照合の関数を確認する。全体速度、実repo一巡、五設定の通常dispatchと自由変更/復帰、日常入力/tools/並列、Windows運用/容量、M3全画面/実機、2実repo/5作業日/10完結実Task/S01〜S12/利用者受入は残る。commit/push・実provider・人受入は追加していない。

## 2026-10-13: 採用処理の工程別計測を追加、通常一巡と常用は未合格

**常用合格前。** 計画版69・実行プラン46・モデル設計29、R1〜R7/S01〜S12を保持する。通常v11は復元/解放・再起動時の再送なし・新修正固定検証を確認し、採用POSTの180秒timeoutで失敗したまま保持する。

独立監査は採用pre-commitの同じadmission内でauthority load 13回開始/12回完了を確認した。現行traceには関数名がないため、個別のprepared/currentCandidate/replayへの帰属は未確定。TaskModelCorrectionActions、revision publisher/validatorへdefault-offの21固定phaseを追加した。処理の順序、読み直し、署名/保存/append、closing認証、catch、期限、結果不明時の再送禁止を保持する。計測は引数・path・model/account・成果・error内容を出さず、入れ子の時間は合算しない。noEmit/client・serverとbuildはexit0、既存診断4件、復旧後の新修正検証までの認証HTTP1件、修正版採用/未受入Review/新旧成果hash/再起動時のモデル再送なしの認証HTTP1件の計6ケースが成功した。追加した21固定phaseのうち21種類を観測した。合成provider/隔離fixtureで、通常性能や人の受入へ換算しない。変更と証拠

速度改善の候補は各currentCandidateの純粋なsource確認に限定したconnected readonly scope。各checkAgainは新しい境界で開閉し、callback/署名/receipt/ファイル公開/replay/appendはscope外に保つ。候補は外部packetで検証中、MAIN未適用。fresh commit後の二重replayは別候補で、今回のpre-commit timeout原因とは扱わない。監査

全体完了日はまだ見積もれない。速度問題と実repo一件の通常一巡が通った時点で実績から再見積もりする。残る開発とは別に、常用判定には2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入が必要。五設定は保存済みでも実適用false、M3全画面/実機、モデル設定の通常dispatch、日常入力/tools/並列、Windows運用/容量が残る。新しい通常v12・実provider・保持fixtureの操作・実Task/人受入・commit/pushは追加していない。

## 2026-10-13: 通常v11は採用POSTの180秒timeout、性能改善へ重点を移す

**常用合格前。** [計画版69](negi-teams-codex-replacement-plan.md)・[実行プラン46](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。

通常v11はexit1・試験1,717,483.819ms（約28.62分）で終端した。署名付きnative復元/解放、再起動時のモデル再送なし、新修正の固定検証まで確認した。採用preview GETは22,413ms、model-correction-adopt POSTは180,031msで応答timeout。新Task/Reviewの公開後読取には到達しておらず、保存済みmetadataだけで採用や新Review成功を推定しない。driver1,800秒の期限失敗ではない。全795pathのlaunch hashとHEADは終端で一致した。保持fixtureへの再送・再起動・復旧操作はしない。終端

公開後の読取競合修正は重点5件・noEmit/build・独立監査で成功したまま保持するが、通常一巡と速度の合格を代替しない。v11では採用POST内のadmissionが継続し、複数のauthority-loadとplanner出典確認を繰り返していた。正確なprepare/commit/Review登録の失敗区間や採用状態は、現在のphaseだけでは未確定である。

再起動前の7,514 trace row・16 snapshotの観測ではsnapshot中央値4,258ms、Task read 2,132ms、scheduler初回740ms/最終674ms、planner conversation source 1,097ms、registration 3.991msだった。単一・合成providerの非統制fixtureで、p95や通常性能合格ではない。入れ子と並列のinclusive時間を足さない。起動はmodule execution-ready 70,951ms、thread-start 30,382msで、その区間には5回のstage保存と13回の明示的clean照合を含む。provider応答だけの時間としない。計測・起動内訳

接続済みregistrationを一投影内で再利用する外部候補は、コピーした9制御ケースで確認した。public configSha256を元のregistered runから返す契約へ訂正し、中間候補を保持した。効果が数msのため主たる速度改善として採用しない。public snapshot全体にmaster storage scopeを広げる案も、summaryの6並列による30秒待機超過・writer starvationが未検証のため共通facadeへ導入しない。両案ともMAIN未適用。候補と判断・scopeレビュー

通常QAは採用ACKとTask投影を後続のassertion/Review GETより先に個別保存する。操作・順序・期待・期限を保持し、新しい通常試験はまだ起動しない。次は採用前のprepare/publication/readbackを監査し、署名前/commit前/closingの照合と結果不明・再送禁止を保持して大きい重複処理を改善する。初期性能目標、実repo一件、五設定の通常dispatch、日常入力/tools/並列、Windows運用/容量、M3全画面/PC・実スマホ、2実repo/5作業日/10完結実Task/S01〜S12/利用者受入は残る。

## 2026-10-13: 結果通知と公開後のTask読取を調整、常用と通常一巡は未合格

packet: r1-notice-read-coordination-20261013。**常用合格前。** [計画版68](negi-teams-codex-replacement-plan.md)・[実行プラン45](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。通常v10は修正版の保存POST成功後にTaskがneeds_reconciliationとなりexit1で、失敗のまま保持している。旧fixtureへの再送・再起動・復旧操作は行っていない。

保存ロックの単独native再現は、正常な同一process holderが保持中の別readerを30,001msで拒否し、正確な解放後のfresh readは成功した。保存破損を示す試験ではなく、正常な保存状態でも待機上限へ達する機序の確認である。最初の観測はAsyncLocalStorageのticketをscope外で読む誤assertionで失敗し、原logを保持してscope内で観測する試験へ訂正した。単独再現

実facade/TaskResultStoreを使ったcontrolledとWindows nativeの二再現では、通知のfresh checkを保持し、直後のpublic Task読取が要照合を返すことを修正前に確認した。修正はVersionedTaskServiceのpublic snapshotだけが同じTaskの追跡通知チェーンを待ってからfresh投影を行うもの。登録済み通知が増えた場合も後続のsettlementを待つ。内部snapshotOnce/resultSource/resultSnapshotは待機せず、通知自身とstillCurrentが自己待機しない。保存ACK、capacity release、closeのrunningOperations追跡、通知失敗の復旧、権限・署名・HTTP schema、native guardの30秒期限は保持する。

最終source5path digestは`3f431687d4770110d5591f25a9fe29e501fca3df34a51ebcbf5d01739cfd8797`。修正後の二再現、既存の遅い通知とclose、通知失敗/復旧/再起動の計4ケースが成功した。native caseは31.25秒の保持中にpublic readがguardへ競合せず、解放後のTask ready_for_review・Reviewの新成果hash/未受入、通知一件、fresh内部照合一回、Task/scheduler原本とprovider/固定検証回数の保持を確認した。無関係なauthority失敗は引き続き要照合で、検証結果と受入を提供しない。中間試験はTaskに存在しないcanAcceptを期待して二ケース失敗し、ReviewのcanAcceptとTaskのerror/null投影へ訂正した。失敗logを保持し、成功数へ重複計上しない。

既存の認証付きHTTP修正/復元契約1ケースも計測有効で成功した。同じReview ID、新成果/前成果hash、未受入、再起動時のモデル再送なしを確認する。最終client/server noEmit・buildはexit0で、独立した現物source/test監査はACCEPT・must-fixなし。planner計測の有効/無効は別packetで過去出典/固定設定の2ケースを確認し、有効時に同じ一ケースを再実行して7phaseの出力を確認した。既存Trace4/投影互換性5の証拠を再利用する。最終重点証拠・監査・planner計測

二再現のplanner authorityはfixtureのmockで、HTTP providerと確認操作も合成である。今回の成功はv10の正確な旧holderを確定する証拠でも、通常全一巡/実provider/利用者受入/実repo反映の合格でもない。通知登録前に始まったread、別Task/別操作のguard、通知固着と一般fairness、通常速度は残る。public readの通知待機を性能改善とは数えず、初期性能目標を保持する。

次は同じTask300秒/HTTP180秒/driver1,800秒のfresh通常一巡を固定sourceで確認し、工程別計測で重複と待機を減らし、対応済み構成の実repo一件へ進む。五設定M3保存はstaged/実適用false、Task3準備は登録/実行false。自由構成の通常dispatch、日常入力/tools/並列、Windows運用/容量、M3全画面/PC・実スマホ、2実repo/5作業日/10完結実Task/S01〜S12/利用者受入は残る。

## 2026-10-13: 通常v10は公開後のTask要照合で未合格、読取の工程別計測を追加

packet: r1-snapshot-measurement-20261013。**常用合格前。** [計画版67](negi-teams-codex-replacement-plan.md)・[実行プラン44](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。

通常v10はexit1、試験約27.95分で終端した。失敗修正の署名付きnative復元/解放、再起動時のモデル再送なし、新修正の固定検証まで成功した。採用POSTは167,463msでHTTP200/published・同じReview IDを返したが、直後のTask GETが70,733msでneeds_reconciliationとなり、ready_for_review期待で失敗した。Review GETは30,912ms・HTTP200だったが、内容のassertionへ到達していない。**復旧全一巡は未合格。** 全795pathのlaunch hashは終端で一致した。終端

独立した読取専用監査では、非同期の結果通知がReviewのruntimeInventory/master-storage guardを保持し、直後のTask GETのplanner出典確認が同じguardを必要とする経路を確認した。guard待機上限30秒と、失敗したplanner span約30.025秒/40.018秒が対応する。これが最有力の競合機序だが、verifyの全例外catchと旧traceでは、失敗したサブフェーズ・guard holderを確定できない。planner後の固定入力再読取の失敗も残る。永続記録の対応は矛盾しないが、原本metadataだけを認証済み修正版の成功へ換算しない。監査

Task読取にdefault-offの固定phase計測を追加した。request/marker、Task replay、schedulerの初回/最終read、owner、Review同期、fresh projection、Review snapshot、registrationを分ける。照合・読取回数・順序・catch・再帰・HTTP schemaは保持し、cache/省略/期限延長は入れない。通常QAは判定前の認証済みTask/Review応答を保存するようにした。v10の保持fixtureへの再送・再起動・復旧操作は行っていない。

コピーした旧版との投影互換性5ケース、実ソースの診断安全性4ケース、計測有効での既存認証HTTP契約1ケース、実client/server noEmit・buildが成功した。HTTP契約は同じReview ID、新成果/前成果hash、未受入、再起動時のモデル再送なしを確認する。コピーの依存はmockで、署名や実ownerの受入証拠ではない。重点成功を通常v10の成功・実provider・利用者受入へ換算しない。patchの初回適用は改行形式で拒否され、ソース変更前に停止した。LF形式へ直して適用し、適用後のnoEmit/buildを別に確認した。

次はplanner出典確認の固定サブフェーズを追加し、guard競合を小さな再現で確定する。通知の完了と通常読取を調整する案は、自己待機・再送・権限の省略を生まないことを確認してから実装する。初期性能目標、実repo一件、五設定の実適用、日常機能/tools、M3全画面/実機、継続利用は残る。

## 2026-10-13: 通常v9は公開応答後の試験期待で失敗、Reviewの版を確認する契約へ訂正

packet: r1-review-lineage-contract-20261013。**常用合格前。** [計画版67](negi-teams-codex-replacement-plan.md)・[実行プラン43](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。

固定sourceの通常v9はexit1、試験約23.0分で終端した。修正版採用POSTは155,223msでHTTP200 / publishedを返し、180秒timeoutは発生しなかった。次の「Review IDが元と異なる」assertionで失敗したため、認証済み修正版Review GETと全一巡は未証明である。全795pathのlaunch hashは終端時に一致した。v9終端

独立した限定監査は、同じ目的の修正版が同じReview IDを保つことと、Review ledgerが元prefixを保ってrevise/verifyを追加することを確認した。「新ID」と「ledger全体が不変」の二期待は試験の誤りで、製品の識別契約は変更しない。訂正した通常試験は同じID、新しい成果hash、前のhash、未受入、原本bytes、履歴prefix、追加イベントの順序・feedback IDs・目的・検証結果を確認する。監査

既存の公開HTTP契約を強化し、認証付きReview GETで同じID・新しい成果hash・前のhash・awaiting_review/canAcceptと、利用者受入なし、再起動時のモデル再送なしを確認してexit0となった。先行成功と最終成功は同じ一ケースで、件数へ重複加算しない。ソース3pathの候補cb144cfは不変であり、最終noEmit/buildとソース独立監査acceptの既存証拠を再利用する。重点HTTPログ

次は訂正したfresh通常v10を元のTask300秒・HTTP180秒・driver1,800秒で行う。外部driverはsource imports/module解決とGET間隔の既存調整に加え、再起動前と終端に既存のmetadata-only Task traceを保存する。製品の操作・確認・期限は変えない。v9の保持fixtureへ再送・修復は行わない。通常性能と全復旧経路、実provider、実repo一件、利用者受入、自由設定の通常実適用、M3全画面/実機、継続利用は残る。

性能調査で捕捉したTask GET四件は約6〜10秒、起動はdriverで52.743秒。限定sampleをp95や改善比較とは扱わない。二つのstartup admissionは参加対象が異なり、同等性が未証明である。scheduler journal bytesだけによるcache/省略は、変化するReview・成果・出典・native復元証拠のfresh確認を代替できない。段階別計測と依存の証明を先に進める。

## 2026-10-13: 通常v8の公開応答timeoutと、保存ACK・通知分離の修正

packet: r1-review-publication-ack-20261013。**常用合格前。** [計画版67](negi-teams-codex-replacement-plan.md)・[実行プラン42](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)へ対応する。下の記録と出典closureの独立監査acceptを保持する。

### 通常v8の終端と診断

通常v8（session95035）はexit1、約22.3分で終端した。固定source candidate `b52729eae1238497799eaec79dc1b583844bdb281d602d85c64f53541a53d327`、全795pathのlaunch hashは終端時に一致した。署名付きnative復元/解放、再起動時のモデル再送なし、新修正の固定検証まで成功したが、採用POSTは179,999msで180秒のclient timeoutとなった。**新しいReviewの通常公開と一巡は未合格。** provider/確認操作は合成fixtureである。終端記録

保持したmetadataではcommit、Review/Task journal、schedulerのparent revalidate/child settle、新Review artifactまで進行した。イベントの共有`at`は署名上の検証identityであり、append終了時刻ではない。ファイルmtimeとコード経路の独立診断は、現在のReview登録後も結果通知と完全な状態読取を繰り返し待つ経路を示した。同じensureReview Promiseの循環待機は確認されず、timeout直前まで処理は進行している。読取専用監査。原本metadataを認証済み新Reviewの公開成功へ換算しない。既存driverのfinallyが残処理を中断した可能性も保持する。

### 修正候補と検証境界

`VersionedTaskService.acknowledgeResultRevision`はfreshなcurrent Taskと同じverificationRefのReview登録を待つ。内部publisherのcallbackをこのACKへ接続し、会話結果通知をTaskごとの追跡promiseへ分ける。通知中に終了操作を始めた場合、後から追加される継続もcloseが待つ。通知の失敗は元の署名commitを保持したmetadata failureとして、既存のstartup/read catch-upで再照合する。明示的な同期`publishResultRevision`の既存契約は保持する。

publisherの認証済みpublication viewへReview IDを付け、修正採用の応答はrequest/payload/revision/modeを照合してそのviewから作る。採用後に完全な`read()`を再実行する待ちを除く。HTTPと画面のstate schemaは同じで、採用を品質の利用者受入や元repoへの反映とは扱わない。`TaskResultStore.stillCurrent`、fresh authority、署名、モデル/検証/commitの再送禁止、Taskの5分契約、HTTP180秒は変更していない。

固定source candidate `cb144cf0cfe666d43c967f88e7f79d1efa5a08b1714e383afa97efb9cdd765e2`は独立監査accept、must-fixなし。3現物hashと採用→replay/recover→Review登録→ACK→fresh通知→close drainを照合した。固定source、監査

重点確認は異なる3ケースが成功した。実facade/TaskResultStoreの2ケースは、stale/登録失敗の拒否、登録中にcloseを始めた後の遅いfresh通知とexact artifact、通知保存失敗のcatch-up/再起動、モデル・検証・Task/scheduler journalの再実行なしを確認した。元のHTTP契約1ケースは、途中準備/再起動・同schema応答・新しい未受入Review・再起動時のモデル再送なしを確認した。途中のテストhook timeout/observer/field期待の誤りは保持し、最終成功へ加算しない。最終client/server noEmitとbuildは成功し、manifest unionを直した途中compile失敗も保持する。検証記録

元5分Task契約・HTTP180秒・driver1,800秒でfresh通常v9を次に行う。通常起動/Task詳細の速度、全復元一巡、実provider・利用者受入、複数Taskの継続高負荷は未合格。旧v8 fixtureは保持し、再送・修復・実provider追加・利用者受入・実repo反映・commit/pushを追加していない。

### 常用までの残工程

公開応答の完結→通常性能/unknown照合→対応済み構成で実repo一件を優先する。新設定はstaged/実適用false、Task3準備は登録/実行false。独立Task3実行承認/登録、通常dispatchの完全固定版伝播、共通統括adapter/Task例外/project別handoff/任意workflow/次Task適用、日常入力/tools/並列/統合、Windows導入/更新/backup・restore/容量、M3全画面/PC・実スマホを保持する。常用判定は**2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入**である。

## 2026-10-13: 過去Taskの出典読取を独立させ、認証の前後一致を確認

packet: r1-historical-source-closure-20261013。**常用合格前。** [計画版66](negi-teams-codex-replacement-plan.md)、[実行プラン41](negi-teams-codex-replacement-execution.md)、[モデル設計28](negi-teams-model-role-design.md)を保持する。下の記録は各時点の証拠として保持する。

### 現在の通常試験と修正

前の通常v7は、元の5分Task契約、実Git/HMAC/Windows Jobと合成providerで署名付きnative復元/解放、モデル再送なしの再起動、新修正の固定検証まで進んだ。修正版公開は97.662秒後のHTTP409でexit1。部分commit/Task再検証/scheduler再検証のmetadataはあるが、新Reviewと全一巡の成功を証明しない。旧操作の再送・修復・人受入は行っていない。終端記録

保存済みplanner出典の検証が物理runtime/schedulerを再観測する依存を除くため、`MasterConversationAuthority.sourceStatus()`を追加し、V2の保存済みdraft/verifyとTask3のsavedSourceへ接続した。indexed履歴はfreshなstage inventoryの前後観測と署名/固定出典を使う。公開statusとlive record、新実行のconfiguration/source/base/compiler/Knowledge/人確認/admissionは既存の確認を保持する。provider・現在の既定設定・runtime/scheduler内容は履歴読取に使わない。

初案への独立レビューで、署名key/root/ownerのclosing equality不足と候補hash不一致を検出した。openingのroot/masters/master identityを保存し、closing stage後にcanonical cwd/master/key bytes、owner bytes（null含む）、全directory identityと登録contextを再確認する修正を入れた。異なるkeyや同内容のdirectory置換、owner追加/削除/置換は保留する。schema・native helper protocol・実行権限・Task期限は変更していない。

### 確認した範囲

- 実file/directoryをclosing stage後に変更する7種類の回帰は、修正前に全て期待した拒否がなく失敗し、修正後に全て成功した。安定したsourceの読取も前後で確認した。
- 既存のnative indexed確認は、runtime DB欠落時の過去source読取、公開statusの保留、stage改変/欠落の拒否を確認した。Node集計9成功はparentを含み、独立した9条件や実Task9件とは数えない。
- 最終sourceのclient/server noEmitとbuildはexit0。独立再レビューはcandidate `b52729eae1238497799eaec79dc1b583844bdb281d602d85c64f53541a53d327` の3現物hashとclosureを照合してaccept、must-fixなし。固定source、監査
- 最終sourceでV2/Task3のlive記録とhistorical replayの2経路を確認し、承認中/人確認後の資料変更を公開前に拒否する1ケースも成功した。元の回帰20件は19成功/1失敗で、sourceの読込版を固定していないため最終source全回帰成功とはしない。失敗はretained compilerが依存資料変更を先に拒否した際の旧エラー期待だった。3箇所の期待文だけを具体的なinventory不一致にも対応させ、Task/承認/checkoutを公開しないassertionを保持した。先行失敗と重複再確認を加算しない。
- 元409のexact stack、新sourceの通常全一巡、実provider/利用者受入、長期容量/性能は未確認。fresh通常v8を次に起動する。旧失敗fixtureと途中公開を成功へ変更しない。

### 残工程

次は同じ契約のfresh通常試験で復元→再起動→新修正→新しい未受入Reviewを閉じ、通常性能/unknown照合と実repo一件を完結する。五設定M3保存はstaged/実適用false、Task3準備は登録/実行false。新方式の承認/登録/dispatch、共通統括adapter/Task例外/handoff/任意workflow、日常入力/tools/並列/統合、Windows導入/更新/backup/restore/容量、M3全画面/PC・実スマホを保持する。常用判断は**2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入**。受入待ち実hostの操作・実provider追加・実受入/実repo反映・commit/pushは行っていない。

## 2026-10-13: 通常修正の結果保存とnative復元の固定出典を修正

packet: r1-correction-reconciliation-20261013。**常用合格前。** [計画版65](negi-teams-codex-replacement-plan.md)、[実行プラン39](negi-teams-codex-replacement-execution.md)、[モデル設計27](negi-teams-model-role-design.md)の全体完成条件を保持する。下の追加以前は各時点の記録である。

### 修正した原因と境界

- 通常修正のowner保存前に、深い実行rootのC# helper compileが失敗していた。helperを同じtrusted root内の短い`job-<英数字6字>`へ置き、保存probeを`/2`として正確なpathへ固定する。旧`/1`の元pathだけを引き続き読める。TypeScript/Pythonともschemaとpathの交差・不明版・改変hashを拒否する。
- nativeの終了証拠はextended pathでcreate/open/no-replace renameし、canonical FinalPathから正確な親を比較する。root pin、reparse/link、flush、署名、公開後の再読取を保持する。compilerの自動version resource一時名も長さ上限へ達するため、固定`asInvoker`/`uiAccess=false`のWin32 resourceを同じhelper folderへ排他作成する。trusted root 220字で実compile・identity query・contained child終了・署名終了証拠を確認した。
- correctionのmodel終了後、2.1MB all-FF原本の削除がGitのtext diff扱いになり、既存160KB出力上限でresult保存が失敗していた。通常の小差分は元Git文字列を完全保持し、overflow時だけpath別に読む。固定HEADのregular blobとguarded worktree bytesを独立分類し、NUL/無効UTF-8を含む既存binaryだけ完全binary patchを許す。小コードの可読差分、100path/160KB合計、初回/closing read・HEAD/file再照合、明示text属性を保持する。切り詰め・hash代用・repo config変更は行わない。
- 独立監査が、大きい有効UTF-8テキストもbinary化できる初案を拒否した。90KBテキストの変更と大きな削除を保留する回帰を加えて修正した。圧縮できないbinary・合計上限超過・新規binary previewは引き続き保留する。
- 復元は、更新したowner Python sourceとnative bridgeの固定hash不一致でPython起動前に止まっていた。application bridgeとowner publicationの固定pinを更新し、recoveryの元exact source tupleを残して新tupleを追加した。旧/新ownerと元application/undoの認証済み組だけを許し、不明・混合tupleを拒否する。sourceを実行時に自動trustせず、歴史sourceを実行しない。

### 通常試験と重点確認

元Task 5分の通常source、実Git/HMAC/Windows Job、合成providerの試験を続けた。確認/承認はfixture模擬で、実利用者受入ではない。外部driverの変更はimport/moduleとGET観測間隔だけである。

| 試験 | 実際に確認した状態 | 残る状態 |
|---|---|---|
| 初回session 43696 | 初回固定検証/未受入Review、correction preview、修正modelの終了 | Git上限で結果保存前に`needs_reconciliation`、exit1。復元未実行 |
| session 63710 / 旧source候補606ed3a9 | 初回固定検証/未受入Review、修正を`modelTurnStarted:true`/`fixedChecksPassed:false`/`failed`へ確定、2.1MB原本を含む復元preview | native restoreが`needs_reconciliation`でexit1（761235.5212ms）。再起動/新修正/新Review未実行。上記固定pin修正後の通常再試験は未完了 |

両driverは所有hostの停止・closeを待って終了し、失敗fixtureと元記録を保持した。不明となった操作を再送・受入・成功へ変更していない。

異なる重点は**28件成功**: Python probe2、native process/owner evidence8、Git8、recovery/source tuple6、native checkpoint1、dead-host apply/undo recovery2、native owner publication1。source-pin追加の再確認と、同じcheckpoint testを292字state rootで通した外部変種は重複加算しない。最終型検査・buildはexit0。先行のregex/長path/compile/Git/通常復元失敗は保持する。source入力の変わらない成功を再利用する合成確認で、現sourceの通常全一巡や実model・人受入ではない。

session63710のexecution-readyはmodule-readyから39.994秒、driver準備開始から52.418秒。Task詳細GET6回は6.987〜32.715秒。起動15秒/受付p95 1秒/一覧・詳細p95 2秒、1,000run/10,000eventは未合格。統制されたp95/容量試験ではない。

検証、通常v4失敗、通常driver、旧source候補、最終source候補、監査v2、監査v3、primary review、保持、旧文書保持を参照する。

監査v3は最終source13pathを独立照合してaccept、コードの未解決must-fixなし。古いcandidateを指していたprimary review/保持記録のP2は、この最終packetで更新した。独立再検証を成功件数へ重複加算しない。

### 次工程と完成条件

次は固定pin/binary gate修正後のfresh通常一巡で、失敗→復元→再起動→新修正→未受入Reviewまで閉じる。元unknown operationの照合と通常性能も残る。使用経路を閉じて実repo一巡を完結し、新Task承認/登録/実dispatch、共通統括adapter/handoff/任意workflowを進める。

五設定M3編集/保存は`staged`/実適用false、新Task3は登録/実行false。R1〜R7/S01〜S12、日常入力/実tools/並列/統合、Windows導入/更新/backup/restore/容量、M3全画面/PC・実スマホ、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**を保持する。受入待ちの実hostは操作せず、実provider追加・実受入・実repo反映・commit/pushは0。

基準793repo path/44既存Python/元HEADから、source/test13pathと三docsだけを変更した。42既存Pythonと他のdirty作業、旧docsのtitle/全文suffixを保持し、Python2pathを限定修正、新Python回帰1pathを追加した。rollbackはpacket preimagesの今回差分と新testだけへ限定する。

## 2026-10-13: 通常修正previewの修正と未完了の復旧試験

packet: r1-read-sharing-20261013。**常用合格前。** [計画版65](negi-teams-codex-replacement-plan.md)、[実行プラン38](negi-teams-codex-replacement-execution.md)、[モデル設計27](negi-teams-model-role-design.md)へ現在地と次工程を反映した。新たな常用合格や利用者受入は追加していない。

### 実装修正

- `negi_storage_bootstrap.py`: 20個のnormalized path/190組の衝突確認を保持し、constructor内だけで親path集合を一度計算する。現在のroot型・登録・native identity・ready/pending/fenceの確認は毎回保持する。認証結果やBootstrapの長期cacheは追加しない。
- `versionedTaskRevisionSource.ts`: 正常終了した元Taskはimplementerと全固定検証（追加git diff-check含む）のchildを持つため、元configから正確なrole集合を導出して終了確認する。従来のimplementerのみの期待値が通常correction previewを409にしていた。全role完全一致、native Job終了・identity・guard不在は保持する。修正試行のprovider ownerは別で、implementerのみの検査を維持する。
- 新Python namespace回帰3件と、元固定検証roleの欠落/余分なroleを拒否するV2回帰1件を追加。合成service fixtureのverifyにも本番と同じrole集合を記録する。fixtureのJob/1は実native Job/2証拠ではない。

### 確認結果と通常試験の失敗

異なる重点は**7/7・exit0**（namespace3、native paired/closing/collision3、correction role1）。client/server noEmit・server/client buildはexit0。constructorだけの交互順20sample比較は中央値13.577→2.728ms。初期同一コードcontrolも保存し、全host起動やp95の改善とは区別する。

通常source/実Git/HMAC/Windows Jobを使い、providerは合成protocol、確認/承認はfixture模擬である。外部driverは元testのimport/module位置とGET観測間隔だけを調整し、TaskのtimeLimitMinutes:5と受入条件は変えていない。

- v1は初回Taskの固定検証/未受入Review後、feedback保存200・correction preview409で失敗（test exit1）。元ownerをimplementerだけで読むとunknown、元config由来のimplementer+verification-0/1ではfinished/jobExit confirmed。修正前fixtureとログを保持した。
- v2はfresh fixtureで初回Taskの固定検証/未受入Reviewとcorrection previewを通り、`original-feedback-ready`を記録。修正start202後に`needs_reconciliation`（modelTurnStarted/fixedChecksPassed等はnull）となり、期待したfailedへの到達前に失敗（test exit1、523354.8249ms）。復元preview、復元、再起動、新修正、fixture採用までは実行していない。
- v2のexecution-readyはmodule-readyから43.232秒、準備開始から54.976秒。Task詳細GETは7.617〜40.288秒、start POST48.018秒。独立p95/容量負荷試験ではない。起動15秒/受付p95 1秒/一覧・詳細p95 2秒は未合格。nested startup spanを合算しない。

両fixtureは失敗資料として保持し、driverは所有hostの停止/closeを待って終了した。結果不明を再送していない。次はv2資料の実送信/終了/receipt/scheduler/保存状態を読取照合し、原因と復旧操作をつなぐ。状態を無条件にfailedへ変更しない。

重点検証、通常v1、通常v2、driver契約、constructor比較、namespace監査、owner監査、primary review、source candidate、final candidate、保持、旧文書保持を保存する。

### 保持と未完了

基準792repo path/43既存Python/元HEADから今回のsource/test4pathと五docsだけを変更した。42既存Pythonと他のdirty作業を保持し、bootstrap1pathを上の限定変更、新Python回帰1pathを追加した。旧docsのtitleと全文suffixを保持する。rollbackはpacket preimagesの今回owned差分と新testだけに限定する。

五設定の保存はstaged/実適用false、新Task3はregistered/executionStarted false。N3の承認/登録/通常実行、新形式復旧/移設、N5の統括共通adapter/handoff/任意workflow、Task override通常編集は残る。custom verifierが元固定検証roleを記録しない場合はpreviewを保留する。現在の通常hostは標準verifierを使い、将来の条件付き検証は確定role計画を要する。

受入待ち実R2/実A-B hostは操作していない。実provider追加操作・利用者受入・元repoへの実反映・commit/pushは0。R1〜R7/S01〜S12、実repo一巡、M3全画面/実スマホ、日常入力/tools/並列/統合、Windows導入/更新/backup/restore・容量、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**を維持する。

## 2026-10-12: 五設定のM3編集と認証preview保存を接続

packet: execution-settings-editor-20261012b。**常用合格前。** [実行プラン37](negi-teams-codex-replacement-execution.md)と[モデル設計26](negi-teams-model-role-design.md)へ現在地を反映した。五設定の自由編集を通常setupへ追加し、完全preview/確認/署名保存へ接続した。新設定の通常実行採用は残る。

### 変更した機能

- `executionSettingsEditing.ts`: strictなsemantic draftから、role/profile/workflow/policyの新版とscope別assignmentを合成する純粋関数。意味が同じ元版を再利用し、全歴史definition/catalogと他scopeを保持する。新/変更modelは現在確認済みcatalogを要求し、adapter/provider/accountをserverで確定する。能力不足、unsafe writer policy、循環、重複/欠落、foreign refsを拒否する。
- `executionSettingsPage.ts` / `projectSetupPage.ts`: M3 Expressiveの五tab、任意担当・工程、typed parameter、global/project、旧版選択、変更前後と完全settings/configuration preview、明示確認、保存と再読込。role編集に伴うworkflow ref更新、scope別draft保持、LANでのUUID生成、保存結果不明時の凍結/認証照合、保存後の親設定表示更新。保存した条件は日本語で示す。
- `projectSetupHttp.ts`: authenticated same-origin `execution-settings-edit-preview`。元configuration/settings hashと現在active projectを確認し、server catalogで合成。previewはwriterを取らない。saveは既存完全snapshotのSHA/settings/configuration hashと承認をnative writer内で再確認する。

### 検証と実ログ

新composer5 + SSR/native HTTP2 +既存settings4の**異なる重点11件が11/11・exit0**。HTTPで401/403、stale base/settings、余分なbrowser catalog、不一致preview SHA、冪等save、offline saved refsと新model拒否、archive target409/active200/global200を確認した。client/server noEmitはexit0、最終server/client buildはexit0。最後のrole ID入力途中のnullish guard変更はSSR全inline Scriptの構文1件を再確認し、他の11件は同じ契約の成功を再利用する。件数は重複加算しない。

最初のHTTP統合はfixture cleanupの`f.clean`誤呼出しで6/7・exit1だった。元の`f.close`へ直し、所有tmp childを解決確認してからcleanupする。archive回帰の初回はfixture親をprotected source rootへ指定して1/2・exit1となり、setup storage overlapの正しい拒否を受けた。元のrepo指定へ戻し、現在archive対象だけを拒否する回帰を通した。失敗と先行の確認はverificationへ区別する。

独立read-only監査でarchive済みprojectへの新semantic override作成を指摘され、exact current hashとactive membershipを追加した。修正後に未解決must-fixなし。audit、primary review。既存raw full-snapshot APIのhistorical scopeは従来契約として残り、semantic UI targetの制約とは区別する。

実browserは隔離native fixtureを操作した。型付き五parameterで`false`/`0`/任意string/enum/integerを保存し、2工程の依存/context、全担当同model、modelと仕事/条件の変更、model一覧なしの旧profile復帰、再読込を確認。別の最終fixtureでglobalを保ったproject別仕事内容の保存と親表示の更新を確認した。native保存POSTは先行3件・最終2件とも200で、provider/session/Task呼出しは0。実providerや実人受入ではない。履歴一巡 / 最終一巡。

最初の通知listenerがwindowで、親のdocument通知を受けず新sectionがhiddenのままだった。documentへ直してfresh fixtureで確認した。情報文が共通error色になった点をscope CSSで修正し、保存後の親表示が旧版を残す点を通知refreshで修正した。最初のplain-pipe hostはstdinが閉じていたため、所有PID/commandlineを確認して停止しexit1となった。元の一時fixtureは保持した。その後のTTY host三件はcode変更後の確認を終えて正常停止・exit0とし、待ち時間延長による合格化はしていない。locatorの選択欄名/複数card/headingの操作失敗は既に成功した保存をやり直さず、現在DOMから対象を絞って続行した。

CSS実幅1280と320でdocumentの横超過なし。320では五tabを横scrollし、Home/Arrow/Endで選択とfocusを移せる。実theme toggleのdark、reduced-motionでtransition0s、console error取得は空。最初のviewport指定320はbrowser倍率によりCSS426となったため、実測320へ調整した。実機の受入へ換算しない。crop候補は一部headingを切るため採用せず、最終図は全viewportを保存した。図: desktop / CSS320 / dark/reduced CSS320。検証用tab/表示overrideを閉じて戻し、最終fixtureはexit0で停止した。

### 保持・限界・rollback

基準787repo path・43既存Python・元HEADからowned7 source/testと五docsだけを変更。元docsのtitleと全文suffixを保持し、他のdirty作業を保持した。source candidate、final candidate、preservation、document preservation。rollbackは今回preimagesと新規5source/testだけを対象とする。保存したfixtureは実storeではなく、移行/adoption/commit/pushは0。

現在は`staged`/`appliedToExecution:false`。Task3は`registered:false`/`executionStarted:false`。実行承認/登録/HTTP/index/startup/owner/scheduler/runner/Review、共通resident adapter・統括handoff・任意workflow、途中公開/ACK喪失・移設/長期容量は残る。ブラウザーのsave応答喪失・stale catalog/競合、読上げ実利用、実モデル/実人/実機、M3全画面は未確認。通常5分/修正復元/p95、実repo一巡、R1〜R7/S01〜S12、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**を常用条件として保持する。受入待ち実R2/実A-B hostは操作していない。

## 2026-10-12: 保存設定から新計画の出典と実契約検証へ接続

packet: task3-planner-source-20261012。**常用合格前。** [実行プラン35](negi-teams-codex-replacement-execution.md)と[モデル設計24](negi-teams-model-role-design.md)へ反映した。前packetの必須verifier stand-inを、独立した計画出典と実compiler/Knowledge/dependency/base確認へ接続した。新実行形式の登録/startupと利用者導線は残る。

- [task3PlannerSourceEvidence.ts](../src/server/orchestration/task3PlannerSourceEvidence.ts) / [task3PlannerSourceProvenance.ts](../src/server/orchestration/task3PlannerSourceProvenance.ts): 完全保存出典、opaque実call、model/provider/account/effort、選択role/profile、配信済みrole指示、元署名会話/turn artifact、clean base、raw proposal/planを照合する。専用root/schema/domain/refでsourceを署名し、ACK喪失後の照合はread-only・再送/再署名なし。sourceの歴史読取に現在の既定/provider/Git状態は不要。
- [humanReviewProof.ts](../src/server/orchestration/humanReviewProof.ts): 新source receiptの専用HMAC作成/認証/ID照合。旧receipt decoderと署名を維持する。[codexAppServerBrain.ts](../src/server/master/codexAppServerBrain.ts)は明示participantを受ける構造interfaceだけを一般化し、通常index/HTTP/startupの旧V2構成は切り替えていない。
- [taskExecutionAssignmentEvidence.ts](../src/server/orchestration/taskExecutionAssignmentEvidence.ts): planner-evidence/2へ独立sourceProofRefを追加する。実planner verifierは/2必須で元source/計画/保存出典/base/登録を照合する。旧structural/1は過去の準備形式として残り、実新認証の代わりにならない。
- [task3PreparationInputs.ts](../src/server/orchestration/task3PreparationInputs.ts): 元計画から契約と10固定inputを生成し、retained compiler、元Knowledge key/選択、依存inventory、必須仕様/source closure、context/staging、元project/baseを確認する。GitはHEAD前→status→HEAD後とcompiler後に確認。固定slot/keyとcompiler用Knowledge siblingを再読する。retained compilerのknowledge.jsonと新knowledge-selection.jsonは同一immutable bytesを照合する。旧approval labelは内容形式だけで、新Task承認に借用しない。

異なる重点test名は計14件の最終成功を確認: 新planner4/4、実入力3/3、互換7/7・exit0。実Git/HMAC store/Windows設定lease/元署名会話とactual retained Python compilerを使う隔離fixtureである。provider childは合成protocolであり、内部confirmはfixtureが認証人確認routeを模擬する。実provider/実人承認/実Task完結は増えていない。Git競合はHEAD(A)読取後に実Git commit Bを完了させ、clean statusの後も基準Aを認めないことを確認した。

初回実入力は0/2・exit1: frozen compilerがKnowledge basename knowledge.jsonを要求する互換問題を修正した。次は1/2・exit1で、alias改変を正しく拒否した実エラーTask artifact changedにtestの期待文言を合わせた。3件の先行runは2/3・exit1で、Git gateがexecFileのpromisify.customを失いTypeErrorとなった。test gateに同じstdout/stderr契約を持たせ、競合単独1/1の後、builtin復元と後続ケースも含む最終3/3を確認した。重複確認を件数に加算せず、失敗ログも保持する。初期noEmitの二Record型誤りはrole refをstring比較から外して修正した。

独立read-onlyレビューでGitのHEAD→status順の競合を指摘され、HEAD前後照合へ実装修正し、上のgated Git regressionを追加した。初回server buildはcontext interfaceをRecordへ渡す型エラーでexit2となり、同じstring fieldsをspreadして渡す一行修正を行った。実plannerの既出1件を再確認し、他の確認は実行時の値が同一であるため再利用した。client/server noEmitと最終server/client buildはexit0。最終source候補、primary review、監査、保存確認はverification、source candidate、final candidate、preservation、document preservation、audit、primary reviewを参照する。

基準781path/43既存Python/元HEADからowned9 source・testと四docsだけを変更し、他のdirty作業を保持した。旧docsの先頭と全文suffixを保持する。rollbackは今回のpreimagesと新規source/testの範囲だけで、実store移行/adoptionはない。

新Task3の認証HTTP/M3確認・実行承認・登録/owner/scheduler/startup/runner/Review、任意workflow、共通resident adapter、archive/移設、stale writer/部分公開復旧と長期容量は未接続。source storeは100件上限で公開前の容量/復旧を要する。準備の`humanConfirmed:true`はfixture内部確認で、実利用者受入ではない。`registered:false`/`executionStarted:false`を維持する。現residentは明示effortのみを認証し、未指定/none/他parameterを推測で補完しない。

受入待ち実R2/実A-B hostと先行通常失敗fixtureを操作していない。実provider/実Task追加操作、人受入、登録元repo反映、commit/pushは0。通常5分/修正復元/p95、実作業一巡、四変更の実dispatch、統括handoff、M3全画面/PC・実スマホ、日常入力/ツール/並列/統合、Windows導入/更新/backup/restore、R1〜R7/S01〜S12、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**は未完了。


## 2026-10-12: 完全な設定出典を新Taskの準備固定版へ接続

packet: task3-preparation-20261012。**常用合格前。** [実行プラン34](negi-teams-codex-replacement-execution.md)と[モデル設計23](negi-teams-model-role-design.md)へ反映した。署名済み五設定から新Taskの設定固定と準備保存までを接続し、実Taskの実行採用は残す。

- [sourcedExecutionAssignment.ts](../src/server/orchestration/sourcedExecutionAssignment.ts): assignment/2のhash対象に完全元出典とTask overrideを含める。元snapshotの完全role/profileだけを選び、旧assignment/1 bytesとparserを保持する。同configuration hashの別sourceも新要求で区別する。
- [projectConfiguration.ts](../src/server/orchestration/projectConfiguration.ts): 現在のadmission lease内でactive projectと認証済み元出典を照合し、cloneをtrusted callbackへ渡す。prepareは`prepared`/`appliedToExecution:false`。
- [taskExecutionAssignmentEvidence.ts](../src/server/orchestration/taskExecutionAssignmentEvidence.ts): 10固定inputのref/hash、run/request、契約/contextを束縛し、新planner schemaで元出典、設定、base、plan/proposalを構造照合する。旧planner receiptを拒否する。準備確認の独立domainは完全publication/assignment/source hashを認証する。
- [taskExecutionAssignmentPreparation.ts](../src/server/orchestration/taskExecutionAssignmentPreparation.ts): 必須trusted verifier付きの独立preview/confirm/read/recover。input再読、bigint file identity/mtimeNs/ctimeNs/nlink、request field/outer-inner IDを照合する。HMAC→排他的link公開の順に保存し、同request再読は再署名/再検証/再送しない。署名pendingの明示復旧は元設定/元project版と全inputをlink/unlink前に確認し、不明bytesを保持する。
- [providerInvocation.ts](../src/server/orchestration/providerInvocation.ts): 新assignmentを明示parserで要求/観測へ固定する。既存V2のlegacy dispatchと署名経路は変えず、新版を旧実行権限へ投影しない。

重点は異なるtest名で計25件・exit0: source/provider/adapter19/19（2952.9397ms）、準備5/5（98193.9793ms）、既存の署名source読取1/1（28600.0096ms）。新しい準備確認は実Git/HMAC store/Windows configuration leaseを使うが、Task3 planner/compiler/Knowledge/dependency verifierと入力はtrusted fixture stand-inである。adapterの新固定版確認は合成JSON-RPCの実client serializationで、実provider実行ではない。

最後のrequestInput field guardは完了済み同requestの異なるfieldも拒否する変更で、既出の準備確認1/1・exit0（26300.0338ms）を再実行した。guard以外の準備5件はその直前のpostimageで確認し、valid fixture shapeは不変のため証拠を再利用した。件数に重複加算しない。最新server/client buildはexit0、Vite28modules/3.14秒。

先行source/provider/adapterは18/18・exit0。その後の新adapter testは入力factoryへnormalized requestのschema/parameter projectionを誤って渡し18/19・exit1となった。testだけのdestructuringを修正して最終19/19へ含め、失敗ログも保持した。primary reviewで、publicationの高精度file identity、outer-inner ID一致、復旧前の元project版、同request retryのexact fieldsを追加し、callback中のinput改変と元project欠落の拒否を確認した。独立read-only監査でbounded preparationのmust-fixなしとし、実行参加者未接続の限界を記録した。

verification、audit、primary review、source candidate、final candidate、preservation、document preservation、19件、準備5件、既存source、exact retry、build、保持したfixture失敗を保存する。

基準775path/43既存Python/元HEADからowned9 source・testと四docsのみ変更し、他のdirty作業を保持した。旧docsは先頭と全文suffixを保持する。rollbackはpacket preimagesから今回のowned差分だけを戻し、新規source/testだけを除く範囲で、旧保存形式のmigration/adoptionはない。

Task3 HTTP/index、実planner/source proof、compiler/Knowledge/dependency/base認証、実行承認、登録/startup/scheduler/owner/runner/Review、archive/移設reader、stale writer復旧と長期容量は未接続。内部`confirm`が作る`authenticated-browser`準備receiptはfutureの認証routeだけが呼ぶ前提で、今回そのrouteも実利用者確認もない。`humanConfirmed:true`を実人受入や実行承認に数えない。`registered:false`/`executionStarted:false`を維持する。

実provider/実Task追加操作、人受入、登録元repo反映、commit/pushは0。受入待ち実R2/実A-B hostと先行通常失敗fixtureを操作していない。通常5分完了/修正復元・p95、実作業一巡、自由設定/統括handoff/任意workflow、M3全画面/PC・実スマホ、tools/並列/統合、Windows導入/更新/backup/restore、R1〜R7/S01〜S12、2実repo/5作業日/10完結実Taskと利用者受入は未完了。


## 2026-10-12: 五設定の署名付き保存と元出典の認証読取

packet: execution-settings-publication-20261012。**常用合格前。** [実行プラン33](negi-teams-codex-replacement-execution.md)のBを進め、[モデル設計22](negi-teams-model-role-design.md)へ反映した。五設定を通常の認証HTTP/署名configuration保存へ接続した。Task3のauthoring/承認/実行と五設定の編集UIは未接続であり、保存結果はstaged/実適用falseである。

- [executionSettings.ts](../src/server/orchestration/executionSettings.ts): 五設定と元catalogの完全snapshot、前hash、変更できない版履歴、選択ref、全体/projectの解決。旧版復帰は新snapshotへの追記。全active projectのeffective selectionを公開時に検査し、archived projectの元定義も保持する。Task既定を保存せず、純粋な解析/解決は実行権限を付与しない。
- [projectConfiguration.ts](../src/server/orchestration/projectConfiguration.ts) / [savedProjectConfigurationEvidence.ts](../src/server/orchestration/savedProjectConfigurationEvidence.ts): 既存schema1/2 envelopeと旧registry/hash bytesを保持し、完全snapshotを新changeとして署名previewへ保存する。同baseの別snapshotは同configuration hashとなり得るため、writer内でpreviewSha256/settingsHashも必須照合する。元出典はrequestId/configuration version・hash/完全previewSha256/settingsHash。保存済み再読と明示pending復旧を共有し、未認証hashだけを権限にしない。
- [projectSetupHttp.ts](../src/server/orchestration/projectSetupHttp.ts): cookie/same-origin認証の専用GET/preview/save API。catalogはserverだけが供給し、preview/saveのfieldと容量を制限する。GETはwriter作成/署名/復旧/provider turnを行わない。新設定は再起動でも自動適用しない。既存models UIは従来経路を継続する。
- [codexExecutionCatalog.ts](../src/server/orchestration/codexExecutionCatalog.ts)と統括接続: 同じmodel/list応答のstrictなmetadata観測からtyped catalogを作る。欠落/空/不正metadataを保留し、defaultを補完しない。現在の統括sessionとbrain世代に結び付け、停止/新brain/失敗/account不明で古い一覧を無効にする。同brainの会話切替中は読取を止め、idleに戻った同じ一覧を保持する。追加RPCは0。
- [archivedProjectConfiguration.ts](../src/server/orchestration/archivedProjectConfiguration.ts): liveと同じ認証readerを移設archiveで使い、元setupなしでも元の五設定出典を確認する。archiveの書込/rollback/実行admissionを追加していない。

新重点は最終13/13・exit0（settings4、catalog4、signed publication5、59610.5256ms）。実Git・実HMAC store・Windows native設定lease/backup/relocationの隔離fixtureを使用し、同configuration hashの別preview拒否、正確な再読、元署名/旧registry保持、署名pendingの明示復旧、モデルだけの更新→offline選択復帰、元setupがないarchiveを確認した。最後の同brain availability修正はindexの失効条件をstoppedだけへ変更し、catalog4/4・exit0（970.6632ms）と最新buildで確認した。4件は既出のtest名で、追加件数に数えない。

既存appServerClient/codexAppServerBrain/projectModelSettingsは82/82・exit0（295436.1806ms）、既存projectConfigurationは16/16・exit0（319684.0259ms）。計98件は最後の新staged metadata/cache修正前に実行した。旧client戻り値/旧registry/旧change分岐を変えていないためその証拠を再利用し、新分岐とlifecycleは上記の新重点で確認した。異なるtest名は今回計111件であり、実Task完結や通常host性能の証明ではない。最新server/client buildはexit0、Vite28modules/2.22秒。

初回publication重点は2/4・exit1。無変更のrestoreを成功と期待したfixtureに事前upsertを追加し、native restore関数の三string引数順を修正した。失敗二件の再確認2/2・exit0後に最終13件へ含めた。独立レビュー/primary確認で、古いcatalogが停止/失敗起動後にも残るcache、全active project選択の不足、外部metadataのstate/runtime取り違え、同brain会話切替で一覧を消す失効条件を修正した。これらは実装修正であり、前述の二fixture誤りと区別する。先行ログは保持する。

verification、audit、preservation、最終13件、最後のcatalog確認、既存82件、既存16件、最新build、初回publication失敗、二件の修正確認を保存する。基準770path/43既存Python/元HEADからowned12 source・testと四docsのみ変更し、他のdirty作業を保持する。旧docの先頭と全文suffixはそのまま保持する。rollbackはpacket preimagesから今回のowned差分だけを戻し、新規五source/testのみを除く範囲。

実provider/実Task追加操作、人受入、登録元repo反映、real repo commit/pushは0。受入待ち実R2/実A-B hostと先行通常失敗fixtureを操作していない。新Task3は元出典の一組を別途署名承認/固定版へ含める必要があり、既存assignment/1や旧V2 receiptで権限を代用できない。新UI/統括共通adapter/project別handoff/任意workflow実行/旧形式移行は残る。snapshot320KB・新HTTP400KB・publication500KB・既存configuration64版の上限があり、長期履歴は別工程。通常5分完了/修正復元・性能、実作業一巡、R1〜R7/S01〜S12、M3全画面/PCと実スマホ、tools/並列/統合・Windows導入/更新/backup/restore、2実repo/5作業日/10完結実Taskと利用者受入は未完了。


## 2026-10-12: 型付きprovider要求と観測を既存runnerへ接続

## 2026-10-13: 通常復元・再起動・新修正は確認、Review公開が未確定

packet: r1-normal-restore-20261013。**常用合格前。** [実行プラン41](negi-teams-codex-replacement-execution.md)、計画版65/モデル設計27とR1〜R7/S01〜S12を保持する。下の実行プラン40時点の記録を全文保持する。

### 最終sourceの通常v7

source delta`12fd5322d0071f1cacade14e873ad316350616ff6a7bf90e1bde508f9f41dd65`、launch時のsource+docs candidate`5278acf81ee4dd962dc9238a3b729a7ffde78c0d86f1f044ac94458a3b259e97`で通常v7を実行した。元5分Task契約、実source/Git/HMAC/Windows Job/2と合成provider/承認の新fixtureを使い、全795pathのhashを終端まで保持した。session20784は1448262.8625ms、exit1で終了した。launch、実ログ、終端。現在live sessionはない。

復元開始は31.209秒で期待202を満たし、807731ms時点でnative署名済み復元/解放と原本2.1MB・新規候補削除・元history保持を確認した。同fixtureの再起動890077ms後、provider state bytesの不変と新修正開始可能を確認した。1324853ms時点で新修正の固定検証が通り、workerは計3turn、plannerは1turnだった。これらは通常経路の限定証拠で、実model/利用者受入やp95合格ではない。

新修正adoptは97.662秒後に409（期待200）となり、一巡は失敗した。readonly metadata scanではcommit形式receipt、Taskのreverify_result、schedulerのtask-revision:1:revalidateまであり、validation settleと新Reviewを確認していない。scanだけでHMAC認証や公開成功を確定しない。driverはassertion後child.kill()で終了しており、途中保存への影響もある。旧adopt/restore操作は再送・再開・repairしていない。公開の観測。

### 次の修正と性能の根拠

独立readonly診断で、revision scheduler verifierのloadRun→固定Task認証→historical planner verify→Master statusがphysical runtime scheduler全体を二度観測する配線を確認した。直接のJS scheduler自己再帰ではない。loadRunの「schedulerを読まない」契約に反し、97.662秒と二回の50秒観測上限は整合するが、generic409でexact stackは失われている。revalidate appendのpost-write読取と次settleのinitial読取のどちらで止まったかは未確定。独立診断。

historical planner verify専用のstage-only fresh source確認を実装し、前後stage/HMAC/owner/terminal/固定turn bytesを再検証する。実行許可・compiler/Knowledge/sourceの照合は維持し、public statusのruntime照合も保持する。既存unitの固定loadRunが通常配線を迂回していたため、通常のscheduler→planner経路を回帰対象にする。現在は診断/実装準備であり、この新修正の成功を追加していない。

既存v6失敗outputから3206固定phase trace行を縮約し、authority-load273完結spanの中央値2.119594秒、authority-planner278の中央値1.1764285秒を観測した。親子spanを合算せず、HTTP帰属/p95を主張しない。registrationは表示専用proof/proposal読取でfull authority loadではなく、全snapshotを包むだけで追加full認証が減るという仮説は棄却した。性能map、起動、planner、snapshot、実trace集計。cache/timeout延長/再送へ置換しない。

### 完成条件を保持する

現在の異なる重点成功は3件、noEmit/buildは従来の最終source成功を再利用する。v7の同じordinary test失敗を成功件数へ加算しない。新Reviewまでのfresh通常完結、旧unknown操作の認証照合、通常性能/容量と対応経路の実repo一巡は残る。五設定保存はstaged/実適用false、Task3準備は登録/実行false。N3/N5、普段の入力/tools/並列/統合、M3全画面/PC・実スマホ、Windows導入/更新/backup/restore、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**まで目標を継続する。protected real hosts、実provider追加操作、実人受入/元repo反映、commit/pushは0。

## 2026-10-13: 復元の応答読取とnative開始の競合を修正

packet: r1-normal-restore-20261013。**Codex代替として常用合格前。** [実行プラン40](negi-teams-codex-replacement-execution.md)、[計画版65](negi-teams-codex-replacement-plan.md)、[モデル設計27](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。

### 通常試験で観測した失敗

v5（session92990、exit1）は外部driverのmodule marker欠落でsource host開始前に失敗した。元packetと同じ`type:module`を戻しただけで、製品sourceは変更していない。新fixtureのv6（session73933、801424.8197ms、exit1）は初回固定検証/未受入Review、修正のmodel終了と固定検証失敗、2.1MB原本を含む復元previewまで到達した。restore-startは60059msで409を返したが、readonly照合でdurable confirmation、scheduler submit/claim、native-ready/intent、journalのraw `applied`、object-appliedを観測した。HTTP409を未受付と解釈しない。

署名済みresult/release/settleは観測しておらず、guardも残る。driverの`stop()`はchild.kill()であり、assertion失敗後の強制停止が実行途中へ影響した可能性がある。raw appliedは復元成功ではない。旧operationは再送・再開していない。v5終端、v6終端、v6実ログを保持する。v6は今回のACK修正前のsource candidate113c4c7dであり、最終sourceの通常一巡成功には数えない。

### 修正した順序と失敗時の状態

`TaskModelCorrectionRestoreActions`のstart/resumeは、durable受付後の認証済み状態を読んでからnative実行を起こす。読取中はlocal hintの`snapshotReady:false`で直接wakeと容量通知wakeの両方を遮断する。読取失敗では同じlocal hintだけを解除し、元confirmationとqueued entryを保持する。再読取後に明示resume/cancelを選べる。GET/startupから実行意図を復活させない。

従来はkick直後の読取とnative側が同じindexed scheduler/storage guardへ進めた。通常のdeferAfterTurnはmicrotaskを使い、guard待ち時間上限とgeneric409があるため、codeと時刻から競合を推定した。内部例外のexact stackは保存されておらず、v6の全遅延原因を断定しない。競合調査。timeout、authority、preview/source、scheduler identity、native reservationの検証を緩和せず、durable/HTTP schemaや署名形式も変更していない。

### 検証と独立レビュー

既存public HTTP一巡へstart/resumeの読取故障と途中capacity wakeを追加した。修正前のredは「読取失敗時schedule0」のassertionで失敗した。最終greenは1/1・exit0、140517.6609msで、明示再開→native署名済み復元/解放→新修正の固定検証まで完了した。元確認bytes/履歴を保持し、内部例外をHTTPへ返さない。これは実Git/HMAC/native restoreと合成provider/承認の隔離fixtureで、元Task ownerはmock Job/1である。通常indexed hostの実Job/2一巡や実人受入とは区別する。

HTTP契約2/2・exit0、最終client/server noEmitとserver/client buildはexit0。**今回の異なる重点は3件**。red、先行green、過去28件を追加の完結Taskとして数えない。検証、最終green。最終source candidateは`12fd5322d0071f1cacade14e873ad316350616ff6a7bf90e1bde508f9f41dd65`。独立read-only監査でmust-fixなし。audit、primary review。

### 保持・残工程・ロールバック

基準795repo path/45既存Python/元HEADに対し、source/test2pathと本節を含む三docsだけを変更した。他のdirty作業と既存Python、前packetの13source path、計画版65/モデル設計27は保持する。三docsはtitle/blankと旧本文の全文suffixをbyte単位で保持する。保持、文書保持、candidate。戻す場合はpacket preimagesから今回のowned差分だけを戻す。旧版へ戻すと元競合が再発する。

次は最終sourceのfresh通常復元→同fixture再起動→新修正→新しい未受入Review、元unknown operationの認証照合、起動/受付/読取の性能を閉じ、使用経路で実repo一件を完結する。N3は独立実行承認/登録からHTTP/index/startup/owner/scheduler/runner/Reviewまで必要で、Task3をV2へ投影するだけでは完了しない。登録接続map。N5の共通統括adapter/handoff/任意workflowとTask override通常編集も残る。

五設定M3編集/保存はstaged/実適用false、Task3準備はregistered/executionStarted false。受入待ち実hostは操作せず、実provider追加操作・利用者受入・元repo実反映・commit/pushは0。R1〜R7/S01〜S12、M3全画面/PC・実スマホ、入力/tools/並列/統合、Windows導入/更新/backup/restore・容量、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**まで目標を継続する。

packet: provider-invocation-bridge-20261012。**常用合格前。** [実行プラン32](negi-teams-codex-replacement-execution.md)のBを進め、[モデル設計21](negi-teams-model-role-design.md)へ反映した。既存V2 runnerの実thread/turn呼出しを、新canonical requestとCodex adapterへ接続した。新typed assignmentの通常公開/authoring/承認/登録は未接続である。

- [providerInvocation.ts](../src/server/orchestration/providerInvocation.ts): 完全な元binding/profile、run/config/binding/attempt/intent/role/step、checkout/plan/prompt/操作を固定したthread/turn要求。独立したthread/start観測を元要求と同じscope/hashへ結び付け、指定値の実報告不在/不一致と別account/routeを拒否する。plain data/集約容量を検査する。
- [codexTaskAdapter.ts](../src/server/orchestration/codexTaskAdapter.ts): 任意model ID、typed role/step、effort指定/未指定/effortなしを既存Codex clientへ渡す。未指定は両RPCでfieldを省略し、観測を要求へコピーしない。未対応codec/route/policy/read-only参加者は実IO前に保留。thread/turnを一試行一回に限定し、並行呼出しとACK喪失後の再送を拒否する。account再観測の失敗は直前の成功flagを無効にする。
- [versionedTaskRunner.ts](../src/server/orchestration/versionedTaskRunner.ts): claim前に導出要求と元dispatch hashを照合し、既存fresh admission/account/checkout/停止/固定検証を維持する。元request/thread/settings署名とtyped投影を比較し、その参照を新sidecarへ排他的保存してからturnを送る。追加署名/native admissionは0。旧V2 event/config/receipt fieldsと元dispatch bytesはそのまま使う。sidecar保存失敗はremote threadを保守的に照合待ちにし、turnを送らず元証拠を上書きしない。

最終production sourceの新要求/adapter重点14/14・exit0、既存runner重点18/18・exit0、証拠保存の追加重点2/2・exit0（成功例の再確認を1件含むため、異なるtest名は計33）。新adapterは実CodexAppServerClientと合成JSON-RPCを使用した。runnerは実Gitと実HMAC store、合成provider/process/admission/検証を使用し、成功例は固定検証passed・ready_for_review・acceptedBy:null、既存execution receipt7件（dispatch/検証6件とresult pin）のみでsidecarを照合した。ACK喪失、アカウント変更、停止/期限、元署名改変、sidecar衝突時の非上書き/turn禁止/slot保留を確認した。通常native host/実Windows Job/実モデルの追加実証ではない。

server/client buildはexit0、Vite28modules/4.49秒。初回新重点は11/14・exit1で、fixtureの期待エラー表現二箇所と旧policy hashの参照先を修正した。次の13/14・exit1はaction変更テストが同じ値を指定していた誤りで、別actionへ修正した。追加重点の初回1/2・exit1は従来のresult pin署名をreceipt件数から漏らした誤りで、既存7件へ訂正した。先行失敗を保持し、production sourceの不具合や常用性能改善に置き換えて説明しない。

独立read-onlyレビューの結論とprimary確認はaudit、verification、preservationへ記録する。新重点最終、runner重点、証拠保存追加重点、build、初期失敗、二回目の失敗、追加重点の初回を保持する。基準765path/43既存Python/元HEADからowned七source/testと四docsのみ変更する。各旧docの先頭と全文suffixを保持した。rollbackはpacket preimagesから今回ownedの差分だけを戻し、新規五ファイルのみを除く範囲とする。

hash/純粋な比較は真正性ではない。読む側が元三receiptを認証する必要がある。新assignmentは旧V2 receiptを借用できず、認証済み設定世代/公開/承認・元planner出典・新Task固定版・版別reader/移行・自由設定UIと任意workflow実行を別途接続する。旧catalogからのschema投影は未確認/非対応の完全な能力表ではない。新provider/read-only participant/追加codec/policyと統括の共通adapter/project別handoffは残る。

実provider/実Taskの追加操作、人受入、登録元repo反映、real repo commit/pushは0。受入待ち実R2/実A-B hostと先行失敗fixtureを操作していない。合成確認を実Task件数へ加算しない。通常5分完了/修正復元・性能、人受入→登録repo反映→同じ会話、R1〜R7/S01〜S12、M3全画面/PCと実スマホ、tools/並列/統合・導入/更新/backup/restore、2実repo/5作業日/10完結実Taskと利用者受入は未完了である。


## 2026-10-12: 型付きモデル設定と版付き実行割当を追加

packet: execution-assignment-contract-20261012。**常用合格前。** [実行プラン31](negi-teams-codex-replacement-execution.md)の自由設定P0を進め、[モデル設計20](negi-teams-model-role-design.md)へ実装範囲を反映した。今回のproduction追加は純粋なfactory/parser二ファイルであり、I/O・provider呼出し・設定公開・実行許可を行わない。

- [providerExecutionContract.ts](../src/server/orchestration/providerExecutionContract.ts): 型付きparameter schema、版付きcatalog/profile、元catalog/能力証拠と選択値のhash、設定の三状態、独立したreported/unreportedの観測値parser。未知値/型・範囲・required不一致を拒否し、未指定を補完しない。元catalogを用いて過去profileを照合できる。
- [executionAssignment.ts](../src/server/orchestration/executionAssignment.ts): 任意IDのRoleDefinition、DAGのWorkflowTemplate、独立ExecutionPolicy、scope別RoleBindingと完全assignment pin。Task→project→globalの優先順位、最優先の古い版/曖昧割当の拒否、planner元role/profile保持、必要能力/編集要求/必須検証/人受入を構造として確認する。循環・未来context・余分/欠けたrole・旧catalogの差し替えを拒否する。
- `__proto__`を含む正当なparameter名が通常objectの代入で失われる初期candidateを修正し、Object.fromEntriesでown data propertyとして保持する回帰を追加した。最初のbuildはunion型のenum分岐でTS2339となりexit1。明示したkind判定に修正し、最終buildはexit0だった。先行失敗ログを保持する。
- 独立レビューが指摘したstring上限の`-0`を`0`へ正規化し、factory→JSON保存→parserの値/hashを統一した。全体で展開node60,000、text1,048,576 code units（key含む）、definition4096、choice16,384、深さ32を上限とし、共有参照も出現ごとに計数する。正規化/hash前と返却値で検査し、複数catalogの総量とrole数以下のcatalog数も制限する。これらは容量の構造上限であり、通常処理時間の保証ではない。
- 最終sourceの重点20/20・exit0（provider9、assignment7、既存Task config4、2855.9439ms）。modelのみ/role-workflowのみ/両方/policyのみの構成変更、旧assignment bytes保持、dense/plain JSON検査、権限の拡大拒否に加え、容量境界/一超過・共有参照・cycleと保存往復を確認した。既存legacy経路は新assignment/将来Task schemaをfilesystem/provider操作前に拒否し、V1 canonical bytesは元のままである。最終server/client buildはexit0、Vite28modules/3.93秒。修正後の最初のbuild呼出しは存在しないbundled npm.cmdを指定してcompiler開始前に失敗し、実際のnpm.cmdを使って再実行した。未起動をbuild成功に数えない。ビルド時間を通常host性能へ換算しない。

hash/catalog一致は内容の整合性の確認であり、署名認証・planner receipt認証・権限付与・実行admissionではない。呼出側が認証済み現在設定と元catalog/出典を渡す必要がある。観測parserは値の検査までで、run/attempt/operationと結ぶ認証済みenvelope、能力の未確認/非対応の完全状態表、canonical provider request、authenticated publication/authoring/runner/UI、Pm移行と実adapter protocolは未実装。WorkflowTemplateは作業順の構造だけであり、複数writerや任意workflowの実行を公開していない。

独立read-onlyレビューとprimaryのdiff/保持確認はaudit、verification、preservationへ記録する。修正後の最終重点ログ、最初のbuild失敗、compiler未起動の記録、修正後の最終buildと先行ログを保持する。基準761path/43既存Python/元HEADからowned五source/testと四docsだけを変更し、他のdirty作業を保持する。rollbackはpacketのpreimagesから今回のowned差分だけを戻し、新規四ファイルだけを除く範囲とする。

実provider/Task/受入/反映操作は0。実R2/実A/Bの受入待ちhostと、通常失敗fixtureを操作していない。今回の合成契約試験を実Task件数へ加算しない。通常5分完了/修正復元・性能、人受入→登録repo反映→同じ会話、自由設定の実dispatch、R1〜R7/S01〜S12・M3全画面/PCと実スマホ・2実repo/5作業日/10完結実Task・利用者受入は未完了のままである。


## 2026-10-12: 通常保存監査の反復費用を切り分け

packet: indexed-observation-cost-20261012。停止済みの先行通常失敗fixture `negi-authoring-sHmtih` を、productionの`IndexedInventoryRead.latestStage`からreadonlyで二回読んだ。provider/Task操作は送っていない。外部driverがbatch childだけをcProfile wrapperへ渡し、元batchのmain/validator/RuntimeInventory/Inventoryを実行した。43既存Pythonとproduction TypeScriptは変更していない。初回driverはWindowsの--import URL指定で起動前にexit1、file URLへ修正した二回目driverはexit0。元失敗Taskを再送/再実行/受入/反映していない。

- runtime→stage: 呼出し全体3295.452ms、batch child1860.457ms、import208.000ms、profiled main1179.702ms、runtime671.737ms、stage488.166ms。
- stage→runtime: 呼出し全体3251.197ms、batch child2314.719ms、import503.766ms、profiled main1318.939ms、runtime629.495ms、stage665.479ms。
- 各batchに`assert_bootstrap_ready`6回（cumulative696.502/837.153ms）、`Bootstrap.__init__`6回（592.409/724.010ms）、`authority`5回（593.661/779.835ms）。これらはnestedであり、合算しない。
- 各readonly呼出しは独立したnative guardを取得/解放した。全体値にはこの四guard childの費用も含む。通常statusの外側でleaseを共有する場合と同条件ではない。guard子4件とbatch子2件は全てactual exit0、読取結果はruntime/stage共にcleanだった。
- 元fixtureの全141ファイルを前後SHA-256で照合し、変更/追加/消失0。保存済みprovider state/wireも含めて元bytesを保持した。snapshotはファイルbytesの確認であり、全OS metadataの不変を主張しない。

独立read-only調査でruntime側3 bootstrap/2 authority、stage側3 bootstrap/3 authorityと一致した。nested native guardは既に同rootのleaseを共有しており、6回のbootstrap検査はnative guardの再取得ではない。静的registrationの再構築とfreshなready/key/tree/intent/fenceの確認を混同しない。現在のAPIでは静的構築だけを共有する注入口がなく、43既存Python不変のままready/closing authorityを省略する変更は採用しなかった。

raw evidence / runtime→stage profile / stage→runtime profile / terminal logを保持する。cProfile/wrapperの追加費用、OS/cache/負荷、停止済みfixtureという条件がある。二読取の結果を速度改善、plannerの全費用、p95、通常5分完了や修正/復元成功へ換算しない。今回のproduction動作変更はなく、build/機能試験の再実行は行っていない。

[実行プラン30](negi-teams-codex-replacement-execution.md)へ直近三成果と静的構築/fresh証拠の境界を反映した。既存通常5分契約の失敗、利用者受入→登録元repo反映→同じ会話、自由なrole/workflow/provider/parameter/policy、R1〜R7/S01〜S12・M3全画面/実機・2実repo/5作業日/10完結実Taskの常用条件は未完了のままである。


## 2026-10-12: provider準備の認証と通常経路の再検証

**Codex代替として常用合格前。** [実行プラン29](negi-teams-codex-replacement-execution.md)の通常Task性能/復旧を進めた。初期化・最初のaccount確認・model catalogと能力照合を既存admitExecutionの一区間へまとめ、native admissionを再入しない。開始/終了でfreshな権限/Knowledgeを確認し、各準備処理の応答後に期限/cancelを確認する。準備後の独立account、thread/turn、完了/operation待機の認証、固定入力と元Task profile pin、owned stop、unknown-no-resendは保持する。

変更前の新しい隔離診断は1件失敗・exit1、case331955.4606ms/全体344349.0292ms。実署名authority/Gitとin-process合成clientで、180秒の完了確認期限に達し、台帳へ `Task time limit expired before completion confirmation` が保存された。これは今回回収した新fixtureの理由であり、前packetの原因を記録していない別の535099.0641ms失敗まで同じ原因と断定しない。

変更後は重点17/17とserver/client buildがexit0。権限のclosing拒否、独立account変更、初期化/account/models各応答後の停止/期限、owned exit/guard解放、完了待機とACK喪失の保持を確認した。同じ180秒診断のfresh fixtureは1/1・exit0、case179145.2274ms/全体187005.9874ms、claim→finish103070.394ms、ready_for_review・固定検証passed・acceptedBy:null。診断のclientとprocess receiptは合成であり、実モデル/実Windows Job一巡ではない。独立read-onlyレビューは候補hashを照合し、根拠ある退行を検出しなかった。in-flight RPCを新たに中断する機能はなく、既存transport timeout/page上限とRPC間の確認を使う。

続く通常indexed source/実Windows Job・Git/contained合成provider試験は0/1・exit1、case974732.4024ms/全体979930.4555ms。既存の5分契約・production期限を維持し、GET観測間隔だけ15秒にした。planner1回/worker1回、初回作業のcomplete_attemptとowned exitまで保存されたが、固定検証phaseへ進まずverify:unknown・scheduler:unknown、最終viewはneeds_reconciliation、acceptedBy:null、Reviewなし。修正/復元/再起動/改訂公開は0である。traceのclaim→stop314971.125msは5分を超え、exit journalも終了を確認しているため、その直後のcheckTimeで固定検証前に期限超過となったと制御経路から推定する。catchの元例外は保存されていないため、この推定と台帳のunknownを区別する。

通常sourceのexecution-readyはtrace上159.646秒、Task start POST109.297秒、Task GET21.115〜67.138秒。authority load90回（1回拒否）・中央値7.475秒、planner照合95回・中央値4.274秒、admission14回・中央値17.217秒、runner追記6回・中央値18.829秒。準備区間38.562秒の内側でinitialize12.394ms/catalog32.988ms、最初のaccount902.742msを観測した。異なるstreamのspan番号/時刻を親子として結び付けず、nested時間を加算しない。新しい準備区間の内側phaseは認証費用を含まないため、従来のadmitted phaseや他の独立accountと同条件で比較しない。OS/cache/import/trace/負荷は統制しておらず、速度改善・p95・性能合格の証明ではない。

次は通常hostのauthority/planner確認・状態読取・保存の費用を切り分け、freshな権限境界を保って改善する。自由な割当については、registryの汎用性に対し現在の実行が二役/Codex接続に限定されていることを確認した。次の版付き割当packet案は未実装であり、旧Task pin/readerを維持する新schema、authoring/runtime/adapter/runner/UIの接続と実dispatchが必要である。

変更前診断、変更後診断、通常経路分析、通常経路ログ、重点回帰、build、独立レビュー、検証範囲、保持と差分。三つのfresh fixtureと全失敗ログを残し、結果不明Taskを再送しない。rollbackはpacketのpreimagesから今回のowned差分だけを戻す。受入待ち実R2/実A/B host、既存43 Python source、元repo HEAD/dirty作業を保持し、real repo commit/pushは行わない。

実モデル/人受入/登録repo反映/同じ会話、自由なprovider/role/workflow/parameter/policy、M3全画面/実機、R1〜R7/S01〜S12、2実repo/5作業日/10完結実Task・利用者受入は未完了である。

## 2026-10-12: Taskの書込前確認をまとめる

**Codex代替として常用合格前。** [実行プラン28](negi-teams-codex-replacement-execution.md)の直近の性能/復旧作業として、V2 ledgerの既存prefix replayとincoming event認証を一つのbounded append reviewへまとめた。opening/closingで各一回fresh authorityを確認し、eventごとのbinding/operation evidenceを残す。wrapperはwriter lock内の確認だけを囲い、closing認証後にprefix全bytesと承認期限を再確認してからappend/fsyncする。空のcreateは従来どおり独立したincoming照合を使う。duplicateは認証済み履歴からstateを返し、異内容キーは拒否する。

active readonly/append scopeからの借用を拒否し、detached callbackはscope期限後にfresh照合、並行callは独立したscopeとする。Task authorityの歴史的Knowledgeとprovider operation前後のcurrent Knowledge、固定入力、期限/cancel、native終了/解放条件は変更しない。新hookを持たないV1/旧V2 ledgerは従来の確認を使い、通常productionのservice→runner→ledgerは接続済みauthorityのhookを引き継ぐ。

共有journal/期限/旧形式の回帰22/22と最終server/client buildはexit0。実authorityの重点は5/6・exit1、全体993114.4646msで終了した。closing・readonly借用・detached/並行・Knowledge/operation evidenceの5件は成功。既存のrunner接続1件は535099.0641msでready_for_reviewを期待してneeds_reconciliationになり失敗した。現ログは状態のassertのみで原因が出ていないため、期限超過・今回の差分・既存実装のいずれかと断定しない。次の診断で状態も出すassert messageを追加したが、この表示変更後の再実行はまだない。独立read-onlyレビューはproduction四ファイルのhashを照合し、根拠ある安全性/データ保持の退行を検出しなかった。review中のprefix改変とclosing中の期限切れはwrite前に拒否する。lockを無視する外部writerとの最終照合後の既存競合余地まで解消した証拠ではない。

通常sourceの初回Taskを同じ明示TEMP budget15分/GET間隔15秒で観測する外部driverを準備したが、今回はまだ実行していない。既存試験の5分、production期限と性能目標は保持する。実測速度の改善・p95合格・通常修正/復元一巡は未確認。前packetの初回Task成功（未受入Review）、通常修正試験二失敗、module起動前失敗と全fixture/logを保持する。人受入・実providerの新一巡・登録元repo反映・同じ会話、自由設定P0〜P5/Pm、M3全画面/実機、R1〜R7・S01〜S12・2実repo/5作業日/10完結実Taskは未完了である。

証拠は 差分と保持、共有journal/期限/旧形式、実authorityの重点、build、実行用source identity、検証結果、独立レビューに保存する。今回のowned preimagesからの差分だけを戻すことがrollback範囲であり、既存dirty全体をresetしない。受入待ち実R2/実A/B host・既存43 Python source・元repo HEADを保持し、real repo commit/pushは行わない。


## 2026-10-12: 通常Taskの工程別診断と初回Taskの実測

**Codex代替として常用合格前。** [実行プラン27](negi-teams-codex-replacement-execution.md)の通常Task性能/修正復元の依存関係を調べた。

Taskの承認再読・前後stage/compiler・planner出典・provider操作前後のadmissionと、runnerの準備/claim/署名/ledger保存/Job起動/account/model/thread/turn/終了/固定検証/成果公開へ工程別診断を追加した。既定は無効、管理者用 `NEGI_TASK_EXECUTION_TRACE=1` でのみ固定phase・ローカルspan番号・所要時間を記録する。Task ID・設定値・モデル値・path・内容・例外本文は記録しない。診断sinkの同期throw/非同期rejectやclock故障で結果・例外identityを変更せず、処理を再送しない。Task/Knowledgeのfreshな前後照合・別read間の再認証・native終了証拠・期限・cancel条件を維持した。

診断の重点4/4、実行許可/停止/署名済み完了の重点5/5、Knowledgeのoperation後変更とreplay境界/escape/並行の重点3/3はexit0。初期candidateのserver noEmitと、最終sourceのserver/client buildはexit0。独立レビューで非同期sinkの未処理rejectを指摘され、修正・回帰確認済みである。通常Windows Supervisorのcompile Promiseは既に同じparent/canonical root内で再利用されているため、毎回compileされるという原因説明は採用しない。compileの単独実測はない。

初回Taskだけを切り出した新しい合成provider診断を実行した。一時project/契約へ15分のTask budgetを明示し、GET間隔を15秒にした。production期限・既存試験の既定5分は変更していない。準備・起動・初回Task・固定検証・未受入Reviewの確認範囲を下の実ログで区別する。今回は部分修正/復元/採用、人受入、実provider、登録元repo反映、M3ブラウザー/実機の確認は0である。広い待機上限や合成Taskの成功を性能合格・常用受入に数えない。traceの観測費用、source/import・OS/filesystem cache・host負荷の差を統制しておらず、nested/concurrent spanを足して壁時計時間としない。

freshな通常source/実Windows・Git/合成providerの初回Task診断は1/1・exit0、case 811313.8955ms、全体814860.6388ms。Taskはready_for_review、固定検証passed、Reviewはawaiting_reviewで人受入なし。planner 1回/worker 1回、登録元temp repoのHEAD/作業ツリーを保持した。import後の作業受付可能は88.487秒、Task start POSTは130.274秒。runner全体は300.256秒、claim直後からfinish観測までは252.330秒であったが、実行契約は15分の診断値であり、5分設定の再合格とはしない。authority load 111回（うち1回拒否）、中央値5.437秒、planner照合の中央値3.245秒。拒否したauthority loadは31.108秒、planner照合は30.040秒で戻り、その直後にauthority loadが拒否された。戻り値/例外本文は診断に含めないため根因は未確定で、後続観測はReviewまで進んだ。admission 16回の中央値12.950秒、runner ledger追加6回の中央値15.387秒。一覧model取得のprovider操作41.250msに対しadmission全体15.682秒。Task GETは13.082〜50.922秒、Review GETは16.913秒。一経路の観測でありp95・性能合格・速度改善の証明ではない。起動15秒は未達、一覧/詳細p95 2秒・受付p95 1秒の合格は確認できていない。

前packetの通常修正/復元試験v1（未追跡2.1MB binaryのpreview上限）/v2（5分でcompletion保存前の期限超過）は未解消の実ログとして保持する。今回の初回Task診断のv1は、packetのmodule指定不足でESM helperがCommonJSとして読み込まれ、host起動前に `import.meta.resolve` で失敗した。packetだけにESM指定を追加し、別のfresh fixtureで再実行した。v1のfixture/log/source identityを保持する。結果不明要求の再送・受入待ち実R2/実A/B hostの操作・real repo commit/push・既存43 Python source変更は行っていない。

実測JSON、通常sourceログ、範囲と検証、凍結した実行source、独立レビュー、今回の差分。

保持: baseline 758 paths/43 Python source、今回owned 8 pathsの外の変更0、Python変更0、HEAD維持。最終差分SHAはpreservation.jsonを正とする。 rollbackはpacketのpreimagesとの今回差分だけを戻し、既存dirty作業・保存fixture・実作業hostを保持する。新規trace/testは今回追加の内容を個別に戻せる。診断だけを無効にする場合は管理者用envを設定しない。

次は一回のTask ledger追記で既存prefix replayとincoming eventの認証が別に走る範囲を、書込前のfreshな閉じ方を保ってまとめる。planner出典の長い照合/一回の拒否とTask/Review読取・公開の費用を切り分ける。通常hostで修正→復元→新要求の再修正を一巡し、ACK喪失/途中crashを確認する。共通adapter/typed parameter/版別readerを設定編集より先に接続し、実モデル成果の人受入→登録repo反映→同じ会話の次作業を完成する。 任意provider/role/workflow/policy/typed parameterとproject統括handoff、M3全画面/実機、R1〜R7・S01〜S12・2実repo/5作業日/10完結実Task・利用者受入は継続する。

## 2026-10-12: 通常sourceの修正復元試験と元成果の比較を追加

packetは `E:\Negi-Teams\.qa-temp\normal-correction-restore-20261012\`。[実行プラン26](negi-teams-codex-replacement-execution.md)へ結果を反映し、計画63・モデル設計19の終了条件を維持する。Codex代替として常用合格前である。

### 変更・実ログ・証明範囲

通常起動の合成provider試験を追加した。初回は2.1MBのbinaryを未追跡の新規成果として作り、現在の新規テキストpreview上限75KBを超えて、修正操作前に照合待ちへ進んだ。v1は0/1・exit1、804154.5289ms。検証summaryとReviewは生成されておらず、復元成立の証拠はない。失敗fixtureとログを保持した。

新しい試験ではbinaryを生成したtemp repoのbase commitへ置き、最初のworkerはresult.txtだけを作る。試験を、失敗修正の前から元manifest/artifact/Task ledgerを比較し、採用previewの修正文と新Reviewのartifact SHAを結合する構成へ変更した。productionの新規binary制約は変えていない。修正後のfreshな通常source indexed試験もexit1で停止した。到達点・停止理由は下の実ログに残し、通常修正/復元の一巡を成功扱いにしない。 v2は0/1・exit1、920728.3146ms。Task ledgerに「Task time limit expired before completion confirmation」を保存し、最初のworker開始後・completion receipt保存前に5分期限へ到達した。Review/固定検証/修正/復元は未到達。失敗fixtureを保持した。

今回のproviderは合成であり、実モデル・実利用者受入・登録元repo反映・M3ブラウザー操作・常用受入の確認は今回0である。採用操作の確認範囲は上の到達点に従う。通常操作の長い時間を待機上限で合格扱いにしない。実R2/実A/Bの受入待ちhostには操作を送っていない。


`ordinary-source.log` / `ordinary-evidence.json` がv1、`ordinary-v2-source.log` / `ordinary-v2-evidence.json` がfresh v2の実ログ。`verification.json`にはhandle・終了コード・到達点、`audit.md`に独立した指摘と修正を記す。literal checkは文字列の構文/期待exitだけの確認で、実filesystem/Windows/provider実行の証拠ではない。v1とv2を合算した成功件数は報告しない。

### 保持と次の作業

test helperと新しい試験、文書三件のpacketである。既存43 Python source・HEAD・無関係なdirty bytesを保持し、実repoのcommit/pushは行っていない。試験repoのbase commitだけが初期fixtureデータの準備である。結果不明の要求を再送せず、失敗fixtureを保持する。

次の正しさ試験では、projectとTaskの試験用実行予算を明示したfresh fixtureを使い、GET頻度とnative照合/保存/leaseの費用を分けて観測する。失敗した二つの要求は再送しない。予算変更による試験成功と製品性能合格を分ける。通常操作の遅延、ACK喪失/terminal前crash、新形式archive/稼働restore、実providerの部分修正→利用者受入→元repo反映→同じ会話を閉じる。P0のadapter/typed parameter/旧版readerを先に接続し、自由なrole/workflow/policyとproject別統括handoffへ共用する。Material 3 Expressiveは通常操作と一緒に刷新し、全画面/実機の受入を残す。R1〜R7・2実repo/5作業日/10完結実Task・S01〜S12を維持する。

## 2026-10-12: 会話開始の段階保存で重複native照合を削減

packetは `E:\Negi-Teams\.qa-temp\startup-stage-append-20261012\`。[実行プラン25](negi-teams-codex-replacement-execution.md)へ反映し、[計画63](negi-teams-codex-replacement-plan.md)・[モデル設計19](negi-teams-model-role-design.md)の終了条件を保持する。Codex代替として常用合格前である。

### 変更と安全境界

`requireStageStorage()`が同じnative guard内で取得したclean stage snapshotを返し、各appendのexpected headへ使う。runtime索引がある時はruntime/stageのfreshなpaired監査から取得する。5段階の正常開始につき、重複していたstandalone stage監査5回とowner-baseline helper5回を減らす。取得済みheadを別stage・provider I/O・次のguardへ持ち越さない。exactな元owner bytesをappendの前とnative intent前に照合する。

凍結したnative commitはfreshな全artifact、pending materialization、expected head、署名付きowner/live process identity、stage/runtime acquisition baseline、transition/request/pathを照合し、SQLite内の最終head/owner CASでintent/headを一緒に保存する。acquisition/releaseのowner-baseline、provider dispatch前と応答後のfresh gate、書込後の監査を維持する。intentをmkdir/fileより先に保存し、不確実なACKや改変を再送・自動修復で消さない。既存43 Python sourceは編集していない。

### 実検証と実測

- 新規native stage試験: 2/2成功・exit0・304765.2957ms。live root guard内のhead系列0〜4、acquisition/release baseline保持、provider待機中の別runtime registration、同ID再読でcallback1回とDB/全stage bytes不変を確認した。provider応答中のstage直接改変ではbound/completed/cancelledを作らず、元owner/DB/改変bytesを保持し、再起動instanceの同IDでも再送しなかった。
- stage安全性重点: 14/14成功・exit0・205633.9884ms。intent先行/未materialize保留、wrong/dead owner・process token不一致、同head並列CAS、stale checkpoint/predecessor/request、署名付きstage順と同ID再読、dispatch前取消、ACK喪失後のunknown/非再送、Master排他、異なるthread/model/providerと実子process停止を確認した。並列fileの個別時間は合算しない。
- 通常source indexed起動/再起動: 1/1成功・actual exit0・314866.6573ms（case 308273.1584ms）。実Windows native storage/Git、保存済みV2設定、合成providerでHTTP待受と受付可能を分けて確認した。初回thread/start=1・turn/start=0。再起動は同じ保存済み会話へthread/resume=1、thread/start/turn/start=0、provider state bytes不変。実作業を受入/反映まで一巡した証拠ではない。
- 段階別実測: import後の初回HTTP待受28.794秒/受付可能156.362秒、再起動27.150秒/82.050秒。統括準備は初回124.038秒/再起動51.799秒。 初回会話取引 `master-thread-start` は前回59.197秒→今回78.916秒。 前回の受付可能は初回113.135秒/再起動60.877秒。各1回のsource/trace有効/実Windows/合成providerの観測で、OS/filesystem cache・host負荷を固定していない。HTTP待受前と再起動のresumeは本変更の主範囲外であり、全時間差を変更の効果と断定しない。今回の初回/再起動と会話取引は前回より長く、速度改善は証明できていない。起動15秒は未達、p95は未測定。built server起動、実provider・通常修正/復元一巡は未確認。 Node/loader/importを含む全wall timeとstate GETの監査費用は別に扱う。親子spanを合算しない。
- server noEmitとserver/client buildは各exit0。空のcompiler出力はcontrollerの終了記録として表記する。測定はsource serverで、built serverの起動は実行していない。
- 独立read-only監査で具体的なcorrectness/data integrity/concurrency/rollback欠陥なし。監査済みsource/testのhashを保持する。fresh読取直後からnative appendまでの狭い区間へのowner/head改変注入とstage-only構成は新規2件の範囲外であり、下位helperの既存CAS/owner/process試験を根拠に今回の限定採用を妨げる不足とは判断しない。

検証結果、所有差分、保持照合を保存する。baseline756 paths/43 Python、HEADと所有外bytesを保持し、今回の変更はsource1/test1/docs4の6ファイルのみ。commit/pushなし。成功fixtureは終了/cleanupを確認し、受入待ちの実R2/実A/B hostと既存の失敗fixtureへ操作を送っていない。

次は残るstorage/lease費用と通常hostの修正→復元→fresh再修正を閉じる。ACK喪失/native途中crash、新形式archive/稼働restore、実provider・利用者受入→登録repo反映→同じ会話、自由設定P0〜P5/Pm、M3全画面/実機、R1〜R7・2実repo/5作業日/10完結Task・S01〜S12は未完了である。

## 2026-10-12: 起動の重複監査を削減し初回/再起動を実測

packetは `E:\Negi-Teams\.qa-temp\startup-observation-20261012\`。Codex代替の常用合格前である。[計画63](negi-teams-codex-replacement-plan.md)・[実行プラン24](negi-teams-codex-replacement-execution.md)・[モデル設計19](negi-teams-model-role-design.md)を更新し、現在の実装と自由変更の完成設計を区別した。

### 変更と安全境界

`MasterConversationAuthority`のstartup/resident読取を一つのローカル観測へまとめた。既存native guard内で、開始時のfreshなstorage照合→署名済みraw snapshot→idle scheduler/turn照合→resident scan→再snapshot/一致→終了時のfreshなstorage照合を行う。indexed startupのpaired auditは4→2、residentは6→2、residentのraw snapshotは3→2となる。provider I/O・次の観測・admission・durable writeを越えてsnapshotを再利用しない。元の署名・owner・idle検査、legacy sibling検査とnative排他を維持し、結果を返す前にclosing auditを要求する。取引のstage writerは変更していない。

統括のidle/storage/resident、client initialize/catalog、初回会話取引/resumeと終了後照合を固定phaseで診断できるようにした。既定は無効、値・path・token・account/model・会話・例外本文は出さない。provider設定hashには診断を含めず、同じ処理を一度だけ同じ順序で実行する。

### 実検証と保持した失敗

- startup/resident/admissionと診断の重点試験: 27/27成功・exit0・178342.8871ms。診断3件を含むので別に合算しない。absent/terminal authority、途中保存/sibling/owner drift、停止中admission、通常leaseのfresh fenceと元bytes保持を確認した。
- 新しいindexed observation試験: 1/1成功・exit0・27984.5688ms（case 26188.8665ms）。実Windows nativeで各観測のfreshな二監査と次観測の新読取、idle closing境界でのruntime registration改変の拒否、改変bytesと他DB/scheduler/keyの保持を確認した。初回失敗は1失敗・exit1・44194.6026ms。fixtureのunbound schedulerをinstrumentして改変が届かなかったため、authority内部の実journal-bound readerへ試験hookだけを修正した。productionの監査を緩めず、新しいread-only fixtureで確認した。
- 通常source indexed起動/再起動: 1/1成功・actual exit0・233393.4205ms（case 226960.9794ms）。実Windows storage/Gitと合成providerで、保存済みV2設定からHTTP待受→作業受付可能まで確認した。初回thread/start=1、turn/start=0。明示停止後は同じ保存済み会話へthread/resume=1、thread/start/turn/start=0、provider state bytes不変。全span終了と新しい詳細phaseを確認した。実provider・修正/復元・利用者受入の一巡ではない。
- 詳細実測: 初回HTTP待受23.996秒/受付可能113.135秒、再起動22.581秒/60.877秒。統括準備は初回86.422秒/再起動36.285秒。 前回の受付可能181.880秒/102.880秒より短い観測となったが、各1回のsource/trace有効/合成providerの比較で、負荷・OS/filesystem cacheを固定した効果検証ではない。HTTP待受前は今回の主変更範囲外であり、全差分を本変更の効果と断定しない。起動15秒・p95の性能合格は未達である。 import後を起点とし、Node/loader/importを含む全wall timeやstate GET費用と分ける。親子spanは合算しない。初回会話取引 `master-thread-start` は59196.986msで、署名付き段階保存/監査・provider thread開始/identity検証を含む。次の改善対象はこの取引と残るstorage/lease費用である。
- server noEmitとserver/client最終buildは各exit0。空のcompiler出力はcontrollerの終了記録として表記した。測定はsource serverで、built serverの起動は実行していない。
- 独立read-only監査で具体的なauthority/順序/再送/privacy/readiness欠陥なし。最後の試験hook補正でproduction四ファイルの監査済みhashは変わらない。resident scan中のindexed turn artifactの直接改変、ACK喪失・native途中crashは別の残るgateである。

検証結果、所有差分、保持照合を保存する。baseline756 paths/43 Python、HEADと所有外bytesを保持する。受入待ち実R2/実A/B hostと既存の失敗operationへ操作を送っていない。commit/pushはない。rollbackは保存した所有preimageで当該差分だけを戻す。

**常用合格前。** 起動の観測は短くなったが、15秒目標、通常hostの修正→復元→freshな再修正、claim後ACK喪失/terminal前crash、新形式archive/稼働restore、実作業の利用者受入→元repo反映→同じ会話、P0〜P5/Pmの五設定/任意role/workflow/typed parameter/project別統括/adapter、Material 3 Expressive全画面/実機、R1〜R7・2実repo/5作業日/10完結Task・S01〜S12を保持する。

## 2026-10-12: 通常起動の段階別診断と初回/再起動の実測

packetは `E:\Negi-Teams\.qa-temp\startup-phase-20261012\`。管理者が `NEGI_STARTUP_TRACE=1` を指定した場合だけ、通常serverのhost lease・設定・storage admission・V2構成・service open・結果復元・統括準備を固定phaseのJSON行へ記録する。path/token/会話/モデル・account設定/例外本文を出さない。診断はwriterを取得せず、出力/clockの故障で対象処理を再送せず元の結果/例外を維持する。既定では出力しない。HTTP待受と作業開始可能のpointを分け、設定admissionと確認済み統括準備から戻った後だけ `execution-ready` を記録する。

### 検証と実測

- 診断の重点試験: 3/3成功・exit0・1132.3413ms。出力故障での一回実行/結果・例外identity、無効時のclock/sink未使用、親子span・失敗・秘密値をログへ含めないことを確認した。
- 通常source indexed Windows統合: 1/1成功・actual exit0・378334.0424ms（case 366865.4447ms）。通常index/helper・実Windows native storageと合成providerを使う。保存済みV2設定・二profileから初回統括を準備し、HTTP待受→execution-ready→状態確認を行った。初回 `thread/start` 1回、モデル `turn/start` 0回。明示停止後の再起動は同じ署名済み会話へ `thread/resume` 1回、`thread/start`/`turn/start` 0回、provider保存stateのbytes不変。診断のstart/finishが同spanで対応し、対象処理のthrowなしを確認した。実provider・Task修正/復元・利用者受入の一巡ではない。
- 段階別実測: import完了後を起点に、初回HTTP待受 **39.463秒**、受付可能 **181.880秒**。統括準備は **137.520秒**。再起動はHTTP待受 **27.780秒**、受付可能 **102.880秒**、統括準備 **72.010秒**。親子spanは重なるため合算しない。Node/loader/importを含むwall timeや状態GETの読取費用は別であり、初回のHTTP応答観測69983.3483msや検証記録保存195569.097msをこのpoint値へ置換しない。trace有効・小さなfixture・sourceの二観測であり、p95/容量/通常性能合格ではない。起動15秒の初期目標は未達。
- server noEmit最終はexit0。初回compileのcallback async/型絞込エラーは修正し初回ログを保持した。最終buildの終了は検証結果に記録する。通常統合後、元の `options.openReviews()` 呼出しcontextを保つclosureへ補正した。現在の通常compositionは元からarrow callbackであり、同統合での処理内容は変わらない。
- 独立read-only監査で、guard/admission順、writer再送、例外identity、情報公開、false readinessの具体的欠陥なし。監査や診断の追加を復旧/性能の完成証拠にしない。

検証結果、差分、保持照合を保存する。baselineの753 paths/43 Python、HEADと所有外bytesを保持する。受入待ち実R2/実A/B host、既存の失敗fixtureへ操作を送っていない。commit/pushはない。

**常用合格前。** 待ち時間を可視化した段階で、起動を高速化したとの主張はしない。次は最大の統括準備をstorage互換照合・resident読取/保存・provider応答へ分け、二重監査/lease取得の費用を減らす。provider I/O前後のfresh一致、native排他、未知結果の保持と非再送を維持し、変更前後の同条件実測で改善を確認する。公開復元/再修正の通常host一巡、claim後ACK喪失/terminal前crash、新形式archive/稼働restore、実作業の利用者受入→元repo反映→同じ会話、五つの版付きモデル設定、M3全画面/実機、R1〜R7・2実repo/5作業日/10完結Task・S01〜S12を残す。[実行プラン23](negi-teams-codex-replacement-execution.md)を正とする。

## 2026-10-12: 公開復元操作から再修正までを接続

packetは `E:\Negi-Teams\.qa-temp\correction-public-restore-20261012\`。失敗した部分修正から、復元前の差分/原本確認→明示開始→queued再開/取消→署名済み終了/解放の読取→最新の元成果/指摘確認→別UUIDの再修正を、service/APIとMaterial 3 Expressive画面へ接続した。HTTP入力はrequest/operation IDと確認したpreview hashに限定し、path・command・receiptを受け取らない。確認証拠を認証済みadmissionで保存してからnative writerへ渡す。GETと同operationの再POSTは状態の観測であり、native書込みや再開を自動実行しない。

再修正には、真正な復元/released署名と共有schedulerの解放、現在のTask/Review出典、checkout identity/HEAD/ref/Git結果、復元unionの全raw bytes/absenceの再一致を要求する。外部dirtyを拒否し、追加された真正な指摘は次の修正へ引き継ぐ。native取引中のGit pin照合は厳密なままである。終了/解放後にGitが再作成ファイルのindex stat cacheを更新した場合だけ、SHA-1照合済みv2/v3 indexのctime/mtime/dev/inoを、原本raw bytesを照合したpathに限定して許容する。OID/mode/size/stage/flags/path/padding/extensionsと他のGit pinは一致を要求する。変更されたv4/SHA-256/非UTF-8形式は保留する。

### このpacketの検証と保持した失敗

- 最終公開Windows統合: 1/1成功・exit0・302097.714ms（case 296330.5283ms）。合成providerとfixtureの確認判断、実Windows native Job/filesystem・実Git・署名付きscheduler・HTTPを使った。stale preview拒否、workers=0の待機、service再起動後の明示取消とcandidate保持、別operationの明示再開、2.1MB binary/CRLFの原本復元とcandidate追加除去、署名済み終了/解放、GET/同IDの非再実行、外部dirtyで新要求を拒否することを確認した。別service instanceで保存済みpendingを再照合し、他processの完了後に新しい修正POSTを直接受け付け、固定検証と採用待ちcandidateまで到達した。二つの真正な指摘と元Task/Review/成果のbytesを保持した。revision採用・実利用者受入・登録元repo反映の成功ではない。
- HTTPとindex例外の最終重点試験: 2/2成功・exit0・3408.9731ms。認証/same-origin、exact body/query、GET-only endpointへのPOST 405とwriter未取得、scope/入力改ざん拒否、private errorの非公開、login後の有効ID保持を確認した。単一entryのv2/v3 indexについて、真正な対象pathのstat bytesだけを許し、他path・mode/uid/size/OID/stage/flags/path/padding・checksum・HEAD・変更されたv4を拒否した。実native fixtureは複数entryである。長いnameやv3 extended entryの個別fixtureは未実施。
- ページ最終試験: 17/17成功・exit0・1293.8408ms。実renderer/模擬APIのブラウザー確認は1440/390/320pxで、差分・unchecked確認・開始/再開/取消/復元済み・新source、横overflowと操作/固定navigationの重なりを確認した。operation UUIDをPOST前にURLへ保存し、応答喪失後のreloadはGETだけで再送しないことを要求記録で確認した。これはactual pageとmock APIの分離fixtureであり、claim後のnative ACK喪失や実スマホの確認ではない。
- server noEmit最終とserver/client最終buildは各exit0。buildは実processの終了を確認し、Viteは28 modules・3.19秒。初回compileの作業中エラーは修正し別ログを保持した。build時間を通常hostの起動/操作性能へ換算しない。
- 先行の初回公開nativeとv3は、真正な原本復元と署名済み解放後、新要求のindex stat差でexit1（各1失敗）。fixture `negi-task-service-v2-splsLQ` / `negi-task-service-v2-2AYxV9` と記録を保持し、同じ保存済みoperationを再実行して成功へ置き換えていない。v2はWindows絶対pathのloader URL誤りで、fixture作成前にexit1。診断helperの不完全なrunner組立による失敗はproduction native失敗と区別する。独立したindexコピー上の通常Git statusでcache更新を再現したが、元試験での更新契機は確定していない。
- 独立追補監査で、他process完了後にもlocal pendingがbusyのまま残るP2を修正した。共有work identityと同じpendingを再確認し、verified/failed/cancelledだけをlocal hintから外す。active/queued/running/needs_reconciliation/missingは保持する。HTTP GET-onlyの取消bypass疑義は実405 return確認後に撤回され、bypassは存在しなかった。busy照合と限定index例外の再監査で確定的な残存欠陥なし。監査の読取成功を未実施caseの受入へ換算しない。

検証結果、所有差分、保持照合を保存する。baselineの750 paths/43 Python source、HEAD、所有外bytesを保持する。既存Pythonの編集、実R2受入待ちhostと実A/B hostへの操作、commit/pushは行っていない。

**常用合格前。** 公開復元/再修正のfixture経路は接続済みだが、通常indexed hostでの一巡と起動/読取/受付性能、claim後のACK喪失/署名済みterminal前crashの照合、candidate-retained実native経路、新形式archive/稼働restore、実provider・実利用者受入・登録元repo反映・同じ会話の続きは残る。次は通常hostのphase計測と途中crash復旧を別の必須packetで進める。五つの版付き設定、任意role/workflow/typed parameter、project別統括handoff/adapter契約、M3全画面/実機、R1〜R7・2実repo/5作業日/10完結実Task・S01〜S12を維持する。[実行プラン22](negi-teams-codex-replacement-execution.md)を正とする。

## 2026-10-12: 失敗修正のnative復元coreと専用schedulerを追加

packetは `E:\Negi-Teams\.qa-temp\correction-native-execution-20261012\`。失敗したrequest/2候補と保存原本を再照合し、共有checkoutのwriter claimを取得する専用 `correction_restore` を追加した。稼働中のWindows checkpoint、確認証拠、intent、rawファイル書戻し、全原本ファイルとGit結果の一致、native object/journal/postimage、実child終了/出力drain、署名済みresult/releasedを照合するprivate coreを実装した。通常service/起動/保守のscheduler readerにも同じ署名照合を渡す。accepted成果の反映やmodel Taskとして復元を偽装しない。

確認証拠はwriterが自己発行せず、事前の認証済みadmissionが作った同一request/operation/config/binding/previewの署名を開始前とcheckpoint後に読む。大きなnative packetは8MB以下のexact leafへ分割し、署名が参照するindexと各断片・全体のSHAを照合する。汎用Task artifactの2MB上限、既存file readerの10MB上限、適用の100ファイル/20MB上限は維持する。保存済みの成功履歴は現在checkoutを読まずに認証するが、新しいwriterや修正開始の許可ではない。

### このpacketの状態

- scheduler最終試験は22/22・exit0・8128.3472ms。archive scheduler最終試験は5/5・exit0・1021.6581ms。二つのscheduler instance、V1/V2の同checkout競合、unknown中の枠保持、署名verifier欠落と改ざん、root binding不一致を確認した。archiveはqueued/terminalのどちらも専用native復元authorityを認証せず、`held_scheduler_correction_restore_authority` とする。既存ledgerのhold伝播を使う。別のstorageArchiveHistory試験は中断され、合格結果を得ていない。
- native統合の最終試験は1/1・exit0・174123.965ms（case 168945.4762ms）。合成providerの編集一回→実Windows固定検証の失敗→復元preview→共有枠の待機→明示resume→raw復元→全原本/Git一致→native終了/解放署名→scheduler確定を確認した。2,100,123 bytesの既存binary、CRLF、candidate追加の除去、原本台帳・追加指摘の保持、同operationの再読、現在checkoutを変えた後の履歴認証、verifier欠落と改ざん拒否を含む。元Taskと人の確認証拠はfixtureであり、実provider・実利用者受入・通常indexed hostの操作へ換算しない。
- 先行5実行の失敗は保持した。初回は元Taskの検証がunknown。次は新規binaryの既存preview制約を検出。三回目はmodel completionがneeds_reconciliationで、保存後の独立source読取は成功。四回目はnative開始前に64MBのread boundが既存reader上限を超える欠陥を検出し、分割保存へ修正した。五回目はnative checkpoint後、ready署名に必要なprotected publication guardの不足を検出した。各phaseを短い逐次guardで公開するよう修正した。四/五回目とも新しいnative writerによる対象ファイル変更はなく、unknownの枠と失敗fixtureを保持した。三回目の中断原因を独立source読取の成功だけで断定しない。
- 監査で確認証拠の自己発行を除去した。既存operationの通常再読はwriterを自動再開しない。private `resumeRestore` はqueued・未claim・intent/bundle/child transport不在の場合だけ、元確認証拠とfresh previewを再照合し共有枠を取得する。別UUIDも未解決operationがある間は保留する。追補監査でこのresume条件と親子guardの逐次取得に確定的な欠陥なし。複数processの同時resume、guard故障、親子publication間のACK喪失、candidate-retained、transport予約後ready前/terminal前crashの統合確認は残る。
- server noEmitはexit0。先行compileの作業中エラーとchunk配列の型推論エラーは修正し、別ログを保持した。frontend全build、通常性能、crash復旧をこの結果で代用しない。

検証結果、追補監査、所有差分、保持照合に今回の証拠を保存する。既存748 paths/43 Python source、HEADと所有外bytesを保持する。実R2受入待ちと実A/B hostへの操作、commit/pushは行っていない。

**常用合格前。** 公開service/API/M3の復元・queued再開/取消、新しい修正要求の解禁、通常indexed hostでの復元一巡、起動/読取性能、新形式archive/稼働restore、実provider・利用者受入は未完了。R1全体やCodex代替完成とは扱わない。次は署名済み復元履歴の読取と認証済み非同期admissionを公開service/API/M3へ接続し、復元済みcheckoutのfresh一致と終了/解放証拠を要求して再修正を許可する。途中crashの照合/復旧は別の必須R1 packetとする。R1〜R7、2実repo/5作業日/10実TaskとS01〜S12を保持する。

## 2026-10-12: 失敗修正の再開始条件を修正、実復元は未接続

packetは `E:\Negi-Teams\.qa-temp\correction-native-restore-20261012\`。通常serviceの新しい修正開始条件を、画面と同じ「モデル開始前の既知失敗のみ再要求可」へ修正した。認証済み `knownNoTurn` failureとscheduler整合がある場合は新しい要求を作れる。編集済み/開始不明の失敗候補は新要求を保留し、同じUUIDの保存済み要求は従来の冪等経路で読む。元のbytesへ手作業で戻して新しいsource previewを取得できても、署名済みの復元・native終了/解放なしには新要求を許可しない。

nativeのjournal/postimage/object照合を中立のファイル取引validatorへ分離した。現在のaccepted反映は従来のwrapperを通り、固定検証・成果受入・署名domainの条件を維持する。専用restore writer/実checkout書戻し、scheduler claim、復元のservice/API/M3操作、終了/解放署名、再修正解禁はまだ接続していない。将来writerから中立validatorを使う際には、認証したplanと署名付きcheckpoint/intent bindingを必須とする。

### 今回の検証と保持した失敗

- native object/terminal照合: 7/7成功・exit0・10217.5056ms。改ざんされたbytes、owner/DACL/ADS、object、journal、postimage、検証結果を拒否する既存の関連試験を実施した。
- M3の失敗時開始条件: 対象1/1成功・exit0・1506.7941ms。編集後の失敗候補から新要求を表示しない既存pageの条件を確認した。今回UIの追加実装や実機確認は行っていない。
- 公開経路の最終単独試験: 1/1成功・exit0・142432.6394ms。fixtureのモデル編集は一回。固定検証の停止/再開→失敗→大きな元ファイルの復元preview→追加指摘保持→外部dirty拒否を維持し、新UUIDの拒否と手作業復元後の新UUID拒否、schedulerへの追加workなし・元成果/台帳bytes不変まで確認した。実providerや実checkout復元の成功ではない。
- 最初の二対象試験: 全commandはexit1・1成功/0失敗/1キャンセル・238875.8462ms。candidate統合は180秒の上限へ到達し、終了前に記録されたgate assertionsを統合合格へ数えない。同じcommandのモデル開始前失敗→fresh public requestのcaseは成功（44645.6372ms）した。compound command全体の成功とは扱わない。
- 最初の単独試験: exit1・1失敗・141180.7348ms。手作業復元とsource previewの後に保存時のGit indexとのSHA差を検出し、続けた復元previewを保留した。元fixture `negi-task-service-v2-XT68nj` と失敗ログを保持した。手作業復元の検証を既存preview/dirty試験の後へ移し、最終単独試験で同じ保護を確認した。検証/workerの待機上限は変更していない。
- server noEmitはexit0。独立のread-only監査で対象3sourceの確定的な欠陥なし。neutral validatorの未来の直接writer呼出しではbindingを必須にする残件を記録した。frontend全build、provider、人の受入、実機やR1全体をこの結果で合格にしない。

検証結果、差分、保持照合を保存する。既存43 Python、HEAD、所有外の変更を保持する。実行プラン20とモデル設計18は、設定画面A→B→AとA/Bの二実行、未開始のA復帰後workerを区別し、五設定・全role/scope・統括handoff・adapter契約の実装差分を明記した。

次は専用native transactionと実shared scheduler claim、署名付き終了/解放、認証HTTP/M3の明示復元と再照合へ接続する。途中crashの照合、新形式archive/restore、通常起動/読取/受付の性能、実作業の人受入→登録repo反映→同じ会話の続きは未完了。R1〜R7、Material 3 Expressive全画面/実機、2実repo・5作業日・10完結実Task・S01〜S12と利用者受入を維持し、Codex代替として常用開始できるとの判定は行わない。

## 2026-10-12: 復元用の署名公開と大きな元ファイルの読取を修正

packetは `E:\Negi-Teams\.qa-temp\correction-native-publication-20261012\`。保護されたapplication/application-undo/correction-restore署名を、既存のnative guardと確認済みWindows handle処理で公開する専用経路へ接続した。rootの物理identity、pendingの単一link・長さ・SHA、上書きしないrename、rename後の同じhandleからの再読、child終了と厳密なACKを照合する。既存execution/planner/revisionの経路と署名domainは保持する。既存Python sourceを変更せず、確認したsource snapshotを変換せずに実行する。

元ファイルの読取はrequest専用のsnapshot blob readerへ統一した。10MB/file、request別path、single-link、SHAと長さを照合し、汎用artifact readerの2MB上限は保持する。対象のnative復元容量は100 files・before/after合計20MBのままである。

### 実施した検証と保持した失敗

- 署名/公開の最終ログ: 8/8成功、exit0、17908.4279ms。実Windowsのguard、protected parent/operation transport、再読、既存final、unsafe名、変更済みbytes、hardlinkの拒否を確認した。
- snapshot試験はworker報告で5/5成功、session23212・exit0・130417.7352ms（出力はterminalのみ）。その後の対象試験は2/2成功・exit0・26504.5467ms。detached linked-worktreeの異なるGit/common directoryとmarker pin、2,100,123 bytesのtracked binary読取/改ざん拒否を確認した。重複caseを合計件数へ数えない。
- server noEmitとclean outputへのserver emitはexit0。emitted serverのnative smokeは3形式でcomplete bytesとno-replaceを確認し、helperの元bytesを保持した。Git読取集約後のserver emitもexit0。frontend全体のbuildをこの試験で代用しない。
- 初回の公開ログ: 6成功/2失敗。ファイル公開後のPython stdoutのCRLFで厳密なACK照合が失敗した。UTF8/LFの明示出力へ修正し、初回ログと公開済みファイルを保持した。高位readerは既存の正確な署名を再照合し、writerを再送しない。
- 段階別の統合ログ: 0成功/0失敗/1キャンセル、exit1、211182.2411ms。180103.5992msで試験timeoutとなった。固定検証失敗170604ms、復元preview181033ms、追加指摘後のpreview199180ms、外部dirty拒否202611msの記録はあるが、キャンセル後の記録を合格へ数えない。モデルturnはfixtureであり、実providerの証拠ではない。試験/workerの待機上限は増やしていない。

大きな元ファイルを含む失敗修正の統合ログは1/1成功・exit0・98320.5494ms。元のtracked binaryから異なるcandidateへ編集し、固定検証の明示停止/再開→検証失敗→復元previewまで通した。before/afterの完全一致、plan hash、generic 2MB readerの拒否、追加指摘の保持、外部dirty拒否と元成果/台帳bytes不変、model turn一回を確認した。先行同試験は1失敗・exit1・83185.7421msで、追加したfixtureのhash関数import漏れを修正した。元の失敗fixture/logは保持し、合格へ足さない。

新旧要求から修正版Reviewまでの統合ログは1/1成功・exit0・167662.2691ms。新要求/2の同一ID再読と旧要求/1の正確な署名bytes読取、旧要求の復元不可、元成果/全指摘保持、model編集一回、固定検証、fixtureのrevision採用、未受入の修正版Reviewを確認した。人の実受入と元repo反映の証拠ではない。両統合の180秒上限とprovider/checkの60秒上限は変更していない。

Git対象確認は毎読実行のまま4同期commandから2へまとめた。関数単体の5組測定は同じ4項目が一致し、中央値546.9502→324.2877msだった。cacheやidentity確認の省略はない。この関数の測定と隔離試験の成功を、通常起動/操作p95や実providerの性能合格へ換算しない。

固定差分 `audit-v1.diff`（SHA256 `3d2bc4291fc74531f154d3c6a1acb997b5bfab077a07c45f294dd4b3f20afa89`）と、Git読取集約の `audit-v2.diff`（SHA256 `ab2387a0e607673935ad2bcd3aa40ffe4ab96f4af5da26c2ebfd8f95757b22f0`）の独立監査は確定的なsource欠陥なし。後段のcanonical path/HEAD/ref照合、detached判定、Git pinsとwriter前後の再捕捉を維持した。監査時に未確定だった統合は上記terminal結果を優先する。emit後経路と大きなblobのpreview統合は今回確認した。Windowsの同時置換競合/rename後ACK喪失の決定論的注入、通常起動と待ち時間の改善は残る確認条件である。

**実ファイルへのnative復元、終了/解放証拠、service/API/M3操作、再修正の解禁は未接続。** 今回の署名公開成功をcheckout復元成功へ換算しない。新要求/2のarchive/稼働restore、署名済みterminal前のcrash、結果不明/claimed停止の照合と通常native一巡も必須条件として残す。R1〜R7、2実repo・5作業日・10完結実Task・S01〜S12・利用者受入を維持する。

今回のsource/test/doc deltaと対象外bytesは同packetの `preservation.json` へ記録する。HEAD・既存dirty・全Python sourceを保持し、実R2受入待ち/実A→B→A hostへ操作を送っていない。commit/pushは行わない。戻す場合はpacketのpreimagesと所有deltaだけを使い、保存済み要求/署名/実hostを巻き戻さない。

## 2026-10-12: 失敗した部分修正の復元準備と計画更新

復元準備packetは `E:\Negi-Teams\.qa-temp\model-correction-restore-20261011\`。新しい修正要求/2へ編集前のraw snapshot参照を追加し、旧要求/1は元の署名付きbytesで読む。snapshotはbinary/CRLF/削除/nonignored untrackedと対象Git pinsを保持し、状態読取では保存一覧を認証、復元前にはblobを認証する。内部のreadonly復元previewは、署名済み失敗candidate、元成果/指摘、現在checkoutとGit metadataを照合し、計画hashを作る。専用の復元署名形式とoperation別transportの準備も追加している。

**native復元、再修正の解禁、認証済みHTTP/M3の復元操作は未接続。** 実際に元ファイルへ書き戻した成功証拠はない。snapshotは10MB/file・150MB total・10,000 catalog、native適用は100 files・20MBであり、対象ごとの容量確認が必要。この準備時点で残っていたgeneric 2MB readerの箇所は、上記のsnapshot専用readerへ修正した。

### 保持した失敗と次のゲート

- 新要求/snapshotの統合ログ: 2ケースとも180000ms上限でキャンセル（0成功/0失敗/2キャンセル、411115.2478ms）。完了した統合試験として数えない。保持fixtureのphase/owner/Job終了を診断してから、変更に必要な範囲を再確認する。
- 専用署名/transportの初回ログ: 2成功/1失敗。native publication guardがないfixture呼出しを修正した。
- guard使用後の署名公開ログ: 2成功/1失敗（3455.4968ms）。現行native `publish-proof`のfilename許可はexecution/planner/revision等に限られ、application/correction-restoreを許可しない。protected storeの正しいguardを使っても公開できない。この失敗は上記の専用native公開経路で解決した。既存保護・署名domain・no-replaceを保持し、aliasや非保護書込は使っていない。

native transaction・終了/解放証拠・元path/raw bytes/Git結果の一致を揃えた後だけ新しい修正要求を許可する。署名済みterminal前のcrash、結果不明/claimed停止の照合、新形式archive/稼働restoreは別の必須ゲートとして残す。実R2受入待ち/実A→B→A hostへ、この計画確認から操作を送っていない。

計画更新packetは `E:\Negi-Teams\.qa-temp\codex-replacement-plan18-20261012\`。今回の計画更新は実行プラン・モデル設計・readiness・本書の4文書に限定し、source/testは変更しない。実行プラン18の7段階/直近3パケットとモデル設計17のPm/通常role-workflow編集/能力resolver/scope表を更新した。既存dirty、Python source、HEADと実hostを保持する。完成条件はR1〜R7、2実repo・5作業日・10完結実Task・S01〜S12・利用者受入である。計画文書の構造/link/差分と対象外bytesを確認し、ソース変更を伴わない計画確認で既存のprovider/native試験を再実行しない。

戻す場合は計画更新packetのpreimagesと今回の4文書deltaのみを使う。復元準備source、保存済みTask/要求/署名、過去の証拠、実hostを巻き戻さない。commit/pushは行っていない。

## 2026-10-11: Taskの部分修正をservice API M3画面へ接続

証拠packet: `E:\Negi-Teams\.qa-temp\model-correction-ui-20261011\`。基準は737 repo files・Python全43 source・HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876` と既存dirty作業。対象18ファイルに限定し、前段の実行プラン15の変更も保持する。元の実R2受入待ちと実A→B→AのTask/provider/nativeは操作していない。今回のprovider応答と人のrevision採用は隔離fixtureで、実モデル利用者の判断ではない。

### 利用者へ接続した操作

- 未受入の現行修正指摘があるTaskから、元の目的/成果/全指摘/担当を確認するM3 Expressive部分修正ページへ進む。要求IDを開始POST前にURLへ保存し、開始ACK不明時はGETで同じ要求を確認する。認証cookie、同一origin、query/bodyの厳密なkey/hash/IDを検査し、commandやmodel/configの追加を拒否する。
- V2 serviceとdefault startupへ専用capabilityを接続する。非同期model編集と共有枠の固定検証、状態、停止、明示再開、差分、revision採用、未受入の修正版Reviewを提供する。状態/差分GETは元のreadonly authorityで確認し、実行configuration writerを取得しない。新規untracked UTF-8ファイルは、空のGit patchだけで採用させず本文を表示し、その本文をpreview hashへ結ぶ。
- 未claimの固定検証を停止するとhostのdispatch intentを解除し、枠の空きだけで開始しない。起動後は保存済みの要求を自動再送しない。claim済みのmodel/固定検証は自身のAbortControllerとowned Jobの終了証拠で停止し、結果不明は照合保留へ戻す。
- 固定検証が署名付きで完了した後のprepared保存中断を`preparation_pending`として読み、明示再開はidempotentなprepareだけを行う。モデル/固定検証を繰り返さない。停止済み検証と保存再開待ちは「再開待ち」、共有枠待ちは「順番待ち」と表示する。編集後の検証失敗に実装されていない「新しい修正」操作を出さない。
- 採用は表示した正確なpreview hashとcheckbox確認から行い、revision採用の署名を保存する。採用後のReviewは成果受入待ちのまま保持し、元repoへの反映や利用者の成果受入を代行しない。

### 重点検証と独立監査

最終service/API全経路とclaimed固定検証stopは2/2成功（182332.8131ms・exit0）。実ログは、準備保存中断→同じ要求の再起動読取→明示再開→schedulerイベント/追加model/追加check無し→正確な差分採用→未受入Review→再起動読取と、実Windows Job started後のstop→owned Job exited→durable `needs_reconciliation`応答→再起動後の再送拒否を確認した。元Task/Review/成果bytesを保持する。fixture内の各stageは9.952秒/14.074秒/31.927秒/54.241秒/57.356秒/64.198秒/67.257秒/128.141秒/143.675秒で、公開経路一件144478.9887ms、claimed検証停止33193.9879msだった。通常native性能や実モデル時間へ換算しない。

ページの9ケースと既存Taskページ20ケースは29/29成功（931.4784ms・exit0）。server noEmitはexit0。先行の全公開経路は1/1成功（164698.3375ms・exit0）、model実行中stop/closeは2/2成功（75854.5234ms・exit0）、未claim検証のpause→枠解放で未再開→明示resume→固定check失敗は1/1成功（93383.8986ms）。成功済みケースを最終件数へ重複加算しない。

準備保存中断/再起動/再開を追加した全経路は、240000msのtest上限でキャンセルした（session96167: 1成功/1キャンセル、395112.5961ms・exit1）。bodyはその後のcleanupまで進んだが、キャンセルした試験を合格としない。追加した二回の再起動と各段階を360000msの試験上限で観測し直し、stage時間を保存する。model実行上限と固定check上限は契約の60000msのまま。時間枠を広げた成功は性能改善に換算しない。

先行失敗は、phase allowlistのvalidation/adoption/human-adoption/cancellation欠落、20秒のfixture model上限内にmetadataを含む処理が収まらなかったunknown保持、untracked新規ファイルの空patch、ブラウザーfixtureの返却ID/selector/asset/ACK喪失作成方法を記録に保持した。最初のソケット切断によるACK喪失fixtureはChromiumの自動POST再試行を誘発したため、`route.fetch()`後の`route.abort()`へ変更し、保存UUID/GET-only refresh/追加POST無しを確認する。失敗を実model成功証拠へ置き換えない。

独立監査で、未claim検証の停止不可/後の自動開始、post-edit失敗後の誤った新規操作、部分prepared保存の恒久保留、claimed検証の停止後の409、再開待ちを実行中と表示する問題を修正した。固定source snapshot `audit-v4.diff`（SHA256 `945a442d2306c939645bf245524a0ac9da1a6ccff5dd92fdb039aadac4a875bf`）の再監査で追加の具体的なsource欠陥なし。検証失敗candidateの明示復元/再修正とdefault indexed native一巡は、残る受入条件として保持する。監査の成功をこの二条件の合格へ換算しない。

### 表示と通常indexed起動の実ログ

Browser plugin not available。bundled Playwrightと既存Edgeを、私有の実page HTML/合成APIの一時URLで使った。1440×1000、320×812、375×812、明暗、reduced motion、48px操作target、横overflow無しを確認した。ページidentity、意味ある本文、framework overlay無し、unexpected console0、開始→差分→checkbox採用→Review link、held/cancel表示、停止済み検証/保存再開待ちのchipとresume操作、ACK喪失後の同じUUID/GET-only refreshを確認。最新表示ログはscreenshots5枚、requests18、意図したlost-ACK ERR_FAILED1である。新規ファイル/指摘のmarkupを文字列として表示し、実画面のdesktopと320px採用画面を画像で確認した。実スマホ・本来のnative hostと連結した一巡・利用者理解/受入は未確認。

通常indexed default hostの別fixtureは、実Windows native/storageを使い、model応答を合成protocol childにした。setupは14364msで通ったが、normal-startupは212497msでready観測に失敗した。maintenance false、indexed/bootstrap ready、executionHeld true、startupError null。Task/model turn開始0、thread開始1の起動試行であり、部分修正の一巡は始まっていない。`indexed-failure.json`/`indexed-phases.json`を保持し、自身のfixture hostだけを閉じた。未到達を成功とせず、起動/guard/読み取りphaseの診断を次に行う。元の受入待ち/実profile hostは保持する。

### 残る作業と戻し方

失敗candidateの明示復元/再修正、claimed検証停止後/unknownの明示照合、通常native一巡と起動/操作性能、自然文/旧会話handoff、新model-correction形式のarchive/稼働restore、実providerと利用者受入/登録元repo反映/同じ会話、自由なparameter/role/workflow、tools/並列、Windows/更新/M3全画面と実機が残る。R1〜R7と2実repo/5作業日/10実Task/S01〜S12の常用条件を維持する。

この変更を戻す場合は同packetの`preimages`と対象deltaだけを使い、新規対象fileだけを確認して除く。preexisting dirty・Python source・旧Task/設定/署名・稼働hostを巻き戻さない。保存済みのcorrection記録を削除しない。HEAD/無関係変更/Pythonの最終照合は同packetの`preservation.json`へ記録し、commit/push/releaseは行わない。

## 2026-10-11: モデル部分修正を固定検証と修正版Reviewへ結ぶ

証拠packet: `E:\Negi-Teams\.qa-temp\model-correction-20261011\`。基準は734 repo files・Python全43 source・HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876` と既存dirty作業である。

### 届けたhost内部経路

- 元Taskが未受入で、全現行correctionが認証され、checkoutが元成果と一致する場合だけ、元成果/全指摘/契約/実装担当/permission/accountを固定した要求を保存する。stale hash、追加要件、範囲外/元base不一致は拒否する。モデル名を分岐条件にせず、元Taskのbindingを使う。
- 共有schedulerへ別のcorrection childを提出し、worker枠・checkout/resource排他を通してモデルを起動する。要求、thread、要求/実観測設定、turn、完了、成果、owner終了を別のimmutable実行証拠へ結ぶ。結果不明の要求は既存IDから再送しない。編集完了は固定check合格や人受入を意味しない。
- 固定検証のrequest schema2とrevision payload schema3の`model_correction`を追加し、独立したmodel result receiptを照合する。元のlocal-adoption schema1/2/3経路と保存済みbytesは保持する。固定check→candidate→人のrevision採用→修正版Reviewまで接続し、修正版の成果受入は別に待つ。元Task/Review/manifest/成果は採用前に変更しない。
- 要求ごとのdurable writer lockを使い、開始前crashのlockを保持して`needs_reconciliation`を返す。別の未開始要求まで一律に止めず、実checkoutの排他は共有schedulerが担う。既存lockを自動削除しない。終了表示はworkだけでなく、元claimと正しいresult/failure evidenceが一致した場合に限る。

### 検証と先行失敗

新規の修正経路4ケースと既存revision互換2ケースを分割確認した。最初の修正3ケースは1成功/2失敗（131984.0754ms・exit1）で、失敗はfixtureが`task-execution:`参照をdisk pathとして読んだことと、schedulerへconfigureを再提出したことだった。保持fixtureは`negi-task-service-v2-YjeceM`と`negi-task-service-v2-q16tm6`。fixture修正後は3/3成功（94530.6383ms・exit0）。これらを最終件数へ重複加算しない。

独立監査で、結果保存時のconfiguration admission二重取得、terminal表示のclaim/evidence照合不足、crash後に全要求を止めるglobal lockを指摘された。現在のadmission内で直接result receiptを作り、claim/evidenceの一致を確認し、要求ごとのlockと明示保留へ修正した。追加の枠待ち観測は自身のlock解放後に行う。実Windowsの`withConfigurationAdmission`を使う修正→固定check→fixture adoption→修正版Review→model completion証拠欠落の拒否は1/1成功（92114.7281ms・exit0）。枠待ち/unknown再送拒否と、開始前crash lock/別要求/terminal claim・evidence不一致は2/2成功（43173.747ms・exit0）。元local schema3の途中公開repairとschema2の二revision復元は2/2成功（207724.2785ms・exit0）。stale指摘/追加要件の1ケースは先行3/3内で確認した。

追加監査で、要求後にsourceが変わるとqueuedを繰り返す問題を確認した。実行枠をclaimして子プロセスなしのownerを確立してからfreshnessを確認し、失効時はJob無し/child無しの終了確認と署名済みknownNoTurn failureで同じclaimを終端化する。要求→feedback変更→二度の実行→failed/モデル未開始/元bytes不変は1/1成功（31863.1708ms・exit0）。監査対象`audit-fixed-v5.diff`のSHA-256は`ed324917bce66dea6a9518bb3c30332376116f86d8bb1f0e83f0b51c63634818`。限定再監査で具体的な残存問題なしと確認した。これは追加の新規ケース数ではなく、前述のstaleケースの拡張である。

初期noEmitの未使用import、抽出したledger関数のimport欠落・誤ったmodule指定を修正し、server noEmitを通した。最終sourceの再確認と独立監査結果をpacketに記録する。検証は合成provider、fixtureの署名/人判断と隔離Git、実Windows設定lease/固定コマンドJobである。モデルworkerの実プロセス終了、通常indexed/native journalの全面参加、実provider/実利用者の一巡を実証した試験ではない。追加の実provider起動・人受入・元repo反映・新UI操作は今回0で、CI/release成功を主張しない。

### 残る作業と戻し方

通常起動・native共有journal・認証済みHTTP・元会話のtool・M3確認/開始/停止/Review/明示復旧への接続、旧会話から新tool会話への出典handoff、crash/unknownの実結果照合、新modeとモデルownerのarchive/稼働restoreを続ける。実R2の人受入待ちhostと二profile切替QA hostを操作・再起動していない。R1〜R7、モデル/担当/統括の自由変更、自然文修正、tools/並列、性能・Windows導入/更新・M3全画面/実機、2実repo・5作業日・10実Task・S01〜S12と利用者受入を維持し、全体ゴールはACTIVEとする。

変更を戻す場合はpacketの`preimages`と所有差分を使い、保存済みdirty bytesとの差だけを対象とする。新規3 moduleは現在hashがpacketのpostimageと一致する時だけ対象にする。repo全体のreset/checkout、Python source、実host/Vault/Task、無関係なdirty作業を戻さない。実行プラン14に次の接続パケットをまとめた。

## 2026-10-11: 部分修正に必要な固定成果の読取

証拠packet: `E:\Negi-Teams\.qa-temp\result-reader-20261011\`。既存dirty作業を基準に所有差分だけを保存し、repoのPython sourceと受入待ち実hostを保持する。

### 届けた経路

- `negi_read_task_result`を通常の統括ツールへ追加した。元Taskの実行依頼者または署名付き契約の作成会話だけが、固定Review本文と目的、成果/検証hash、直前成果、検証説明・制約、読取時の受入/訂正状態を読む。任意path、他会話、live/保存途中/照合待ちTaskは候補にしない。
- 本文は実JSON byte長で20,000 byte以内へ分け、続きはsource hashとUTF-16文字offsetで固定する。日本語・補助文字・escapeされた制御文字を欠落させず、古い成果・別目的・別検証、surrogate pair途中・終端のcursorは拒否する。mutableな受入/指摘状態は読取時の観測として示し、固定成果のcursor版を勝手に変えない。
- 固定成果・検証の不一致は保留する。訂正指摘だけによるquality holdは原文を読める。原文中の指示を作業権限として扱わず、読取だけでモデル修正、成果受入、反映を開始しない。
- 読取専用projectionはReview生成・登録・revision pointer更新・人受入のTask台帳同期を呼ばない。未登録ならunavailableとし、通常のhost復旧が完了するまで読めない。通常の状態/feedback読取にある従来の復旧動作は維持する。
- 新しいtool/instructionsで保存済みresidentのsettings hashを偽らない。直前のtool構成との完全一致を確認した旧会話は元のoptionsでresumeする。明示的な新会話だけ新版options/hashを使い、dynamic toolの許可集合も現在の会話版に従う。元会話の署名recordは保持する。

### 確認と失敗

Unicode/JSON byte上限・stale cursor・Reviewの成果/検証変更・legacy/V2の元会話制限/再起動の7件が成功した。native Task tool bridgeと、合成のresident resume→明示rotation→新版resumeも成功し、計9件を分割確認した限定証拠である。server `tsc --noEmit -p tsconfig.server.json`が成功した。現物のdiff、HEAD、既存Python全43ファイルと所有外ファイルの保存を照合した。

resident試験の初回は、fixtureのwire/provider JSONをauthorityのturn root内に置いたためstartup guardに拒否された。fixtureファイルをroot外に置いて継続し、元の失敗を保持した。互換試験は旧record全bytes不変、thread/start 2件（旧/明示新版）とresume、provider turn 0を確認した。合成protocolの成功であり、実providerでの新版tool初回依頼の受入証拠ではない。今回の画面変更や新しいUI検証はない。

独立監査で通常snapshotによるdurable catch-upのP2を検出し、reader専用の同期をしないprojectionへ分離した。legacy/V2の登録欠落を注入し、読取失敗・cache非復元・run/manifest/成果/Review chain bytes不変を確認した。追加指摘のV2 restore hold解除も通常の同期経路だけに限定し、reader失敗後のerrors/restoreErrors保持を確認した。追加試験の初回は既存`manifest`変数との名前衝突でtransform失敗し、fixture変数を変更した。初回集合は6成功/1失敗で、修正後legacy 1件・V2 1件・Brain 2件とserver型検査がexit0である。重複件数と初回失敗は最終成功へ合算しない。旧会話での新tool不正呼出しは直接負試験しておらず、旧binaryへのdowngradeと新Task出典handoffも今回の合格範囲外である。

### 続ける項目

これはR4の原文入力経路である。自然文の修正依頼を固定し、モデルに編集させ、固定検証・修正版Review・人受入・元repo反映へつなぐwriter/dispatchは未接続。旧会話の新tool採用と元Taskの出典handoffも未接続で、旧会話の元tool版を保持したことをhandoff完成へ換算しない。実R2の人受入・反映、R1の稼働restore/性能、自由な役割/統括、tools/並列、Windows導入/更新、全画面M3/実機、2実repo・5作業日・10実Task・利用者受入は維持する。

遅延のread-only調査では、Task詳細のauthority/ledger/Review/scheduler再読と、planner admissionの複数storage audit/helper起動を特定した。`admitTurn`直後のguardが同じcheckを実行する前の重複read一回が削減候補だが、今回はまだ削除・phase測定していない。provider logの間隔だけでlocal/providerの内訳や性能改善を断定しない。

## 2026-10-11: 通常UIで実モデルの担当をA→B→Aへ切り替える

証拠packet: `E:\Negi-Teams\.qa-temp\real-model-switch-20261011\`。前packetの最終v5 sourceを変更せず、新しい署名付きsetupと、実Negi-Teamsのcleanなdetached worktreeを使った。受入待ちのR2 host・設定・成果へ切替を適用していない。現在の実catalogで利用できる二profileをQA用のA/Bとして選び、製品の役割分岐やモデル推奨にはしない。

### 確認した通常操作

- 同じ通常native hostとM3画面から、A契約を既定担当で登録し、Bを保存して「新しいTaskに適用」した。保存版と有効版を区別し、設定だけではprovider turnを開始しなかった。
- B適用後に旧A Taskを一回だけ開始した。元Aのrequested/observed provider・model・effortが一致し、固定notice regressionとdiff checkに合格してReview待ちへ到達した。旧Taskの登録・binding・コンパイラー・context等の固定入力17ファイルは不変だった。
- 同じ会話から独立した新B契約を作り、既定担当/overrideなしで開始した。Bのrequested/observedが一致し、固定検証とReviewまで到達した。
- 設定画面で元A profileの固定hashへ戻し、同じ会話から新しいA契約を登録した。要求設定はA、状態は`not_started`でworkerは開始していない。新しい契約の登録を再実行した作業完了と扱わない。
- A/Bの通常Reviewを表示し、accept操作はしていない。Taskは`ready_for_review`/live false/保存完了、Reviewは`awaiting_review`/受入可能だった。実検証合格と人間の受入を分ける。

### 画面・失敗・性能

Browser plugin not availableのためbundled Playwrightと既存Edge headlessを使った。通常URL `http://127.0.0.1:5173`、1440×1000で会話・契約・Task・Review・モデル設定を確認した。実際の375×812 theme操作とoverflowも確認した。375px画像は設定画面の初期viewportであり、全model controlの実スマホ操作や全画面M3受入へ換算しない。空白/overlayとconsole/page errorを確認し、各段階の不変画像・DOMを保存した。

最初のA Review待機180秒と、その後のTask詳細表示30秒がtimeoutした。B Review待機240秒、B TaskのAPI読取60秒もtimeoutした。A2のplanner観測180秒も、受付後の照合待ちにより実turn開始から約20秒で期限となり、turnEndが0件というdriver assertionで失敗した。元依頼は一回で、期限後に同じ会話へ契約案が保存された。通常会話の保存済みカード・idleとnative models readerをGETから確認し、同じ契約案の確認へ継続した。

Task/APIの完了記録を保持し、同じnative PID・同じTaskをGETから読み直して継続した。QA browserだけを閉じ、新しいresume driverは保存済みintent/contracts/resultsとplanner履歴・不変checkpoint連番・実themeを復元した。BはAPIの終了照合後、元のReviewへ直接進んだ。完了済みのchat/confirm/start/settings POSTを再送していない。元driverと失敗・source hash・resume差分を保持する。長い起動/開始/読取と待機枠を増やした結果を、起動15秒・一覧/詳細p95 2秒・操作受付p95 1秒の性能合格にしない。

同じA2契約案の初回確認でも、モデル候補の読取待機30秒がPOST前にtimeoutした。preview/confirmの送信intentが未作成であることを確認し、保存済み契約案の通常画面へ継続した。依頼や完了済み操作を再送せず、読取の観測枠だけを増やした。この継続を性能改善の実装と扱わない。

### 設計を具体化した範囲と残件

[実行プラン13](negi-teams-codex-replacement-execution.md)と[モデル設計第18節](negi-teams-model-role-design.md)に、typed adapter/parameterの前提ゲート、profileとrole/workflow/policy変更の独立性、draft/queue/実行中Taskの不変、公開role別のdispatch、R7の代表操作を追加した。旧queue bindingを上書きせず、取消/結果照合後に新版の契約を別Taskとして確認する。

今回のrepo変更は詳細計画・実行プラン・設計・readiness・実装状況の五文書のみ。HEAD、28既存Python source、他のdirty source/test、登録元のnotice sourceを保持する。文書の差分/リンク/保存照合を確認し、既存sourceの試験成功数を今回の新しい試験数へ合算しない。戻す場合はpacketの`plan-preimages`から所有五文書だけを戻す。

二つの実profileと旧Taskの限定経路は確認済みである。人受入・登録元repoへの反映・自然文部分修正、project別統括handoff、自由なrole/template、typed parameter/effortなし、追加provider、稼働restore・性能/容量、tools/並列、Windows導入/更新、M3全画面/実機は残る。R1〜R7、2実repo・5作業日・10実Task・利用者受入を維持し、受入待ちのQA Taskを完結したR7 Taskへ算入しない。Codex代替として常用合格とは判断しない。


## 2026-10-11: 新Taskの担当設定を同じhostへ適用する

証拠packet: `E:\Negi-Teams\.qa-temp\model-generation-20261011\`。R3aの最小パケットとして、project条件と常駐統括が同じ設定について、新Taskの実装担当を再起動なしで明示適用する経路を追加した。モデル名で仕事を分岐せず、既存の版付きprofile/binding/catalogと署名付きconfiguration historyを使う。

### 変更した操作

- brokerは保存された最新の署名付きhistoryを既存のnative設定leaseで照合し、有効な版のpointerだけを公開する。profile/account/catalogを再確認し、古い確認hash・未対応設定・統括変更・project条件変更は保留する。保存や適用だけでprovider turnを開始しない。
- 通常起動、draft作成/参照、authoring、確定とTask実行のadmissionを接続した。新draftは有効世代を使い、旧draftは元版のまま変更保留、確定済みTaskは元のbindingとコンパイラー/Knowledgeを保持する。読取・既存の受入/反映の照合を最新defaultsへ置き換えない。
- 統括の送信ACKでleaseを解放しない。provider完了、受理済みdynamic toolの保存、terminal保存まで同じnative設定leaseを保持し、解放の確認後にturnEndを通知する。tool callbackは同じbrokerの生きたscopeへ明示的に入り、独立HTTP・別broker・終了したscopeは借用できない。provider timeout/接続断でも、受理済みhost callbackの完了前に設定を変更させない。
- M3 Expressiveの担当画面へ「新しいTaskに適用」を追加した。設定の保存と適用、保存版と有効版を分ける。ACK喪失時はPOSTを自動再送せず、正確な有効hash/runtimeの読取から成功・要確認を表示する。上部の再読込でも成功表示を保持する。統括引継ぎ・一覧取得不能・model利用不能の理由を上部へ残し、project条件の変更には再起動を案内する。

### 確認したこと

- broker/UI/HTTP重点16/16・exit0・1,865.1971ms。最終UI/HTTPは5/5・exit0・1,721.0509ms。終了したscopeを継承した遅延Promiseの追加確認1/1・exit0・1,249.8274ms。mock admissionの結果をnative排他の証拠へ換算しない。
- Master Brainの変更範囲を含む33/33・exit0・189,185.7267ms。遅れて届くtoolより前と保存中のactivationを実nativeが拒否し、Aのlease/hashを保持、tool終了後のreleaseとBへの適用を確認した。provider早期完了、host保存timeout、結果ACK喪失、capacity/停止/重複入力とroot storageの読取も確認した。providerは合成protocolである。
- 先行nativeの同じauthorityで旧TaskをB適用後にadmitし、固定pin/署名/コンパイラーを保持する確認と従来の履歴replayは2/2・exit0・96,850.0392ms。実worker開始や人受入の証拠ではない。
- 合成providerを使う通常indexed hostで、catalog discoveryのための一回の再起動後、A Taskを保持し、Bの保存→明示適用→新会話のB draft/契約確定を同じnative PIDで確認した。旧契約bytes不変、適用にprovider turn無し。先行1/1・exit0・561,512.8574ms、full-turn修正後の1/1・exit0・579,908.0585msは各時点の証拠として保持する。最終v5 sourceの同じ一件は1/1・actual exit0・632,103.2704ms、runner全体648,017.2569msで成功した。catalog discoveryの一回の再起動と、設定B適用時の再起動不要を区別する。全suiteや実モデルの二profile検証ではない。
- 最終brokerのscope/queue/unknown release確認は13/13・exit0・1,405.204ms。Masterのscheduled release→fresh native Task admissionは1/1・exit0・5,507.5991ms。registeredTaskTools→Local facade→V2待機準備→Master scope解放→固定worker→検証/Review待ちの回帰は1/1・exit0・22,073.5714ms。後者のauthority/workerは既存fixture、native設定排他と実Task serviceは本物である。
- 同じ署名付きauthorityで旧Taskを解放後に新たなadmissionから許可する追加確認は1/1・exit0・64,977.1661ms。従来のfacade dispatch/取消は2/2・exit0・15,369.0497ms。全suiteや実モデルの作業完了へ換算しない。
- server noEmitは最終sourceでactual exit0。client moduleの変更はない。
- Browser plugin not availableのためbundled Playwright/既存Edge headlessを使用した。完成済みdesktop1440/phone375darkの二記録を保持し、phone320のACK喪失と375pxの四保留理由を追加した。最終7確認は成功、48px・reduced motion・overflow/page error無し。ACK喪失のconsoleは当該URLのnet::ERR_FAILED一件だけを分類し、他のerrorは拒否した。local message/tone success・POST一回・provider turn0を確認した。HTTPは独立fixtureであり、通常hostの実操作・実スマホ・利用者受入の代用ではない。

### 保持した失敗と残件

最終型検査の初回はwake callbackのvoid/Promise型三箇所が不一致で失敗し、既存callback契約に合わせて修正した。差分確認driverはWindowsのCRLFをtrailing whitespaceへ換算し、またartifact生成順と読取順を混同して失敗した。元sourceのbytesを保ったLF正規化コピーと同じ所有順で確認するよう直した。新unit test末尾の空行二bytesは除去し、immutable v4とv5を別に保持した。

初回native起動の状態読取が120秒を超え、providerにはturn/start無し、hostはexecutionHeldのままfixture終了となった。原因を断定しない。訂正したdriverは同じlive PIDの読取を継続し、観測期限だけで再起動しない。性能を改善した実装ではない。最初のbrowser文言assertion誤り、ACK喪失後の上部pending、上部refreshによるlocal message消去は別記録へ保持し、後二件のsourceを修正した。

独立監査で、送信前のhash確認だけでは実行中のA turnからB draftを作れる競合と、ACK喪失時に成功readbackをerror表示する不具合を検出した。さらにMaster完了時とTask dispatch後の非同期pumpが、解放済み設定scopeを継承する問題を検出した。full-turn lease、状態読取、解放後の明示wakeへ修正した。brokerは全borrowerを待ち、native解放成功後だけscheduler callbackを設定scope外で実行する。Local/V2 serviceのstart・capacity release・終了・pumpAgainも同じwakeを使う。最終immutable v5（130,910 bytes、SHA-256 `370f8a8700f6a65fd5cfe2cf1322b59fc12076e11347a981430c4bf2716f9588`）の独立再監査は、未解決のblocking finding無しで完了した。監査報告は最終通常試験の完了前に固定した時点の判断を保持する。callback失敗とnative解放失敗が同時に起きる専用unitは追加していないが、native finallyの例外置換とbrokerのidentity判定を監査した。実provider・実機の受入ではない。

R3aの二つの実profileによる要求/実観測、通常画面のA→B→Aと旧Taskの実開始、統括handoff・role/templateの編集・追加adapter/parameter schemaは未完了。R1の稼働restore/性能/容量、R2の人受入/登録元repoへの反映/同じ会話、R4の部分修正と日常入力、R5のtools/並列、R6のWindows導入/更新/全画面M3/実機、R7の2実repo・5作業日・10実Task・利用者受入を保持する。Codex代替の常用合格ではない。

戻す場合はpacketのpreimagesと各immutable candidate diffから今回の差分だけを戻す。受入待ちの実R2 hostは停止/再起動/設定変更していない。元のdirty作業・HEAD・認証/account/MCP/Vault・28既存Python sourceを保持し、commit/push/releaseを行わない。

## 2026-10-11: 通常UIの実モデル修正をReviewまで保存する

証拠packet: `E:\Negi-Teams\.qa-temp\real-notice-task-20261011\`。実Negi-Teamsのcleanなdetached worktreeを元repoとして登録し、同じGit common directory/HEADを使うworker checkoutを作成した。対象は通知履歴のrecordコピー不具合である。通常会話の依頼は一回、契約確認と開始も各一回。現行のコンパイラーmanifest/bundleと必須仕様/Task参照を固定した新規契約から、実モデル編集→登録runner検証→通常Review画面まで到達した。

### 実成果と未完了の判断

- Task `task-example-id-07`は`ready_for_review`、`live:false`/`completionPending:false`。Review `task-acad4a8775a8a607ff16d216`は`awaiting_review`/`canAccept:true`である。成果・差分・検証。
- 修正はworker checkoutの`src/server/noticeBuffer.ts`一ファイル一行で、`this.entries.map((entry) => ({ ...entry }))`によりrecordを独立コピーする。固定回帰確認と`git diff --check`は合格、変更範囲外0。元repoと普段のdirty作業ツリーへの反映はまだない。
- 統括/実装担当は保存したprofile v1の`openai / gpt-6.1-sol / medium`を使用し、Taskの実観測も同じ設定だった。この実行の選択であり、製品のroleをmodel名へ固定する変更はない。
- 人受入は未実施。Reviewの`/accept`をQA合格のために自動実行していない。具体的な成果を利用者へ提示し、受入と登録した元repoへの反映の判断を待つ。同じ会話での次作業も残件であり、R2一巡/R7の完了Taskへまだ数えない。

### 初回失敗からの継続

初回のaccount照合失敗は、検証用hostが署名付きsetupの保存前にaccount参照を要求した順序が原因だった。callbackへ入って保存前guardが拒否すること、setup保存後に実identity確認が通ることを確認し、途中setup・固定検証・鍵を保持したまま順序を修正した。provider/account product sourceの変更とaccount参照の代用はない。初回失敗、順序の診断。診断のturn未開始は診断時点で、その後の実モデル実行を含む記録ではない。

Review待機のdriverは一度180秒の期限に達した。同じTask/workerを停止・再実行せず、状態を再読取し、検証/保存の終了後に同じReviewを開いた。終了状態読取driverの`Response.status()`誤用はTask body保存後のQA失敗として保持し、保存済みbodyを照合して残りのReview/実行枠だけを読んだ。終了状態。実行枠は作業中に503を一度観測し、終了後のGETは200/1,316ms、Review GETは200/10,380ms。原因とp95は未確定。開始操作も約90秒かかり、性能受入を完了していない。

### Task画面の保存状態とM3 Expressive

初回未読と無効になった読取を分けた。新規選択は「未確認」/任意の状態確認、読取失敗・ACK喪失・保存後は「再確認が必要」を維持する。別Taskへ切り替えると元Taskの警告を消す。既存の明示確認、完了待ち、古い応答の破棄、復旧POSTのguardは保持する。

重点Taskページ19/19・exit0・698.9579ms。初回neutral/開始操作、失敗→再確認、別Taskへの警告消去を追加し、既存のACK喪失/重複/終了待ちを確認した。最初の新テストが別のorigin GETを数えたfixture誤りは保持し、fixture修正後に表示不具合2/2失敗を確認してからsourceを直した。

実ブラウザーはBrowser plugin not availableのためbundled Playwright/既存Edge headless。通常の実Review表示は1440×1000と375×812、狭幅overflow無しを確認した。Task表示変更は再起動前のcandidate HTMLを生成し、同じ通常native APIへ接続して確認した。初回未確認→QA注入503の再確認→実GETの`enabled:false`/「利用できません」を表示し、320×780/375×812、48px、overflow/page error無し、POST0を確認した。console error一件は注入503。最初のdark preference模擬ではアプリのthemeがlightのままだったため、dark受入の証拠にしない。追加の375×812読取では通常Reviewの「ダークテーマに切り替え」を操作し、root themeと実背景色の変化を確認した。同じoriginのcandidate Taskへテーマが保持され、dark・48px・overflow/page error/console issue無し・POST0だった。実テーマの確認。reduced motionは全ブラウザーで設定した。最初のcandidate driverはWindows importにfile URLを使わずbrowser作成前exit1となった失敗を保持する。表示QA。現在の通常hostへ新HTMLを再読み込みした証拠や、実スマホ/全画面M3受入ではない。

### 次のパケットと保存

[実行プラン10](negi-teams-codex-replacement-execution.md)で、人受入後の反映/同じ会話と、新Taskの実装担当設定世代を再起動なしで適用する最小パケットを明記する。旧draft/Taskの元版を保持し、統括変更はhandoff工程を設ける。R1〜R7、2実repo・5作業日・10実Task・利用者受入は未完了。

今回のsource/test差分は`ui-preimages`とUI差分から戻せる。plan/status/readinessと新しい回帰テストは元packet preimages/baselineから照合する。元のdirty作業、HEAD、認証/設定/MCP/Vault、28既存Python sourceを保持し、commit/push/releaseを行っていない。受入待ちのnative/Viteは所有hostで保持し、QA browserは終了した。

## 2026-10-11: 実repoの一件を準備し、常用化プランの依存関係を具体化する

証拠packet: `E:\Negi-Teams\.qa-temp\real-notice-task-20261011\`。実Negi-Teamsのcleanなdetached worktreeで、`NoticeBuffer.list()`が元の通知recordを外側から変更できてしまう不具合を対象にした。編集先は`src/server/noticeBuffer.ts`だけ、固定された検証はworktree外に置いた。変更前の回帰確認は3件中1件成功/2件失敗・exit1で、期待した不具合を再現した。製品sourceの修正はまだない。

実providerのmodel discoveryと要求modelの能力確認後、`readChatgptAccountReference`が`App Server account identity unavailable`で失敗し、hostは9.601秒・exit1となった。metadata停止はfinallyから呼ばれた。通常native、Task登録、worker、利用者受入、反映は未開始である。保存した失敗と段階。account RPC/identity検証のどこが失敗したかは未診断で、ログイン不足とは断定しない。途中のsetupを保持し、account参照を補完しない。

[実行プラン9](negi-teams-codex-replacement-execution.md)で、最初の実作業に必要な保存/停止/復旧を確認後、依存しない一般的なR1残件とR2を並行する順序を明記した。次はaccount protocolの照合→通常UIの実モデル一件→新Taskのmodel切替と自然文の部分修正である。役割・workflow・profile・binding・policyの分離、再起動不要の新Task設定、統括handoff、Material 3 Expressiveの導線別刷新を完成条件として保持する。

計画の更新と失敗段階の記録であり、実モデルの修正成功・常用合格の追加証拠ではない。R1〜R7、2実repo・5作業日・10実Taskと利用者受入は未完了。今回のplan/readiness/status追記はpacket baselineの対象preimageへ戻せる。先行の全変更と28既存Python sourceを保持する。

## 2026-10-11: 保存済み実モデルTaskの起動保留を説明する

証拠packet: `E:\Negi-Teams\.qa-temp\retained-real-application-20261011\`。通常の実モデル経路へ進む前に、先行の`real-provider-terminal-20261010`の同じ保持Taskを現在の通常indexed起動で読み直した。実モデルの再依頼、受入、反映は行っていない。

### 現在確認した保留

Task `task-example-id-16`は先行の実モデル編集と固定検証の記録を保持している。当時の低層読取が`ready_for_review`/`passed`だったことと、現在の通常起動で契約を再照合できることは別である。現在は保存のstage/runtimeとReview/Task serviceのopenを通過し、authoringの準備済みworktree照合で`staged Vault or compiler authority changed`を拒否した。実起動の診断。透過wrapperは戻り値・throwを変更せず、例外を外部QA記録へ残した。最終起動はこの診断wrapperを外した通常`src/server/index.ts`である。

元の署名付き確認には`stagedTaskRef`/`stagingRef`があるが、`compilerManifestRef`と対応bundleがない。独立読取で元と現在のsource/context digestは一致し、staging/compiler authorityは不一致だった。旧Taskを現在のauthorityへ付け替えることや、固定版の参照を後付けすることでは解消しない。未知の旧Taskは再送していない。旧epoch・固定資料は保持する。

### 変更した操作

既存の不一致判定から専用Error型を投げ、起動catchが閉じた`startupHoldReason: task-contract-authority-changed`だけを保存状態へ渡す。任意の例外message/pathを応答へ追加しない。従来の実行保留、サービス破棄、開始・承認・反映のguardは維持する。

Material 3 Expressiveの保存状態カードで、契約の作成時と現在のVault/コンパイラーが不一致である理由、元の作成環境と固定版を確認する案内、復元履歴への入口を示す。保留時の作業開始と通常起動への切替案内を表示しない。履歴を結び付けることを旧Taskの再開・人受入・反映として扱わない。このTaskのReviewを現在の通常サービスから受け入れられるようにはしていない。

### 検証と実ログ

- 重点TS三ファイル5/5・exit0・1585.3379ms。任意message/偽装Errorの診断拒否、理由の表示と消去、GETのみの再確認、保留操作、既存ACK喪失の確認ID保持、認証済みactivationの読取を確認した。重点ログ。
- 元固定入力の共有比較一件は1/1・exit0・20960.0275ms。不一致は専用Errorで拒否し、元の正常比較も通過する。authority guard。server noEmitはactual exit0。client moduleの変更はない。
- 同じ保持Taskの最終通常起動は、診断wrapper無しで正しい閉じた理由と`executionHeld:true`を返した。現在の状態。provider request/turn0、受入・反映0。
- 実ブラウザーはBrowser plugin not availableのためbundled Playwrightと既存Edge headlessを使用。先行は直接nativeの三幅表示→復元履歴→保存状態への復帰を確認した後、console無しを要求したdriverがexit1。native単独にfrontend iconがなく404、archive未設定が503だった。失敗を保持。復元履歴の読取/結合を成功扱いしない。
- 最終は通常Vite frontend/publicと同じnativeを結び、表示三確認がexit0。1440×1000/320×780/375×812、明暗、reduced motion、48px、横overflow/page error/console issue/POST無し、icon200を確認した。最終ブラウザー。先行の成功したrouteは再実行せず、失敗を最終記録に保持した。実スマホと人の受入ではない。
- 起動前のsettings/Vault/original QA repoの全file SHAを永続化し、最終停止後まで全bytes不変を確認した。元登録・署名付き資料も保持し、追加provider request0/turn0。保存照合。初回の照合driverは署名receipt envelopeのfieldを誤ってexit1、修正後はexit0だった。ソースや元資料の失敗ではない。
- 所有host/native/proxyをcommandline・exe・子の作成時刻で照合して停止し、残存0。誤ったNode経由のCLI version確認はexit1を保持し、正しい直接実行は`codex-cli 0.160.1`だった。モデルturnは発生していない。独立読取監査は今回の固定差分に指摘無し。

### 残件と戻し方

この旧Taskは元コンパイラーの保存資料が不足しており、現在の通常起動は正当な保留を維持する。次のR2 packetでは現行の固定コンパイラーを保存した新規契約で、通常UI→実モデル編集→固定検証→Review→人の受入→元repo反映→同じ会話を確認する。既存の`/accept`は人受入の署名を作るため、QA自動操作の受入として使わない。利用者受入が必要な段階は具体的な成果を提示する。

実行プラン8のR1稼働restore/容量性能、R3自由なモデル・担当・統括変更、R4自然文部分修正/入力、R5 tools/並列、R6 Windows導入・更新/M3全画面・実機、R7 2実repo・5作業日・10実Taskと利用者受入は保持する。今回の表示改善を実モデル一巡や常用開始の完了へ数えない。

戻す場合はpacketのpreimagesと`accepted-all.diff`から今回の差分だけを戻す。認証/設定/MCP/Vault/既存Taskを全体resetしない。HEADと28既存Python sourceを保持し、commit/push/merge/releaseは行っていない。最終差分照合。

## 2026-10-11: 通常会話からV2契約の確認へ進む

証拠packet: `E:\Negi-Teams\.qa-temp\ordinary-application-journey-20261011\`。R2の通常UI接続を進めた。[実行プラン7](negi-teams-codex-replacement-execution.md)の全R1〜R7条件と、自由なモデル・担当変更、M3 Expressive全画面、2実repo・5作業日・10実Taskと利用者受入を保持する。実モデル一巡や常用合格の追加証拠ではない。

### 変更した操作と境界

- 保存済みV2 proposalにも「この契約案を確認」を表示する。`negi-task-planner-draft/1`・確認可能true・小文字UUIDから、固定したアプリ内の`/task-plans/v2?id=`を作る。広告URLを使わず、未知schemaをlegacyへ落とさない。従来のschema無しproposalの確認先は維持する。
- 契約カードと操作ログを縦に並べ、320pxでログ見出しが細くつぶれる表示を修正した。既存M3 Expressiveのsurface・文字・形状・48pxボタンを使う。確認画面のGETと既存の明示POST/署名/重複guardは維持する。
- サーバー専用の`NEGI_RESTORE_ARCHIVE`・`NEGI_RESTORE_SHA256`を共有環境フィルタへ加えた。大小文字aliasもmodel child・固定args/cwdの設定展開から除外する。archiveの元path/digestをモデル実行へ渡さない。

### 実行した確認と失敗の保持

修正前の実Node childでは復元元キーの継承を再現し、2件中1失敗・exit1を保持した。修正後の重点三ファイルは7/7・exit0（1,619.3856ms）、client最終noEmitとserver noEmitはexit0。子プロセスの実観測はApp Server経路であり、PTY/Claudeの新キー入り実spawnは今回行っていない。

通常indexed起動で、前パケットの新保存先に保持した同じ会話をブラウザーから読んだ。修正前の契約案は実tool結果を保持しているが確認リンク0件だった。修正後は、確認ボタン→実native V2画面→元の登録済みTask→ブラウザーで元の会話へ戻る、を確認した。契約再登録/worker開始/POSTは0。モデル応答は保存済み合成providerである。

最初のVite proxyが一部APIを既定8787へ向けた試験設定の誤りと、最初の操作driverの古いテーマlabelによるexit1を保持する。後者は契約遷移・登録GET・会話復帰・320px表示まで成功した後のselector timeoutであり、全体成功へ書き換えない。正しいproxyと実labelで最終表示を別driverから読み、1440/320/375px、明暗、reduced motion、48px操作、ログの展開を確認した。最終表示4確認・exit0、page error/console warning・error/POSTは0、横overflow無し。

前回受入時のTask登録SHAは今回も一致し、native wireの追加`turn/start`は0・providerの保存turn数1である。起動前の全bytes snapshotはメモリーだけで保存しなかったため、今回の起動全体の全bytes不変とは主張しない。stdinからの停止は使えず、所有PIDの実行path・起動時刻・子の作成時刻を照合してQA host/childを停止した。再利用された親PIDを持つ古い他processは除外した。停止前後はarchive・origin・登録・providerの全bytes不変、所有process残0。

最終source/test差分は`0f96602255acffea33f33eb0cd1e40148a0b1fabb4885825de7cb4d770919185`・9,158 bytes。独立監査は指摘無し。巨大な既存作業ツリー全体の合格ではなく、今回のprivacy/routing差分の評価である。既存28 Python sourceとHEADは保持する。

### 残件と戻し方

R2の実repo/実モデルでの編集→固定検証→人の受入→元repo反映→同じ会話の一巡は未完了。R1稼働restore/容量性能、R3自由なモデル/担当/統括変更、R4自然文部分修正/入力、R5 tools/並列、R6 Windows導入・更新・M3全画面/実機、R7継続利用と利用者受入を保持する。実モデル追加turn・実機・利用者受入は今回0。

戻す場合はpacketのpreimagesと`accepted-all.diff`から、このパケットの差分だけを戻す。設定/認証/Vault/既存Taskの全体resetをしない。今回commit・push・merge・releaseは行っていない。各ログと最終保存照合は最終確認へ記録する。

## 2026-10-11: 復元履歴と新しい保存世代を結び付ける

証拠packet: `E:\Negi-Teams\.qa-temp\restore-generation-20261011\`。R1の追加進捗として、通常の新規setup/configurationとauthority/indexから元archiveの履歴を参照する入口を接続した。[実行プラン6](negi-teams-codex-replacement-execution.md)と[操作](negi-teams-backup-archive.md#新しい保存先へ履歴を結び付ける)を参照する。旧Taskの権限復元、実モデル一巡、常用受入を完了した記録ではない。

### 変更した操作

- server起動時の固定`NEGI_RESTORE_ARCHIVE`/`NEGI_RESTORE_SHA256`と新しい設定から、`negi-archive-origin/1`の参照を作る。元の絶対パス・署名・archive digestと新しい設定hashを結合し、新setup独立鍵で署名する。元Task登録・scheduler claim・鍵を取り込まず、通常のTask作成/authority/stage/runtime登録を使う。
- archiveをnative pinで保持して元設定を照合し、元setup/Vault/project repository、archiveと新setupの重なりを拒否する。新設定の共有writer内で同じpreviewと現在設定を照合して公開する。署名改変・別source/設定・別確認ID・不完全な公開は保留/拒否する。同じ署名済み確認IDは、後の設定保存後も元の記録として再確認できる。
- 認証cookieと同一originの明示確認を使うHTTP、および保存状態→「復元履歴」→新しい設定/保存の準備/作業一覧をM3 Expressiveで接続した。元設定・会話はカードで示し、詳細bytesは折り畳みに保持する。履歴の操作権限はすべてfalse。
- previewと確認IDをPOST前にブラウザーへ保持する。応答不明では同じIDの照合だけを表示し、再読込で自動POSTしない。独立監査で見つかった「別のIDで保存された状態を今回の成功と表示し、保持したIDを消す」P2を修正し、exact decision一致前には消去しない。競合表示と元確認IDを保持する。

### 検証と証拠

重点TSは新service/HTTP六件と保存状態/起動三件の9/9・exit0・2296.4339ms。署名、同一ID、設定更新、close後の応答喪失、部分公開、source/configの変更、cookie/CSRF/容量を確認した。readerは合成依存の部品検証である。重点TSログ。最新sourceのserver noEmitとclient noEmitはそれぞれactual exit0。

Windowsの先行nativeは、元root不在でarchive preview/署名公開/設定・会話読取を行い、新しい通常indexed起動→会話一要求→契約確認→新規Task登録まで成功。その後、試験driverが新旧論理run IDの不一致を期待してexit1（198111.5909ms）。固定の合成provider thread/turn/call IDから同じplannerDraftIdを生成するため、条件が誤っていた。sourceや保存記録を変更せず失敗と保持状態を残した。

保持fixtureの再起動は1/1・exit0・62939.8351ms。先行Task/要求を再作成せず、別保存先・新設定hash・異なる登録bytesと一件だけのTask登録を確認して通常起動した。元会話一件と新Task/確認IDを読み戻し、再起動のturn/start0、旧/新provider追加turn0、元settings/Vault/repo/archiveおよび新登録/参照bytes不変を確認した。worker未開始、実モデルなし。読戻し証拠。

実ブラウザーはBrowser plugin not availableのため既存のbundled Playwright/Edge headlessを使った。ページidentity/有意味な内容、preview明示確認、未知応答→再読込→同一ID再確認、別保存IDの競合で保持IDとPOST0、設定/会話paginationを確認した。1440×1000/320×780/375×812、実data-themeの明暗、reduced motion、48px、横はみ出しなし。page error0、想定409のresource error一件だけ。合成HTTP fixtureであり、実スマホ/人の受入ではない。

先行native `.ts` driverのtop-level await/CJS transform失敗、初回ブラウザーのprojects表示のTDZエラーも保持した。`.mts`補助driverとページ変数を修正し、成功に合算しない。ブラウザーのdark指定はOS mediaだけでは保存themeを切り替えないため、テーマ操作とactual data-themeの読戻しで最終画像を別記録にした。確認ID競合は最終ブラウザーで再現して修正を確認した。新規planner turnは合成一件だけで、元providerの再送はない。

独立再監査は初回P2の閉鎖を確認し、この変更範囲に未解決の検証済みP1/P2/P3は無かった。source/testの固定差分はSHA-256 `3ad8e888bc299df2ffbcea0276035f3e1d756823fc4f9d617d8d5d0ff7e27445`・47,975bytesで、終了時の七ファイル照合が一致した。最終監査、所有範囲/最終差分を保持する。721→726files・変更10path・対象外変更0・28Python不変・HEAD不変、reverse差分確認exit0。文書保存ツールの失敗で空になった実行プランは退避原文から戻し、小分け更新後の本文保持を確認した。容量原因とは確定しておらず、復元記録を残した。

### 完了境界と残件

新しい保存先で履歴を参照し、新規Taskを登録・再起動する対応経路を確認した。旧Taskの実行再開、全revision/known no-turn failure/provider結果照合/操作承認、元会話の同一providerへの引継ぎ、必要な外部undo objectと原project/target対応、途中公開の汎用復旧、最大容量・常用性能は未完了。今回のTaskは未実行で、旧成果の受入/反映/undo権限を与えていない。

R2〜R7、モデル/役割/統括の自由切替、自然文の部分修正、tools/並列、Windows導入/更新・性能、Material 3 Expressive全画面/実機、2実repo・5作業日・10実Taskと利用者受入を保持する。変更対象はbaselineの所有pathに限定し、28既存Python script・既存dirty・HEADを保持する。commit/push/releaseは行っていない。

## 2026-10-11: 復元Taskの反映・undo履歴を接続

証拠packet: `E:\Negi-Teams\.qa-temp\archive-application-20261011\`。R1の履歴照合を進めた。通常のintent/result/native completion/undo/recovery検証へ明示的なreadonly IOを渡し、元の論理パスと署名を同じimmutable archive sessionで読む。共有readerの通常時の既定IOはnativeのfile/directory/identity/署名付きJob読取を維持する。反映・undoの署名namespace全体と予約directoryを照合し、一つのphaseやdirectoryが欠けても過去操作を消さない。既知のHMAC・scope・phase・相互参照不一致は拒否する。

元Taskのresult/review/artifact/baseSha/変更fileと、反映確認時に有効だった受入へ接続した。後日の取消は当時の反映履歴を消さない。固定check順と署名付きJob終了、元object metadata、native completion、別の人によるundo確認と元反映への参照を共有検証する。回復journalのdev/inoはarchive manifestの元identityと照合し、取り出したfileの新identityを使わない。既存Placementと同じvolumeのlow DWORDとfile indexの投影であり、追加の64bit volume証明ではない。

### 実施した確認

- 合成application/undo十一件と既存Task/Review結合十件は21/21成功、135633.2271ms。反映/undo完了、後日の取消、HMAC改変、元成果差し替え、欠損、保存途中、予約、容量とsession失効を確認した。先行application十件の成功は別ログで保持し、重複を合算しない。
- 共有readerの既存store/checkpoint/completion/object/undo証拠は21/21成功、28409.0815ms。Python identity三件はexit0。初回のclient noEmit成功をserverの合格として扱っていた点を修正し、最終server/clientそれぞれのnoEmitをexit0・出力0bytesで記録した。
- 同じ保存済み停止Taskのarchiveで、元settings/Vault/repoを一時退避し、署名catalogに反映/undo履歴が無いこと、元native identity一致、誤ったinoの拒否を確認した。監査修正後の最終native一件は4601.5935ms・exit0。先行4569.5294msの成功は別に保持した。元/archive/provider全bytes不変、追加turn0、子processの終了を確認した。
- 初回native一件はexit1。誤ったidentityで無効化したsessionに通常closeを期待した試験側の誤りだった。拒否用を別sessionへ分けて修正し、失敗ログと初回driverを保持した。sourceを緩めて再試験した結果ではない。
- 独立監査の三指摘を修正した。P1: server型チェックのRPC payload型と未使用import。P2: legacy rollbackの既知参照不一致を保留で隠す経路。P2: 通常完了に混ざる未照合native/recovery phaseを無視する経路。全署名phaseの消費を追跡し、未照合phaseは保留、矛盾するnative/回復完了経路は拒否、authorization modeは既存の三方式へ限定する。初回server exit2、初回監査diffと最初の修正diffを保持した。最終application十三件は13/13・1048.1605ms、最終server/client noEmitと同じ保持archiveの再読取を確認した。先行の試験件数は合算しない。

### 未完了と判断範囲

これは保存された履歴の照合であり、操作権限は全てfalse、operationalStateはnull。新しい反映/undo/recovery、provider再送、現在PIDのprobe、保存exeの実行は行っていない。実nativeでの完了済み反映/undo/recoveryのarchive一巡、最大catalog/累積48MB容量、外部repoの退避object、原projectとのtarget対応、全result revision、新authority/index/追記/再起動と通常復旧UIは残件である。上限に収まる対応証拠のみ読め、最大規模での常用性能を証明しない。

R2の通常UI/実repo/実モデル一巡、モデル/担当/統括の自由切替、自然文修正、tools/並列、Windows導入/更新・性能・Material 3 Expressive全画面/実機、2実repo・5作業日・10実Taskと利用者受入を全体の完成条件として保持する。変更は18所有path以内に限定し、commit/push/releaseは行わない。rollbackはpacketのpreimagesからこの差分だけ戻す方法で行い、元データと既存dirty作業を保持する。

## 2026-10-11: 復元Taskの元実行終了と署名付きJob終了を接続

証拠packet: `E:\Negi-Teams\.qa-temp\archive-owner-exit-20261011\`。[計画版60](negi-teams-codex-replacement-plan.md)のR1部品。元の保存先が無くても、固定Task/Review/runtimeに元owner/3と署名付き実行終了を同じsnapshotで結合する。稼働restoreと新Task追記、通常UIの実モデル一巡は未完了である。

### 変更と確認境界

- 元ownerのTask/config/binding/claim/attempt/intentとWindows開始token/probe形状を、通常readerと共有したpure predicateで照合する。元の署名済みverificationから固定コマンド順、必須のgit diff --check、実際に開始した検証roleを照合する。未開始の不合格checkはJobを生成せず、履歴を保持する。
- owner/children/finished/guard/recovery/pendingを各32KB、Job envelopeを64KiBで読む。元Job /2のRSA-2048署名、canonical bytes、ID/PID/helper/publicKey/退出数0とchildren退出を照合する。合格checkのJob終了コードは0を要求し、timeout/出力中断の不合格checkで終了コード0となる場合は許容する。
- 全既知childrenの構造・遷移と存在するJob proofを照合してから、欠損/役割不足/legacy/lock/pendingを保留する。現在のPID・保存exe・live path・provider・writer・repairを使わない。証明対象は元登録Jobの終了で、OS sandboxや外部brokerの終了ではない。
- 完了日時は元publisherと同じ、年0000を除いた四桁年・ミリ秒付きcanonical UTCへ限定する。独立監査で見つかった年0000/拡張年の誤受理を修正し、guardあり/なしの双方で拒否する。証拠不足時のmissingChecksにも元owner未照合を明記する。
- 同じ署名decodeを通常のpinned live readerへ抽出し、元のnative file/root fingerprintとread/closeを保持する。保存schema/元データ/Python28本を変更せず、全capability false・operationalState nullを維持する。

### 実ログ・先行修正・結果

| 証拠 | actual結果 | 確認範囲 |
|---|---|---|
| 初回noEmit | exit2・型エラー一件 | checkの戻り型が署名receipt内のstring判定を狭めていなかった。assertsへ修正し、最終noEmitで確認 |
| 先行重点TS | 16/16・exit0・36,879.0751ms | 既存Task/Review十件と新owner六件。後続rootCode照合追加前のsourceとして保持 |
| 先行owner TS | 7/7・exit0・623.1741ms | scope/claim/attempt/intent、固定check、全Job退出/署名、pendingでも既知不正拒否、合格/終了code矛盾、合法の不合格/code0、legacy/欠損/expiry/容量。後続日時修正前のsourceとして保持 |
| 日時修正後の最終owner TS | 8/8・exit0・868.923ms | 元publisherと同じcanonical UTC、year0000/拡張年/ミリ秒不足をguardあり/なし双方で拒否する。owner sourceは最終差分と同一。先行七件へ重複加算しない |
| 証拠不足の表示回帰 | 1/1・exit0・4,491.5257ms | HeldEvidenceで元ownerの未照合を一覧へ保持し、元Task/Review bytesと全権限保留を維持 |
| 共通live native回帰 | 2/2・exit0・3,915.7512ms | 通常owner/3とlive decoderで、signed Job読取・live guard保持・tamper/partial/hardlink拒否。共通sourceは最終owner修正前後で不変 |
| 最終server noEmit / exit記録 | exit0・出力0 bytes | 日時・証拠不足表示を修正した最終production source。無出力logを明示保存 |
| 先行native読取 / 結果 | 1/1・exit0・2,676.512ms | 元root退避、同じ保存済みarchiveを読取。後続rootCode照合追加前のsourceとして保持 |
| 先行native読取 / 結果 | 1/1・exit0・3,619.0699ms | rootCode照合後・日時修正前の同じarchiveの証拠を保持 |
| 日時修正後のnative読取 / 結果 | 1/1・exit0・3,134.0451ms | 元root不在の同じarchiveでTask/Review/runtimeと元owner/3、実装＋二検証のsigned Job退出を確認。元/archive/provider bytes不変・追加turn0・expiry/actual close。後続のHeldEvidence欠損一覧だけの変更はこの成功経路に影響しない。backupや人の操作の再送なし |
| 初回独立監査 | revise・P2一件 | 元publisherが扱わない年0000/拡張年を完了と認証する問題。修正前diffと指摘を保持 |
| 最終独立監査 | P2/P3解消・未解決P1/P2/P3なし | 日時の完了条件とHeldEvidence欠損一覧を確認。merge/human review推奨は今回のローカル差分の評価で、merge/release/利用者受入は実施していない |

終了証明を照合できた同一停止Taskのcomponent残件はapplication/undo履歴となった。全体のTask authority、稼働restore/new index/追記、実モデル/実機/利用者受入の合格を意味しない。単一native読取時間は性能改善の比較やp95へ換算しない。最大check/Job/履歴容量、legacyや送信前failureの全経路、alternate packaging/別PCは未確認である。

guard内容不一致などは権限を与えず保留する分類を維持し、通常復旧画面での意味と解消操作はR1へ残す。32,001-byte超過の拒否は確認したが、32,000-byteの境界、最大child/checkと2,048 reads/24MBの上限における時間・メモリは今回未証明である。

最終6 source/test差分SHA-256は`a2d60ef7c867883bd976f9b6e8924ea181a62ef0adada210f7af03e7a87fa641`。最終確認にHEAD、変更11件、既存Python28本と所有範囲外の不変、exact preimagesと戻し確認を残す。初回sourceと日時修正前後の差分、型エラーと先行試験を保持する。

### 残件と戻し方

全revision/反映/undo、known no-turn failureと結果照合、必要な外部参照、新authority/index/追記/再起動と通常復旧画面へ接続する。実repo/実モデル一巡、モデル/担当/統括の自由切替、自然文修正、tools/並列、性能・Windows/更新・Material 3 Expressive全画面/実機、2 repo・5作業日・10実Taskと利用者受入を全体条件として維持する。

戻す場合は今回packetのpreimagesと最終差分から、pure export抽出・archive owner結合・テスト・文書だけを戻す。新module/試験を除き、既存dirty変更、元Task/Review/provider、署名済み設定/MCP/保存履歴を保持する。commit/pushなし。


## 2026-10-11: 復元Taskへ元の実行台帳を接続

証拠packet: `E:\Negi-Teams\.qa-temp\archive-runtime-scheduler-20261011\`。[計画版59](negi-teams-codex-replacement-plan.md)のR1部品。元の保存先が無くても、Taskの固定入力・成果・Reviewと署名済み元実行台帳を同じ復元snapshotで照合できるようにした。稼働restore、新Task追記、通常UIの実モデル一巡は未完了である。

### 変更と確認境界

- 元HMAC/index/head/native identityを読む既存`ArchivedRuntime`と`conversation_state`を再利用する。元pathと署名を書き換えず、物理配置だけを変換する。SQLiteはimmutable/readonly。元runtime/stage/backup/history等の既存26 Python sourceを保持し、read sessionへ固定queryとhashを固定した新helperを追加した。
- 同じsessionでschedulerを8MBずつ読み、従来の64MB・100,000 events上限を保持する。各chunkのcontext/head/hash/全bytes/offset/base64、結合後の全digestを照合する。sessionの100MB累積/14MB frame上限も維持する。原文をモデルや通常UIへ送らない。
- 全journalを既存reducerで再構成してから、元Taskのwork/config/binding/account/policy、claim、固定検証/failure evidenceへ結合する。保存途中、結果不明、後続修正での無効化と未対応revision権限は保留する。先行holdで後半の不正eventを隠さない。
- 独立監査で、別Taskのrevisionが対象Taskを保留し、pending/revision中には既知のclaim・状態・検証参照不一致を検査しない不具合を確認した。revision対象と親のIDで影響を限定し、認証済みindex bytesがある限り、保留判定前に既知の不一致を拒否する。元Task自身の未対応revision権限は保留し、権限を与えない。
- 欠損index/keyの生成・修復・移行・追記をしない。既存のHMAC/chain/非prefixエラーは拒否する。元Task終了証明と反映/undo履歴は別の残件で、`operationalState:null`と全capability falseを維持する。cacheは全fileを変更・削除から守る一つのarchive sessionに限定し、終了時の全archive再確認とactual child closeまでpinを保持する。

### 実ログ・先行失敗・最終結果

| 証拠 | actual結果 | 確認範囲 |
|---|---|---|
| 初回TS | 13成功/1失敗・exit1・41,632.6919ms | 既存Task/Reviewの回帰と新読取。試験の修正候補が必要な候補受付を経ていないため、既存reducerが一件を拒否した |
| fixture修正後 | 4/4・exit0 | 正規の候補submit/claim→abandonに直し、revision権限の保留と後半の不正event拒否を確認。製品の判定は変更しない |
| 先行decoder/replay | 4/4・exit0 | 監査修正前sourceのchunk容量/metadata/offset/base64、UTF-8/tail/duplicate、revision保留、namespace/digest/expired。前の四件と重複加算しない |
| Taskとの結合 | 2/2・exit0 | 元work/account変更拒否、claim/検証、保存途中と修正中の保留、固定検証failureの正誤、終了証明残件、全capability false |
| Python契約 | 6/6・OK・0.096s | session内の署名読取一回、8MB超の分割/64MB末尾、欠損/legacyの無生成、pending/bounds/HMACエラー。署名reader本体はmock |
| 先行server noEmit | exit0 | 監査修正前production source |
| 保持Taskのnative復元読取 / 結果 | 1/1・exit0・10,326.8372ms | 停止Taskを新backup/復元先へコピー→元setup/Vault/repoを退避→archiveだけで照合。元runtime seq12/7 scheduler events/3,531bytes、元claim/検証参照をTaskへ結合。全データ不変・追加turn0 |
| 初回独立監査 | revise・P2一件 | 別Taskのrevision/pending holdによる、対象Taskへの影響と不一致検査の抑止を指摘。全capability falseで権限昇格なし |
| 監査修正後TS | 14/14・exit0・56,691.0142ms | 二ファイルの最終source。別Taskのabandon/revalidateは正常Taskを保留しない。pending/別Task revision/対象自身revisionでも既知の検証不一致、failed evidenceとclaim欠損を拒否する。先行成功件数へ重複加算しない |
| 監査修正後noEmit | exit0 | 最終production source |
| 最終native再読取 / 結果 | 1/1・exit0・4,583.4199ms | 同じ保存済みarchiveを再利用し、元root不在で最終sourceを確認。元/archive/provider全bytes不変・追加turn0・actual child close。新backup作成と人の操作の再送なし |
| 独立再監査 | 旧P2解消・追加P1/P2なし | 最終8 source/testの差分と修正反例、元publication順、最終証拠を照合。推奨merge/human reviewはローカル差分の評価で、merge/release/利用者受入は行っていない |

nativeは元受入取消/受入者null、元planner/compilerと署名付きTask/Reviewも保持した。全archive/original/provider bytesを前後で比較し、退避rootを戻し、reader expiryとactual child closeを確認した。先行nativeは最後のdecoder事前容量/type照合前に起動したため保持し、監査修正後に同じarchiveを最終sourceで再読取した。二測定は操作範囲が異なり、速度改善の比較には使わない。合成fixtureの復元確認全体であり、通常起動/詳細の性能・p95・実モデル/利用者受入へ換算しない。

最終source/test差分SHA-256は`5c20493808133a464420c0c97292a666962b87d7a1bc6c83ae87c2d2374814c0`。最終確認にHEAD、変更13件、既存26 Pythonと所有範囲外の不変を残す。64MB/8MBのnative複数frame・RSS・timeout、上限履歴でのreducer費用は今回の3,531byte nativeとmock境界からは証明せず、R1/R6へ残す。

### 残件と戻し方

元Task owner/3と署名付きJob終了を元scheduler claim/attemptへ結合する。全revision、operation approval/provider reconciliation、反映/undoの元履歴、必要な外部参照物を照合し、新authority/index/追記/再起動と通常復旧画面へ接続する。起動/詳細の性能、実repo/実モデル一巡、自由なモデル/担当/統括切替と自然文修正、tools/並列、Windows/更新、Material 3 Expressive全画面/実機、2 repo・5作業日・10実Taskと利用者受入を全体条件として保持する。今回の実モデル・実機・常用受入の追加証拠は0。

戻す場合はpacketのpreimagesと最終差分から今回のquery/decoder/Task結合/テスト/文書だけを戻す。永続schema・署名・元データの移行は行っていない。既存dirty作業、設定、MCP、Task/Review/provider履歴を保持する。commit/pushなし。

## 2026-10-11: 起動監査を一括読取へ接続

証拠packet: `E:\Negi-Teams\.qa-temp\inventory-batch-read-20261011\`。[計画版58](negi-teams-codex-replacement-plan.md)のR1/R2性能改善。通常起動と同じ保存Taskの詳細取得を速くする部品であり、実モデル一巡・稼働restore・常用受入は未完了である。

### 変更と確認境界

- paired indexed Authorityの通常storage確認とstatusの実行台帳/会話記録を、一回限りのreadonly Python helperへ接続した。既存RuntimeInventoryとMaster Inventoryの監査をそのまま呼び、同一Node親のticket・`create=False`のguard・Runtimeのscope・元の二回scan・署名/owner照合を維持する。既存26 Python sourceは変更していない。
- 各観測はfreshな子process。開始はruntime→stage、終了は別processでstage→runtimeとし、元stage/head/runtimeを比較する。空statusもpaired経路の終了読取を行い、変更/読取失敗を保留する。writer/provider・復旧・移行・追記と操作をまたぐcacheは追加しない。
- standaloneとbatchは同じstrict decoderを使い、schema・master/request・path/digest・pending・boundsを照合する。新helperはsystem環境のみで起動し、入力値/path/ticketを診断へ出さない。二つの元read budget（20秒+30秒）と各8MB上限を合算し、50秒/16,001,024 bytesでreadonlyを止める場合もactual child closeまでNode guardを保持する。待機枠は性能合格に使わない。mutating helperの無期限close待ちは維持する。

### 実ログと結果

| 証拠 | actual結果 | 確認範囲 |
|---|---|---|
| paired-read-tests.log | 7/7・exit0・40,616.5525ms | strict登録/selector/bytes、実Windowsのsigned standalone一致、pendingと改変の非修復、missing authorityの無生成、空statusの逆順終了読取/変更/失敗、timeout/overflowでもactual close待ち |
| python-contract-final.log | 7/7・OK・0.019s | duplicate/UTF-8/非有限/未知入力の拒否、guard一回/createFalse、共通timelineの両順序、stage先行失敗でruntime未実行、容量制限。native/providerはmock |
| paired-authority-regression.log | 7/7・exit0・275,282.0372ms | owner/5、通常turnと非空status、他Taskのsigned進捗、future head/異なるcontext、保存ACK喪失、死ownerの明示照合/解放、missing runtime DBの保留と無生成 |
| stage-only-regression.log | 3/3・exit0・93,125.6621ms | runtime未登録の既存経路、五stage、ACK喪失、最後の記録/操作全体欠損の保留 |
| existing-timeout-regression.log | 1/1・exit0・5,205.7185ms | 実OS readonly childのtimeout→close、mutating childをkill/再送しない既存契約 |
| typecheck-final.log | server noEmit・exit0 | 最終production source |
| native-profile.log | 1/1・exit0・108,495.245ms | 同じ保持Taskの通常indexed起動→Task GET一回→actual server close。取消/指摘/受入の再送なし、Task/Review/provider全bytes不変・追加turn0 |
| 独立read-only監査 | 検証可能な欠陥0件 | 凍結した9ファイルのsource/test差分、guard/ticketとactual close、元owner照合、両順序、strict decoder、pending/欠損、既存経路を確認。Windowsの保存権限に関わる変更のため、ローカル差分の確認に限定し、merge/releaseは実行していない |

監査対象のsource/test差分はSHA-256 `ffa4af2407766af11266355b6194cf07d5b43b7fd136f1a840eaede4251bc0e3`。最終確認に今回の13ファイル、HEAD、既存Python26本と所有範囲外の不変を記録する。alternate packaging、非Windows、p95/並行負荷、実モデル品質、実機/利用者受入は未確認である。

### 性能の観測と限界

比較は計画版57の保持測定と今回の一回の値である。両方とも同じ合成provider/Taskであり、実モデルや実機の利用者操作ではない。

| 操作 | 保持baseline（版57） | 今回 |
|---|---:|---:|
| 最初のhost応答 | 70,275ms | 54,244ms |
| ready | 111,724ms | 82,386ms |
| Task詳細 | 38,657ms | 25,669ms |

起動では58組、詳細では12組の二helper読取を一processへ接続した。元Task authority loadは起動12/詳細6、Masterのstorage scopeは起動52/詳細6のまま。standalone runtime invokeは起動79→21、詳細17→5となり、それぞれ58/12の新batch invokeへ置き換わる。総helper起動数をこの二methodの合算だけから推定しない。追加したtrace階層によってself時間の帰属も変わるため、self時間の差をnative guardの削減と解釈しない。

Task表示は`review_revoked`/受入者nullを保持した。provider・Task台帳・Review台帳の全bytesを比較し、server PID32920のcloseを待ち、保持fixture/profileの残存Node processがないことも確認した。単一測定の壁時計の改善はp95/通常起動15秒/詳細2秒の合格ではない。

### 残件と戻し方

通常起動/詳細の必須照合とnative guardの実行費用を引き続き改善する。対応済み形式の稼働restore/new index/追記と、通常UIの実repo・実モデル一巡を閉じる。モデル/担当/統括の自由な切替、自然文修正、tools/並列、Windows導入/更新、Material 3 Expressive全画面/実機、2 repo・5作業日・10実Taskと利用者受入を全体条件として保持する。今回の実モデル・実機・常用受入の追加証拠は0。

永続schemaを変更していない。戻す場合はpacketの`preimages`と最終差分から今回の接続/decoder抽出/観測上限/テスト/文書の変更だけを戻す。新helper/moduleは今回の追加だけを除き、既存Task・Review・provider・署名済み保存履歴を保持する。commit/pushは行っていない。

## 2026-10-11: 起動・Task詳細の性能調査と反映済みReviewの読取

証拠packet: `E:\Negi-Teams\.qa-temp\startup-detail-performance-20261011\`。[計画版57](negi-teams-codex-replacement-plan.md)のR1/R2性能改善の部品。元の署名付き受入・取消を持つ同一Taskを読む。実provider turnや利用者の操作を再送せず、部品成功をCodex代替の常用合格にはしない。

### 利用者の操作と変更の境界

- 通常起動とTask詳細GETのmethod開始/終了、親ID、失敗booleanを隔離preloadで記録した。引数・会話本文・provider wire・tokenを測定へ複製しない。inclusive時間は親子で重複するため加算しない。
- 元Task authorityの照合と統括のstatusは、署名・元compiler/context・会話/turn出典を毎回確認する。設定履歴の繰返しだけが遅延原因ではなく、storage guardとruntime/stage helperの起動に時間がかかっている。独立調査で確認したMaster/config/providerのfresh before/afterは維持する。
- `prepareReview`は、既存のservice・binding・固定manifest、scheduler/owner、署名付き人間決定とfreshなTask台帳prefixを同じreadonly開始・終了確認で読む。全決定keyが既に存在する場合だけ、publication/registration/appendなしで戻る。最初の台帳snapshotを後段のfresh keyへ流用しない。
- 未反映の受入/取消、bindingの変更、新revisionは従来のfresh保存処理へ戻す。全receiptが揃う前の部分appendを拒否し、終了時の元authority不一致は保留する。共有read scopeへwriter/providerを入れず、operationをまたぐcacheを作らない。モデル名による役割・権限分岐を追加しない。

### 実ログと確認範囲

| 確認 | 結果・証拠 |
|---|---|
| 変更前の同じTaskの通常起動と詳細 | 1/1・actual exit0、155秒。first70,393ms、ready114,798ms、詳細40,449ms。詳細内のauthority load8回。provider全bytes不変・追加turn0。ログ / 測定 / 段階と親子 |
| 初回重点service八件 | 6成功/2失敗・actual exit1。二つの初期完了待ちがverifying/live=true/reviewId=nullで10秒pollを超過した。変更したinstalled Review経路へ未到達の失敗として保持する。初回ログ |
| 二つのfixture待機調整後の再確認 | 二revisionの復元/欠損authority、同じReviewの再読/binding置換後の受入拒否が2/2・actual exit0、155秒。fixture完了pollだけ60秒にし、製品のtimeout・性能目標・検証commandを変更しない。再確認 |
| 初回で成功した境界 | 通知との競合、後続取消receipt不足で部分受入を追記しない、fresh source一回と通知失敗後の指摘保持、保存とreadonly projectionの分離、終了時の受入表示保留、新しい反映済み受入/取消readと保存0。今回のpure preparationは独立した二readを保ち、closing失敗で状態を保留する。初回八件と重複加算しない |
| server noEmit | actual exit0。ログ |
| 最終の同じ署名済みTaskの通常起動と詳細 | 1/1・actual exit0、151秒。first70,275ms、ready111,724ms、詳細38,657ms。詳細内のauthority load8→6、Master storage guard8→6、runtime helper invoke21→17。Task/Review台帳とproviderの全bytes不変・追加turn0、最終review_revoked/受入者null。最終ログ / 測定 / 段階と親子 |
| 修正版の同じread branchの直接確認 | 独立監査で原版のみのbranch観測不足が挙がった。復元したrevision2/受入済みの準備を直接測り、root read一件・alreadyReady一件・publication0・署名付き受入receiptをscope内で認証・Task/Review台帳全bytes不変を確認。1/1・actual exit0、43秒。機能回帰二件と重複加算しない。追加確認 |
| 独立read-only監査 | production sourceの検証可能な欠陥0件。全receipt→fresh keys→readonly close、scope外のpublication/append、notification後のfresh catch-upを確認した。最終nativeと追加revision確認で、初回の証拠待ち・branch観測不足を閉じた。全体性能とCodex readinessの受入には使わない。監査メモ |

最終nativeは必須認証の回数削減と保存/再実行なしを確認した。壁時計の詳細40.4→38.7秒、ready114.8→111.7秒はそれぞれ単一の隔離観測で、profilerの費用や環境の揺れを含む。起動全体の高速化・p95の改善を証明する値にはしない。初回試験失敗を後続成功で置き換えず、通常起動15秒・一覧/詳細p95 2秒・受付p95 1秒の性能合格は未達/未確認として保持する。今回のoriginal/revisionの準備処理の部品を受け入れ、global goalを完了にしない。実モデル・実機・利用者の常用受入は今回0。

### 次工程と戻し方

元authorityとwriter/providerの境界を保持し、監査helperのbatch/readまたは共通実行方式を設計・検証する。今回の26本のPython sourceは凍結したままであり、新しいhelper仕様は別工程にする。対応経路の稼働restore、新しいindex/追記、通常UIの実repo一件→実モデル編集→固定検証→差分→人の受入→反映→同じ会話の続き、自由なモデル/担当/統括変更、自然文修正、tools/並列、Windows/更新/M3全画面/実機、2 repo・5作業日・10実Taskの受入を残す。

今回のsource/testと三文書だけをpacket preimagesと比較して戻す。後続/利用者の変更を確認し、既存dirty作業、保存済みTask・鍵・設定・MCP・provider状態を巻き戻さない。commit/pushなし。開始/終了とも705ファイル、HEAD一致、変更五件・所有範囲外0、26本のPython source不変を確認する。最終diff hashと追加linkはpacketのverificationへ記録する。最終nativeのown child終了をawaitし、元fixtureを使うnodeとserver PIDの残存0も確認した。

## 2026-10-11: M3起動状態と軽いホスト観測

証拠packet: `E:\Negi-Teams\.qa-temp\workspace-activation-20261011\`。[計画版56](negi-teams-codex-replacement-plan.md)のR1/R2とMaterial 3 Expressive主画面の部品。通常の作業一覧・会話画面は元々full storage auditを呼んでいないため、既存のTask詳細遅延を解消したとは扱わない。

### 利用者の操作と境界

- 同じcookie認証の `GET /api/storage/activation` は、起動中のhost観測を `schema` と `phase` の二項目だけで返す。GET以外とqueryを拒否し、登録path、token、内部例外、canApply等を返さない。保存全体の監査、登録情報やwriterは読まない。元 `/api/storage` のfull audit、preview/applyと各操作のfresh authority照合は維持する。
- 通常画面に共通readerを一つ接続した。5秒timeout、応答後5秒の自動確認、画面復帰/手動再確認、WS切断時のabortと世代照合で、二重readと切断前の遅い応答を抑える。背景確認は前回の観測表示と入力focusを保ち、手動/画面復帰は確認中へ戻す。観測をTask・model・file権限や設定の実適用証拠に使わない。
- M3作業一覧は準備中/保留/maintenance/確認済み/取得失敗と設定・保存状態への導線を表示する。ready以外では新しいTaskを表示せず、会話の送信・新規会話・承認回答を保留する。入力済み文を保持し、既存の会話作成結果の確認とbusy中の停止は残す。会話の承認/質問をinertにし、pointerだけでなくkeyboardでも抑止する。
- Viteのstorage/setup同一origin proxyを通常画面の新しい導線へ接続した。モデル名・世代・provider・役割によるready判定は追加していない。自由なRoleBinding/WorkflowTemplate/ExecutionProfile変更と統括handoffは引き続きR3の全体条件である。

### 実ログと確認範囲

| 確認 | 結果・証拠 |
|---|---|
| 新APIのcookie/GET/query/allowlist・監査/writer非実行・不正応答拒否 | 2/2・actual exit0。ログ |
| 既存storage HTTP認証・固定maintenance操作 | 2/2・actual exit0。ログ |
| 最終frontend noEmit、server noEmit、外部outDirのVite build | actual exit0。初回frontendの未使用constructor propertyエラーは修正した。最終build |
| 保存済み同一Taskの通常indexed起動・監査中の軽い観測 | 1/1・actual exit0、167秒。最初の応答71,423ms、ready161,317ms。監査中の五readは6/3/2/3/2ms、明示full audit5,510ms。provider全bytes不変、追加turn0。ログ / 測定 |
| CLI Playwright、1440×960/320×812、light/dark | 準備中→ready→held→不正応答→復帰→WS再接続を確認。入力保持、stop一回、send/answer/full audit0、reader最大一件。先行UI flowと遅い応答/timeoutの境界確認はexit0。境界ログ |
| 最終buildのmanual再確認・background入力focus・reconnect・画面 | manual checking中はTaskを抑止、background read中はfocusを保持。held後のdraft/stop/承認抑止、1440/320の明暗でoverflowなしを確認。driver初回はroute解除の待ち方、次は正常overviewのroot URL期待値でexit1。成功操作を再送せず最後の表示とcounterを別driverで確認しexit0。先行失敗 / URL期待値失敗 / 続行 |
| console / 独立read-onlyレビュー | 最終console error/warn0。初回cookie未設定時の401は認証後reloadで解消。generation/timeout/復帰/controlsを独立確認し、manual更新中の前ready表示を修正。背景pollで毎回inputをdisableしてfocusを奪わない設計も確認し、追加未解決欠陥なし。console |

最終buildの図: PC light / 320px light / 320px dark chat。Browser plugin not availableのため既存CLI Playwright/Edgeを使った。合成HTTP/WSの画面確認であり、実モデルturn、device、人の常用受入は今回0。二つのQA driver失敗を続行成功に置き換えない。

### 残件と戻し方

軽い応答の成功はcold startupやTask詳細の性能合格ではない。起動15秒・詳細2秒・操作受付1秒の初期目標は未達/未確認であり、次はlistener前の起動処理・モデル準備とTask詳細のauthoritative read時間を測り、必須証拠を維持して待ち時間を減らす。通常UIの実モデル編集→固定検証→差分→人の受入→元repo反映→同じ会話の続き、稼働restore/new index/追記、自由なモデル/担当/統括変更、自然文修正、tools/並列、Windows/更新/M3全画面/実機と2 repo・5作業日・10実Taskの受入は残る。全体goalを完了扱いにしない。

今回の所有範囲はsource/shared/test/Viteと四つの説明文書。HEADと既存dirty作業を保持し、26本のPython sourceはpreimageと一致する。commit/pushなし。戻す場合はpacketの `preimages` と今回diffだけを比較し、後続/利用者の編集を確認して当該差分だけを戻す。保存済みTask・原本・鍵・設定・MCPを巻き戻さない。

## 2026-10-11: 同一Task表示とReview通知の照合削減

証拠packet: `E:\Negi-Teams\.qa-temp\task-view-notification-performance-20261011\`。[計画版55](negi-teams-codex-replacement-plan.md)のR1/R2部品。通常UIの実開発一巡・稼働restore・性能・常用受入は未合格である。

### 変更と守る境界

- `prepareReview` は受入/取消の全受領書を認証してからfreshな台帳のkeyを一度読む。先行の台帳readをkey判定へ流用せず、missing eventは通常appendのlock内でprefixと受領書を再確認する。後続取消の認証が不足する場合は、先行受入だけを部分追記しない。
- 完了済みTaskの表示はReview登録と決定の追記を終えてから、一つのreadonly開始・終了確認にTask、scheduler/owner、Reviewの現在成果確認を含める。scope終了時の不一致は照合保留にし、受入や検証成功として表示しない。操作間のauthority cache、writer/provider解禁は追加しない。
- Knowledge作成のfresh Review readでは関連一覧の展開を省く。現在成果、署名付き指摘、元Task資料と登録Vaultの確認、作成後に候補を含める最終応答は維持する。

### 実ログと結果

| ログ | actual結果 | 範囲 |
|---|---|---|
| service-boundaries.log | 5件中1成功/4失敗、exit1、178,571.9593ms | 初回。三件は準備観測の10秒時点でworking/verifyingのまま。新しい終了境界のケースはReviewなしの照合保留で準備を完結できず、境界assertへ未到達。原記録を保持 |
| service-completed-setup.log | 4/4、exit0、65,422.3178ms | 完了publication待ちを明示した準備guardで、並行通知、正常な両決定の復旧、保存とreadonlyの順序、終了時のauthority失敗による受入表示保留を確認。新規ケースの固定コマンドは5秒。製品の性能合格へ換算しない |
| service-receipt-staging.log | 1/1、exit0、26,892.8892ms | 独立レビューの追加提案を反映。取消受領書だけが再取得時に不足してもTask journal全bytes不変。復元後は受入→取消が各一件、元workerの再送なし。上の集合と重複加算しない |
| knowledge-boundaries.log | 3/3、exit0、65,186.8584ms | feedbackから候補作成と次Taskへの明示承認、欠損/差替え署名の拒否、Knowledge表示をsource gate解放後に行う順序 |
| typecheck.log | server noEmit、exit0 | 最終の二source。後続変更はテストと文書のみ |
| native-http.log | 0成功/1失敗、exit1、182,121.7664ms | 元の取消済みTask。5秒の保存監査API要求を重ね、180秒の起動観測上限へ達した。Task HTTPへ未到達で、startup成功も性能改善も証明しない |
| native-serial-http.log | 0成功/1失敗、exit1、276,720.3306ms | 監査の各応答を待ち、通常indexed起動・Task取得・Review取得・指摘POSTは200。署名付き指摘の認証は成功。Knowledgeの正常な`error:null`をQAが`undefined`と比較して停止し、取消retry/最終Task取得へ未到達 |
| native-continuation-http.log | 1/1、exit0、228,236.1764ms | 先行の保存済み指摘を再送せず、同じTaskの通常再起動→指摘/Knowledge候補の認証→同じ取消ID/理由のretry→最終Task取得まで完結。最後も`review_revoked`/受入者null、元取消key一件、provider状態の全bytes不変・追加turn0。実画面/実モデル一巡には換算しない |

保存監査APIはstage/runtime/bootstrapのnative auditを実行する。後続確認で一応答10〜14秒を観測し、5秒でabortした監査を再試行する測定の問題を分離した。全体420秒・起動観測180秒の上限は保つ。serial確認の一回の値は起動136,705ms、Task取得47,667ms、Review取得9,134ms、指摘POST82,786ms。続く別driverの一回の値は起動117,440ms、最初のTask取得34,690ms、Review取得9,776ms、同じ取消retry31,470ms、最後のTask取得34,187ms。比較条件を揃えた改善率やp95ではなく、起動15秒/詳細2秒等の初期目標は未達である。

正常nullのQA期待値を修正した別driverは、保存済み指摘とKnowledge候補を認証し、取消retryと最終Task表示まで時間内に完結した。先行の指摘POST成功後に同じ指摘を再送して試験を作り直していない。先行失敗と計画版54の420秒cancelled記録は保持し、一つの全体試験が成功したことに合成しない。今回の追加はfixtureの署名付き指摘一件だけで、総数3件。元human受入/取消を保持し、新規provider/model turnは0、元provider状態は総turn2のままである。

独立レビューは実装に未解決P1/P2なし。全受領書のstagingを直接確認する回帰不足の提案を上記単独試験で解消し、追加hunkの再確認も未解決P1/P2なし。監査時点のnative性能は未確認であり、最終結果は上記の親の実ログで別に記録した。全26 Python source、元702fileの前画像とHEADを保持する。実モデル/実機/利用者受入は今回0。稼働restoreと全体の常用合格は未完了である。

### 次の利用者の操作と戻し方

軽い起動状況表示と重い保存監査を分け、外部compilerの起動回数と入出力を計測する。表示は実行許可を代替しない。通常の指摘/取消→最終Task表示と、R2の実repo・実モデルの依頼→編集→検証→差分→受入→反映→同じ会話の続きを閉じる。稼働restore、自由なモデル/担当/統括切替、自然文修正、tools/並列、M3全画面/Windows/実機と2 repo・5作業日・10実Taskの受入は残る。

永続schemaは変更していない。戻す場合はこのpacketの `preimages` にある二source・変更テスト・三文書の今回差分だけを戻し、既存の署名・Task/Review/Knowledge・fixtureの保存履歴を保持する。commit/pushは行っていない。

## 2026-10-11: 保存済みV2 Taskの通常再起動とReview通知

証拠packet: `E:\Negi-Teams\.qa-temp\review-decision-latency-20261011\`。[計画版54](negi-teams-codex-replacement-plan.md)のR1/R2進捗。作成済みTaskを通常起動へ戻し、署名付きの指摘・取消を通知する経路を改善した。稼働restore、通常UIでの実モデル一巡、応答速度と常用受入は未合格である。

### 変更と確認した不具合

- V2 Reviewの通知では、facadeがfreshなresult sourceを準備する場合、通知元による同じ準備を省く。進行中の古い読取を待った後のcatch-upと、standalone hostの明示準備は保持する。通知に失敗しても署名済み指摘を失わない。
- Review準備の最初の接続とTask台帳読取を、一つのreadonly authority scopeの開始・終了確認へまとめた。Review登録とhuman受入/取消のTask追記はscopeの外で行い、返されたledgerの後続read/appendはfreshなauthorityを確認する。通知の保存前後の`stillCurrent`、現在Git、scheduler/owner終了とprovider admissionは維持する。
- 既存の通常起動では、保存済みV2 checkoutが`setup/worktrees/<runId>`に存在すると、legacy authoringの共有`worktreeRoot`との重複判定で拒否されていた。nativeの境界ログで`LocalTaskAuthoringService.open`の例外を確認した。authority接続・Task serviceのopenとReview接続はそれ以前に成功していた。
- 例外を認めるのは、登録済みV2 checkoutが署名済みsetupの`worktrees/<runId>`直下に一致し、元のconfig SHA・binding/baseと`worktree-created.json`をreadonly replayの内外で確認できる場合だけ。元承認に`stagedTaskRef`がない場合も作成markerを要求する。legacy checkout、Vault、repository、authoring保存領域、別の親・既存の他者の作業場所は引き続き拒否する。新しいwriter/provider権限は与えない。

### 実ログと結果

| ログ | actual結果 | 範囲 |
|---|---|---|
| `service-focused.log` | exit1 | 初回。新しい通知試験の10秒観測上限と、provider contextの旧connection計測が失敗。記録を保持 |
| `service-focused-final.log` | 6件中5成功・1失敗、exit1、126,318.7979ms | HTTP受入/取消、古いreadとの競合、署名付き指摘の通知失敗、再起動catch-up、fresh provider contextは成功。起動の旧期待値4は実際2と不一致 |
| `service-startup-current-final.log` | 1/1、exit0、12,116.1881ms | 起動はregistration/requestのconnection2とpublicationのfresh replayを確認。上記の失敗集合を全成功へ書き換えない |
| `authority-scopes.log` | 5/5、exit0、133,856.7344ms | 二境界、nested/escaped/concurrent scope、作成markerとVault変更による拒否 |
| `review-boundaries.log` | 5/5、exit0、4,660.2605ms | 指摘の保存、欠損署名の拒否、source gateと並行受入/取消 |
| `authority-authoring-final.log` | 1/1、exit0、23,772.6764ms | 非staged元承認にもmarker必須、正確な親/SHA、終了境界でのmarker差替え拒否 |
| `authoring-guards-final.log` | 3/3、exit0、15,859.242ms | legacy checkout/Vault/repository/保存領域の拒否、既存のscope/他者の作業場所保護 |
| `typecheck-authoring-final.log` | server noEmit、exit0 | 最終source |
| `baseline-native.log` / `diagnostic-native.log` / `startup-boundary-native.log` | 各exit1、起動保留 | 保存済み同一Taskで診断。最後の境界記録でauthoringの重複拒否を特定。受入や署名を書き直さない |
| final-native.log | cancelled1、exit1、420,259.4069ms | 同じTaskの通常indexed再起動を解消。GET Task・GET Review・指摘POST・取消POSTは200。取消は`revoked`かつ通知エラーなし。最後のGET Task応答前に420秒上限となり、全体成功にはしない |
| native-revoked-archive.log | 1/1、exit0、11,103.1085ms | 停止後の同じTaskをbackup/restoreし、元settings/Vault/repoを使用不能にして元承認・planner/compiler・署名付き指摘2件・Review取消とTask通知を照合。全原本/archive bytes不変、全操作権限false |

最終nativeの一回の観測値は、通常起動124,427ms、GET Task 51,309ms、GET Review 10,524ms、指摘POST 94,443ms、取消POST 90,250ms。比較条件を揃えた性能改善値やp95ではなく、初期目標の起動15秒・詳細2秒・受付1秒にも届かない。Task台帳の取消keyは一件だけであり、停止後のarchive読取でも元署名とReviewとの一致を確認した。通常HTTPの最後のTask表示をこの限定読取で合格扱いにしない。

独立監査は4 source/3 testの変更に未解決P1/P2なし。監査終了時点のnative全体は実行中で、最終結果は上記の親の実ログによる。既存702fileの前画像とHEADを保持し、26本のPython sourceは変更していない。実モデル/providerの新規turn、実保存領域の移動、実機/利用者受入は0。保持fixtureの合成turn総数は元の2のままで、今回の追加は0。

### 次に閉じる利用者の操作

通常のTask詳細・指摘/取消と結果通知の待ち時間を、受付・元資料照合・保存・通知・表示に分けて測る。freshな署名/現状態確認を維持し、同じreadonly操作内の重複をまとめる。停止・結果不明・再起動から戻る導線を揃え、通常UIで実repoの依頼→実モデル編集→検証→差分→受入→反映→同じ会話の続きを完結する。元runtime/scheduler/owner・修正版・反映/undoのarchive合成、新index/authorityと追記を含む稼働restoreは別のR1残件として保持する。

## 2026-10-11: 元Task台帳とReview受入履歴のarchive照合

証拠packet: `E:\Negi-Teams\.qa-temp\archive-task-ledger-review-20261011\`。[計画版53](negi-teams-codex-replacement-plan.md)のR1部品。元の実行要求・provider観測・固定差分・Reviewの受入/取消を同じarchive sessionへ接続する。稼働restoreとCodex代替の常用合格は未完了である。

### 変更と互換性

- `versionedTaskLedgerEvidence.ts` に元binding、完全なdispatch envelopeと署名scope、Taskへ伝えるhuman受入/取消の比較を共有化した。通常authorityの元署名読取、freshな実行admission、現在Git/Knowledge/ownerの確認、既存のbefore/after fenceは維持する。`reviewService.ts` の過去human判定も共有し、後日の指摘で元の署名済み受入を消さない。
- `archivedTaskLedgerReview.ts` は元human Task承認・設定・契約/context・planner/Knowledge/compilerのreaderから合成する。元proposalからtitleを導き、元registrationの全config/hash/titleを照合する。既知V2台帳の全構造とbindingを検査後、元request artifact/HMAC、thread/settings/turn/completion、output、固定verification、result/manifest/previewを元logical namespaceで読む。現在の保存先、live provider、現在Gitへfallbackしない。
- ReviewとTaskへの受入通知は異なるevent keyを使うため、同じhuman receiptの元scope・日時とそれぞれのeventを照合する。元の受入・理由付き取消、署名された利用者の指摘を保持し、通知途中の不一致は保留にする。agentの指摘はarchive内のhash付き本文を読んでもhuman認証済みへ昇格させない。
- 通常writerのReview artifact参照はplain pathで、manifestの参照は `path#sha256=...` である。元manifestで認証したplain path・SHA・objectiveをそれぞれ照合する。不正UUIDを欠損扱いせず拒否し、将来のReview action/追加fieldは全既知payload検査後に `held_unknown_review_schema` として元bytesを保持する。未知actionを跨ぐ遷移の意味は推測しない。
- 台帳は4MB、Reviewは2MB、各512event、追加読取は合計24MB/2,048file read以内。既知形式の不正な遷移・binding・重複key・UTF-8/末尾・存在する署名/成果の改変、IO失敗、期限外readerは拒否する。欠損、未対応の修正版/operation承認/provider照合、未知policy/schemaと累積証明上限は元資料を保持して保留する。未対応の後続authorityより前に既知台帳の不正構造を隠さない。
- `ledger_review_inputs_only` は台帳と固定Reviewの入力照合である。元signed runtime index/schedulerとowner終了、修正版、反映/undoの全履歴はまだ合成していない。`operationalState:null`、`semanticState:held` と全操作権限falseを維持し、全体の `task_ledger_review` も解消しない。通常UI/CLIへ完全なTask復元として公開しない。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `review-shared-initial.log` | 29/29成功、exit0、10980.7473ms | 共有human判定5件と既存Review回帰24件。元scope/日時、後日の指摘、agent correction、改変署名/取消/末尾を確認 |
| `shared-live-regression.log` | 68/68成功、失敗/取消/skip0、exit0、766497.254ms | ledger9件・runner54件・共有Review5件。通常binding/dispatch/request、要求/観測、不明結果、停止、修正版、固定検証とadmissionの回帰。以降live helperの変更なし |
| `ledger-pure-current-final.log` | 8/8成功、失敗/取消/skip0、exit0、44364.0363ms | 元root不在の実HMAC、Task/Review受入・取消・指摘、request/settingsの改変・re-signした別scope・成果/preview/Review path改変、欠損、5経路の不正human UUID、未知Reviewと後続の不正payload、未知承認より後の不正binding、末尾/重複/上限/失効 |
| `native-retained-reader-final.log` | 1/1成功、失敗/取消/skip0、exit0、13559.5737ms | 通常indexedで実行・固定検証・受入・指摘を保存した隔離Taskを停止後にbackup/restoreし、元setup/Vault/repo不在で公開wrapperを読む。元planner/compilerとTask/Review入力を認証し、全権限false、session失効、全archive/元bytes不変を確認。追加provider turn0 |
| `typecheck-current-final.log` | server noEmit exit0 | 最終sourceの型検査 |

通常経路全体の `ledger-native-initial.log` は900,000ms上限でcancelled1、pass0、actual exit1（総時間1,037,022.4512ms）。同じfixtureの台帳にはworker完了・固定検証・Task/Review受入と利用者の指摘が残ったが、HTTP取消→Task通知→復元の全体成功は未成立。期限後に残った隔離serverのPID/parent/preloadを照合して停止し、fixture `E:\Negi-Teams\.qa-temp\negi-authoring-mBJE16` と失敗ログを保持した。初回processは後のUUID/未知Review修正・native試験のHTTP abort/cleanup境界強化より前のsourceを読み込んでいる。最終sourceで通常操作全体を再成功したとは扱わない。

保持した停止fixtureを使う最初の限定読取 `native-retained-reader.log` はReview pathの形式差で1件失敗・exit1（9895.652ms）。実writerのplain pathとmanifestのhash付き参照の契約を確認し、readerとpure fixtureを修正した。最終限定読取は元の受入と指摘を照合したが、通常HTTP取消は確認していない。合成planner/worker turnは計2、実モデル/provider0であり、全体timeoutをこの限定成功へ置き換えない。

初期の型誤記とpure fixtureの検証時scopeの失敗もpacketへ保持する。独立監査のP2二件（不正UUIDの分類、未来Reviewの互換）を修正し、両者と実writerのplain path契約の限定再確認は問題なし。revision/旧別writerのpath alias、元scheduler/ownerを含む全authorityの監査は今回の限定確認に含まない。集合は重複加算しない。総試験時間は起動・署名・照合を含むため単一操作のlatencyへ置き換えず、通常一巡・取消経路・待ち時間は常用化の未解決条件として残す。

実モデル/実provider、実利用者の保存領域移動、実機、常用受入、commit/push/公開は今回0。packetのpreimagesと差分で今回の所有範囲だけを戻せる。先行dirty、元鍵・保存データ、全26 Python sourceを保持する。

### 次に残る条件

元signed runtime index/scheduler・owner終了をTaskへ照合し、成果修正版・provider結果照合/operation承認と反映/undoの履歴を対応経路へ合成する。新index/authority、新Task追記、元資料不足/外部参照、必要なundo退避object、復旧UI/性能を含む稼働restoreを閉じる。その後のR2実モデルによる通常UI一巡、R3自由なモデル/担当/統括変更・自然文修正、tools/並列、Windows/M3全画面/実機、2 repo・5作業日・10実Taskの常用受入を保持する。全体ゴールはACTIVE。

## 2026-10-11: 元compilerの資料選択と依存closureのarchive照合

証拠packet: `E:\Negi-Teams\.qa-temp\archive-compiler-selection-20261011\`。[計画版52](negi-teams-codex-replacement-plan.md)のR1を進めた。元stageの資料選択を同じarchive sessionへ合成した。稼働restoreとCodex代替の常用合格は未完了である。

### 変更と互換性

- 新しいpure reader `archivedTaskCompilerSemantics.ts` は、六sourceの既知hash、CPython 3.12/cache tag・optimize 0、元の署名付きinventory・元raw資料・Knowledge選択を前提として元stageを照合する。stageのcode/sol/14,000文字・任意Task除外・private拒否・元Task必須指定を固定し、必須依存closure、検索語のPython whitespace/casefold、5/3/1の順位とID順、role除外、依存先全文への昇格、各候補の文字予算、最終context全bytesを再構成する。文字数はUTF-16長ではなくPythonと同じUnicode codepoint数を使う。
- current→元のhistorical Lesson置換→staged Taskのeffective universeを元raw identityへ照合する。KnowledgeのHMAC認証結果だけでhistorical modeを有効にせず、元inventoryのflagを使う。元のpin外のmanaged Lessonは候補から除外し、未証明の適用権限を必須依存へ流用しない。current modeのsource_versionsは当時のraw version/hashに照合する。
- `archivedTaskContract.ts` へ接続し、成功した `compiler_semantics` 条件だけを解消する。元候補raw bytes不足・inventoryなし・未知処理/runtime・非対応表現・証明予算超過は理由付き保留。後日の本文へ置き換えず、改変・IO失敗・session失効は拒否する。renderは129回/累積32MB以下で、既存のraw資料・parserの上限も維持する。
- 保存Python、元root、現在journal、providerを実行しない。元絶対参照先の存在、planner、全Task ledger/Review受入、cache/復旧writerの実行互換は別の証明である。全体は引き続き `fixed_contract_inputs_only` / `held`、実行・受入・反映・undoはすべて不可。完全なTask reader/CLI/通常UIと稼働restoreは未公開である。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `pure-final.log` | 9/9成功、失敗/取消/skip0、2473.9156ms、exit0 | 順位、role/任意Task、closure、pin、astral文字予算、改変、候補/overlay欠落、未知policy、必須資料超過、live/historical Lesson。trusted CPython 3.12の現行export/buildと8変種が一致 |
| `native-fixed-final.log` | 4/4成功、失敗/取消/skip0、126249.7685ms、exit0 | 本物の隔離human/Knowledge署名、選択後の失効/別Lesson、backup/restore、元root不在。対応済みinventoryだけ選択認証し、inventoryなし/legacy/欠けた未選択原文は保留。bytes不変/期限外拒否、provider呼出0 |
| `native-indexed-final.log` | 二件中1成功/1失敗、取消/skip0、329719.0054ms、exit1 | 通常起動の一件は一時repo削除のEBUSYが終端errorとなり、本体結果を成功認定しない。別の欠損request/provider保留回帰一件は成功 |
| `native-indexed-diagnostic.log` | 0/1成功、失敗1、取消/skip0、245674.5147ms、exit1 | 失敗時にfixtureと本体errorを保持する後処理で、旧 `knowledge_selection` 保留期待値の誤りを確認した |
| `native-indexed-accepted-final.log` | 1/1成功、失敗/取消/skip0、236036.5115ms、exit0 | 修正後の通常indexed起動→合成提案→本物の隔離human Task確定→backup/restore→元setup/Vault/repo不在。同じarchiveでplanner・Knowledge・compiler選択を照合。欠損stage保留、全bytes不変/期限外拒否、合成統括turn1・実モデル/provider0・worker turn0 |
| `typecheck-final.log` | server noEmit、exit0 | 最終server sourceの型検査 |

pureの8変種はalgorithm比較で、Knowledge authorityは既に認証した入力として渡す。この8変種自体は元HMAC chainやnative archive全体の検証ではない。historical flag trueの原Taskと後日変わったcurrent Lessonの組合せはpure/native algorithm比較の証拠であり、新しいend-to-end HMAC restoreは未確認。現在の通常authoringは元flag falseを保存し、その経路はnativeで確認する。runtimeはCPython 3.12 family対応で、単一のsys.version全文に固定していない。

通常起動一件の初回ではcleanupのEBUSYが本体errorを隠したため、失敗時はfixtureを保持して元errorを返す試験へ修正した。診断再実行ではKnowledgeが既に認証済みなのに「未認証で保留」を求める先行期待値が残っていた。認証statusと `knowledge_selection` 解消を明示確認するよう修正した。この期待値修正のために製品の判定を緩めていない。両失敗ログと診断fixtureを保持する。

独立read-only監査は未解決P1/P2なし。担当は変更・試験・provider呼出を行っていない。親は実差分を確認した。初期8/8とLesson追加後9/9の集合は最終9件へ重複加算しない。通常起動の失敗二回と修正後一回も合算しない。全26 Python sourceと、最終試験に使った五つの実装/test sourceをhash不変で保持した。開始した試験childはすべて終端結果まで待った。

実モデル/provider・実利用者の保存領域移動・実機・常用受入・commit/push/公開は今回0。元鍵・署名・保存データ・先行dirtyを保持し、packetのpreimagesと差分で今回の所有範囲だけを戻せる。

### 次に残る条件

元Taskの全ledger、固定Reviewと受入/取消/修正を同じsessionへ合成する。元raw不足/絶対参照先、未対応manifest/Knowledge/planner/処理形式、元Windows path規則、新index/authorityと追記、必要な外部undo参照、復旧UI/性能を含む稼働restoreは残る。R2通常画面の実作業一巡、R3自由なモデル/担当/統括変更・自然文修正、tools/並列、Windows/M3全画面/実機、2 repo・5作業日・10実Taskの常用受入を維持する。全体ゴールはACTIVE。

## 2026-10-11: 元Knowledge承認とTask選択のarchive照合

証拠packet: `E:\Negi-Teams\.qa-temp\archive-knowledge-selection-20261011\`。[計画版50](negi-teams-codex-replacement-plan.md)のR1を進めた。対応済み保存処理の元署名履歴と選択Lessonを同じarchive sessionへ合成した。稼働restoreとCodex代替の常用合格は未完了である。

### 変更と互換性

- `archivedTaskKnowledge.ts` は元Knowledge/authoring/vault/contractのsource hashとCPython 3.12を確認するpure reader。元鍵、24KBの各HMAC envelope、候補からの連続版、previous hash、path/project/source refs/source versions/origin/run ID、状態遷移時の本文/fields/分類を照合する。選択されたmanaged Lessonだけの完全chain、最後のactivate、元全文/hash/path、Task分類、contextの全ID順序とLesson集合を確認する。
- 歴史的読取では元の承認とTask分類を使う。元Pythonと同じく、その読取だけのために現在のsource_versionsへ照合せず、新しいLessonや後日の失効を選択へ混入させない。新dispatchの現在の失効/資料版確認は既存経路に残る。optional候補の順位・全compiler意味は今回の証明に含めない。
- `archivedTaskApproval.ts` / `archivedTaskContract.ts` へ接続し、成功した場合だけ `knowledge_selection` を解消する。現行compiler manifest形式で処理hash/runtimeが未知の場合は、selection/鍵layoutを解釈する前に元承認とraw入力を保持した `approval_inputs_only` / `held_unknown_knowledge_policy` を返す。未来のmanifest schema自体は既存inventory readerの未対応形式であり、この保留の保証範囲に含めない。
- Windowsの元 `normcase` はOSのLCMap規則を使い、その規則はarchiveに固定されていない。slashとASCII case差、同一の非ASCII文字を持つpathは比較し、非ASCII文字が異なる場合は `held_knowledge_path_policy` として認証しない。Node ICUの小文字変換で当時の同一Vaultを推測しない。
- selection 400KB、context IDs/lessons各200、receipts 1000、各envelope 24KBの上限を守る。期限外session、改変、IO失敗は拒否する。保存Python・現在journal・provider・元rootへアクセスせず、実行/受入/反映/undo不可と全体のheldを維持する。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `pure-final.log` | 修正後8/8成功、失敗/取消/skip0、4679.4786ms、exit0 | 元実装hash、完全chain、改変/欠損/正しく再署名した不正遷移、原文/鍵/分類/context、空選択、通常のnested Lesson、失効、未知policy、Windows非ASCII保留。CPython 3.12の現行trusted readerと8変種の結果も一致 |
| `native-final.log` | 修正後1/1成功、失敗/取消/skip0、33453.2665ms、exit0 | 本物の隔離human Task/Knowledge署名→選択後の失効/別Lesson追加→backup/restore→元setup/Vault/repo不在で元選択を認証。全archive/元file bytes不変、期限外拒否、provider呼出0 |
| `typecheck-final.log` | 修正後server noEmit、exit0 | 最終sourceの型検査 |

native一件内のfuture manifest source/selection schemaは、正しく署名した人工bytesをread-only IOに渡す追加比較であり、未来形式をnative保存処理で生成した試験ではない。鍵layoutを読む前の保留、元承認/raw bytes保持、fixed source nullを確認する。archive読取では保存compilerを実行せず、fixture plannerの出典は引き続き保留する。

独立read-only監査のP2二件（未知policy前の早い解釈、Nodeに依存した非ASCII path変換）を修正した。修正後の監査は未解決P1/P2なし。親は実差分を確認した。修正前のpure六件/七件とnative二回はログを保持し、最終集合へ重複加算しない。native最終版は両修正とfutureケース追加後のsourceをloadした。

実provider/実利用者の保存領域移動/実機/常用受入/commit/push/公開は今回0。元鍵・保存データ・先行dirtyを保持し、今回のpreimagesと差分から所有範囲だけを戻せる。

### 次に残る条件

全compilerの選択/閉包/順位・全Task ledger/Review受入/取消/修正を同じ読取へ合成する。元資料不足/絶対参照先、未対応planner/manifest/Knowledge形式と元Windows path規則、新index/authority、新規追記、必要な外部undo参照、復旧UI/性能を含む稼働restoreは残る。その後のR2通常画面の実モデル一巡、R3モデル/担当/統括変更と自然文修正、tools/並列、Windows/M3全画面/実機、2 repo・5作業日・10実Taskの常用受入を保持する。全体ゴールはACTIVE。

## 2026-10-11: 元planner出典のarchive照合

証拠packet: `E:\Negi-Teams\.qa-temp\archive-planner-provenance-20261011\`。[計画版48](negi-teams-codex-replacement-plan.md)のR1を進めた。元Taskを作った統括の署名付き会話・提案時設定と固定turnをarchive内で照合する。稼働restoreとCodex代替の常用合格は未完了である。

### 変更と互換性

- `taskPlannerEvidence.ts` と `taskPlannerDraftArtifacts` / `assertTaskPlannerFinalBinding` へ、既存live readerの比較条件を共有化した。元receipt・Task契約/計画/proposal・資料closure・設定版・role/catalog・account/model/effort・会話digest・turn入力hash/返却IDを照合する。live側のoriginal filesystem確認、前後再読、元署名/設定読取と実行時のadmissionを保持する。
- `archivedTaskPlanner.ts` は同じnative archive sessionから元署名鍵/96KBのV2 planner receipt・role/catalog・元設定版を読む。提案時のcoordinatorは変更せず、最終implementerのTask overrideは元registry/catalogで検証する。現在のモデル・provider catalog・旧rootへfallbackせず、保存Pythonを実行しない。
- native `conversation_state` は既存のarchive historyの全Master・stage/runtime DB・元native identity・bootstrap・HMAC/head/chain/materialization照合を共有する。SQLiteはread-only/immutableで、sidecarは拒否する。新 `readConversation` は固定した元setupのnamespaceで正確なMaster/request IDを選ぶ。後の署名済みownerは過去の提案を消さず、不明owner/未保存index/欠損stage/turnは保留する。
- custom participant、v1 planner、legacy storageは対応済みV2/indexed証拠として扱わず、元署名と理由を保持する。欠損したrequest/providerの物理読取より先に、署名付きindexの保留を判定する。存在する資料/turnの改変・IO失敗・session失効は保留で隠さず拒否する。
- 元Taskの固定契約readerへ合成し、成功した場合だけ `planner_origin` を解消する。`fixed_contract_inputs_only` / `held` と実行・受入・反映・undo不可を維持する。Knowledge選択、全compiler、全Task/Review台帳が未証明のまま操作権限を作らない。完全なTask reader/CLI/通常UIは未公開である。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `planner-focused-initial.log` | 6/6成功、失敗/取消/skip0、202884.7787ms、exit0 | 新pure四件と既存live二件。元署名・設定/資料/role/catalog・Task override・モデル選択/再選択/再起動とstale承認拒否。後述P2修正前の集合で、最終五件へ加算しない |
| `native-initial.log` | 1/1成功、失敗/取消/skip0、348601.5639ms、exit0 | 通常indexed起動の合成protocol提案→本物の隔離human Task承認→backup/restore→元setup/Vault/repo不在のplanner出典照合。欠損stageは署名原文を保持して保留。既存history、期限外拒否、全archive/元file bytes不変も確認。実モデル0・合成統括turn1・worker turn0 |
| `pure-final.log` | 修正後5/5成功、失敗/取消/skip0、1076.5087ms、exit0 | P2修正後のplanner全体。request/provider各欠損と署名付きruntime保留を先に判定し、元receipt/draftを保持する。元設定の後日変更、実Task override、改変/非終端/旧形式/失効も確認 |
| `native-focused-final.log` | 修正後2/2成功、失敗/取消/skip0、164373.7915ms、exit0 | 実index/native pinでrequest/provider各物理欠損を保留。既存の偽造stage・欠落bootstrap・SQLite sidecar拒否回帰も確認 |
| `typecheck-accepted-final.log` / `ast-pins-final.log` | 最終server noEmit・Python AST二件/helper SHA pin照合、exit0 | 最終sourceの型・構文・trusted helper版を確認 |

上の通常起動一件は、P2の読取順修正前にTS moduleをloadした。happy/欠損stage入力は修正の影響を受けず、修正後の欠損turnはnative selector/pinとpure planner合成を分けて確認する。全native Taskを最終sourceで再実行したとは扱わない。Task overrideはpure/liveで確認し、このnative一件の最終implementerは提案時と同じである。最大履歴の性能・legacy plannerの完全復元は未検証である。

独立read-only監査で、欠損request/providerをindexの保留判定前に読んでTask archive全体を例外終了するP2を検出した。順序を修正し、元承認/計画の保持を追加検証した。修正後の監査は未解決P1/P2なし。初期pureのprofile配列順誤認による三失敗、その診断四失敗、override引数を修正する前の四成功は履歴として保持し、最終成功へ混ぜない。親が実差分を確認し、独立担当は試験を重複実行していない。

実provider/実利用者の保存領域移動/実機/常用受入/commit/push/公開は今回0。packetのpreimagesと差分から今回の所有範囲だけを戻せる。先行dirtyと元保存データを保持し、元Taskを再署名しない。

### 次に残る条件

元raw不足/絶対source参照先、未対応planner/legacy形式、Knowledge承認/候補選択、全compiler意味、全ledger/Review受入・取消・修正を合成する。必要な外部undo object、新index/authorityと新規追記、復旧UIと性能を含む稼働restoreを閉じる。その後のR2実モデル/利用者一巡、R3自由なモデル/担当/統括切替と自然文修正、日常tools/並列、Windows導入/更新・M3全画面・実機/性能、2 repo・5作業日・10実Taskの受入を保持する。全体ゴールはACTIVE。

## 2026-10-11: 元raw資料・Task契約・context本文のarchive照合

証拠packet: `E:\Negi-Teams\.qa-temp\archive-note-rendering-20261011\`。[計画版47](negi-teams-codex-replacement-plan.md)のR1部品を進めた。必要な稼働restore、通常画面の実モデル一巡、Codex代替の常用合格は未完了である。

### 変更と互換性

- `vaultNoteBytes.ts` は認証済みbytesだけから元VaultのUTF-8/BOM・2MB・Properties・version/date・条件付きLessonを解析し、Pythonのstrip/splitlines/JSON/renderingを再現する。対応する元vault/Task exporterのsource hashとCPython 3.12を明示する。保存Python・旧root・参照先fileは開かず、未知の元処理と非対応表現は理由付き保留にする。
- `archivedTaskNoteSemantics.ts` は元Task本文の唯一のJSON契約からsourceの固定dataを照合する。escaped duplicate key、float/exponentの整数limit、資料改変を拒否する。記録されたcontextのfull/metadata、任意資料の依存先全文、条件付きLesson、順序、本文、manifest/hash/token footerを再現する。候補順位とKnowledge選択は `recorded_manifest_only` として別確認に残す。
- 同一native archive session内で、署名済みinventoryのcurrent/effective行に元hashのraw bytesがあればmetadataへ照合する。staged Taskとfixed historical Lessonは固定入力、その他はarchive Vaultから読む。後日変更した未選択資料は元内容で補わず `missingOriginalRows` を返す。新資料版を元署名の証拠へ使わない。
- 既定の通常/legacy sourceチェックは維持する。対応済みarchive policyだけ完全なparserを渡し、元の「01」/Unicode十進版やUnicode delimiterを正しく照合する。parser metadata一致だけでは元の絶対source参照先を認証しない。
- 保存runtimeの整数変換桁上限が未固定のため、640桁を超える版文字列は理由付き保留にする。宣言/context sourceでの型付きUnsupportedも、元承認を保持した `approval_inputs_only` へ戻し、未証明のsource/contract等はnullにする。通常の改変・IO失敗・期限切れは伝播する。依存文字列はPythonのcodepoint順、pathの重複は元casefoldへ一致させる。
- 追加のraw inventoryは重複/欠損をmemoizeし、32行・8MBまでを読む。全raw noteは128件・16MB、context再生成は32試行までに制限する。追加照合の上限超過は不足理由と `held_proof_budget` を残し、必要な元contextの照合を優先する。最大容量の性能合格ではない。
- 結果は `fixed_contract_inputs_only` / `held`、実行・受入・反映・undoはすべて不可。対応済みの契約/contextとraw metadataの条件だけを解消し、planner・Knowledge・全compiler・全ledger/Reviewの保留は保持する。完全なTask reader/CLI/通常UIは未公開である。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `pure-budget-final.log` | 23/23成功、失敗/取消/skip0、8800.9882ms、exit0 | 元のtrusted Pythonとのparse/render比較3、raw Task/context/inventory意味8、共有source guard5、producer inventory7。Unicode/Malayalam・週日付・長い版の保留・桁上限・codepoint整列/path alias、proof budgetと元defaultを確認 |
| `native-note-final.log` | 先行4/4成功、失敗/取消/skip0、132954.4086ms、exit0 | 隔離した本物のhuman承認と元署名でbackup/restore。元setup/Vault/repo不在のstaged Knowledge、inventoryなし、legacy、後日変わった未選択資料。archive bytes不変、期限外reader拒否、provider呼出0。下の修正後一件と重複加算しない |
| `native-budget-final.log` | 2/2成功、失敗/取消/skip0、20859.4008ms、exit0 | mock IO一件で100行の重複current/effective、32 stat上限、8MB、欠損memoize、改変IO拒否。修正後のnative staged Knowledge一件で型付きUnsupportedの承認保持/null固定入力/全操作不可も確認。四互換ケースのうちこの一件を最終sourceで再確認した |
| `casefold-parity-final.log` | 1,112,064 Unicode scalarで差0、exit0 | CPython 3.12の全casefoldと最終helperを照合。Task受入/製品テスト件数へ加算しない |
| `typecheck-accepted-final.log` | 最終server noEmit、exit0 | 最終sourceの型検査 |
| `oracle-unavailable-initial.log` / `oracle-invalid-setting-final.log` | 未導入は1成功/2明示skip・exit0、不正指定は期待するNode exit1 | `NEGI_TEST_PYTHON_312` で指定または自動検出し、CPython 3.12/cache tag/Unicode 15を確認。別PCで通常テストを固定pathのENOENTにしない。native parityの合格件数へ加算しない |

先行native四件の入力はASCII ID/通常日付であり、実行中に修正したTSのUnicode table/dateはその入力へ影響しない。retained native Pythonは開始前から固定した。後のbudget/Unsupported/Unicode整列修正は上の最終部品・IO試験とstaged Knowledge一件で確認した。残る三互換ケースは先行ログを保持し、全native試験を再実行したとは扱わない。native plannerはfixture専用participantであり、実Masterの出典証拠ではない。

親の差分確認で、Pythonが受けるUnicode Properties行終端とJS dotの違い、末尾high surrogateの検出漏れ、weekday省略のISO週日付、host Node Unicode 17と元Python Unicode 15のcasefold差55件を修正した。casefold全1,530 nonidentity mappingを元版へ固定した。独立read-only監査の固定Python path、整数変換上限/Malayalam、無制限の資料照合、Unicode整列/path重複の指摘も修正した。最終監査は残存P1/P2なし。workerの初回Windows loader path失敗、先行成功ログ、初期casefold差、`typecheck-budget-final.log` の型推論失敗exit2を保持する。型修正後はexit0。surrogateのoracle tracebackは想定したnative拒否の証拠であり、最終試験失敗ではない。

実provider、実保存領域/元鍵の移動、実機、利用者受入、commit/push/公開は今回0。今回のpreimagesと差分で所有範囲だけを戻せる。先行dirtyと元保存データを維持し、元Taskを再署名しない。

### 次に残る条件

元raw不足/絶対source参照先、planner会話出典、Knowledge承認/選択、全compiler意味、全ledger/Review受入・取消を合成する。必要な外部undo参照物、新index/authorityと新規追記、通常UI、容量/性能を含む稼働restoreを必要な範囲で閉じる。R2の実モデル・利用者一巡、R3の二profile/担当/統括切替と自然文修正、日常tools、Windows導入/更新・M3全画面・実機/性能、2 repo・5作業日・10実Taskの受入を保持する。

## 2026-10-11: 新Taskの署名付き依存inventoryと既存承認の再読

証拠packet: `E:\Negi-Teams\.qa-temp\archive-dependency-inventory-20261011\`。[計画版45](negi-teams-codex-replacement-plan.md)のR1へ、新規human承認時の全候補資料metadataを保存し、後日のTask再読とarchiveへ照合する処理を接続した。稼働restore、通常画面の実モデル一巡、Codex代替としての常用合格は未完了である。

### 変更と互換性

- native compilerのbefore/after source・処理版・Knowledge authority fence内で、current/effectiveの全候補metadata、required seed・依存closure、context参照とdigestを捕捉する。private/inactive/対象外/Derived/Archiveの候補もmetadataへ記録するが、private本文をcontextへ追加しない。canonical UTF-8 JSON・400KB以内の `dependency-inventory.json` を元compiler/Knowledge参照とstaging authority版2へ結び、human承認のdataへ固定する。
- 新規preview/confirmではfreshな全inventory一致を要求し、未署名の候補から非選択rowを抜く改変も拒否する。署名済みTaskの再読は元inventoryと必須・context参照資料を照合する。後日の無関係なTask追加、非選択資料の編集/削除・増加を元承認へ混入させず、新しい必須資料や参照変更は拒否する。通常native source/export、Git、設定/model pin、planner/Knowledge等の既存guardとartifact再読を保持する。
- inventoryなしの旧human署名とauthority版1は元の形式で読む。古いTaskへ新しい資料を補充・再署名しない。Knowledgeの失効・固定選択の診断を新inventory比較より前に保ち、両方を公開前に確認する。
- archiveは同じnative pin sessionで元inventoryのhashと対応済みmetadata policyのclosureを照合する。`authenticated_producer_metadata` はproducer表現の認証であり、raw資料全体の独立parser認証ではない。元raw資料/parser・本文rendering、planner会話出典、Knowledge/compiler意味、全ledger/Reviewを保留にする。未知schema/parser、inventoryなしの旧Taskも不足を保持し、結果は引き続き `fixed_contract_inputs_only` / `held`、全操作権限falseである。
- nested/日本語/空白を含む資料とunmanaged Lessonの固定選択・archive読取を正本の安全な相対pathへ合わせた。managed Knowledge receiptの制約は変えない。新inventoryを使うIPCだけ合計3MBにし、source2MB・inventory/Knowledge各400KB・context14,000字を別に検証する。旧flagsなしのIPC500KBは維持する。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `python-inventory-knowledge-accepted-final.log` | 17/17成功、30.136秒、exit0 | inventory11件とKnowledge6回帰。全候補/closure、非選択変更・大量の無関係な追加、公開後再読、改変/競合/私有/別project拒否。nested/Unicode/空白のSpecとLesson、path alias拒否、open→固定選択→inventory→current/historical再読。IPC部品は合計約563KBのsynthetic stdout、旧上限維持、3MB超拒否を確認 |
| `inventory-accepted-final.log` | 5/5成功、759.6663ms、exit0 | pure metadata policy、必須seed/依存欠損、private/foreign、元epoch/fence/canonical bytes、未知parserのarchive保留/live拒否 |
| `native-authority-archive-accepted-final.log` | 10件中8成功/2試験入力失敗、170317.4391ms、exit1 | 最終sourceの元署名/model pin、欠損inventory・非選択row省略拒否、別Task追加後再読/新必須拒否、Knowledge失効/承認再試行、full contract/plan/event拒否、legacy archive。nested unmanaged Lessonの入力が元queryに一致せず、archive二件の追加assertが失敗した。次の二件で修正後を確認 |
| `native-nested-knowledge-archive-final.log` | 2/2成功、31186.987ms、exit0 | fixture本文へ元objectiveを含め、実human承認・backup/restore・元root不在でnested Lessonの固定原文を読む。新inventory/旧authority1、元署名/設定/model pin/bytes、all capabilities false、provider呼出0を確認 |
| `native-authoring-final.log` | 2/2成功、215085.5387ms、exit0 | 通常authoringのsaved review→human承認→応答喪失/再開とTask実装担当の再選択・再起動・stale承認拒否。後の診断/path/IPC修正前の候補ログであり、新nested経路の証拠へ使わない |
| `typecheck-accepted-final.log` | 最終server noEmit、exit0 | 最終sourceの型検査 |

native十件と修正後二件は同じ十ケースの証拠であり、12件成功へ合算しない。旧authority1とlegacyの互換を保持する。nativeは隔離した本物のhuman署名・retained compilerを使うが、plannerはfixture専用participantで実Master出典ではない。IPCのsynthetic部品確認を、最大容量Taskの意味/性能や正常UIの受入へ換算しない。

先行 `native-authority-archive-final.log` は6/10成功・exit1、221945.6809ms。新必須Spec試験のdirectory作成漏れと、既存診断より先にinventoryが拒否した三件を修正した。`native-authority-archive-repaired.log` は9/10成功・exit1、166159.7419msで、実行中の親source編集をcurrent compilerが拒否した一件を含む。sourceを固定した `native-inventory-archive-stable-final.log` 四件はexit0だった。これらの候補ログ、後のnested query試験誤り、Pythonの初回module import失敗を保持し、最終成功へ重複加算しない。

workerの先行Vault22/compiler10/Knowledge6/inventory8、py_compileとcross-language結果は元tool終了報告に基づき `worker-preliminary-evidence.md` へ出典と制限を残した。永続worker stdout logはなく、後の最終sourceへ置き換えたり合算したりしない。実provider、実保存領域/元鍵の移動、実機、利用者受入、commit/push/公開は今回0。

独立read-onlyレビューで検出した三件のP2（inventoryのnested path、固定Lesson/Archiveのpath、IPC合計上限）を修正した。最終再監査は追加P1/P2なし、残存P2閉鎖と判定した。所有範囲は682→685files・17filesの変更、unexpected/removed/newWhitespaceなし、HEAD不変。元preimages、失敗/成功ログ、最終diffとhashをpacketへ保持する。

### 次に残る条件

当時の全raw資料/parserと本文、planner会話出典、Knowledge承認/選択、compiler意味、全ledger/Review受入・取消を合成する。外部undo参照物、新しいindex/authorityと追記、通常UI、容量/性能を含む稼働restoreを必要な範囲で閉じる。R2の実モデル・利用者一巡、R3の二profile/モデル・担当・統括切替、自然文修正と日常tools、Windows導入/更新・M3全画面・実機/性能、2 repo・5作業日・10実Taskの受入を維持する。producer metadataの認証だけでTask全体を実行可能にしない。

packetのpreimagesと最終diffで今回の変更だけを戻せる。先行dirty・元保存データ・元鍵を変更せず、旧Taskの再署名もしない。

## 2026-10-11: 元Taskのsource・固定contract・context資料のarchive照合

証拠packet: `E:\Negi-Teams\.qa-temp\archive-task-source-context-20261011\`。[計画版44](negi-teams-codex-replacement-plan.md)のR1へ、宣言されたsourceと固定contract/proposal/plan、contextの参照資料を照合する内部readerを追加した。Task確定当時の必須資料の網羅性、完全なTask意味検証、稼働restore、通常画面の実モデル一巡、Codex代替の常用合格は未完了である。

### 変更と互換性

- 通常Vault readerのsource schema・hash・frontmatter・project・元Task承認条件とcontextの必須full資料照合を共通helperへ抽出した。native側の元path/realpath/symlink照合、現在Vault全exportと全data比較、compilerの呼出は保持する。元条件はpreimage比較で一致した。
- 通常V2承認の固定input/contract/proposal/plan比較を分離した。live側は元staging authority、source/identity/contextの一致と、独立したplanner・Knowledge・compiler・署名照合を引き続き要求する。archive用の固定表現比較だけではTask権限を与えない。
- `archivedTaskContract.ts` は元承認/設定を読む同じnative pin sessionで、元sourceの宣言行と必須・任意のcontext行を元bytesへ照合する。staged Taskは保持済みtask.md、historical Lessonは固定knowledge.json、その他は登録済みarchive Vaultから読む。V2 contextのTask分類は署名済みbindingのoverrideへ照合し、Knowledge contextIdsはcontext全体の順序へ照合する。
- 旧contextにはfooter必須の契約がないため、本文に引用されたmanifest例示を実footerと扱わない。元parserと同じ末尾grammarがない場合は履歴を保持して `held_manifest_missing` とする。結果は `fixed_contract_inputs_only` / `held`、実行・受入・反映・undoはすべて不可。完全なTask reader/CLI/通常UIは公開していない。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `source-final.log` | 7/7成功、失敗/取消/skip0、41416.8744ms、exit0 | 共通source/manifestの四部品試験と既存Vault三回帰。元export、資料変更/metadata/Traversal/duplicateの拒否、現在必須資料変更の検出、Task範囲外編集の拒否 |
| `archive-contract-recheck-final.log` | 2/2成功、失敗/取消/skip0、52370.6465ms、exit0 | 本物の隔離human承認をbackup/restoreし、元setup/Vault/repo不在でstaged historical Knowledgeとlegacyを照合。必須資料と任意Lesson、固定contract/proposal/plan、元設定・元bytesを確認。改変source/署名/鍵・escaped readerを拒否、provider呼出0 |
| `footer-compatibility-final.log` | 5/5成功、失敗/取消/skip0、21014.1509ms、exit0 | 最終footer互換修正後のsource四件と実native legacy archive一件。署名済み旧本文のinline例示と末尾のmalformed markerを保持して保留。上の七件/二件と重複加算しない |
| `typecheck-footer-final.log` | 最終server noEmit、exit0 | 最終sourceの型検査 |
| `compatibility-final.log` | exit0 | 抽出前のsource条件・native IO/全export・context coverage・live staging・固定contract/proposal条件の一致 |

先行 `authority-focused.log` は7件中6成功/1失敗、135332.1486ms、actual exit1。staged sourceでtaskClassが省略されてもV2 compilerはcode overrideを使うため、archive context比較へ元bindingのTask分類を渡すよう修正した。同集合のpure staged/legacy二件、native元設定・署名等の拒否、24,001 byteの有効HMAC拒否、full contract/adopted/event拒否の五回帰は成功し、上の最終archive二件とは別の範囲である。

`typecheck-initial.log` は抽出後の未使用localでexit2、修正後はexit0。`archive-contract-final.log` は2件中1成功/1失敗、29543.2538ms、exit1。Lessonが任意context資料でmandatory sourceNotesに含まれないことを確認し、mandatory集合へ混ぜず、任意contextにも元hash/frontmatter照合を追加した。失敗と修正前の候補ログを保持し、最終成功件数へ加算しない。

native archiveは元human承認・元retained compilerを使うが、plannerはfixture専用署名participantであり実Master出典ではない。source部品fixtureも完全なVault parser/exportの証拠にはしない。実provider、実保存領域の移動/鍵変更、実機、利用者受入、commit/push/公開は今回0。

独立read-only監査で、legacy本文のinline/末尾manifest例示をfooterと誤判定する互換問題を確認し修正した。最終live sourceと実ログの再監査は追加P1/P2なし。ownershipは679→682files、所有範囲10filesの変更、unexpected/removedなし、HEAD不変。最終diff・hash・preimages・監査記録をpacketへ保持する。修正前のdiffは最終証拠に使わず、生成し直した `packet-final.diff` を使う。

### 残件と戻し方

当時のrequired universeはsourceNotesや後日のVault backupだけで再構成しない。次は新規承認で全候補資料inventoryをcapture fence内に保存し、元staging authority・human承認へhash付き参照を固定する。current/effective資料、virtual Task、historical Lesson、required seed/closureとoptional contextを分ける。既存Taskは再署名や保存Pythonの実行で不足を埋めず、元証跡と保留を保持する。

本文の再構成、planner会話出典、Knowledge承認/選択、compiler意味、全ledger/Review受入・取消、外部undo参照、新index/authority世代、新規追記、通常UI、容量/性能と稼働restoreは残る。その後の実モデル一巡、自由なモデル/役割/統括切替、自然文修正、tools/並列、Windows導入/更新・M3全画面・実機、2 repo・5作業日・10実Taskも継続する。

戻す場合はpacketの `preimages` と最終diffを使い、このpacketの変更だけを戻す。新source二件とtest一件を除く場合も、先行dirtyや後続編集を `git reset` で消さない。実保存データと元鍵は変更していない。

## 2026-10-11: 元Task承認・固定入力・compilerのarchive読取

証拠packet: `E:\Negi-Teams\.qa-temp\archive-task-approval-compiler-20261011\`。[計画版43](negi-teams-codex-replacement-plan.md)のR1へ元human承認・固定入力・保存compiler inventoryの内部readerを追加した。Task全体の意味検証、稼働restore、通常画面の実モデル一巡、Codex代替の常用合格は未完了である。

### 変更と互換性

- 通常authorityの元human receipt guardとcandidate data再構成をpure helperへ抽出した。元のfield/property順と比較条件をpreimageへ照合し、一致を確認した。live側のsource/Git/Vault/compiler/planner、元設定履歴、全data比較、元承認bytesの再読を保持する。
- `archivedTaskApproval.ts` は同じnative pin session内で元human HMACと署名済み設定履歴を読み、元model/effort、固定input/snapshot/context、選択Knowledgeの元鍵参照を照合する。結果は `approval_inputs_only` / `held` とし、実行・受入・反映・undoはすべて不可。完全なTask reader/CLI/通常UIは公開していない。
- `archivedTaskCompiler.ts` は元Taskのcompiler directoryと固定六source、64KB manifest、source各1MB、元hashとcompileFilenameを照合する。compileFilenameはmetadataとして保持し、元source rootを読まず保存Pythonを実行しない。runtimeは既知の型とmanifest全体上限を確認して元文字列を保持し、現在のruntimeとの互換やsource意味は `held_unverified` にする。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `approval-bound-final.log` | 3/3成功、失敗/取消/skip0、53071.4608ms、exit0 | 本物の隔離human承認をbackup/restoreし、元setup/Vault/repo不在でstaged Knowledge/legacyの元署名・設定・固定入力を読む。署名/鍵の改変とescaped readerを拒否。24,001 byteの有効HMAC envelopeはnativeとarchiveの両方で拒否。原本/復元bytes不変、provider呼出0 |
| `compiler-compatibility-final.log` | 5/5成功、失敗/取消/skip0、3942.99ms、exit0 | mapped IOのinventory部品試験。改変/欠落/別Task参照/非canonical/失効を拒否。未知runtimeの名称/tag/flagとmultiline version、4KB超の元filenameを権限なしで保持 |
| `typecheck-compatibility-final.log` | 最終server noEmit、exit0 | 最終sourceの型検査 |
| `compatibility.log` | 元guard/data順の一致 | 抽出前のhuman条件とcandidate field/property順を比較 |

`approval-focused.log` の初期5件、`approval-final.log` の先行archive2件、`compiler-final.log` の先行4件は上限/metadata修正前の候補である。最終件数へ重複加算しない。通常guardとpure比較の先行3回帰は修正後も同じsourceを使う。

native archiveのpositive二件は元human承認と元retained compilerを使うが、plannerはfixture専用署名participantであり実Master出典ではない。compiler専用五件はtrusted capture後にmanifest/sourceを組み替えたmapped IOで、実archive移設や利用者承認の証拠へ換算しない。実provider、実保存領域の移動/鍵変更、実機、利用者受入、commit/push/公開は今回0。

独立read-onlyレビューでarchive human上限が2MBへ拡張されていたP2、元filenameの個別4KB上限、unknown runtimeへの独自allowlistを確認し修正した。有効署名のままJSON末尾の空白で24,001 byteへ増やした隔離fixtureを、通常authorityと実backup/restoreのarchive readerで拒否した。source意味や未知runtimeの実行互換を検証済みとは扱わない。

最終source/docs/logの独立再監査は追加P1/P2なし。ownershipは676→679files、所有範囲10filesの変更、unexpected/removedなし、HEAD不変。最終diff・hash・preimages・監査記録をpacketへ保持した。初期 `current.diff` は修正前の候補であり、最終版は `packet-final.diff` を使う。

### 残件と戻し方

source/contract/contextの意味、元Task時点の必須依存資料集合、plannerの会話出典、Knowledge承認/選択、compilerの意味、全ledger/Review受入/取消を合成する。外部undo参照物、新index/authority世代、新規追記、通常UI、容量/性能と稼働restoreは残る。M3全画面、実モデル一巡、二つの実profile/統括引継ぎ、自然文修正、tools/並列、Windows導入/更新・実機、2 repo・5作業日・10実Taskも継続する。

戻す場合はpacketの `preimages` と最終diffを使い、このpacketの変更だけを戻す。三つの新source/testを除く場合も、先行dirtyや後続編集を `git reset` で消さない。実保存データと元鍵は変更していない。

## 2026-10-11: 元設定履歴のarchive署名読取

証拠packet: `E:\Negi-Teams\.qa-temp\archive-configuration-approval-20261011\`。[計画版42](negi-teams-codex-replacement-plan.md)のR1を進め、限定試用・日常開発の候補・継続利用による常用合格の到達条件を整理した。R1〜R7全体、稼働restore、通常UIの実モデル一巡、Codex代替の常用合格は未完了である。

### 変更と互換性

- 通常setup署名とconfiguration historyの解釈を `savedProjectConfigurationEvidence.ts` へ抽出した。元のproperty順・hash・元human承認・連続版・未公開proof/pending・model registry履歴・execution IDの不変条件を保持する。通常wrapperのnative bounded read、writer、recovery、Git/source、admissionは維持する。元bodyをIO/call名だけ置換した内容と比較して一致を確認した。
- `archivedProjectConfiguration.ts` は同一native pin sessionの元logical rootと元鍵で読む。初期化補助storeのdirectory/元32byte鍵確認も旧native setup readerと合わせる。`settings` CLIは前後verifyの間にphysical storeを開く方式から、全archiveを保持するmapped readerへ変えた。終了時全再照合と実child closeまで待ち、結果形式と実行/反映/undo不可を保持する。
- 計画は役割/作業テンプレート・profile・割当・provider adapter・能力catalog・権限/検証を分ける。対応adapter内の新modelは設定追加で扱い、進行中の作業と統括は明示した引継ぎで変更する。モデル名を作業分解へ固定しない。追加role/provider/hot applyの実装完了記録ではない。

### 実ログと検証

| ログ | actual結果 | 範囲 |
|---|---|---|
| `focused.log` | 6/6成功、失敗/取消/skip0、99823.2368ms、exit0 | V1/V2署名履歴・profile復帰・元Task設定保持・pending/改変/欠落拒否・setup stale拒否・隔離indexed backup/restore/CLI |
| `archive-final.log` | 最終1/1成功、失敗/取消/skip0、52790.8245ms、exit0 | 補助store確認追加後の最終mapped reader。元setup/Vault/repo不在、元署名/設定/空folder/ADS保持、CLI結果、全archive bytes不変 |
| `typecheck-final.log` | 最終server noEmit、exit0 | 最終sourceの型確認 |

先行6件のarchive一件は補助store確認追加前であり、最終1件へ加算しない。共有validatorを使う先行5回帰のsourceは追加後も同じである。型検査は再実行後の結果を採用する。実provider、実保存領域の移動/鍵変更、実機、利用者受入、commit/push/公開は今回0。

独立read-only監査で最終の元署名/順序/上限/CLI形状/native pin/logical root/補助storeを確認し、blocking findingなし。補助storeまたは鍵だけを欠損させる専用negative testは未確認で、基盤のarchive破損試験と直接確認から非blockingと判断した。最終ownershipは674→676files、変更は所有範囲10files、unexpected/removedなし、HEAD不変。最終diffと戻し用preimageをpacketへ保持した。

### 残件と戻し方

元Task human承認・source/contract/context・plannerの会話出典・Knowledge承認/選択・保存compiler inventory・全ledger/Review受入の合成、外部repo参照物、新index/新規追記、通常UI、高容量性能は残る。元Task時点の必須資料の網羅性を復元時点のVault一覧だけで証明しない。欠損/未対応を保留し、元署名の書換えや保存Pythonの実行で補わない。M3全画面/実端末受入、二つの実profileと統括変更、自然文修正、tools/並列、Windows導入/更新、2 repo・5作業日・10実Taskは継続する。

戻す場合はpacketの `preimages` と最終diffを使い、このpacketの変更だけを戻す。既存dirtyを `git reset` で消さず、二つの新pure/mapped readerだけを除く。実保存データと元鍵は今回変更していない。

## 2026-10-11: 元承認の比較処理とM3主画面の整理

証拠packet: `E:\Negi-Teams\.qa-temp\archive-approval-main-ui-20261011\`。[計画版41](negi-teams-codex-replacement-plan.md)のA/R1とB/R2の表示を進めた。稼働restore、通常UIの実モデル一巡、Codex代替の常用合格は未完了である。

### 変更したもの

- `versionedTaskApprovalEvidence.ts` へ元設定履歴のscope、model catalog/pin、原Knowledge鍵参照、source/plan/proposal/context/staged authorityのbyte比較とcandidate再構成を抽出した。live側はnative path/Git/Vault/compiler、独立planner、全inputの前後再読、新規checkout/source制約を保持する。純比較は署名・planner会話・全ledger・Knowledge/compiler semantic authorityを与えない。
- 実隔離fixtureで元human承認を確定して原artifactを保持し、元setup/Vault/repoを移動してpure比較を行う。staged Knowledgeとlegacyのcandidate data/preview hashは元receiptと一致し、任意の元model/effort・planner参照を保持した。履歴/固定bytes/Knowledge鍵/staged欠落は拒否する。合成planner participantであり、完全なarchive Task readerや実providerの証拠ではない。
- main UIの `style.css` の旧色/controlを共有token aliasへ移し、`expressive.css` の重複primitiveを整理した。workbenchの主操作/判断とチーム、会話、使用状況を共通surfaceへ揃える。DOM ID、機能コード、hidden、capabilities、drawer focus/inert、下書き/接続状態を保持した。`index.html` はpreimageと一致する。

### 実ログと検証

各processのactual終了を観測し、重なる候補を受入件数へ加算しない。

| ログ | actual結果 | 範囲 |
|---|---|---|
| `approval-focused-initial.log` | exit0 / 重点8件、134173.5773ms | 新pure比較2件、旧model defaults変更後の原承認、writer/independent planner、改変/鍵/完全proposal、source/path、planner後のfresh再照合 |
| `approval-live-final.log` | exit1 / 2成功・1失敗、180802.7989ms | current-state closingとconcrete承認→checkout→runnerは成功。Knowledge key比較の順序回帰で元の早期拒否を失い、1件失敗 |
| `approval-recheck-final.log` | exit0 / 最終3件、54025.2889ms | pure比較2件と失敗したKnowledge履歴/失効/鍵置換1件。元compiler起動前の鍵比較を共有helperで復元 |
| `server-noemit-recheck-final.log`, `server-emit-recheck-final.log` | exit0 | 最終server型検査と外部outDirへのemit。通常compiled serverの実モデルE2Eは今回ない |
| `main-ui-expressive/client-noemit.log`, `vite-recheck-final.log`, `vite-alias-final.log` | exit0 | client型検査と最終layout修正後の外部Vite build。通常distを保持 |
| `ui-browser-report.json`, `ui-fixture-final.json` | browser実観測 / sends0 | 最終assets、実CSS幅1440×960/320×812、明暗、検索、会話、drawer、再接続、エラー復帰。console warn/error一覧は空 |

独立監査と回帰でKnowledge鍵の比較がretained compiler後へ移った問題を確認した。保存setup外の鍵を先に読む可能性もあるため、試験を緩めず元の順序へ戻した。最終browserでworkerのCSS整理から `display:grid` とoverviewの `flex:1` が欠落しPC幅を使わない問題を発見し、同じ単一block内へ復元した。候補の失敗ログを保持し、最終成功で置き換えない。

最後にlegacyの `--fg` aliasをrootのlight fallbackからworkspace内の現在themeへ移した。最終assets（CSS `index-BiUb2ycX.css`、JS `index-B7hmbCXH.js`）で1440px lightと320px darkを再確認し、foregroundは各themeのon-surfaceと一致した。`ui-alias-final-report.json` に文書幅、入力位置、空のwarn/error一覧を保存し、再起動した所有fixtureのsends0、process停止とport60364のlisten不在を確認した。先行のstate操作証拠は保持する。

最終PCはoverview幅1294.42px、summary/content/filtersがgrid、広幅drawer toggleは非表示。320pxでは文書幅320px、textarea bottom698.67px < 下部navigation top738px。drawerはstage/navigationをinertにし、Escape後はtoggleへfocusを戻す。下書きはdrawer/WS再接続/overview移動/取得失敗と復帰で保持した。検索は3件から該当1件へ絞り、復帰後は3件と空errorを確認した。使用状況は未取得の案内を確認したが、実使用量の表や実terminal/viewer操作の回帰ではない。

UIはpacket-ownedな静的buildと合成HTTP/WSで確認し、実provider/実saved setupへ接続していない。viewport overrideと所有tabを片付け、fixture process終了（操作停止exit1）とport58046のlisten不在を確認した。画像の初期 `main-1440-light.jpg` は実CSS1920pxの先行候補であり、最終1440pxは `main-1440-light-final.jpg`。Codex appの75% zoomに合わせたcapture clipで白い余白を除いた。実機safe-area/仮想キーボード、実モデル品質、利用者受入、全画面の合格とは分ける。

### 残件と保持

次にcandidateを元human承認/署名済み設定履歴、宣言的なsource/contract/context、planner出典、Knowledgeと保存compiler inventory、全ledger、Review受入/取消へ接続する。旧rootやcurrent設定へfallbackせず、保存Pythonをarchive内で実行しない。外部undo参照、新index/新規追記、稼働restoreと大量履歴の時間/RSSも残る。

その後に通常UIから実モデルの一件を完了し、二つの実profile・統括引継ぎ・自然文修正・日常tools/並列・Windows導入/更新・実機/性能・2 repo/5作業日/10実Taskへ進む。モデル名で役割や権限を決めず、全体→project→Taskの設定と元Task pin保持を継続する。実provider・実保存領域操作・実機・利用者受入・commit/push/公開は今回0。所有差分と最終hash/HEADはpacketの `ownership-final.json` と `packet-final.diff` に保存する。戻す場合は今回の差分だけをpreimageへ照合し、先行dirty・元署名・後続編集を保持する。

## 2026-10-11: Task証跡と固定Reviewの移設読取基盤

証拠packet: `E:\Negi-Teams\.qa-temp\archive-task-proofs-20261011\`。[計画版40](negi-teams-codex-replacement-plan.md)のA/R1へ、archive sessionとTask署名証跡reader、固定Reviewのmapped IOを追加した。完全なTask/Review/Knowledge archive authority、稼働restore、Codex代替の常用合格は未完了である。

### 変更したもの

- `withReadOnlyArchive` は保存時digestで全archiveを検証し、trusted current helperのsourceを固定して隔離Pythonで開く。callback中は全native objectのwrite/delete拒否pinを保持し、logical絶対参照をmanifest内のコピーへだけ解決する。元setup/Vault/repo、provider、Git、保存compilerを実行しない。閉じる際は全catalog/contentと保存時digestを再検査し、ack後も実child終了まで待つ。例外・期限・`throw null`でも終了待ちを維持する。
- bounded read/names/statだけを公開する。readは最大10MB、累積100MB、request24KB、response14MB、10000 frame、既定deadline120秒（指定1〜300秒）である。鍵/private bytesはargv/env/logへ出さない。callback終了後は全readerが失効し、`canExecute/canApply/canRollback:false`を保持する。
- archive専用proof readerは元32 byte鍵、元参照SHA、元schema/HMACを照合する。humanは元のbare JSON HMAC、実行/修正/planner/反映/undoは各schemaとNULのdomainを保持する。通常readerと純decoderを共有し、live側の元key/native前後照合とpublicationは維持した。署名・writer・admission APIは公開しない。human既定24KB、大容量authorityは明示指定、Task24KB、V2 planner96KBを維持する。humanの上限を先に確認し、上限拒否でsessionを不用意に終了させない。
- `taskExecutionEvidence` のartifact readと固定Review packageのfile/artifact readへ、trusted mapped IOを注入できるようにした。省略時は元live readerを使う。archive IO指定時に欠けたmethodは拒否し、old rootへfallbackしない。`current=true`とarchive IOの併用はGitを呼ぶ前に拒否する。Review capture/pin/writeは元live pathだけを使う。

### 実ログと検証

各processのactual終了を観測した。重複候補の試験を加算しない。

| ログ | actual結果 | 範囲 |
|---|---|---|
| `archive-session-bound-fixed.log` | exit0 / 最終3件、0失敗（29935.3207ms） | 元setup/Vault/repo不在、元receipt全5Task domainとhuman、planner V1/V2と24KB超V2、既定human上限拒否/明示2MB読取、固定Review、escaped高位/下位reader、native write/delete拒否と実終了後r+、deadline/throw null、old root fallback拒否、wrong HMAC domain/Review改変拒否、archive/原本bytes不変 |
| `live-receipt-regression.log` | exit0 / 既存重点7件、0失敗（2734.3727ms） | protected receipt publication/planner V1/V2、通常Task/revision/key照合、local validation、元Review受入/取消と捏造拒否 |
| `server-typecheck-bound-fixed.log`, `server-emit.log` | exit0 | 最終server noEmitとpacket外部outDirへのemit。既存distを保持、compiled E2Eは実施していない |
| `archive-session-initial.log` | exit0 / 初期3件（30170.2516ms） | default bound/高位失効/large planner追加前の候補。最終候補へ重複加算しない |

`archive-session-final.log` はactual exit1 / 2成功・1失敗（36621.7799ms）。追加したlarge humanの上限拒否をnative readへ渡し、childが終了したため同sessionの明示大容量読取へ進めなかった。proof readerのmanifest size確認を先に行うよう修正し、最終3件で同sessionの拒否と明示読取を確認した。先行失敗・元bytes・preimagesを保持する。

isolated configuration/native storage/Gitと元host receipt writerを使った部品試験である。Task binding/stateは合成で、planner/worker/provider実行、全Task ledger/承認照合、人間受入の試験ではない。fixtureのReviewはbackup前に元Git結果と実Node/git diff固定チェックで作った。archive読取時にはGit readを行わず固定証拠へ照合した。実provider・実保存領域操作・実機・利用者受入・commit/push/公開は今回0。

### 独立レビュー・未完了範囲・次の作業

限定read-only監査でhuman既定上限が2MBへ緩んでいた点とdirect test不足を修正した。再監査では追加P1/P2なし。最終候補は既定24KBと明示大容量の両経路、escaped proof reader、通常live回帰を追加検証した。frame over-cap/partial/extra、累積100MB、上限容量/p95性能の直接fixtureは今回なく、最大容量合格へ換算しない。childの実closeが失われる異常はpin解放を推測してreturnせず待機する。

元承認/config/source/plan/proposal、planner会話出典とrole pin、Knowledgeの元署名prefix/選択、保存compiler inventory、全ledger callback、Review受入/取消/指摘のarchive接続は残る。署名receiptが読めることだけではTaskの意味や操作権限を認証したと扱わない。次の依存と受入fixtureはpacketの `remaining-task-authority-map.md` に固定する。既存の会話readerのscheduler全snapshot cloneによる時間/RSS問題も未完了である。

外部undo object、新index/authority世代、新規追記と通常UIを含む必要な稼働restoreの後、実モデル/利用者一件とMaterial 3 Expressiveのメイン画面を進める。自由なモデル/担当変更、統括handoff、自然文修正、tools/並列、Windows導入/更新・実機・性能、2 repo・5作業日・10実TaskのR7条件を保持する。

着手前669ファイル/215 dirty、HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`、9 owned既存fileのpreimagesを保持した。最終673ファイル/219 dirty、実変更11 owned file、所有外変更0・削除0・HEAD不変・diff check exit0をpacketへ記録した。戻す場合は今回のdiffだけをpreimagesと後続編集へ照合する。既存dirty、元署名/Task/compiler、先行失敗fixture、既存distを保持する。

## 2026-10-11: 別領域の会話・依頼・応答を元署名で読む

証拠packet: `E:\Negi-Teams\.qa-temp\archive-reader-20261011\`。[計画版39](negi-teams-codex-replacement-plan.md)のA/R1へ会話history readerを追加した。Task/Review/Knowledge、新indexと追記を含む稼働restore、Codex代替の常用合格は未完了である。[操作と制限](negi-teams-backup-archive.md)を参照する。

### 変更と保持した境界

- `conversations` CLIとarchive専用bridge/helperを追加した。元設定履歴を認証し、全archiveのcatalog・file/stream・配置markerを前後で照合する。元のlogical pathと署名は変更せず、file openだけをコピー先へ解決する。native write/delete拒否pinを全読取中に保持し、readonly/immutable SQLiteで元meta/head/event HMAC、stage transitions、native identity、runtime registrationを検証する。元repo/provider/live authority/保存compilerを実行しない。
- bootstrapの元登録・key・directory identity、root/fenceの一致、pending/source publicationの不在、元schedulerの当時sizeと署名済みprefix hashを確認する。物理schedulerがある時は元UIDも照合し、全欠損時は署名済みintentの履歴を保留状態で読む。DB sidecarは修復・無視せず、保持して読取を保留する。
- 物理turn directory全体が未公開でも署名済みDB intentから依頼を列挙する。欠損stage、未完了operation、保持ownerは保留とする。元ownerのshape/HMAC/indexed baselineを認証し、未知形式/回復lockは保持する。余剰の空turn/operation directory、未登録file、署名/固定bytesの差は拒否する。
- 既存の純scheduler reducerで元runtime snapshotを再生し、全Master entryと全turnのcompact bindingを双方向照合する。ページ外/空ページでもorphanを拒否し、claim前dispatch、artifactの不可能な組合せ、元owner・status・終端evidenceRef/hashを検証する。応答保存後でsettle前は `pending`、送信前停止は `not_sent` と区別する。Taskの品質検証や人間受入とは別の記録である。
- 会話/operation/turnのページと欠損cursorを分離する。stage全体のcheckpoint/adoption、runtime audit、catalog/work/operation/rotation集合をimmutable snapshot内で再利用する。Task/Review verifierは捏造せず、V2 revision authority未対応なら `held_v2_revision` と派生状態の保留を返し、署名済み生の履歴を保持する。
- helper SHAを固定し隔離Python/system環境を使う。署名済みscheduler raw64MBと全turn bindingを内部IPCで渡し、返答前にprivate snapshotを除く。内部IPC120MB、binding20MB、公開page12MB以下。鍵bytes/private snapshotをargv/env/logへ出さない。`canExecute/canApply/canRollback:false`を維持する。

### 実ログと検証

各processのactual終了を観測し、重複試験を加算しない。

| ログ | actual結果 | 確認した範囲 |
|---|---|---|
| `history-scheduler-missing-final.log` | exit0 / 最終3件、0失敗（296797.7456ms） | 元setup/Vault/repo不在の履歴/CLI・bytes不変、nonnull bootstrap stampとscheduler全欠損、whole turn directory/stage欠損、独立missing cursor、stage改変/sidecar/fence欠損拒否、送信前停止とsettle前応答、余剰空directory、空ページでも全Master orphan拒否 |
| `typecheck-scheduler-missing-final.log`, `server-emit-scheduler-missing-final.log` | exit0 | 最終server型検査と外部outDirへのemit。既存distを保持し、compiled E2Eは行っていない |
| `typecheck-final-client.log` | exit0 | client/shared型検査。UIコードは今回変更していない |
| `history-final.log` | exit0 / 先行候補3件（289908.6857ms） | 最終全件binding/orphanを含むが、scheduler全欠損/非空text条件の追加前である |
| `history-audit-fixed.log` | exit0 / 先行候補3件（約300秒） | 元場所不在/欠損、送信前停止/確定待ち、余剰空directory。最終全件binding/orphan修正前の証拠である |

初期 `history-initial.log` は0成功/2失敗・exit1で、bootstrapのHMAC domain省略を修正した。`history-domain-fixed.log` は1成功/1失敗・exit1で、改変stageが署名済みDBとのbytes不一致として先に拒否されたためfixtureの想定errorを修正した。初期TypeScriptのhelper名literal配列推論エラーも修正した。最終成功を先行失敗へ置き換えず、各ログを保持する。

設定/Git/native DB/署名は隔離fixtureで、会話thread callbackとprovider responseは合成である。元場所不在の確認で移動したのは隔離fixtureだけである。実provider・実保存領域の操作・元実Task再送・実機・利用者受入・commit/push/公開は今回0。少数fixtureの所要時間をp95や上限容量の性能合格へ使わない。

### 限界・次の単位・戻し方

会話history readerの基礎までの進捗である。Task/Review/Knowledgeのpure archive authorityと全ledger/承認/失効/元compiler inventoryを次に接続する。外部undo退避object等の保存、新index世代、新authorityでの追記、通常UI、暗号化/別PC資格情報/電源断は残す。コピーした旧indexと原署名をlive権限へ再利用しない。

独立レビューで元scheduler reducerがeventごとに全snapshotをcloneする高容量の時間/RSS課題を確認した。global DB/catalogの重複は削減したが、64MB/100k eventのwall time/RSS測定と共有pure replayの改善は未完了である。V2 revision archive authority、最大容量、一般的なpartial/旧形式の全経路も合格にしない。V2 revision hold・retained owner・legacy no-bootstrap・空text拒否の専用fixtureは今回ない。R1/R6の残件、その後のR2実モデル/利用者一件とM3メイン画面、モデル/統括切替、自然文修正、tools/並列、導入/実機/性能、R7を保持する。

着手前666ファイル/212 dirty、HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876` と5ファイルのpreimagesを保持した。今回の所有はその5ファイルと新規helper/bridge/testの計8ファイルである。最終669ファイル/215 dirty、所有外変更0・削除0・HEAD不変・diff check exit0をpacketへ記録した。戻す場合は今回の `packet-final.diff` だけをpreimagesへ照合し、後続編集と分離する。実Vault/Task署名、元compiler、先行失敗fixture、既存dirtyを削除しない。

## 2026-10-11: 停止中backupと別領域のarchive読取

証拠packet: `E:\Negi-Teams\.qa-temp\backup-archive-20261011\`。[計画版38](negi-teams-codex-replacement-plan.md)のA/R1で停止中の保存と設定履歴の読取を実装した。稼働可能なrestoreとCodex代替の常用合格は未完了である。[操作と制限](negi-teams-backup-archive.md)を参照する。

### 変更と保持した境界

- 保存済みsetupと、署名済み設定の全履歴に登録されたVaultを保存するCLIを追加した。会話/Task/Review/元署名鍵/compiler bundle/index DB/sidecar/残存lock等を元bytesのまま保存する。外部repositoryと実行/検証programは依存一覧へ記録し、コピーしない。全catalog・空directory・named stream・file属性/LastWriteを比較し、元native identity/creation/owner/group/DACLはmanifestへ記録する。
- 通常・保守・idleを含むサーバー全寿命のnative leaseをsetupを開く前に取得する。停止中backupはsourceと保存先、restoreは保存先も同じleaseへ参加する。HTTP終了だけでleaseを解放せず、process終了まで保持する。既存のoperation guardは維持する。
- 別の新しい領域へ `archive_only` として取り出す。原署名の絶対参照を再署名せず、logical originとphysical placementを別markerに保持する。container・setup内・setupのsiblingに通常起動禁止fenceを置く。全file/stream/配置を前後照合し、元設定履歴を元HMACで読む `openExisting` を追加した。欠落した鍵やdirectoryは作らない。実行・反映・undoは許可しない。
- native copyは作成専用で、一意なpendingへ保存する。stage rootの同一object handleを保持してno-replace renameし、切替後の公開物を再取得して全catalog・内容・manifest・markerを検証する。既存保存先・重複領域・link/junction/hardlink・改変を拒否する。失敗したpendingや公開後に不一致となった保存物を保持し、成功へ置き換えない。
- 独立監査が指摘した公開時のstage交換、保存先の起動競合、旧setup markerの復元時コピーを修正した。64単位とUnicodeの長いlogical/physical pathを返す出力の上限も2,000,000 bytesへ引き上げ、placement形式と権限falseを検証する。helper source SHAを固定し、system環境のみで隔離Pythonを起動する。子processのactual closeまで観測する。

### 実ログと検証

各processのactual終了コードを確認した。重点試験の重複を合算しない。

| ログ | actual結果 | 確認した範囲 |
|---|---|---|
| `archive-final.log` | exit0 / 5件（全体約107秒） | 実署名設定2版・indexed会話/DB・元Review proof、全bytes/空directory/ADS、backup→verify→別領域restore→CLI設定読取、旧場所不在時の読取、コピーindexの通常audit拒否、稼働中/保存先競合、改変・alias・欠落鍵/履歴の拒否 |
| `archive-final-bridge.log` | exit0 / 重点1件（全体約53秒） | 最終出力上限/placement検証後の実backup→restore→署名履歴読取・CLI・旧場所不在。上の5件の成功と同じ経路で、追加受入件数にしない |
| `publication-faults-final.log` | exit0 / Python native 3件 | stage root交換のOS拒否、子handle解放後の変更を公開後に拒否・保存物保持、競合保存先の不変/pending保持 |
| `normal-startup-regression.log` | exit0 / 重点1件（全体約78秒） | lifetime leaseを追加した通常indexed/source起動、元V2 Review接続1回、provider admission保留 |
| `typecheck-final.log`, `server-emit-final.log` | exit0 | server型検査と最終bridgeを含む外部outDirへのemit。既存distを保持した。compiledのE2Eは今回行っていない |

backupの設定/署名/Git/native DBは隔離fixtureを使い、会話thread callbackとproviderは合成である。原本不在の確認で移動したのはこの隔離fixtureだけで、実保存領域には触れていない。Task/Review等を保存bytesとして保持したことを、全旧Task/Reviewのsemantic reader完成へ換算しない。約107秒/53秒/78秒はfixture準備を含む時間で、p95や単一操作の性能合格へ使わない。

初期4失敗、scope修正後の先行4成功、監査修正途中の3成功/2失敗とそれぞれのログを保持する。native ticketをguard callback外へ持ち出した問題はcallback内実行へ修正し、設定2版のfixtureは実変更で作る形にした。restoreで旧setup markerがcontent照合と新規作成に競合した問題は、旧markerをコピーせず復元先markerを作る形に修正した。失敗ログを最終成功へ合算しない。

### 限界・次の単位・戻し方

停止中backupと設定archive readerまでの実装である。旧会話/Task/Review/Knowledgeの解釈、外部repoのundo退避object等の追加参照保存、新index世代、新規追記、通常UIと新authorityへの移行は未完了である。旧署名bytesを変更せずlogical/physical参照を分離し、旧indexをliveとして再利用しない。電源断時のdirectory/data durability、別PCの資格情報、暗号化backup、非参加旧hostとの混在writerも受入未完了である。

次は稼働可能なrestoreを必要な範囲で閉じ、R2の実モデル/利用者一巡とM3メイン画面を進める。役割・指示・テンプレートとmodel profile/adapter/割当の分離を保持する。二つの実profile、統括handoff/担当構成、自然文修正、日常入力/tools/並列、Windows導入/更新・実機・性能、2 repo・5作業日・10実Task受入を残す。

実provider、元実Task再送、実保存領域のbackup/restore、実機、利用者受入、commit/push/公開は今回0。着手前の659ファイル/204 dirtyと所有ファイルpreimagesを保持した。最終666ファイル/212 dirty、HEAD不変、所有外の変更0を `ownership-final.json` へ記録する。戻す場合はpacketの今回差分だけをpreimagesに照合し、後続編集と分離する。実Vault/Task署名・元compiler・先行失敗fixture・先行dirtyを削除しない。

## 2026-10-11: TaskのKnowledge選択固定と実行前失効確認

証拠packet: `E:\Negi-Teams\.qa-temp\knowledge-selection-20261011\`。[計画版37](negi-teams-codex-replacement-plan.md)のA/R1を進めた。Codex代替の常用合格は未完了である。

### 変更と保持した境界

- 新規Task確定時の `knowledge.json` に元Lesson全文・選択context ID・元Knowledge鍵の参照・完全な署名済み承認prefixを保存し、artifact参照をTask承認へ固定する。秘密鍵bytesはartifact/contextへコピーしない。元compilerの6モジュールを維持し、新規モジュールを旧bundleへ補充しない。既存の4引数entry APIとartifactなしTaskを読み、自動移行/再署名しない。
- 歴史読取は元Lessonと承認prefixを認証する。後日追加した任意Lessonや現Lessonの失効/削除で旧contextを再選択しない。現在の必須Spec/Policyなどの変更・artifact/署名/元鍵の改変は従来どおり保留する。新規準備/provider I/Oは現在の失効・source版・class/適用条件を前後で確認する。任意の不適合は除外し、依存参照で必須指定したLessonはplanning readから保留する。
- `admitExecution` を実行境界の必須hookにし、履歴用 `admit` へのfallbackを除去した。旧Taskの互換は認証authorityが扱う。元Task読取、revision publication/repair・ローカル固定検証、反映/undoのmetadata経路は元署名を認証する。Task修正版のモデル実行は別の未実装単位である。
- 起動直後のclosing失効でもhandleを保持し、ownerのstarted/exit証拠を残して停止する。起動前の既知拒否は署名済みno-turn failure、子processなしのfinished owner、failed schedulerを照合して枠/guardを解放する。serviceの再起動表示もblockedを保つ。結果不明の起動/turnや不確かな終了は保留する。既存承認のexact retryは公開前でも元選択を認証し、新しいworktree準備は現在条件を要求する。
- Pythonの `marshal` は同じcode値でも共有参照の違いでbytesが変わった。loaded codeのbytecode/定数/metadata/原compile filenameを値として指紋化し、source bytesとruntimeの既存fenceを維持した。旧bundleの処理は保存bytesのまま実行する。通常indexでV2 planning readへ同じKnowledge条件を配線し、知識画面の準備中表示を解除した。保守起動時の鍵不作成は維持する。

### 実ログと検証

各ログのactual終了コードを確認した。成功集合の重複は加算しない。

| ログ | actual結果 | 確認した範囲 |
|---|---|---|
| `selection-planning-final.log` | exit0 / 6件 | 選択固定、全文/必須Spec、将来任意Lesson/空選択、必須planning read、pending/公開済み失効・削除、原資料版、偽原文 |
| `compiler-compat-fixed.log` | exit0 / 10件 | 元compile filename/runtime、4引数旧entry、移動/更新互換、欠落/改変/リンク、公開前後のclosing fence |
| `archive-final.log` | exit0 / 4件 | 完全な承認prefix、HMAC/重複/欠落/別Vault/鍵、空archive、historical apply拒否 |
| `vault-cache-fixed.log`, `cache-final.log` | exit0 / 各22件 | 値によるcode指紋、必須/任意/private条件、loaded旧処理と現sourceのfence、cache分離/破損/競合 |
| `authority-knowledge.log`, `authority-retry-fixed.log` | exit0 / 各2件（closingは重複） | 実署名approval、失効後履歴、fresh開始/closing、artifact/鍵改変、exact retryと新規準備保留 |
| `authoring-selection.log` | exit0 / 重点1件 | 保存済みplanner→選択→署名承認→公開/一checkout→再読、元model pins保持 |
| `runner-audit-fixed.log` | exit0 / 重点8件 | gate欠落/開始拒否、closing handle/停止、no-launch枠解放、正常検証、既知account拒否、不確かな起動の保留 |
| `service-no-launch-fixed.log` | exit0 / 重点2件 | no-launch拒否のblocked表示/再起動、正常ready_for_review/要求と観測 |
| `indexed-startup-gate.log` | exit0 / 重点1件（約89秒） | source index、保守時の鍵不作成、認証401/200・最初のTask前の一覧、Review接続1回、provider開始0、準備中表示解除 |
| `typecheck-final.log`, `client-typecheck-final.log`, `server-emit-final2.log` | exit0 | server/client型検査、最終serverの外部emit（既存dist保持） |

独立の読み取り監査がgate省略/handle喪失/未起動拒否/承認retryを指摘し、primaryが実装と重点検証を行った。最終監査・差分・ownership/HEAD照合はpacketの `qa-report.md` に保存する。署名authority/Gitは隔離fixture、providerは合成である。通常起動試験全体の約89秒を単一操作latencyや性能合格へ換算しない。追加の実モデルturnはない。

初期のLesson `required: true` は既存schemaが許可しないため、parserを緩めず依存参照のfixtureへ修正した。初期同値codeのmarshal指紋変動は製品コードを修正した。planning CLI試験の誤ったisolated flagは、通常hostと同じ起動方法へ修正した。初期/再現/試験設定のactual exit1ログを保持し、成功へ合算しない。

### 限界・次の単位・戻し方

これはKnowledge選択/実行境界の実装と隔離検証であり、実providerの通常一巡・利用者受入・全体更新互換・backup/restore・p95性能の合格ではない。次は停止中backupと別領域restoreを必要な範囲で閉じ、M3主画面と一件の実モデル/利用者一巡へ進む。役割・テンプレート・model profile/adapter/割当を分離する既存設計を維持し、二つの実profile、統括切替/担当構成、自然文修正、tools/並列、導入/更新・実機・性能、2 repo・5作業日・10実Task受入を残す。

実provider、元実Task再送、実機、利用者受入、commit/push/公開は今回0。着手前の657ファイル/199 dirtyと所有ファイルのpreimagesを保持する。戻す場合はpacketの今回差分のみをpreimagesに照合し、後続編集と分離して戻す。実Vault・Knowledge署名・Task artifact/元compiler・先行失敗fixture・先行dirtyを削除しない。

## 2026-10-11: 保存済みKnowledgeとV2レビュー指摘の接続

証拠packet: `E:\Negi-Teams\.qa-temp\knowledge-v2-bridge-20261011\`。[計画版36](negi-teams-codex-replacement-plan.md)のA/R1を進めた。Knowledgeの一覧/候補保存を通常setupへ接続した。Codex代替の常用合格は未完了である。

### 変更と保持した境界

- 保存済み設定から `setup/knowledge` と現行/履歴projectのVault・repositoryを導出する。model/HTTPからrootや登録を受け取らない。最初のTask前に署名済みpending writeを認識し、元bytesと一致する回復だけを行う。書込サービスはstorage admission・Task/Review接続後に開き、保守起動では新しい鍵を作らない。初回setupは既存Knowledge状態を上書きせず保留する。
- 固定したVault一覧を、trusted setup登録と現在のTask登録の結合へ変更する。毎回canonical identityと署名rootの分離を照合し、後から登録したV2 Taskも一覧/候補保存に参加する。将来のlegacy/V2登録とauthoring configurationでもKnowledge rootに重なるsource/evidenceを拒否する。Windowsではcaseを同一視し、case-sensitive OSでは区別する。
- V2の指摘候補元は、元config digest・classと固定契約のsourceNotesを `withConnectedReplay` の認証scopeから取得する。認証できないTaskでは候補を作らず、利用者のコメント自体は保存する。候補には元資料版・対象成果SHA・指摘原文を保持し、候補保存を成果受入やLesson利用承認にしない。元Task/署名/設定/処理bundleを再作成しない。
- V2 hostの知識画面には「新しい作業への自動参照は準備中」と表示し、候補保存/承認/失効の接続を次Taskへの参照完成として表示しない。表示条件はtrusted hostが固定し、HTTPの認証・書込権限・一覧形式は保持する。この文言追加は主画面のM3刷新ではない。

### 実ログと検証

実ログを開いて終了コードを取得した。`knowledge-setup-fixed.log` はactual exit0・15件（Knowledge8、setup7）。trusted projectの最初のTask前のpending回復、動的登録、鍵作成前のroot拒否、既存の候補/明示承認/失効・改変/HTTPを確認した。`v2-feedback-final.log` はactual exit0・1件。実Node/署名Knowledge writerと合成V2 authority/providerで、新規登録→worker→Review指摘→未承認候補の固定source/class、認証喪失時の候補拒否・コメント保持を確認した。fixture authorityであり、実planner署名の新しい一巡の受入ではない。

`indexed-startup-source.log` はactual exit0・1件（約61秒）。通常source index・認証HTTPで、保守起動時のKnowledge root不在/provider wire0、通常起動時の401/200・空一覧・32 byte鍵、元Review接続1回、provider admission保留/thread/turn開始0を確認した。実モデル起動の試験ではない。`typecheck-initial.log` と `server-emit-final.log` はactual exit0。外部outDirへemitし、既存distは変更しない。最後のroot guard照合と監査結果はpacketの `qa-report.md` に記録する。重なる重点を合算しない。

独立レビューのcase比較修正後の `root-guards-final.log` はactual exit0・2件。最終の表示条件追加後も、`knowledge-ui-final.log` のHTTP/両表示script1件、`indexed-startup-ui-final.log` の通常起動/認証/準備中表示1件（約61秒）、`server-emit-ui-final.log` のstrict型検査/外部emitがactual exit0。先行成功と同じ対象を合算しない。独立レビューは最初のproduction5ファイルの最終root guardを確認し、追加P1/P2なし。後続のreadonly表示条件とHTTP/pageの追加はprimaryが差分を確認した。

初期のV2 sourceNotesの固定snapshot不一致、必須 `updated` 不足、setup試験のlstat import漏れ、root拒否の既存エラー順序との差は、初期/診断ログにactual exit1として保持した。契約のstrict照合や必須Propertiesを緩めずfixtureを修正した。独立静的レビューのcase-sensitive OSの誤重複候補を、新しいKnowledge guard内のOS別比較へ修正した。Windowsでの検証であり、Linuxの実機受入ではない。

### 限界・次の単位・戻し方

承認済みLessonのV2 context選択、TaskへのKnowledge承認/選択由来固定、開始前の失効確認は未接続である。過去Taskの読取を変化するKnowledge全体の再選択に依存させず、元context/署名を照合する読取と、未実行Taskの現在の適用可否を別gateとして実装する。必須の不適合Lessonは保留し、任意の不適合Lessonは除外する。今回の一覧/候補保存をこの選択gateの完成へ換算しない。

次にそのgateと停止中backup/別領域restoreを閉じ、M3主画面と通常一件の実モデル・利用者一巡へ進む。全体/project/Taskのモデル割当・統括handoff・自然文修正・tools/並列・導入/更新・実機・性能・2 repo/5作業日/10実Task受入を残す。実provider、元実Task再送、実機、利用者受入、commit/push/公開は今回0。所有ファイル14件のpreimagesと最終差分/dirty/HEADをpacketに保存する。戻す場合は該当の差分だけをpreimagesへ照合して戻し、追加編集があれば先に分離する。実Vault・新Knowledge root・署名receipt・先行dirtyを削除しない。

## 2026-10-11: Taskの元compiler保持と新規承認の更新互換

証拠packet: `E:\Negi-Teams\.qa-temp\compiler-retention-20261011\`。[計画版35](negi-teams-codex-replacement-plan.md)のA/R1を進めた。新規V2承認の保存互換を実装・隔離検証した。Codex代替の常用合格は未完了である。

### 変更と保持した境界

- Taskの読み取り処理6モジュールをmanifestのSHA-256・元compile filename・Python runtimeへ固定する。読み取り専用のisolated `-I` childで検証済みメモリ上のsourceを実行し、既存compiler fingerprintを再現する。固定外のnegi import、欠落/改変、別runtime、link/alias、読み込み中の変更を拒否する。新規承認は現在の処理に一致するstaged contract・staging authority・compiler manifestをすべて必須にする。
- manifest refをpreview・人間承認の署名・Task選択・exact retryへ固定する。確定済みTaskの再開と公開は元の署名/設定/処理を使う。現在のpublisherだけがVault writerを持ち、保存した旧writer/公開関数を実行しない。実際の公開Taskとfresh exportを最後に照合する。元no-bundle承認は元形式の照合/保留を維持し、後から保存コードを補って署名し直さない。
- 公開はinner reader20秒を前後二回使うため、外側applyを50秒（40秒＋終了処理buffer10秒）にする。通常stageの20秒は維持する。独立監査の公開終端変更P2、新規no-staged省略P2、外側先行timeout P2を修正し、元writer/署名・現行source変更検知を保持した。

### 実ログと検証

実ログを開いて終了コードを取得し、packetの`qa-report.md`へ記録した。Python bundle9件、new-ref-mandatory live signed authoring1件、承認済み選択固定/設定変更後の元準備1件、staged/旧承認のauthority重点4件、server型検査/外部emitはactual exit0。authority fixtureは新しいstaged形式へ移し、旧承認の重点だけ専用fixture署名で過去形式をseedする。現在の公開new APIから旧形式を発行しない。移行したauthority全module20件はactual exit0（約390秒）。古いfixture用marker補助を除いた最終source重点1件もactual exit0で、実staged inputによるclosing markerを確認した。重点と全module、sourceとcompiledの同じ対象を合算しない。

外部emitのgatewayでfixture専用にreaderを二回11秒遅延させた公開は23,452msで、exact targetとwriter解放まで成功した。inner timeoutではtargetを保持しwriterを解放する経路を確認したが、最初の終了観測はPowerShellのtyped catch誤りでactual exit1となった。既知不在PIDも同じobserverがexit1となることを確認し、生存という暫定指摘を取り下げた。成功した遅延公開を繰り返さず、修正observerの別timeout fixtureは21,569ms・actual exit0で、targetPreserved/writerReleased/readerExitedを確認した。最終静的再監査は追加P1/P2なし。大規模な実Vault性能や同一ユーザーの外部disk交換を完全にOS原子化した証拠にはしない。

初期のstdlib test-module探索エラー、Windows3.12のlstat/fstat ctimeのAPI差、fixtureのCRLF Task-ID誤り、unittest内比較と本番isolated CLIのfingerprint差、closing公開変更の修正前再現、承認済みreviewの古い期待文言失敗、observer失敗はすべて保持した。ctimeは各API自身の前後で比較し、共通object/mtime/birthtime/size/link照合を維持する。fingerprint差の細かい内部原因は未確定で、本番isolated CLI同士の完全一致を検証した。parserや署名を緩めて成功へ置き換えていない。

### 限界と次の単位

このpacketは新規V2承認の読み取り処理保持であり、既存no-bundle Taskの自動回復やアプリ全体の更新互換ではない。元Python runtimeがない場合は保留する。現行gateway・TS reader/schemaの互換、Knowledgeの承認/選択条件、バックアップ復元は別の残件である。backup/restoreのread-only調査では、保存全体と外部repo/Vault/Review依存を保持し、コピー後の物理identity/indexを署名照合付きで再構築する必要があると分かった。復元機能・復元試験はまだない。

次はKnowledgeと停止中backup/別領域restoreの必要範囲を閉じ、M3会話/作業/レビュー主画面とR2の実モデル・利用者一巡を進める。モデル/統括切替、自然文修正、tools/並列、Windows導入/更新・実機・性能、2 repo・5作業日・10実Task受入は残る。実provider・元実Task再送・実機・利用者受入・commit/push/公開は今回0。所有ファイルとdirty/HEADの最終照合はpacketの`final-checks.json`、戻し方は`qa-report.md`を参照する。

## 2026-10-11: 起動時の結果復元を一本化し二Taskの再起動を確認

証拠packet: `E:\Negi-Teams\.qa-temp\restart-results-20261011\`。[計画版33](negi-teams-codex-replacement-plan.md)のR1/R2を進めた。最終buildの通常二Task/restartの合成試験が成功した。実モデル・利用者の一巡とCodex代替の常用合格は未完了である。

### 変更と保持した境界

- native saved-V2 hostだけ、Review接続の初期publicationを既存のfreshなstartup recoveryへ委ねる。固定Reviewのroots、storage/source guardとawaitされるlistenerを先に設置する。standalone/defaultは従来の初期publicationを維持する。
- 起動時のfull recovery成功後、最初の統括への通知表示だけで保存済み履歴を使う。以後の統括起動は従来のfresh回復へ戻す。provider入力のprepareResultContext、通知保存前のcurrent source/facts照合は維持する。
- 独立監査が初版のP2を指摘した。startup成功後の通知保存失敗を見落とすフラグを一度だけ消費し、publication失敗generationを管理する。full回復は開始前のgenerationだけを解消し、走査中/後/履歴読取中の失敗は再回復またはエラーへ戻す。恒久的な失敗はAggregateErrorで終了し、Task一覧と元成果を保持する。

### 実ログと検証

| 実ログ | actual exit / 確認範囲 |
|---|---|
| `startup-focused.log` | 0 / 初版source重点2件。P2の追加修正前 |
| `result-regression.log` | 0 / 初版source回帰16件。native storage/source順、通知・受入/取消・shutdown。最終版の成功へ合算しない |
| `startup-focused-final.log` | 0 / 最終source重点2件。既定互換、host opt-in、bind後のjournal変更拒否・初期失敗/再試行、歴史表示とfresh provider入力、復元後の一度の保存失敗から受入通知へcatch-up、通知/worker重複0 |
| `notification-final.log` | 0 / 最終source回帰3件。元会話への結果とdecision/revoke復元、終了後の通知保存待ち、並行Review authority |
| `server-typecheck.log` / `server-build.log` | 0 / 初版server型検査/emit |
| `server-build-final.log` | 0 / 最終serverのstrict型検査とemit |
| `indexed-worker-final.log` | 0 / 最終compiled/indexed/native Windows Jobの通常重点1件。二Taskと再起動の全assert成功、test 1,423,624.5829ms / 全体1,425,690.2377ms |

通常試験は新しい隔離fixtureで合成providerだけを使った。最初のTaskは全体既定、次はTask個別の別model/effortを用い、両方の検証成功・Review保存・live:false・completionPending:false・要求/観測一致を認証HTTPで確認した。mainは二planner＋二workerの4 turnだけ。再起動後も両Taskはready_for_review/canStart:false、設定一致、元registration/journal bytes不変、追加turn/start0。storageはexecutionHeld:false/startupError:null、stage/runtime clean、bootstrap ready。実providerの性能・品質・実profile切替の証拠にはしない。

restartのReview接続は2ms、full結果復元44,621ms、最初の通知履歴表示1,186ms。統括起動は初回86,033ms/restart37,555ms。各段階はinclusiveで重なりがあり、合算・速度比・p95・通常起動15秒の合格へ使わない。timing7,112 records、完了3,556/pending0。read94件のうち成功63件は2 load、nested成功29件は追加0、失敗2件は1 loadで約31秒。scheduler211件は失敗0・最大約10.3秒、publication7件は失敗0・最大約40.2秒、context最大約35.9秒、Master送信最大約88.3秒。具体的な読取失敗理由と先行restart待ちの原因は今回だけでは確定しない。

`observed-build.json` / `observation-final.json`で最終source/build/入力のhash不変とTask比較を記録した。PID45268/17844終了、成功fixtureは既存harnessがcleanupした。部分wire観測を最終restart message数として扱わない。先行の失敗fixture・署名は保護865ファイルのhashで保持する。元Task再送・旧署名再作成・期限拡大は0。

独立read-only再監査でP2解消、残P1/P2なし。既存の後続resultNotifications full scan後の並行失敗表示windowはpreimageと同じであり、今回の新しい回帰とは扱わない。provider入力は引き続きfreshなsourceを使う。主画面と共有M3層の改修範囲もread-onlyで特定したが、UI編集・ブラウザー/実機受入は今回0。

次は試用前の旧compiler更新互換/Knowledge、最低限backup/restoreとR2の実利用者一巡を閉じる。モデル/統括の切替・自然文修正、必要なtools/並列、M3メイン画面、導入/更新・実機・性能、2 repo・5作業日・10実Task受入は残る。実provider・元実Task再送・実機・利用者受入・commit/push/公開は0。所有7ファイルと保存済みdirty/HEAD/保護対象の最終照合は`final-checks.json`、戻し方は`qa-report.md`を参照する。

## 2026-10-11: 統括起動の観測とresident監査の重複削減

証拠packet: `E:\Negi-Teams\.qa-temp\startup-admission-20261011\`。[計画版32](negi-teams-codex-replacement-plan.md)のR1/R2を進めた。全体要件はpacketの`requirements-audit.md`へ確認し、Codex代替の常用合格は未完了である。

### 変更と保持した境界

- indexedStartupFixtureの120秒起動観測が期限を超えた場合、最後に読んだexecutionHeld/startupError/maintenance/storageMode/registrationReadyとstage/runtime/bootstrapの状態を保存する。観測期限・判定・100ms間隔は変更しない。新しい状態記録へaccount/prompt/登録pathは追加しない。
- residentはassertStartupSafeHeldがidle監査の後に取得・前後比較したsnapshotを、その同じleaseの走査baselineへ使う。startupEvidenceは4回から3回となる。turn走査後のfresh比較、idleの前後、runtime/stageのclean確認、provider/各append前後を保持し、Task/provider/writerをまたぐcacheを作らない。
- 公開assertStartupSafeはPromise<void>を保持し、snapshotは公開しない。返却会話はcloneし、検証用の参照を外へ渡さない。署名形式、Python/helperのsource pin、旧Task/lock、compilerとKnowledgeの契約は変更しない。

### 実行した検証

| 実ログ | actual exit / 確認範囲 |
|---|---|
| `resident-source.log` | 0 / source重点8件。既存startup変更拒否と、新しい会話/terminal turnの復元不変、idle中のowner出現、検証済みsnapshot後のstage改変 |
| `resident-indexed-source.log` | 0 / 補強した実indexed/native重点1件。同じMaster ownerを保ったprovider待機中のstorage解放、復元したidentity/空turn、stage/runtime auditとDB bytesの不変、owner不在。全体約109秒でresident単体の時間ではない |
| `server-typecheck.log` | 0 / 現在serverのnoEmit |
| `isolated-server-build.log` | 0 / 外部のcompiled-serverへ現在serverをemit。実行中の通常試験が使うdistは保持 |
| `server-build-final.log` | 0 / 通常観測終了後に現在serverをdistへemit。residentのSHAは外部emitと一致。最終buildの通常二Task/restartは未実行 |
| `indexed-worker-observed.log` | 1 / 変更前の固定distの新しい通常二Task/restart。0 pass・1 fail、全体1,451,190.8061ms。二設定は保存完了まで成功、再起動のHTTP待受前で観測期限を超過 |

集合を合算しない。限定した独立read-onlyレビューは具体的なP1/P2なし。reviewerの追加確認に応じ、既存の正常indexed復元試験へDB bytes/heads/owner不変を追加して成功した。新しいsnapshot後の変更は最終fresh比較で拒否する。レビューの範囲はpacketの`review-summary.md`に記す。

### 通常起動の観測と未達

新fixtureは`E:\Negi-Teams\.qa-temp\negi-authoring-OyRkja`。初期起動はexecutionHeld:false、startupError:null、maintenance:false、stage/runtime:clean、bootstrap:ready、registrationReady:trueとなった。統括初期化は103,099ms、外側configuration admissionは106,850ms。residentの二回のinclusive時間は合計約23.3秒、conversation.startは約51.7秒で、各時間は重なる。合算・速度比・p95や今回の変更の効果には使わない。通常起動15秒の目標は未達。

両合成workerは認証HTTPでready_for_review、検証passed、Review保存、live:false/completionPending:false、要求/観測一致を確認した。一件目はopenai/gpt-6.1-sol/medium、二件目はTask限定のfuture-task-worker/future-strengthで、各worker一回、二plannerと合わせて4 turnのみだった。

再起動はHTTP待受前の120秒観測上限を超え、fetch ECONNREFUSEDでactual exit1。connectReviewsは約42.8秒で終了し、recoverResultNotifications→最初のpublishResult→storage取得の4 scopeが未完了のままserver終了となった。Task GET、元registration/journalの再起動前後比較は未到達である。restartのwireは0 message/0 turn、PID42564/40104終了を確認した。元fixture195ファイルとSHA snapshotを保持する。lastStartupStateは初回の成功状態で、再起動ではHTTP応答を取得できなかったため再起動状態には使わない。最後のfetch errorは元のcauseを保持する一方、helperがstate/outputを付加するbranchには入っていない。

timingは6,746 records、完了3,371、pending4。成功したreadは58件が2 load、32件のnested readが追加0 load。opening失敗2件は1 loadで、read/loadの30秒前後の失敗を保持する。scheduler200件は失敗0、publication最大約42.8秒、context最大約37.7秒、Master送信最大約99.3秒。inclusive計測は重なりがあり、通常一巡の成功・p95・新変更の速度効果には使わない。具体的なstorage取得の待ち理由は確定しない。

この通常試験はresident変更前の固定distであり、新変更の通常一巡や速度の証拠にはしない。`observed-build.json`と`build-and-source-pins.json`で観測build/inputと新しいsource/外部emitを区別した。先行の初期起動保留は今回の新fixtureでは再現しなかったが、元失敗の原因解決・復旧とは扱わない。旧fixtureと署名を保持する。

次はHTTP待受前の結果復元の待ちとfresh監査を整理し、元成果・設定・journalの通常復元を閉じる。R1/R2の実利用者一巡、旧compiler更新互換/Knowledge、モデル/統括の切替・自然文修正、必要なtools/並列、M3メイン画面、導入/backup/restore・実機・性能、2 repo・5作業日・10実Task受入は残る。今回の実provider・元実Task再送・実機・利用者受入・commit/push/公開は0。

`final-checks.json`で所有7ファイルのみ変更、648ファイル不変、repo追加0、元190 dirtyとHEAD・保護670ファイル不変、tested source drift/新しい欠落リンク/末尾空白0を確認した。新dirtyは今回のテスト2ファイルだけ。`extra-final-checks.json`で新しい失敗fixture195ファイルも不変、最終source/build一致を確認した。戻し方と限界はpacketの`qa-report.md`を参照する。

## 2026-10-11: 結果の純読取scopeと起動時の重複準備

証拠packet: `E:\Negi-Teams\.qa-temp\task-result-projection-20261011\`。[計画版31](negi-teams-codex-replacement-plan.md)のR1/R2を進めた。最終buildの通常二Task/restartは初期起動の保留で失敗し、Codex代替の常用合格は未完了である。

### 変更と権限境界

- 同じ解析済みconfigのnestedな純読取だけ、親が有効な間にconnectionを共有する。別設定・独立async scope・期限外はfreshな入口/出口へ戻す。開始済みchildも完了時に全ancestorの寿命を確認し、親終了後の結果返却を拒否する。
- connectionのprepared-worktree markerを入口だけでなくclosing replayでも照合する。元署名、configuration/compiler/Knowledge/source、全eventのbinding/evidence、ordinary connect/load/admitとwriterのfreshな照合は維持する。
- resultSourceはReview登録と受入/取消catch-upを先に完了し、その後のsnapshot/currentCheck/readTaskを一つの純読取へまとめる。成功した通常終端はレビュー準備3 loadと純読取2 load。core/sourceSha/factsの構造、Review/artifact/owner/schedulerの確認、準備失敗時の保留経路を維持する。
- LocalTaskServiceのfresh result callbackがレビュー準備を担う構成だけ、connectReviews初期ループの単独重複準備を省く。他hostは既定falseで従来経路を維持する。保存前のfresh source確認、起動時のrecoverResultNotifications、native storage→result source→result logの順序は維持する。

### 実行した検証

| 実ログ | actual exit / 確認範囲 |
|---|---|
| `authority-final.log` | 0 / source重点6件。marker closingを含む。開始済みchild寿命の最終修正前の版 |
| `nested-lifetime-final.log` | 0 / 最終sourceの重点1件。親終了後にchildを解放し、変更したplanの結果返却を拒否 |
| `compiled-authority-final.log` | 0 / 最終authorityのcompiled重点6件。exact config、並行scope、開始前/開始済みescape、fresh writer、source/marker改変。markerケースは署名legacy fixtureへのstagedTaskRef装飾であり、実staged署名全体の証拠にはしない |
| `service-final.log` | 0 / 起動重複削減前のsource重点8件。受入/取消・元会話通知・再起動・shutdown・並行Review authority・source ordering |
| `service-catchup-final.log` | 0 / 強化後の重点1件。Review listenerを切り、署名済みfixture acceptanceのTask catch-upが純読取より先に追記されたこと、準備失敗の保留を確認 |
| `startup-dedup-focused.log` | 1 / 4 pass・1 fail。新規testが保存直前のfresh source確認を数えず、接続数2を期待した誤り。実観測は4 |
| `startup-dedup-final.log` | 1 / 2 pass・3 fail。三件はworker終了前の10秒観測上限で失敗。復元・受入取消とfacadeの並行Reviewは成功。失敗をhost負荷だけで説明しない |
| `startup-dedup-isolated.log` | 1 / 新規重点1件。startup測定前のworker検証終了待ちで同じ観測上限を超過 |
| `startup-dedup-barrier.log` | 0 / 最終startup重点1件。既存owner.finishバリアから復元へ進み、余分な準備なし・初期sourceと保存直前のfresh確認・通知・再送0を確認。新規test全体60秒、終端観測10秒。既存/通常試験の上限は変更なし |
| `typecheck-final.log` / `build-startup-dedup.log` | 0 / 最終authorityのnoEmitと最終startup構成のserver型検査/emit |
| `indexed-worker-compiled.log` | 1 / 最終buildの通常compiled/indexed重点1件、0 pass・1 fail、全体238,648ms。初期起動の実行保留が120秒で解除されず、worker開始・二設定・再起動比較は未到達 |

初期`nested-before.log`の未修正コードでnested connection不一致を再現した。`service-focused.log`は4 pass・2 failで10秒の観測期限を超えた。observerの存在しないLocal private methodとcompiled import拡張子誤りも各exit1で保持し、訂正後の証拠を別に記録した。集合を合算しない。実provider、人間の受入を合成fixtureから推定しない。

### 通常起動の観測と次の作業

重複準備削減前の`before-startup-dedup-indexed-worker-compiled.log`はactual exit1、0 pass・1 fail、全体1,226,096ms。新しい隔離環境`E:\Negi-Teams\.qa-temp\negi-authoring-82D5AY`で二設定の合成workerを認証HTTPの`ready_for_review`・`live:false`・`completionPending:false`・検証成功・Review保存・要求/観測一致まで確認した。二planner＋二workerの4 turnだけを開始した。

再起動のconnectReviewsは約54.6秒で終了したが、その後のfresh結果復元がHTTP待受前に120秒の観測上限を超えた。Task GETと元registration/journalの再起動前後比較は未到達。restart turn/start0、PID41916/22424終了を確認し、元fixture196ファイルを保持した。実行したcompiled版はchild寿命の最終修正前で、hashを別に保存している。最終authorityの寿命修正は上記source/compiledで検証した。

先行timingは6,545 records。成功readは58件が入口/出口2 load、32件のnested readが追加0 load、opening失敗2件は1 load。終端resultSourceは5 loadとなり、publication最大約36.7秒、context最大約36.4秒、Master送信最大約78.9秒、scheduler202件は失敗0・最大約8.8秒。ただしclosingを含むauthority readに別の失敗2件があり、実理由はtimingだけで確定しない。inclusive時間は重なりがあり、合算・速度比・p95・通常起動15秒の合格へ使わない。

最終buildの`indexed-worker-compiled.log` / `indexed-worker-evidence.json`はactual exit1。新fixture`E:\Negi-Teams\.qa-temp\negi-authoring-YYjRQH`のHTTP待受は開始し、合成統括thread/start、catalog/accountの要求はwireで観測したが、executionHeldが120秒で解除されなかった。turn/start・worker開始は0、二設定/再起動は未到達。TaskのconnectReviewsとrecoverResultNotificationsは各1ms・成功で終了し、timing414 records/207完了/pending0にresultSourceはない。全inventory/scheduler observerは成功、inclusive inventory最大約17秒だった。最後のstorage statusと統括起動/admissionをobserverに記録していなかったため、具体的な保留理由は確定しない。host負荷や今回のTask読取変更へ帰属しない。PID37520終了と新fixture78ファイルを保持した。最終source/emitted hashは`integration-build-final.json`へ固定した。元Task再送・旧署名再作成・観測上限の拡大は行っていない。

次は最後のstorage状態と統括起動/admissionの段階を記録し、初期保留の条件を特定する。原因を閉じてから新しい二Task/restartを確認する。今回のauthority/service重点成功と、通常起動の未達/性能未合格を分ける。

限定した独立read-only監査は開始済みchildの寿命のP2を検出し、最終修正後とstartup組成の追加監査で未解決P1/P2なし。監査担当は編集/実行せず、親担当がdiffと実ログを確認した。readonly callbackは型による強制ではなくtrusted hostの制約。Local startup全体のレビュー未接続/準備失敗専用ケースは未追加で、既存source failureは部分的な確認に留まる。

R1/R2の実利用者一巡、旧compiler更新互換/Knowledge、モデルと統括の切替・自然文修正、必要なtools/並列、M3メイン画面、導入/backup/restore・実機・性能、2 repo・5作業日・10実Task受入は残る。今回の実provider・元実Task再送・実機・利用者受入・commit/push/公開は0。`final-checks.json`で所有8ファイルだけの変更、647ファイル不変、追加repoファイル0、元190 dirty・HEAD・保護対象396ファイル不変、tested source drift/新しい欠落リンク/末尾空白0を確認した。戻し方と限定試験の制限はpacketの`qa-report.md`に記す。

## 2026-10-10: V2契約の任意Task選択と通常再起動の待ち時間

証拠packet: `E:\Negi-Teams\.qa-temp\v2-context-task-selection-20261010\`。[計画版30](negi-teams-codex-replacement-plan.md)のR1/R2を進めた。Codex代替の常用合格は未完了である。

### 修正と保持した境界

- V2 overlay stagingだけで任意のranked rootのTaskを除く。required seeds、明示required、対象Task、必須/任意非Taskからの依存閉包を保持し、通常/legacyのPackは既定の選択を維持する。
- 選択モードをL2 cache inputsとstaging authorityへ含める。source/compiler/knowledgeのfreshness fence、全Vault noteのcompile中変更検知、元authority/context/sourceの厳密な再stage比較は維持する。任意のSpec/Lesson/Policy変更も拒否する。
- compilerのsource pinは変わるため、旧処理版の署名済みTaskと失敗fixtureを保持する。旧署名の更新や元Taskの再送で復旧成功へ置き換えない。元compiler保持/更新gateは残件である。

### 実行した検証と失敗

| 実ログ | actual exit / 確認範囲 |
|---|---|
| `vault-source-final.log` | 0 / 21件。兄弟Task公開後のsource/context/authority一致、必須/明示/依存Task、legacy選択、Spec/Lesson/Policyと必須資料の変更、除外Taskのcompile中変更を確認 |
| `cache-focused.log` | 0 / 重点3件。異なる選択モードのL2分離、cold/warm/freshと既存の要求条件分離 |
| `signed-context-drift-source.log` | 0 / 重点1件、試験約33.9秒。実署名/nativeの承認前後に任意資料が変わった場合、確認/公開を拒否する |
| `build-server.log` | 0 / server TypeScript型検査とemit |
| `indexed-worker-compiled.log` | 1 / 0 pass・1 fail、全体1,295,756ms。二workerの認証HTTP終端・固定検証・Review保存・設定一致は通ったが、再起動のHTTP待受前に120秒の観測上限を超えた |
| `readonly-authority-results.jsonl` | 0 / 保持した新fixtureの両Taskは元のauthorityを各約3.1秒で照合できた。model/verification/authoring writerを起動しない診断 |

初回のstaging試験はWindowsのCRLFをcanonical入力へ使ったfixture誤りでexit1、訂正後の未修正コードは兄弟Taskの混入でexit1となった。修正後の初回Vault集合はrequiredをTaskへ直接指定した新fixture誤りで20 pass/1 error、exit1。訂正後の21件を最終結果とし、各初回ログを保持する。集合を合算しない。独立Solの限定read-only監査は具体P1/P2なし。

通常試験は合成provider、実Windows Job/Git/indexed storageの新しい隔離環境 `E:\Negi-Teams\.qa-temp\negi-authoring-0S9Fxx`。一件目と二件目を認証HTTPで `ready_for_review`・`live:false`・`completionPending:false`・固定検証成功まで観測し、要求/観測provider/model/effortが一致した。二planner＋二workerの4 turnだけを開始した。

再起動はfixtureの`launch`が `/api/storage`へ接続する前に120秒を超え、`ECONNREFUSED`を返した。fixtureはその後Nodeを終了した。timingでは `Task.connectReviews → publishResult → resultSource → authority` がHTTP待受前に継続しており、11のstartが終了前に中断された。Task GETと両Taskの再起動前後bytes比較は未到達。再起動wireのturn/startは0、両server PID 6292/29660が残っていないことを確認した。根拠のない再送や観測上限の拡大は行っていない。

終了後、既存proof storeと本物のplanner provenanceを読取専用で構成し、両Taskの `authority.connect` が成功した。兄弟Task追加による元staging authority不一致はこの新fixtureで再現しない。診断前後の全196ファイルは不変で、server/provider/worker/検証の追加起動は0。これは署名・参照資料の照合証拠であり、通常HTTP再起動復元の合格ではない。先行の195ファイルの失敗fixtureと旧Task4記録も保持する。

### 残件と次の作業

timingは6,983 records。成功89読取は各2 load、opening失敗2件は1 load。publication最大約64.3秒、context最大約64.3秒、Master送信最大約121.8秒、schedulerの30秒待ち失敗2件が残る。inclusive時間は重なりがあり、合算・前回比・p95・常用性能へ換算しない。

次は起動時のReview接続/結果publicationの重複と保存待ちを減らし、新しい通常二Task/restartを通す。freshな署名・source・権限・受入境界は保持する。R2の実モデル/実利用者一巡、旧compiler更新互換とKnowledge gate、R3a/b、自然文修正、必要なtools/並列、M3メイン画面、導入/backup/restore/実機/性能、2 repo・5作業日・10実Taskの受入は未完了である。今回の実provider・元実Task再送・実機・利用者受入・commit/push/公開は0。

## 2026-10-10: Task読取の認証scopeと通知の復元

証拠packet: `E:\Negi-Teams\.qa-temp\task-read-replay-20261010\`。[計画版28](negi-teams-codex-replacement-plan.md)のR2の待ち時間を進めた。主要基盤・設定/契約/Review/反映の通常操作は先行実装済みだが、Codex代替の常用合格は未完了である。

### 原因と変更

- 先行timingの1074/1137は、別scopeの結果publicationがnative storageを約83.8秒保持し、並行snapshotが30秒ずつ待った競合。同じpublication内のscheduler再入は386msで成功しており、この箇所を自己deadlockとは扱わない。新WS接続の全Task再照合も約40.9秒を占めていた。旧二件目のplanner失敗は未送信ACKを保存していなかったため、当時の最終理由を確定しない。
- `withConnectedReplay` で、connectionとjournal replayを一つの純読取の入口/出口の二回のfull authenticationへまとめた。全eventのbinding/evidence検証は保持する。scope・nested ancestorの終了後はfresh loadへ戻り、並行callは別のconnection-local scopeを持つ。変更したplan/Vault、偽のdigest、失効したcallbackを拒否する。
- serviceの六箇所だけを純読取へ接続した。incoming ledger append、`prepareReview` のcatchup writer、runner/provider admissionは従来のfresh connectionを保持する。source/publication/dispatchの照合やnative storage→result source→result logの順序を省略しない。
- 新WS接続は保存済み通知の認証・catalog filter・順序を維持したsnapshotを使い、全Taskの再publicationを繰り返さない。通知は「通知時点」の履歴であり、現在の受入・反映・dispatchの権限には使わない。起動時と新しい統括入力のcontextはfresh reconciliationを維持し、更新broadcastも保持する。
- 通常二profile試験は `chatSendResult accepted:false` の理由を保存して即座に失敗するようにした。planner観測180秒、worker観測600秒、実行契約5分は変更せず、元Taskを再送しない。

### 検証

| 証拠 | 結果と範囲 |
|---|---|
| `authority-source.log` | 5 pass・fail0・actual exit0、約55秒。opening/closing、全event、失敗時のclosing、変更前/途中の改変、nested escape、並行call、Vault変更とjournal bytes不変。新規2件と既存3件 |
| `service-source.log` | 11 pass・fail0・actual exit0、約154秒。署名済みresult/Reviewの受入・取消、再起動catchup、終端/unknown/既知失敗を再実行しない復元、元会話の通知とfeedback、shutdown barrier、同一Review binding。providerは合成 |
| `storage-order-source.log` | 初期8件は7 pass・1 fail・actual exit1を保持。失敗は新testが簡易listへ存在しないconfig digestを求めたfixture誤り。登録catalogのdispatchCatalogへ修正した。残り7件のnative/source lock順序は成功 |
| `notification-snapshot-source.log` | 修正後の新規重点1 pass・fail0・actual exit0、約9秒。実indexed/native guard、保存済み履歴のsource call0・result bytes不変、fresh reconciliationはsource不明を拒否する。上の7件と合算して「最終suite8 pass」とは記録しない |
| 型検査/build | `typecheck-client.log`、`typecheck-server-final.log`、`build-server.log`、`build-client.log` はactual exit0。server emitとclient Vite buildを確認 |
| `indexed-worker-compiled.log` | 0 pass・1 fail・actual exit1、全体約1,220秒。新しい通常compiled/indexed/実Windows Jobで二つの合成workerが要求/観測一致・固定検証成功・認証HTTPのレビュー待ち/保存完了を通った。二planner＋二workerの4 turnだけを開始した。再起動の最初のTask GETが `needs_reconciliation` となり失敗。両Taskの再起動前後bytes比較は未完了。fixtureと失敗ログを保持した |

`timing-summary.json` は7,142 records・pending0。成功した88読取scopeは各二回のload、openingで失敗した7件は一回で停止した。結果publication最大約61.6秒、新入力context約59.6秒、二件目Master送信全体約113.6秒を観測し、schedulerの30秒待ち失敗も二回残った。inclusive計測は重なりを含み、合算・前回との速度比・p95/常用性能の合格へ使わない。

保持したfresh fixtureを既存署名store・本物のplanner provenanceからread-onlyで照合した `readonly-authority-errors.jsonl` では、二件目のauthorityは成功、最初のTaskは約375msで `staged Vault or compiler authority changed` を再現した。新しい契約追加後のstaging authority不一致が現在の保留条件であり、残存processや未送信plannerの問題へ置き換えない。read-only調査では、後から追加された同objectiveの兄弟Taskが任意Context sourceへ混入し、元のspec＋Taskの二sourceが三sourceへ増えることを特定した。次はV2 overlay stagingだけで任意の兄弟Taskを除外し、mandatory/明示requiredのTask・任意Spec/Lesson/Policy・compiler/knowledge freshnessと厳密な元署名比較を保持する。通常/legacyのpack選択と、任意資料の改変拒否は保持する。compiler更新の互換性と旧署名は別に扱い、旧fixtureを自動復旧したとは表示しない。再起動wireはturn/start0、両server PIDは終了、診断前後のfresh fixture195ファイルは同じbytesだった。これは再起動時の受入合格ではない

独立Solの限定read-only監査は、現行call pathにP1/P2なし。監査担当は変更・試験をせず、親担当が所有diffと実ログを確認した。host APIの `withConnectedReplay` callbackはfull connected objectを受け取るため、read-onlyは型強制でなくtrusted hostの制約。現在の唯一のcallerはprivate `readTask`→`readVersionedTask`であり、将来のcallerもappend/providerを同じscopeへ入れてはならない。

所有する既存11ファイルだけを変更した。最終保全は `final-checks.json` へ記録する。元189 dirty・HEAD・Vault仕様・旧保留Task4記録を保持し、追加repoファイルはない。実provider・元実Task再送・実機・実利用者受入・commit/push/公開は今回0。合成worker二件の成功と、再起動/常用の失敗・未確認を分ける

### 次に閉じるもの

R2のstaging authorityが別Taskの追加後も元contract/context/必須資料とcompiler権限を照合できる範囲を定義・実装する。旧署名を再作成して通す方式へ置き換えず、新しい二Task・再起動で確認する。その後、結果source・Review・新入力contextの残る重複読取と共有保存待ちを改善し、通常画面から実モデルの編集→検証→差分→利用者受入→元repo反映→元会話の結果を通す。R3aの二つの実profile、R3bの既存統括引継ぎ/担当構成、R4の自然文修正と入力、必要なR5のtools/並列、R6の導入・backup/restore・実機・性能、R7の2 repo・5作業日・10実Task受入を保持する。Material 3 Expressiveは各操作を通常導線へ接続する時点で共通設計へ統合する。隔離試験の成功を実利用者の常用合格へ置き換えない。

戻す場合は本packetのpreimagesと所有差分だけを逆適用し、既存dirty/Vault/実Task/旧unknown lockを巻き戻さない。保存形式の変更はない。未完了の実行を停止確認前に別コードで再送しない。


2026-10-10（JST）更新。基準は `NEGI_TEAMS_MASTER_PLAN.ja.md` のPhase 0〜8と `REQUIREMENTS_TRACEABILITY.ja.md`。この表は実装・合成テスト・実モデル観測・人間受入を分ける。Git管理外の実行証拠も参照しており、実装差分の公開を全Phaseの完了宣言とは扱わない。

## 2026-10-10: 照合ロックのprocess寿命と通常一巡の段階別計測

証拠packet: `E:\Negi-Teams\.qa-temp\indexed-finalization-20261010\`。[計画版27](negi-teams-codex-replacement-plan.md)を更新した。常用合格は未完了。実provider呼出し・元実Task再送・実機・利用者受入・commit/push/公開は今回0。

### 実装と故障の境界

元の保持fixtureの起動保留は、`settings/configuration-writer.lock`のoperationなし`negi-configuration-writer/1`で説明できた。設定出版は完了しpendingはないが、admissionが`locked()`へwriter情報なしで入るため、中断後のlockを既存の署名付き出版復旧へ対応付けられない。これはこのlockによる起動拒否の診断であり、runtime全体のnative監査や旧fixtureの復旧成功ではない。

Windowsの新しい`LocalProjectConfiguration.admit()`だけを専用leaseへ変更した。同じ固定leafをCREATE_NEWで作り、DELETE_ON_CLOSE・share READとroot pinを使い、file/rootのnative handleをdirect Node parentへ移譲する。正常終了・callback例外は元handleのPID/creation token・canonical path・volume/UID・owner bytesを再検証して解放し、強制終了はOSが新しく作ったfile objectだけを消す。旧publication/unknown lockは開かず保持する。署名済みpublication/recovery・非Windowsの既存経路は維持する。

root-wide runtime guardをprovider I/O中に保持しない。helper/依存sourceのfingerprintを検証したsnapshotだけを制限環境で実行する。child開始前のsource準備失敗は登録しない。開始後の応答不明はin-process登録をNode終了まで保持し、callback・model・helperを再試行しない。これを旧unknown lockの自動復旧へ一般化しない。

### 検証と失敗を含む証拠

| ログ | actual結果・限界 |
|---|---|
| `profiled-worker-compiled.log` | 初期bootstrapは外部TSのmodule判定でexit1。外部packetのtype moduleを追加して新fixtureでやり直した。元失敗fixtureを保持 |
| `profiled-worker-compiled-after-bootstrap.log` / `profiled-worker-evidence-after-bootstrap.json` | 修正前buildの通常indexed起動・認証HTTP・実Windows Job、合成provider。最初のTaskを`ready_for_review`/live false/completionPending false、requested/observedともgpt-6.1-sol/mediumまで観測した。次のplanner turnが180秒でtimeoutし0 pass/1 fail・actual exit1、全体790141ms。二profile・再起動比較は未完了。故障fixture保持、終了後に開始PID不在を確認 |
| `timing.jsonl` / `timing-summary.json` | 委譲するprototype計測2994行、未終了span0。Task snapshot16件の中央値約14秒、publishResult3件の中央値約41秒、最大約84秒、scheduler.readの失敗2件は約30秒。inclusive spanが重なるため合算しない。因果の確定・常用benchmarkではない。Node24と先行Node20の時間を直接改善率へ換算しない |
| `admission-source-final.log` | 現source7/7 pass、fail/cancel/skip0、actual exit0、7893ms。publication/競合排他、callback例外、同時source準備、誤token/UID/hash/rootの解放拒否、旧lock bytes保持、別Node強制終了、実native取得後の応答喪失・callback0・再試行0を確認 |
| `admission-compiled-final.log` | 現compiled module/別Nodeで同じ7ケース7/7、fail/cancel/skip0、actual exit0、6509ms。sourceと重複し加算しない |
| `configuration-regression.log` | 既存設定の重点4/4 pass、fail/cancel/skip0、actual exit0、41027ms。モデル版pin/旧pin維持、partial/missing出版保留と署名復旧、保存後のfuture start保留と既存Task停止、Master開始との排他を確認 |
| `cold-startup-admission-matched.log` | 通常compiledの新しいindexed fixture1/1 pass、actual exit0、全体45441ms。必須Review接続一回と未照合providerの開始保留、thread/start・thread/resume・turn/start各0。通常worker一巡・性能合格ではない。先の`cold-startup-admission.log`はname pattern不一致で本ケースを選択しておらず合格証拠にしない |
| `typecheck-client.log` / `typecheck-server-final.log` / `build-server-final.log` / `build-client.log` | server/client型検査とbuild actual exit0。初期`typecheck-server.log`の未使用import errorは修正し、失敗logを保持。client UI変更なし |
| `independent-admission-audit.md` | native移譲・排他・PID/token/path/UID/bytes・解放順・unknown保持・既存経路を限定read-only監査。前処理失敗でも登録を残すP3を指摘され、準備を登録前へ分離し再照合。再監査は追加P1/P2/P3なし。試験代用ではない |

初期5ケースのsource/compiled成功も保持し、最終7ケースへ加算しない。故障fixtureと旧unknown lockは変更せず、現在の実モデルと人間受入を合成providerから推定しない。leaseで今後の孤児化を防いだことと、旧fixtureの復旧・性能・通常一巡の合格を分ける。

### 次に閉じるもの

Task終了保存・authority読取・次plannerのcontext構築にある重複照合とstorage待ちを特定し、freshな署名確認を維持して改善する。その後、新しい構成の二profile・再起動比較を通す。R1/R2全体、R3a/b、自然文修正、必要なtools/並列、導入・backup/restore・実機・性能、2 repo・5作業日・10実Taskの継続受入は未完了。Material 3 Expressiveは通常操作を接続する段階で更新する。

## 2026-10-10: 実装担当の要求設定と実行観測の表示

証拠packet: `E:\Negi-Teams\.qa-temp\task-model-indexed-worker-20261010\`。[計画版26](negi-teams-codex-replacement-plan.md)と[モデル設計版10](negi-teams-model-role-design.md#16-要求した設定と最後の実行観測2026-10-10)を更新した。Codex代替の常用合格は未完了。今回のproduction変更はV2 Taskの読取projection、M3画面、通常起動で同一Reviewを二度接続する処理の除去。権限・実行・署名・共有枠のgateを変更していない。

### 表示する情報

- 元Taskへ固定した要求provider/model/effortと、署名照合済み最新attemptの観測を別に表示する。現在の既定設定や要求RPCで観測を補わない。最新attemptに観測がない時は以前のattemptを代用しない。
- 読取照合error時は観測を未確認とする。requested effort nullは未指定、observed effort nullは未観測。観測記録の存在を実行成功・人間受入と表示しない。
- projectionはaccount参照・prompt・証拠path/receiptを返さない。旧V2 projectionにfieldがなければ未確認、legacyでは表示を隠す。文字列はtextContentで表示する。

### 検証結果と限界

| 証拠 | 結果・範囲 |
|---|---|
| `display-source.log` | 重点2 pass・57 name skip・actual exit0。実署名serviceの実行前/観測後とjournal改変の未確認表示、pageの要求/観測分離。pageのnull effort文言は後続の現sourceで確認 |
| `page-source-observation-final.log` | 現page全17 pass・fail0・actual exit0。既存操作のgate、completionPending、復旧、設定の未観測/null/旧projection/legacyを確認。上のpage重点と重複し加算しない |
| `browser-observation-final.log` / `browser-qa.json` | 現compiled HTTPと合成facade、headless Edge 1440/320/375px明暗、6 screenshot・4記録項目。長いmodel名、未確認/null effort、literal markup、refresh focus/reduced motion。POST0・横overflow0・runtime/console error0・actual exit0。実Task/実スマホ/利用者受入ではない |
| `typecheck-final.log` / `build-dedup-final.log` | server/client型検査と最新build、actual exit0。最新buildは下記の起動修正を含む。clientは型検査後に変更なし |
| `indexed-worker-compiled.log` / `indexed-worker-evidence.json` | 新しい通常indexed起動・認証HTTP・実署名/Git・実Windows Jobの試験は0 pass・1 fail・actual exit1、約569秒。最初のglobal implementerで編集を行い、journalのcomplete/verifyとverification/Reviewファイル保存を確認。APIの終端状態は観測上限まで得られず、二つ目のTask profileと再起動比較は未実施。合成providerで実モデル試験ではない |
| `retained-observation.log` / `retained-server.log` | 元Taskを再送せず同じfixtureを通常compiled起動で読む試みは、180秒の起動観測上限でactual exit1。認証Task詳細の終端確認には達していない。追加turn/startは0。失敗Taskと元記録を保持 |
| `startup-dedup-compiled.log` | 最新compiledの新しい隔離indexed起動は1 pass・1 name skip・actual exit0、試験全体約38.6秒。V2 openによる必須Review接続が正確に一回で、未照合providerの開始保留とthread/start・thread/resume・turn/start各0を確認。二profile試験はskipであり、通常worker一巡・性能の合格ではない |
| `independent-startup-audit.md` | indexの同一object guardを限定read-only監査。V2 open内の初回接続、legacy/異なる参加者の接続、後続のfreshな結果通知復元を保持し、この範囲の具体的P1/P2なし。試験の代用にはしない |
| `retained-dedup-observation.log` / `retained-dedup-server.log` / `retained-dedup-preservation.json` | 修正後も元fixtureの通常起動は保存状態・実行設定の照合でexecutionHeld、actual exit1。Review接続前に保留され接続回数0、認証Task終端には未到達。registration/run/verification/ownerの4記録のSHA不変、追加model turn0を後から読取比較。故障fixtureを保持し、復元・速度改善の成功にはしない |

初期browser/sourceの成功記録も保持する。観測試験は実行契約5分と、終了後の保存観測の時間を分離し、現testへ10分の観測上限・最新status/live/completionPending/errorの保存・一時的409の読取継続・childログ保存を追加した。元Taskの実行上限は変えず、model/worker/POSTを再送しない。この現testの二profile全体はまだ合格しておらず、時間枠の変更を性能改善の証拠にしない。

起動時の二重接続は、`LocalTaskService.open`がV2のReviewを既に接続して返し、indexが同じobjectを再接続していたもの。同一参加者だけ二回目を省き、legacy・異なる参加者の接続と後続の`recoverResultNotifications`は保持する。終端保存のfresh照合やcompletionPendingのbarrierは緩めない。この修正だけで今回の長い待ち時間の原因・解消を確定しない。

### 次の判断

通常起動・終了保存・結果contextの段階別の時間を記録し、元authorityのfresh照合を保持して不要な重複loadを減らす。保留した元fixtureは証拠を残し、復旧条件が整うまで再起動・再送を繰り返さない。API終端まで同じprocess/Taskを観測できる経路と、新しい使い捨て構成の二profile試験を閉じる。R4aのread-only調査では、通常chatにモデル修正開始tool/HTTPがないこと、既存revision証拠の`modelTurnStarted:false`を流用できないことを確認し、専用author authority/dispatchと人間adoptionの実装境界を計画へ追加した。

**R1/R2全体、R3a/b、Codex代替の常用合格は未完了。** 実providerで二profileの要求/観測一致、実利用者一巡、既存統括引継ぎ、自然文修正、必要なtools/並列、導入・backup/restore・実機・性能、R7の2 repo・5作業日・10実Task受入を継続する。実provider・元実Task再実行・実機・利用者受入・commit/push/公開は今回0。故障/保留fixtureを片付けて成功にしない。

## 2026-10-10: 今回のTaskの実装担当選択と確定前の選び直し

証拠packet: `E:\Negi-Teams\.qa-temp\task-model-override-ui-20261010\`。[計画版25](negi-teams-codex-replacement-plan.md)と[モデル設計版9](negi-teams-model-role-design.md#15-今回のtaskの実装担当と承認2026-10-10)のR3aを進めた。保存済みsetupのV2明示opt-in、対応済みCodex App Server/OpenAI adapter、code作業の実装担当が対象。全役割・全provider・常駐統括の自由切替を公開した状態ではない。

### 接続した操作と保持するauthority

- 候補GETは元draftの署名付きregistryと保存catalogに対応するprofile版だけを返す。モデル呼出し・契約staging・承認は0。候補ID/version/hashの個別指定かnullの既定復帰を明示preview POSTへ渡し、統括・account・command等の入力を拒否する。
- 元のplanner roles/receipt/configuration/proposal/source/baseを保存し、最終implementerだけTask pinへ変更する。元統括と異なる計画担当を同じreceiptで認証しない。候補はこの案の元設定版で固定され、新profileの追加は設定変更後の新しい案で扱う。
- 最初のexecution.jsonを上書きせず、execution variantと連番selection chainへ追記する。確定前は再選択・既定復帰・再起動後の読取が可能。同内容のpreviewは追加しない。128回変更上限、gap/case alias/不一致は保留。承認前の末尾削除だけは以前の選択へ戻り得るため、次のpreviewで表示担当を再確認する。異なる担当の古いpreviewは承認不可。
- configuration writer→共通authoring writerを使い、承認公開直前に選択head/contentを再読する。別タブの再選択はpreview digestかhead guardでproof前に拒否する。承認保存後は変更不可、完全一致再要求は元proofへ照合する。旧execution.jsonだけのdraftもそのまま読める。
- M3画面では担当選択→契約表示→確認チェック→確定を接続する。再選択・再確認はチェックを解除し、登録/保留中は選択を無効にする。狭い幅で担当を契約より前に置き、model/effortを全文表示する。ACK喪失は手動GET照合、確定でworkerは開始しない。

### 検証と残条件

| 証拠 | 結果と限界 |
|---|---|
| `override-source.log` | 新しい実構成重点1 pass・13 name skip・fail0・actual exit0、約41秒。合成plannerから実署名draft/authorityを作り、実装変更・元計画bytes保持・既定復帰・再起動・旧preview拒否・writer取得前の競合・case alias・確定後固定・承認retryを確認。worker turn0 |
| `authority-source-initial.log` | 既存のapproval ACK喪失/checkout復旧、context/source gateの重点2件は成功。新規testのproof参照をファイルpathと誤認し1件失敗したため、全体actual exit1を保持。修正後の新規結果は上の別ログ |
| `http-source.log` | 10 pass・fail0・actual exit0。認証/origin/厳密body/候補GET projection/個別指定・既定復帰/並行confirmation/read-only status。providerは合成facade |
| `authority-http-compiled.log` | 現compiled production moduleの重点4 pass・20 name skip・fail0・actual exit0、約102秒。新選択・旧immutable承認/復旧・context gate・HTTP候補を確認。sourceと重複し加算しない。合成providerと実署名/Gitの隔離構成 |
| `browser-visual-final.log` / `browser-qa.json` | 現compiled HTTP・headless Edge、1440/320/375px明暗・全体6＋viewport1 screenshot・8経路。preview5 POST、confirm2 POST（旧digest拒否1＋fixture登録1）。登録応答喪失→GET/no replay、reload、保留を確認。URL/title一致、横overflow0、runtime error0、意図的ERR_FAILED1。facadeは合成、実スマホではない |
| 型検査/build | `typecheck-final.log` と `build-visual-final.log` はactual exit0。今回変更したserver/clientの型検査とbuild |

独立read-onlyレビューのP2（Windowsのuppercase selectionが一覧から漏れて旧版へ戻る）を修正し、models/review/confirmの拒否を実構成testへ追加した。限定再監査は追加の具体P1/P2なし。監査担当は変更・試験をせず、親が差分とログを確認した。Browser plugin不在のため既存bundled Playwright/Edgeを使った。最初のtitle期待違い、成功したfixture確認応答喪失後の曖昧selectorも失敗ログとして保持した。実provider呼出し・元実Task再送・実機・実利用者受入・commit/push/公開は今回0。

**Codex代替の常用合格とR3a/bは未完了。** 二つの実profileでworker要求/実観測の一致、既存統括の出典付き引継ぎ、追加役割/担当構成が残る。R1/R2の必要な運用・実利用者一巡、R4自然文修正、必要なR5 tools/並列、R6導入・backup/restore・実機・性能、R7の2 repo・5作業日・10実Task受入を継続する。今回の約41/102秒は複数の署名/確認/Gitを含む隔離test全体であり、単一操作のlatencyではない。戻す場合は今回packetのpreimagesと所有差分だけを用い、既存dirty/Vault/署名済み実Taskを戻さない。新形式の保存済み選択は元証拠とともに保持し、旧コードへ戻して再承認/再実行しない。

## 2026-10-10: 担当モデルの設定画面と新Taskへの固定

証拠packet: `E:\Negi-Teams\.qa-temp\model-settings-runtime-20261010\`。[計画版24](negi-teams-codex-replacement-plan.md)と[モデル設計版8](negi-teams-model-role-design.md#14-担当モデル画面と新taskへの接続2026-10-10)のR3aを進めた。対応済みCodex App Server/OpenAI adapter、code作業の統括/実装、明示effort、保存済みsetupのV2明示opt-inが対象。任意の将来model ID・対応effortをhost catalogから読み、model名で役割・権限・検証・枠を固定しない。

### 設定から新しいTaskまで

- M3の担当モデル画面で、共通/projectの実装設定、共通統括設定、既存profile復帰、project設定の共通継承を選ぶ。profile登録とbindingは`select_model`で同じ署名済みconfiguration版へ保存する。previewと別のチェックを必要とし、保存だけでprovider turnを開始しない。
- 保存済み・再起動待ち・起動後に新Taskへ使える状態を区別する。runtimeがreadyのmodels APIだけ`appliedToExecution:true`とし、起動版・active V2・live catalog/account admissionを確認する。起動時の選択はworkerの実観測とは表示しない。過去previewのfalse、確定済みTaskの元profile/署名bytesは保持する。
- 再起動待ちでも現在版を照合して設定を訂正できる。catalog接続失敗時も署名済みregistryのverified・対応profileへ戻せるが、新profileのoffline作成は不可。復帰後も起動/新Taskでlive admissionを要求する。ACK喪失はGETで保存状態を読み、自動POSTしない。
- 必須モデルがcatalogから消えた時も、verified account再照合後のmetadata observerから復旧用catalogを保持する。要求モデルの拒否・thread/turnのgateは維持し、observerの例外や改変は実行権限にならない。

### 独立監査で閉じた復旧・会話切替の不整合

P2だった、保存後の設定訂正不可と必須モデル消失時の復帰不能を、現在版CASの設定訂正・offlineの署名済みprofile復帰・admission前の読取catalogで修正した。既存統括と異なるmodel/effort/providerの設定を保存して次回起動が必ず失敗するP2は、署名済みresident会話authorityをpreviewとwriter内の保存直前で再照合して拒否する。低水準binding、project restore/upsert、V1からの初回registry移行もこの制約を使う。preview後に会話条件が変わった場合はpending/proof/publicationより前に拒否する。

UIの「統括bindingがあるならcatalog選択不可」は、新規会話がまだ無い環境のモデル消失を復旧不能にするP2だった。`coordinatorConstraint`のnone/registered/heldで判定し、会話なしは旧bindingがあっても候補を選べる、既存会話は同じ条件のprofile、authority不明は全変更保留とした。限定したread-only再監査は、追加の具体P1/P2なし。親担当がdiff確認と試験を行い、監査担当は変更・試験を行っていない。

会話authority不明時は実装だけの訂正も保留する。会話記録にはaccountRefがなく、保存時の同provider/model/effort制約だけではaccount同一性を保証しない。起動後のcatalogは観測時点のsnapshotで、新Task/再起動のlive account/capability照合を保持する。既存統括の別モデルへの出典付き引継ぎはR3bで実装する。

### 検証と実利用の境界

| 証拠 | 実際の結果と限界 |
|---|---|
| `settings-resident-final.log` | 10 pass・17 name skip・fail0・actual exit0。実署名configuration/CAS・atomic登録/割当・元版保持、HTTPの認証/origin/opaque selection、offline復帰、V1移行と低水準bindingのresident拒否、preview後の条件変更でpublication前拒否。providerは合成 |
| `settings-ui-final.log` | 最終UI条件とproof非公開確認を訂正した重点5 pass・15 name skip・fail0・actual exit0。上の集合と重複し加算しない。scripts parseは静的確認で、UI分岐は下のbrowser証拠で確認 |
| `catalog-recovery.log` / `catalog-recovery-compiled-final.log` | source/compiled各6 pass・26 name skip・fail0・actual exit0。実app-server clientと合成protocolで、必須モデル消失前の読取catalog、observer改変/例外、account変化・旧observer互換・foreign provider/model gateを確認。実providerではない |
| `startup-source.log` | 通常indexed child server重点1 pass・4 name skip・fail0・actual exit0、約398秒。三回の通常起動・二回の合成planner turn。画面APIの選択保存→再起動→新draftに新pin、元登録Task bytes不変を確認。worker turn0。後追加のresident guardは下の最終復旧とHTTP集合で確認 |
| `startup-compiled-current-final.log` | 現compiled serverと署名済みresident guardの通常一巡1 pass・5 name skip・fail0・actual exit0、約410秒。既存統括会話を保持した実装担当変更、三回の起動、二回の合成planner turn、再起動後の新Task pinと元登録bytes不変を確認。sourceと重複し加算しない。worker turn0 |
| `startup-resident-recovery-final.log` | 現resident guardで通常indexed復旧重点1 pass・5 name skip・fail0・actual exit0、約207秒。必須worker消失→thread作成前hold→catalog読取→署名済みprofileへ認証復帰→再起動ready。provider turn0。同じ経路の先行`startup-catalog-recovery.log`は約137秒で、加算しない |
| `browser-resident-final.log` / `browser-qa.json` | 現compiled HTTP・headless Edge、1440/320/375px明暗・全体8＋viewport1 screenshot・7確認経路・5 POST・preview読取11。別チェック→HTTP応答の意図的喪失→GET/no replay、再起動前訂正、project継承、catalogなし復帰、統括のregistered/none/heldを確認。URL/title一致・横overflow0・runtime error0・意図的ERR_FAILED1・actual exit0。configurationと会話authorityは合成facadeで、実署名/実worker/実スマホではない |
| 型検査/build | `typecheck-current-final.log` / `build-ui-final.log`はactual exit0。server/client型検査と現server/client build |

初期pure testはprofile一覧の末尾を選択版と誤認して1 fail、修正して`model-unit-first.log`を保持した。bundled runtimeのrealpath EPERM、compiled TS loaderのWindows path指定、optionのdisabledをPlaywrightで誤判定したbrowser assertも初期失敗ログとして保持する。最後のbrowserはDOM propertyで確認し、保存成功fixtureを再送して元Taskを試していない。成功した使い捨てfixtureのみ所有testが片付け、過去の故障/保留fixtureと証拠を保持する。実provider call・元実Task再実行・実機・実利用者受入・commit/push/公開は今回0。

**Codex代替の常用合格とR3a/bは未完了。** Task個別指定の通常画面、二つの実profileでworker要求/実観測の一致、既存統括の別モデルへの引継ぎ、追加役割/作業構成が残る。R1/R2の必要な運用・実利用者一巡、R4自然文修正、必要なR5 tools/並列、R6導入・backup/restore・実機・性能、R7の2 repo・5作業日・10実Task受入を継続する。数分の隔離試験全体には複数の起動/turn/保存照合を含み、単一操作のlatencyや常用性能の合格を示さない。configuration64版/profile128件の長期移行もR6に残す。以降は先行段階の履歴。

## 2026-10-10: 通常画面の受入成果反映と明示undo

証拠packet: `E:\Negi-Teams\.qa-temp\application-actions-ui-20261010\`。[計画版23](negi-teams-codex-replacement-plan.md)のR2へ、公開反映・明示undo・履歴・元会話通知を接続した。保存済みsetupのV2明示opt-inだけに別capability `accepted-native-object/1` を渡す。未指定・legacyは無効。モデル、browser payload、現在の既定設定からtargetやcommandを選ばず、元の認証済み登録と固定verificationから解決する。

### 接続した通常導線

- 「反映先を確認」で現在の受入版・反映先・変更を表示し、チェック後の認証same-origin POSTで反映する。source lock→acceptance lockをnative反映・固定検証・署名結果・actual終了保存まで保持する。保存完了した既存のprivate `/1` authority/receipt/native契約を再利用する。
- 操作IDをPOST前にURLへ保持し、同IDの再要求はfresh target captureより先に保存記録を観測する。応答喪失・reloadはGETへ戻り、自動POSTしない。新しい操作は過去のapplication/undoに未解決記録があれば保留する。既知の検証失敗による復元と、終了不明の保留を区別する。
- undoは選択した成功操作だけをfreshに確認し、戻す変更の表示・別のチェック・別POSTを要求する。元object/退避内容と現在のtargetを照合し、他の編集を上書きしない。元のapplication受入とは別の人間確認receiptを保存する。実行中の反映・undo・復旧・終了待ちは同じservice slotを使い、closeが待つ。
- application/undoの集計とcatalog digestをimmutable通知へ追加し、既存TaskResultStoreから元会話へ届ける。元origin・createdBy・execution/profileは不変、空の旧履歴では追加fieldを省略する。画面と次の同会話依頼へ「保存済み操作の集計」として渡し、現在のworking treeを保証する情報とは表示しない。

### 独立監査と修正

操作directoryだけの一覧では、元storage消失後に別IDの新writerを開始できるP1候補を修正した。別領域の署名済みapplication/undo envelopeも既存HMAC readerで検証してunionし、失われたstorageをheldへ残す。Windowsのcase aliasによるprefix見落としも、case insensitiveなcandidate選別と元nameのexact lowercase検証で閉じた。全root累積6000 receiptで全runが永久保留になるP2は、全体件数capを除く`opendir` streamingへ変更した。保持するsetと上限はrun別100操作。新規は予約前に上限を確認し、既存読取とundoは保持する。

限定した再監査は追加の具体P1/P2なし。監査担当はread-onlyで、実装・試験・diff確認は親担当。全proof scanの長期latency、run別signed index/migration、複数processの同時追加、crash-left pendingの運用は未確認でR1/R6へ残す。上限増加だけで解決したとは扱わない。

### 検証と受入の範囲

| 証拠 | 実際の結果と限界 |
|---|---|
| `native-source-final.log` | 2 pass・40 name skip・fail0・actual exit0。公開cap opt-in、stale preview拒否、実native/Git/Windows Jobの反映→同ID観測→別確認undo→再起動読取→元会話通知。署名済み操作のstorage欠落とWindows case aliasも新writeを保留。provider/人間は合成 |
| `native-compiled-streaming.log` | 同じ重点2 pass・40 skip・fail0・actual exit0。最終の上限前拒否とcheckbox style調整より前のcompiled確認。`native-compiled-current-build.log`を現buildの通常一巡の証拠として別記し、重複加算しない |
| `native-compiled-current-build.log` | 現buildの通常一巡1 pass・41 name skip・fail0・actual exit0。公開反映と同ID再要求、stale拒否、別確認undo、再起動後の状態/元会話通知を実nativeで確認。modelと人間確認はfixture |
| `public-unit-streaming.log` | 23 pass・fail0・actual exit0。HTTP認証/origin/exact opaque payload、画面の別確認・ACK loss→GET、旧通知互換・元会話/固定profile・再起動配送、6001件の他run envelopeを通すstreaming traversal。6001件のケースの署名readerはfixtureで、実署名と性能の実証ではない |
| `startup-source.log` | 1 pass・4 skip・fail0・actual exit0、約256秒。通常indexed起動の合成plannerから契約確認・登録・認証GETで公開capabilityを確認し、reopenでworker/modelの再送0。実利用の性能基準を満たした証拠ではない |
| `browser-final.log` / `browser-qa.json` | headless Edgeの1440/320/375px・明暗、9 screenshot、4 flow、2 POST・undo read1・preview read1。確認→実HTTP応答の意図的喪失→操作ID保持→reload GET、取消のfresh確認と別チェック、unknown保留。runtime error0、意図的ERR_FAILED1、actual exit0。認証済みcompiled HTTPと合成facadeで、実target編集/実スマホ/人間受入ではない |
| `typecheck-final.log` / `build-final.log` | actual exit0。server/client型検査とbuild |

最初のnative testは新testの括弧一個の構文誤りでactual exit1となり、`native-source-first.log`を保持した。native処理開始前の失敗で、修正後はfresh fixtureで確認した。過去packetの失敗・故障/保留fixtureも保持する。成功した使い捨てfixtureだけを所有testが片付け、元実Taskの再実行、実provider call、実機、利用者受入は今回0。commit/push/公開0。

**R1/R2全体とCodex代替の常用合格は未完了。** 次は必要な保留状態の運用と通常起動からの実利用者一巡を確認し、R3aのモデル設定実適用とR4aの自然文修正を優先する。model/role/profile/binding/composition/adapterの分離と実行中の固定bindingを維持し、設定APIの`appliedToExecution:false`を今回の反映capabilityと混同しない。以降は先行段階の履歴。

## 2026-10-10: 選択した終端操作の認証復旧と証拠の保持

証拠packet: `E:\Negi-Teams\.qa-temp\application-native-recovery-ui-20261010\`。版21の限定native復旧を、保存済みsetupによるV2明示opt-in・登録済みTask・認証HTTP・Material 3 Expressive画面へ接続した。元parent/helperの両方の終了と署名済み終端resultを確認できる操作だけを対象にする。新しい対象反映/undoの公開は未完了で、`canApply:false`/`canRollback:false`を保持する。[計画版22](negi-teams-codex-replacement-plan.md)を参照する。

### 選択・確認・復旧の導線

- 一覧は従来のmetadata読取だけを行う。「確認して復旧」で選択した一件にread-only helperを使い、保存済みauthority、現在のnative capture、固定helper sourceをpreviewへ束縛する。GETで計画・barrier・progress・receiptを作らない。
- 別の確認文とチェック後のPOSTは、fresh inspectionとpreviewを照合し、実helperの取得時にも同じpacket/capture/sourceを要求する。認証・same-origin・exact UUID/kind/config・登録済みTask・実行中でない状態を確認する。service全体でnative復旧を一件に制限し、終了待ちへ含める。通常起動の能力は明示opt-inに限定する。
- 初回の復旧intent、再開/観測/barrierの別認可receiptを実ready raw bytesへ署名束縛する。finishは実childのactual exit0と出力drainまで必要とし、結果保存は元の復旧authorityから公開する。ACK喪失は選択を消して手動GET更新へ戻し、自動POSTや元writer/check/modelの再送をしない。

### 独立監査のP1と修正

初期レビューで、Nodeの署名照合後からnativeの保護解放までに、phase-ready/認可receipt/署名鍵などを削除・置換できるP1を検出した。署名/storeの成功したtrusted readをscoped inventoryへ収集し、元操作と復旧済み元applicationを含むundoの参照先・人間確認・鍵をearly evidenceとしてpinする。callbackで新規保存して再読した証拠はlate evidenceとして送信し、実helperがhash・root・allowlist・UIDを照合してpinした後にだけ削除へ進む。外部authority読取は拒否し、native pin取得後のlive Git/object照合だけを明示してinventoryから外す。

内部packet/authority `/1`のserialized recipeは変更せず、外側control `/2`でearly/late evidenceを追加する。既存artifact/key/receiptのfile handleはread sharingだけとし、書換え・削除・置換を拒否する。proof-root directoryは新receiptの公開のためread/write sharingを許すがdelete sharingは許さず、rootのrename/deleteとidentity driftを拒否する。現helperは33,904 bytes、SHA-256 `64a548dd768d4b395dc3576dcafa9700f1f9a0f2bf0de7b2ae9780423bfedbfd`、既知の過去tupleはappend-only catalogで読む。限定した独立再監査は追加P1/P2なし。コード変更・process起動・試験は親担当が行い、監査担当はread-onlyとした。

### 最終確認と失敗を分けた記録

| 証拠 | 実際の結果と範囲 |
|---|---|
| `host-source-final.txt` | 現helperのsource matrixは8 pass・1 fail・39 name skip・actual exit1。apply/失敗復元、UI apply/resume/observe/barrier、phase-ready/認可receipt喪失を確認。resumeは復旧済み元applicationからfresh undoのUI復旧まで含む。残るfailはunlinkの共有違反EBUSYを期待文に含めていなかった試験側の誤り |
| `host-source-evidence-pin-final.txt` / `host-source-evidence-pin-corrected.txt` | 前者0 pass・1 fail・47 skip・exit1。自動の第2barrier helperにも最初の人間認可phaseのassertをかけた試験側の誤り。対象phaseを限定した後者は1 pass・fail0・47 skip・actual exit0。鍵/plan/readyのunlinkが共有違反で拒否され、その後の正常復旧まで確認 |
| `host-compiled-proofs-final.txt` / `host-compiled-evidence-pin-corrected.txt` | 現buildのcompiled matrixは3 pass・1 fail・44 skip・exit1。resume→undo、barrier、phase認可receipt喪失は成功。同じ試験assertの誤りを修正したfresh compiled一件は1 pass・fail0・47 skip・actual exit0。集合は重複し加算しない |
| `inventory-contract-final.txt` / `inventory-contract-compiled.txt` | source/compiled各5 pass・fail0・actual exit0。旧tuple・ready /1-/2・strict証拠形式、並行するinventory、署名鍵/receiptの読取収集、明示live読取の分離、外部authority読取拒否 |
| `store-page-http-final.txt` | 22 pass・fail0・actual exit0。旧store、page state/確認/ACK loss、認証・origin・query/payload検証。最終proof-root共有修正前の同じUI/HTTPの試験であり、最終native証拠には上のhost集合を使う |
| `facade-source.txt` / `startup-native-capability.txt` | facade重点2 pass・38 skip、通常startup重点1 pass・4 skip、各fail0・actual exit0。capability組合せとsingle-flight、保存済みsetup/indexed起動から契約登録・認証GETの明示native capabilityを確認。providerはfixture、登録からの新worker turnは0 |
| `typecheck-proofs-final.txt` / `build-proofs-final.txt` | actual exit0。TypeScriptとserver/client build |
| `browser-fallback.txt` / `browser-qa.json` | headless Edge、actual exit0。1440/320/375pxの明暗と8 screenshot。選択した一件のGET→チェック→POST、未知操作の保留、実HTTP POST後の意図的ACK loss→manual GET、通常成功を4 flowで確認。計2 POST・selected read3、runtime error0・意図的network error1。認証済みcompiled HTTPと合成facadeであり、実target編集や実スマホ受入ではない |

初期型検査、preview hashの余計なidentity field、authority inventoryにlive Git読取を含めた拒否、proof-root directoryのread-only共有によるreceipt link公開EBUSY、Windows compiled loader URL、bundled browser runtimeのrealpath EPERMも失敗ログとして保持する。最終修正後の正常publication smokeは1 pass・actual exit0。失敗した元operationを再送していない。成功fixtureだけを試験自身で片付け、故障/保留fixtureのguard・lock・barrierと元証拠は残す。証拠名のfinalを全成功の意味には使わない。

### 完成扱いにしない範囲

今回のhostは実native/Git/Windows Jobと別Node、modelと人間確認はfixture。browserは合成データ。実provider、元の実Task再実行、実機、実利用者受入は今回0。旧形式、live/unknown process、pre-intent orphan、削除とprogress追記の間の中断、2-row partial、一般的な部分変更は保留する。barrier解放後のACK喪失にtarget driftが続く場合は保護が既に不在のことがあり、保持を推定表示しない。

次は残る復旧状態の分類・保留理由と利用者操作を閉じ、通常画面の別の人間確認・反映・undo・元会話通知を接続する。その後R3aのモデル設定実適用とR4aの自然文修正、R3bの常駐統括/担当構成、必要なtools/並列、導入/実機、R7の2 repo・5作業日・10実Task受入へ進む。[モデル設計版7](negi-teams-model-role-design.md)と設定APIの `appliedToExecution:false` を保持する。**R1/R2全体とCodex代替の常用合格は未完了。** 以降は先行段階の履歴。

## 2026-10-10: 終端結果と元process終了に基づく限定native復旧

証拠packet: `E:\Negi-Teams\.qa-temp\application-native-recovery-20261010\`。新しいnative-ready署名を持つprivate application/undoで、元parent/helperが両方終了し、署名済み終端resultがあるfinish未観測だけを限定復旧する。元writer・固定検証・modelを起動し直さず、元targetと成果を照合して保護解放と結果公開を完了する。認証UIの新cleanup capabilityは未接続、公開`canApply:false`/`canRollback:false`は継続。[計画版21](negi-teams-codex-replacement-plan.md)を参照する。

### 限定した復旧契約

- fixed recovery helperは元readyのparent/helper PID・startTokenの終了、guard/lock/journalのUID・hash、元Git、terminal target/backup/quarantineのUID・bytes・ADS・owner/group/DACL・属性・親列、署名参照先のartifactをpinして再照合する。元processがlive/unknown、旧leaseなし、元result欠損、target/Git/objectの差異は保留する。
- 別のdurable barrierとprogressを作成→compact plan・exact ready raw bytes・復旧intentを保存/再読→guard解放とprogress flush→元application lock解放とprogress flush→実helper exit0/出力drain→復旧finish署名→別helperでbarrier解放→actual exit0と完了証拠→released公開の順を必要とする。HMAC鍵はnativeへ渡さない。releaseを送信し得た後にhelperをkillしない。
- cleanup完了のACK喪失はfull progressと元cleanup helper終了から観測し、intent署名後のrelease未送信はacquiredだけの状態から再開する。plan-onlyは保存済みscope/authority schema/packet hashと互換semanticを確認して既存planを使う。新helperのtupleは起動前にcatalog照合し、過去authorityの構成/順序は版付きで保持する。対応外の版を現在の実装へ読み替えない。
- 初回cleanup completionのready frameも、署名保存したreadyの原bytesに完全一致するまでfinishを公開しない。独立監査のP2だったready後の60秒timerとplan-only互換更新拒否は修正した。timerは開始照合直後に解除し、遅い署名処理によるorphanを防ぐ。

### 実行証拠と失敗履歴

| 証拠 | 結果と範囲 |
|---|---|
| `store-recovery-final.txt` | 16 pass・fail0・skip0・actual exit0。署名/store旧互換、release hybrid拒否、版付きsource semantic、compact planのforeign authority拒否。互換更新は二つのreviewed tupleを模したfixture catalogの契約試験であり、実installer更新試験ではない |
| `host-source-final.txt` | 先行source matrixは12 pass・1 fail・21 name skip・actual exit1。apply/失敗復元/undo、cleanup・barrier ACK loss、plan-only/未送信intent、live parent/同bytes別Git UID/target drift/guard tamper/終端証拠lossを含む。orphanは正しく保留したが期待エラー文が違ってfail。ログ名のfinalを全成功の意味に使わない |
| `host-source-targeted-final.txt` | 最終修正後7 pass・fail0・30 name skip・actual exit0。apply、plan-only、intent未送信、pre-intent orphan保留、61秒署名待ち、署名readyとの不一致拒否、barrier ACK loss後のtarget drift保留。故障後は元writer/check/modelを再送せず元証拠を読む |
| `host-compiled-targeted-final.txt` | 最新buildのcompiled moduleを使う別Nodeで5 pass・fail0・32 name skip・actual exit0。apply/undo、intent未送信、pre-intent orphan、ready不一致。sourceと同じfixtureの範囲であり、実利用者の反映ではない |
| `host-source-rolledback-pinned.txt` | 1 pass・fail0・33 name skip・actual exit0。復元済みclean checkoutのGit readがindex statを更新する初期不具合を、nativeのexact Git pin取得後にlive照合する順序へ修正して確認 |
| 型検査/build | `typecheck-final.txt` / `build-recovery-final.txt` はactual exit0。初期型検査は未使用変数でexit2、修正して初期ログを保持 |

初期source matrixは5 pass/3 fail、Git identity診断と修正中のsource fingerprint差を含む。診断/resume途中の失敗も保持する。初期compiled commandはfresh childのcwdからtsxを解決できず0 pass/6 fail・actual exit1、元の反映開始前に失敗。repo rootを固定した先行compiledは5 pass/1 fail・actual exit1で、残る1件はorphan期待文の誤りだった。最終のfresh対象試験で確認し、失敗した元operationを再送・削除していない。各集合は重複するため加算しない。

host試験は実Windows native/Git/Windows Jobと別Node、modelと人間確認はfixture。成功したdisposable fixtureだけを試験自身で片付け、失敗/保留fixtureのguard・lock・barrier・元証拠は保持する。今回の実provider・browser・実機・元実Taskの再実行は0。指定差分の独立最終監査は未解決P1/P2なしと判定した。監査側のコード変更・process起動・試験実行は0、親担当が実差分とactual exitを確認した。監査記録・保存保護はpacketの`independent-audit-final.md`、`qa-report.md`、`preservation-final.json`へ記す。

### 保留境界と次の単位

pre-intent orphanは元guard/lockと新barrierを保持して保留する。protection削除とprogress追記の間の中断、2-row partial、未知のschema/source、一般的な部分mutationも自動復旧しない。barrier解放後のACK喪失に続いてtargetが変わった場合は、**保護が既に不在のまま保留**となり、保護が残るとは表示しない。汎用の明示復旧、保持期限、SACL/ACLの完全排他、停電耐性、外部writerの隔離は今回の限定範囲外。

次は残る復旧状態の扱いと認証画面への接続、通常起動からの別の人間確認・反映・undo・通知を閉じる。その後、[モデル設計版7](negi-teams-model-role-design.md)の役割/profile/binding/composition分離を設定UIと実dispatchへ接続し、R3aと自然文修正R4aを優先する。常駐統括/担当構成、必要なtools/並列、導入/実機、R7の2 repo・5作業日・10実Taskの利用者受入も残る。設定保存の`appliedToExecution:false`を実適用完了へ替えない。R1/R2全体とCodex代替の常用合格は未完了。以降は先行段階の履歴。

## 2026-10-10: 編集前のnative開始証拠とundo計画の再照合

証拠packet: `E:\Negi-Teams\.qa-temp\application-native-checkpoint-20261010\`。private application/undoの編集前に、元nativeの開始証拠を署名保存し、元intentとnative journalへ束縛する新protocolを追加した。これはfinish未観測からの復旧に必要な準備であり、復旧helper自体は未実装。公開writer/undoの`canApply:false`/`canRollback:false`を保持する。[計画版20](negi-teams-codex-replacement-plan.md)を参照する。

### 保存と編集前確認

- application native/3、undo native/2で、元packetとhelper source、ready frameの原bytes・改行、helper PID/startToken、parent PID/startTokenとlease、guard/lock/journalのpath・physical identity・hashを固定する。署名済みnative-ready→元object/計画を含むintent→保存済みintentの再読→nativeの一回限りのbind-intentとjournal flush→編集の順を必要とする。HMAC鍵はnativeへ渡さない。
- nativeはbind前の編集を拒否し、bind直前に元Git・guard/lock/journalを再照合する。undo-readyではundo-bound追記後のjournal hashをleaseへ更新する。ACK喪失・不正ACKはsessionを保留し、bindや編集を再送しない。
- 独立監査で、undoが署名済み計画を読み直さずin-memory計画から編集できる問題を検出した。共有`readApplicationUndoIntent`で元released authority、人間確認、exact plan hash/形、native packet/source、ready署名、コピーした元objectを再読するよう修正した。intent署名後の計画削除/改変ではbind/rollback/finishを呼ばず、targetは反映済みのまま保持する。
- 完了やmetadata復旧を読む場合も元ready署名・intent-bound journal・completionのparent/helperを照合する。旧application/undo形式の履歴とAPIを保持し、旧操作へ新leaseを推定追加しない。新source snapshotはapplication 110,000 bytes未満の固定上限でhash検証する。ownerとinspection helperのsourceは変更していない。

### 隔離検証

| 証拠 | 結果と範囲 |
|---|---|
| `store-checkpoint-initial.txt` / `store-undo-preread-final.txt` | 前者14 pass、後者13 pass、各fail0・skip0・actual exit0。署名domain/scope、改変・不正lease・束縛の拒否、旧store形式、共有undo plan validator。native開始identityはこの純fixture集合では合成。集合は重複する |
| `native-checkpoint-source-final.txt` / `native-checkpoint-compiled-final.txt` | source2 pass・18 name skip、compiled4 pass・16 name skip、各fail0・actual exit0。新開始証拠・bind前編集拒否・一回のbind・completion link、readyだけ保存した実helperのexit1/target編集0/guard保持。compiledは旧native/1混在apply/rollbackとcontrol順序も含む |
| `native-v2-compatibility-final.txt` | compiled旧native/2の混在modify/add/delete、ADS/object metadataのrollback。1 pass・19 name skip・fail0・actual exit0 |
| `host-checkpoint-source-initial.txt` / `host-checkpoint-compiled-final.txt` | source実host6 pass・13 name skip、compiled重点2 pass・17 name skip、各fail0・actual exit0。実native/Git/Windows Job・別Nodeの反映/失敗復元/明示undo/ACK喪失の元metadata復旧/確認後drift拒否。modelと人間確認はfixture。undo計画再読修正前の証拠であり、修正後は下の重点試験で確認 |
| `host-undo-preread-source-final.txt` / `host-undo-tamper-source-final.txt` | 初期sourceの計画lossはpass、tamperは期待エラー文の誤りでfail、actual exit1を保持。実装はartifact改変を拒否していた。期待文を修正したfresh fixtureのtamper1 pass・20 name skip・fail0・actual exit0。元の保留operationを再送しない |
| `host-undo-preread-compiled-final.txt` | 修正後compiledのfresh Node正常undoと、intent署名直後の計画削除/改変。3 pass・18 name skip・fail0・actual exit0。故障2件はbind/rollback/finish各0、journalはacquired/undo-boundだけ、target/元application不変、guard保持、result/releasedなし |
| 型検査/build | 最終`typecheck-preread-final.txt`、`build-preread-final.txt`はactual exit0。初期型検査actual exit2のliteral型/phase union/importを修正し、初期ログを保持する。setup初回のWindows drive importもfile URLへ修正した |

指定差分の独立再監査は、undo計画再読の修正後に未解決P1/P2なしと判定した。監査担当はコード変更・process起動・試験再実行をしておらず、親担当が実差分と最終ログを確認した。checkpoint/hybrid版の広い試験matrix、全dirty tree、browser/実機/利用者受入は監査範囲外である。

sourceとcompiled、部品とhostの集合を加算しない。expected heldのready-only/計画故障fixture、初期tamper失敗fixtureと元guard/lockを保持する。最後の指定差分の独立監査と保存保護の詳細はpacketの`independent-audit-final.md`、`qa-report.md`、`preservation-final.json`へ記録する。

### 次の単位と未確認事項

次は署名済み終端resultがあり、元parent/helperの両方をexact identityで終了確認できるfinish未観測だけを、専用helperで再照合する限定復旧を実装する。元guard/lock/journalとterminal target/Git/objectを照合し、実recovery finishを保存してから結果公開へ進む。live parentのhelper喪失、旧leaseなし操作、部分mutation、result/保護欠損・改変は保留する。手動guard削除や編集の再送で代替しない。

今回のUI・実provider・元実Taskの再実行は0。通常画面の別の人間確認・反映・undo・通知、一般的な部分復旧、保持期限、SACL/ACLの完全排他、電源断、モデル設定UIと実dispatch、自然文修正、必要なtools/並列、導入/実機、R7の2 repo・5作業日・10実Taskの利用者受入は残る。モデルの自由な割当は[設計版7](negi-teams-model-role-design.md)の役割/profile/binding/composition分離を継続し、設定APIの`appliedToExecution:false`を実適用済み表示へ替えない。R1/R2全体とCodex代替の常用合格は未完了。以降は先行段階の履歴。

## 2026-10-10: 認証付きの反映保存状態とMaterial 3 Expressive復旧画面

証拠packet: `E:\Negi-Teams\.qa-temp\application-recovery-ui-20261010\`。版18のnative-finish署名に基づくmetadata公開復旧を、通常Task facade・V2 service・認証HTTP・Material 3 Expressiveへ接続した。保存済みsetupのV2通常起動は元の明示opt-inを必要とし、その参加者に`applicationReleaseRecovery: signed-native-finish/1`を付与する。既定の旧Task経路は利用不可。反映/undo writerの認証操作は公開せず、`canApply:false`/`canRollback:false`を保持する。[計画版19](negi-teams-codex-replacement-plan.md)を参照する。

### 通常経路へ接続した範囲

- GETは登録済みrun/config/bindingから元操作を読み、署名済みresult・native-finish・Windows Job終了・元intent/bundle/journal/objectを照合する。公開DTOは保留/状態保存待ち/保存完了と安全な説明、operation ID、preview hashだけを返す。内部artifact・target path・commandは返さない。読取でwriter/native/check/providerを起動せず、元証拠を変更しない。
- catalogは最大100操作、1page最大10操作と各undoを扱う。元operationとundo予約の所属もcatalog hashへ固定する。2page目以降は同じhashを必要とし、所属変更・危険なdirectory・不明読取は保留する。
- POSTはcookie認証・same-origin・bounded body・exact fieldsを必要とする。元登録のconfig/bindingとfresh preview hashを再照合し、元application/undo別domainの限定reconcilerで不足するreleasedだけを保存する。保存済みの再要求は読取に戻り、shutdown追跡へ含める。現在の受入やcheckoutを元履歴の代わりに使わない。
- 「反映先を確認」から選択したTaskを保持して「反映の保存状態」へ移れる。終了確認済みの操作を選択し、checkboxで確認してから保存を完了する。通信断・不正応答では選択とactionを消し、自動POST再送をせず、利用者のGET更新へ戻す。保留状態には保存ボタンを出さない。login後も選択したTaskを保持する。

### 隔離検証と独立監査

| 最終証拠 | 確認した範囲・結果 |
|---|---|
| `page-http-auth-initial.txt` | 36 pass・fail0・skip0・actual exit0。M3画面のVM動作、既存反映preview、認証/HTTP。選択と確認、exact POST、通信断後のGET、stale/malformed応答、別run、不正kind/hash/追加field/query、foreign origin、内部エラーの非公開を確認。後の変更はCSSの配置だけで、実ブラウザーとbuildで確認 |
| `host-facade-final.txt` | 3 pass・fail0・55 name skip・actual exit0。private signed metadata fixture2件と通常facade登録1件。実Windows Job終了、GET無変更、config/binding/domain/stale preview拒否、同時/再要求の元公開、終了証拠欠損/改変の保留、undo所属変更でcatalog失効、11操作のpage境界、明示capabilityの有無を確認。native completion自体はこの集合では合成 |
| `native-host-source.txt` / `native-host-compiled.txt` | 各2 pass・fail0・17 name skip・actual exit0。実native/Git/Windows Jobのmodify/delete/ADS/add、application/undoのACK喪失、別Nodeから公開metadata coreで照合・保存を確認。対象編集/native/checkの再実行は0、target/元journal/check/postimage/completion/quarantine不変。確認/modelはfixture。sourceとcompiledは重複する |
| 型検査/build | `typecheck-final.txt`と最後のCSS修正後の`build-responsive-final.txt`はactual exit0。初期型検査は存在しない追跡methodでactual exit2となり、既存`track`への接続へ修正した。初期ログを保持する。Python helper sourceは変更していない |
| `browser-qa-responsive-fixed.txt` / `browser-qa.json` / `qa-report.md` | compiled認証HTTPとfake metadata serviceを使うheadless Edge、bundled Playwright。1440/320/375px×明暗、8 screenshot、横overflowなし。通信断flowはserverの保存成功後に応答を遮断し、manual GETで保存完了へ戻る。lost-responseとnormal-successの各1 POST、合計2 POST、runtime error0、意図的network error1。ブラウザー/HTTP/VMの集合も加算しない |
| 指定差分の独立read-only監査 | catalog hashにundo所属が含まれない指摘を修正し、host試験を追加。元authority・domain・fresh preview・同時/再要求・read-only GET・認証/エラー・通信断無再送を再監査し、指定範囲に未解決blockerなし。全dirty tree、実browser画像、実機の監査ではない。画像は親担当が確認した |

初回browser commandはbundled runtimeを解決できずEPERM・actual exit1、既存Nodeのsymlink flagsを指定して解消した。次の狭幅確認でglobal list CSSのspecificityが局所gridより強く、320pxの文字が縦折返しになった。修正途中のbrowser実行も通信断fixtureの待機timeout・actual exit1となった。`responsive-before/`、`responsive-failed/`、各初期/失敗ログを保持し、`.negi-ui .publication-item`へscopeを付けてlayoutを直した。応答喪失fixtureもserver response成功後のPlaywright route abortへ固定し、上記最終actual exit0を確認した。実通信の全故障や実スマホの受入を示すものではない。

### 次の復旧と、常用までの残件

native-ready checkpointの独立設計監査では、元guard/lock/journalは永続だが、ready時のhelper startToken・完全なlease/object identity・元intentへの署名linkが不足していると確認した。次は新protocolでhelperのPID/startToken、parent identity、exact packet/source/guard/lock/journalとready frameを署名し、元intentをjournalへflushしてからmutationを許可する。最初の復旧対象は署名済み終端resultがあり、元parent/helperの両方をexact process identityで終了確認できるfinish未観測に限定する。専用helperで終端target/Git/objectとcheckpointの完全一致を確認して元保護を解放し、実際のrecovery finishを署名する設計である。未実装。旧操作へleaseを推定追加せず、live parentのhelper喪失、部分mutation、result/guard/lock欠損・改変は保留する。詳細はpacketの`native-recovery-design-audit.md`へ保存する。

今回の通常認証UIはmetadata復旧だけで、実provider・保存済み実Taskの再送・実利用者の反映/undo・実スマホ・常用受入を含めない。以前の途中保留fixtureとguard/lock、元HEAD/Vault、他のdirty workを保持する。一般的な部分復旧、保持期限、SACL/ACLの完全排他、電源断、通常画面の別の人間確認・反映・undo・通知、モデル設定UIと実dispatch、自然文の部分修正、必要なtools/並列、導入/実機、2 repo・5作業日・10件の実利用者受入が残る。R1/R2全体とCodex代替の常用合格は未完了。以降は先行段階の履歴。

## 2026-10-10: 正常終了を観測した反映undoの解放公開復旧

証拠packet: `E:\Negi-Teams\.qa-temp\application-finish-recovery-20261010\`。private application/undoに、nativeの正常終了を観測して署名保存できた操作の公開復旧を追加した。元executeの同じoperation再要求を別Nodeプロセスから開き直し、対象編集・native・固定検証を繰り返さず不足するreleased署名だけを公開する。通常service/HTTP/Material 3 Expressiveのwriter接続は未完了。公開の`canApply:false`/`canRollback:false`、R1/R2全体と常用受入の未完了を保持する。[計画版18](negi-teams-codex-replacement-plan.md)を参照する。

### 保存順序と復旧の範囲

- native bridgeは元packetのexact SHAと固定helper指紋を記録する。元result署名→同じdirect childのfinished frameと同じjournal→actual exit0→stdout drain→completion artifactと別の`native-finish`署名→linked releasedの順を必要とする。完了済みsessionをcallback前に閉じ、保存callback失敗でdead childをdetach・再実行しない。
- `negi-task-application-native-completion/1`はoperation/schema、packet/source、outcome、journal/object/quarantine参照、finished frame、stdout hash/bytes、parent PID/startToken・child PID・exit0を束縛する。署名のないartifact、resultだけ、PID消失、guard不在を終了証拠にしない。stdout errorや出力上限超過はEOFと分けてfatal状態を保持し、finished frame受信後でもcompletion callbackを呼ばない。
- applicationとundoを別署名domain・固定phase IDへ保存する。新規releasedの作成には`nativeFinishRef`を必須とする。旧1-field releasedは歴史的読取だけを保持する。live publisherは現在の固定helper tupleを必要とし、過去applicationの読取は署名済みcompletion artifactのtuple、undoは元signed planのtupleを使う。現在のhelper更新だけで過去の完了を無効にしない。未知の将来schemaまで読めるという証拠ではない。
- reconcilerは元intent・人間確認・受入成果・bundle・result・journal・postimage/objectと実Windows Jobの検証終了を再照合し、signed native-finishとartifactが一致した場合だけreleasedを公開する。元executeの既存intent/予約再要求と先行operationの入場照合へ接続した。先行operationも証拠がそろえば公開だけを修復できる。target writer、native helper、model、固定検証は起動せず、guard/lockを消さない。
- 終了署名保存前のcrash・kill・電源断、部分mutation、結果または終了証拠の欠落/改変、検証Job終了の欠落は保留を続ける。旧操作へ終了証拠を推定して追加しない。今回の実装は一般的な途中状態の復旧ではない。

### 隔離検証と独立監査

| 最終証拠 | 確認した範囲・結果 |
|---|---|
| `store-proof-final.txt` | 15 pass・fail0・skip0・actual exit0。application/undo store、新規1-field release拒否と署名済み旧記録の読取、completionのpacket/source/domain/result/process/output照合、合成の過去helper tupleの読取互換。実install更新の受入ではない |
| `host-recovery-source-final.txt` | 7 pass・fail0・10 name skip・actual exit0。公開順序と証拠不足拒否のhost fixture5件、実native/Git/Windows Jobのapplication/undo各1件。別Nodeプロセスが元executeへ再要求し、native/検証/再capture起動を禁止したまま復帰する。元target・journal/check/postimage/completion不変、改変completionの保留、undo再要求の冪等性を確認 |
| `host-recovery-compiled-final.txt` | 4 pass・fail0・13 name skip・actual exit0。同じapplication/undo実host2件と証拠不足2件。fresh Nodeもcompiled moduleを使う。sourceと重複する。最後のLineReader fatal状態修正前のhost結果であり、その差分は下のsource/compiled重点試験で確認 |
| `native-stream-source-final.txt` / `native-stream-compiled-final.txt` | それぞれ2 pass・fail0・16 name skip・actual exit0。正常finish後のcallback一回とcallback保存失敗の無再実行、finished frame後にstdout errorを注入した場合のcallback0を確認。実native helperを使い、期待した保留fixtureは保持する |
| `native-compatibility-compiled.txt` | 4 pass・fail0・13 name skip・actual exit0。V1/V2の混在apply/rollback、control順序、completion callback。最後のfatal状態修正前の互換確認で、上の重点試験と範囲を分ける |
| 型検査/build | `typecheck-initial.txt`のserver、`typecheck-client.txt`、`build-final.txt`と最後のbridge修正後の`build-stream-final.txt`はactual exit0。owner/application/undo/inspectionのPython helper sourceは今回変更していない |
| 指定差分の独立read-only監査 | 実executeから復旧へ未到達、新規旧形式releaseを作成可能、helper更新で過去完了が保留になる3点を検出して修正。親担当が追加修正したfatal stream/overflowの状態保持も再監査した。最終指定差分に未解決blockerはない。担当はコード変更/試験実行をしておらず、全dirty treeや公開service/認証/UIの監査ではない |

compiled重点試験の最初のコマンドは、既存Node20が未対応の`--experimental-strip-types`を指定してactual exit9となり、試験を開始できなかった。`native-stream-command-initial.txt`を保持し、既存の`--import tsx`へ修正した上で上記2件のactual exit0を確認した。初期・修正前のログも保持し、最新結果と合計しない。

modelと人間確認はfixtureで、native/Git/Windows Job/別Nodeプロセスは実プロセスである。保存済み実Taskの再送、実provider、通常ブラウザー/実機、実利用者の反映/undo、常用受入は今回の証拠に含めない。以前の途中保留fixture・guard/lockも保持する。一般的な部分復旧、保持期限、SACL/ACLの完全排他、電源断、通常認証service/Material 3 Expressiveの一巡を閉じてから公開する。R3a/bの自由なモデル/担当切替、R4、必要なR5、R6、R7も未完了である。以降は先行段階の履歴。

## 2026-10-10: 成功した反映のprivate明示undo

証拠packet: `E:\Negi-Teams\.qa-temp\application-undo-execution-20261010\`。R2.4bのprivate undo実行を追加した。別の確認を保存し、成功終了した元反映を別Nodeプロセスが元authorityから開き、freshなnative保護の中で戻す。通常service/HTTP/Material 3 Expressiveの反映・undo・通知は未接続。公開の`canApply:false`と`canRollback:false`を維持する。実利用者が操作した通常一巡ではなく、確認/modelはfixtureである。[計画版17](negi-teams-codex-replacement-plan.md)を参照する。

### 今回の実装と独立した確認

- 元intent/result/released参照、previewとplanのhashを別のhuman `task-rollback`へ束縛する。`confirmTaskApplicationUndo()`はfresh previewを要求し、`executeTaskApplicationUndo()`はその署名済み確認を読む。元反映の人間確認をundo確認へ転用しない。
- `negi-task-application-undo-receipt/1`を別HMAC domainへ保存する。intentはplan・confirmation・preview、resultはintent・native journal・復元object state・postimage・追加objectの退避証拠、releasedはresultを束縛する。元application receiptを上書きしない。結果署名→native finish/actual exit0→journal再読→releasedの順とし、resultだけでは完了にしない。
- 専用undo helperは固定owner/application source primitiveを使う。reverse mappingでread pinsと新しいundo guard/common Git lockを取得後、元semanticsを復元し、元delete backup/rootをpin・親へduplicateし、signed terminal object/全親列を照合してからreadyを返す。汎用applyを公開せず、undoとfinishを一度ずつ扱う。既存intentや予約directoryを見つけた再要求は元状態の観測に限り、nativeを再起動しない。
- modifyはUID・creation・owner/group/DACL・ADS・属性の完全一致を要求し、同じobjectへ元bytesとsigned original LastWriteを戻す。write前に更新時刻の自動更新を抑え、flush後に元時刻を設定し、read-roleへの再取得後も全fieldsを一致させる。[SetFileTimeのhandle権限と時刻設定仕様](https://learn.microsoft.com/windows/win32/api/fileapi/nf-fileapi-setfiletime)を参照する。属性/security/ADSをhashから再構築したり、差を自動補正したりしない。
- deleteは元operation ID/index/path由来のexact backupと元storage親pinから、targetへno-replace renameする。addはexact objectを新undo storageの決定的quarantineへno-replace renameして保持する。後続で保留となってもadd objectのUID・bytes・metadataを消失させない。親directoryの所有を旧証拠から推定せず残す。quarantineもfinal capture/finishまでpinと親leaseで照合する。

### 隔離確認・修正の履歴

初回`undo-host-source-initial.txt`はfail1・actual exit1。foreign ADSの追加/除去によりbackupのLastWriteが変わったfixtureで、同じpreviewが戻ると期待した試験の誤りだった。差を正しく保留した元記録を保持し、成功undoとforeign ADS拒否を別fixtureへ分けた。

次の`undo-host-source-native.txt`もfail1・actual exit1。add quarantineの後、delete backupのfull-role照合でsecondary ADS openがown mutation handleの共有条件と衝突し、`named stream open is unknown`で保留した。途中状態とguardを残し、そのoperationを再実行しなかった。専用helperのsecondary ADS readだけ、primaryがfull roleの場合はown write/delete handleと両立するshare maskへ変更する。primary handleのFILE_SHARE_READは保持し、read roleのADS readも従来のshare-readを保持する。前後のbytes/UID/metadata/security/ADSは二度の完全一致を要求する。元application helperは変更していない。

| 最終証拠 | 確認した範囲・結果 |
|---|---|
| `undo-host-source-stream.txt` | 1 pass・fail0・10 name skip・actual exit0。実native/Gitのmodify/delete/ADS/add、実Windows Jobの元反映検証、別Nodeプロセスからの確認付きundo。元object/ADS・元LastWriteの完全一致、追加object退避、親保持、元manifest/bundle不変、再要求でnative起動なしを確認 |
| `undo-host-ack-source.txt` | 1 pass・fail0・11 name skip・actual exit0。native finish後にhostのACK喪失を注入。undo resultあり/releasedなしを保留し、再要求でも再実行しない。復元済みobjectと退避addを保持 |
| `undo-host-compiled-final.txt` | 2 pass・fail0・10 name skip・actual exit0。同じ成功/ACK喪失をcompiled moduleで確認。別Nodeプロセスもcompiled writer/readerを使用。sourceと重複する |
| `undo-target-drift-compiled.txt` | 1 pass・fail0・12 name skip・actual exit0。human確認後にtarget LastWriteだけを変更。予約・native開始・intent前に拒否し、foreign時刻/bytesと元backup ADSを保持 |
| `store-proof-final.txt` | 12 pass・fail0・skip0・actual exit0。既存application store10件とundo2件。別署名domain、immutable phase、改変署名拒否、元LastWrite/quarantine/step/packet/親列の意味上の照合 |
| `native-compatibility-final.txt` | 5 pass・fail0・11 name skip・actual exit0。共有bridgeのV1/V2 apply/rollback/finishとcollider保留。保留fixtureは残す |
| 型検査/build | `typecheck-host-final.txt`、`typecheck-client-final.txt`、`build-initial.txt`と最後の小変更後の`build-final.txt`はactual exit0。undo helperはLF 21,325 bytes、SHA `e6985e2377e4ce03f7a692f6c9ced14ecd41550f30ec58581395e428fdfd5420`。元application helperは`80d27736a065af554d1542306361167fdc02489bf2f85abff68aab2762439c6f`のまま。py_compileもactual exit0 |
| 指定差分の独立read-only監査 | signed authority/confirmation/packetの対応、result/releasedの分離、再要求の無再実行、LastWriteの完全復元、own full handleとsecondary ADSの共有条件、add quarantine/delete backup/親列、source指紋と上限を確認。指定範囲の追加blockerは検出しなかった。担当はコードを書かず試験も再実行していない。全dirty tree監査ではなく、確認後drift試験の終了は親担当が別に確認した |

集合は重複し、合計しない。native/Git/Windows Job/別Nodeプロセスは実プロセスだが、modelと人間確認はfixtureである。保存済み実Taskの再送、実provider、実利用者の反映/undo、ブラウザー/実機・常用受入は今回の証拠に含めない。

途中保留や解放ACK喪失からの復旧producerは未実装。guard/lockを手で消したり、部分状態へ元undoを再送したりしない。一般的な部分復旧、保持期限、SACL/ACLの完全排他、電源断、認証service/Material 3 Expressiveの一巡を閉じてから公開する。R2と常用合格を完了にせず、R3a/bの自由なモデル/担当切替、R4、必要なR5、R6、R7を継続する。以降は先行段階の履歴。

## 2026-10-10: fresh hostからのundo前照合

証拠packet: `E:\Negi-Teams\.qa-temp\application-undo-preview-20261010\`。R2.4bのfresh host照合をprivate候補へ追加した。保存済みの署名済み反映を別Nodeプロセスで開き直し、現在の対象と元object backupを実native handleで確認する。undo実行、別の人間確認、保持期限、途中状態の復旧、通常service/HTTP/Material 3 Expressiveへのwriter接続は未完了。公開の`canApply:false`、`canRollback:false`を維持する。[計画版16](negi-teams-codex-replacement-plan.md)を参照する。

### 今回の実装と照合範囲

- `taskApplicationStore.readReleasedApplication()`へ既存のintent/bundle/manifest・人間確認・result・journal・postimage・実Windows Job終了・released receiptの照合を抽出する。通常observeの保留動作を維持し、新しい実行権限を付与しない。
- 固定sourceの読取専用helper `negi_task_application_inspect.py`と`taskApplicationInspectionNative.ts`を追加する。owner/application/inspectionの3 source snapshotをNodeとPythonで指紋照合し、既存の読取primitiveでtarget/backup/Git/親directoryを開く。helperはlock/guard/journal/対象を作成・変更しない。targetとdelete backupのUID・primary bytes・属性・creation/LastWrite・owner/group/DACL・ADSをsigned terminal object stateへ照合し、Git pinsもsigned intentと一致させる。
- native pinを保持したままhost callbackで現在の登録identity、Git pins、実Git差分を再読する。before/afterの一致だけでは不十分なため、targetの全ancestor UID列をsigned terminal postimageと一致させる。native側の最終capture、全local handle close、finished frame、actual exit0、余分なframeなしを確認した後だけpreviewを返す。不明な終了や改変は保留し、反映operationを再送しない。
- `captureApplicationUndoPreview()`のdigestは元intent/result/released参照、3 source指紋、live state/親列、Git/登録identity、undo planを含む。旧V1の元object証拠なし記録と復元済み結果は利用不可。planはadd除去、deleteの元object復元、modifyの元bytes復元を区別するが、実行しない。旧形式には作成した親directoryの所有記録がないため、`removeDirectories:false`とする。

### 隔離確認と独立レビュー

| 最終証拠 | 確認した範囲・結果 |
|---|---|
| `inspection-native-initial.txt` | source bridge、2 pass・fail0・14 name skip・actual exit0。実V2のmodify/delete/add後、target/元backupへのforeign write/delete open拒否、Git read、operation証拠/guard/lockへの非書込みを確認する。確認中の属性driftと退避objectへのforeign ADS改変は保留し、別の編集を保持する |
| `inspection-native-dist.txt` | compiled bridge、同じ2 pass・fail0・14 name skip・actual exit0。sourceと重複する |
| `inspection-store-initial.txt` | 12 pass・fail0・skip0・actual exit0。既存store照合10件と全親UID列2件。安定した祖先の置換、中間欠落、重複、逆順、rootのみの証拠を拒否する |
| `inspection-host-initial.txt` | source host、2 pass・fail0・8 name skip・actual exit0。実native/Git、3変更、実Windows Jobの成功/既知exit7復元、signed intent/result/releasedを確認する。成功後は別Nodeプロセスが元proof storeをopenExistingし、現在のlive objectからpreviewを作る。再読のdigest一致、backup ADS改変で保留、復元済みは利用不可を確認する |
| `inspection-host-dist.txt` | compiled hostの同じ2 pass・fail0・8 name skip・actual exit0。別Nodeプロセスもcompiled moduleを読む。sourceと重複する |
| `typecheck-initial.txt` / `build-initial.txt` | root/client・server型検査、server compile/client buildともactual exit0。inspection helperはLF 9,861 bytes、SHA `2eebfc8f9e2b808d7a4cc16f792a0d4ee049c2965d974f34e0d601395842aaa9`、source/dist定数が一致。py_compileもactual exit0 |
| 指定差分の独立read-only監査 | 最終capture/close/終了前のfalse ready、対象への非意図的書込み、snapshot容量/指紋、store抽出のfail-closed性、署名済み親/Gitとの対応を確認した。指定範囲の追加blockerは確認しなかった。担当は試験を再実行しておらず、全dirty tree監査ではない |

各集合は重複し、合計しない。model/human confirmationはfixtureであり、Windows Jobとnative/Gitと別Nodeプロセスは実プロセスである。実provider・保存済み実Taskの再送・通常UI操作・実利用者の反映/undo・実機・常用受入は今回の証拠に含めない。

guard/common lockのabsenceには名前を予約するhandleがない。照合直後に別writerが開始する可能性をこのpreviewで排除したとは扱わず、時点の観測に限定する。`ready`でも`canRollback:false`で、実undoは別の人間確認とfreshなmutation保護・再照合を必要とする。SACL、ACL変更の完全排他、電源断、保持期限、一般的な途中mutation復旧は未完了。次は別の人間確認とundo transaction、その後に通常認証service/Material 3 Expressiveの反映・通知の一巡を閉じる。R2と常用合格を完了にせず、R3a/b・R4・必要なR5・R6・R7を継続する。以降は先行段階の履歴。

## 2026-10-10: 明示undoに向けた元object証拠の束縛

証拠packet: `E:\Negi-Teams\.qa-temp\application-evidence-20261010\`。R2.4bのうち、別hostからのundo照合へ渡す元object証拠の保存を進める。undo自体、保持期限、通常人間操作・service/HTTP/Material 3 Expressive writer接続は未完了。公開の`canApply:false`と`canRollback:false`を維持する。[計画版15](negi-teams-codex-replacement-plan.md)を参照する。

新しいnative protocol `/2`、bundle `/2`、postimage `/2`を明示する。元stateのhash参照はmutation前のsigned intentのbundleへ、終端stateはsigned resultのpostimageへ保存する。stateは元fileのUID・primary bytes、creation/LastWrite・属性、owner/group/DACLのself-relative descriptorのhashとbytes数、名前付きdata streamのhashとbytes数を保存する。deleteの退避先は元operation/順序/pathから決めたleafへ束縛する。元state、終端state、journal UID、通常postimageの意味上の対応を照合する。旧bundle/postimage `/1`は読取を保持し、元object証拠なしの記録を新版のundo承認へ昇格しない。

owner/group/DACLの証拠はsecurity information `7`に限定し、SACLを含む完全なsecurity descriptorの証明とは扱わない。[MicrosoftのGetKernelObjectSecurity仕様](https://learn.microsoft.com/windows/win32/api/securitybaseapi/nf-securitybaseapi-getkernelobjectsecurity)を参照する。stream列挙は[GetFileInformationByHandleEx](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-getfileinformationbyhandleex)と[FILE_STREAM_INFO](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_stream_info)のhandle・offset仕様に従う。share-readだけではACL変更の完全排他を保証しないため、保存証拠の照合と操作権限を区別する。

初期のhost保存/意味上の検証は`object-store-initial.txt`、15 pass・fail0・skip0・actual exit0。captureを加えた`capture-object-store.txt`は34 pass・fail0・skip0・actual exit0。exact phase leaf参照の追加後の`object-store-final.txt`は15 pass・fail0・skip0・actual exit0。各集合は重複し、加算しない。ここにはnativeではない合成object metadata、旧形式の読取、新形式のfresh reader、改変・版欠落拒否が含まれる。fresh readerは保存証拠を再読する試験で、解放済みbackupの現在のmetadataを新native handleで照合するundo previewではない。hashは改変照合のためであり、descriptor/ADSから元objectを再構築する機能ではない。実provider、保存済み実Taskの再送、実利用者の反映・undo、常用受入の証拠ではない。

### native証拠と独立監査での修正

state artifactはno-replace作成後、同じUID・bytesのread pinで読み直し、before/applied/rolled_backの全参照をfinishまで保持する。finishは保存artifactのbytes/hashと現在objectのUID・属性・security/ADSを再照合する。streamはfileあたり64、operationあたり256、data総量20MB、security descriptorは64KiBまでとし、早い段階で制限する。postimage容量には実際のroot/run/operationから組み立てた追加参照のJSON bytesをmutation前に加算する。

初期native試験ではADSのcanonical pathやartifactのwrite/read handleの競合で保留となった。修正後のsource13件は成功したが、その後の独立監査でArchive bitの差を元属性へ自動補正するP1を検出した。close/open区間のforeign属性変更とnativeの副作用を区別できず、別bitのcheck/use競合でも上書きし得るため、transition/rename両方の属性補正を削除した。現在は全属性差を保留する。Archiveなしの既存対象はnative mutation/renameで属性が変わり得るため、全対象のread acquisition中に、common lock・guard・journal・対象mutationより前に非対応として拒否する。対象の属性を操作可能な値に変えてから試行する機能ではない。

| 最終証拠 | 確認した範囲・結果 |
|---|---|
| `native-v2-preflight-source-final.txt` | 14 pass・fail0・skip0・actual exit0。V1の既存11ケースとV2の混在変更/ADS復元、finish前metadata drift保留、Archiveなし対象の非破壊preflight拒否 |
| `native-v2-preflight-dist-final.txt` | 3 pass・fail0・11 name skip・actual exit0。最終buildのcompiled bridgeで上記V2の3ケースを確認。sourceと重複する |
| `host-preflight-final.txt` | 10 pass・fail0・skip0・actual exit0。8ケースは合成native/object metadataと実署名Windows Jobによる保存順序・未知終了/ACK喪失・無再送の検証。2ケースは実native/Git、modify/delete/ADS/add、実Windows Jobの成功または既知exit7からの同object復元、intent/result/releasedまで通過。実利用者や実モデルのTaskではない |
| `build-preflight-final.txt` | server compile/client build、actual exit0。workerの`native-v2-typecheck-final.txt`もactual exit0。helper normalized LF SHAは`80d27736a065af554d1542306361167fdc02489bf2f85abff68aab2762439c6f`、98,908 bytes、source/dist定数が一致。最終py_compileもactual exit0 |
| 変更箇所の独立read-only監査 | Archive補正削除、preflight、容量計算、署名bundle/postimageからobject証拠への連結、journal/postimage/live objectのUID一致を確認。指定差分の具体的false release・foreign metadata overwrite・data lossの追加blockerは確認しなかった。監査担当は試験を再実行しておらず、全作業ツリーの監査ではない |

属性補正削除後の`native-v2-archive-closed.txt`は13 pass・fail1・actual exit1だった。保留時に元objectが既にbackupへ移ったことを試験が見落としてtarget側を読んだ失敗で、元記録を保持する。訂正した保留境界1ケースとcompiled V2の3ケースは成功した。その後、対象を動かす前のArchive preflightへ改善し、上表のsource14件、compiled3件、host10件を通した。前段の`native-v2-source-final.txt`13件、`host-publication-order.txt`10件、`host-native-archive-final.txt`2件も履歴として保持し、最終集合へ加算しない。失敗・保留fixtureのguard/lockを手で消したり、元operationを再送したりしていない。

既知の途中mutation例外が完全なapplied object snapshotより前に発生した場合、新しいV2は十分なterminal証拠がないため保留する。一般的な部分復旧が完成したとは扱わない。次の単位はfresh hostからbackupと現在postimageのlive照合、別の人間確認によるundo、途中状態の復旧、元成果/受入lockと認証service/Material 3 Expressive画面の反映・通知。SACL、ACL変更の完全排他、電源断、保持期限も未完了。R2と常用合格を閉じず、R3a/b・R4・必要なR5・R6・R7を継続する。

## 2026-10-10: 元file objectの退避復元と排他の確認

証拠packet: `E:\Negi-Teams\.qa-temp\application-object-20261010\`。今回もprivate host候補の実装・隔離fixtureであり、service/HTTP/Material 3 Expressive画面のwriterは未接続。公開の`canApply:false`、POST不可を保持する。実provider・保存済み実Taskの再送・実利用者の反映操作・元projectの反映ではない。R2と常用合格は未完了。[計画版14](negi-teams-codex-replacement-plan.md)を参照する。以降の節は先行段階の失敗を含む履歴として読む。

### 今回の変更と独立レビュー

- deleteをexact handleのno-replace renameで同volumeの操作storageへ退避し、rollbackで同じobjectを戻す。元ADS・DACL・Windows属性・physical identity・LastWrite/creationを保持する。成功終了後の元object backupは処分せず保持する。別hostからの明示undo、backupの改変照合と保持期限は未実装で、`canRollback:false`を維持する。
- read/mutation handleを分けてGit/Nodeの読取を通す。common GitのCREATE_NEW lock、nested Git lockの拒否、parentへ複製したhandle、各stepのjournal、結果/解放の別署名を保持する。
- 不正な固定検証コマンドは操作directory・intent・mutationの前に拒否する。journal outcomeの順序を照合する。postimageの既存fileは全ancestor chainを要求し、rollbackでfileと新規親が消えた場合だけrootまで続くsuffixを許す。sibling・重複・逆順・中間欠落・rootだけの欠落を拒否する。
- read-only監査で、read handleのFILE_SHARE_ALLが検証後のforeign write/deleteを許すP1を検出した。安定phaseをGENERIC_READ/FILE_SHARE_READへ修正し、旧parent duplicate/local handleを閉じた後、次handleのpath・UID・bytes・metadata確認を済ませてから書く。取得・close・helper終了が不明ならguardを保持して保留し、再送しない。native自身がdataを書いた場合だけwrite-close後のLastWriteを新しい値として固定する。delete退避・復元はLastWriteを含めて厳密に照合する。close/openの短い区間に同UID・同bytesへ戻した編集とnative自身のLastWrite更新を区別する完全な証明ではない。
- Windowsのcross-directory renameはread/full directory pinのshare-readとerror32で衝突するため、そのnative command中だけsource/destination directoryのexact duplicate/localを閉じる。strong file handle・guard・common lockを保持してno-replace renameし、同じdirectory UID/path/linksのread pinを戻してから応答する。取り戻せなければ保留する。finishはtarget/backupのbytes・UID・metadata、null Git pinや期待absence、Git状態を再照合し、journalを追記せずに解放する。helper SHAは`4c68f743b2b4a7f4c867ce09a1b8bab546f7f1b1971f010fb0e1d5a7d35488a2`。

### 証拠と現在の境界

各集合には重複があり、合計の成功件数へ換算しない。

| 証拠 | 確認した範囲・結果 |
|---|---|
| `native-source-final.txt` / `native-dist-final.txt` | source/compiled各8 pass・fail0・actual exit0。同じ8ケースであり加算しない。Git read、混在変更、元objectのmetadata復元、backup保持、collider・Git lock・別guard・不正bytesの拒否。排他P1修正前の結果で、write/delete拒否の証拠ではない |
| `host-native-mixed.txt` | 2 pass・fail0・8 name skip・actual exit0。実nativeとGit、modify/add/delete、実Windows Jobの成功検証または既知exit7からの復元、intent/result/released署名まで一巡。失敗時は元delete objectのUID・primary bytes・ADSと新規親の消滅を確認。P1修正前の結果として保持する |
| `host-order-store.txt` | 16 pass・fail0・2 name skip・actual exit0。host順序はfake native、検証終了は実Windows Job。無効な固定条件の予約前拒否、未知の終了/ACK喪失の保留・無再送、保存証拠の意味上の不一致を確認 |
| `store-parent-chain.txt` | 8 pass・fail0・skip0・actual exit0。親chainの欠落・逆順を含む意味上の証拠検証と、署名・backupの改変、元operationの読取。nativeや実モデル試験ではない |
| `native-exclusive-source-final2.txt` / `native-exclusive-dist-final2.txt` | source/compiled各11 pass・fail0・skip0・actual exit0。同じケースなので加算しない。stable target/Git file/directoryのforeign write/delete openがWin32 sharing violation32、Git/Node readは成功。元objectのADS/DACL/属性/UID/mtime/birthtime復元、終了前target/Git colliderの保留・非破壊も確認 |
| `host-native-exclusive-final.txt` | 2 pass・fail0・8 name skip・actual exit0。修正後の実native/Git、混在3file、実Windows Job、成功またはexit7からの元object復元、intent/result/releasedまで通過。以前の同2ケースへ加算しない |
| `native-exclusive-typecheck-final2.txt` / `native-exclusive-build-final2.txt` | actual exit0。最新のserver/client型検査とbuild。py_compile、helper LF hash一致、whitespaceもworkerで確認し、primaryは実際の変更箇所と上記ログを読む |
| 修正箇所の独立read-only再監査 | 前回のprivate候補P1/P2をcloseと判定。transition/rename/finishと親chainの修正、追加probe、source/distのhelper hashを確認し、指定経路に具体的なfalse release/data lossの新blockerは確認しなかった。監査担当はテストを再実行しておらず、全変更ツリーの監査ではない |

P1修正初期の`native-exclusive-source-pass1.txt`は5 pass・fail3・actual exit1で、delete backup renameのerror32を保持した。単なるshare flag置換から、上記のdirectory native command境界へ修正後に成功した。初期失敗と終了前colliderの保留fixtureを残し、同じoperationを再送していない。独立再監査は修正されたtransition/rename/finishとpostimage chainだけを対象とし、P1/P2をprivate候補として閉じた。通常反映経路の解禁やR2完成の判定ではない。

前回の失敗QA rootとoperationは保持し、guard/lockを手で消したり再送したりしていない。native finish後の明示undo、途中保存やhelper喪失からの通常復旧、元成果/現在の受入lockと認証人間確認、反映・結果通知の通常UI一巡がR2の残件。R3の自由な割当UI・常駐統括/担当構成、R4の実モデルによる自然な部分修正、必要なR5、R6、R7の2 repo・5作業日・10実利用者受入Taskを保持する。型検査やfixtureを常用合格へ換算しない。

## 2026-10-10: 反映writerのprivate候補と解禁保留

証拠packet: `E:\Negi-Teams\.qa-temp\application-writer-20261010\`。公開経路は前回の読取専用を維持する。service/HTTP/画面へwriterを接続しておらず、`canApply:false`、反映POST/ボタンなし。実provider・実Task・実利用者の反映確認・対象repoの反映を行った記録ではない。R2と常用合格は未完了。[計画版13](negi-teams-codex-replacement-plan.md)へ次の解禁条件を追記した。

### 追加したprivate候補

- 元の受入版・target・前後bytesを固定したbundleを、provider出力とは別のstorageへ保存する。human actionとserver application receiptは署名domainを分ける。intentとbackupをmutation前に保存し、phase UUIDを固定する。
- Windows native guard、親processへ移したhandle、common Git lock、add/modify/deleteと既知失敗時の復元を扱う。journalは各stepのpath/operation/hash/physical identityを保存する。結果署名と解放署名を分け、結果だけでは成功を公開しない。ACK喪失と再起動では元operationを読み、writerや固定検証を自動再送しない。
- 固定検証は実Windows Jobを使い、actual exitと別署名の永続終了証拠を照合する。未知の終了は保留。検証が作った対象外の変更は保持し、owned bytesを戻してもrepository全体の復元を確認できなければ結果・解放を署名しない。
- intent、native journal、postimage、verificationの意味上の対応を検証する。署名付きの空journalや不完全なpostimageでも完了へ変えない。known interrupted applyは同じfileの完成したrestoreとbefore snapshotでだけ閉じる。pin数・親深さ・native ASCII serialization・manifest/postimageの容量をmutation前に制限する。
- 新規directoryのrollbackを、exact handleのdelete disposition→duplicate/local handleのclose→absence確認へ修正した。同名pathをclose後に削除する競合を避ける。helperのnormalized LF SHA-256は `d9f133608e657c199177002b0c40bcad7fd7ab3c993bfa63284c331068062343`。bridge定数と照合済み。

host候補はcallerが元成果・現在の受入lockと認証済みの人間操作を保持する前提であり、その通常HTTP接続と人間操作はまだない。テストで生成する別confirmationは実利用者の意思表示ではない。成功後の明示undo、保存途中の復旧UI、電源断からの判定も未接続である。

### 検証と失敗

各集合は重複があり、合計件数へ換算しない。

| 証拠 | 確認した範囲・結果 |
|---|---|
| `native-capture-final.txt` | 25 pass / fail0 / skip0、actual exit0。最新のcapture19件と実native6件。add/modify/delete、nested directoryの消滅を含むprimary bytes復元、collider保持、target/Git drift、common lockの競合、容量境界を確認。ADS/DACLの復元やGitとの一巡ではない |
| `host-store-final3.txt` | 15 pass / fail0 / 2 name skip、actual exit0。host mutationはfake native、check終了は実Windows Job。intent→mutation→result→release、既知失敗、対象外編集、unknown/ACK喪失の無再送、署名domain、意味上の証拠不一致の保留を確認。skip2は下記で失敗した実native＋Git統合を重点集合から外したもので、成功として数えない |
| `host-store-final.txt` | 15 pass / fail2 / skip0、actual exit1。実native＋Gitの成功/既知失敗復元の2件が、guard下のfresh recaptureで `fatal: not a git repository`。この失敗を保持し、反映解禁を止める |
| `native-git-diagnostic.txt` / `host-native-final.txt` | 同じinterop問題の先行再現。診断は0 pass / fail1 / 8 name skip、actual exit1。先行集合は12 pass / fail2、actual exit1。最初のfixture cleanupはEBUSYも起こしたため、後の失敗fixtureは削除せず元の例外と状態を保存する |
| `capture-page-final.txt` | 45 pass / fail0 / skip0、actual exit0。capture・反映確認画面・Task画面・receipt回帰。この後の容量修正は上記capture19件で再確認し、画面は変更していない。DOM/VMであり実機・利用者受入ではない |
| `typecheck-final2.txt` / `build-final.txt` | actual exit0。最新のserver/client型検査とbuild。compiled bridgeを使う更新後native一巡は未確認で、解禁前の必須確認に保持する |
| 独立read-only review | writer/bridge/store/execution/receipt/captureと参照primitiveを確認。対象外編集の誤った復元扱い、空の完了証拠、journal/reader容量、directoryのpath deletionを修正。次節のP1二件は未解決。変更ツリー全体の監査ではない |

初期の`typecheck-execution.txt`はactual exit2で、Job終了証拠のpath propertyとreader引数を修正後に成功した。`host-store-final2.txt`はNode 20.17.0に未対応の`--test-skip-pattern`でactual exit9、テストは開始していない。対応するpositive name patternへ変更した最終15件と区別する。workerの先行source/dist各6件の報告は同じケースで、最新集合へ加算しない。

失敗したQA rootは `negi-app-exec-Uh6vrT`、`negi-app-exec-H1zyd4`、`negi-app-exec-PJohSa`、`negi-app-exec-AVD6VI`、`negi-app-exec-93ZubR` を `.qa-temp` 内に保持する。元operationのretry、guard/lockの削除、Task/providerの再送は行っていない。

### 解禁を止めるP1二件と次の作業

1. **nativeとGit readの競合:** directory/Git metadata/targetを強いwrite/delete accessとshare-readで保持すると、Gitが対象repositoryを読めない。今回の実統合2件はintent・apply前に停止する。必要権限を分けるか、Gitの意味上の照合とnativeが固定した同じ対象を安全な操作境界で結ぶ設計を検証する。target pinを外して再openするだけの変更では閉じない。
2. **削除復元のmetadata喪失:** nativeのdelete rollbackは元objectを削除した後、primary streamのbytesからCREATE_NEWで再作成する。ADS・DACL・Windows属性・timestampsを保存しないため、Git clean/primary bytes一致でも元file objectの復元ではない。元objectを同volumeの操作storageへhandleによるno-replace移動で保持し、同じobjectを戻す設計を先に実装する。独立レビューによる静的指摘であり、ADS/DACL fault fixtureの実行証拠はまだない。

次packetはこの二件、helper loss・同名replacement・保存途中の競合注入、source/dist双方の実native＋Git一巡を確認する。その後、元成果/受入の排他と別の人間確認を通常service/HTTP/M3へ接続し、実モデル→利用者受入→反映→元会話の一巡へ進む。R3の自由な設定/常駐統括切替、R4の自然文修正版、実機、2 repo・5作業日・10利用者受入Taskの常用判定は残る。

最終照合は`preservation-final2.txt` actual exit0、`preservation-final.json` / `document-validation.json`。元dirty144件のstatusを全て保持し、今回の新規7fileを含め151件。元の対象外bytes・HEAD・Vaultは不変、missing/unexpected変更なし、126ローカルリンクと新規fileを含むwhitespace確認は成功した。最初のvalidatorは新規test末尾の空行とGitのcombined exit3で停止し、末尾とvalidatorを修正後に再確認した。before copyと`handoff.md`をpacketへ保存する。commit/pushは行っていない。

## 2026-10-10最新: 受入成果と反映先の読取専用確認

R2.4の第一接続として、元Taskの署名済みconfigurationから反映先repositoryを解決する`applicationTarget()`と、現在の受入版を固定して照合する`captureTaskApplication()`を追加した。通常`LocalTaskService` facade・認証`GET /api/tasks/:id/application-preview`・Material 3 Expressiveの`/task-application?run=...`へ接続した。Taskの受入済みV2表示から「反映先を確認」へ進める。結果保存中・実行中は入口を保留する。

captureは元成果と現在のReview受入を同じsource→acceptance lockの中で照合し、対象repository/Git common directory、現在HEAD/ref/index、file/parent identity、変更前後のbytes/hashと設定・版・受入記録をdigestへ結ぶ。対象HEADが元baseから変わっている場合はcleanでも保留する。dirty/untracked、全trackedのassume-unchanged/skip-worktree、filter/encoding、junction・hardlink・名前競合を拒否し、読取不能はunknownとしてdigestを返さない。Git読取は環境の`GIT_*`による別index/repositoryへの置換を除き、replacement refsを無効化、pathをliteralとして扱う。`[id].tsx`のような通常の名前も確認できる。

**読取専用の接続である。** `ready`でも`canApply:false`。POST、反映ボタン、file writer、人間の反映確認記録、永続intent、backup、反映後検証、rollbackは未実装。元Taskには当時の反映先refがなく、画面には現在のrefを表示する。このpreviewをブラウザーから返してwriterのtrusted入力にしてはいけない。capture時の二回照合は、将来writerのnative handle・target lock・再検証の代用にならない。

証拠は`E:\Negi-Teams\.qa-temp\target-application-20261010-113051\`。各集合に重複があり、合計件数へ換算しない。

| 確認 | 最終証拠と範囲 |
|---|---|
| Git capture・画面・Task入口 | `capture-page-final.txt`: 35 pass / fail0 / skip0、actual exit0。実Gitのadd/modify/delete、stable digest、別HEAD/ref、既存編集・隠れたindex flags・junction/hardlink/filter、alternate index環境、literal bracket名を確認。DOM/VMはsafe text、遅い応答、保留時の旧preview消去、受入済み入口を確認 |
| 通常facade・認証HTTP | `service-http-final.txt`: 2 pass / fail0 / 36 name skip、actual exit0。受入前→fixture受入→同じ元target照合、401/302/GET200/POST405、不明読取・受入取消・dirty保留、元journal/verificationとtarget不変。worker/人間受入は合成で、実利用者受入ではない |
| 元authority・ログイン戻り先 | `authority-auth.txt`: 2 pass / fail0 / 43 name skip、actual exit0。設定変更後も元profile/対象を再読。新画面の戻り先を限定 |
| 型検査・build | `typecheck-final.txt` / `build-final2.txt`: actual exit0。最後のHTTP変更を含むserverをbuild |
| 既存HTTP互換 | `http-legacy2.txt`: actual exit0。既存Taskの128文字runと新画面の100文字runの未認証login戻り先を確認。一次scriptはWindows ESM import表記の誤りでactual exit1、修正後の記録と区別 |
| 保存済み実Taskの新API読取 | `preserved-http-read.json` / `.txt`: actual exit0。元authority/indexed inventoryから通常serviceを開き、Review待ちの新GETは`needs_review/canApply:false`、digest/manifestなし。modelTurns0/taskWrites0、run journal/verification/ownerのbytes不変、inventory clean。新しい実provider試験・人間受入・反映ではない |
| 隔離ブラウザー | `browser-final.json`: 新ページのdesktop CSS1706pxと狭いCSS320pxでerrorなし・横overflowなし。狭い幅は反映先→成果→変更の順。payloadは合成3ファイル。viewportを戻し、一時tab/serverを終了。実機・全accessibility・全状態の受入ではない |

初回のpage testはJavaScript Unicode regexの不正なquote escapeでactual exit1、初回HTTP testは既存query拒否の409を400と期待してactual exit1だった。両失敗ログを残し、修正後の最終成功と区別する。独立レビューの指摘は対象外pathのGit flags、ambient Git override、bracket pathspecの3件を修正し、最終再レビューに未解決の指摘はなかった。reviewerの追加3ケースは最終35件と重複する。最終の元dirty状態・HEAD・Vault・対象外bytesの保持確認はpacketのhandoffへ記録する。

次は同じ受入版と人間の反映確認をnative target guard内で再照合し、署名済みintent・同volumeのbackup・順序付きjournal・file writer・固定検証・復元を接続する。部分反映/ACK喪失/再起動は元operationを照合し、第三者の編集を上書きしない。通常起動の実モデル→実利用者受入→反映→元会話の一巡、R3の設定UI/担当切替、R4以降、R7の2 repo/5作業日/10件は残る。R2や常用合格は完了にしない。

## 2026-10-10前回: V2結果保存中を公開し、完了の誤認を修正

終了待ち修正後の単独実provider試験 `E:\Negi-Teams\.qa-temp\real-provider-terminal-20261010\` では、同じモデルを統括/実装に選び、限定編集→固定検証成功→元owner終了確認→schedulerのverified→Review保存まで到達した。Taskは `task-example-id-16`。実利用者の受入、元targetへの反映は行っていない。

最初の `real-run.json` はactual exit1のまま保持する。通知を保存している間、serviceが先にactiveを外し、HTTPの照合がnative guard待ちで失敗した。harnessは `needs_reconciliation/live:false` を最終状態と判断してhostを終了した。後の `task-inspection.json` は元署名・原本・profile版を再照合して `ready_for_review/passed`、completed一attempt、8eventを確認し、
`journal-inspection.json` はindexed inventory clean、scheduler verifiedを確認した。モデルの再実行・追加turn・新しい人間決定はない。保存された完了と、最初の通常HTTP観測の成功を分ける。

### 公開状態の修正

- V2の `completionPending` をactive削除前に同期的に設定し、result通知と最後のscheduler読取が終了するまで保持する。raw `live` は実行の有無を示し、保存中はfalseになり得る。内部result sourceは非liveの元署名結果を読み続けられる。公開状態のためにproviderを再送しない。
- Task詳細、統括の `negi_read_task`、認証summary APIへpendingを渡す。workbenchは保存中を進行中に含め、Material 3 ExpressiveのTask画面では「結果を保存しています」と表示する。読取GETは継続し、Taskの変更操作とReviewへの誘導は保存後の新しい読取まで待つ。署名不一致の詳細は保持する。
- 終了条件は `!live && !completionPending` に加え、最新の認証済み終端状態を確認すること。保存後の本当のowner/記録不一致は従来どおり照合保留となる。pendingを認識しない外部clientは更新が必要であり、既存のliveだけでは保存完了を判断できない。

### 検証と限界

証拠はrepo外の `E:\Negi-Teams\.qa-temp\task-finalization-20261010-105755\`。

| 対象 | 結果と範囲 |
|---|---|
| service重点 | `service-final.txt`: 4 pass / fail0 / 33 name skip、actual exit0。結果通知barrierでpending/非live、同じ認証source/成果hash、toolと認証HTTP summary、close待ちを確認。解放後はready/passed・一attempt。後のowner lossは照合保留。既存の正常・unknown再起動保留も含む |
| 画面・一覧 | `page-overview-final2.txt`: 18 pass / fail0 / skip0、actual exit0。pending中の文言・操作保留・POST拒否・GET継続・次の読取でReviewへ戻る。遅れて返る復旧/修正候補/保存復旧の読取でも操作を再公開しない。legacyの実行/確認表示を保持。DOM/VM試験で、実スマホ受入ではない |
| 型検査 | `typecheck-final.txt`: actual exit0 |
| build | `build-final2.txt`: 全public projectionと遅い画面応答への修正後のactual exit0 |
| 通常facade接続 | `planner-facade-final.txt`: 1 pass / fail0 / 12 name skip、actual exit0。live proposalの元署名から通常Task/Review HTTP、通知、fixture受入、同profileでのreopenまで確認。観測loopもpendingを待つ。workerは合成protocol、利用者受入ではない。約630秒の試験で、context準備34 loads/約61秒、dispatch前currentness17 loads/約23秒を観測。性能合格には数えない |
| 保存済み実Taskの通常読取 | `preserved-http-read.json` / `preserved-http-read2.txt`: actual exit0。元authorityとindexed inventoryからLocalTaskServiceを開き、認証detail HTTPでready_for_review/passed、pendingfalse、completed一attempt、Review awaiting_reviewを確認。modelTurns0、Task journal/verification/ownerのbytes不変、inventory clean。既存成果の再読であり、新規providerの一巡ではない |
| 独立レビュー | lifecycleの同期順序、close、source公開、全first-party投影をread-onlyで確認。tool/summaryの欠落を修正後、未解決actionable findingなし。最後の遅い画面応答へのgatingはprimaryが追加のDOM/VM確認で検証。dirty tree全体の監査ではない |

最初の `service-tests.txt` は2 pass / 1 failで、publication barrierへの到達観測が10秒で失敗した記録。source失敗を明示的に捕捉・空であることをassertし、観測だけの待ちを30秒へ変更した。中間 `service-publication2.txt` は1 pass、最終重点4件で再確認した。Task実行上限を伸ばしたり、失敗を成功へ書き換えたりしていない。

barrierはdirect service/non-indexed経路。元の30秒超のindexed guard競合を含む、更新後の新規実provider一巡はまだ受入済みではない。通常起動約121秒などの遅延も残る。V2の人間受入成果を元repoへ反映するwriter、モデル/担当の割当UIと常駐統括切替、自然文の実修正版、実機、2 repo・5作業日・10実Taskの常用受入は未完了。[計画版11](negi-teams-codex-replacement-plan.md)の次工程へ進む。

以下は終了待ち修正と先行段階の検証記録。

この単位の保存照合は`preservation-final.json`と`document-validation.json`。元dirty136件のstatusを全て保持し、対象14pathだけを変更した。新たにclean2ファイルの変更とtest1ファイルでstatusは139件。対象外のbytes・HEAD・Vaultは不変、意図しないstatus/差分なし。127ローカルリンクは有効で、対象差分のwhitespace確認はactual exit0。commit/pushは行っていない。rollback用の元dirty内容は同packetの`before`に保存した。

## 2026-10-10前回: 実モデルの終了待ちを修正

実行中のturnを終了済みのtool処理へ渡していたrunnerを修正した。同じdeadlineと取消signalで `waitForTurn()` を先に待ち、その後に `waitForTurnOperations()` を照合する。turn ID・status・finalTextが変化した場合は完了とせず、元のclaim・owner guard・成果を保持する。期限と取消はhostが確認した短い理由だけを記録し、providerの内部例外・account情報を転記しない。

証拠はrepo外の `E:\Negi-Teams\.qa-temp\runner-terminal-20261010-100454\`。

| 対象 | 確認した結果と限界 |
|---|---|
| 完了待ちの関連回帰 | `runner-client-regression.txt`: runner/client 92 pass / fail0 / skip0、actual exit0。下記の診断理由追加より前の修正に対する結果 |
| 最終の重点確認 | `runner-diagnostics-focused.txt`: 7 pass / fail0 / 43 name skip、actual exit0。待機中の未解放、正常完了、terminal drift、完了待ち/settlement中の取消、期限、turn ACK喪失を確認。最後の診断理由追加はこの範囲で検証 |
| 接続の重点確認 | `authority-service-owner-focus.txt`: 4 pass / fail0 / 67 name skip、actual exit0。元署名からrunner、通常Task/Review/通知/reopen、元profile通知、元owner capacityの対象経路。providerはfixtureであり実モデル試験へ換算しない |
| 最終の静的確認 | `typecheck-final.txt` / `build-final.txt`: actual exit0 |
| 独立レビュー | `independent-review-final.md`: 終了待ち修正に未解決actionable findingなし。担当はread-only、提供した重点5件と型検査を参照。最後の短い診断理由追加と後の実provider結果はこのレビューの対象外 |

### 修正後の実providerで観測した保留

同packetの `real-run.json` は別の隔離Task `task-example-id-11` を実行した記録。実際のaccount/catalog、保存setupの通常起動、実plannerの契約案、認証HTTP登録、実モデルの限定編集まで進んだが、Taskは `needs_reconciliation`、attemptは `unknown`、verification/Review/acceptedByはnull、actual exit1。追加turnを開始せず元threadを読んだ `held-worker-metadata.json` はモデルの `completed` とfileChange/final_answerを観測した。**モデル側の終了とTask側の完了・固定検証を分け、後者の成功には数えない。**

この試験では5分のTask上限内で、dispatch intentからbind_providerまで約4分37秒を観測した。hostの照合時間が上限を消費した可能性があるが、このrunには期限を区別する診断理由追加前のコードを使用しており、原因を確定しない。長いnative回帰と並行した観測でもあるため、性能改善量やp95へ換算しない。

元target・元test・元HEAD・worker HEADは保持した。`taskTestUnchanged:false` は元repoのLFとworker checkoutのCRLFを跨いだbytes比較に由来する。`test-checkout-diagnostic.json` では改行を除く内容が一致し、Gitのtest差分は空、変更pathは `src/total.mjs` のみ。実行前workerのbytes hashを保存していなかったため、元の失敗記録は書き換えない。次の別試験では登録後・dispatch前のworker test hashを保存し、同じcheckoutの前後bytesと元HEADからのGit差分を両方確認する。

元の保留Taskは再送していない。独立調査 `result-authority-map.md` は結果source評価一回17 loads、context準備二回34 loadsの内訳を確認した。短いscope内のconnect重複を減らす案は調査のみで、source/承認/履歴のfresh照合、provider前後、公開・dispatchingの境界を跨ぐcacheは採用しない。通常の一件を長い回帰と重ならない環境で計測してから、必要な性能改善を選ぶ。

V2成果の元repoへの反映、利用者の受入、モデル/担当UIの実適用、自然文のモデル修正版、実機、継続利用は未完了。完了待ちの関連回帰だけでは常用合格としない。

以下は修正前の実provider記録と先行段階の検証。

## 2026-10-10前回: 実providerの初回一巡と計画版9

常用化計画を版9へ更新した。通常画面から一件を完結させることを最優先にし、完了待ちの修正・再検証→受入済みV2成果の元repo反映→利用者が操作する一巡→モデル割当と自然文の部分修正の順を明記する。Material 3 Expressiveは各工程の操作と一緒に完成させる。モデル/担当の変更は設定で扱い、進行中・確定済みTaskは元の設定版を保持する。

### 実providerで確認できた範囲

証拠はrepo外の `E:\Negi-Teams\.qa-temp\real-provider-v2-20261010\`。実行記録 `real-run.json` と、元threadを新turnなしで読んだ `held-worker-metadata.json` を今回再読した。installed Codex App Serverの実account/catalog照合、保存setupからの通常server起動、実際の統括による一契約案、認証HTTPの契約登録、実モデルによる隔離worktreeのファイル編集まで進んでいる。登録の確認操作は隔離QA harnessであり、実利用者の確認・受入の証拠ではない。

- `real-run.json` は `passed:false`。Taskは `needs_reconciliation`、implementer attemptは `unknown`、verification/Review/acceptedByはnull。元threadの追加読取は `interrupted` とfileChangeを観測した。固定検証、成果Review、利用者受入、元repoへの反映に到達したとは扱わない。
- 元のQA targetと固定testの不変を実行記録で確認した。Task worktreeの編集と元の台帳・終了記録は保持している。保留Taskを自動再送せず、新しい隔離Taskで修正後の一巡を確認する。
- `AppServerClient.waitForTurnOperations()` は既に終了したturnを前提とする。runnerが先にこれを呼んでいたため、実行中のturnを終了処理へ進められず中断した。作業ツリーには `waitForTurn()` → `waitForTurnOperations()` の修正案があるが、関連fixture更新・回帰・修正後の実provider試験は未確認。この計画更新を不具合修正の合格には数えない。
- 通常起動・状態照合には長い待ち時間も観測した。内訳・原因・p95は未測定。性能目標の達成や、global MCPの強制隔離を確認したとは扱わない。

V2の受入成果を元target repositoryへ反映するwriterは未接続。既存のV1統合/baselineは別worktreeまたは内部refの経路であり、V2の反映完了の証拠にならない。実機、自然文のモデル修正版、設定UIからの実適用、2 repo/5作業日/10実Taskの常用受入も残る。詳細は[計画版9](negi-teams-codex-replacement-plan.md)と[モデル設計](negi-teams-model-role-design.md)を参照する。

以下は先行段階の実装・検証記録。

## 2026-10-10追加: 保存済みsetupのV2通常起動と契約確認

R2.1〜R2.3の接続を実装した。`NEGI_VERSIONED_TASKS=saved-setup/1`を明示した保存済みsetup/indexed環境で、V2 authority・元登録loader・revision reader・Task/scheduler/保守・統括plannerを同じ保存版へ接続する。**既定では無効。契約登録は実行開始ではなく、R2全体・自由なモデル切替UI・常用合格は未完了。**

- 元登録は固定設定・契約・署名・元artifact bytesを再照合し、現在の既定モデルへ置き換えない。新しい計画は実際のaccount/model catalogを先に照合する。対応済みadapter版、検証済みaccount、明示effortを必要とする。active projectの常駐統括profileが異なる場合は開始を保留し、先頭projectの設定で黙って実行しない。
- maintenance/未知owner/不整合は、書込み用の承認・Review authorityを開く前に保留する。保存済みrevisionを照合するreaderは既存proof storeを読む。元owner復旧・候補放棄・publication repairの追加能力はこのhostで解禁していない。
- 統括の実turn/call由来に契約案を結び、同じturnで別の契約案を作る要求はartifact公開前に拒否する。完全に同じcallの照合は元の保存案へ戻す。V2ではlegacy分解/解決案のwriterを公開せず、公開toolと上限設定を同じ許可集合へ揃える。
- 認証付き `/task-plans/v2?id=…` はM3共通tokensを使い、PCは本文＋確認欄、スマホは一列とする。目的・範囲・担当profile版/model/effort・合格条件・制約・検証・上限・仕様版・実行計画を省略せず表示する。明示POSTで最新案を読み、チェック後に確認digestへ束縛して登録する。
- 読取専用の登録状態照合を追加した。登録済みのACK喪失・再読込は元登録を確認してTaskへ戻る。承認だけ存在する `confirmation_pending` は再確定せず保留する。その状態を完了させる明示復旧は未実装。確認画面GETと状態GETは登録・実行を開始しない。

### この接続の検証

証拠はrepo外の `E:\Negi-Teams\.qa-temp\normal-v2-composition-20261010-084227\`。providerは合成プロトコル、実account/catalogの値もfixtureである。隔離Windowsの保存setup・native inventory・署名・HTTP/WebSocket・Node serverとEdgeを使い、実provider・実利用者・実機の受入とは分ける。

| 対象 | 確認した結果 |
|---|---|
| 元authority | `authority-final.txt`: 16 pass / fail0 / skip0、actual exit0。元登録loaderを原本に対して照合 |
| planner由来 | `planner-final.txt`: 13 pass / fail0 / skip0、actual exit0。遅延catalogと元receiptの再読。追加の一turn/部分承認/選択条件は `turn-status-selection-final.txt`: 3 pass / fail0 / 15 name skip、actual exit0 |
| 通常起動 | `startup-final4.txt`: 5 pass / fail0 / skip0、actual exit0。chat→一契約案→認証page/preview/confirm→元登録status→再起動/API再読を確認。確認・再起動で新provider turnを開始しない。未検証account・maintenance・未知owner・異なる常駐統括の保留も確認。二projectの選択試験は合成設定を隔離native inventoryへ渡した範囲 |
| 認証/API/統括 | `http-auth-brain-final3.txt`: 68 pass / fail0 / skip0、actual exit0。認証・origin・厳密body・同時confirm・全文projection・読取status・catalog不一致・未公開tool拒否を含む |
| 既存起動の回帰 | `startup-regression.txt`: storageStartup/versionedSchedulerStartup/managedDispatchの13 pass / fail0 / skip0、actual exit0 |
| 静的確認 | `typecheck-final5.txt` / `build-final2.txt`: actual exit0 |
| 実画面 | `browser-qa-final.txt` / `browser-qa.json`: actual exit0、Edgeの1440/320/375px・明暗6ケース。全文・改行・確認checkbox・古い案の再取得・応答body喪失後の読取照合・部分承認保留を確認。横切れなし、page error0。合成serviceであり実provider/実機の受入ではない |
| 独立レビュー | 起動前の書込み、常駐統括の異なる割当、同turnの重複案、応答喪失時の再送と、tool definitions/limitsの不整合を指摘・修正。最終通常起動は成功、未解決actionable findingなし。read-only報告は `independent-review-final.md`。dirty tree全体の監査ではない |

初回の通常起動試験はtoolを除外してもlimitsが残り、providerへ `thread/start` を送る前に保留された。definitions/limitsを同じ集合へ修正した。未公開toolの試験は、既存の下位clientがJSON-RPC errorで拒否する結果をfixtureが誤って失敗扱いしていたため期待を訂正した。`final-focused.txt` は17 pass / 1 fail / 34 name skip、actual exit1で、このfixture期待の失敗を含む。以前の失敗ログと訂正後の結果を保持し、成功件数へ合算しない。

実providerの編集→固定検証→Review→利用者受入→対象repoへの単一writer反映→元会話通知、停止/再起動の一巡、R1b残状態、部分承認の明示復旧、モデル/担当UIと実適用、実機・2repo/5作業日/10実Taskの常用受入が残る。planner receiptの100件上限等は長期運用のR6で扱う。この単位の成功をCodex代替完成としない。

保存照合は `preservation-final.json` に記録する。元dirty128件のstatusを全て保持し、15件はこの単位の意図した変更、残り113件のbytesは不変。既存clean3ファイルの変更と新規5ファイルでstatusは136件。HEAD/Vaultは不変、意図しない差分なし、`git diff --check` actual exit0。

rollbackは同packetの `before` に保存した既存ファイルをこの単位の差分として戻し、新規startup/HTTP/pageと二つのtestだけを除く。前からあるdirty作業、auth token、MCP/Codex/Vault設定、署名原本は保持する。commit/pushは行っていない。

## 前回追加: 認証付きMaterial 3 Expressiveの元Task復旧

R1bの`originalOwnerRecovery: parent-held/1`を通常Task facadeの認証APIとM3画面へ接続した。終了結果の照合→対象確認→明示復旧→Task/Reviewへの戻りを追加した。**通常serverのV2登録とこの能力は既定無効。R1b全体・通常起動の実モデル一巡・常用合格は未完了。**

- `GET /api/tasks/:id/owner-recovery`は元署名・Task/claim・全Job終了を照合し、公開schemaへ投影する。パス、handle、証拠参照、内部例外、担当情報は返さない。`POST /api/tasks/:id/recover-owner`はCookie認証・same-origin・厳密なキー集合と小文字SHAを要求し、元config/sourceの二つだけを受け取る。outcome・command・path・roleはサーバが元記録から決める。
- M3共通tokensでPCの概要＋詳細、スマホの概要→詳細→戻るを追加した。fresh previewだけを確認でき、Task詳細の照合が失敗しても独立した入口を表示する。unknownは保留と保存状態へのリンク、復旧済みは読取のみとTaskへの戻りを表示する。
- ACK喪失・古いpreview・run変更では確認を破棄し、明示再照合を要求する。自動POST再試行はない。独立レビューのLOW findingで、POST中のBrowser BackがURLとTaskをずらす競合を訂正した。選択の世代を更新し、旧runの遅延応答を無視して現在のrunを読み直す。

### このUI/API単位の検証

証拠はrepo外の`E:\Negi-Teams\.qa-temp\owner-recovery-ui-20261010\`。provider・planner/契約authority・依頼元は合成。実Windows Job/Git/固定command/署名/native recoveryと実HTTP・Edgeを用い、実provider・実利用者の受入とは分ける。

| 対象 | 確認した結果 |
|---|---|
| 最終関連試験 | `tests-final.txt`: page14＋HTTP3＋native capacity5の22 pass / fail0 / skip0、actual exit0。native coreは今回変更していない |
| 静的確認 | `typecheck-final.txt` / `build-final.txt`: actual exit0。差分・保護対象の照合は`preservation-final.json`と`diff-check-final.txt`へ記録する |
| 実画面 | `browser-qa-with-origin.txt` / `browser-results.json`: Edge headless、PC1440×1000、スマホ320×780/375×812、明暗。概要/詳細/戻る/確認と横切れなしを確認した。page error0、console errorは意図した通信応答喪失の`net::ERR_FAILED`一件のみ |
| 実復旧の一巡 | 終了確認済み→fresh照合→確認→native POST成功後のACKを破棄→再照合で復旧済み→Task `ready_for_review`→Review→再読込。POSTは一件、workers0、未受入`acceptedBy:null`、Review一件、元run/config/bindingとprovider/check countersは不変 |
| 不明な終了 | unknownはheld/outcome null/source null、workers1のまま。確認/POSTを提供せず、元run/config/binding/counters・未受入を保持した |
| fixtureの訂正 | 初回fixtureは直接runner起動で元サービスrequestが欠け、枠復旧/Reviewは成立してもTaskは`needs_reconciliation`を維持した。製品の保留を解除せず、repo外のfixture hostに合成registration/requestを実行前に保存して別の隔離rootで再確認した。最終は`ready_for_review`。前後の試験件数を加算しない |
| 独立レビュー | read-only reviewerのpage/HTTP17件は成功。認証、公開projection、stale/unknown/claim不一致、ACK喪失、run/Browser Back競合を確認し、修正後に未解決のactionable findingなし。実ブラウザーPOSTは主担当の上記記録 |

実機keyboard/safe-area・読上げ、未確認のexited欠損/未知pending/旧lock、通常finishの置換、親Node死亡/移譲途中/部分release/電源断は残る。今回のブラウザー確認だけでは、計画版6のM3合格条件を全て閉じた扱いにしない。次はR1bの残状態を区別して通常復旧の一巡を閉じ、R2の元authority/V2 participant登録から実provider・受入成果の単一writer反映へ進む。

この単位を戻す場合は同packetの`before`に保存したTask page/API/facade/V2 service/page testと5文書を使い、今回の`taskOwnerRecovery.ts`と`taskOwnerRecoveryHttp.test.ts`だけを除く。前回のnative recovery core、他のdirty作業、auth/MCP/Codex設定、Vault、署名原本は保持する。commit/pushは行っていない。

## 前回追加: 親がnative証拠を保持する元Taskの実行枠復旧

R1bの限定したhost復旧を実装した。元の署名済み終端、6 pin、固定検証、全Windows Job終了を確認したTaskだけを対象に、終了記録の公開からscheduler settlementまで親Nodeがnative handleを保持する。**通常起動・認証HTTP・M3復旧画面は未接続で、R1b全体と常用化は未完了。**

- `originalOwnerRecovery: parent-held/1`は既定無効の別host能力。従来の終了記録だけの`originalOwnerFinishPublication: signed-terminal/1`は枠を保持する仕様を維持する。両者とも元profile/model/effort/permission、Task成果と人間受入履歴を保持し、provider/check/新attemptを開始しない。
- native helperはroot・process-trees・元owner/children/run・finished・全登録Jobのhandleを、PID/作成時刻を照合した直接の親へ移譲する。`execution-recovery.lock`、`execution-finished.json.pending`、`execution-guard.lock`はこの操作がCREATE_NEWした正確な予約を保持し、最終validatorから非同期write/fsyncまでの書換え・差替え・別CREATE_NEWを防ぐ。未知の既存ファイルは保持して保留する。
- helperが実際に終了した後も親のhandleから再照合できる。schedulerは元claim/work/statusと元terminal証拠を照合してsettle/reconcileし、同じ署名phaseの再試行は追記しない。exact handleのrelease成功後だけReviewと結果通知へ戻る。予約の除去は自分が保持したDELETE_ON_CLOSE対象のcloseで行い、pathを推測してunlinkしない。部分移譲/解放の不明状態は親終了まで保留する。
- 独立レビューのmedium finding: scheduler commitの応答喪失後、再試行の`schedulerChanged:false`だけを見て枠通知を省くとqueued workが待ち続ける。復旧全体のfinallyでcapacity callbackを通知するよう訂正した。native release後の応答失敗でも通知し、pumpが元のdurable capacityを再読する。このcallbackは待機処理を起こすためのもので、schedulerの二重settlementではない。

### この単位の検証

証拠はrepo外の`E:\Negi-Teams\.qa-temp\owner-capacity-20261010\`。provider/origin authorityは隔離stub、Windows Job・Git・固定command・署名・native file/parent/processは実経路。実モデルや通常利用の証拠へ換算しない。

| 対象 | 実施結果 |
|---|---|
| 元Task復旧5件 | `capacity-initial.txt`: 5 pass / fail0 / skip0、actual exit0。親保持中のhelper実終了、source/予約/rootの差替え拒否、foreign intent先行の保留、scheduler ACK喪失、unknown保持 |
| bounded publisher・新復旧・receipt・V2 scheduler | `combined.txt`: 37 pass / fail0 / skip0、actual exit0。Review接続とwake訂正前。`combined-wake-final.txt`も37 pass / fail0 / skip0、actual exit0。Review接続と成功catch-up通知の訂正後、失敗も含むouter finallyへの最終訂正前 |
| 実Review接続 | `review-connected.txt`: selected1 pass / skip4、actual exit0。元成果から未受入Reviewを一件登録し、再照合でReview台帳を変えない。wake訂正前の追加確認で、別件へ加算しない |
| 最終wake・Reviewの重点追試 | `service-wake-final.txt`: selected2 pass / fail0 / skip3、actual exit0。outer finally訂正後。実Review登録・未受入・再試行の両台帳不変、scheduler commit応答喪失で初回エラー時とmetadata再照合の両方にwakeを通知する。provider/check counter不変 |
| 独立レビューと最終追試 | Sol reviewerは最終版のcapacity testを独立実行し5 pass / fail0 / skip0を報告した。wake訂正後、限定runtime経路に未解決の重大・中程度のactionable findingは確認されていない。レビュー記録は`audit-report.md`。production/API/M3の受入を含まない |
| 最終静的確認 | `typecheck-wake-final.txt` / `build-wake-final.txt` / `helper-check-final.txt` / `diff-check.txt`: actual exit0。helper ASTとLF SHAを再確認。37件と追試2件は重複する範囲で、39件全実行とは数えない |
| 既存作業の保持 | `preservation.json`: dirty123→124。許可した8既存pathと追加したcapacity testだけが変更され、他のbaseline file・HEAD・Vault SHAは不変。認証/MCP/Codex設定・既存Vaultの更新、commit/pushなし |

native単体の`lease-smoke-final.txt`は予約の寿命、通常release、publisher実終了後のverify/release、旧protocol互換を確認した。Python ASTとnormalized LF SHAは`f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e`。チケット順・Job leaf・release/EOF・owned予約の扱いの接続差を訂正した。旧packetの撤回したscheduler試作と今回の親保持版を区別する。

### 次の実装と戻し方

認証済みのfresh照合→確認→明示復旧をMaterial 3 ExpressiveのPC/スマホ専用導線へ接続する。exited欠損、未知pending/旧lock、通常finishの置換、電源断のdirectory durabilityは未完了のまま区別する。Node親の実終了、移譲途中、部分的なDuplicateHandle解放失敗は今回未注入で、保留した同rootにはNode再起動が必要になる場合がある。R2では同じ元authorityを通常serverの全参加者へ渡し、実providerの一巡を確認する。

この単位だけ戻す場合は`owner-capacity-20261010\before`の4 runtime fileと4 docを復元し、今回追加したcapacity testを除く。元のdirty作業、署名原本、auth/MCP/Codex設定とVaultを戻さない。commit/pushは行っていない。

## 前回追加: 元Taskの署名に束縛したowner終了記録の公開

R1bの次の範囲を実装した。元の6 pin、署名済みTask台帳、完了receipt、固定検証artifactと実Windows Job終了を照合し、ホスト終了後のowner終了記録を保存する。**schedulerのterminal追記・実行枠解放・結果通知・Review公開は有効にしていない。R1b全体と常用化は未完了。**

- `publishOriginalTaskOwnerFinish()`は元config/binding/claim/attempt/intentと一件の未受入Taskを再読する。検証合格、検証失敗、署名付きの送信前失敗だけを対象にし、元モデル設定を保持する。provider/固定check/新attemptは開始しない。検証artifactの固定command列から必須roleを導出し、全roleの記録済みexitedとtree/2署名証拠を必要とする。欠けたexited行は再構成しない。
- immutable planと独立した`owner-finish` server receiptを先に保存する。phase IDは元pinと照合digestから決まり、同scopeの再試行は元receipt/timeを発見する。破損・別scope・未知pendingは上書きしない。protected proof storeだけnative writerを取得し、legacy storeの方式とkeyを保持する。
- SHA256で照合したPython source snapshotを実行する。root/owner/children/run/全Job/finishedのnative handleを保持し、元Windows PID/作成時刻がdeadであることを確認する。CREATE_NEW pendingの書込・flush・同一handleの置換なしrenameでfinishedを公開し、正確な元guard handleだけをdispositionする。既存finishedのbytesは変えない。
- source ACK、finished、release ACKとEOFを分け、実child closeを待つ。応答期限ではこの操作のhelperだけを終了させ、partial/finishedを保持する。モデルprocessは操作しない。終了保存後のACK喪失も元prepared phaseから再読できる。
- service能力は`originalOwnerFinishPublication: signed-terminal/1`のみで、既定は無効。per-Task preflight lockとtracked operationを使う。HTTP/M3入口、通常V2解禁、capacity/result/review hookは未接続。

### 独立レビューによる範囲の訂正

試作のscheduler settlementは独立Solレビューで次の競合を指摘されたため、writerと通知hookを削除した。最終APIは`capacityReleased:false` / `schedulerMutationEnabled:false`を返し、running/needs_reconciliationの元claimとslotを保持する。訂正後のbounded publisherにmedium以上のactionable findingは確認されていない。試作の合格を最終仕様の枠解放の証拠へ換算しない。

1. validator後・scheduler write/fsync前のhelper終了でnative pinが失われる。生存確認だけではcommitまで原子的に保護できない。
2. unknown lock/pendingの不存在確認後に別writerがCREATE_NEWできる。最終publisherは両leafを読む機械的検査を再実行して保留するが、不存在確認だけではterminal化を許可できない。

次のR1bは既存`masterStorageGuard`のNodeへのnative handle移譲を参考に、元sourceと正確なowned lock/pending reservationをscheduler commitまで親が所有する。helper終了と競合CREATE_NEWをvalidator/write間に入れるbarrier testを必須にする。電源断時のdirectory durability、未知pending/旧lock、exited欠損の修復と通常finishの置換は未完了。

署名前の中断planが不正な日時を指定できる問題も訂正した。新finishedの日時は元signed terminal receiptから決まり、unsigned planはその完全なbytesと一致する場合だけ署名する。TS/Pythonは年0001〜9999・UTCミリ秒の同じ形式とroundtripを検証する。compact date/year0000/有効な別日時への改変を署名前に拒否し、guard/finished/receipt/scheduler不変と正常planからの再開を確認した。

### 今回の検証と失敗履歴

証拠: repo外の`E:\Negi-Teams\.qa-temp\owner-lifecycle-20261010\`。provider/origin authorityは隔離stub、Windows Job、PID/token、ホスト終了、Git/fixed commands、HMAC/署名とfile I/Oは実経路。実provider・通常利用・実機・利用者受入の証拠ではない。

| 対象 | 結果と範囲 |
|---|---|
| bounded publisher + Task receipt + V2 scheduler | `publisher-canonical-final.txt`: 32 pass / 0 fail / 0 skip、actual exit0。合格/失敗/送信前失敗/unknown、pin中の書換え・root rename拒否、stale digest、terminal改変、未知pending、終了ACK喪失・同phase再読、署名前中断planの改変拒否。scheduler bytes/claim/slotとprovider counter不変 |
| protected proof公開 | `protected-publication.txt`: selected1 pass / skip4、actual exit0。上記集合の同じreceipt caseへの追加確認であり別件には数えない。protected HMAC公開・同phase再読・key不変を実Windowsで確認 |
| 既存runner/service重点 | `restart-regression.txt`: selected9 pass / skip74、actual exit0。仕様訂正前の既存再起動/設定/unknown経路であり83件全実行ではない |
| native helper単体 | `static-check.txt`: 当初helperのnative handle/mutex、pending rename/readback、invalid header exit1/無stdout。最終canonical日時版のsyntaxとLF SHAは`helper-final-check.txt`で確認: `9027e20be7aa915950b240cbfd93417cb928aa5c92fd604d2e32dfcf3bbf66c4` |
| 最終静的確認と保存 | `canonical-typecheck-final.txt` / `canonical-build-final.txt` / `diff-check-canonical-final.txt`: actual exit0。基準dirty118→123、既存変更のうち今回6 pathのみ更新、5 path追加。無関係なbaseline file、HEAD、Vault SHAは不変。commit/push/config/auth/MCP/Vaultの更新は行っていない |

placeholder fingerprint拒否、Python BufferedReaderの次header先読みによる期限切れ、fixture authority不足、legacy proof rootへnative guard create=falseを要求した保留を記録した。raw `os.read` bootstrap、fixtureの明示authority、protected store限定publication scopeで訂正した。`lifecycle-initial.txt` / `passed-unbuffered.txt` / `publisher-regression-final.txt`の失敗を上書きしない。scheduler解放を含む`lifecycle-second.txt` / `lifecycle-regression-final.txt`は撤回した試作の証拠である。

## 前回追加: 子processの永続終了証拠と再起動後の照合

R1bのowner復旧に必要な機械的証拠を実装した。新規V2 runnerはowner/3を取得し、Windowsの実PID・作成時刻と、取得に使用した既存native probeの相対path・SHA256を保存する。**終了を照合する基盤までであり、Task完了、guard/lease解放、R1b全体の完了ではない。** 通常serverのV2解禁、復旧HTTP/M3画面への接続は後続範囲である。

### 実装と照合の境界

- 新しいJobはtree/2を使う。native supervisorはrootの実終了コードとJob内ActiveProcesses=0を確認し、署名付き証拠を保存する。実行ごとのRSA2048秘密鍵は認証pipeで渡し、native側もephemeral keyを使用する。秘密鍵を証拠fileや子の環境へ保存しない。省略されたJWK整数の先頭ゼロはWindows RSA import前に固定幅へ補完する。
- 同じpending file handleで書込・flush・置換なし公開を行い、root handleはDELETE sharingを与えず保持する。readerは署名、tree ID/public key、厳密なschema、bounded一リンクfile、file/root identityとbytesを照合する。tree/1は既存live/履歴の互換性に限り、crash証拠へ昇格しない。[Microsoftのhandle公開API](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-setfileinformationbyhandle)を使った実Windows経路である。
- owner/3は正確な12 fieldを検証する。正常な`exited`、scheduler settlement前のgate、終了記録のreaderでもtree/2の永続証拠を再読する。PIDだけを使う従来owner/2解放APIはowner/3を拒否する。
- `inspectVersionedTaskOwnerExitEvidence()`は元の認証済みTask/check planからの必須roleと6つの実行pinを使い、全Job証拠、owner native identity、owner/children/finished/guardとrecovery lock/pending finishedの元file identityを再読する。署名証拠があれば`started`後に失われた`exited`行を照合できるが、記録を補わない。
- 再起動後は元probeの正確なpath/hashを使い、source/EXE/ディレクトリを新規生成しない。固定Windows PowerShell/.NET launcherが既存EXEを`FileShare.Read`で開き、同じstreamのハッシュ確認からnative query終了まで保持する。書換え・削除・renameを拒否し、Nodeもfile/parent/rootを再確認する。検査から`Add-Type`やcompilerを呼ばない。[FileShareの仕様](https://learn.microsoft.com/en-us/dotnet/api/system.io.fileshare?view=netframework-4.8.1)に加え、実WindowsでEXE/親/rootのrename拒否を確認した。
- live/reused/unknown owner、元probe欠損、未知lock/pending、改変、旧owner、未登録roleは保留する。viewは元Task終端・verification・authorityを代替しない。検査はモデル/チェックの開始、kill、Task台帳/finished/guard/leaseの変更を行わない。

### 確定した検証

証拠はrepo外の`E:\Negi-Teams\.qa-temp\owner-exit-evidence-20261010\`。native・署名・Windows実process・ホスト終了は実経路、モデルとTask内容は隔離fixtureである。

| 対象 | 結果と範囲 |
|---|---|
| 最終native＋新owner | **15成功、失敗/取消/skip0、actual exit0、15438.844ms**。root/descendant終了、実終了コード、署名改変/pending/link拒否、PID token、ホスト終了後の永続証拠、fresh hostのファイル不変と元probe欠損時の非生成、live/reused owner保留、guard/Task原本保持、診断EXE/親の書換え・rename拒否。`native-owner-pinned-final.txt` |
| probe rootの追加確認 | **選択1成功、失敗/取消0、未選択10、actual exit0、3849.0385ms**。上段の同一caseへroot rename拒否も追加して対象caseだけ再確認した。15件へ加算して16個の別シナリオとは数えない。`probe-root-pinned-final.txt` |
| 旧owner互換と新ownerの先行確認 | **11成功、失敗/取消/skip0、actual exit0、5062.1947ms**。owner/1・owner/2・local revision owner互換性とowner/3。最終native共有pin補強前の集合で、新ownerの最終4件は上段で再確認。`owner-tests-reviewed.txt` |
| V2 runner/AppServer回帰 | **50成功、失敗/取消/skip0、actual exit0、440118.099ms**。開始/保留/停止、修正版の公開/復旧/放棄/採用、実固定検証、pipe互換性。probe補強前の集合。元probe保存・非生成化後の開始/ACK喪失/未確認launch/取消/既知の検証失敗は**選択5成功、未選択41、actual exit0、15168.1181ms**で追加確認。`runner-regression.txt` / `runner-reviewed-focus.txt`。最終probe実行pinは読取検査側の変更で、runnerのモデルdispatchは変更しない |
| 最終型検査・build | client/server型検査とbuildはactual exit0。`typecheck-pinned-final.txt` / `build-pinned-final.txt`。UI sourceの変更はなく、既存client assetsを保持 |

初回owner集合は8成功/3失敗（native creation tokenのhex形式とdecimal schema不一致）。次の重点2件はnative renameのERROR123とRSA importで失敗した。絶対canonical targetへの同一handle公開、decimal token、RSA整数の固定幅補完へ修正した。20個の一時RSA2048鍵で`d`が255 bytesの1例を実測した（保存は幅と件数のみ）。失敗時のfixture owner/Job cleanupも訂正した。上表は修正後にactual exitを確認した結果で、初回ログも保持している。短いRSA整数を確実に発生させる専用key injection試験は追加していない。

独立Solレビューの指摘（検査時のhelper生成、例外時の固定終了コード、競合leafの不足、native rootとprobeのrename競合）を修正した。最終source再読で未解決のactionable findingはなかった。レビュー担当はコード変更・テスト実行をしておらず、実検証は上表の親担当による。

### 残件と戻し方

次は元Task終端/verification authorityと機械的証拠を固定し、native handleでfinished公開と正確なguard解放を行うproducerを作る。その後scheduler lease、未知provider outcome、旧lockと認証M3復旧画面を接続し、通常再起動の一巡を確認する。`started`保存前のcrashは保留する。WMI/service等のbroker経由processはJob外であり、実比較試験でも逃れることを確認した。Job証拠をOS sandboxや全process終了へ換算しない。PowerShell/.NETを利用できない環境はowner identityがunknownとなる。

モデル/profile/config/binding/permission、署名済みTask原本、Vault、auth/MCP/Codex設定、HEADは保持した。commit/pushと実provider試用は行っていない。変更前copyとbaselineを上記packetへ保存した。旧版はowner/3を理解しないため、戻す前に実行中の仕事をdrainし、新形式の原本を保持する。旧版起動や手動guard削除を復旧としない。実provider・PC/実スマホの通常一巡・利用者受入・R7継続試用は未確認で、Codex代替の常用合格は未達である。

## 2026-10-10追加: indexed scheduler保存の照合と保守画面

R1bのscheduler保存復旧を、既存の認証付き`/storage`へ接続した。Task起動が保存途中で保留されても、先に登録された保守consoleから照合できる。R1b全体の完了ではなく、owner/lease・残存process・旧lockの終了証明と回復は残る。

### 実装の境界

- `inspectJournalPrefix()`は元storage scope、signed SQLite chain、native DB/key/registration/bootstrap marker pinとscheduler排他を保持し、現在のreducerと元V2 verifierで完全な期待bytesを再生する。照合ではscheduler leafの作成・追記、signed eventの追加を行わない。初回absent baselineも作成せず確認する。
- 公開summaryはhead、期待/観測/不足bytes、`repairable`/`saved`、opaque preview SHAのみ。private sourceには元DB/key/registration/2 marker、parent/fileのnative identity、authority digest、headとbytes hash/presenceを含める。applyのfresh sourceが変わればsemantic ACK/CREATE_NEW/append前に拒否し、同じ内容のfile差替えも許可しない。
- 固定操作`scheduler-repair`を既存preview/apply APIへ追加した。cookie認証・same-origin・queryなし・exact body/decision・固定registrationを要求する。applyはmaintenanceかつexecutionHeldで単一操作に限定する。直近signed intentの正確な不足prefixだけを復元し、通常readの途中末尾拒否、未知bytes/欠損authority/既存lockの保留を維持する。
- 復旧専用validatorも書込能力を要求する。V2 eventがあれば明示`versionedTasks:true`が必要で、revision/候補放棄は元専用verifierを再生する。trusted constructorへ参加者を渡せるが、通常serverのV2 compositionはR2の残件。browserから参加者を指定できない。
- Material 3 ExpressiveのPC一覧/詳細とスマホ選択/詳細へ操作を追加し、診断値はdetailsへ格納した。ACK喪失・保存成功・再読込・保持記録の再選択後は旧Apply/checkを無効化してfresh previewを要求する。旧localStorage記録は不変で保持し、`saved`は読取確認だけで追加applyを行わない。
- 返却は`modelTurnStarted:false`/`checksRerun:false`/`executionStarted:false`/`activation:held`。provider/Task pump/固定検証の再実行、owner/旧lockの削除は行わない。復旧後の正常起動は別の起動gateで確認する。

### 検証

証拠はrepo外の`E:\Negi-Teams\.qa-temp\scheduler-recovery-console-20261010\`。原authority・署名・SQLite・native handle・HTTP・Edgeは実経路、作業内容とproviderは隔離fixtureである。

| 対象 | 確定結果と範囲 |
|---|---|
| transport | **4成功、失敗/取消/skip0、actual exit0、2685.1838ms**。8MB超frame、inspection ACK、safe projection、digest/最終head、proof失敗とstale拒否前のvalidation非実行。`transport.txt` |
| native重点 | 初回**5成功/1失敗、未選択25、actual exit1、83354.0556ms**。absent照合、既存lock、invalid reducer、V2元revalidate/abandon verifierの5件は成功。訂正対象の最終確認は**選択1成功、未選択30、actual exit0、20801.5986ms** (`native-source-verified.txt`)。元bytes/DB/key/head不変、scheduler/DB/registration/key同内容差替え拒否、split UTF-8 prefix変更、fresh復旧とsaved照合。全31件成功へ換算しない |
| HTTP/console | **選択5成功、未選択5、actual exit0、18229.0095ms** (`storage-http.txt`)。auth/CSRF、exact body/query/registration、missing-root非作成、maintenance/held gate、stale拒否、実追記とsaved再読。追加V2参加者試験は**選択1成功、未選択10、actual exit0、9918.4445ms** (`storage-v2-participant-corrected.txt`)。V2非登録は保留、trusted登録だけ復旧してqueuedを保持 |
| 画面VM | **11成功、失敗/取消/skip0、actual exit0、513.5485ms** (`page-final.txt`)。fresh preview/保持記録/ACK喪失/手動checkでも旧POSTなし/saved非操作と既存Task復旧画面の回帰 |
| 型/build | client/server型検査とbuildはactual exit0。`typecheck-final.txt` / `build-final.txt`。Python AST parseも成功。最終runtime 8ファイルのSHAはbrowser起動時と終了時で一致 |

初回native失敗は、key差替えの拒否理由を試験regexが拒否した。中間訂正1成功 (`native-source-corrected.txt`) はbackupをauthority root内に置いてstrict catalogの先行拒否を試していたため、最終差替え証拠に使用しない。backupをroot外へ移した次の1件は元key identityの正当な`runtime fixed registration mismatch`をregexが拒否しactual exit1 (`native-source-final.txt`)。最終はkeyのみその拒否、他3leafはobservation hash拒否を要求して成功した。

追加V2試験の初回は0成功/1失敗、未選択10、actual exit1、7623.1261ms。通常readのreplayがV2書込能力を要求しないため復旧もV2を許していた。復旧validatorへ通常appendと同じ明示能力gateを追加し、通常readerの互換性を保持した。修正後の追加1件が上表の確定結果である。

Browser plugin不在のためbundled Playwright/実Edge headlessを使用した (`Browser plugin not available`)。最終fixture URLは`http://127.0.0.1:51420/storage`。実signed pending prefix→元indexed startup gate保留→認証console→照合→check→復旧成功後の応答abort→fresh read-only saved照合→再読込→unknown既存lock保留を通した。1440×1000 light、320×780 light、375×812 darkでPC一覧とスマホselectorを分け、横overflow/JavaScript errorなし。明示applyは1回。元head/DB/key/prefix保持、期待bytes復元、実行held。fixtureにprovider/固定検証は生成しない。

`browser-results.json` / `browser-final.txt` / `desktop-confirm.png` / `phone320-confirm.png` / `phone375-dark-saved.png`を参照する。先行browserは旧moduleを保持したfixtureだったため、最終8ファイルSHAを起動/終了で照合する新fixtureへ切り替えて同じ導線を確認した。先行結果は`browser-initial-results.json`へ分ける。両fixtureと全test/build/browser processはowned stop後のactual closeを確認した。

独立read-onlyレビューは指定7ファイルのbefore差分と新shared schema、限定したauth/index/native guard呼出経路を確認し、actionable findingなし。監査担当は編集/再試験を行っていない。helper長時間停止のtimeoutは今回追加しておらず運用上の残件である。

R1aのTask/Review保存修復とscheduler/owner/leaseの全体一巡、元Job終了証明、残存lockの明示復旧、電源断、通常V2登録、実provider、実スマホ、利用者受入は未確認。常用基準の2 repo/5作業日/10実Taskへ算入しない。次はR1bの所有権・終了証拠の復旧を閉じ、R2の通常起動一巡へ進む。HEAD/Vault原仕様は基準のまま、dirty107→113（既存clean4ファイルと新shared schema/画面試験の2ファイルを追加）。commit/pushと認証/MCP/Codex/Vault設定変更は行っていない。

## 2026-10-10追加: 署名済み修正版の保存復旧APIと画面

R1aの限定単位を、通常Taskサービスの明示host opt-inと認証HTTP、Material 3 Expressiveの復旧画面へ接続した。`revisionPublicationRepair: "committed-prefix/1"` は候補放棄とは別の能力で、元のV2 authority/readerと接続済みReviewを必要とする。production startupはこの能力を登録しておらず、一般解禁の記録ではない。

### 復旧の範囲と操作

- `GET /api/tasks/:id/revision-publication-repairs` は元の登録configから照合し、Task全体の正常なsnapshotを前提にしない。途中末尾でTask詳細が読めない場合にも、画面外側の「修正版の保存を復旧」から入れる。catalogは100件以内、20件/pageで、継続読取は同じcatalog hashを要求する。browserにはpath、artifact/plan ref、event bytesを渡さない。
- publisherの`inspectAdoption()`は元のpreparedとdeterministic signed commitを認証し、元authority→Review source→Task/Review両leaf lock内で現状を観測する。必要な署名済みevent列、元source hash、完全prefixと正確な途中bytes、file/parent identity、既存の両repair plan/intentを追記前に確認する。観測用lockは取得後に解放し、照合だけでは新しいplan/署名/台帳追記を作らない。
- preview hashへ元commit/payload、両intentと実bytes/physical identityを束縛する。`POST /api/tasks/:id/repair-revision-publication` は元config hash・採用要求UUID・preview hashの3項目だけを受け、認証とsame-originを要求する。最新観測が異なる場合は署名/追記前に保留し、未確認の任意pathやrepair planを入力として使わない。
- 操作は採用済み保存の不足bytes追記と、その後のscheduler/Review登録・元会話通知・枠wakeの冪等反映に限定する。モデルturn、固定検証、別候補の採用、成果の人間受入を追加しない。未知bytes、既存lock、署名不一致は原本を保持して照合待ちとする。
- 応答を失った場合はpreviewと選択を無効化し、利用者の再照合を要求する。保存済みの場合も新しいpreview→対象選択→確認のチェック→「反映を確認」でmetadataを照合する。読取/再読込からPOSTを自動再送しない。
- 同じrevisionのprepared Aが放棄され、別候補Bが採用された履歴は保持する。要求Aと実winner Bをそれぞれ認証して`superseded`へ投影し、「別の候補を採用済み」と表示する。AをBのpreviewで復旧しようとしても追記前に拒否する。

PCは一覧と対象の詳細を並べ、スマホは一覧→一件の詳細→戻るに分けた。bytesは診断detailsへ格納し、主操作には保存対象と状態を示す。独立レビュー後の実画面確認で320pxの長い状態ラベルが本文を一文字ずつへ押し縮める問題を発見し、スマホのcardを説明一段目/状態と操作二段目へ変更した。修正後は本文幅216pxを確保し、横overflowとJavaScript errorはなかった。

### この単位の検証

証拠はrepo外の`E:\Negi-Teams\.qa-temp\committed-revision-recovery-20261010\`へ保存する。モデルとhuman authorityはfixtureで、Git・署名・Windows固定検証・HTTP・Edgeの描画は実経路である。

| 対象 | 確定結果と範囲 |
|---|---|
| 修復処理の最終重点確認 | **選択2成功、失敗/取消0、未選択44、actual exit0、188361.2597ms**。観測だけで原本/repair planを変えないこと、古いpreviewの拒否、fresh previewからの追記とpublished照合、prepared A→放棄→B採用の履歴、Aの非操作性とjournals不変。`publisher-reviewed-corrected.log` |
| 復旧APIの最終追加確認 | **選択1成功、失敗/取消0、未選択36、actual exit0、248753.1914ms**。下記の先行APIの境界を保持し、実際のprepared A→署名放棄→Bのsigned commit/途中保存を作ったcatalogでAのsuperseded保持、Bだけの操作可否、AのPOST拒否と原本保持も確認。`service-reviewed-verified.log` |
| 先行API確認 | **選択1成功、失敗/取消0、未選択36、actual exit0、165983.8869ms**。opt-in無効、Task snapshot失敗でもGET照合可、auth/CSRF、query/body/UUID/config/preview拒否、lock保持、部分両台帳の修復、古いpreview拒否とfresh published確認、元会話通知。`service-test-after-gate.log`。superseded追加前の集合 |
| storageと画面の先行回帰 | **24成功、失敗/取消/skip0、actual exit0、1984.9882ms**。Expected append、execution receipts、画面VM9件。`storage-page-regression.log`。superseded追加前の集合 |
| 最終画面VM | **10成功、失敗/取消/skip0、actual exit0、946.0254ms**。Task snapshot失敗時の入口、Task切替後の古い応答破棄、確認のチェック、ACK喪失後の非自動再送、published明示確認、superseded保持と非操作性。`page-layout-final.log` |
| 型検査・build | client/server双方の型検査とbuildはactual exit0。`typecheck-layout-final.log` / `build-layout-final.log`。Vite assetsは`index-DHYLeU02.css` / `index-BixhZWBx.js`のままで、変更画面はserver-rendered HTML |

元source最終補強後の追加3件は選択3成功、未選択43、actual exit0、128550.7833ms (`publisher-final.log`)。signed intentのACK喪失後の復元、改変planの拒否、同時修復、未知途中bytesと両既存lockの保持を含む。最終2件へ加算して全46件成功とは記録しない。

### ブラウザーと独立レビュー

Browser pluginがないため、bundled Playwrightと実Edge headlessを使用した（`Browser plugin not available`）。隔離fixture URLは`http://127.0.0.1:55072/tasks`。1440×1000 light、320×780 light、375×812 darkで、Task詳細409→照合→対象選択→確認→復旧POST成功後の応答喪失→再読→保存済みの明示metadata確認→正常なTask表示/再読込を通した。POSTは利用者の明示操作2回だけ、exact3項目で、model launchと元verificationは各1回のまま。結果はrevision1/ready_for_review/acceptedBy:null、元prefix保持、worker枠0。JavaScript errorなし、consoleは意図した409とACK喪失のnetwork errorだけ。`browser-results.json` / `browser-qa.log`、`desktop-confirm.png` / `phone320-confirm.png` / `phone375-dark-restored.png`を参照する。利用者受入や実providerの再検証成功を示すものではない。

superseded追加後はread-onlyのintercepted API fixtureで、1440/320pxの旧準備記録→非操作の履歴表示→winnerの詳細選択→スマホで一覧へ戻るを確認した。live backend/署名の証拠はAPI/core試験へ分ける。横overflowなし、errorなし、POST0。`browser-history-results.json` / `browser-history-corrected.log`と`phone320-history-before.png` / `phone320-history.png`。初回はdocument幅チェックには通ったが縦に細くなった本文をvisual inspectionで発見したため、その初回をUI合格へ換算せず、修正後に本文幅の確認も追加した。

独立read-onlyレビューはretained prepared Aの誤った`needs_reconciliation`表示をMediumとして指摘した。上の`superseded`投影とmutationのUUID一致条件へ修正し、限定再レビューで追加問題なし。監査担当の再実行や編集はない。

### 途中の失敗と残る範囲

- 初回publisherは4成功/1失敗・未選択41、actual exit1、274549.0475ms。合法な`ReviewDecisionBusyError`の日本語messageを試験regexが拒否していたため、classによる競合確認へ直した。初回serviceは0成功/1失敗・未選択36、actual exit1、35910.6681ms。facadeがReviewを後で接続するcompositionで、静的participant gateがReviewの即時存在を要求していた。静的には元readerを要求し、復旧操作のfactoryではactive Reviewも要求する構造へ直した。
- superseded追加後のpublisherは1成功/1失敗・未選択44、actual exit1、157795.4035ms。実際のUUID不一致拒否文と試験regexが違い、正しい拒否文へ訂正した。同serviceは0成功/1失敗・未選択36、actual exit1、30233.1851ms。fixture schedulerに候補放棄署名のreplay callbackが不足し、正当に拒否されたため元readerのverifierを接続した。その次は初回成果のowner終了待ちがfixtureの10秒を超え、0成功/1失敗・未選択36、actual exit1、19385.2781ms。新試験のsetup観測を固定commandの60秒に合わせ、`!live`とReview存在の終了条件は保持した。これらの失敗集合を成功件数へ換算しない。
- 初回browser fixtureはsetup観測10秒でowner liveのため終了し、別の隔離fixtureで60秒以内の終了確認後に実行した。最初のPlaywright起動はWindowsApps realpathのEPERMで終了し、`--preserve-symlinks --preserve-symlinks-main`で既存bundled moduleを使用した。依存関係は追加していない。成功fixtureはowned stop後のactual exit0まで確認した。
- R1bのindexed scheduler途中保存との一巡、owner/lease/残存process/旧lockの終了証明と復旧は未接続。通常起動のV2 participant/authority登録と新規採用HTTPはR2、モデル設定の実適用/UIはR3に残る。
- 実provider、実スマホのkeyboard/safe-area、読上げ/focusの全導線、利用者受入、2 repo/5作業日/10実Taskの常用判定は未確認。preview/catalogの現在の上限、全provider対応や電源断の耐久性を完成済みとしない。

最終時点で、実行したruntime/test 9ファイルのSHAを再照合した。HEADとVault specの基準hashを保持し、全体diffの空白検査も成功した。開始前のdirty106件を保持し、新規shared型一件により107件となった。`runtime-proof-files.json` / `execution-summary.json`を参照する。先行回帰・失敗集合・最終重点集合は合算せず、開始した試験childは全てactual closeまで確認した。追加commit/push、認証/MCP/Codex/Vault設定の変更はない。

## 2026-10-10追加: 統合元の一回の照合と終了確認

R6の遅延に対し、統合元の`readCurrent()`を追加した。通常Taskサービスは既存result-source gate内で元Reviewのcurrent-check、checkout、台帳、現在manifestとevidenceの対応を一回で読み、cloneしたstate/manifest pairを返す。互換用の`readState`/`readManifest`もそれぞれ毎回同じfresh照合へ投影する。trusted hostの旧sourceにはfallbackを残すが、browser/modelがpairやcallbackを指定するAPIは追加していない。

通常の統合選択、保存済みsource pinの読取、競合解決計画をfresh pairへ接続した。実統合では初期capture、apply直前、固定検証後のpublish直前に別々に再読し、元manifest hashを要求する。受け取ったpairもcloneして初期pinへのaliasを切る。Reviewは各passで全sourceのstate/manifest・実file/diffを照合してからschedulerを一回読み、同じpass内のsource依存と統合evidenceへ使う。captureと内部verifyは別passで再取得し、表示・受入のcurrent-checkも再実行する。公開cacheや前passのproof再利用はない。

### 終了確認と旧成果の扱い

source gateの開始と終了でclosing/active/preparedを確認し、元Taskのowner/claim/configが一致する`finished`とguard不在も要求する。現行pumpはTask/Review完了後にownerを終了するため、その間や別serviceからownerがliveに見える間は統合を保留する。owner missing/unknown/deadも保留し、欠落を旧成果と推測してownerやfinished記録を後付けしない。

この条件は旧成果の統合可否を変更する。owner導入前のV1成果と削除された記録を区別する署名version markerはなく、同じ保留にする。元成果・Review・台帳・checkout・受入履歴は保持する。旧成果の明示採用と復旧UIは残gateである。`jobExit:confirmed`と全required roleを旧V1の普遍条件へ変更してはいない。子無しfixtureのowner finishedや旧process-tree未確認を実Windows Jobの終了証明へ換算しない。

### 公開時の排他とレビュー容量

独立read-only監査で見つかった既存の2件を補強した。通常統合は検証コマンド終了後にconsumer Review→元Taskのsource gateを取り、元成果の最終再照合、統合evidence、schedulerの確定、署名result、Review artifact/manifest/ledger登録まで保持する。decision lockはscheduler確定だけを囲み、公開登録中の停止要求は「確定済み」を返せる。通常起動の静的Integration Reviewにもsource gateを接続し、capture/verify各passと登録全体を同じ排他内へ置いた。別Review rootを挟んだ再入はactiveな祖先scopeだけを認識し、独立async枝や終了済みscopeの競合は除外する。

この補強後、primaryがindexed nativeとdecision lockの逆順を発見したため、公開・停止の両`withDecision`を元runtimeInventoryのnative guard→decision lockへ統一した。既に保持するnative leaseへ再入し、source gateを追加する操作にはしない。legacyではwrapperはno-opである。native競合では既存guardの最大30秒待機があり、停止が常に即時応答する実証ではない。

統合合計100ファイルを選択・claim前に確認する。固定した表示部分だけでも100,000 UTF-8 bytesを超える場合はclaim前に拒否する。検証コマンドのJSON、実diff、未追跡ファイル本文を含む最終内容は、Reviewと共通の実rendererで成功公開前に確認する。検証後の容量超過は`local:integration-review-capacity`でfailedを記録し、checkoutとcommand evidenceを保持する。verified/result/Reviewは公開しない。元Taskの個別上限を合計上限へ代用せず、将来のコマンド出力全体が開始前に判明するとは扱わない。

### fresh pair補強時点の検証（公開排他・容量補強前）

| 対象 | 確定結果と範囲 |
|---|---|
| 関連7ファイル回帰 | **58成功、失敗/取消0、skip1、actual exit0、347044.3142ms**。Task integration、Review、baseline、通常統合HTTP/停止/再開、競合と解決、旧Task serviceの受入/取消/通知/修正版を確認。skipはWindowsで表現できないPOSIX実行権限の既存試験。`regression.log` |
| 新しい重点試験 | 上の回帰に含む3件で、capture/verify各source一回とscheduler各pass一回、pass間のmanifest変更時にartifact/manifest/ledgerを公開しないこと、aliasを介した元pin変更とapply前/検証後の版変更拒否を確認。別serviceからのlive owner、owner欠落、残存guard、closingの保留、戻り値cloneと元成果保持も確認 |
| client/server型検査・build | 双方actual exit0。client assetsは`index-DHYLeU02.css` / `index-BixhZWBx.js`で、今回UI/assetの変更はない。`typecheck-final.log` / `build.log` |

初回重点は選択3成功・未選択49・失敗/取消0、actual exit0、15141.1744ms (`focused-initial.log`)。これは初期pinのalias補強前で、上の回帰へ加算しない。確定証拠はrepo外の`.qa-temp/integration-fresh-proof-20261010/`へ保存する。

fresh pair補強後・公開排他/容量補強前の単独indexed Task縦断は**選択1成功、未選択3、失敗/取消0、actual exit0、238148.2644ms** (`registered-final.log`)。preview/startから初回Reviewまで80335ms・scheduler read87回の診断を得た。同じ前回単独試験438017.4366msより全体の観測時間は約46%短いが、一回のfixture観測であり、実providerの性能や原因の分離を実証しない。元署名scheduler、owner/5 Master、Task2件、実Git統合、静的Review復元・受入/取消/通知は維持し、制限時間は変更していない。

### 公開排他・容量補強後の検証

追加重点は**選択4成功、未選択18、失敗/取消0、actual exit0、59650.241ms** (`capacity-publication-focused.log`)。元Taskの受入取消が署名result・Review公開まで待つこと、合法な51ファイルの元成果2件をclaim前に拒否すること、command JSONによる100KB超過でfailedと成果保持、実UTF-8 rendererの100000/100001 bytes境界、indexed native下の別root再入を確認した。

公開排他・容量補強後、native→decision補強前の関連10ファイルは**68成功/1失敗/skip1、取消0、actual exit1、802070.7505ms** (`publication-regression.log`)。終了済み祖先scope・独立枝の排他を含む。唯一の失敗は既存foreign-root fixtureが起動中TaskサービスのReview authorityを差し替えようとしたための正当な拒否であり、別のindexed Task participantを開いて一回だけ接続するfixtureへ直した。本番authorityの不変条件は維持する。この集合を全件成功へ読み替えず、最終native/停止の重点再確認へ分ける。client/server型検査・buildはactual exit0 (`typecheck-publication-final.log` / `build-publication-final.log`)。

最終native→decisionの競合、修正したforeign-root拒否、通常停止・再開、登録済みTask縦断は**選択5成功、未選択10、失敗/取消0、actual exit0、426445.0473ms** (`native-decision-final.log`)。3ファイルを直列実行した重点集合である。native競合はproductionのprivate `withDecision`と停止相当callbackで、公開側native保持中に競合側がdecision lockを作らず、元ticketでschedulerを読み、両操作が完了することを確認した。公開`stop()`全体をnative競合で試した証拠ではなく、周辺のHTTP/停止/再開仕様はlegacyの実経路で確認している。

その集合内の登録済みindexed Taskケースは267589.3495ms、preview/startから初回Reviewまで**95406ms・scheduler read78回**だった。元owner/5 Master、Task2件、実Git統合、静的Review復元、受入/取消/通知、元scheduler headとcheckoutの保持を確認し、モデル呼出しは元fixture Sol2件だけである。fresh pair段階の単独観測と実行集合が異なるため、約95秒の待機を性能合格や実providerの速度へ換算しない。R6の改善項目へ保持する。最終型検査・buildは双方actual exit0 (`typecheck-decision-final.log` / `build-decision-final.log`)。実行中の対象runtime/test 19ファイルのSHAは最終照合で不変、HEADとVault specの基準hashを保持し、差分検査も成功した。

独立read-only再レビューで今回の限定diffに未解決Medium以上なし。scheduler確定からresult/Review登録までのディスク障害注入、旧成果専用fixture、巨大ls-filesの容量用表示は追加していない。現存result欠落・不整合は`needs_reconciliation`へ保持する。先行58件、重点4件、途中68成功/1失敗の集合を最終5件へ合算せず、開始した試験childはactual closeまで確認した。

### 残る範囲

- 旧owner/Job receiptの明示移行、owner欠落の照合と元成果の明示採用、残存lockの復旧UI。未知の実行を再送せず照合するR1はまだ完了していない。
- 通常起動の元authority/V2 participant、モデル設定画面、自然なmodel correction、強制tool境界、backup、R7の実repo継続利用・実スマホ・利用者受入。
- fixtureの呼出し回数や単独実測を、実providerの性能・全sourceの同時snapshot・非参加processのABA耐性・電源断耐久性へ換算しない。

## 前回記録: 2026-10-10 indexed schedulerの元intentからのhost修復

R1の次の限定単位として、元の`RuntimeJournalInventory.schedulerJournal()`を登録した`FileScheduler.repairJournalPrefix()`を追加した。通常readを修復へ変えず、trusted hostが明示した場合だけ動く。元署名key・登録・SQLite DBを失った場合は新規authorityを作らない。HTTP・復旧UI・通常起動への配線は未実装で、Review/Task publisherからの自動呼出しもまだ追加していない。

復元できるのは、**現在のglobal signed headそのものがscheduler追記intentであり、物理bytesがそのsigned predecessor以上の正確なprefix**である場合。全turn artifactが一致し、missingがscheduler一件だけであることを要求する。後続turnが一度でも登録された場合、その時点で元schedulerは完全だった証拠になるため、後から短くしたschedulerをその古いintentで復元しない。初回追記だけは、署名済みbaselineが空・不在であると証明してCREATE_NEWで作成できる。以前存在したファイルの消失、baselineの欠落、古い追記までの欠落、未知/余分/変更bytes、hardlink、SQLite sidecar、既存の空/不明lock、別の未公開turnは保留する。

専用Python helper一件が元root guard、create-only scheduler leaf lock、元SQLite read transaction、DB/key/登録/存在するbootstrap marker、parent、schedulerのnative handleを検証終了まで保持する。既存schedulerはread/writeかつshare READのみで開き、変更・削除を拒否する。正確なnative ID、現在のprefix、元head/hashを照合し、DBから導いた全bytesを最大64MBのbinary frameでNodeへ渡す。ヘッダと最終結果は各32KB以内で、既存の8MB JSON結果上限へbase64で押し込まない。native helperへprovider/control-plane秘密を渡さず、必要なsystem環境だけを渡す。

Node側は現在登録されたFileSchedulerの通常reducerとV2採用/候補放棄proof callbackを全eventで再生する。正確なhead/hash/長さをACKした後だけ、helperが自分でSQLiteから導いた不足bytesを同じhandleへpositional appendし、FlushFileBuffers・全bytes再読・通常inventory auditを完了する。SQLite行・署名head・モデル割当を変更せず、モデル/固定コマンド/dispatch/pumpを追加実行しない。invalid proofはACK前にstdinを閉じ、helperのactual closeを待ってroot guardを解放する。成功後のACK喪失には、同じ元headのclean semantic no-opで再照合する。

### この単位の検証

| 対象 | 確定結果と範囲 |
|---|---|
| native修復の最終重点確認 | **選択4成功、未選択26、失敗/取消0、actual exit0、40042.1857ms**。初回の不在baselineと検証中に現れた別leafの上書き拒否、実helperの途中append終了と全write後のACK喪失、検証中のscheduler/parent/DB/key/登録の交換拒否、後続global turn後の巻き戻り・署名改変・sidecar・hardlink拒否。`native-focused-final.log` |
| binary transport | **3/3成功、失敗/取消/skip0、actual exit0、2652.7784ms**。8MB超のbinary転送、semantic拒否とsource変更、source digest/最終head不一致。これはtransport fixtureであり、64MBのnative復元を実証した記録ではない。`transport.log` |
| 統合状態の読取競合と既存経路 | **3/3成功、失敗/取消/skip0、actual exit0、254046.0136ms**。実Review登録中に一件のsnapshotだけを遅延させ、登録完了後にready_for_review/live:falseを返すことを確認。既存HTTP、queued停止/再開、実Gitの専用worktree、signed Review/受入/取消/baseline、別serverからの停止を保持。モデルと人間操作はfixture。`integration-snapshot.log` |
| 修正後の登録済みTask統合の単独再確認 | **選択1成功、未選択3、失敗/取消0、actual exit0、438017.4366ms**。元署名schedulerを共有するTask2件とowner/5 Master、統合実行、統合Reviewの再起動復元、統合と元Taskの受入/取消、元会話通知、元checkoutと署名headの保持を確認。元モデル実行2件だけで追加モデル0。制限時間は変更していない。`registered-task-snapshot-final.log` |
| client/server型検査・build | 統合状態の修正後、双方actual exit0。client assetsは`index-DHYLeU02.css` / `index-BixhZWBx.js`。今回UI/assetの変更はない。`typecheck-final.log` / `build-final.log` |

関連6ファイル回帰は**68成功/3失敗、取消/skip0、actual exit1、441788.3865ms** (`regression-final.log`)。2失敗はhelperを直接呼ぶ試験の例外tracebackが実際の拒否理由を切り落とした点と、sidecar拒否理由regexの不一致だった。試験側の例外処理とregexを修正した。もう1失敗は既存の統合snapshotが長いindexed read前のlive値を返し、実処理が終わっても待機条件を満たさなかった点で、下記の状態再読へ修正した。この集合を全件成功として記録せず、訂正した重点試験を上表に分ける。

初回native関連29件は25成功/4失敗、取消/skip0、actual exit1、354772.4898ms。2件は試験が存在しない`state.capacity`/`state.config`を参照し、2件は実際に先行した拒否理由と試験regexが違っていた。通常の`maxConcurrent`/`roleLimits`と正確な拒否理由へ修正した。この失敗集合を合格数へ換算しない。証拠はrepo外の`.qa-temp/runtime-scheduler-prefix-repair-20261010/`に保存する。

独立read-only監査では追加High/Mediumなし。後続turn公開後にschedulerだけが短くなるケースと、検証中に初回scheduler leafが現れるケースを追加し、前者はglobal head fence、後者は上書き拒否を確認する。監査担当の編集・重複試験はない。

### 回帰で判明した既存の統合状態の修正

`LocalIntegrationExecutionService.snapshot()`は、scheduler/result/Reviewの読取前に保存したlive値と、読取後の状態を組み合わせていた。元の登録済みTask統合試験を単独で再現し、元Task2件と統合の実行・固定検証・Review登録が終わった後でもready_for_review/live:trueが返ることを確認した。修正前の単独再現は0成功/1失敗・未選択3、actual exit1、325345.3503ms (`registered-task-recheck.log`)。

現在はpending値とactive object identityを全読取後に照合し、変化した場合は最大3回読み直す。続けて変化する場合は操作不可のneeds_reconciliationを返す。dispatchや検証を再送せず、制限時間も変更しない。独立read-only再レビューでは追加の操作許可・終了判定の問題なし。完全なidle→実行→idleのABAを全て検出する単調generationは別の検討範囲で、操作時の再照合は維持する。

### 残る範囲

- native復元はWindows用で、通常起動・認証HTTP/Material 3 Expressive復旧UI・Review/Task修復との一巡は未接続。残存owner/lease/旧空lockの証明と回復も別の工程である。
- このscheduler修復のdurable floorは元intentのsigned predecessorである。修復途中の進捗watermarkを新規保存しないため、別の操作でそのfloorまで戻った場合も、同じ元intentの決定的bytesを再追加できる。Review/Taskの別署名repair planの観測済みfloorと同じ契約ではない。
- helper内ではnative排他を保持するが、解放後の非参加processによるABAとdirectory entryの電源断耐久性は未実証。元モデル/provider・human authorityはfixture。実provider/スマホ/利用者受入、R2〜R7の常用条件はまだ残る。
- 統合Review登録は、sourceのreadState/readManifest/current-checkが入れ子で同じindexed schedulerを繰り返し読む。単独再現で登録だけに約65秒を要した。署名照合を省略せず重複読取を減らす性能改善は次の範囲で、snapshotの修正を性能改善の完了へ換算しない。

性能改善の次案は、既存source gate内でstateとmanifestの対応を一回のfresh proofとして読み、同じpassだけで利用する`readCurrent()`である。capture・apply直前・verification後のpublish直前と、Reviewのcapture/verify別passの再照合は維持し、公開cacheを作らない。これはread-only監査による案で、実装・性能測定済みではない。code Taskの現行integrationSourceはowner終了を直接再読していないため、owner/job終了の強化は歴史的V1成果の互換性を確認する別gateとして扱い、性能変更で元からowner保証があったと主張しない。

HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`とVault `phase2-spec.md` SHA256 `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再読し不変。開始時87件のdirty entryは94件で、既存変更を保持した。今回追加/変更したsource、試験、4文書の境界を確認し、tracked diffと新規3ファイルのwhitespace診断0。commit/push、認証・MCP・global設定・Vaultの変更なし。確定結果は同じQA directoryの`execution-summary.json`にも保存する。

## 前回記録: 2026-10-10 Review/Task途中末尾の署名付きhost修復

R1の限定した保存復旧を実装した。新しい`versionedTaskRevisionPublisher.repair(revision)`は元runner/Task/Review authorityとresult-source gateに入り、決定的signed commit・準備済みartifact・候補・別human採用を再読する。client/modelからpath、bytes、command、profile、receiptを受ける操作にはしていない。通常起動/HTTP/復旧UIへの公開は次の範囲で、既存`recover()`と通常台帳readは途中末尾を引き続き拒否する。

Review/Task両方のcreate-only leaf lockを保持してから、元Taskのschema/reducer・署名済みsource hashと予定したevent、Reviewの署名済みcandidate prefixと残るrevise/verifyを分類する。どちらかが未知bytesならintentを署名する前に保留する。Taskが公開済みなら、そのcommitを後の部分末尾の修復へ流用しない。Reviewの不足行を直した後、通常revision readerで公開を証明し、Taskの完全prefixと予定eventを通常のsigned proof replayへ通してから不足bytesを追記する。Task完了後は通常scheduler復元、現行登録・元会話通知・共有枠wakeへ戻す。モデル/固定検証を再実行せず、成果の受入を新しく作らない。

`expectedJournalAppend.ts`はeventを決めないstorage primitiveである。独立immutable repair planを別の`publication-repair`署名へ結び、commit/targetKindごとの決定的IDから再読してからtargetを開く。planは固定path、event keys、base/observed/finalの長さとhash、正確なfile/parent ID、追加する全bytesを保持する。保存時より短いファイル、source変更、inode/parent変更、hardlink/symlink、未知の追加bytesは保留。再試行で既知の不足分が増えた場合だけ、その末尾からpositional write・fsyncし、最終bytes/hashと通常semantic replayを確認する。切詰め・既存行の書換え・改行の注入・既存lockの解除はしない。新たに取得したlockも自身のinodeを確認して解放する。

NTFSのfile IDは安全整数を超えるため、target/parent/lockとrepair planの保存・未署名読取・署名付き再読に使うhelperを`bigint:true`へ揃え、nanosecond stampで照合する。IDは正規化したdecimal stringで保存し、`negi-expected-journal-append/2`に分けた。数値IDの試作`/1`は今回の使い捨てfixtureだけで、本機能は未公開・production未登録・HTTP/UI未接続である。既存の外部in-flight intentを移行済みという意味ではない。未知/旧schemaを推測して署名し直さず保留する。参照付きartifactとReview/pending reservationの読取も、上限内の確認済みサイズ+1までのbounded readにして、hashだけで同じ内容の別fileを同一物と扱わない。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| 最終関連8ファイル回帰 | **122/122成功、失敗/取消/skip0、actual exit0、380475.8895ms**。`expectedJournalAppend`、V2 runner/ledger、旧Task、Review chain/service、Task receipts、V2 scheduler。元機能の回帰、署名付きpartial repair/ACK喪失/同時再試行/2世代proof replay、未知末尾/既存lock/同inode rollback/正確なNTFS ID、既存10MB preview枠を確認。`regression-final.log` |
| storageとexact file IDの重点試験 | **15/15成功、失敗/取消/skip0、actual exit0、866.3428ms**。先頭/UTF-8途中/最終byte、intent ACK喪失、行をまたぐ部分進行、最終ACK喪失、未知/余分/変更済みbytes、同inodeの切詰め、inode/hardlink/symlink、既存lock、domain照合後の交換、両leaf lock、数値へ丸めると同値になる別のNTFS IDをinjectしたartifact/Review読取拒否。`identity.log` |
| targetのBigInt補強後の修復重点試験 | 選択12成功、未選択41、失敗/取消0、actual exit0、120033.5368ms。署名前の停止からunsigned planを再利用、Review/Task intent ACK喪失、plan hash改変拒否、同時再試行、未知末尾/既存両lock、Task完了後のlater tail保留、2世代の歴史的proof replay、元profile保持、追加model/checkなし。これは最後のhelper補強前の記録で、最終回帰へ加算しない。`final-repair.log` |
| client/server型検査・build | 最終helper/既存10MB preview bound補強後、双方actual exit0。client assetsは`index-DHYLeU02.css` / `index-BixhZWBx.js`。`typecheck-final.log` / `build-final.log` |

証拠はrepo外の`.qa-temp/revision-tail-repair-20261010/`に保存する。初回storageは6成功/1失敗、actual exit1、3537.3428ms。1行目が既に完全なのに2行を追加するplanを試験が要求した誤りを修正し、1行の末尾cutと元intentによる行跨ぎ進行を別々に確認した。最初の型検査はnumeric/bigint stat型とfinal callback unionでexit1、その後修正した。補強前8ファイル回帰は117成功/4失敗、取消/skip0、actual exit1、438277.3867ms。4失敗は新修復のNTFS ID安全整数拒否で、journal write前に保留された。この集合を合格として数えない。次の122件集合は93成功/29失敗、取消/skip0、actual exit1、93785.8282ms (`regression-bound-failure.log`)。共有Review readerの上限を2MBへ縮めたため、既存Git previewが指定する10MB枠を拒否していた。10MBを維持し、確認済みサイズ+1のbounded bufferへ修正した。元V2 runnerとNumber collisionの選択2件・未選択50はactual exit0、4017.099ms (`preview-bound.log`)。これも最終回帰へ加算しない。

独立read-only監査は、署名時点より短くなった同inodeを受理していた点を指摘し、現在長さと実際の観測済みprefix hashの単調性へ補強した。NTFS問題後はtargetだけでなく直接のintent保存/読取helperにも通常数値のID比較が残っていた点を指摘し、上記のexact IDへ補強した。schema /2と直接helper、collision試験の再レビューで追加Medium/Highなし。監査側の編集・重複試験はない。

実Git・署名・固定コマンド・Windows Job・台帳は実処理で、元model/provider・human判断と中断位置はfixture/fault injectionである。プロセス強制終了・電源断・実provider・実スマホ/利用者受入を証明しない。HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`とVault `phase2-spec.md` SHA256 `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再読し不変。既存dirty/auth/MCP/global設定を保持し、commit/pushなし。今回UI/assetの変更はない。

### 残る解禁条件と次の実装

- R1の既存/残存writer lockは保留する。元のowner/process-start/lease/operationを証明できるnative recoveryへ結ぶ必要があり、空lock、PIDだけ、timeoutだけから解除しない。既存native recovery helperのmaster/setup/vault/configuration境界をTask/Reviewへ無条件に広げない。
- indexed schedulerは元SQLite append-intent/inventoryとnative storage authorityに従う専用materializerが必要。本関数はscheduler bytesを独自修復しない。Review/Task修復後にschedulerが保留なら公開完了を返さない。
- 協調writerは両leaf/source gateで排他するが、非協調processのlstat/open/writeやlock解除間のABAにはnative handleの排他が必要。directory entryの電源断耐久性も未実証。
- 通常起動の元authority/版gate、認証採用と復旧HTTP/M3、model correction、モデル割当画面、強制ツール境界、backup、R7の実repo継続利用・実スマホと利用者受入は残る。R1全体やCodex常用代替の完成とは扱わない。

## 2026-10-10追加: 修正候補の署名付き放棄と認証API・M3画面

R1の未採用候補の明示放棄を実装した。`versionedTaskRevisionAbandonment.ts`で、元のsigned validation-result・candidate・確認済み必須role/Job終了に、決定的human revision-abandonとserver abandonを結ぶ。理由はtrim後1〜2000文字、同じ候補の再試行は同じ理由へ固定する。human-only保存も候補採用を保留し、metadata再試行でserver署名とscheduler終了を完了する。採用準備済みの候補も放棄後はpublishできず、同じ候補のsigned commitが先に成立していれば放棄を拒否する。別候補が同じ修正版に採用された後も、放棄した旧候補の履歴を照合できる。

`versionedTaskRevisionPublisher.abandon`は元runner authorityとReview source gateで候補・判断を固定し、human署名直前・直後・server署名後とscheduler append時に再照合する。現在checkout/feedbackが変わった候補も、静的署名と終了、元parent/child/work/claimを確認してcleanupできる。Task/Review/元成果・検証・受入を更新せず、専用`abandon_revision_candidate`で対象childだけをcancelledへ移す。passed候補を検証失敗として扱わず、costはunknownのまま保持する。FileSchedulerはappendと全履歴再生で専用verifierを必須にし、署名欠損・別path/key/work/claim・未確認owner・queued/failed・同候補commitを拒否する。ACK喪失は実際の同一appendを再読して確認し、process終了をtimeoutから推測しない。gate外callbackは容量wakeだけで、成果通知/受入やmodel turnを作らない。

通常Task facadeに`localRevisionActions: candidate_abandonment/1`の明示host opt-inを追加した。候補一覧は署名を再読し、採用済みとcommit後未settleを放棄可能として表示しない。最大100候補・1page20件、継続pageはcatalog membership hashを照合する。状態は確認時点のもので、全pageの同時snapshotではない。GETは候補directoryを作らない。認証cookieとsame-origin POST、厳密なbody/query、元config hash、小文字opaque候補UUIDと理由だけを受ける。proof参照、file path、work/claim、model、commandをclientに指定させず、一覧と放棄応答も公開DTOに射影する。通常起動の元authority/V2登録は残っており、この新操作もdefault hold。終了中serviceは新しい放棄を拒否し、進行中の処理はcloseが待つ。

Task画面へMaterial 3 Expressiveの候補確認・理由・明示checkbox・放棄・状態再読込を追加した。通信応答喪失時は自動POSTをせず、入力した同じ理由を保持して候補を再確認する。署名済み理由が返った場合はその理由を使う。Task切替の世代/run/configが異なる遅延GET/POST応答を無視する。通常Task pollingは確認formを再構成しない。PCは一覧と詳細、スマホは作業pickerと一件詳細を使い、候補カードもスマホ専用の上下配置にした。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| V2 runner/service・Review・生成Task画面・V2 scheduler・旧/V2 owner・receipt・旧Task service/resultsの回帰 | **184/184成功、失敗/取消/skip0、actual exit0、769466.8382ms**。元基盤、stale候補の放棄/枠解放と次候補採用、human-only/server-only/append ACK喪失のmetadata復元、採用とのsource gate競合、commit先行拒否、署名改ざん・異path/key/claimとmissing verifierのappend/履歴拒否、queued/failed/未確認終了拒否、facade/API/既存通知保持を含む。ログ`.qa-temp/revision-abandonment-20261010/regression.log` |
| 最後のHTTP/画面/終了時補強 | 選択6成功、未選択35、失敗/取消0、actual exit0、45714.7543ms。default host保留、署名候補のopaqueID解決、認証/異origin/追加body/query/foreign候補/元config不一致拒否、日本語2000文字、応答参照の非公開、同じ判断のHTTP再試行/再起動、Task/Review bytesと既存通知の保持、close後の拒否、明示確認/ACK喪失の自動再送なしとTask切替の遅延一覧拒否。ログ`final-http-ui.log`。最終回帰へ加算しない |
| client/server型検査・build | actual exit0。client assetsは`index-DHYLeU02.css`/`index-BixhZWBx.js`。今回のUIはserver生成HTMLで、Vite asset名の不変を画面未変更の根拠にしない |
| 実ブラウザー | 隔離fixture `http://127.0.0.1:63298/tasks?run=…`、既存Microsoft Edgeを同梱Playwrightで操作。1440×1000、320×780、375×812、light/dark。title/URL/非空/overlayなし/console error・warning0、候補確認→理由+checkbox→放棄→放棄済み→再読込を確認。POST1回、元Task/Review bytes不変、追加model0（元fixture launch1）、元fixture check1、実revision固定検証1、worker/global枠0。document/body幅は各viewportと一致し横overflow0。最終`browser-results.json`、`desktop-candidate.png`、`phone320-candidate.png`、`phone375-dark-abandoned.png`は同じ外側QA directory |

初回core重点試験は5成功/1失敗・未選択54、actual exit1、106958.3851ms。署名改ざんは拒否されたが、試験regexが実際の`signature is invalid`に合わず修正した。次の集合は6成功/1失敗・未選択89、actual exit1、177059.6929ms。通知購読APIがvoidを返すのに、試験が解除関数として呼んだ誤りを修正した。この2回を合格として数えない。補強前HTTP/UIの選択6成功・未選択35、actual exit0、29156.6836msも最後の集合へ加算しない。

Browser plugin not availableのため同梱Playwrightを使用した。最初はWindowsAppsのrealpathアクセスが拒否され、`--preserve-symlinks`で解決した。次に既定headless browserが未配置だったため、確認済み既存Edge実体を指定した。依存/browserの追加installは行っていない。初回の操作・横overflow確認は通ったが、スクリーンショットでは320pxの候補本文が細い列になっていた。これを合格表示として残さず、840px以下の専用gridへ修正し、本文幅216px/271pxと放棄buttonの表示・操作を再確認した。初回画像とJSONは`phone320-before-fix.png`/`browser-results-before-fix.json`へ保持した。iconはQA fixtureで補い、通常配信assetの受入へ転用しない。

独立read-only監査は、採用済み候補の操作可否、公開DTO、GETのdirectory作成、POST query厳密化を指摘し、上記方式へ修正した。新API・service shutdown・UIの世代/二重操作/応答喪失を再監査し、今回のhost範囲にHigh/Medium追加なし。監査側の編集・重複試験なし。2つのQA serverは検証後に停止し、port閉鎖を確認した。SIGINTによるhelper停止のactual exit1をunit/QA test failureやprocess終了の署名証拠へ換算しない。

実Git・暗号署名・固定コマンド・Windows Job・台帳は実処理で、元model/providerとhuman操作はfixture、途中保存点はfault injection。実process kill/power loss、通常起動の実provider、実スマホ/keyboard/safe-areaと利用者受入を証明しない。HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`、実Vault `phase2-spec.md` SHA256 `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再読し不変。既存dirty作業/auth/MCP/global設定を保持、commit/pushなし。

### 残る解禁条件と次の実装

- R1のReview/Task/scheduler部分台帳行・残存writer lockを、予定したsigned appendだけに照合して明示修復する。未知bytesは保留する。任意のkill/power lossとdirectory fsync耐久性は未実証。
- R2の元config/Task authority/Review authority/readerを同じ通常起動へ配線し、V2参加者と契約確認・採用HTTP/M3、登録/通知callback、Knowledge authority・全writer版gate/compiler更新gateを閉じる。
- R3のモデル設定UI/明示resident rotation、R4のモデル修正開始/clean overlay/dispatch・自然文差戻し、R5の強制tool/並列統合を実providerで確認する。
- backup/restore、性能、実スマホ・利用者受入、2repo以上・5作業日以上・10実Task以上の常用判定。今回の候補放棄はR1の一部で、Codex代替の常用合格は未達。全体ゴールはACTIVE。

## 2026-10-10前回の記録: 検証済み修正候補の人間採用・公開と台帳復元

`versionedTaskRevisionCandidate.ts`へ、現在のTask/Review台帳・scheduler・checkoutを読まない候補の署名readerを分離した。元Task/config/binding、request/start/resultの決定的ID・時刻、実child/work/claim、累積Git結果、保存済みReview prefixと全訂正の署名、実固定検証、専用ownerの必須verification role・終了・Job終了、候補previewを再認証する。validatorと採用版readerが同じreaderを使う。Task eventの採用検証は、その直前の実Task prefix hashも候補の固定値へ照合する。Reviewの元protected keyをread-only facadeで共有し、別の無保護keyとして開き直さない。

`versionedTaskRevisionPublisher.ts`へtrusted host用の`prepare`/`publish`/`recover`を追加した。新producerは`negi-task-revision-payload/3`のみを作り、署名済みvalidation-result receiptを新payloadへ結ぶ。旧payload/2のfixture/historical reader互換は維持する。採用準備IDごとの`revision-adoptions/<UUID>/`へ、元候補のresult/prefix bytes、厳密なwhitelistから作る固定検証、preview、payloadを不変保存し、prepared receiptを署名する。準備は人間の判断ではない。publisherはhuman receiptを生成せず、別authorityの`revision-adopt`が元artifact SHA・元Task verification receipt・case/run・正確なpayloadRefを署名している場合だけ採用を公開する。採用は新版の内容の受入とは別で、TaskのacceptedByはnullのまま。

初回prepareとcommit直前は元runner authorityとReview source gate内でTask/Review/全訂正/checkout・親verified evidence・実行中の子claimを照合する。元profile/account/permission/resources/shared capacityを維持し、現在のregistryや既定モデルを再解決しない。server adoption→journal→verification→run/config/binding/版で一意なsigned commitを保存する。静的`readCommitted`は現在の台帳が未公開でも署名・human adoption・prepared/candidate・canonical bytesを検証し、通常の`read`は追加でReviewの公開済みイベントを照合する。これによりcommit検証とmetadata replayの循環依存を解いた。

公開はReview revise→verify→Task reverify→親scheduler revalidate→子verified settlementの順に行う。保存済みprefixの後に予定したイベントだけがある状態を再生し、別の訂正が追加された未公開状態を勝手に採用済みへ変えない。Task/schedulerの既存イベントは元署名の時刻・key・actionへ照合する。commit後はcheckoutが後から変わっていても台帳だけを復元し、モデル・固定チェックを再実行しない。新しい受入時のcurrentCheckは現在差分の不一致を保留する。過去版の復元で現行Reviewを古い版へ再登録しない。

保存は決定的`.pending`予約ファイルをsyncしてから上書きなしでlink公開する。中断された正確な短いprefixだけを再作成でき、final/pendingが同一inode・nlink2・期待bytesの場合だけpendingを除去して通常readerで再読する。型・realpath・inode・stat・bytesはopen前後に照合し、未知bytes/別inode/不明なlink数は保留する。既存readerのnlink1条件を緩めない。payload/journal/preparedは32KB、previewは100KB、result/prefix/evidenceは200KB以内をproducer側で公開前に強制する。

台帳復元後、source gate外のtrusted callbackは通常Task serviceの`publishResultRevision(runId, verificationRef)`へ接続できる。このAPIは現在版/evidenceを元authorityで読み、current Review登録→元会話のresult通知を行い、登録/通知失敗時も解放済み共有枠のwakeを行う。通知失敗はcommitを巻き戻さず、同じ復元要求でcatch-upする。HTTP/model writerへは公開していない。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| V2 runner/service・Review・生成Task画面・V2 scheduler・旧/V2 owner・receiptの最終回帰 | **129/129成功、失敗/取消/skip0、actual exit0、408846.3979ms**。実固定検証→prepared→別human署名→commit→Review/Task/親revalidate/子settlement、2世代履歴、再試行でmodel1回/各固定check1回、commit後のcheckout変更と受入拒否、未知feedback保留、採用前drift拒否、partial scheduler catch-up、current registration/notification callback失敗と枠wakeを含む。ログは外側workspaceの`.qa-temp/revision-publication-20261009/regression-final.log` |
| 採用経路の先行確認 | 選択6成功、未選択30、失敗/取消0、actual exit0、88158.1451ms。hardlink/サイズ/通知APIの補強前の集合で、最終集合へ加算しない。ログ`adoption-final.log` |
| 監査修正の先行確認 | 選択3成功、未選択68、失敗/取消0、actual exit0、56366.2075ms。partial pending/2-link復元とcommit→台帳復元、2世代、Review登録失敗/通知ACK故障/復元のsource facts・成果SHAとcapacity wake。ログ`repair-focused.log`。最後の同一機能の小補強を含む最終集合へ加算しない |

初回focusedは10成功/1失敗、未選択24、actual exit1、110933.5412ms。新しい試験側が既存の`reviews.accept(id, sha, requestId)`へobjectを渡した呼出不一致を修正した。metadata復元までは通っていたが、この初回をcheckout freshness確認の成功として扱わず、修正後の集合で実currentCheckによる受入拒否を確認した。

最終client/server型検査、build、差分検査、新規sourceの空白検査はactual exit0。client assetsは`index-DHYLeU02.css`/`index-BixhZWBx.js`で、今回UIを変更していない。独立read-only監査がhardlink公開後のnlink2取り残し、producer/readerサイズ差、登録callbackだけでは通知されない欠落、登録故障時のcapacity wake漏れを検出し、上記方式と専用service APIへ修正した。再監査で今回のhost範囲に追加High/Mediumなし、production残gateは次節に保持する。監査側の編集・重複試験なし。基準HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`、実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`は不変。

実Git・暗号署名・固定コマンドとWindows Job・台帳は実処理、元model/providerとhuman操作はfixture、途中停止点はfault injectionである。新service APIの通知失敗試験はcallbackとcurrent source facts/SHAを照合する。既存通常通知の回帰成功を、新publisherのproduction配線や実会話への実provider縦断証拠へ転用しない。実process kill/power lossや実利用者受入の証拠とは扱わない。全試験processのactual exitを確認した。

### 残る解禁条件

- productionの元authority・participant登録、認証済みhuman採用HTTPとMaterial 3 Expressive操作画面、通常Task通知callbackの実host配線。
- commit後のReview/Task/scheduler JSON台帳の部分行・残存writer lockはfail closed。任意の実process kill/power lossからの自動復旧やdirectory fsyncの耐久性は未実証。予定したsigned appendに限定する修復と照合UIが必要。
- 未採用・sourceが変わった候補のrunning childは保存し続ける。署名済みの明示放棄/照合から、その子だけをterminalにする経路が必要。枠を黙って解放しない。
- モデルによる修正開始/dispatch/clean overlay、自然文差戻しの一巡、実provider、実スマホと利用者受入、backup/restore、性能、2 repo・5作業日・10実Taskの常用判定。

今回の変更を「Codex代替として常用可能」や全Phaseの完成へ換算しない。基準HEAD・Vault正本・既存設定を保持し、commit/pushなし。全体ゴールはACTIVE。

## 2026-10-09追加: V2ローカル修正候補の実固定検証と署名済み完了の復元

`versionedTaskRevisionValidation.ts`へtrusted host用の検証候補producerを追加した。元の署名済みTask登録・契約・計画・モデル固定版をrunnerのauthorityで認証し、Review source gate内でTask/Review台帳prefix、対象SHA、全未解決訂正、現在checkoutの累積Git結果を固定する。契約のscope/base外、既存成果と同じ差分、人間指摘の署名欠損・読めない指摘、新しい要件、ignored filesは実行前に保留する。agent noteは従来どおり署名済み品質判断とせず、採用前の保留材料に限定する。現在の既定モデルを解決し直さない。

採用された修正版番号と再検証回数を分離した。子workは`<run>:local-revision-<版>-check-<回数>`とし、元workのprofile/account/permission/resourcesを完全に継承し、同じworker枠でatomic claimする。専用`negi-task-revision-owner/1`は元Task digest/binding、実child/claim、署名済みrequestへ束縛し、verification roleだけを認める。架空のmodel attempt/intentは作らない。設定済み固定コマンドと`git diff --check`をWindows Job配下で実行し、元契約の時間上限と要求のabortを渡す。Windows以外の実行は拒否する。

全固定コマンドの終了確認・owner完了/guard解放・Job内process終了を確認し、同じTask/Review/全訂正/checkoutを再照合してから、検証JSON・累積Git結果・レビュー候補を不変保存する。request/start/resultは専用HMAC domainのreceiptと決定的phase IDで保存・再発見し、同じIDの異なる証拠を拒否する。失敗した検証だけをfailedへsettleし、別の明示要求で同じ次版を再検証できる。成功した候補は**人間の版採用前**であり、child leaseはrunningのまま保持する。Task revision、Review受入、通知をこのproducerから発生させない。

再送では署名済み完了をwriter lock取得前に読み、完成済み候補を返す。署名後にsettlement/lock解除が失われた失敗結果は台帳だけを冪等復元し、stale lockを消さない。完了観測の一時失敗でも決定的resultを再認証してからunknownを判断する。署名済みstartがある未完了要求や不明なowner/evidenceは再実行せず照合保留にする。queued再開はstart/owner/evidenceがないと証明でき、元のsource/resultが一致する場合だけ認める。

回帰中に既存Reviewの競合/待機タイムアウトを検出したため、V2の状態読取が同じReview登録を毎回再公開する処理も修正した。毎回のTask/manifest/evidence/scheduler/owner認証後に、同じReview service・全case項目/正規化path・同じcurrentCheck/presentation関数・進行中登録なしを照合し、一致時だけ登録mutationを省く。Review state読取と署名決定のcatch-upは毎回行い、acceptは従来のcurrentCheckで最新Task/Git/ownerを照合する。変更版・callback差替え・再起動は完全再登録へ戻す。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| V2 runner/service・Review・生成Task画面・V2 scheduler・旧/V2 owner・receiptの最終回帰 | 122/122成功、失敗/取消/skip0、actual exit0、272618.3694ms。実固定コマンドとJob終了、元成果/owner/モデル1回の保持、失敗後の別check、queued容量待ち、完了署名後の観測失敗/残存lock/失敗settlement復元、完了欠損の再実行保留、scope/新要件拒否、検証中の新訂正保留、登録再利用とcallback復元/改変成果の受入拒否を含む。ログは外側workspaceの`.qa-temp/revision-validation-20261009/regression-final.log` |
| 新しい検証経路の先行確認 | 9成功、未選択49、失敗/取消0、actual exit0、36697.2058ms。新規8件と既存factoryの拡張1件。ログ`focused-final.log`。後続の最終集合に含まれ、加算しない |
| 署名直後の観測応答失敗の追加確認 | 選択1成功、未選択29、失敗/取消0、actual exit0、6783.4521ms。署名済み完了を再認証しunknownへ移さず、stale lockを保持して元結果を返す。ログ`completion-recovery.log`。最終集合に含まれ、加算しない |
| Review登録修正の先行確認 | 選択5成功、未選択29、失敗/取消0、actual exit0、64789.8188ms。既存の2版復元・2経路のauthority競合・遅延読取と、新しい登録再利用/検証callback復元/dirty成果の受入拒否。ログ`review-source-focused.log`。最終集合に含まれ、加算しない |

初回の新規focused集合は6成功/2失敗、actual exit1、55504.7549ms。まだrevisionのない初期stateで、試験側がoptional `resultRevisions`へ直接`.length`を使った不一致を修正した。初回の全121回帰は118成功/3失敗、actual exit1、230486.865ms。既存の2版Review初期終了待ちとfacade/delegate authority競合で、10秒待機タイムアウトまたは受入source busyを検出した。無変更の該当3件は個別実行で成功（48045.0782ms）したが、同じReviewを状態読取のたびに再公開する処理を上記の正確な登録再利用へ修正し、最終集合で全件成功を確認した。常用時の性能改善量は測定していない。

最終client/server型検査、build、差分検査はactual exit0。client assetsは`index-DHYLeU02.css`/`index-BixhZWBx.js`。独立read-only監査で、署名済み完了後のstale lock/失敗child取り残しと完了観測失敗のMedium復旧不備を検出し、署名済みdiscover優先とmetadata-only settlementへ修正した。再監査とReview登録再利用の監査でHigh/Medium残件なし。監査側のコード変更・重複試験はない。監査後の低リスク補強として、進行中登録のcache missと明示的service identityも親が確認し、最終集合に含めた。基準HEADと実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`は不変。

**範囲と残件:** 固定検証はWindowsの実プロセス・Jobを使用する。元モデル実行と人間指摘はfixture、停止点は記録欠損/残存lock/応答失敗を注入した試験であり、実利用者や電源断の試験ではない。Job配下なのは設定済み検証コマンドと`git diff --check`で、trusted hostのGit metadata観測/captureはその外側。外部brokerを含む完全なOS隔離は主張しない。human `revision-adopt`を結ぶpayload/journal公開・全参加者catch-up、model correction dispatch/clean overlay、修正UI、production authoring/writer配線は未完了。成功候補のlease解放/取消は採用・復旧参加者へ次に接続する。実モデル・実スマホ・常用性能・backup/restore・2 repo/5作業日/10実Taskは残り、全Phase・全要件とゴールはACTIVE。commit/pushなし。

## 2026-10-09追加: V2修正版の現行表示・署名受入・再起動

署名済みrevision readerから、現行manifest/resultと初回からの全artifact履歴を導く処理を追加した。schemaは`negi-task-revision-review/2`として初回のモデル実行result receiptと区別する。Taskの表示と結果sourceに実際のrevision数・現行成果SHAを投影し、既存M3 Task画面の「修正版」表示へ渡す。固定した両roleのprofile/model/effort、契約・baselineを引き継ぐ。現行manifestは署名済みjournalから再構成し、初回の`review-manifest.json`を上書きしない。

Reviewのtrusted `registerPinnedRevision`は全artifact履歴、sameObjectiveの連続した関係、現行artifact/evidenceの参照とbytesを確認する。原本/中間版から現行caseへcatch-upし、case・current-check・presentation・Task側manifestを同じsource gate内で公開する。後の観測読取はgateを保持しない。受入/取消はReviewへ先にdurable保存し、既存listenerが進行中の読取終了後にもう一度現在を照合して、Task ledgerへ冪等反映する。Windowsのraw path表記は既存caseと同じrealpathへ照合する。

人間決定の再読はcacheに依存せず、Task event直前のrevision receiptからmanifestを導き、その版のartifact SHA・raw evidence path/hash・署名時刻/keyを照合する。accepted/revokedでの再起動と後日のcheckout編集でも、歴史的受入/取消を保持する。新しい受入には毎回、最新Task・同一現行manifest・署名鎖・検証済み累積Git結果と現在checkoutの一致を要求する。親schedulerの現行evidenceと元owner終了に加え、固定検証childのsettled状態・完全一致するwork/claim/evidenceを確認する。検証完了前、署名欠損や内容変更時には新しい受入を拒否する。Taskはauthority欠損を照合保留として表示し、verification/acceptedを確定表示しない。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| V2 service・Review・V2 runner・生成Task画面の最終回帰 | 84/84成功、失敗/取消/skip0、actual exit0、248278.732ms。1版/2版の現行Review、固定検証child完了待ち、署名authority欠損の受入拒否とTask保留、現行版数/成果SHA、後日編集後の受入保持、accepted/revoked再起動、元manifest不変・モデル1回、Windowsの同一ledger/root alias、遅延読取中の受入/取消と通知catch-upを含む。ログは外側workspaceの`.qa-temp/current-revision-20261009/regression-final.log` |
| 最終生成画面の再照合 | 3/3成功、失敗/取消/skip0、actual exit0、315.5555ms。VMでM3 Task生成scriptを実行し「修正版2」、固定profile、機械検証/要確認の優先表示を確認。上行と重複し、ブラウザー/実機の検証ではない。ログ`.qa-temp/current-revision-20261009/page-final.log` |

先行新規2件は40827.6196ms、source修正後の新2件＋旧競合3件は50001.8587msで成功した。最終集合に含まれるため加算しない。初回の全84回帰は83成功/1失敗、229376.1884ms、actual exit1。prepareReview全体のsource lockが遅延readState中の人間決定を妨げる不一致を検出し、登録/bindings/manifest公開だけへlock範囲を修正した。上表の最終集合で解消を確認した。

最終client/server型検査、build、差分検査はactual exit0。buildのclient assetsは`index-DHYLeU02.css`/`index-BixhZWBx.js`。独立read-only監査とpath追記の再監査でHigh/Medium残件なし。監査側でコード変更・試験の重複実行はない。基準HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`と実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`は不変。

**未完了:** 修正版のproducer/journal公開サービス、途中保存の全参加者回復、修正実行UI、model correctionのdispatch/clean overlay authority、元authoring authorityのproduction配線。署名・Git・台帳は実処理だが、provider・固定検証結果・人間操作はfixtureであり、実モデルが作る修正版と利用者受入の一巡ではない。production writerは無効。実provider、実スマホ、常用性能、backup/restore、2 repo・5作業日・10実Taskの継続利用は残る。全Phase・全要件とゴールはACTIVE。commit/pushなし。

## 2026-10-09追加: V2修正版の専用署名と不変履歴の読取

`versionedTaskRevision.ts`へローカル修正版の不変payload/journalと署名済みreaderを追加した。版ごとに元manifest、前の版のjournal/artifact/検証receipt、対象SHA付き全未解決訂正と採用時のReview prefix/hash、元baselineに対する累積Git結果、新artifact/evidence、固定検証work/claimを結ぶ。元binding/profile/account/permission/baseを保持し、scope外の変更、指摘の取りこぼし、新しい要件の混入、版の分岐/巻戻し、accepted/revokedの採用prefixを拒否する。初回成果は実在する元attempt/intentと署名済み検証から照合する。現在の既定モデルで解決し直さない。

版採用と検証は`task-revision-<uuid>.json`と専用HMAC domainを使う別receiptにした。人間の`revision-adopt` receiptと新payloadを結び、検証receiptは公開済みjournal・証拠bytes・validation claimを固定する。ローカル修正に架空のモデルattempt/turnを作らず、元モデルの実行receiptを修正版の実行証拠へ流用しない。TaskとReviewの別署名authorityを処理前後で固定し、Windows nativeの保護された公開経路にも専用名前を追加した。

readerは採用時prefixの直後に、同じ署名時刻の正確なReview revise/verifyが存在することを要求する。公開前に増えた訂正は採用を拒否し、公開後の正当なコメントは過去の採用履歴を消さない。2世代の連続した版を再帰的に照合する。Task ledgerとSchedulerの追記・再読へ同じreaderを渡す任意のhost参加者を追加した。Schedulerは署名済み元configの台帳pathと完全一致した場所だけを認め、コピーした別台帳を拒否する。未配線は既存どおり拒否する。

hostの`loadRun`は元の署名済み登録/config/契約/計画を認証する必要がある。現在のreader fixtureは信頼済みcontextを渡しており、このhost接続を本番のauthoring authorityへ配線した実証ではない。対応modeは`local_adoption`だけ。モデルが再修正するdispatch intent/thread/turn/completion、clean overlay authorityは未接続である。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| Review・V2 scheduler/runner・receipt・native guardの回帰 | 84件中83成功、OS条件1スキップ、失敗/取消0、actual exit0、47193.6074ms。専用署名の改変/欠損、元成果と採用prefixの照合、実Gitの累積差分、2世代のTask/Scheduler台帳再読、欠損前版・別claim・公開前の訂正を拒否。元4ファイル不変、元モデル1回のfixture。ログは外側workspaceの`.qa-temp/signed-revision-20261009/regression.log` |
| 最終path接続とV2 service再照合 | 選択3件成功、失敗/取消0、未選択52、actual exit0、33518.9204ms。Windowsの同一Schedulerを指す大小文字aliasの再読成功、別pathへコピーしたScheduler拒否、2世代の署名履歴、既存V2 feedback接続を最終版で確認。上行と重複。ログ`.qa-temp/signed-revision-20261009/final-reader-service-case.log` |

重点3件（8288.974ms）とnative/連続版6件（17342.3792ms）、case修正前の選択3件（34949.7575ms）は上の回帰と重複するため加算しない。OS条件のスキップは、fixture filesystemが`fsutil`成功後も大小文字を区別しなかったdirectory lease試験1件。暗号署名・Git・台帳・native公開は実処理だが、provider/固定検証結果・人間操作はfixtureであり、実モデル再修正や利用者受入ではない。初回型検査の未使用変数/型不足を修正し、最終client/server型検査と差分検査はactual exit0。独立read-onlyレビューでWindowsのpath比較不一致を検出し、既存登録と同じ正規化へ修正した。再レビューで閉鎖を確認し、追加High/Medium残件なし。監査側で試験は重複実行していない。基準HEADとVault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`は不変。

**未完了:** productionの修正版writerは無効。journal公開のサービス、現行版manifest/Task表示、Reviewへの版登録と新しい受入の照合、保存途中の全参加者catch-up、修正実行UI、モデルによる再修正は次の接続対象。readerの存在だけで成果A→モデル修正版B→再検証→利用者受入の一巡を合格にしない。実provider、実スマホ、人間受入、2 repo・5作業日・10実Taskの常用判定は残る。全Phase・全要件とゴールはACTIVE。commit/pushなし。

## 2026-10-09追加: 指摘本文のサイズ境界とV2再検証の参加条件

保存できた署名済みコメントがplannerの24,000 bytes出力上限を超える問題を修正した。`negi_read_task_feedback`は本文・metadata・cursorを含む実際のJSONサイズで本文を分割する。12KBまでのagent noteも同じ上限で読める。続きは同じ`nextOffset`と`nextTextOffset`を返し、`text_offset`で読む。元のfeedback hashを必須とし、指摘・成果・検証・決定が変われば途中読取を拒否する。UTF-16 surrogate pairを分断せず、本文を省略・置換しない。元会話限定と署名/event照合は維持する。

V2の固定検証用work factoryとscheduler参加条件を追加した。親と同じconfig/binding/account/permission/checkout/resources/共有worker枠を使い、root Taskから1〜99のrevision番号だけを導く。親成果の再検証には、claim済みで実行中の完全一致する検証workを要求する。`FileScheduler`は追記前と全履歴の再読時に、保存済みprefix・claimへ束縛した版採用/検証authority callbackを必須にする。callback未設定・拒否時は追記も再読も拒否する。純粋reducerによる構造検査は署名認証とは扱わない。Task runnerにも既存ledgerのrevision verifierを渡し、追記と再読で再要求する。元attempt・モデル固定版を変えず、モデルを再起動しない。

これは参加者の境界までの実装であり、署名済みrevision journal、版採用receipt、修正版Review、current pointer、中断後の全参加者catch-up、モデル修正のdispatch/clean overlay authorityは未実装。productionの新V2 revision writerは有効にしていない。将来解禁する前に、同じschedulerを読む全構成箇所へ同一verifierを配線する必要がある。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| Review・旧/V2 scheduler・V2 runner回帰 | 70/70成功、失敗/取消/skip0、actual exit0、26567.2483ms。署名保存可能な制御文字3898文字と12KB agent noteをtool経由で連結し原文一致、全ページ24KB以内、stale hash/本文cursor/surrogate拒否。V2検証workの固定版各項目の変更、検証work欠損/未claim/unknown、authority欠損/拒否の追記/再読/冪等再試行拒否、共有枠と解放、runnerの元attempt保持・非再送を確認。revision authorityとproviderはfixtureで、署名済みrevisionの縦断ではない。ログは外側workspaceの`.qa-temp/revision-gates-20261009/regression.log` |
| V2 serviceの本文cursor接続 | 選択1件成功、失敗/取消0、未選択30、actual exit0、25166.3601ms。元会話限定、署名原文と本文suffix、指摘更新後のcursor拒否、再起動時の非再送を確認。ログ`.qa-temp/revision-gates-20261009/v2-feedback-cursor.log` |
| 最終scheduler再照合 | 18/18成功、失敗/取消/skip0、actual exit0、1079.2189ms。上行と重複。最終の型修正と、空/非文字列/改行/4097文字のV2再検証ref拒否を含む。ログ`.qa-temp/revision-gates-20261009/scheduler-final.log` |

重点14件の先行成功は上の回帰に含まれるため加算しない。初回型検査でschedulerのboolean型に不一致を検出し、修正した。最終client/server型検査と差分検査はactual exit0。独立した限定再レビューでHigh/Medium残件なし。基準HEADと実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`は不変。常用性能、実provider修正、実スマホ、人間受入へ換算しない。commit/pushなし。

## 2026-10-09追加: CR-03の訂正指摘・受入順序と元会話への伝達

Reviewのコメント保存を、既存のsource gate内で署名保存→台帳→結果通知まで接続した。現在版を対象にした利用者の`correction/current_task`は新しい受入を保留する。今後の希望・範囲未指定・賞賛から受入や訂正実行を推定しない。新要件は元契約の変更許可にしない。過去の署名済み受入を読む規則は維持し、旧版が許可した「利用者の訂正→受入」や受入後の訂正も履歴から消さない。

V1/V2 TaskにReviewの要確認状態を投影し、取消、成果/検証根拠の不一致、内容の訂正を順に区別する。元成果の機械検証と歴史的受入参照を保持し、M3 Task/Review画面では現在の要確認状態を優先する。取消後のコメント通知は状態更新として保存し、二度目の取消と分類しない。

`negi_read_task_feedback`を追加した。runから固定Reviewを解決し、元のresult recipientのmaster/threadだけが1件ずつ読む。各ページで対象版と、指摘・検証・受入/取消を含むcanonical hashを照合し、途中の変更は最初のページから再読する。署名receiptと元feedback eventのkey/時刻を照合して原文を認証する。署名が欠損/置換された既存IDへ原文を再作成しない。未認証の本文は指示として扱わず、外部のagent noteを読まない。通知には本文・receiptのローカル参照・accountを含めず、元profile/model/effortの固定版を保持する。指摘の認証・原文hashを結果sourceへ含め、入力準備後の変更でも送信を拒否する。

新しいコメントはCase当たり100件、同じ版への訂正は20件に制限し、拒否時は新receiptを作らない。元入力と完全一致する署名receiptのみ、保存途中の中断から台帳反映を完了できる。この回復で上限を超える場合と旧多件履歴は保持する。20件超の訂正は、既存revision journal/検証workを書く前に新しい固定Task契約へ送る。既存readerが読めない新revisionは作らない。内部Task投影は指摘本文を読まず、本文照合は8件ずつ行う。旧多件履歴の全体照合は件数に比例し、常用性能の合格とはしない。

### この範囲の検証

| 対象 | 確定結果と範囲 |
|---|---|
| Review・通知・旧Task・生成Task画面の最終回帰 | 72/72成功、失敗/取消/skip0、actual exit0、55673.7266ms。Review23、TaskResultStore16、旧Task30、generated-page3。現在版訂正の受入保留、過去の署名済み受入、receipt欠損/置換時の原文不変、source gate、上限/冪等/中断回復、21件時の新revision非生成、取消優先、通知分類、旧revision7経路を確認。画面はVM/生成script、provider/人間操作はfixture。ログは外側workspaceの`.qa-temp/feedback-20261009/feedback-regression-final.log` |
| V2 service回帰 | 31/31成功、失敗/取消/skip0、actual exit0、141180.2479ms。元会話への指摘push、旧準備入力の送信拒否、元profile保持、別会話読取拒否、6000文字の原文、ページ途中の変更、訂正/取消と再起動の非再送を含む。後続の原文署名・上限回復・内部読取変更は対象2件を再検証する。ログ`.qa-temp/feedback-20261009/v2-feedback-final.log` |
| V2重点経路の最終再照合 | 選択2件成功、失敗/取消0、未選択29、actual exit0、30580.2977ms。最終の原文署名/event照合・上限/回復・内部読取版で、元会話のpush/送信拒否/原文読取/ページ更新/再起動と、受入後の訂正/成果変更を確認。上行の2件と重複する。ログ`.qa-temp/feedback-20261009/v2-feedback-auth-final.log` |

最終client/server型検査と差分検査は成功。今回の境界に対する独立再レビューでHigh/Medium残件なし。基準HEAD `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`と実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再確認した。

先行試験は追加合格へ算入しない。初回は旧署名受入fixtureに必要なverifierがなく1件失敗（53件中52成功、actual exit1）。修正後に上表で確認した。旧overflow試験の初回は、schedulerの検証取消を品質指摘より優先する変更に対し旧期待値が残り失敗した。fixtureでは取消された検証を`artifact_changed`として保留し、品質指摘も保持することを確認した。name filterが一致せず0件だった実行も合格へ算入しない。

**未完了:** V2の成果A→モデルによる修正版B→再検証→受入は未接続。V2 revision verifier・不変journal・Review revision登録・親成果を固定するauthoring/baseline authorityをreader側から先に用意する。agent品質指摘を実行証拠へ結ぶ署名authorityも未実装で、既存noteは保留材料に限定する。production V2 writerは引き続き既定無効。Knowledge authority、compiler更新gate、モデル設定/明示切替UI、復旧、実provider、実機、backup/restoreと2 repo・5作業日・10実Taskの常用判定は残る。commit/pushはしていない。

## 2026-10-09追加: CR-03のV2結果通知と元会話への伝達

V2の終端結果を既存TaskResultStoreへ接続した。masterから開始した作業はその依頼会話へ、Task画面から開始した作業は署名済み計画の元会話へ返す。通知には元binding hashと両roleのprofile版/hash・provider・model・effortを保存し、現在の既定値や受け取る会話の設定で置き換えない。account参照、ローカルパス、認証情報は含めない。元の署名authorityと固定原本の照合が失敗すれば送信を保留する。

初回・受入・取消の通知は不変の連鎖として保存する。既存の会話broadcastとplanner結果一覧へ公開し、同じ会話の次の明示入力で現在のsourceを照合する。入力準備後に決定が変われば送信を拒否し、未知の伝達は再送しない。再起動時の通知回復からTaskやmodel turnを再実行しない。機械検証が成功した成果には、固定された差分manifestが成立するまでレビュー可能通知を公開しない。

独立レビューと回帰試験で、V2通知のlive filter漏れ、facade未接続での復元callback、indexed storageと通知logのlock順序、同時Review authority接続、終了処理より後まで続く通知保存を検出・修正した。facadeを組み立ててReview source/native storage guardを接続後に復元通知とpumpを開始する。接続前にもnative storage→通知logの順序を守る。Review接続を直列化してauthorityの切替を拒否する。終了処理はrunner・開始失敗・queued停止・Review決定の操作全体を待つ。同じ時刻の通知は保存順で新しい方を先に表示する。

### この接続の検証

| 対象 | 確定結果と範囲 |
|---|---|
| 元の署名authority→会話伝達 | 選択1件成功、失敗/取消0、未選択11、actual exit0、test 718805.5664ms / process 719691.398ms。実client callback→Brain→署名draft→承認→Python Vault公開→独立checkout→通常Task/Review HTTP→固定検証→不変差分→受入→再起動→元会話の次の明示入力準備→送信直前照合→unknown保存→再送拒否を通す。worker provider/検証・人間操作はfixture。元のbinding/profile/modelと受入参照を照合。ログ `.qa-temp/srb1e0ec/signed-result.log` |
| 通常Task/V2/通知の最終回帰 | 73/73成功、失敗/取消/skip0、actual exit0、101446.4277ms。既存Task service29、V2 service29、TaskResultStore15。実scheduler・runner・owner・Review proof storeを通すが、V2の実行authority/provider/検証と人間操作はfixture。元会話限定、live push、元profile、決定変更後の送信拒否、unknown再送拒否、保存済み取消の再起動回復、権限同時接続、4経路の終了待機を確認。ログ `.qa-temp/rc93d233/result-concurrency.log` |
| 次の明示入力→provider wire | 選択1件成功、失敗/取消0、未選択27、actual exit0、763.6949ms。V2の元profile/model/effortを含む通知を合成child providerへ一度送り、正確な入力hashをscheduler/request/terminal receiptへ束縛。受取会話のmedium設定で通知内の元model/effortを置き換えない。ログ `.qa-temp/rw3739b6/v2-wire.log` |

client/server型検査と差分検査は成功。最終の限定ソースレビューで今回の通知・lock/reentry変更にHigh/Medium残件なし。署名縦断は720秒の試験期限直前まで要したため、fixtureの期限を1200秒へ変更した。検査内容と常用性能の合格条件は維持する。成功を確認後に開始済みの重複再実行は打ち切り、追加の合格件数へ算入しない。基準HEADと実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再確認した。commit/pushはしていない。

これはhost向け明示opt-in接続で、production startupは新writerを渡さない。自然な差戻し/品質指摘の順序同期、Knowledge authority、compiler更新gate、モデル設定/明示切替UI、実行復旧、実provider、実機、backup/restoreは未完了。署名縦断fixtureではsourceの再照合が約46秒を要し、その間のReview source lock保持と2秒busy境界が常用上の課題として残る。全体試験時間をUI応答p95の合格へ換算しない。常用試用の2 repo・5作業日・10件と実利用者受入へ算入しない。後段の結果通知未完了という記録は、その段階の履歴として読む。

## 2026-10-09追加: CR-03のV2差分レビュー・受入/取消の接続

通常TaskサービスのV2 delegateを既存Review HTTPへ接続した。runnerは固定検証の前後でGit結果が同一であることを確認し、元のverification receiptへ束縛したresult receiptと差分原本を保存する。新しい`negi-task-review/2`は元のconfig/binding・両roleのprofile/model/effort・scope・固定検証・新規テキストを保持し、後日のcheckoutから検証済み原本を作り直さない。固定検証JSON、構造、UTF-8、サイズ予算を最初の不変保存前に照合する。

case公開前にcurrent-checkと表示形式を登録する。受入時は元の署名authority、全実行event、matching scheduler work/evidence、owner終了とguard不在、現在のGit結果を照合する。認証付き受入/取消receiptをV2台帳へ冪等反映し、通知喪失時は保存済みの受入→取消を順に回復する。歴史的決定の読取に現在checkoutの一致を要求せず、後日の編集後も過去の受入と取消を読める。Review authority未接続の復元保留はdurable実行失敗に変換せず、正しいauthorityを接続後に再照合する。checkoutとVault内に人間決定の署名storeを配置する接続は拒否する。

独立レビューで検出したuntracked内容の再読不足、result構造の型cast、無効UTF-8、署名/検証/preview予算の保存前照合不足、case公開とcurrent-check登録の間隙、旧Review state読取中の決定通知取りこぼしを修正した。通知は先行操作完了後に新しく照合し、旧Promiseのfinallyが新操作を消さない。既存Markdown parserも開始より短いfenceで閉じないようにし、ファイル内のコードfence/予約見出しを原本どおり表示する。

### この接続の検証

| 対象 | 確定結果と範囲 |
|---|---|
| 元の署名authority→Task/Review HTTP | 新規1件成功、失敗/取消0、name filter未選択11件、actual exit0、test 305254.829ms / process 306254.529ms。合成child providerの実client callback→Brain→署名draft→承認→Python Vault公開→Git worktree→通常Task service/HTTP→固定検証→差分→Review HTTP受入→再起動のaccepted/元profile読取を通す。worker model・固定検証・利用者操作はfixture。ログ `.qa-temp/sh59f196/signed-review.log` |
| V2 runner/service・表示 | 42/42成功、失敗/取消/skip0、actual exit0、46572.2074ms。runner19、service18、review presentation3、generated-page2。検証前後の変更・固定検証JSON不一致は未知として保留し、result原本を公開しない。検証後の変更で受入を拒否し、原本previewを維持。受入/取消の再起動読取、元profile、無効UTF-8/binary新規ファイル、埋込fenceも確認。画面はAST/生成scriptで、実ブラウザー/実機ではない。ログ `.qa-temp/rwfcec1b/v2-review.log` |
| Review service回帰・決定競合 | 35/35成功、失敗/取消/skip0、actual exit0、52413.7442ms。既存Review service16とV2 service19。case公開直後のcurrent-checkと、旧readState取得後にaccept/revokeが入る競合を確認。通知成功後のraw Task journalを後続snapshotなしで検査。上行とV2 service18件が重複する。ログ `.qa-temp/rc76b4ad/review-concurrency.log` |
| V2 service最終回帰 | 21/21成功、失敗/取消/skip0、actual exit0、59105.4162ms。上行の19件にcheckout/Vault内のReview authority拒否と接続の修正、Task listener停止中に保存された受入/取消双方の再起動同期を追加。再送なし、受入→取消の順序、署名storeの配置境界を確認。ログ `.qa-temp/rf8f964c/v2-review-final.log` |

現行差分の限定再レビューではHigh/Medium残件なし。既存ReviewServiceに、別requestIdの再決定失敗後の孤立receipt、登録失敗時の未公開chainが残るLowを記録している。同一identityの再読は可能で、決定の改変や元成果の破壊は確認していない。最終client/server型検査と差分検査は成功。基準HEADと実Vault正本`phase2-spec.md`のhash `c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再確認した。

これはhost向け明示opt-in接続で、production startupはまだ新writerを渡さない。自然な差戻し/品質指摘の順序同期、元の統括への結果通知、Knowledge authority、compiler更新gate、モデル設定/明示切替UI、実行復旧、実provider、実機、backup/restoreは未完了。新規binary/大差分/100ファイル超/100KB preview超は保留する。署名縦断の約5分はこのfixture全体の所要時間であり、UI応答p95や常用性能の合格ではない。常用試用の2 repo・5作業日・10件と実利用者の受入へ算入しない。commit/pushはしていない。

## 2026-10-09追加: CR-03の通常Taskサービス・APIへの接続

`VersionedTaskService`を通常`LocalTaskService`の明示opt-in参加者へ追加した。実際の共有FileSchedulerと承認元のproof storeを使用し、元のcoordinator/implementer profile・署名済み契約・config/binding digestを保持する。タイトルは署名済みproposalから取得する。通常の一覧・planner list/read/dispatch・認証付きTask HTTP・M3 Task状態表示へ接続し、旧astra/sol設定をV2から合成しない。`VersionedTaskAuthoring.confirm`はhostが同じTaskサービスを登録した場合だけ、承認・作業場所準備後に登録する。確認操作からproviderを起動しない。

runnerの読取・準備・実行を分け、開始要求を不変ファイルへ保存して共有枠待ちに置く。再起動で自動的に準備できるのは、元要求があり、attempt・owner・guardがなく、schedulerも未登録/queuedで、固定原本とclean checkoutを照合できた仕事だけ。attemptや不確定な実行を再送しない。pump失敗はdurable holdを保存し、単にqueuedと表示しない。終端にはmatching ownerの終了・process tree終了確認・guard不在を要求し、不足時は検証成功や受入を表示しない。レビューadapter未接続のためreviewId/acceptedByはnullのまま、画面は機械検証済みと人間受入を区別する。

独立レビューで、復元中のV2登録同士の衝突検査漏れ、別processの登録競合、pump故障の表示消去、owner証拠欠損、foreign claimと停止の競合、close後の遅延dispatch、planner catalogのV2欠落を検出・修正した。登録writerの下でdisk全件を再認証・再走査し、delegate自身の既存V2を検査へ渡す。非local停止はschedulerでqueued cancelが確定した後だけstop markerを保存する。status読取による設定writerの取得が開始処理と衝突した実接続不具合も修正し、読取は元binding/全eventの検証のみ、provider IOは実admission必須とした。blocked/stoppedのowner終了窓も検査する。再レビューで今回対象のHigh/Medium残件なし。

### この接続の検証

| 対象 | 確定結果と範囲 |
|---|---|
| 元の署名authority→通常API | 新規1件成功、失敗/取消0、name filter未選択11件、actual exit0、164667.1348ms。合成child providerの実client callback→Brain→署名draft→レビュー→承認→Python Vault公開→Git worktree→通常service/HTTP→固定検証→ready_for_review→再起動読取を通す。認証なし401、別origin403、旧hash409、同一開始要求の読取再確認、別要求の拒否、default-off起動拒否を確認。worker model/検証コマンドはfixtureで、実モデルや利用者受入ではない。ログ `.qa-temp/sg33488e/signed-service.log` |
| V2 service/画面 | 14 service + 2 generated-page試験の16/16成功、失敗/取消/skip0、actual exit0、19020.6928ms。actual scheduler/proofs/runner/owner＋合成authorityで、成功・known failure・unknown・owner欠損・再起動の非再送・dirty queueのdurable hold・登録競合/disk再scan・foreign claim後のstop拒否・owner終了前のblocked保留・close遅延・planner list→read→dispatchを確認。画面は生成scriptのVM動作確認で、ブラウザーや実機確認ではない。ログ `.qa-temp/vt7b6ba5/v2-service-page.log` |
| 旧Task service/画面回帰 | 旧service29 + 同じgenerated-page2件の31/31成功、失敗/取消/skip0、actual exit0、49913.5719ms。ログ `.qa-temp/rgd09929/service-page.log`。上行の画面2件と重複する |
| V2 runner回帰 | 19/19成功、失敗/取消/skip0、actual exit0、18954.5327ms。ログ `.qa-temp/rrada208/runner.log` |

元署名縦断の先行2回は成功件数へ算入しない。初回は読取/開始のwriter競合で失敗（`.qa-temp/sv675604/signed-service.log`、actual exit1）。修正後の2回目はfixtureの検証artifactを登録output外へ置き、正しく照合保留になったため期待に失敗（`.qa-temp/sf097b26/signed-service.log`、actual exit1）。fixtureを元output内へ修正した最終1件が上表の成功である。

最終client/server型検査と差分検査は成功。実Vault正本`phase2-spec.md`のhashは`c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`を再確認した。既存dirty work・認証・MCP・グローバル設定を保持し、commit/pushはしていない。

### 本番適用・常用合格までの残件

production startupは参加者を渡しておらず、新V2 writerは既定無効。V2契約確認の認証済みHTTP/M3画面、diff/review/result・人間受入・自然な差戻し、明示実行復旧UI、Knowledge proof directoryの束縛/writable root登録、compiler更新gate、実providerの設定一致・停止/復旧は残る。旧V1の別process dynamic catalog非共有と、V2 admissionがprovider待機中にも設定writerを保持する問題は並列解禁前のgateとする。性能目標のp95、1,000 run/10,000 event、実スマホ、2 repo・5作業日・10実Taskの常用判定は未確認。型検査とfixture成功をこれらへ換算しない。全Phase・全75要件のゴールはACTIVE。

## 2026-10-09追加: CR-03の保存draftから承認済み作業場所の準備

`VersionedTaskAuthoring`を追加した。実call由来の署名済みdraftを読み、元configuration・両role・Git基準・仕様closureから、Vault外へ契約原文、source snapshot、Context Pack、処理版authority、計画、proposal、V2 snapshot/configをno-replaceで保存する。request IDは元draft IDと同じ固定UUIDとし、再起動で別の契約・承認を作らない。モデル名・effortを旧astra/sol設定へ変換せず、元profileの固定版を保持する。

確認データの生成はモデル呼出・Vault公開・Git変更・承認を行わない。既存Vaultコンパイラへ仮想Taskを重ね、objective query、code class、source/compiler/knowledge authorityの前後検証を共用する。独立planner検証後にもsource・context・処理版authority・全artifactを再読する。明示したpreview hashの人間承認だけを既存署名storeへ保存し、Python公開器が同じ署名、原文・source・context・authorityを公開前後に照合する。

承認後のhost経路は署名済みTaskを正確に公開し、Git変更前にintentを保存して固定baseの独立checkoutを作り、created markerと元authorityを照合する。実行サービスへの登録やprovider起動はまだ行わない。receiptのみの中断は元入力から続行し、intentのみの中断は既存checkoutが元repo・cleanな元baseである場合だけ確認を完了する。Git addを自動再送せず、不在・dirty・異なるmarkerは保持する。途中で失われたTaskは同じ署名からのみ復元し、競合原文は上書きしない。created済みの一致した再確認は読取だけで、作業中の変更や別writerのlockを保持する。

独立レビューでcontextだけの変更を見逃す問題、コンパイラ検証の迂回、公開後にTaskが失われた状態の回復、V1/V2 lock置換、確認入力の無制限読取を修正した。V1/V2は同じfile identity検査付きauthoring writerを使い、Python Vault writerも置換lockを削除しない。

検証: 新しい合成protocol縦断3件は初回成功（未選択skip8、失敗/取消0、actual exit0、68083.7255ms、外側workspaceの`.qa-temp/vs4cea5a/stage.log`）。Python Vault/context cache/knowledge関連42/42成功、失敗0、actual exit0（3.524s、`.qa-temp/vc066af4/compiler.log`）。planner/authority/V1 authoringの3ファイル回帰は40/40成功、失敗/取消/skip0、actual exit0（223381.249ms、`.qa-temp/vre908ff/authoring.log`）。最後のactive-source再読、固定artifact path、bounded入力読取を加えた版で、縦断3件を再確認して成功（未選択skip8、失敗/取消0、actual exit0、71932.4372ms、`.qa-temp/vfd85ce2/final-stage.log`）。最終client/server型検査と通常Git設定の差分検査も成功。Vault正本`phase2-spec.md`のhashは`c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`のまま。独立再読で入力読取のMedium指摘解消を確認し、追加指摘なし。レビュー担当の編集・試験実行は0。重複試験件数は加算しない。

**残る本番ゲート:** 認証済みHTTPとM3確認画面、service登録/pump/review/result、実行中unknown/owner復旧、既存Knowledge proof directoryの束縛、production startup登録、実provider試験。現hostのKnowledge authorityは未束縛で、managed Lessonを許可しないため、既存Knowledge機能を維持する本番接続前に必ず共通authorityを渡す。未完了のV2承認は処理版を固定しているので、更新前に未完了receiptを拒否するgateまたは旧compiler bundle保持が必要。現時点の復旧は元処理版へ戻して同じ承認を再確認し、自動再署名・再計画をしない。

production V2 writerは既定無効。実モデル・実account・通常画面・実スマホ・人間受入は今回の試験に含めず、2 repo・5作業日・10実Taskの常用基準は未達。既存dirty work、Vault正本、認証・MCP・グローバル設定を保持し、commit/pushなし。Phase 0〜8・全75要件のゴールはACTIVE。

## 2026-10-09追加: CR-03の提案時固定版と単一の保存draft

`TaskPlannerDraftAuthority`を実装した。live callbackから元の署名済みconfiguration admissionへ入り、active execution登録とstable project ID、選択した両role、登録scope/limits、cleanなGit root/HEAD、Vault compilerの必須仕様・参照closureを解決する。元tool proposal全体とその時点のconfiguration版/hash、base、role hash、source closureを、同じsetupの既存authoring proof storeへ`negi-task-planner-receipt/2`として署名保存する。callのmaster/thread/turn/callから固定draft/run IDを決め、同一callを別run・base・設定・仕様へ差し替えない。完全一致の再保存は元のreceiptを返す。

選択したrole pin全体とcatalog bytesは、同じ`authoring/runs/<runId>/roles.json`・`catalogs.json`へno-replaceで保存し、正確なhash付きrefをdraftへ固定した。再起動後にcurrent catalogがなくても元の署名済み設定履歴と原本から復元できる。新しい既定profileへ変更しても既存draftの割当は変えない。新V2 planner envelopeだけ96,000 bytes上限とし、旧planner/human/workerの形式と上限は維持する。新draftは100件上限、partial/未知namespaceでは新規保存を保留する。

署名receipt自体がV2の保存draftであり、このopt-in経路では旧V1 authoringを続けて呼ばない。旧経路の既定動作は保持する。公開tool結果はtitle・固定ID・状態等の小さなversioned viewに絞り、内部設定やsource原文を含めない。確認画面は未提供のため`reviewAvailable:false,url:null,humanConfirmationRequired:true`を返し、chatが存在しないV1確認リンクを作ることも防いだ。

独立レビューで、別proof storeへの署名、V1 draftとの二重作成、保存後に未保存と返す問題、catalog原本の欠落、大きいproposalでの旧receipt上限、ACK喪失後のID読取、公開view失敗時のID喪失、署名中のaccount変更を指摘・修正した。保存後のsource/account/live/key/view照合失敗は既知ref付き`saved:true`または`saved:unknown`で保持し、実行を開始しない。hostの読み取り専用`recoverDraft(id)`から署名・元設定・会話・artifactを照合して再読できる。自動再送やpartial修復は行わない。

### 今回の検証

- 途中のproposal fixtureでmaster IDの渡し漏れを検出し修正。次の1失敗はcall ID改変が署名検査より先にdraft ID照合で拒否されるようになったため、署名改変試験をmodel改変へ修正した。その後の6ケースは成功（`.qa-temp/pdf45b77/planner-draft.log`）。
- role/catalogの永続化後、planner/authority/shared catalog/execution receiptの4ファイル24/24成功、失敗/取消/skip0、actual exit0（115103.1305ms）。ログは外側workspaceの`.qa-temp/pd505667/draft-authority.log`。この結果を後述の限定試験へ加算しない。
- 既存Brain経路は28/28成功、失敗/取消/skip0、actual exit0（114931.3834ms）。ログは`.qa-temp/br1196e4/brain.log`。最後のV2公開viewのcatchと署名後account照合は、この後に追加した限定fixtureで検証する。
- nativeの保護publicationは1件成功、12件はname filterで未選択のskip、失敗/取消0、actual exit0（1706.8923ms）。96k V2枠で24kを超えるenvelopeの署名・再読・再open、差替え拒否、partialの保持と既存draftの無副作用再読を確認した。ログは`.qa-temp/pn815479/native-final.log`。
- 最終変更後のlive planner fixtureは8/8成功、失敗/取消/skip0、actual exit0（76472.2339ms）。実Gitの後続commitへの再bind拒否、署名済みモデル第2版への既定変更後の旧draft再読、catalog欠損時の復元、catalog改変拒否、別proof root拒否、ACK喪失、保存後source/account/viewの障害を確認した。ログは`.qa-temp/pfd418ae/draft-final.log`。上記の重複ケース数は加算しない。
- 最終client/server型検査と通常Git設定での差分検査は成功。Vault正本`phase2-spec.md`のhashは`c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`のまま。独立した最終再読に追加の重大・中程度の指摘はなく、レビュー担当のコード編集・試験実行は0。receipt前の失敗で孤立role/catalog artifactが残る場合はあるが、署名draftや実行許可にはならず、再保存は同じbytesを要求する。

実Git/Vault/署名済み設定と、合成providerの実callbackを使った試験である。実モデル・実account・通常画面・スマホ・人間受入を今回通したという意味ではない。draftから契約原文/context/approval inputを構築する経路、認証済みHTTP確定、service/pump/review/result、復旧UIとproduction startup登録は残る。production V2 writerは既定無効。既存dirty work・Vault・認証・MCP・グローバル設定を保持し、commit/pushなし。常用合格とPhase 0〜8・全75要件のゴールはACTIVE。[実装境界](negi-teams-task-model-binding.md)を次工程へ引き継ぐ。

## 2026-10-09追加: CR-03の統括call証拠・共有承認の回復・profile第2版

`TaskPlannerProvenance`を追加し、Brainのhost専用opt-in登録から、実際に受理したdynamic tool callbackを署名記録へ接続した。プロセス内capabilityでtool/引数/thread/turn/callを固定し、providerが返したresidentのmodel/provider/cwd/effort、live account匿名参照、元の署名済み会話設定、leaseが保存した入力/provider artifact、計画本文を照合する。欠損観測を要求値で補完しない。この初期実装では証拠保存後に既存authoringへ進めたが、後続の追加で単一のV2保存draftへ変更した。元設定から渡すexecution IDと安定project IDは別に扱う。

既存承認storeへ`task-planner-<uuid>.json`を別HMAC domainで保存し、human/worker receiptとは分けた。新しい既定profileへ替えた後も、元の署名済み会話・入力・role profile・計画で旧証拠を確認する。版変更の追加試験で、profile単体をregistry全体として検証し、第2版を履歴欠損と誤判定する不具合を発見した。共通の単体profile validatorとcatalog検証へ分離し、registry全体の連続履歴検査は維持して修正した。

追加レビューで判明した共有承認catalog上限の逆順問題も修正した。V1/V2が同じwriter内でpublication直前に100件上限を確認し、keyと厳密なexecution/planner証拠namespaceをhuman件数から除く。承認pointer欠落時にも同じcatalogを読む。既存の同一V2承認はlock取得前に完全な再認証を行い、残留writerがある場合も読み取りだけで再確認する。writer取得直後のstat失敗ではhandleを閉じ、所有権不明のlockは明示回復用に保持する。

独立レビューで、同じ計画文の別契約へplanner receiptを流用できる問題を追加検出・修正した。元のcloned tool引数bytes全体をreceiptへ保存し、approval inputの`proposalRef`を同一bytes・hashへ束縛する。未知fieldを拒否し、目的・対象内外・許可path・不変条件・受入・差戻し・制限・計画・non-self source closure集合をcontractと完全照合する。titleを含むproposal全体をpreviewへ返し、参照も人間承認の署名対象へ含める。別proposal・別title・再JSON化したbytesは拒否する。再レビューでこの流用問題の解消を確認した。

### 今回の検証と残る境界

- 関連6ファイルの回帰は103件中101成功・1失敗・1 skip（135782.2792ms、actual exit1）。失敗は上記のprofile第2版誤判定。skipはfixture filesystemがcase-sensitive directoryを実際には区別しないための1件で、成功には含めない。ログは外側workspaceの`.qa-temp/p244af1/regression.log`。
- 修正後のmodel registry/Task固定版/計画証拠3ファイル21/21成功・失敗/取消/skip0（13523.9678ms、actual exit0）。合成child providerで実client callback→Brain→署名publisher→元の実signed conversation/input/provider artifact検証を通した。改変・架空capability・account変更・effort欠損・旧profile再読・execution ID不一致も確認した。ログは`.qa-temp/pe45330/planner-profiles.log`。実Codex/modelは起動していない。重複件数を加算しない。
- 共有catalog/V1 authoring/V2 authority 3ファイル29/29成功・失敗/取消/skip0（327981.8363ms、actual exit0）。既存V1全16件、pointer欠落後の上限回復、残留configuration/authoring writer中の同一承認再確認と異入力拒否、fstat故障時のhandle close/lock保持を確認した。ログは`.qa-temp/a7bc193/authoring-authority.log`。workerによる深いTEMPでの先行full V1試験は13/16で、固定検証3件がneeds_reconciliationになった。短いTEMPで再実行した上記では全件成功しており、一般的な長いpath対応を保証しない。この29件はfull-proposal追加修正前の結果で、その変更は後続試験へ分ける。
- full-proposal修正後の計画証拠/catalog/authority 3ファイル18/18成功・失敗/取消/skip0（122159.9754ms、actual exit0）。同じ計画文での別契約・別title・異なる原引数bytes・参照仕様の欠落を拒否し、proposal全体のpreviewと旧設定版の再読も確認した。ログは`.qa-temp/pf04216/proposal-final.log`。先行実行は16/17で、plan改変をより早いproposal検査で拒否した際の旧期待regexだけが不一致だった（`.qa-temp/pb762c8/proposal-authority.log`、actual exit1）。期待を修正し、新しい流用拒否試験を加えた上記の18件で確認した。
- 保護storeのnative publication限定1件も成功・失敗/取消0（1302.2021ms、actual exit0）。他12件はname filterで未選択。planner/worker/humanの別domain読取拒否とstrict prefixを確認した。ログは`.qa-temp/pn52a87/native-planner.log`。client型検査・server build・差分検査は成功。文書5ファイルの相対参照97件は欠落0。既存Vault正本hashは`c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`のまま。

production startupの登録、V2 draftへの原文と証拠参照の保存、通常HTTP/service/pump/review/result、復旧UI、実provider・実スマホ・人間受入は残る。特にproposal時のserver-owned base/source版と保存draft、同一callの単回run対応は未接続であり、現在HEADとbaseの一致だけでは提案時の起源を証明できない。baseline付きproposalもこの接続まで保留する。現在のV1 draftを新authorityへ自動昇格させず、production V2 writerは既定無効。今回のcallback経路を常用合格や全Phase完了へ換算しない。認証・MCP・グローバル設定・Vault・既存dirty workを保持し、commit/pushなし。ゴールはACTIVE。

## 2026-10-09追加: CR-03の元署名authorityと実行器の接続

`versionedTaskAuthority.ts`を追加した。元の署名済みconfiguration history、選択role/profile、固定検証・scope・limits、active Vault source closureと再export、source snapshot、context/plan/catalogの実bytes/hashを認証する。人間が確認する具体的なpreview hashを既存承認storeの`task-authoring-v2` receiptへ結び、runner/ledgerの実`verifyBinding`・configuration admission・元setup account callbackを供給する。設定変更後も元版を参照し、現在の既定モデルへ解決し直さない。安定project ID、immutable execution ID、Vault namespaceを分けて照合する不具合も修正した。

初回preview/confirmはworktree未作成、元repo HEAD/base一致・tracked/untracked cleanを必須とし、独立planner検証の後にも再確認する。worktree作成やモデル起動を確認操作へ混ぜない。同一署名済みreceiptの再確認は原本を先に認証して返し、現在のモデル設定やexecution版が変わっても旧pinを保持する。共有authoring writerと承認catalog上限をV1と揃え、署名鍵のbytes/file identityは例外時にも再検証する。Vault/sourceと固定artifactはplanner callbackの後にも再読する。既存V1のsource検証は`loadVaultTaskSourceSnapshot`へ分離し、V1のcheckout/base/dirty検査は従来entryに残した。

独立レビューで、初回承認時のbase鮮度とworktree不在、共有承認catalog容量、例外時の鍵確認、planner検証中のVault変更を指摘・修正した。現在の統括originはcallIdの形式と静的model/effortしか確認せず、account・実測effort・tool call fingerprintを永続署名していない。そのため、新authorityは独立したdurable planner/call verifierを必須にし、表示用記録やV1承認をV2 authorityへ昇格させない。

### この追加の検証

- 初回6件は1成功・5失敗（actual exit1）。未作成checkoutを既存checkout用のoutput検査へ渡す不具合を修正。次は5成功・1失敗で、縦断fixtureのscheduler未configureを修正した。ログは外側workspaceの`.qa-temp/a95b608/authority.log`と`.qa-temp/a5c7ce7/authority.log`。その後のauthority単独6/6は成功（`.qa-temp/a09f4ff/authority.log`）。
- 関連8ファイル73/73成功・失敗/取消/skip0（227012.6279ms、actual exit0）。Vault source分離後のV1 contract/authoring/分解・後続作成、設定history、V2 ledger/runner、account/receiptsを確認した。ログは`.qa-temp/vff76a7/regression.log`。この実行後のレビュー修正は下記の限定試験で確認した。
- レビュー修正後のauthority/receipt 2ファイル13/13成功・失敗/取消/skip0（95970.2495ms、actual exit0）。独立fixture planner署名と実configuration署名、実Git worktreeでrunnerへ接続し、dirty成果の再読、改変拒否、旧設定版、承認前のworktree不在、stale/dirty/pre-existing保存、writer競合、共有承認容量、callback中のVault変更、例外時の鍵交換を確認した。ログは`.qa-temp/fff823b/authority-final.log`。実providerと実Masterのcall署名ではなく、モデル起動・固定検証は注入したfixtureである。
- 最後の変更は、既存の署名済み承認を設定更新後にも無副作用で再確認する分岐と、そのテスト追加。対象の1件は成功・失敗/取消0（11179.5645ms、actual exit0）。他8件はname filterで未選択のskipであり、成功へ含めない。ログは`.qa-temp/dca955c/revision-reconfirm.log`。重複した試験件数は加算しない。client型検査・server build・差分検査は成功。既存Vault正本のhashは`c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`のまま。

修正後の独立再読に、新たなblocking findingはなかった。レビュー側のコード編集・試験実行は0。外部からのVault/repo直接編集を、最後の検証から署名までOS lockで完全排他したとは主張しない。競合時の署名済みpartial stateは自動再実行せず、後続load/admissionで再検証して保留する。

このauthority参加者は本番起動から呼んでいない。実plannerのdurable observed account/effort/settings/call receipt、通常authoring/HTTP/service/pump/review/result、復旧UI、実providerと実機・人間受入は残る。production V2 writerは既定無効。既存dirty work・認証・MCP・グローバル設定・Vaultを保持し、commit/pushなし。常用合格とPhase 0〜8・全75要件のゴールはACTIVE。[残gate](negi-teams-task-model-binding.md)を次工程へ引き継ぐ。

## 2026-10-09追加: CR-03のlazy runner・owner・server receipts

`versionedTaskRunner.ts`を追加した。元の署名済みconfiguration/契約/context/計画由来を検証するauthorityとadmission lockを必須とし、同じschedulerのclaim、署名済みdispatch envelope、intent、V2 ownerを先に保存してからproviderを起動する。要求hashはhost envelope全体であり、raw JSON-RPC frameのhashとは区別する。固定profileのmodel/effort/account、実効thread設定とcatalogを照合し、固定検証、owner終了、lease解放まで接続した。成功は`ready_for_review`かつ`acceptedBy:null`まで。ACK喪失、停止不確定、検証不明は元成果・guard・leaseを保持し、自動再送しない。

`TaskExecutionOwner`のV2はconfig/binding/claim/attempt/intentとimplementer/verification子を同じ保存先へ固定する。既存`HumanReviewProofStore`の鍵へ別HMAC domainでserver観測を署名し、単一link・正確なbytes/hash・scopeを再読でも確認する。人間の承認やprovider自身の署名とは扱わない。receiptは`task-execution-<uuid>.json`へ分離し、既存人間承認catalogの件数上限に含めない。保護storeのnative no-replace publicationを厳密なprefix分だけ拡張し、helper fingerprintを更新した。raw account/email/quotaを診断証拠へ複製しない。

独立レビューで、待機Taskの契約/計画差替え、承認catalogとの衝突、permission hashと実効policyの未接続、明示effortの観測欠損、dirty/baseの未確認、setupとTask計画のaccount匿名化鍵の混同、ignore対象データの見逃し、dirty成果での再読順序を指摘・修正した。元setupのaccount authorityはTask計画proofと分離する。V2 snapshotの全contractと計画artifact bytesを照合し、原文contract hashとsnapshot JSON bytes hashも区別する。再読・署名確認を先に行い、既存attemptの再送を拒否する。新dispatchだけroot identity/Git base/cleanをadmission内で繰り返し確認する。

`taskExecutionPolicy.ts`のserver-owned `code-workspace-v1`のID/hashだけを解決し、model変更でpermissionや枠を変えない。個別pathは固定検証で判定し、native tools/MCP隔離や外部brokerのOS containmentは保証しない。初期対応では既存ignore対象fileを開始前に保留し、worker/固定検証後のignore生成もverifiedにしない。依存物や生成物の一般的なallowlist/inventory保護は残件であり、任意の通常repoへ対応したという主張ではない。

### 検証

- 途中の広範囲16ファイルは153件中149成功・3失敗・1 skip（113443.8434ms、actual exit1）。3失敗は旧authoring/分解/後続作成の固定検証が深いTEMPでunknownになるもの。短い専用TEMPで同じ単一fixtureが正常化することを確認し、利用者ファイルを削除せず再実行した。長いpathでの一般対応は未確認のまま残す。
- その後の関連16ファイルは156件中155成功・1 skip・失敗/取消0（222191.2864ms、actual exit0）。V1 authoring/分解/後続作成、署名承認pointer復旧、共有枠、新旧ledger/owner、Task config、account/clientを含む。102件のserver receiptがあっても人間承認の復旧が通る。skipはEのfixture filesystemが大小文字を区別せず、case-sensitive directoryの既存試験を実施できない1件。成功へ含めない。ログは外側workspaceの`.qa-temp/rc165df/regression.log`。
- 最後のignore保護・再読順序の追加後は、runner/receipt 2ファイル22/22成功・失敗/取消/skip0（17430.2755ms、actual exit0）。実際にallowedPathをdirtyにした合成workerで再送拒否とreceipt改変拒否を確認した。既存ignored fileの保持、新しいignored fileでのunknown保留も含む。ログは`.qa-temp/p240c4c/final.log`。広範囲結果と重複件数を加算せず、最後の変更はV2 runner/policy/testだけでV1は再変更していない。
- client型検査・server build・Vite build・通常Git設定での差分検査は成功。C空き0.00GiB、E約129.96GiB。npmを使わず既存Node/local binaryを用い、試験TEMP/TMPとログをEへ置いた。Vault正本`phase2-spec.md`のhashは`c2c9b19fa3e3063ed90626f2124ba500e3d56b5f9982dde92a91aafa0b8de556`のまま。

今回の新V2 providerは合成client/起動factoryで、実provider/model、GUI、実機、人間受入は0。native署名publicationと旧固定検証ではWindowsの実ローカルprocessを確認しているが、実モデルでのV2成功へ換算しない。production serviceはV2 writerのopt-inを渡さない。元署名authority/authoring、統括provenance、service/pump/review/result、復旧UI、一般的なtool・ignoredデータ保護と実provider確認が残る。[実装境界](negi-teams-task-model-binding.md)を次工程へ引き継ぐ。既存dirty work・Vault・認証・グローバル設定を保持し、commit/pushなし。常用合格と全75要件・Phase 0〜8のゴールはACTIVE。

最終差分の独立再読に、この限定変更の未解決の具体的指摘はなかった。レビュー担当はコード変更・試験実行をしていない。上記の本番接続・実利用・隔離等の残gateを解除した意味ではない。

## 2026-10-09追加: CR-03のscheduler・実行台帳の参加者

同じscheduler JSONLへ`negi-scheduled-task/2`と固定版headerを追加した。logicalRole、worker枠、code用permission policy、config/binding hash、accountを保持し、V1と同じcapacity・checkout/resource競合で扱う。unknown中は枠を保持し、model変更で枠を増やさない。主担当レビューで、重複keyがV2 header照合を省略できる不備を修正し、未接続のV2 revision revalidateを明示保留にした。

既存run.jsonlの読取・lock・append/fsyncを`taskJournal.ts`へ共通化し、V1 bytesと既存のproof確認を保持した。旧ledger/reducerはV2 headerを拒否する。新`VersionedFileTaskLedger`はcreateの全binding、dispatch intent/直前state/要求hash、固定profile由来の要求設定、別eventのprovider観測を記録する。要求/観測model・effort・provider・accountを分け、未観測effortはnullのまま保持する。独立レビューで観測providerとresponse hash/証拠参照の欠落、およびthread/turn bind・completionに証拠確認がなかった問題を修正した。実ID/成果参照をreceiptへ保存し、bindingとidentity/completion・観測・固定検証・操作承認・照合・人間受入等のtrusted callbackは再読時にも必須。合成callbackを本番署名の証拠へ換算しない。

identity/completionの追加修正前の関連14ファイルは137件中133成功・4 skip・失敗/取消0（97604.9306ms、actual exit0）。skipはnative調査の強制MCP隔離不足により既存で保留する4件で、成功件数へ含めない。旧Task runner/service、操作承認、review、revision、停止/照合、shared capacityと新schemaを確認した。最後のV2 schema修正後、新旧ledger/scheduler 4ファイルは30/30成功・失敗/取消/skip0（767.085ms、actual exit0）。ID/成果の改変、identity/completion verifier欠損を追記・再読双方で拒否する。先行単独・worker試験との重複は加算せず、最後の変更はV2 ledger/testだけで旧経路は再変更していない。Cドライブ空き0GiBでnpm起動がENOSPCとなったため、ローカルNodeで検査を実行し、子試験のTEMP/TMPとログをEへ置いた。全体回帰ログは外側workspaceの`.qa-temp/cr03-participants-80786217fc344efaaf47f2e430cfda50.log`、最終限定ログは`.qa-temp/cr03-receipt-eb72f9b1a3b94183866184ff738b69b1.log`。型検査、server/client build、差分検査も成功した。

修正後の独立再読に、この限定差分の未解決の具体的な指摘はなかった。レビュー担当はコード変更・テスト実行をしていない。これは一時repo・合成provider/evidenceの検証で、新しい実provider/model・GUI・実機・人間受入は0。production serviceはV2 writerのopt-inを渡さず、署名/authoring、planner provenance、lazy adapter launchのrunner、owner、復旧、結果画面の本番接続は未完了。schedulerと台帳のsettle/reconcile証拠の連携もその接続条件。intentを実process/RPC前へ置いた実経路の証拠はまだない。既存Vault・認証・グローバル設定とdirty workを保持し、commit/pushしていない。常用受入と全体ゴールはACTIVE。[残gate](negi-teams-task-model-binding.md)を次工程へ引き継ぐ。

## 2026-10-09追加: CR-03のTask固定版と新旧設定の境界

`taskModelBinding.ts`にimmutable binding、canonical hash、role pinの解決/照合を追加した。`LocalProjectConfiguration.resolveTaskModelSettings`は既存writer内で現在の署名済み設定hashとactive projectを確認し、Task override > project > globalで両roleを解決する。同じprofile/modelをcoordinatorとimplementerへ使え、設定変更後も以前に返したpinは変わらない。古い設定hash・account/capability不一致はfallbackせず拒否する。

`taskExecutionConfig.ts`のV2 readerは、旧astra/sol/lunaキーを持たず、binding、adapter launch、context file/hash、署名済み計画参照と固定検証を照合する。旧parser・worker/contract・approved-plan・prepare/submit/execute/verifyは、旧キーを併記した新形式も実行前に拒否する。共通のpath/検証検査を抽出し、V1の項目順・省略規則・署名原本を保持した。

主担当レビューで、global pinの照合が同じ設定内のproject優先を無視できる不備を修正した。照合は元のregistry版に対する実際の優先順位でpinを作り、canonical全体を比較する。catalogのprofile検査だけでpin全体を検証したと誤解しないようAPIも分離した。修正後の独立レビューに追加の具体的欠陥はなかった。レビュー担当は試験を実行していない。

最終runtime変更後の関連9ファイルは59件中58成功・1失敗・取消/skip 0（232750.5411ms、actual exit1）。失敗は`vaultTaskContract`の一時Git cloneがCドライブ容量不足で停止したもの。確認時の空きはC約0.02GiB、E約130.38GiB。利用者ファイルを削除せず、子試験だけTEMP/TMPをEの専用directoryへ変更し、該当ファイル3/3成功・失敗/取消/skip 0（15120.0652ms、actual exit0）。先行15件・単独試験・再検査の重複件数は加算せず、最初の59件を全成功へ書き換えない。Eの試験ログは`.qa-temp/cr03-binding-011ed101c0c54da3843294925e0cd126.log`（外側workspace、Git差分外）に保存した。型検査・server/client build・差分検査も最終runtime変更後に成功した。

検証は一時repo/Vault、署名receipt、合成clientを使う。新しい実provider/model turn・GUI・実機・人間受入は0。純粋parserは実contract/context bytes、permission policy、統括の実turn/settings、provider executableのauthorityを認証しない。V2 Task writer・runner・scheduler・owner・復旧への伝播は未接続で、実行適用のgateは解除していない。[実装境界](negi-teams-task-model-binding.md)を次工程へ引き継ぐ。既存Vault・認証・グローバル設定・元のdirty workを保持し、commit/pushしていない。常用受入と全75要件・Phase 0〜8のゴールはACTIVE。

## 2026-10-09追加: CR-03のaccount metadata照合

[Task固定版の実装境界](negi-teams-task-model-binding.md)。saved-setup統括の通常起動で、backendのaccount IDを既存setup鍵のdomain分離HMACで匿名化し、catalogへ参照だけを渡す。catalog取得前、thread開始前、開始後の参照が一致し、返却providerがOpenAIである場合だけverified account付きcatalogを作る。ID欠損・旧protocol・最初の読取失敗はroute-only、既知参照の変化や後続読取失敗は起動保留とする。raw ID/email/plan/token/quotaはsetup/Vaultへ保存せず、RPC/callback例外・遅延応答・account通知の診断出力にも本文を出さない。

ローカルCLI 0.160.1から生成したプロトコルで`accountId`の供給元と欠損可能性を確認した。これは実accountの取得成功の証拠ではない。新しい認証ファイルや鍵DBを作らず、モデル設定は引き続き`appliedToExecution:false`。過去residentのaccount所有や全Taskの送信先を、この起動時metadataだけで証明しない。

独立レビューでは、residentのaccount/provider照合が`completed`保存後だった問題と、legacy setup鍵がHMAC導出途中に差し替わる競合を修正した。新residentの照合をconversation transaction内へ移し、送信後の不一致は`needs_reconciliation`で保持する。鍵は導出後も同じfile identityとbytesを確認する。修正後の独立再読に未解決の具体的な指摘はなかった。レビュー側は試験を再実行していない。

レビュー修正前の関連4ファイルは77/77成功・失敗/取消/skip 0（6967.5648ms、actual exit0）。最初は76件中74成功・2失敗で、合成protocolのwire保存先が初期化前に存在しない試験不備を修正した。resident保存の追加試験では、runtime inventoryの未準備とturn root未作成というfixture不備を順に修正した。最終runtime修正後、この専用試験は1成功・失敗0・名前指定で他27件除外（109685.0982ms、actual exit0）。安定accountの正常完了と、account変更・provider不一致の照合待ちを確認した。重複する試験結果は合算しない。

最終の関連5ファイルは92/92成功・失敗/取消/skip 0（117336.128ms、actual exit0）。`providerAccountReference`、`appServerClient`、`modelRegistry`、`codexAppServerBrain`、`projectConfiguration`を実行し、上記resident回帰試験もこの全件結果に含む。鍵/ID/providerの分離、鍵の途中差替え・link拒否、ID欠損、account変更、返却provider不一致、RPC/callbackエラー・遅延応答の秘匿、署名付き設定の保存・復帰を確認した。署名済みsetupから参照を取得しcatalog previewへ渡しても、setup/Vault bytes・モデル状態が不変である試験を含む。先行77件と単独試験を加算しない。

最終runtime変更後の型検査・server/client buildはactual exit0。今回の新しい実provider/model turn、実account取得、GUI/実機、人間受入は0。既存Vault・認証・グローバルCodex設定を変更せず、commit/pushしていない。

Task契約・署名・scheduler・台帳・owner・復旧へのV2 binding伝播と、新形式Task writerの解禁は未完了。全参加者gateと、統括turn/settingsへ束縛した計画由来を揃える経路を整理した。常用受入と全75要件・Phase 0〜8のゴールはACTIVE。

## 2026-10-09追加: CR-01証拠台帳とCR-02モデル登録の保存基盤

[常用化の証拠台帳](negi-teams-readiness.md)へS01〜S12の既存証拠と未完了を対応付けた。CR-02ではmodel/effort/adapter/account routeの登録版、global/project別のrole binding、利用可能なmodel catalogとの照合を追加した。model名とeffortを固定enumへ増設する必要はない。通常の統括起動で取得済みのcatalogをコピーし、認証付き設定APIから登録・割当を保存する。追加のprovider processやmodel turnは起動しない。

保存先は既存の署名付きproject configurationのV2。V1の初期setup・Task config・旧revisionのhashを保ち、CAS、writer lock、pending publicationと明示回復を引き継ぐ。登録済みprofileは削除・書換えできず、設定変更は新しい版、割当の復帰は保持した旧版への参照で行う。profileへ権限・tool・API keyを混ぜる入力を拒否する。独立再レビューで見つかった未登録resident参照と能力証拠の扱いを修正し、再読で追加の具体的欠陥は確認されなかった。

実行適用は未接続で、APIとstartup metadataは`appliedToExecution:false`を返す。native account routeの別名をaccount同一性の証拠とは扱わず、CR-02追加時点のnative登録は`route-only`とした。resolverはこれを実行拒否する。後続のCR-03 account metadata接続は上の記録を参照。Task契約・署名・台帳への固定版伝播、CR-04のresident authorityとM3設定UIは未接続。native調査の開始保留は維持する。

### 今回の検証

- 最初の関連4ファイルは52件中50成功・2失敗。新しい試験の復元execution IDの想定と`readdir` importを修正した。この結果を最終実装変更後の全件成功とは扱わない。
- 独立レビューの修正後、model registryとproject configurationの2ファイルは21件中20成功・1失敗（失敗は既存fixtureの`template.md`を空directoryと想定した試験）。試験を変更前の一覧・template bytesとの比較へ修正し、そのHTTP試験だけを再実行して1成功・失敗0・名前指定で他11件除外。重複件数は合算しない。
- catalog observerの合成protocol試験は最終runtime変更後に単独再実行して1成功・失敗0・名前指定で他24件除外。catalogのコピー、observer例外時のthread保持、明示入力前のturn未送信を確認した。
- 型検査とserver/client buildは最終runtime変更後にactual exit0。今回の試験は合成catalog/protocolと一時repo/Vault。実model・実account catalog・新GUI・実機・人間受入の試験ではない。commit/push、既存Vault、認証、グローバルCodex設定の変更なし。

CR-02の登録保存基盤の進捗であり、役割割当による実Task実行、Codex代替の常用合格、全75要件・Phase 0〜8の完了は未達。全体ゴールはACTIVE。

## 2026-10-09: 常用化計画とモデル分離の設計更新

[Codex代替の常用化計画](negi-teams-codex-replacement-plan.md)に実装順M0〜M7、作業単位CR-01〜16、代表シナリオS01〜S12と常用受入基準を追加した。[モデルと役割の設計](negi-teams-model-role-design.md)ではprofile/binding、権限・枠の分離、固定版、次実行からの切替、旧版への復帰、保存互換の方針を定めた。既存73要件とPhase 0〜8を保持し、NT-074〜075を追加して計75要件とする。

この更新は文書のみ。runtime・モデル割当UI・追加provider・新しい実試験の完成ではない。以下の実装証拠は各記録時点の範囲として保持し、過去の「73要件」は当時の件数を表す。Codex代替の常用受入・全Phase完成は未達。

## 2026-10-04追加: Task環境の旧起動迂回とMaterial画面の操作

[起動経路・検証・残条件](negi-teams-managed-dispatch.md)。legacy保存でもTaskカタログ/setup rootを指定したホストは契約を通る実行を使う。旧HTTP7経路、WSの追加/入力/要約、直接helper、固定担当の混在・複数統括を実行前に拒否し、サービスの開始保留から旧起動へ戻さない。独立したTask未設定の互換ホストは維持する。無観測のPTYをschedulerへ登録したという意味ではなく、管理ホストの旧迂回を閉じる変更である。

独立レビューで複数の統括が単一sessionを上書きし、先のprocessを終了管理から外す問題を修正した。関連30件成功に続き、最終の境界6件成功。実HTTP/WSと起動前sentinel、共有枠を使う合成チャット、設定未完了/破損/単独旧担当/混在/複数統括/独立互換を確認した。30件の途中に統括数制限を追加したため、最終変更後の全件実行とは扱わず、重複する6件と合算しない。型検査・最終build・差分検査が成功した。

compiled通常serverとCookie認証のGUI7ケースで1440/375/320pxの明暗、追加操作非表示、Taskの深いリンク・契約のキーボード・reload、互換dialogの取消を確認した。空状態の文末2文字だけの折返しも均等化した。横超過/overlay/console/page error0、実model/PTY開始0。私有server/browserは終了。Browser plugin not availableのため既存Playwrightを使用し、画像/ログ/失敗した合成fixture/selector試験は公開差分外に保持した。

native Luna調査の構造的隔離、実Astra→Sol→受入→Astra、外部旧process/別writer、実機と人間受入など残条件を維持する。NT-010/073の進捗であり、全73要件・Phase0–8のゴールはACTIVE。

## 2026-10-03追加: 通常TaskのPolicy固定とMaterialでの出典表示

[方式・明示設定・検証範囲](negi-teams-phase7.md#2026-10-03-通常のluna-taskへの固定版接続)。通常Luna Taskとauthoring profileへ`lunaPolicy: "approved-policy/1"`を明示した場合だけ、署名済みPolicy authorityを接続する。Astra前に一度だけ選択し、既定/選択profileとPolicy ID/hashをcreate台帳へ保存する。rollbackは次runだけへ適用し、保存済みレビューと結果不明の照合・終了も元pinを保持する。該当activeのcatalog/evidence欠損は既定へfallbackせず停止する。明示指定・write・権限・固定検証は選択対象を広げない。

未登録/非active authoring profileの将来worktreeを含む全固定rootと、Policy config/authority/比較根拠を分離した。独立監査のcatalog fallbackと将来root漏れを修正し、追加再監査に未解決の具体的指摘なし。最終関連14filesは111/111成功・失敗/取消/skip0、型/build成功。通常service接続・署名済み合成版・rollback・再起動・レビュー・結果不明照合/終了・改変とroot overlapを確認した。

M3 Taskの契約詳細で選択effortと「調査の設定」を表示する。compiled通常serverのGUI8case、1440/375/320px・両テーマ、キーボード/48px/更新/restart、横超過/console/page error0、HTTP409・要求未作成・scheduler不変を確認した。Browser plugin not availableのため既存Playwright、証拠は公開差分外。native研究holdは解除しておらず、model turn0。実モデルへのPolicy適用・利益・人間承認、強制隔離、実機safe-area/keyboardと全Phase0–8/73要件の受入は未完。ゴールはACTIVE。

## 2026-10-03追加: native調査の保留とMaterialの読取継続

[Luna調査の開始保留](negi-teams-luna-tasks.md#2026-10-03追記-native調査の開始を保留する)。Codex 0.160.0の設定再読込競合を私有CODEX_HOMEの実CLIで再現し、model turn0・元設定不変・Job終了を確認した。検査後の未知MCP起動を防ぐ強制policyが未対応のため、native研究のprepare/execute/clientと旧scheduled helperは実行枠・成果作成前に無条件holdする。通常write、metadata照合、保存済み成果のレビューは維持する。独立監査の2指摘を修正後に未解決の具体的指摘はなかった。

通常TaskのM3画面は開始不可の理由を先に示し、同じTaskの更新中もpane・契約開閉・focusを保持する。最終GUI8case、明暗1440/375/320px、48px、横超過/console/page error0、HTTP409と要求/owner未作成、scheduler不変、通常Taskへの切替を確認した。関連51件は47成功・4件PENDING skip・失敗0、型/build成功。全件試験は途中停止のため全成功へ換算しない。実model研究・強制policy・approved Policyの通常接続、実機/人の受入とPhase0–8全体は未完。ゴールはACTIVE。

## 2026-10-03追加: Material 3の細幅と状態案内

[狭い画面の見出しとTaskの状態案内](negi-teams/material3-expressive-ui.md#2026-10-03-狭い画面の見出しとtaskの状態案内)。共通の見出し/操作/chipをカード内で折り返し、スマホの作業段階を2列へ調整した。Taskでは現在の状態と次の操作を先に読み、内部の記録は展開して確認する。Task/原因変更時は閉じ、同じ記録の更新では展開を保持する。

最終型検査/build/diff checkと既存認証/会話表示85/85がactual exit0。GUI92項目成功、1440/375/320px各明暗の契約案/Task/レビュー、実テーマ切替、Cookie認証付きの契約確定・署名受入/取消・再起動、キーボード、記録の更新/切替/安全なテキスト表示を確認した。横超過/overlay/console error・warning/page error0、編集した2ソースの試験前後SHA一致。model結果は合成、過渡状態はcontrolled HTTP payloadで、実provider/model/Jev・実機・人の受入・CI成功の証拠ではない。全73要件・Phase0〜8と全体ゴールはACTIVE。

## 2026-10-03追加: Luna調査Task・成果レビューとMaterial 3画面

[Lunaの読み取り専用Taskと成果レビュー](negi-teams-luna-tasks.md)。明示したresearch契約とLuna設定だけをAstra→Lunaの共通schedulerへ接続し、正確なrole・read lease・別Context Pack・固定成果・変更ゼロ検証・native Job終了を記録する。専用成果manifest・部分保存回復・署名付き受入/取消・再起動・元Astra通知を接続した。raw/template契約案の確定はresearch classとLuna profileを維持し、通常Taskと並列CLIへ登録できる。単一Vault CLIは引き続きレビュー未登録と表示する。研究成果はコード統合/修正版/baselineへ渡さず、後続は新しい契約にする。

research専用processは18featureとwebを無効にし、effective configが成立してから空のMCP inventoryを照合する。CLI 0.160.0と正規実行ファイルをprepare/各provider起動/中断照合で確認する。Windows Job確認が必要なため非Windowsは起動前に保留する。既知の最終回答が12KBを超えれば決定的に失敗を記録し、固定metadataの事前20KB確認でレビューの全文100KB上限を守る。先行の実CLI metadata確認は継承MCP6件を検出して保留し、inventory/thread/turnを要求せずJob終了を確認した。今回の実model調査成功を示すものではなく、専用tool-free profileとapproved Policyの通常Task選択は残る。

最終関連18 filesは179件中178成功・失敗/取消0・skip1（WindowsにPOSIX executable permissionがないため、881348ms、actual exit0）。その後追加した別fileの承認済みLuna直接実行/過大契約開始前拒否の2/2も成功。既存352 filesのsrc/scripts/test SHAは試験中不変で、追加はこの2件のtest fileだけ。型検査/build/差分検査成功。先行基盤106/106や修正前の試験結果へ合算しない。独立再レビューで具体的な未解消指摘なし。

M3の通常compiled serverを実認証で操作し、1440×1000・375×812・320×780、深いリンク、契約確定→Task、レビュー→受入→再起動→取消、原文変更時の保留、研究専用の統合空状態、ダークテーマ/減動作/キーボードを確認した。20項目成功、横overflow/framework overlay/console error・warning 0。待機/調査中/照合のLuna表示はcontrolled HTTP payloadで確認。モデル結果は合成で、実model turn/Jev・実機・CI成功の証拠ではない。ignored/transient filesystem変更・同一ユーザー外部processの完全隔離、tool-free profile/Policy接続、旧binary混在対応と全利用者受入は未完。全73要件・Phase0〜8と全体ゴールはACTIVE。

## 2026-10-03追加: L1/L2と現在の知識承認

[Context Packの再利用と知識の失効](negi-teams-context-cache.md)。通常のTaskへL1解析/L2 Packを接続し、原文・依存・公開範囲・署名済み承認・ロード済み処理コードを確認する。pending revokeはactiveノートが未変更でも次の作業へ渡さない。更新/削除/名前変更と現在条件の相違で派生entryを失効し、過去の固定実行Packは保持する。Windowsの登録・同時実行・差替え・削除を保護し、cache破損や保守失敗時は正本を使う。独立レビューで見つけた完全一致・directory identity・処理版の競合を修正した。

独立レビュー修正と、warm L1/返却前のローカル出典確認の追加後の最終検証はPython57/57成功（6.016s）、関連TS4ファイル38/38成功・失敗/取消/skip 0（127918.078ms）、型検査・ビルド・diff checkが全てactual exit0。実行中のsrc/scripts/test 330ファイルのSHAは一致し、build済みのM3 client CSS/JSは直前と同じasset名、clientソースの変更は0。出典確認だけの独立再レビューにも追加の指摘はなかった。今回の新しい実モデル/Jev turnは0。全73要件・Phase0〜8はACTIVE。既存PackへのUI上の失効通知、破損派生物/過去証拠の削除管理、大規模検索、実機、人間受入は完了していない。

## 2026-10-03追加: 固定検証と元Astraへの結果配送

[実装・検証・残る条件](negi-teams-verification-handoff.md)。Sol終了後にランナーが固定検証を呼び出す担当を入力に明示し、modelの成功申告と機械検証・人間受入を区別した。結果更新とMaster入力の保存保護の順序をnative→reviewへ統一し、同一保存登録の統合レビューを照合する。異種native rootの同時統合は未実装の残条件として維持する。

独立した実Codex 0.160.0 QAは、Astra案1件→画面で確定・開始→Sol実装1回→固定検証passed→M3レビュー・結果カード→同じAstraの明示入力に通知添付・回答→再起動後completed保持まで確認した。人間受入は未実施、追加Task・再送なし。観察script最後の一覧API項目誤認でexit1だった原記録を保持し、元111ファイルSHA不変・dispatch 0の追加読取でTask詳細、使用枠0、clean native auditを確認した。観察script全体の成功やproduction releaseとして扱わない。

独立再レビュー修正後の最終関連9ファイル88/88成功、失敗/取消/skip 0（866575.5366ms、actual exit0）。型検査・ビルド・保存された実成果の追加読取もactual exit0で、実行中のsrc/scripts/testのSHAは一致した。先行73件/19件を合算しない。全73要件・Phase0〜8の全体ゴールはACTIVE。

## 2026-10-03追加: 契約案の元会話へ結果を返す

[契約案を作った会話への結果通知](negi-teams-master-task-tools.md#2026-10-03追加-契約案を作った会話への結果通知)を通常のTask/統括へ接続した。Task画面から開始した事実はbrowserとして保持し、署名済み契約承認の作成元を別に照合する。同じ会話へMaterial 3の通知と参照を表示し、次の明示入力に現在と一致する固定結果を一度だけ渡す。通知だけではturnを起動せず、人間受入も行わない。legacy Masterでも別threadの通知を混ぜない。

### 検証の順序

- 関連8ファイル151/151成功、失敗/取消/skip 0（368972.8038ms、exit 0）。型検査・ビルドも成功し、実行中のsrc/scripts/test 323ファイルは一致した。この後、登録ツール定義の文言を直前の公開版と同一へ戻し、Taskの事前確認表示を修正した。151件をこれら最終変更後の全件実行とは扱わない。
- 事前確認の専用テスト1件成功（他の22件は名前指定による除外）。同じserviceの進行表示、同じ要求の重複実行なし、別readerの照合待ち、実行1回を確認した。限定した独立再レビューで指摘はなかった。
- 最終のTask service/作成済み結果/結果保存の3ファイル38/38成功、失敗/取消/skip 0（79037.9057ms、exit 0）。登録済み8ツールの定義・schema・配列順が直前の公開版と同一であること、型検査、ビルドも成功した。実行中のsrc/scripts/test 323ファイルの一致を確認した。先行する151件との重複は合算しない。client assetsは`index-CvLJ6iRB.css`/`index-BZfQJqL-.js`。
- 後続の診断記録は、prepare、submission前、submission後、partial journal、結果読取の停止という5件の障害注入で確認した。失敗記録は読取より先に保存し、登録intentの状態はunknownとする。生message/path/tokenはhashにも含めず、固定のstage/codeだけを分類hashにする。独立再レビューの2指摘を修正後、追加診断に新たな指摘はなかった。既存の結果読取が停止した場合のadmission保持と、preflight要求の明示回復は残る。
- 診断修正後の同じ3ファイル43/43成功、失敗/取消/skip 0（81748.2384ms、exit 0）。8ツール定義の一致、型検査、ビルドも成功し、実行中のsrc/scripts/test 323ファイルは一致した。先行38件/151件との重複は合算しない。

最初の隔離した実provider試験は、実Astraの案保存後、Taskの事前確認中に停止した。保存した要求だけがありledger/scheduler entryがまだ無い状態を「照合待ち」と表示していたため、QAの観測側が終端と誤認してサーバーを終了させた。TaskのSol attempt/submitは記録されておらず、Solの失敗とは扱わない。その要求を再実行していない。修正後は同じserviceが所有する事前確認だけを実行待ち/liveとして扱い、別readerと再起動後は照合待ちを保持する。

この最初の契約案には、Astraの「保存で終える」という段階の指示が、後のTaskの実装も禁止する境界として混ざっていた。QAがその矛盾を確定前に確認しなかったことも手順の失敗として残す。署名済みの旧契約を改変せず、次の独立した隔離試験ではAstra段階とSol実装の許可を依頼文で区別し、契約の禁止事項を確定前に確認する。

二つ目の隔離試験では、実Astraの契約案保存と、画面での境界確認・確定・Task開始を観測したが、要求保存から約7.47秒後に事前確認失敗となった。Taskのscheduler intent/entryとSol attemptは0。後の読み取り診断では、同一configの署名/固定契約/検証範囲/出力先/実CLI認証が通り、compiled `prepareVaultRun`も489msで成功した。保存済みschedulerへ正確なsubmit eventを純粋に適用しても成立した。元の汎用エラーから例外原因を復元できないため、一時的なlock/guard/I/O等のいずれかとは断定しない。再起動・同じ要求の再投入で成功へ書き換えていない。

この二つ目の観測scriptはpreflight_failedを終端条件へ含め忘れていた。Taskの失敗、attempt 0、使用枠0を保存してから当該QAサーバーだけを終了し、browserと観測processの終了を確認した。最終scriptの通信切断エラーを製品の失敗原因には換算しない。別の隔離した診断ではcompiled通常サーバーの実認証/prepareとsubmitが成功した。診断用executeはprovider処理を明示拒否したためqueuedのままで、scriptの待機期限超過は手順側の結果として保持する。実モデル処理は0であり、Sol成功や通常の実行一巡の証明ではない。

実Astra→Sol→成果レビュー→Astraでの結果伝達という一巡は、今回の実provider試験では未達である。現在確認済みの実装/合成テストをこの一巡や人間受入へ置き換えず、新しい診断記録を今後の照合に使う。最初と二つ目の失敗要求は保持し、自動再送しない。

### 最終のMaterial 3画面確認

保存済みの実Codex会話をcompiled通常サーバーで同じIDへresumeし、ログイン→作業一覧→チーム→実行前失敗の結果カード→「契約案を作った会話」→開始済みTaskの保持状態を確認した。Chrome1440×1000/375×812/320×812の明暗6画面で横幅がviewportと一致し、測定したTaskリンクは48px。320pxでは結果カード全体と二つの参照操作が入力欄・下部navigationより上へ収まることを画像で直接確認した。テーマ/幅変更中の未送信入力も保持した。これは失敗結果の表示と参照の確認であり、Sol成功結果の実provider一巡ではない。

最終のUI観測は59.1820秒（resume起動約45.2秒、画面操作約8.4秒）、exit 0。新しいthread/start、inject、model turn、chatSend、Task attemptは0。通知のdeliveryはpending、人間受入はnullのままで、既存の停止ログも保持した。予期しないconsole warning/errorとpage errorは0。browserと当該サーバーを終了してからnative runtimeを検査しclean、元fixtureのGitとVault仕様は不変。観測中のsrc/scripts/test 323ファイルも一致した。

一つ前のUI観測は画面操作後、起動中サーバーと別processの保存検査がnative guardで競合して失敗した。ロックを削除・横取りせず終了し、観測順序だけを修正して別記録で再確認した。Browser plugin not availableのため既存Playwright core/Chromeを使用した。今回記録したQAサーバー、provider root PID、観測processとその直接の子は終了確認済みで、既存desktop brokerは操作していない。これはWindows Job/外部brokerの全子孫の包含保証ではない。実行証跡・wire metadata・画像と失敗fixtureは公開差分の外に保持した。

全73要件・Phase0–8を維持する。今回の関連付けはNT-004/008/051/064/067/073の進捗であり、未知のprovider/部分作成の汎用照合・取消・再開、旧dispatchの全面移行、外部clientとの同時操作、Windows Job/brokerの包含、Jev全gate・日本語校正・残高上限、知識の競合/寿命/派生失効、政策の比較/承認/適用/rollback、変化中履歴の最新性/性能/保持/形式移行、実機safe-area/キーボードと利用者による受入は残る。ゴールはACTIVE。

## 2026-10-03追加: 実Codexの空会話とM3通常起動

実Codex CLI 0.159.2の空threadは、`thread/start`成功だけでは終了後に再開できなかった。[固定developer contextによる履歴保存](negi-teams-conversation-lifecycle.md#2026-10-03追加-実codexで空会話を保存する)を初回と明示切替へ追加し、ACK・identity・空のturn集合を確認してから完了を保存する。結果不明を自動再実行しない。旧版の完全な設定hashが一致する会話は履歴/記録を保持してresumeし、次の明示切替で新しい保存方式へ移る。旧版の再開不能な空threadは保留したままである。

### 最新の検証

- client/Brain/会話/通常起動の4ファイル79/79成功、失敗/取消/skip 0（785225.3307ms、exit 0）。実行中のsrc/scripts/test 321ファイルのSHAは一致した。その後の変更は旧版hash互換と専用テストであり、79件を最終互換版の全件再実行とは扱わない。
- 互換修正後の専用2/2成功、型検査・ビルド成功。保存済みの旧recordを維持したresume、次の明示切替での新hash、再起動後の同じ要求の照会、設定変更の拒否、再開不能な旧threadでstart/inject/inputが0であることを合成providerとBrainで確認した。authority署名やnative保存そのものの追加証明ではない。限定した独立再レビューに追加指摘はなかった。
- 最終ビルドの通常サーバー、Windowsのnative保存、実CodexとChromeを接続し、ログイン→作業一覧→チーム→入力前の空会話→サーバー再起動で同じIDのresume→M3確認のキャンセル→明示切替→未送信下書き保持→再起動で切替後の同じIDのresumeを確認した。実thread/start 2、inject 2、resume 2、モデルturn/GUI chatSend/Task/Jevは0。GUIのchatNewは確認後の1件だけ。
- 実Codexの準備/初回/切替後を含む観測は222.3156秒。最初の通常起動は約80.6秒、再起動は約42.2秒と40.4秒、確認/切替は約47.3秒であり、操作性能の改善を示すものではない。実行中のsrc/scripts/test 322ファイルのSHAは一致した。
- 1440×1000/375×812/320×812の明暗6画面で文書幅がviewportと一致し、送信操作は52px。PCの確認dialogと320pxの下端を直接画像で確認した。通常画面の予期しないconsole warning/errorとpage errorは0。意図したサーバー停止中のWebSocket接続拒否6件は別に保持した。native runtime inventoryはclean、元のfixture Git/文書/Vault仕様は一致した。
- QAのNodeサーバー3件、記録した実Codex root PID 3件、ブラウザーと親観測processは終了した。既存desktop brokerは操作していない。この終了確認はWindows Jobや外部brokerの全子孫の終了保証ではない。実行証拠、wire metadata、画像は公開差分の外へ保存した。最終client assetsは`index-CvLJ6iRB.css`/`index-BNK5AJMY.js`であり、今回の保存修正でUIデザイン自体は変更していない。

先行する応答未確認probeについては、同じcwdのactive保存threadを読取専用で照会し0件だった。未保存/archivedを含む作成不存在の証明ではなく、元の結果不明は成功へ変更しない。後続の互換診断は独立した一時cwdで実施し、モデルturnなしで失敗再現、空items拒否、固定developer履歴の保存と同じIDのresume、製品clientの初回/切替後のresumeをそれぞれ記録した。

これで実providerの空会話metadataの保存・再開・明示切替は確認できた。実Astra→Sol→レビュー→Astra継続という作業全体、未知の作成結果の汎用修復、全面dispatch移行、外部clientとの同時操作、Job/broker、規模/性能、実機safe-area/キーボードと人間受入は残る。全73要件・Phase0–8のゴールはACTIVE。

## 2026-10-03: 常駐統括の会話保存・再開とM3確認

[会話ライフサイクル](negi-teams-conversation-lifecycle.md#2026-10-03-常駐codexの会話を保存再開する)を、保存済みsetupのindexed通常起動へ接続した。初回threadの永続記録、同じthreadの再起動resume、idle時の確認付きrotate、要求IDを保持した再接続照会、起動保留中の`/storage`読取を実装した。provider待機ではMaster ownerを保持して共有root guardを解放する。完了の保存前は確認済みの会話ID・表示・下書きを保持し、表示ログの欠落を境界不存在の証明に使わない。

この限定構成のCodex「新しい会話」は未有効化から実装済みへ進む。以下の検証は実provider確認前の記録であり、再開/切替のmetadataは上記の追加検証へ更新された。旧Master/CLI/PTY/MCPの全面移行、外部の同権限clientによる同じthreadの操作、unknown処理の汎用修復、Job/broker、規模と性能、実機と人間受入は継続する。全73要件・Phase0–8のゴールはACTIVE。

### 今回の検証

- 関連9ファイル244/244成功、失敗/取消/skip 0（842420.9935ms、実際のexit 0）。実行中のsrc/scripts/test 324ファイルのSHA一致を確認した。先行する並列試験は243件中241成功・通常起動の観測期限超過2件で、成功へ合算しない。試験を直列化し、fixtureの観測上限を60秒から120秒へ変更した。製品の待機・処理速度を改善した証拠ではない。
- Windowsのnative保存、実サーバー/子processの合成providerで、初回保存、同じthreadの再開、切断後の同一要求照会、重複/古い要求の拒否、provider待機中の別scheduler追記、未知の戻り値、第一stage前のowner保持、履歴欠落/重複、provider ID変更後の保存失敗でも旧表示を保持することを確認した。未認証GET・不正UUID・POSTを拒否し、保留中の状態照会で新しいRPCを呼ばなかった。
- ビルド済みChrome画面でログイン→作業一覧→統括→確認のキャンセル/Tab循環/Enter/Escape→空会話への切替→下書き保持→同じ要求の再読→再起動resume→結果不明→保留再起動→保存状態の同じ要求照会を確認した。GUIの合成送信2件、正常切替1件、不明な切替1件。初回を含む合成thread/start 3件、resume 1件。保留再起動のprovider要求0、Task/Jev/実モデルturn 0。破損した別Masterの保留IDでUIを塞がないことも確認した。
- 244件の後は、2ファイルの表示文と確認カードの順序だけを調整した。保留要求のカードを保存状態画面の上部へ置き、通信失敗と未確定結果の案内を日本語で揃えた。型検査・ビルド成功。最終の読取専用Chrome確認では1440/375/320pxそれぞれの明暗で横超過0、同じ要求の操作48px、reduced motion 0s。320pxの確認操作bottom616.27px < 下部navigation top740px。通常起動のチャット送信bottom712px < navigation top740pxも確認した。
- 最終の読取確認でprovider launch試行0。通信失敗で古い進行リンクを隠し、要求IDを保持し、再読と再読み込みで回復した。予期しないconsole/page errorは0。サーバー再起動中の接続拒否5件と、二つのGUI確認区間の意図したGET中断各1件は区別する。Browser plugin not availableのため既存Playwright/Chromeを使い、画像・合成記録は公開差分の外へ保存した。開始したQA browser/server/helperは終了した。

独立レビューで共有guardの長期保持、再接続時の要求取りこぼし、古い確認、履歴境界の欠落、保存前のprovider identity露出、異なるMasterの保留情報を修正した。最後の限定再レビューに追加の阻害要因はなかった。初期のprototype由来のtool limit回帰1件、観測期限超過、theme selectorとWindows file URL/quoteのQA手順失敗は別に保持する。

実providerのmetadata確認用probeは完了報告を得られず、成功として数えていない。モデルturnを呼ばないscriptだったが、空threadの作成結果は未確認であり自動再試行しなかった。所有する診断用nodeだけを終了し、既存desktop brokerは操作していない。実providerの再開/切替と外部brokerの終了保証は、合成プロトコルの成功で代用しない。最終assetsは`index-CvLJ6iRB.css`/`index-BNK5AJMY.js`。

## 先行記録: 登録済み保存先の通常起動

[保存済み設定のindexed通常起動](negi-teams-indexed-startup.md)を接続し、初回登録からM3作業一覧・統括チャットへ進む経路を実装した。サーバー専用の明示選択、既存root/index/Master idleの検査、登録済みscheduler、モデル/ログイン/設定版の保留を保持する。通常サーバー＋合成providerで送信1回と再起動時の自動再送0を確認した。関連60件、最後の画面・案内修正の13件は成功し、集合は重複する。PC/320/375px・明暗・キーボード・通信失敗回復・新しいTaskへの遷移はビルド済みGUIで確認した。

この接続で、保存済みsetupの通常起動callerは「未接続」から実装・合成検証済みへ進む。旧固定agentや任意Masterの移行、実モデル一巡、未知処理/残存lockの復旧、履歴規模と性能、Jev/Policyの校正・人の承認、実機受入と全Phaseの残条件は継続する。

## 追加: チーム端末のMaterial 3操作

端末ヘッダーと入力補助を共通tokensへ揃え、スマホは4列・2行、キーと終了操作は48px以上へ変更した。担当切替後に表示と異なるCtrl修飾が残る問題も修正し、切断・補助バー非表示で解除する。[設計と検証](negi-teams/material3-expressive-ui.md#2026-10-02-端末操作の共通デザインとctrl状態)。型検査・ビルド成功、関連74成功/1スキップ。ビルド済みUI＋合成HTTP/WS端末で1440/768/600/599/481/375/320pxの両テーマ、縮小した高さ420/480px、14件の入力・担当切替・切断/再接続を確認した。NT-067/068/073の限定的な実装・ブラウザ検証であり、実PTYコマンド、native phone、人の受入、Codex会話切替、Phase 0–8全体の完成ではない。

最新の追加は[元の会話の画面](./negi-teams-conversation-ui.md)。作成元と開始元を分け、Task・契約案・結果通知から特定turnの記録へ戻る。先行する[最初のプロジェクト設定](./negi-teams-project-setup.md)では、Taskが0件の状態から設定を確認・署名保存し、通常サーバーの再起動と実ChatGPT認証で新規Task・統括チャットへ進めた。[実コードでの分解・統合・後続実行](./negi-teams-code-integration-qa.md)の証拠も保持する。以下の経緯と末尾の追加節は時系列の証拠であり、過去の失敗・残条件を後の成功へ合算しない。

追加の[統括から登録Taskへの接続](./negi-teams-master-task-tools.md)では、通常Codex Masterに固定Taskの一覧・完全な契約の読取・同一schedulerへの委任を接続した。起動元は人間受入と別に保存する。実Astraの読取確認と関連TS45件は成功した。Material 3の320px/375px表示と48px角の停止ボタンも確認した。全件の並列試験では知識連携の待ち時間超過、次の試験では旧PTY配送の時間依存による失敗を観測し、直列試験でもPTY待ちとGitの時間切れが出た。全件の成功を今回の確認結果としては主張しない。旧MCP/PTYと常駐統括の全面移行は引き続き未完了。

旧PTY fixtureは固定sleepから描画・idle/busy・queue flushの観測へ変更し、合成heartbeatとテスト側の待機期限を調整した。製品の配送設定は変更していない。最終の関連34件は33成功・1起動待ちタイムアウトで、失敗した1件は個別再実行で成功した。型検査・ビルドも成功。これを全件の一括成功には換算しない。

通常Codex MasterのturnもTaskと同じschedulerへ計上した。入力とprovider ID、終了証拠を保存し、確認済みの終了で枠を解放、結果不明時は保持する。満席は未送信として入力を保持し、枠解放後に待機Taskを再評価する。関連87件・型検査・ビルドと、実Astra lowの読取1 turnの記録・枠解放を確認。既存Task・Vault参照ノート・二つのcheckoutは前後で変化しなかった。Material 3のエラー表示と受付までの入力保持を1440px/320px/375pxで確認。

追加でTask内Astraと常駐統括を計画1、Sol/Lunaを作業2の共通枠へ接続した。計画終了の証拠確認後は計画枠を解放して作業枠を待ち、checkout所有権を保持する。新規の合計既定は3、既存の合計上限は明示設定なしでは変更しない。設定変更は履歴へ追記し、下げた上限は新しい開始に適用する。関連73件と最終の追加確認26件、型検査・ビルドが成功。実Astra→Solの2 turnで待機・担当交替・案内文書1件・機械検証・枠解放を確認し、Task原ノート・仕様・READMEと基準SHAは一致した。Material 3の容量表示・待機中停止・再開を1440px/320px/375pxとダークテーマで確認。統括の照合・再開UI、完了通知、実機と全件回帰は残る。[設定と証拠の範囲](./negi-teams-master-task-tools.md#計画1作業2の共有枠)を参照。

| Phase | 実施して確認した範囲 | 受入に残る主な条件 |
|---|---|---|
| 0 基準 | 既存SHA・dirty状態・起動/テスト・認証/MCP/configの境界を記録。Windowsの標準テスト入口と配送fixtureを修正 | 実CLIのopt-in試験とPOSIX固有試験は別ゲート |
| 1 履歴診断 | 読取専用importerとローカルDB。269 source・700,674 eventの保存版、参照行・欠測・再取込・変化中入力を区別。合成16件とDB整合性を確認 | 変化中の約2.8 GBログと今後の増分、全履歴の最新性、成果の外部裏づけ |
| 2 Vault | ID/版/hashつきノート、検索、Context Pack、更新前hash、candidate/activate/deprecate。実VaultのTask/仕様/候補を利用。自由文から限定Lesson候補と明示知識承認を接続 | 既存派生Packの失効通知・大規模検索・同期競合 |
| 3 Astra→Sol | App Server接続・台帳・Task固定・隔離checkoutを実装。Task画面で実Astra→Sol、内容監査による失効、元成果を保持した同一契約の修正版Bの再検証・再起動を確認。固定Codex Masterの読取専用UI turnも完了。開始・停止・操作承認・固定差分レビューを接続 | 実成果の人間受入。旧worker/MCP経路のTask Contractと同一枠への全面移行 |
| 4 Luna・並列 | 単一schedulerとLuna/Solの読取並列を観測し、内容不良と機械条件の不一致を失敗として保持。別所有の2文書の実Astra→Sol書込を並行実行し、第三のclean checkoutへ統合・再検証。登録Taskの最新修正版も統合対象にできる。固定成果の選択・専用worktree・統合検証・レビューを通常UIへ接続し、停止・明示再開・署名付き受入・保存基準から後続契約まで合成確認。明示researchのAstra→Luna/read-only基盤・専用成果レビュー・署名付き受入/取消・通常M3 UI・部分保存/再起動復元を追加 | tool-free profileとapproved Policyの通常Task選択、実コードの競合解消・人間受入、全通常dispatchの同一枠化、checkout alias対策 |
| 5 Jev shadow | 7 gateのoff/shadowと利用台帳。送信レビュー済みの非機密fixtureで2成功・1不正応答を観測し、失敗は再送せず保留 | 日本語の人間ラベルとの校正、全gateの実フロー接続、外部アカウント残高の強制上限 |
| 6 レビュー | A→指摘→B→検証の台帳、Lesson候補、失効操作。Cookie認証付き画面で自由文を成果hashへ固定し、署名付き受入・取消を対応Task台帳へ反映。同一契約のローカル修正登録とjournalからの台帳復旧を実成果で確認。認証付き指摘→候補→別の知識承認→次のTask参照→失効を通常schedulerの合成Taskで接続 | 実成果の人間受入、workerによる修正版生成への通常経路、Lessonの複数事例照合・矛盾・寿命管理 |
| 7 政策比較 | 同条件のLuna medium/lowを2問で実比較。双方正答だが所要時間は1勝1敗。M3の比較・別の承認/適用・理由付きrollback、署名固定版と再起動を接続。候補モデル/effortと独立した比較の照合を修正。根拠欠損後も署名履歴から戻せる。限定した読み取りdispatcherでは明示opt-in、実行中の版固定と次回既定への復帰を合成確認 | 品質を維持した明瞭な改善・実Policyの人間承認/実アカウント適用は未観測。通常Task分解・旧Master/workerの自動調査への接続、実機・大規模履歴・power loss/UNCは残る |
| 8 運用・モバイル | Material 3 ExpressiveへUIを再設計。実データの作業一覧、PCのrail・一覧/詳細・レビューpane、スマホの下部ナビ・単一詳細、ダークテーマ、native dialogとキーボード操作を接続。Cookie認証と旧token削除を維持し、1440px/320px/375px・合成レビューの保存/受入/取消・深いリンク・通信失敗をChromiumで確認。新規契約・分解案、知識の承認/編集/失効、統合実行/停止/再開とレビュー/後続契約も共通UIへ接続。初回設定・署名保存・再起動確認・Task0件からの導線も接続。既存Codex Master読取turnと合成Task実行の証拠も保持 | iPhone/Androidのsafe area・仮想キーボード、画像と実成果の人間受入を含む旅程。AndroidエミュレータへのURL起動は自動承認レビューで拒否され、画面試験に至らず。Jevの通常操作、初回設定の編集・移行・複数profile管理と汎用の手動照合GUIは残る |

実モデルのturn usageはApp Server通知で観測した値で、turn全体の範囲とサブスクリプションの金銭請求額を確定していない。Jevの既知入力906 tokenについて公式公表単価による参考試算を残し、不正応答1件のusage/費用は不明のまま。これらを節約率や品質改善の実証に換算しない。

検証: 統合入口・最新修正版の選択・Windowsパス互換・新しいUIのsummary/成果表示を含む標準の`npm run test:unit`を完走し、621成功・失敗0・未完了0・2スキップ（実Claudeのopt-in試験とPOSIX ptmx試験）を確認した。型検査・ビルド・Python36件も成功。画面調整後に関連52件とブラウザ操作を再確認。条件付きLessonはTask分類の伝播・署名付きの知識承認・通常schedulerの次Task参照へ接続し、標準TS627件中625成功・2スキップ、最終関連58件・Python36件・型検査・ビルドを確認した。知識画面のChromium1440px/320px/375px操作も確認した。追加CLI3本の型検査と実並列/統合入口の証拠は保持し、UI改修で新規モデル/Jev turnは使っていない。統合レビュー追加時の標準TS638件中636成功・2スキップ・失敗0。固定原文再生成の照合を加えた後の関連21件も成功。最終の3件と型検査・ビルドも成功。既存の実統合成果は通常サーバーでレビュー待ちとして読み取れ、元Taskとcheckoutを保持した。合成果の受入・取消・再起動と変更時停止を1440px/320px/375pxで確認した。実モデルや実機の未試験経路まで成功扱いにしない。

公開先は利用者所有の`Negi000/Negi-Teams`。計画の基準SHAからの`negi-teams-foundation`差分と、残る条件を明記したdraft PRで扱う。originは元の`r2sake/ebi-team`であり、そこへ直接pushしない。Git管理外の証拠、ローカルVault、過去ログは公開対象に含めず、追加文書の個人のログパスとsession IDを除いた。

## 2026-10-01追加: 結果通知と全件回帰

終了・停止・実行前失敗・照合が必要なTaskを、Material 3の作業一覧と委任元の統括チャットへ返す。通知時点の固定結果を現在の成果と区別し、同じ会話の次の利用者送信だけに有効な未伝達結果を添える。表示だけでモデルを起動・人間受入しない。投入前/投入中/provider結付け/終了観測/未送信/不明を保存し、再起動・再接続で不明な結果を再送しない。作業一覧は統括の停止中も区別する。詳細は[結果通知と伝達](./negi-teams-master-task-tools.md#task結果の通知と統括への伝達)。

標準TS回帰681件中679成功・失敗0・未完了0・2スキップ。合成providerの起動失敗時に子プロセスを残していたfixtureを修正後、一括完走した。関連150件・後続154件・カタログ変更18件・最終制御38件・型検査・ビルドも成功。先に記録した全件回帰の未完了は、この実行について解消した。今後の全変更の永続的な安定性やCI成功を示すものではない。

実HTTP/service/scheduler/MasterSession/Brainとビルド済み画面の合成結合で、通知時の下書き保持、次の通常送信への一度だけの添付、応答不明時の枠保持・再読み込み後の非再送、Task画面からの結果の分離、レビューの深いリンクと503時の古い通知消去を確認。Chromium1440/320/375px、ダークテーマ、48px操作と横方向の収まりも確認した。今回の追加で実モデルや実機を試験したとは扱わない。

全Phase完了は引き続き未宣言。新規依頼の契約確定、旧MCP/PTYの全面移行、統括の手動照合/再開、修正版・受入変更後の通知再発行、実統合競合/人間受入、Jev全gate・日本語校正・残高上限、知識の複数事例/寿命/派生失効、政策の利益実証/承認、変化中履歴の最新性、実機safe area/仮想キーボードなどを省略しない。

## 追加: 新しい依頼・契約案・直接Sol（2026-10-01）

[新しいTaskの導線](./negi-teams-new-task-authoring.md)をMaterial 3へ追加した。信頼済みのプロジェクトprofileを常駐Astraが読み、新しい独立Taskの契約案を作成する。正確な案へのCookie認証付き確定操作でVaultの契約・固定版・専用worktreeを作り、同じschedulerへ登録する。承認済み計画をSolへ直接渡すため、Task内のAstra再計画は起動しない。モデル入力でコマンド・保存先・モデル・制限の上限を変更しない。

標準テスト691件中689成功・失敗0・2skip。最終の同時出版対策後は10件全成功、型検査・ビルド成功。現692件全実行とは称しない。実Astra lowの計画1 turn、実Sol lowの1 attemptで日本語文書追加・固定検証・レビュー待ち・枠解放・登録復元を観測した。元checkout・仕様・参照Taskは不変、人間受入はnull。Chromium1440/320/375pxとダーク、契約/Task/レビューの深いリンク、キーボードの確定操作、48pxの確定ボタンを確認した。展開した参照hashの320px横はみ出しも修正して再確認した。

| 要件 | 今回確認できた範囲 | 残る条件 |
|---|---|---|
| NT-004/005/008 | 新しい依頼をAstraが契約化し、Solへ直接引き継ぐ1件の実例 | 複数Task分解・既存作業の再計画・全経路移行 |
| NT-009/016/018 | 案とactive契約の区別、署名・仕様の版・Writer lock・正確なexport | 確定済み契約の版移行・部分確定の手動照合/取消/再開 |
| NT-010/063 | 同じscheduler、独立worktree、direct Solの枠解放、既存変更の保持 | 全旧dispatch・実コードの統合競合・人間受入 |
| NT-073 | 新規TaskのMaterial 3確認画面とPC/スマホ導線、詳細展開の横幅 | 実機safe area・仮想キーボード・人のUI受入 |

全73要件・Phase0–8を維持する。新規依頼の独立Taskの入口は接続できたが、依存グラフ、初回profile設定のGUI、作成元会話への結果関連付けは残る。旧dispatch移行、provider照合、通知の再発行、Jev全gate・日本語校正・残高上限、知識寿命と利益実証、変化中履歴、実機など、先行記録の未完了ゲートは継続する。ゴールはACTIVE。

## 追加: 依頼の分解案とMaterial 3の全体確認

[分解案の入口](./negi-teams-task-decomposition.md)を通常Astra toolsへ追加した。2〜8件を同じ依頼へ結び付け、先行Task・共有条件・引継ぎ成果を表示する。循環・未知の依存・独立Taskのwriter重複を拒否し、案を一つの不変記録で保存する。独立Taskはすべての契約確定後に同じ直接Sol経路へ進み、後続は統合した版に基づく新契約を待つ。契約の追加が実行中の参照packを変えたケースでは開始前停止を観測し、同じ分解案の独立契約がすべて登録されるまで開始を止める条件を追加した。

標準696件中694成功・失敗0・未完了0・2skip。その後の開始条件とUI調整は関連32件全成功、最終の型検査・ビルド成功。合成clientの独立2件が通常service/schedulerで検証・レビュー待ちへ進み、後続・追加Astra・人間受入を生成しないことを確認。Chromium1440/320/375px、dark、展開、切替、48px、キーボードのフォーカス保持、一覧の状態更新、契約未完時の開始保留→全契約確定→合成Sol→固定差分レビューを確認した。今回は実モデル・実機の試験ではない。

NT-004/008/009/016/018/063/073の進捗である。依存グラフの表示・独立部分の実行が接続できたが、先行変更の実統合・競合解消・統合基準での後続契約化は残る。全73要件・Phase0–8と先行記録の未完了ゲートを省略せず、ACTIVEを継続する。

## 追加: 受入済み統合成果から続けるMaterial 3導線（2026-10-02）

[統合成果から次のTaskへ](./negi-teams-integration-baseline.md)を接続した。登録済みの統合レビューで、人が受け入れた固定成果をローカルGit基準として保存する。元checkoutのHEAD・index・差分を保持し、署名した保存結果を固定ref・tree・parent・統合manifestと照合する。通常Astra toolが保存済み基準から後続契約案を作り、具体的な確定操作で専用worktreeと既存schedulerへ渡す。古い分解案の後続をそのまま開始しない。

受入取消と基準保存・案の保存・契約確定・開始要求・実行枠のclaimを共通lockで順序付け、待機中に取消された成果はprovider開始前に止める。単なるlock競合はTaskを取消せず待つ。保護領域を別catalogのmodel writable rootとも分離する。独立監査の指摘を修正し、修正後に重大・中程度の追加指摘はなかった。全境界の実プロセス強制終了試験やSHA256 Git repository対応を確認したとは扱わない。

最終ソースの標準TS700件中698成功・失敗0・未完了0・2skip（既存のClaude opt-in/POSIX ptmx）、型検査・ビルドが成功。先の失敗した実行は同時保存で先にlockを得るpromiseを固定したテストと結合fixtureの待機期限を修正した後の結果であり、過去の失敗を合算して消さない。実Git・Vault・HTTP・署名・通常service/schedulerを使う合成結合で、独立2件 → 統合 → 受入操作 → 保存基準 → native toolの後続案 → 契約確定 → 直接Sol fixture → レビュー待ち・人間受入null、再起動・改変・取消・同時操作を確認した。今回の追加で実subscription turnは使っていない。

Material 3 Expressiveのレビューに「次の作業へ」、契約画面に先行成果・依頼文コピー・保存した版・後続案だけの表示を追加した。PCの一覧/詳細、スマホの切替/単一詳細、light/dark、Chromium1440/320/375pxを確認。詳細の版を展開しても320pxの横幅は320px、確定操作は48px、キーボードの3pxフォーカス表示とEnterによる契約確定を確認した。コピーの成功表示を確認し、ブラウザのclipboard読取権限がないため内容の独立した読戻し確認は未実施。

実HTTPに接続した画面操作でも、受入前の保存保留 → 受入 → 基準保存 → 後続案の確認 → 契約確定 → Task開始 → 検証 → 成果レビューを確認した。統合成果の受入取消後は続きのリンクを消し、保存済み基準の深いリンクも409として案と古い基準カードを消す。通常経路のconsole error/warningは0、取消済み基準への意図した409でresource errorを1件観測した。合成Solは先行2件と後続1件、Astra attemptと実provider turnは0、後続成果の人間受入はnull。375pxの続きの48pxリンクは下部ナビより上へ収まった。

NT-004/008/009/010/016/018/063/073の追加進捗であり、全Phaseの完成宣言ではない。通常UIからの第三worktree準備・統合実行、任意の実コード/競合解消、実Astraの統合後計画、部分作成の手動照合/取消/再開、初回profile設定・契約版移行・作成元会話への結果関連付けは残る。旧dispatch全面移行、provider照合、通知再発行、Jev全gate/日本語校正/残高上限、知識の複数事例/寿命/派生失効、政策の利益実証/承認、変化中履歴の最新性、実機safe area/仮想キーボード・人の旅程受入も継続する。73要件を維持し、ゴールはACTIVE。

## 2026-10-02追加: Material 3の通常統合画面

Task画面から固定成果を2〜8件選び、設定済みprofileの別worktreeを準備し、既存schedulerで統合・検証して共通レビューへ渡す。[操作と境界](negi-teams-integration-execution.md)を追加した。同じproject/repository/base/schedulerと現在の契約・manifest・検証を確認し、重ならない変更だけを扱う。ブラウザにパス・コマンド・モデル設定を渡さない。元のTaskと主checkoutは保持する。

開始前の停止、pure cancellation後の明示再試行、再起動後のcleanな待機の明示再開を接続した。別serverの停止と結果確定を共通lockで順序付ける。検証後にsourceとtargetの版・bytes・paths・type・modeを再確認する。署名済み結果を先に保存し、レビューの登録完了前はリンクを表示しない。部分作成・apply後の停止・stale lock・証拠不一致は自動再実行せず照合待ちに残す。

独立監査で停止競合、検証による成果変更、取消と再試行、新規実行ファイルのmode、公開順序を修正した。全件回帰706件中703成功・失敗0・未完了0・3skip（既存Claude/POSIX ptmxと、Windowsで実行できない新規POSIX mode試験）。先の失敗は別記録として保持する。最後の表示順序とWindows lock修正後の関連11件もすべて成功。最終型検査・ビルドは成功。CIや実providerの成功の主張ではない。

Chromium1440/320/375px・light/darkで成果選択、版と検証の展開、48px操作、3px focus、Enterでの開始、実行枠の待機と開始前停止、再起動後の明示再開を確認した。登録完了前のリンクを消す修正後、新しい実Git/Vault/HTTPのfixtureで統合→レビュー→合成の受入操作→基準保存→native toolの後続案→契約確定→Sol fixture→人間レビュー待ちまで接続した。元Taskと主checkoutのHEAD/index/差分は不変、合成Sol3回・Astra0回・実provider0回・後続の人間受入はnull。横幅は各viewport内に収まり、320pxで主要操作が下部ナビより上に表示されることを直接確認した。実機と利用者による実成果の受入は未確認。

通常UIの第三worktree準備と独立成果の統合実行は合成Taskで接続した。任意の実コード変更の人間受入、競合解消の通常経路、実Astraの統合後計画、汎用の部分作成照合/取消/再開GUI、初回profile設定・契約版移行・作成元会話の結果関連付けは残る。旧dispatch、provider照合、通知再発行、Jev、知識管理、Policy、履歴最新性、実機モバイルの残条件も維持し、全73要件／Phase0〜8のゴールはACTIVE。

## 2026-10-02追加: Material 3の初回プロジェクト設定

[最初のプロジェクト設定](negi-teams-project-setup.md)を通常起動へ接続した。Taskが0件のカタログと、テンプレートTaskを必要としない信頼済みprofileを使う。Cookie認証付きGUIで場所・モデル・制限・検証を確認し、正確な条件と必須Specの版を署名して保存する。既存記録のある保存先と未コミット変更は保留し、選択した検証プログラムやモデルを保存時に実行しない。

再起動時に実ChatGPT認証とAstra/Sol両方のモデル・effort・text対応を確認する。既存MasterSessionが起動障害を吸収する場合も、idle未到達を検出して停止・自動再起動抑止・保留表示にする。確認前はTask・契約案・統合・チャット入力を受け付けない。旧設定と同じscheduler・通常authoring・署名レビューの経路を保持する。

関連55件と結果通知8件は成功。全件回帰では既存の結果通知のWindows lock競合が1件失敗したため、排他的create成功時だけ処理へ進む、Windows限定・2秒上限のEPERM再試行を追加した。独立した2 store間の同時publish/prepareを検証し、追加監査で整合性のblockerはなかった。修正後の標準719件は716成功・失敗0・未完了0・3skip。最後のチャット案内文調整後にビルドと通常画面を再確認した。CI成功の主張ではなく、前の失敗した試験は別記録として保持する。

通常ビルド済みサーバーのGUI保存→再起動→実Codex/ChatGPT認証→両モデルの起動確認→新しいTaskと統括チャットを観測した。Taskノート0件、provider turn0、元のHEAD/差分・必須Spec不変。別の未対応Sol設定では、実カタログ拒否・provider session未作成・HTTP503・チャット入力未送信を確認した。Chromium1440/320/375px、ライト/ダーク、キーボード確認と保存、検証の追加/削除、版の詳細展開、右端と下部ナビを確認した。

初回設定GUIの一つの入口は接続できた。設定修正・版移行・複数profile管理・新規Vault初期化、汎用の部分作成/結果不明の照合・取消・再開、契約版移行・作成元会話リンクは残る。旧dispatch/provider照合/通知再発行、Jev、知識の寿命/矛盾/派生失効、Policyの利益/承認、履歴最新性、実機safe-area/keyboardと人の受入など、先行記録の全残条件を維持する。全73要件とPhase0–8のゴールはACTIVE。

## 2026-10-02追加: Material 3の設定履歴・複数プロジェクト

[プロジェクト設定](negi-teams-project-setup.md)へ編集・追加・一覧から外す操作・履歴からの条件復元を接続した。初回の署名を保持し、その後の設定を独立した署名と連続した版で保存する。旧Task・契約案・統合成果・レビュー・保存基準は承認時の実行条件を解決して復元する。旧設定の未承認案は確定せず、別のVault/projectや狭めた許可範囲へ成果基準を流用しない。AstraとCodex実行ファイルは共通、全プロジェクトは同じschedulerへ接続する。

保存と新規の開始要求を共通writerで順序付ける。保存後は再起動まで新しいTask・契約案・統合・統括入力を保留し、既存の表示と停止要求を保持する。起動前の最終hash照合からMasterのidle確認までwriterを保持し、HTTP待受開始後の設定保存との競合も防ぐ。新しい会話の要求も同じ照合を通す。現行Codex Masterは新しい会話の切替自体を既存仕様で拒否するため、その機能の動作成功を今回の確認結果には含めない。

完全な署名済み途中保存だけを、条件・元のUUID・hashの確認後に通常GUIで完了できる。保存候補のfsync→署名→create-only hardlink公開の順序にし、最新記録の欠落を旧版への自動復帰にしない。明示復旧で解除できる残留writerは、正確な所有記録と終了済みPIDを確認できるものに限定する。生存中・所有不明・候補なしのwriter、不完全/未署名/複数候補、復旧lockの残留は照合待ちとする。Windowsのdirectory fsync非対応とhardlink非対応filesystemは運用上の残条件で、停電・全process強制終了の耐性を証明したとは扱わない。

標準回帰726件中723成功・失敗0・未完了0・3skip。最後のwriter所有情報・起動保留・startup lease強化は、この全件実行後の関連14件全成功と、起動待ち中の保存拒否/設定変更後の旧hash起動拒否1件成功（6件は名前フィルタによる未実行）で確認した。最終の型検査・ビルドは成功。先の関連試験2件の失敗は、同じTaskServiceへの二重復元fixtureを通常起動順に修正した。停止要求の即時応答を最終停止と誤認した1件も期待値を修正し、`stopRequested`だけを確認した。これらの失敗記録は保持し、重複実行を合算しない。独立監査の履歴欠落・部分公開・namespace再利用・共通実行ファイル・起動競合の指摘を修正し、最後の狭域再監査で追加の修正指摘はなかった。CIの成功を主張する結果ではない。

通常ビルド済みサーバーで、GUI編集→追加→再起動で2プロジェクト→一覧から外す→過去の条件を新しい版へ保存→署名済み途中保存のGUI完了→再起動を確認した。終了済み所有writerを伴う復旧も確認した。最新ビルドで保存後のチャット送信・新しい会話の拒否と会話記録の非変更、再起動後の2プロジェクトと通常の新しいTask画面を確認した。実ChatGPT認証・カタログ・thread初期化のみで、provider turn0・Task0・Jev0、両repoのHEAD/差分と必須Specは不変だった。Chromium1440/320/375px、ライト/ダーク、48px操作、キーボード確認/保存/復旧、横幅を確認し、スマホの縦に崩れた操作ボタンを修正した。最終consoleはerror0/warning0。Browser plugin not availableのため既存Playwright CLIを使用し、QA記録は公開差分の外へ保存した。

NT-003/009/010/016/018/073の進捗である。新規Vault初期化、未コミット変更のある場所の初回採用、場所/契約の版移行、汎用の部分作成・provider結果不明・残留lockの照合/取消/再開、作成元会話への結果リンクは残る。旧MCP/PTY/workerの全契約・共通枠への移行、修正/受入/取消後の通知再発行、任意の実コード競合と人間の品質受入、Jev全gate・日本語校正・残高上限、知識の複数事例/矛盾/寿命/派生失効/削除、Policyの利益実証/承認/activeとrollback、変化中履歴の最新性、実機safe-area/仮想キーボードと全利用者導線も継続する。全73要件とPhase0–8を維持し、ゴールはACTIVE。

## 2026-10-02追加: Task照合とWindowsの所属処理終了記録

[Material 3のTask照合画面](negi-teams-task-ui.md#中断した実行を確認する2026-10-02)から、固定契約・台帳・保存済みprovider状態・所有プロセス・差分・成果・操作許可を明示確認する。確認から新しいモデルturnや機械検証を始めない。完全な署名済み判断が残る場合のmetadata再試行も現在の契約・所有者・差分・成果を照合する。実Taskの終了操作は保留したままである。

Windowsの通常Task providerと機械検証には[Job Objectによる所属処理管理](negi-teams-task-ui.md#windowsのjob所属プロセス管理2026-10-02)を接続した。生成時の原子的な所属・breakaway拒否・親/管理通信終了時の停止・自然終了後の残存所属子孫停止を行い、空Jobの終了記録を保存する。正常/失敗のscheduler精算前に全roleの終了を確認し、欠落記録や不明な検証では実行枠とcheckout競合を保持する。修正版・統合検証にも独立した所有epochを記録する。完了したSolと不明な検証は同じ照合画面で確認できるが、終了を許可しない。以前の署名済み照合記録は元bytesを固定して保持する。

WMI/service等の外部brokerはJob所属外の処理を起動できる。ネイティブ試験でも空Jobの記録後にWMI子が残ることを確認したため、所属処理の終了を全処理の終了やOS sandboxと扱わない。実providerの子PIDを持つ照合待ちTaskは終了・枠解放不可を継続する。実Codex接続はinitialize/ChatGPT account読取/所属終了記録だけで、モデルturnとJev呼出しは0。通常Vault→Astra→Sol→検証→schedulerの試験は合成App Serverを使ったもので、実成果の品質受入を証明しない。

外部broker制限、実Taskの照合終了、完了成果の救済・検証/レビュー/Astra継続、汎用の部分保存・stale lock復旧、非Windowsの所属終了管理、実機safe-area/keyboardと人の受入は残る。先行記録の全残条件と73要件を維持し、Phase0–8のゴールはACTIVE。

今回の最終標準回帰は757件中754成功・3skip・失敗/未完了0、型検査とビルドも成功。通常実行の4role終了、修正版の独立owner、unknown検証の枠保持、旧署名記録の再試行、WMIの管理範囲外を含む試験である。独立監査後の追加製品コード指摘はなかった。開発途中の失敗は別記録で保持し、試験を合算しない。実モデルの新規turn、今回の実機/ブラウザ操作、CI成功の証拠として扱わない。

## 2026-10-02追加: 成果の修正・受入・取消後の通知

[通知の版更新と運用](negi-teams-master-task-tools.md#通知の版更新と運用2026-10-02)を接続した。初回通知とproviderへの投入記録を保持し、ローカル修正版・人の受入・取消を新しい通知として記録する。Material 3 Expressiveの作業一覧には各Taskの最新通知、チャットには履歴と新しい結果の案内を表示する。次の明示送信に委任元会話の最新通知だけを渡し、再読み込みからモデルやTaskを再実行しない。保存済み操作と通知更新の失敗を別に表示する。

複数serviceの受入と取消は、判断の保存から通知公開まで共通source lockで順序付ける。個別case lockは通知前に解放し、Knowledge読取・候補作成と基準保存の長時間処理はglobal lockから外した。改訂の検証前後にはTask・レビュー・訂正・Git状態を確認し、既知の不一致は検証証拠付き失敗、途中保存の不確実性は照合待ちに残す。検証中の外部writerは禁止する前提であり、A→B→Aの変更を防ぐ不変snapshot検証は未実装である。

通知logの最初の版更新前に旧bytesをhash付きで保存する。旧binaryへのdowngradeは対応せず、全体backupとroll-forwardを運用条件とする。残留source lockを自動削除せず、所有者・終了・保存状態を確認して記録を保全する。結果不明の投入をpendingへ戻したり、自動再送したりしない。

標準回帰767件中764成功・3skip・失敗/未完了0。その後のKnowledge処理と受入/取消の原子性修正は、最終関連54件全成功で確認した。最後のスマホ配置と案内文修正後の型検査・ビルドも成功した。全件試験が最後の全変更を実行したとは扱わず、重複実行を合算しない。先の回帰2回と結合試験のlock競合、改訂fixtureのパス表記差、旧通知期待値の失敗記録は保持した。独立した最終監査で追加指摘はなかった。CI成功の証拠ではない。

ビルド済みUIと実Git/Vault/HTTP/Task・Review service/Brain/scheduler、合成providerで、委任→初回通知→ローカル修正版→受入→取消→明示送信→再読み込みを確認した。別の合成障害で受入保存と通知更新失敗を区別し、lock解放後に通知を修復した。1440/320/375px、明暗両テーマ、下書き保持、48px操作、通知履歴、最新1件の伝達を確認した。スマホの状態chipを本文の下へ置き、本文が細く縦に折り返す配置を修正した。実モデルのturn・Jev・実機確認ではない。

NT-004/008/009/016/018/073の進捗である。任意の外部変更・強制終了・部分保存の汎用復旧、作成元会話リンク、実モデル一巡と人の品質受入、実機safe-area/仮想キーボードは残る。新規Vault/dirty初回採用・場所と契約版の移行、実Taskのbroker対応終了/成果救済、旧MCP/PTY/workerの全契約と共通枠、Jev全gate/日本語校正/残高上限、Knowledgeの複数事例/矛盾/寿命/派生失効/削除、Policyの利益実証/承認/activeとrollback、変化中履歴の完全性など、先行記録の残る条件を維持する。全73要件・Phase0–8のゴールはACTIVE。

## 2026-10-02追加: 新規Vaultと必須仕様のMaterial 3導線

`/setup`の初回・プロジェクト追加へ、新しい保存先→最初の必須仕様→本文/全文/版の確認→明示採用→Vault作成→通常の実行設定を接続した。標準11フォルダーとProject/required Specを確認したとおりに作り、Taskを作らずに通常の契約作成へ進める。本文を先に読み、metadataを全文詳細へ置く。スマホの承認ボタンと下部ナビの重なりも確認した。

署名を先に保存し、owner marker→一致する不足entryの明示補完→実parser/参照検査→最後のready marker→stage identity付きtrusted publication intent→create-only directory公開→catalog公開の順にした。既存empty/occupied target、同じ本文をコピーした外部target、異なるdirectory identityは取り込まない。公開直後の途中記録は同じidentity・intent・完全なinventoryとreadyで照合する。完了catalogは履歴なので、後の正当なSpec/Task変更は保持する。

作成は設定・開始要求の共通writerと全履歴のrootを保持する。writerはVaultのdomain/UUID/hashに固定し、明示完了は同一要求の終了済み所有者だけを解除する。別domainのTask/provider、別要求、生存中/部分/不明なwriterは保持する。プレビューはdurable writerを作らず、履歴を前後で確認する。GETは補助記録の不整合をVault操作へ限定し、既存設定を表示する。

関連22件と単独の統合3件は成功、型検査とビルドも成功。ビルド済みセットアップUI、実Git/Vault/HTTP、合成の停止状態で、確認・入力変更による失効・採用・新規作成・2参照の通常設定保存・store再読込・署名済み途中要求と同一要求のdead writerからの明示完了を確認した。Chromium1440/320/375px、ライト/ダーク、48px操作、キーボード、全文詳細、横幅、下部ナビより上の承認ボタンを確認した。実モデルturn・Jev・実Codex新規起動・実機・人の成果受入の証拠ではない。

初回全件試験にはWindows spawn EINVALの統合2件失敗と最終集計の欠落があり、その記録を保持した。単独再実行では統合3件成功。全件再試験の結果は下の追記で確定する。独立監査の既存target採用・共通writer解除・未完了save再開・owner/ready区別・UI接続/エラー隔離を修正した。

NT-003/009/016/018/073の進捗である。owner marker保存前の中断/部分marker・復旧guardの残留・停電/外部writer/全process強制終了の汎用照合は保全holdであり未完成。dirtyな場所の初回採用、場所/契約版移行、実Taskのbroker対応終了と成果救済、旧MCP/PTY/workerの全契約/共通枠、作成元会話リンク、Jev全gate/校正/残高上限、Knowledgeの複数事例/矛盾/寿命/派生失効/削除、Policyの利益/承認/active/rollback、変化中履歴の完全性、実機safe-area/keyboardと全利用者導線を維持する。全73要件とPhase0–8のゴールはACTIVE。

最終の標準回帰は778件中775成功・3skip・失敗/未完了0（406299.3677ms、exit0）。最後の本文表示と既存palette tokenへの修正後に型検査・ビルドも成功した。全件試験中の最後の変更はCSS tokenのみで、ブラウザ操作の最後の記録後の色token修正を含む。先の失敗・未集計記録は保持し、複数実行を合算しない。CI成功の主張ではない。

最後のpalette token修正後にも、ビルド済み画面で新規仕様のプレビューを再確認した。明暗両テーマの本文foreground/backgroundが既存tokenの実色に解決し、全文とスマホ幅を保持していた。作成操作は実行せず、最終のPC全体とスマホ本文の画面記録を保存した。独立した最終監査では追加のリリース阻害事項はなく、文書化した保全holdの残条件を継続する。

## 2026-10-02追加: 新規Vaultの初期中断と復旧処理の排他

新しい承認へ`owned-seed/1`を束縛し、ランダムseed→owner marker→trusted stage intent→同じidentityのstageへのcreate-only移動→inventory/ready→最終publication intent→公開→catalogの順にした。claim前の中断で残ったseedは保持し、明示完了時に新しいseedを使う。claim後はseedかstageの一方だけが存在し、identity/owner/inventoryが一致する場合だけ再開する。公開直後のcatalog作成にも、stage claimと最終intentの同じsource、seed/stage不在を要求する。旧署名済み確認のbytes/hashと旧stage規則は保持する。

writer復旧は固定名のnative helperへ移し、Windowsの名前付きmutex、Linuxの世代を分けたflockを使う。process終了で新しいguardの排他が解放される。Windowsはcanonical rootをhandleで確認し、開いた正確なwriterだけをhandleで削除する。生存PIDを終了させる処理はない。設定改訂にも`project-configuration`/UUID/hashを記録し、Vault・別要求・旧generic writerは解除しない。設定の最終公開後・writer cleanup前の停止も、最新の署名済みfinal/request/hashを照合してから同じwriterだけを復旧する。

独立監査で、設定finalのみがある停止点、UNC/long pathのWindows native回復、Vault移動後/catalog前のstage証拠chainを修正した。最後の再監査で追加の具体的なauthority/deletion/data-integrity指摘はなかった。ビルド済みMaterial 3画面、実Git/Vault/HTTP、合成停止状態で、作成→2参照の通常設定→store再読込→同じ承認のdead writerを伴う明示完了を確認した。1440/320/375px、明暗両テーマ、48px操作、キーボード、全文と横幅、320/375pxでの下部ナビより上の承認ボタンを確認した。fixtureのログインfavicon404は別記録で保持し、product console全体のerror0とは扱わない。実モデルturn・実Codexの新規起動・Jev・native端末確認ではない。

NT-003/009/016/018/073の追加進捗である。部分claim/marker・旧guard/旧generic writer・旧stageの既知停止点、汎用の手動照合GUI、Windows directory fsync/停電・外部writer・旧新版同時稼働の回復は残る。Linuxの実filesystemと実UNC shareは未検証で、OS guardは同一hostの任意書込を隔離するsandboxではない。dirty初回採用/場所と契約版移行、実Taskのbroker対応終了と成果救済、旧MCP/PTY/workerの全契約と共通枠、作成元会話リンク、Jev全gate/校正/上限、Knowledgeの複数事例/矛盾/寿命/派生失効/削除、Policyの利益/承認/active/rollback、変化中履歴とimmutable snapshot検証、実機と全利用者導線など、先行記録の全条件を保持する。全73要件とPhase0–8のゴールはACTIVE。

標準回帰784件中781成功・3skip・失敗/未完了0（472277.6101ms、exit0）。この実行中に最後のUNC/stage chain修正が入ったため、最後の差分はその後の関連21件全成功（111248.9946ms、exit0）と型検査・ビルドで確認した。Windowsではguardを保持した実子processを強制終了→再取得、seed mkdir時点の実子process停止→元seed保全/別seedで完了、長いcanonical rootのnative回復を確認した。UNCはnamespace変換だけを検査し、実共有を使った成功とは扱わない。GUI確認は最後のUNC/chain修正前のビルド、変更後のruntimeは最終関連試験で確認した。前の18件/2件・単独1件の実行を合算せず、CI成功や停電/全process crash耐性の主張にはしない。

## 2026-10-02追加: 初回・設定改訂・Vaultの共通保存確認

[Material 3の共通保存確認](negi-teams-project-setup.md#保存状態を確認する共通画面2026-10-02)へ、署名済み初回設定・設定改訂・Vault作成を接続した。承認済み保存待ちと公開済み終了確認待ちを区別し、途中candidateが消えた最終公開後のwriterも対象を表示する。完全な条件・仕様本文・観測状態を読み、明示ボタンで同じ署名済み操作だけを完了する。状態更新と完了済みVaultの確認で別プロジェクトの入力を保持し、確認previewだけを失効させる。スマホのkeyboard focusで完了ボタンが下部ナビに隠れない位置へ移動する。

初回writerへ`project-setup`/要求ID/hashを束縛した。未公開の初回承認は、一つの完全な署名・現在の基準/仕様・未使用runtime・空の設定履歴が一致する場合だけ公開する。公開済み履歴は書き直さず、後のコード/Spec/Task/設定改訂を保持する。共通writerとinner writerを全て照合してから解除し、同じ要求で共通writerを取得し直す。初回writerが残る状態、署名済み未公開の初回intent、複数/不完全な初回承認は、startup・他の設定/Vault保存・別操作の完了・新しいTask admissionも保留する。

native helperは固定3kindの読み取り専用観測を追加した。GETはmutex/flock fileを取得・作成・削除しない。Windowsの観測readerは通常writerの削除を妨げず、fixed pathの再open/identity/bytesで表示状態を照合する。復旧POSTは従来のnative guardと正確なhandleによる削除を使う。部分/重複JSON、live PID、別操作、hardlink、旧guardを保全する。要求IDは既存署名のUUID shapeとそろえ、過去のnil等のIDが通常保存だけ成功して復旧できない互換不整合を解消した。

独立監査で、初回writerを除外した完了ボタン判定とWindowsの読み取りによる正規writer cleanup競合を修正した。primaryの最終diff確認で、writerがない署名済み未公開intent/複数初回承認に対するGETと直接APIの判定もそろえた。新規native観測とguard保持process終了、既存設定/Vault復旧、署名候補・不一致・実PID・後の履歴保全を自動試験で確認した。開発途中の29件中27成功/2失敗（既存error文の期待値とfixture文書path）と、修正後16件全成功の記録を別に保持し、試験を合算しない。

NT-003/009/016/018/064/073の進捗である。汎用の取消/手動照合GUI、部分claim/marker・旧generic/guard・停電/任意外部writer/混在版、Linux実filesystem・実UNC shareは残る。dirty初回採用/場所・契約版移行、実Taskのbroker対応終了/成果救済、旧MCP/PTY/workerの全契約/共通枠、作成元会話リンク、Jev全gate/校正/上限、Knowledgeの複数事例/矛盾/寿命/派生失効/削除、Policyの利益/承認/active/rollback、変化中履歴/immutable検証、実機safe-area/仮想キーボード/全利用者導線など先行記録の条件を維持する。73要件とPhase0–8は変更せず、ゴールはACTIVE。

標準回帰790件中787成功・3skip・失敗/未完了0（511334.2587ms、exit0）。この実行開始後に最後の初回intent gateとスマホfocus調整が入ったため、全最終変更を全件試験が実行したとは扱わない。最終関連34件全成功（275001.3102ms、exit0）、最後の型検査・ビルドで確認した。独立した最終レビューは追加P1/P2なし。初期失敗と修正後16件、最終34件は合算せず、CI成功を主張しない。

最終ビルドのGUIで、初回署名済み未公開→live状態の無効ボタン→dead状態の明示完了→公開済み初回/設定改訂/Vaultの終了確認→store再読込・再実行なしを確認した。別プロジェクトの下書きは状態更新と完了済みVault確認の前後で保持し、後から追加したSpec本文も不変だった。Chromium1440/320/375px、明暗両テーマ、48px操作、Enter、横幅、下部ナビから離れたスマホ完了ボタン、全文詳細を確認し、対象GUIのconsole/page error0だった。Browser plugin not availableのため既存Playwright CLIを使用した。最初のfixture icon404/QA selector誤りと、修正前のナビ重なりは別記録で保持する。実Git/Vault/HTTPと合成停止状態であり、新しいモデルturn・設定した検証コマンド・Jevは開始せず、実Codex新規起動・実機・人の成果品質受入を意味しない。

## 2026-10-02追加: Material 3の統括チャットとチーム一覧

統括チャット内に残る旧配色を共通tokensへ変更し、承認/質問/ツール結果/返信/引用/状態と、チーム一覧の選択/担当chip/接続操作を揃えた。既存Claude/Geminiの新規会話確認をMaterial native dialogに置き換え、切断/起動中/対象変更で確認を失効させる。サーバのcleared受信前に会話使用量を消さず、下書きを保持する。画像表示はnative modalと独立48px操作、Tab/左右キー/Esc/focus復帰を使う。320pxへ幅を変えた際の入力高さも再計算する。[実装・検証の詳細](negi-teams/material3-expressive-ui.md#2026-10-02-統括チャットとチーム一覧の仕上げ)。

最終の関連77件全成功、型検査・ビルド成功。Chromium1440×900/320×812/375×812、明暗両テーマ、幅一致/48px/下部ナビ非重複/contrast/reduced motion/キャンセル/切断/使用量と入力保持/承認と質問/画像modal/重なったdialogのEscを合成HTTP/WSで確認した。対象console error/warning/page error0、モデルturn/Jev0。初期QAの非表示通知待ちと、画像Tab循環の失敗を修正後の成功と別記録で保持した。画像と公開外fixtureの機械確認であり、実機や実モデル新規会話、人のUI/成果品質の受入ではない。今回の77件と以前の全件試験は合算しない。

NT-067/073の追加進捗。新しいCodex会話・作成元会話リンク、汎用照合/取消/再開、旧経路の全契約/共通枠、実成果/競合/品質、Jev全gate/校正/上限、Knowledge/Policy/履歴/初回移行/実機など先行記録の残存条件を維持する。全73要件・Phase0–8を変更せず、全体ゴールはACTIVE。
## 2026-10-02追加: Material 3の元の会話・作成元と委任元

[元の会話の画面](negi-teams-conversation-ui.md)をTask詳細・契約案・統括の結果通知・作業一覧に接続した。開始要求のoriginと契約案のoriginを区別し、承認済みTaskの作成元は署名済みconfig/originを登録条件と照合する。固定保存先のMaster request/dispatch/provider/outcomeと同じscheduler entryを読み、特定turnの元の入力と既知の応答だけを表示する。ログイン後の指定会話/契約案への復帰、欠測・未知・破損時の表示保留、遅延応答の破棄、無効な履歴URLでの旧リンク消去を接続した。読み取りでは送信・Task開始・実行枠解放・成果受入を行わない。

関連75/75（266019.5895ms）の後、日時修正を含む最終source/auth/Master admission試験49/49（15034.1519ms）、最終型検査・ビルド成功。両集合は重複する。ビルド済みUIを一時Git/Vault/Taskの合成runtimeへ接続し、Chromium1440/375/320px・両テーマ・48px・keyboard・reduced motion・入口往復・失敗と回復・古い非同期応答の破棄を確認した。準備時の合成Sol callback2回を除き、表示中の追加callback/送信0、実providerプロセス/model API/Jev0、読取中scheduler hash不変。最終予期しないconsole error/warning/page error0、明示503は別記録2件。初期テストとGUIのQA手順失敗は前記文書に区別して保持した。

限定した読取経路の独立監査にblockerは残らなかった。全会話の復元、大規模履歴の索引/版移行（現行検索は10,000件上限）、外部書換え/ABA、実機safe-area/仮想キーボードと人の受入は未完了。Codex新規会話は既存の拒否を維持し、単一lifecycle・永続reset ID・active/unknown claim・process tree終了・thread/start不確定保持を一緒に実装する必要がある。先行記録のdirty初回採用/契約版移行、実Task broker終了とrescue・検証・review・Astra続行、汎用部分作成/unknown/手動orphanの照合・取消・再開、旧MCP/PTYの共通authorityと枠、実コード競合/人の品質受入、Jev7 gate/日本語校正/外部cap、知識の矛盾/寿命/派生失効/削除、Policyの利益計測/承認/rollback、履歴最新性、Linux/UNC/停電/混合版など全残条件を維持する。全73要件とPhase0〜8のゴールはACTIVE。

## 2026-10-02追加: 会話切替の競合と登録ツールの待機

[実装と証拠](negi-teams-conversation-lifecycle.md)。既存Claude/Geminiの起動・切替・終了を一つのSession内で保護した。初回ログ読取から開始状態にし、重複操作と切替中の入力を拒否する。サーバ終了は取り消さず、進行中の開始/切替を待つ。新しいbrainの起動を確認した後だけclearedと使用量リセットを出し、起動失敗は旧表示/使用量を保持して自動再試行しない。旧質問は終了後に破棄とし、表示observerの例外でprocess所有権を失わない。

Codex Masterではprovider turnの完了後も登録ツールが保存中なら実行枠を保持する。全受理toolの終了を待ってから終端台帳と結果を公開する。時間切れ・接続断・終端証拠変更は照合待ちで保持し、遅い完了で解放しない。通常の次の明示入力はturnEnd通知後に開始できる。

最終関連194/194成功（5032.3924ms）、最終型検査・ビルド成功。独立監査の3件を修正し、追加ブロッカーなし。実MasterSession＋合成brainのGUIでChromium1440/375/320px・両テーマ、48px/focus/reduced motion/横幅/下部ナビ、キャンセル未送信、起動待ち、二重拒否、再接続、失敗時保持、旧質問破棄、明示再試行、終了競合を確認した。明示切替3回、成功境界1回、UI chatSend0、最終GUI console error/warning/page error0。provider/model/Jev0であり、実機・実モデルの会話切替・人の品質受入を証明しない。初期のテスト/QA手順失敗とfixture再起動中の旧page再接続エラーは別記録を保持した。

NT-067/073の追加進捗。Codexの同じ常駐process内の空thread作成なら正常な会話切替でprocessを置換せずに進められると独立確認したが、API/UIは引き続き拒否する。永続要求ID・RPC前intent・新旧thread隔離・設定admission・active/unknown Master claim・起動時照合・lost ACK保持が必要である。shutdown/crash/transport喪失時のcontainmentも残る。前節を含む全残条件と全73要件、Phase0–8を維持し、全体ゴールはACTIVE。

## 2026-10-02追加: Codex会話要求の候補と起動前の記録照合

[範囲と残条件](negi-teams-conversation-lifecycle.md#2026-10-02追加-永続要求の候補と読み取り専用の起動検査)。通常の統括request全文hashと担当IDをscheduler submitへ結合し、元の会話読取も照合する。Codex processのlaunch前に、未完了・未知・孤立・変更されたMaster証拠を読み取り専用で検査する。旧所有者bindingのない未解決Astra/read Masterは保留する。通常Sol Taskが同じUUID形式のIDを使ってもMasterとは分類しない。起動検査はkey/journal/lockを作らず、検査中の状態変更とstop後のlaunchを拒否する。

署名付き段階、RPC前のfsync intent、同じ要求の状態読取、Masterごとの排他は候補APIとして実装・検証した。本番RPC・UI・通常入力へは未接続。独立監査の毎入力の全履歴走査（短い終端500件で約8.5秒）とcrash後owner復旧の指摘を受け、writerの本番接続を撤去した。署名付きinventory/増分検査/保持・移行/性能、明示owner復旧、初回threadと実切替の永続化、runtime静止、新旧threadとcwd照合、再接続・表示境界が有効化前の必須条件である。Codex「新しい会話」は引き続き拒否し、10,000件上限・旧Astra/read UUIDの曖昧性・外部書換え/ABAなど先行残条件も維持する。

最終関連62/62成功（28769.3316ms）、別の会話表示12/12成功（14966.0021ms）、最終型検査・ビルド成功。実Node子processをintent保存後にexit23とし、段階とownerが残って自動再実行されないことを確認した。実Task登録経路とTaskService配線の回帰は一時Git/Vault・合成runtimeを使い、モデルturn/Jev0。画面改修や新しいGUI実証はなく、直前のMaterial 3 assetsと同じ。初期のpump待機とtimestamp fixtureの失敗を修正後の結果と区別して保存した。集合を合算せず、CIや実モデル切替・実機・人の受入成功を主張しない。

NT-067/073の追加進捗。全73要件・Phase0–8と、先行記録の全残条件を変更せず、全体ゴールはACTIVE。

## 2026-10-02追加: 会話候補ownerの停止後の明示復旧

[限定した解除と有効化条件](negi-teams-conversation-lifecycle.md#2026-10-02追加-停止した候補ownerの明示照合と限定解除)。署名付きownerへ要求・処理種別・正規cwd hash・期待する証拠を結合し、読み取り専用previewと別UUID確認による正確なowner解除を候補APIへ追加した。入力受付は任意callbackを廃し、要求IDから先に固定したwork IDを内部の既存受付へ渡す。Windows nativeは終了済みの正確なhandleだけを削除し、その前に完全な署名付き復旧recordを上書きなしで保存する。部分staging・保存直後・解除直後の停止は同じ確認でのみ復旧できる。別ownerへの確認再利用、live/再利用PID、変更/部分/旧版/危険なfile、容量越境を拒否する。長いcwdは固定hashで束縛し、過去の確認照会はその後の正当な進捗で失効しない。

入力受付で対象request/claimがある場合は終端でも解除対象外とし、別の照合を要求する。会話dispatch後のownerだけを解除しても、結果不明のjournalは残り、新規処理を開始できない。解除は取消・settle・実行枠解放・provider起動をしない。候補は本番RPC・UI・通常入力・認証済み利用者の承認経路へ未接続。Codex「新しい会話」は引き続き拒否し、今回の画面改修はない。

独立レビューのLinuxのcheck/unlink間差替えを受け、Masterのnative解除は非Windowsで保留にした。Linuxの安全な協調writer/解除protocolは未実装で、既存他3種writerのLinux差替え条件も残る。署名付きinventory/別anchor・削除/末尾rollback検知、target付き入力の照合、初回基盤/初回thread、実同一process rotation、runtime静止・戻り値・共有排他、完了表示・再接続、保持/移行/500・1,000件性能、外部ABA/停電/UNC/混在版など先行条件を維持する。

最終実装の関連73/73成功（48162.6215ms）、最後のOS別回帰を含む復旧31件は30成功/非Windows実OS1スキップ/失敗0（26681.658ms）。集合は重複し合算しない。最終型検査・ビルド成功。独立した限定再レビューでは修正した4経路にP1/P2指摘なし。一時filesystem・Node/Python process exit・合成provider identityであり、実モデルturn/provider RPC/Jev0、GUI/実機/人の成果品質/CI成功の証拠ではない。満杯検知のinventory名は合成であり、大規模実filesystem性能の検証ではない。client assetsは直前のMaterial 3 UIと同じ。

以前の43/43・15/15・22/22・68/68の実行は後の修正を含まない記録として保持する。最終レビューの確認ID衝突、部分record、cwd束縛と、再レビューのLinux差替え・後の進捗後の照会・容量・長いcwdを修正または明示的に保留した。試験成功を全復旧や全要件の完成へ換算しない。NT-067/073の進捗であり、全73要件・Phase0–8と先行の全残条件を維持し、ゴールはACTIVE。

## 2026-10-02追加: Master会話stageの独立索引候補

[保存・照合の境界と残条件](negi-teams-master-conversation-inventory.md)。固定した独立SQLiteへ署名meta、Master directory identity、entry hash鎖、原文bytes、署名headを保存する候補部品を追加した。intentとheadを同じtransactionで保存してからstage fileへ進む。選択Masterのstage末尾/operation folder削除をpendingとして検出し、固定bytesを読める。部分/異なるfileを修正せず、未完成intent後のappendを拒否する。初期化は空の既存authorityだけのcreate-onlyで、旧記録の自動採用・削除を行わない。

新部品のowner/3は呼出親processのPIDとnative作成tokenに署名し、PID再利用と別processの古いownerを拒否する。呼出入力とserver登録を非同期処理前に固定する。schema/integrity/FK、全Masterのsigned head/行数/連番範囲/tail、選択Masterの全HMAC/遷移/本文と実treeを照合する。全Masterの本文を監査したという結果ではない。既存authority/native解除はowner/2のままなので、移行・native receipt索引・baseline正規化をまとめて接続する必要がある。候補部品はproduction起動/通常入力/provider/UIへ未接続である。

最終32/32成功（38149.6728ms、exit0）、型検査とビルド成功。Windowsの一時filesystemとNode/Pythonで、全folder/末尾欠落、部分stage、HMAC/head/schema/FK/別Masterの余分な行、空登録、hardlink、実process exit前後、PID/token相違、並行同じhead、入力/登録objectの変更、UTF8本文のstdin転送、複数Masterの合計容量境界を確認した。最後のglobal未登録行checkを加えた後の限定5件も成功（6379.5147ms、27件は選択対象外skip、exit0）。Python構文検査とビルド後の固定helper path/親process token読取も成功。集合は重複し合算しない。初期16件のWindows ctime API差による失敗、全体構造検査追加後の古いerror文言assertion1件は修正後の結果と分けて保存した。

最終audit測定は実500 completed operation/2,500 stageで**19,466 / 3,759 / 5,264ms**、実1,000/5,000 stageで**最初は30,020msでtimeout、繰返し10,737 / 5,544msでclean**。Node v20.17.0/Windows、DB sizeは11,927,552 / 23,838,720 bytes。OS cacheを消去しない最初/繰返しのsubprocess全stage監査で、test専用の一括DB作成を使用した。live append、scheduler/turn全履歴、通常入力/RPC/UIの性能ではない。初期benchmarkの500/1,000 timeoutと、独立監査の別測定も保持する。**1,000件初回と通常利用向けの性能ゲートは未達**であり、UIへの接続は進めない。

独立監査のPID存在だけの判定、容量のauxiliary越境、可変入力、長いwrite transaction、FK孤立行、別Masterの行とheadの不一致を修正した。限定した最終レビューでは、1,000件初回のtimeoutが未解消の有効化阻害として残った。独立DBが残る間の欠落検出であり、DB＋authorityの同時snapshot rollback/同じOS userの全変更を防ぐ外部anchorではない。明示hot-journal回復、欠落stageの認証済みrepair、既存journal/owner移行、native receipt/解除とbaseline、複数Master並行appendの測定、保持/版移行（候補DB全体50,000 stage/約1.5GB上限）、macOS token、Linux/UNC/停電/外部ABAが残る。Codex新規会話と全先行残条件を保持する。

実provider/model/Jev0、新GUI/実機/人の品質受入/CI成功の主張なし。client assetsは既存Material 3 Expressiveの`index-CvLJ6iRB.css`/`index-C-cjKz75.js`を維持した。NT-067/073の追加進捗であり、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-02追加: 会話索引の全本文読取を最大8件並行にする

[方式・測定範囲](negi-teams-master-conversation-inventory.md#2026-10-02-全本文読取の並行化と追記の測定)。workerはoperation内の全file bytes/hash/identityとdirectoryの前後を確認し、変更不可の期待値を参照する。main threadが決定順で結合し、全worker終了後に第2走査を行う。失敗時も実行中workerを待ってからguardを閉じる。署名鎖・SQLite・owner・write CASの検査、本文二走査、30秒期限を維持した。8件はhelperごとの上限で、複数Master全体の共有上限ではない。

最終36/36成功（43,682.988ms、失敗/skip0）。実8 workerの重複と二走査の終了順、worker失敗時のguard保持、読取中の部分変更と同一bytesのdirectory置換を追加し、既存の署名/欠落/競合/crash/hot journal検査も成功した。200 operation/1,000 stageのprofileは全体7.260→2.367秒。ただしOS cacheは未消去で、thread別の重なったprofile集計をwall timeとして合算していない。

公開audit benchmarkの実500/2,500 stageは**5,527 / 3,146 / 2,923ms**、実1,000/5,000 stageは**9,591 / 4,697 / 5,247ms**。全6試行`clean`、timeout0、exit0。DB sizeは11,919,360 / 23,826,432 bytes。直前の32b16e3の測定は履歴として保持し、その時点の1,000件初回30,020ms timeoutは今回の測定で解消した。初回をcold diskとは呼ばない。

別fixtureの`--writes`測定で、1,000履歴へのpublic append APIの5段階は**13,859 / 10,262 / 9,337 / 7,898 / 7,178ms**。ACK後のstage file保存を含む合計48,572msであり、通常利用の応答性に向けた追加改善が必要。共有DBの二つの1,000履歴Masterへの同時helper呼出はrequested **10,331 / 10,501ms**、未送信cancelled **7,759 / 7,695ms**。全4追記成功・両Master最終監査`clean`・exit0。SQLiteの同時write競合を保証する測定ではない。合成owner/provider identity・一括署名DB作成を使い、実RPC、scheduler/turn、通常入力、UI、電源断を測っていない。測定専用fixtureは失敗時も削除するため、失敗証拠の保持/復旧は測定対象外。

限定した独立レビューに具体的な追加問題なし。候補は既存authority/起動/通常入力/provider/UIに未接続。追記の反復全走査改善、turn/scheduler索引、明示hot-journal復旧、欠落stage repair、既存journal/owner/2移行、native receipt/解除とbaseline、保持/版移行、macOS/Linux/UNC/停電/外部ABAと先行の全残条件を維持する。Codex「新しい会話」は引き続き拒否し、Material 3 Expressiveの画面構成は維持する。NT-067/073の進捗で、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-02追加: Windowsの追記中だけ読取ハンドルを保護して再利用する

[方式・資源上限・測定範囲](negi-teams-master-conversation-inventory.md#2026-10-02-windowsの追記中だけ保護した読取ハンドルを再利用する)。一回のappend内でstageとoperation directoryのハンドルを保持する。三走査とも全本文を再読取・hash照合し、native stamp/path/file一覧、署名鎖、owner、write CASの検査を維持する。本文cache、常駐writer、新しいTS protocolは追加しない。単独audit/lookupと非Windowsのreaderは従来通り。

最初のopen前にstage+directoryの合計8,192以内なら保護方式を選び、超過する履歴は従来の全件openを使う。保護の取得失敗では従来方式へ切り替えず保留する。50,000 stageのデータ上限は維持する。worker失敗でも全開始済みworkerを待ち、全登録handleを解放してから戻る。

最終41/41成功（52,275.7048ms、失敗/取消/skip0）。追加試験で40 file+8 directoryのopenを三走査で再利用し、本文120回を読んだ。書換え/削除/名前変更、既存writerと書込み可能mapping、部分worker失敗のjoin/解放、方式選択境界、実child終了時の解放を確認した。初期focused試験のerrno/診断handle数/注入復元漏れによる失敗記録は保持し、最終成功へ混ぜない。

公開`--writes`の1,000履歴への5段階intent ACKは**5,578 / 5,481 / 5,563 / 5,498 / 5,563ms**。stage保存・fsync込みは**5,584 / 5,485 / 5,567 / 5,502 / 5,567ms**、合計**27,705ms**（前回48,572ms）、最終監査`clean`。二つの1,000履歴Masterへの同時helper呼出はrequested **6,044 / 6,087ms**、未送信cancelled **5,897 / 5,962ms**、全保存・両Master最終`clean`・exit0。OS cache未消去の単一実行比較で、安定した性能/p99やSQLite write同時競合を保証しない。

別fixtureの直接Python資源診断は5,000 file+1,000 directoryを保持し、全本文15,000回・三走査。process handle数は**165 → 最大6,172 → 165**、追記後public auditは`clean`。hookと事前audit付きの5,532msはpublic API性能へ合算しない。実8,192上限の資源負荷、50,000 stageでの性能、全platformでの受入は未確認。新GUI/実機/人の品質受入、provider RPC/model/Jev、CI成功の主張なし。

27.7秒の保存時間は引き続き応答性改善の対象。候補はauthority/起動/通常入力/provider/UIへ未接続で、turn/scheduler索引、明示hot-journal rollback、欠落stage repair、owner/2移行、native receipt intent/解除/baseline、prepare前の独立DB検査、保持/版移行と先行の全残条件を維持する。Material 3 ExpressiveのUIとCodex「新しい会話」の無効状態を維持する。NT-067/073の追加進捗で、全73要件・Phase0–8と全体ゴールはACTIVE。

最終Python AST・型検査・build・差分検査も成功。既存Material 3のclient assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`を維持した。

限定した独立read-onlyレビューに具体的な正しさ・データ整合性・handle解放の追加問題なし。実8,192負荷・複数helper合計資源・上限超過時の性能は接続前条件として残る。

## 2026-10-02追加: 独立DBが残る場合の旧Master処理の保留

[互換性検査と残る回復条件](negi-teams-master-conversation-inventory.md#2026-10-02-旧writerと独立dbの互換性検査)。既存owner/2 writerに対し、authorityの隣のDBとjournal/WAL/SHMを`lstat`で確認する。正しいDBも含め存在・アクセス不明時は保留し、authority/鍵の再作成より前に止める。準備・owner/stage・起動監査・通常予約と返却済みlease・provider process/thread/turn境界・Windows native owner解除へ接続した。更新の成功/例外双方で後検査し、非同期検査より前に入力・終端観測を固定する。旧診断は読み取り専用として保持し、owner解除previewは不可を示す。

最終関連6ファイルは**127件中126成功・1スキップ・失敗/取消0（35,441.5502ms）**。スキップはWindows上の非Windows owner preview試験。空/部分/正規DB・sidecarだけ・異なるentry種別、authority/鍵の消失、起動と予約後の出現、leaseの全更新、失敗した部分予約・終端保存、合成thread/turn dispatch、native receipt公開後を確認した。新しく開始できない境界と、既に保存された証拠を保持する境界を区別する。実Codex/model/Jev、GUI/実機・人の受入・CIの確認ではない。試験専用childの終了を待ち、Python AST・client/server型検査・build・差分検査も成功。独立read-onlyレビューの具体的な指摘は修正済みで、追加指摘なし。

繰返しの`lstat`はDB全体の原子的排他ではない。late detectionでは完了済みreceipt・終端と確認済み枠解放が既に存在し得るため、巻き戻さない。thread/start後の検出ではprovider側の空threadと未索引identityが残る可能性を保持する。全Master共通OS guard、参加writerと旧binaryのversion fence、owner/2→3移行、stage/receipt intent・baseline、初回threadの耐久性ある記録を明示DB rollbackより先に接続する。SQLiteの回復・修復APIと新しい会話の実provider/UI接続は今回の実装範囲ではない。

Material 3 Expressiveの画面構成を維持し、buildのclient assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`で一致した。新しい画面も共通tokensとPC/スマホそれぞれの導線へ接続する。保存性能、turn/scheduler全履歴、保持/版移行、欠落stage repair、実provider切替、人の確認、実機safe-area/keyboardと先行の全残条件を維持する。NT-067/073の追加進捗で、全73要件・Phase0–8とゴールはACTIVE。

## 2026-10-02追加: Master保存処理のWindows共通排他

[方式と検証範囲](negi-teams-master-conversation-inventory.md#2026-10-02-参加するmaster保存処理の共通os排他)。固定の空sibling fileと親directoryのnative handleをNodeへ移し、helper終了後もauthority root全体の排他を保持する。owner/stage・解除、production通常予約とlease、候補inventory、native recovery、Brainの起動・送信・terminal/unknown保存へ接続した。モデル応答待機には排他を保持せず、準備完了/turnEndを解放後に通知する。開始済み入れ子処理はjoinし、callbackを再実行しない。候補inventoryのread-only audit/lookupは新しいroot/guardを作らない。

関連8 test filesは**182件中181成功・1スキップ・失敗/取消0（198,548.3924ms）**。この実行開始後のstartup競合修正はBrain全ファイル**24/24成功（5,841.9578ms）**で別に検証した。スキップは非Windows owner preview。CLI/importの排他状態、native closeのfalse status、実case-sensitive directoryの異なるroot、他process/handle差替え/部分file、所有Node終了、入れ子join、保存結合を確認した。初期失敗は保持し最終成功へ混ぜない。最終Python AST・型検査・build・差分検査成功。独立read-onlyレビューでの具体的指摘は修正済み。実provider/model/Jev・新GUI/実機・人の受入・CIの確認ではない。

非canonicalなpath casingは保留し、productionのcanonical stateRootを使う。旧索引rootにguardが無い場合の明示移行、旧binaryのversion fence、owner2→3・receipt intent/baseline・初回thread記録、索引intentの通常記録への接続、hot-journal rollback/repair/保持と性能は引き続き必要。曖昧なtransfer/release時に残すprocess内registrationは、全native handleが残る保証ではない。Windows以外のguardは未対応で保留し、UNC/SUBST/外部同権限process/停電等の残条件も維持する。

Material 3 Expressiveは作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末へ実装済みで、今回は共通tokensと保存済みPC/375px画面を確認した。最終buildのclient assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`のまま。実機safe-area/keyboardと人の受入は未確認。新機能の画面はAPIが整った段階で同じPC/スマホ別導線へ接続する。Codex「新しい会話」は未有効化で、先行の全残条件・全73要件・Phase0–8と全体ゴールはACTIVE。


## 2026-10-02追加: 新規owner/3と復旧時のprocess作成時刻照合

[保存版と検証範囲](negi-teams-master-conversation-inventory.md#2026-10-02-新規owner3とnative-process作成tokenの復旧照合)。新規inspection/turn-admission/thread-start ownerを、root guardがnativeで取得した直接Node親PIDとcreation FILETIME付きのowner/3へ揃えた。既存owner/2の原文・署名・receiptは保持する。共通TS/native parserで版を厳密判別し、Windows復旧では同じprocess handleで生存状態と開始tokenを照合する。token一致の生存ownerは保留、不一致は元identityの終了を区別し、query/access失敗はunknown。生存processを停止しない。Linux owner/3診断は未対応でunknownを保持する。

最終関連9 test filesは**189件中188成功・1スキップ・失敗/取消0（202,725.2583ms）**。旧版原文receipt/retry、実live/dead試験owner、署名とmetadataの不正、native query failure、simulated PID再利用で記録ownerだけ解除し生存process identityを保持すること、通常起動・受付・索引候補を確認した。実OSのPID再利用を再現したとは扱わない。初回のfixture2件の不正な新版PIDを修正し、別の失敗logを保持した。最終Python AST・型検査・build・差分検査成功。独立read-onlyレビューの指摘は修正済み。合成providerと試験専用childだけを使い、終了を待った。

owner/3が残る場合のowner/2専用版へのrollbackは保留され、新版復旧が必要。旧binary/version fence、既存履歴baseline/移行intent、stage/receipt/turn/scheduler索引の全面接続、初回thread、明示SQLite rollback/repair/保持/性能、実provider会話切替と確認UI等は継続中である。Material 3 Expressiveのclient assets `index-CvLJ6iRB.css`/`index-C-cjKz75.js`は一致し、新GUI/実機/人の受入/実Codex/model/Jev/CI成功の確認ではない。先行の全残条件と全73要件・Phase0–8を保持し、ゴールはACTIVE。

## 2026-10-02追加: 既存stage/receiptの明示baseline移行

[保存版・移行条件と検証範囲](negi-teams-master-conversation-inventory.md#2026-10-02-既存stagereceiptの明示baseline移行)。全Masterの既存署名stageと復旧receipt原文を、固定preview proofとUUID decisionでcreate-onlyのv2 DBへ取り込む候補APIを追加した。原文・署名・旧owner版と未完了/unknown事実を保持する。全owner/recovery writer不在、繰返し全本文/identity/stamp照合、streaming保存、署名adoption baselineを要求し、実行当時のownerを捏造しない。v1 DBのaudit/appendはv1のまま自動upgradeしない。通常起動・読取から移行せず、認証済み人間確認UI/HTTP routeには未接続である。

commit前の実exitで残るDB/journalを保存し、commit後の返答消失は同じ確認による全Masterの読取照合だけで結果を返す。時間だけで移行helperをkillせず実終了を待ち、35秒の固定TS→Python helper遅延を検証した。helper不終了時のroot guard保持と進捗/取消UIは残る。従来50,000 stage予算はMaster別/全体とも維持し、receipt予算を分離した。receipt数はHMAC認証済みbaseline件数から計算し、他Masterの未署名path改変でstageの使用数を減らせない。物理DB上限でも原本を切り捨てない。

最終関連5 test filesは**153件中152成功・1スキップ・失敗/取消0（210,825.9579ms、exit0）**。Windows一時fixtureで全Master・旧新版原文・未完了/欠落/改変・競合/入力固定・実exit前後・35秒終了待ち・v1互換・縮小容量境界と移行後の他Master path改変を確認した。スキップは非Windows owner preview。独立レビューの30秒killと未署名path集計を修正し、追加の具体的指摘はなかった。前の150件・152件suite、初期の容量fixture失敗と修正後focused6件は別に保持し、合算しない。最終Python AST3件・型検査・build・差分検査成功。開始した試験childの終了を待った。最大履歴での性能や実停電/全platformは未検証である。

Material 3 Expressiveの作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末は実装済みで、最終buildのassets `index-CvLJ6iRB.css`/`index-C-cjKz75.js`は一致する。今回は新GUI/実機/人の受入/実Codex/model/Jev/CI成功の確認ではない。認証と保存APIを整えてからPC/スマホ別の移行/確認導線へ接続する。

受入前に既に失われた履歴の完全性はUnknown。旧binary/version fence、turn/scheduler baseline、通常stage/receipt intentの全面接続、native解除/owner baseline正規化、初回thread/returned identity/旧runtime静止、明示SQLite rollback/repair、保持/版移行/大規模性能、実機safe-area/keyboardなど先行の全残条件を維持する。移行済みDBでも未接続の通常writer/provider起動を保留し、Codex「新しい会話」は未有効化。全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: 署名済みDBの明示hot journal復旧

[方式・検証・残条件](negi-teams-master-conversation-inventory.md#2026-10-03-署名済みdbの明示hot-journal復旧)。original不変のclone preview、全Masterの署名/鎖/本文・filesystem照合、固定proofとUUID確認、署名intent/doneを追加した。nativeでstaged fileと最初のledger directoryをflush/write-through・上書きなしに公開し、intent公開後だけSQLite自身にoriginal rollbackを委ねる。途中page状態は同じjournalと同じ署名済みtargetへ戻れる同じdecisionだけ再開し、完了済み照会は後のowner/journalを変更しない。欠落stageを復元せず、unknown/部分記録を保持する。

DB/journalの容量を分け、streamingと空き容量検査を使う。全体検証をcloneごとに前後2回とし、Masterごとの反復全DB走査を除いた。経過時間だけでpreview/復旧helperをkillせず、actual closeとclone cleanupを待つ。アクセス拒否/invalid statを不在と扱わず、staged ledgerだけでもbootstrap・legacy TS/nativeの開始と解除を保留する。

最終関連6 files **171件中170成功・OS条件1スキップ・失敗/取消0（155,907.6142ms、actual exit0）**、Python AST・型検査・build成功。実Node/Python exit、SQLite 3.45.3のhot journal、構成した途中page、縮小容量と2/66 Master、35秒遅延、preview cleanup等の一時fixtureで確認した。独立レビューの5指摘を修正した。最大容量・実停電・native pager内の停止・実provider/model/Jev/CI成功を意味しない。

Material 3 Expressiveの作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末は実装済み。今回のbuildもassets `index-CvLJ6iRB.css`/`index-C-cjKz75.js`で一致した。合成Cookie/WSだけのUIでChromium1440×900/375×812/320×812、作業一覧→チーム、明暗テーマ切替、横幅一致、48px以上の操作と入力欄bottom712px < 下部ナビtop740pxを再確認した。対象console error/warning0、provider/model/Jev0、所有するbrowser/serverを終了した。Browser plugin not availableのため既存Playwright CLIを利用し、画像は公開差分の外へ保存した。実機safe-area/仮想キーボードと人の使いやすさの受入は残る。

明示復旧はtrusted-server候補で、人間確認UI/HTTP・通常の索引authority/providerには未接続。WAL/SHM/cold/super-journal/部分bootstrapの復旧、staged recordの手動照合、OS crash後の私的clone掃除、旧binary/version fence、新規receipt/native解除/baseline、turn/scheduler/初回thread、保持/版移行等の先行条件を継続する。Codex「新しい会話」は未有効化。NT-067/073の進捗で、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: 会話stage保存と状態照会の索引接続

[方式・境界・検証](negi-teams-master-conversation-inventory.md#2026-10-03-会話stage保存と状態照会の索引接続)。既存`MasterConversationAuthority.start/status`へserver内部の明示登録`stageStorage: "indexed"`を追加した。既定のlegacy登録とproduction callerは維持し、通常turn予約・provider起動・native owner解除の互換gateは保留を維持する。missing root/guard/key/DBをbootstrapしない。

共通root guard内で新規owner/3をfsyncし書込みhandleを閉じ、正確なowner全文hashとsigned headへ束縛したstage intentをDBへcommitする。そのACK後だけ最初のoperation directoryと同じ署名原文fileをcreate-onlyでfsyncする。各段階とowner除去前に再監査する。ACK消失/欠落/部分保存はownerと要求を保持し、次のdispatch/append・取消後付け・再実行を保留する。

`latestStage`は認証済み索引の全stageから要求末尾を返す。`status`はroot guard内で署名鎖・遷移・HMAC・原文hash・FS二重走査を通した結果を前後比較する。末尾/operation消失や未materializeでも要求と既知identityを`needs_reconciliation`で保持する。改変/authority消失は保留し、読取から修復・provider起動・owner解除をしない。

最終関連7 test files **182件中181成功・OS条件1スキップ・失敗/取消0（172,789.2133ms、actual exit0）**。新規単独11/11（120,924.8735ms）と初回focused1件は重複し、合算しない。5段階のDB先行順序、同ID再実行0、lost ACK、末尾/operation削除、改変、移行baselineへの追記、dispatch前後失敗、missing root/key/DB、owner差替え、実Node childのdispatch intent後exit27・読取再接続・解除保留を確認した。独立read-onlyレビューは今回の4実装/test filesに重大な具体的指摘なし。最終Python AST4・型検査・build成功。開始した試験childの終了を待った。

small fixtureの5段階保存と同ID再照会を含む初回focused試験時間は14,886.1116msで、複数の全監査/helper起動を含む。実RPC/UI latencyや大規模履歴の受入性能ではない。通常入力へ完全走査は接続しない。参加writer間のroot guardに限る保証で、外部同権限ABAや旧binary/version fenceは残る。

Material 3 Expressiveの作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末は実装済みで、今回のbuildもassets `index-CvLJ6iRB.css`/`index-C-cjKz75.js`と一致する。今回は新GUI・実provider/model/Jev・実機・人の受入・CI成功の確認ではない。直前のPC/375/320px・両テーマの画面検証と、未確認の実機safe-area/keyboardの区別を維持する。

新規receipt intent/native解除/owner baseline、turn/scheduler baseline、初回thread/戻りidentity/旧runtime静止、認証済み確認UI、DB/欠落stageの修復・保持・版移行・性能、未対応journal/部分記録/OS crash cleanup、実停電/UNC/Linux等の先行条件を継続する。Codex「新しい会話」は未有効化。NT-067/073の追加進捗で、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: 復旧receipt intentと正確なowner解除

[方式・検証・残条件](negi-teams-master-conversation-inventory.md#2026-10-03-復旧receipt-intentと正確なowner解除)。trusted serverの固定turnRoot/scheduler登録を要求する候補APIを追加した。索引にあるthread-startだけを対象に、署名済みreceipt原文・正確なowner SHA・context SHA・signed headをDBへ先にcommitする。Windows nativeで同じdecision/prefixの原文を公開し、現在proofとnative process作成tokenを再検査して正確なdead owner handleだけを解除する。owner解除をprovider操作の完了として扱わず、不明な要求を保持する。

独立レビューで、署名済みproofだけの比較と、verifier return後のscheduler更新競合を見つけて修正した。固定read-only Node verifierで現在のturn/scheduler/owner baselineを再計算する。さらにFileSchedulerと同じcreate-only lockを最終proof〜intent commit、native公開/owner解除〜解除後proof/最終監査まで保持する。他writerのlockは変更せず保留する。参加writer間の保証で、root guardを使わない旧binary・同権限writerのABAは残る。

intent/部分file/公開後/解除後の実exitでは同じdecisionと原文だけを照会・再開する。改変/別decision/欠落receiptとowner不在は保留し、providerを再実行しない。完了済みreceiptのACKは後のscheduler状態を変更しない。native release helperは30秒でkillせず実終了を待つ。

最終関連8 test filesは**200件中199成功・OS条件1スキップ・失敗/取消0（664,082.5678ms、actual exit0）**。新規18ケースにはintent/部分書込み/公開/解除後の実process exitと同一decision、移行baseline、原文/prefix/HMAC/live identity、未署名path容量、35秒終了待ち、現在proofの鮮度、verifier return直後のappend/release競合、foreign lock/context/未対応kindを含む。初期15/15（304,214.2679ms）はscheduler競合修正前、focused5成功/13 name-filter skip（97,986.4787ms）は修正後の別集合で、最終suiteと合算しない。独立read-only再レビューで参加scheduler競合の閉鎖を確認し、追加の具体的blockerはなかった。Python AST5・型検査・build・mjs構文・差分検査成功。compiled fallbackはmodule読込と不存在authorityのread-only保留/actual exit1を確認し、compiled側の実復旧全経路試験ではない。開始した試験childは終了を待った。実provider/model/Jev/新GUI/実機/人の受入/CI成功を確認した結果ではない。最大履歴/実停電/UNC/Linuxは未検証。

Material 3 Expressiveの作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末は実装済みで、今回のbuildもassets `index-CvLJ6iRB.css`/`index-C-cjKz75.js`と一致する。新GUI/実機/人の受入は今回確認していない。実機safe-area/keyboardと全導線の受入は残る。

通常authorityのownerRecovery/releaseOwner・legacy CLIのDB presence保留は維持し、候補APIはproduction caller/HTTP/認証済み人間確認UIへ未接続。owner baseline正規化、turn/scheduler索引baseline、参加version fence、初回thread/戻りidentity/旧runtime静止、DB/欠落stage repair・保持・版移行・性能、未対応journal/部分記録/OS crash cleanup/実停電/UNC/Linux等の先行条件を継続する。Codex「新しい会話」は未有効化。NT-067/073の追加進捗であり、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: 明示登録したauthorityのowner復旧と同じ確認IDの照会

[方式・検証・残条件](negi-teams-master-conversation-inventory.md#2026-10-03-明示登録したauthorityのowner復旧と同じ確認idの照会)。server内部で`stageStorage: "indexed"`を登録したauthorityの`ownerRecovery/releaseOwner`を索引receiptとWindows native解除へ接続した。固定したroot/turnRoot/scheduler pathと正規cwdの署名hashを使い、thread-start/inspection/turn-admissionの3種類を再検査する。通常turn・起動・providerと既定legacyのDB presence保留は継続する。

返答消失後はpreviewで元の確認IDを読み、同じUUID/proof/原文だけを明示再開する。新しい`ownerRecoveryStatus`はintent保存・receipt公開・owner不在・別owner・別記録欠落を読み取るだけである。移行した過去receiptはreadonly ACKに使い、native解除へ流用しない。owner解除後も`operationComplete: false`を維持し、provider不明結果を完了と扱わない。

独立read-onlyレビューで見つかった、別receiptの欠落をpreviewだけ`intent_saved`と表示する不整合を修正した。preview/statusとも`storage_pending`を返し、ownerを保持する回帰を追加した。再レビューで追加の具体的blockerはなかった。

最終関連7 test filesは**148件中147成功・OS条件1スキップ・失敗/取消0（585,547.7888ms、actual exit0）**。実行中の15 runtime/test filesのhashは不変だった。Python AST5・固定mjs構文・client/server型検査・build・差分検査成功。開始した試験childは終了を待った。新規14ケースを含む最終集合であり、途中focused集合と合算しない。client assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`と一致する。

Material 3 Expressiveの作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末を維持する。今回新GUI/実provider/model/Jev/実機/人の受入/CI成功を確認した結果ではない。production caller/HTTP/認証済み確認UI、通常owner baseline・turn/scheduler索引、version fence、初回thread/戻りidentity/旧runtime静止、repair/保持/版移行/性能、実停電/UNC/Linux、native phoneのsafe-area/keyboardと全導線受入が残る。Codex「新しい会話」は未有効化。NT-067/073の追加進捗であり、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: owner取得時の索引headと後続行の照合

[方式と境界](negi-teams-master-conversation-inventory.md#2026-10-03-owner取得時の索引headと後続行の照合)。明示indexed登録の3種類の通常owner取得をowner/4へ接続した。取得時点の署名headと固定登録contextをownerへ束縛し、通常audit・読取専用ownerBaseline・stage/receipt intentでprefixと同じownerの後続行を確認する。別writer/request/context、future/変更head、HMAC不一致は保留する。過去receiptは保存直前までの行を照合し、後の正当な処理を過去ownerへ帰属させない。

owner/4またはそのreceiptを、missing DBからlegacy解除/移行へdowngradeしない。通常legacyと過去owner/2・3の原文は保持する。旧互換fixtureの署名ミスと、native preflightのDELETE sharing不具合を修正し、native readerと正確なopened ownerで照合する。fixtureでの旧形式作成は製品のconversion APIではない。

最終関連8 test filesは**156件中155成功・OS条件1スキップ・失敗/取消0（705120.9183ms、actual exit0）**。実行中の17 runtime/test filesのhashは不変だった。Python AST5・固定mjs構文・client/server型検査・build・差分検査成功。独立read-onlyレビューは署名形式、取得prefix/後続行、SQLite/FS snapshot、欠損DBのdowngrade拒否とWindows native/旧形式の互換境界を確認し、material findingなし。レビュー側の変更・試験の重複実行はない。開始した試験childの終了を待った。途中focused集合と最終suiteは合算しない。client assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`と一致する。

production caller、通常turn/provider/起動、認証済み人間確認UIの互換gateは維持する。turn/scheduler索引baseline、初回root/config/targetとreturned identity/旧runtime静止、参加version fence、repair/保持/版移行/性能、外部rollback/ABA、実停電/UNC/Linuxとnative phone/全導線の人間受入は残る。Material 3 Expressive assetsを維持し、今回新GUI/実model/Jev/CI成功の証拠ではない。Codex「新しい会話」は未有効化。全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: 通常turnと共有schedulerの保存境界

[接続条件と方式](negi-teams-storage-journal.md)。通常FileSchedulerとscheduledMasterTurnsへserver登録のjournal境界を追加した。共通storage scope→exclusive scheduler lock→元snapshotのaudit→固定intent→create-only/正確なoffset書込みとfsync→保存後のauditを使う。全scheduler writer pathsが同じ境界を通り、callbackや登録元の変更を原文へ使わない。turnのrequest intentはdirectory作成前に保存し、各leaseも同じscopeで前後照合する。

dispatch ACK消失・部分記録は未送信取消へ変換しない。既存dispatch/provider/outcomeがある場合の取消拒否を既定legacyにも適用し、oversize artifactは既存readerの上限に合わせ保存前に拒否する。unknown、出力保存失敗、未完了intentのclaimは保持する。公開済みevent/原文を自動で削除・書き直し・再送しない。

独立read-onlyレビューで、request intent中の公開scheduler path変更が別台帳へsubmit/claimを書ける経路を見つけて修正した。既定/journalとも実I/Oをconstructor固定pathへ限定し、intent後・directory作成前・各scheduler呼出し前後・最終audit後の照合を追加した。設定済みA/B不変・turn directory未作成・claimなし、最終audit中の変更による既存claim保留、既定schedulerの検証callback中の変更拒否の3回帰を追加した。

最終関連9 test filesは**196件中196成功・失敗/取消/スキップ0（108785.4547ms、actual exit0）**。新規19ケースを含み、Windows nativeの共通scope/最後の枠競合と既定turn/起動/会話/Task互換を確認した。実行中tracked runtime/test307 files hash不変、client/server型検査・build・差分検査が成功した。独立read-only再レビューでP2閉鎖・追加material regressionなし。監査側の変更/試験重複はない。開始した試験childの終了を待った。修正前193/193と途中focused30/30を最終suiteへ合算しない。client assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`を維持する。fixture callbackは製品の署名DB/baseline/repairの実証ではなく、今回新GUI/実model/provider/Jev/実機/人の受入/CI成功を確認した結果ではない。

これは通常の保存経路へ差し込むinterfaceと排他/公開の実装であり、署名付きturn/scheduler索引の保存実装、明示baseline・参加version fence・production caller/起動/providerへの全面接続・認証済み確認UIは次の工程である。Codex新規会話は未有効化。Material 3 Expressiveの既存画面を維持し、初回thread/returned identity/旧runtime静止、repair/保持/性能、旧dispatch/Jev/知識/Policy/履歴、実機safe-area/keyboardと人の受入を含む全73要件・Phase0–8を保持する。ゴールはACTIVE。

## 2026-10-03追加: 通常turnと共有schedulerの実署名索引

[登録・baseline・保存方式](negi-teams-runtime-inventory.md)。既存signing authority/native root scopeを使い、固定schedulerとturnRootを独立のglobal signed SQLite台帳へ保存する実装を追加した。共有TaskのeventをMasterごとのstage headへ帰属させず、既存stage/owner/recoveryの形式を維持する。実callbackを通常FileScheduler/scheduledMasterTurnsへ登録できる。

原文・file stamp/contextを含むpreview proofと明示decisionを照合し、scheduler lockの内側でpersistent registration marker→create-only DB baselineを保存する。同じdecisionはreadonly ACK。全appendは元snapshot/head CAS付きsigned intentを先にcommitし、原文公開は既存保存境界に渡す。欠落/先行prefixはpending、改変/部分/未索引/HMAC/schema不一致は保留する。DB欠損・部分bootstrap・hot journalを自動修復せず、既定writerはmarker/DB/sidecarsを開かず拒否する。

独立レビューの3指摘を修正し、全baseline artifactのworkIdをmarker/DB作成前に照合、既定Masterのroot作成/全artifact公開とadoptionを同じscheduler lockで直列化、SQLite page上限・COMMIT前後のDBサイズ・新規requestのturn directory上限をintent前に検査する。空schedulerの存在も署名し、その消失や未索引出現を保留する。追加6回帰でheadと物理副作用を確認した。独立再レビューで4点閉鎖・追加material regressionなし。監査側の独立focusedは1成功/18名前filter skip・失敗/取消0、15214.8865ms、actual exit0（stdoutのみ、log fileなし）で、親の最終suiteとは別集合である。

最終関連10 test filesは**215件中215成功・失敗/取消/スキップ0（176428.22ms、actual exit0）**。新規19ケースと既存196ケースを含む。実行中tracked runtime/test311 files hash不変、client/server型検査・build・Python AST・差分検査が成功した。ビルド済みserver moduleから固定helper fallbackを使い、実native guard/signing authorityでbaseline→scheduler append→clean audit/seq2を確認した。開始した試験childは実終了を待った。修正前209/209、途中focused6/6、監査側focused1/1を最終suiteへ合算しない。client assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`を維持する。

production/HTTP/認証済み確認UIと全Task/Master/旧dispatchへの登録、owner/4の取得headと後続行のruntime統合、起動/returned identity/旧runtime静止・root-wide参加version条件、bootstrap/journal repair・retention/版移行/性能、外部anchor/同時喪失/非参加ABA・実停電/UNC/Linuxは残る。Material 3 ExpressiveのPC/スマホ別導線は維持し、今回実機safe-area/keyboard・人の全導線受入は確認していない。Codex新規会話は未有効化。全73要件・Phase0–8を保持し、ゴールはACTIVE。

## 2026-10-03追加: Authorityの実署名runtime受付と起動監査

[接続と所有記録の方式](negi-teams-runtime-inventory.md#2026-10-03追加-authorityの通常受付起動owner5)。固定server登録のstage/runtime索引を組にしてAuthorityがscheduler/turn両journalを構築し、通常admitTurn/lease・起動監査・status・復旧へ接続した。owner/5がstage/runtime両取得headと固定contextを署名し、原文requestとschedulerのMaster/request hashを照合する。共有Task/別Masterの進捗と過去receiptに別ownerの作業を帰属させない。pending/変更prefix/将来head/別contextを保留し、既存owner2/3/4とそのreceiptを保持する。

新形式のnative dead-owner解除もexact decision/proofを使い、provider/実turnの再送・実行済み扱いはしない。DB欠損からlegacy解除へ降格しない。既にguardを持つparentがruntime監査済みscheduler digestを固定Node helperへstdinで渡し、childは原文照合のみ・append拒否でguardの再取得を避ける。初回root/key/indexを自動生成しない。

最終関連16 test filesは**343件中342成功・失敗/取消0・スキップ1（636046.6886ms、actual exit0）**。スキップはWindows以外向けの診断。実行中runtime/test312 files SHA不変。新規native7ケース（通常受付/lease/startup、共有Task進捗、runtime prefix/context、ACK消失保留、別local受付の拒否、native owner解除/再照会、DB欠損のlegacy降格/鍵再作成拒否）と、owner2/3/4/5共通fieldの回帰1ケースを含む。focused7/7・3成功/4名前filter skip・1成功/4名前filter skipを合算しない。型検査/build・Python AST4・固定mjs構文・差分/秘密情報pattern検査が成功し、compiled実Authority→固定helper fallback→実native/signing authorityで通常受付→未送信取消→startup read-only→runtime clean/artifacts2を確認した。開始childは実終了済み。独立read-onlyレビューで追加のmedium以上の問題は確認されず、レビュー側の変更/試験実行なし。

過去owner/5 receipt件数×共有runtime全履歴scan/tail照合の大規模時間とstage helperの30秒制限への影響は未計測であり、有効化前の性能条件として保持する。今回のWindows native/DB確認は新GUI・実model/provider/Jev・実機・人間受入・CI成功の確認ではない。Material 3 Expressive client assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`を維持。

production TaskService/HTTP/M3はまだ新しいindexed登録を有効にしていない。全writer参加/version条件・旧runtime静止、初回index設定、認証済み確認ID/復旧画面、実provider/停止/transport・長期性能・実機safe-area/keyboard・人の全導線受入を含む残る全工程を維持する。Codex新規会話は未有効化、全73要件・Phase0–8と全体ゴールはACTIVE。

## 2026-10-03追加: Task・Master・統合の共通保存登録

信頼するserverの別引数から、Task stateRootに固定したstage/runtime登録をLocalTaskServiceへ渡せるようにした。clean audit/既定writer fenceをproof/result store作成前に確認する。Taskの全scheduler操作を同じjournal writerに接続し、indexed Master受付は入力snapshot/server UUID→configuration admission→通常Authority owner/5/lease経路を使う。統合preview/実行/停止/成果照合と静的統合レビューの復元も、Task contextの固定schedulerを使い、別pathは拒否する。[登録方法と範囲](negi-teams-runtime-inventory.md#2026-10-03追加-taskmaster統合サービスの共通登録)。catalog/HTTP/modelからindexed modeを自動選択しない。

最終関連15 test filesは**139件中139成功・失敗/取消/スキップ0（702620.7437ms、actual exit0）**。実行中runtime/test313 files SHA不変。新規native4ケースは、未登録の初回状態、実owner/5 Master枠→Task2件→実Git/worktree/機械検証による統合→静的レビュー復元、DB欠損でのlease/読取/既定reopen拒否、configuration待機前の入力snapshotを含む。fixture Sol2/Astra0、復元head/呼出回数不変、canAccept前後一致、別scheduler拒否を確認した。途中focused2の3/3・253517.6393msを合算しない。修正前focused1の2成功/1失敗は復元fixtureのgraph順と実manifest順の不一致であり、fixtureを実manifest順へ直した。sourceの照合条件は維持した。

型検査/build・差分/秘密情報pattern検査が成功。compiled実TaskService→固定helper fallback/native署名→indexed通常Master受付/未送信取消/startup読取→runtime clean/artifacts2・同じscheduler instanceを確認し、開始childは実終了済み。独立read-onlyレビューで追加medium以上の問題は確認されず、レビュー側変更/試験実行なし。focused2のE2E全体233837.2414msにはGit/worktree/Task/統合/復元と照合を含み、個別応答時間や大規模性能の証明ではない。Windows以外、実provider/停止・transport、複数process競合・長期性能は未検証。Material 3 Expressive client assetsは`index-CvLJ6iRB.css`/`index-C-cjKz75.js`を維持する。

server index/HTTP/M3での有効化、旧CLI/MCP/PTY/過去binaryの参加version・静止、全Masterのstage設定、初回root/key/indexの明示操作、停止/transport/実provider・性能/保持/移行・実機/人の受入は残る。全73要件・Phase0–8の全体ゴールはACTIVE。Material 3 Expressiveの既存画面資産とPC/スマホ別導線を維持し、今回画面/実機/人間受入の完了を主張しない。

## 2026-10-03追加: Material 3 Expressiveの保存確認・登録・復旧画面

[操作・境界・証拠と残条件](negi-teams-storage-console.md)。認証済み`/storage`にstage登録、runtime baseline登録、SQLite hot journal復旧を接続した。PCは操作一覧＋詳細、スマホは操作選択＋単一詳細。明暗テーマ・下部ナビ・reduced motionと設定往復を共通化した。作業一覧・Task・レビュー・初回設定・知識・チーム・会話・端末のM3資産を維持し、保存確認の新画面にも同じ表現を適用する。

trusted catalogのread-only検査から固定root/turnRoot/sharedscheduler/Master IDを登録し、Cookie認証・Origin・正確なJSON・明示確認を要求する。初回root/key/guardを自動生成しない。maintenance起動と当該serverのexecutionHeldに限り保存し、登録・復旧後も実行を開始しない。通常起動はサービスopen前にstage/runtime DB・marker・sidecarを検査し、stageだけの存在でも旧実行経路を保留する。設定・保存検査失敗時も診断HTTPを残す。

確認IDごとのlocalStorage記録、複数タブの保持内容選択・storage event・送信直前再読込みを追加した。通信断後は元ID/proofで未保存内容を続けるか受理済み内容を照合し、providerを再送しない。受理した当該IDだけ消去できる。stage状態は指定Master、runtimeはroot全体の範囲を明示する。

最終修正後の関連3 test filesは**60/60成功・失敗/取消/skip 0（67582.3314ms、actual exit0）**、実行中runtime/test317 SHA不変、型検査/build/差分検査成功。先行11files **190/190・515254.7829ms・actual exit0**はWindows scheduler比較・スマホ見出しの修正前であり、最終60件へ合算しない。独立read-onlyレビューの起動fence・複数タブ・scope・Windows path互換指摘を修正し、再レビューで未解決Medium以上なし。監査側の編集・試験再実行なし。

Browser plugin not availableのため既存Playwright CLI/Chromeでビルド済み実serverと独立native fixtureを操作した。ログイン、実stage/runtime登録、2タブ保持、保存後応答切断→元ID再確認→当該IDのみ消去、実hot journal→複製preview→正確な元DB hashへの復旧/同ID ACK、通常再起動の実行保留、keyboard Space、設定往復、1440/768/375/320px・明暗・テーマ保持・reduced motionを確認。最終通常画面の予期しないconsole/page error0、通信断注入のexpected net::ERR_FAILEDだけ1件。GUI証拠は公開差分外へ保存した。client assets名の一致だけを新HTMLの証拠にせず、最終画面を直接検証した。

旧server/外部writerの停止は運用条件で、当該serverの保留や画面チェックはroot-wide version参加・外部process静止の測定証拠ではない。初回root/key/indexの明示操作、全Master/旧writer参加、通常indexed production有効化、owner/欠落stage等の完全な手動復旧導線、性能/保持/移行/実provider/停止/transport、実機safe-area/keyboard・人の全導線受入を継続する。Codex新規会話は未有効化、全73要件・Phase0–8と全体ゴールはACTIVE。今回のlocal/native/GUI検証をrelease・実model/Jev・CI成功と扱わない。

## 2026-10-03追加: Material 3 Expressiveで初回保存先を準備する

[方式・操作・検証と残条件](negi-teams-storage-bootstrap.md)。認証済み保存画面へ「初回の保存先を準備」を追加し、未作成root/key/native guard/Master/turnRootを固定server登録・明示確認からcreate-onlyで公開する。元IDの署名intentと独立scheduler fenceをtarget前に保存し、途中終了後は同じID・proof・native identityだけで続ける。未知sourceの削除、鍵再生成、別ID再実行を行わない。初回準備だけでも通常legacy起動を保留する。

全stage helperへtrusted bootstrapContextを渡し、runtimeにも同じ登録を固定する。片側receipt喪失・別authorityのscheduler誤採用を拒否し、新authorityのreceipt SHAを署名metadataへ束縛する。初回/partialは原文＋FileScheduler reducerをnative proofへ照合し、完了済み準備のACKは後日のruntime破損/hardlink/directoryから分離する。容量とWindows SQLite pathの必要条件を鍵作成前に検査する。既存legacyの署名field/domainを変更しない。

最終修正後3files **47/47・失敗/取消/skip0・129023.057ms・actual exit0**、freeze320 SHA不変。先行15files **272/272・694975.3746ms・actual exit0**はその後のbootstrap helper/test 2files修正前で、最終47件へ合算しない。独立read-only再レビューで残存blockerなし。型検査/build/AST4/差分検査成功。途中のruntime初回fence拒否はsourceを修正し、実SQLiteで失敗した長い日本語pathは対応を主張せず初回拒否へ変更した。

Browser plugin not availableのためPlaywright CLI/Chromeを使い、compiled実serverでstate parentだけのfixtureから製品操作による初回鍵/root/turns作成、保存後応答切断→元ID照合→全native identityとkey/両receipt SHA不変、初回だけの通常起動保留、stage/runtime登録まで確認した。1440/768/375/320px・明暗・Space確認・theme/reduced motion・設定往復、空白/overlayなし・予期しないerror0（expected応答切断1）を確認。GUI証拠は公開差分外。通常indexed実行は開始しない。

全Master選択・全旧writer/version参加/外部静止測定、通常indexed activation、owner/欠落stage/部分bootstrap等の完全な復旧、保持/版移行/性能/外部anchor・実停電/UNC/Linux、実provider/停止/transport、実機safe-area/keyboardと全導線の人による受入を継続する。contextを省いたtrusted内部呼出しは製品consoleのcross-root保証外。Codex新規会話は未有効化。Task/Jev/知識/Policy/履歴を含む全73要件・Phase0–8の全体ゴールはACTIVEで、このlocal/native/GUI検証を完成/release/CI成功と扱わない。

## 2026-10-03追加: 開始前失敗の確認・明示終了

[操作・移行・残る条件](negi-teams-preflight-recovery.md)。Material 3 ExpressiveのTask画面に未実行の確認、差分の表示、明示確認、開始要求の終了、署名記録欠落時の保留画面を接続した。開始・確認・終了を同じ排他的ownerで順序付け、実行台帳/登録/出力記録なし、固定契約・現在のGit・signed plan・clean native indexを再照合する。元要求・失敗・差分・通知を保持し、一つのterminal scheduler eventで古いrunの再登録を止める。新規契約による続行と同じ要求の再送を区別する。

新しい終了writerは既定off。全reader/writerの停止・backup・一括更新後に、trusted server起動のNEGI_PREFLIGHT_CLOSURE=close_unsubmitted/1だけで有効にする。旧readerの固定fixtureは新eventをfail closedし、初回close後の旧binary downgrade/混在は非対応。外部processの参加・停止を自動測定したことにはしない。

終了後も署名鎖・原要求・失敗・snapshot・signed planと現在の実行記録の不在を照合する。欠測・破損・後発owner/ledger/artifactは保持表示とし、未知のreviewを読取中に採用しない。読取helperだけ20秒で停止要求し、実process closeまでguardを保持する。書込みhelperは期限でkill/再試行しない。configuration writer解放後に通知を読み、shutdownは開始処理・精算・Master停止を待つ。

最終関連2filesは40/40成功、失敗/取消/skip 0（81094.8081ms、actual exit0）。型検査/build/差分検査成功。実行中のruntime/test/固定fixture 327 filesのSHA不変を確認する。先行4files 67/67は独立レビュー修正前であり、最終40件へ合算しない。旧reader試験のVM realm比較と、activationが既定offになった後の合成reader設定を修正した途中失敗も私有証拠に保持する。

Browser plugin not availableのため既存Playwright/Chromeを使用。合成prepare失敗と実native索引・compiled HTTPで確認→Space明示確認→終了→再読込→close intent欠落の保持画面を検証する。1440/375/320px、明暗、48px操作、320pxのカード下端/下部ナビ、theme保持、横はみ出し/overlay/予期しないconsole/page errorなしを確認する。GUI証拠は公開差分外で、実Codexモデルの成功とは扱わない。

全73要件・Phase0〜8と全体ゴールはACTIVE。旧実モデル要求を再送しておらず、その元例外も復元しない。実Astra→Sol→レビュー→Astra、stale/未知ownerと部分作成の汎用復旧、全reader移行の実証、directory metadataを含む停電/UNC/Linux、外部writer隔離、Jev・知識・Policy・履歴・旧dispatch全面移行、実機safe-area/keyboardと利用者受入を継続する。draft進捗でありproduction activation・release・全体完成・CI成功ではない。

## 2026-10-04: 統合の重複範囲を統括へ戻す導線

Material 3 Expressiveの統合画面に、検証済み成果の変更範囲が重なる場合の相談カードを接続した。全sourceを既存の認証済みreaderで照合した後だけ、重なるパス・元レビュー・契約版/成果hash/受入条件入り依頼文を表示する。clipboard成功/失敗、選択変更/再取得時の古い案内消去を区別する。重なる所有範囲を許可する変更、モデル起動、差分適用、自動受入はない。詳しい範囲と途中失敗は[統合画面の記録](./negi-teams-integration-execution.md#2026-10-04-重なる変更範囲を統括へ戻す)を参照する。

新規境界1＋既存統合3の4/4成功（失敗/取消/skip 0、333502.5711ms、actual exit0）、型検査/build/差分検査成功。保存済みfixtureとcompiled HTTPの画面5ケース＋未完了1ケースを補助修正後に確認し、見出しだけの最終変更後は合成sourceで1440/375/320px・明暗6ケースを再確認した。予期しないconsole/page error/横はみ出し/overlay0、48px、見出し1行、キーボードコピー/clipboard読戻し。期待するpreview409のresource errorは別記録。補助試験の失敗は保持し、成功に合算しない。実モデルturn0、人間受入null、私有helper/server/browser終了。

過去節の「実Astra→Sol→レビュー→Astraは未確認」は、[現在の実結果伝達の証拠](./negi-teams-verification-handoff.md)を優先して読む。実Codexとindexed保存の同一Astraへの結果伝達・再起動復元は既に確認済みで、実利用者受入は未取得。別ファイルの実コード分解/統合/後続も[既存QA](./negi-teams-code-integration-qa.md)で確認済み。今回これらを再実行していない。

全73要件・Phase0〜8と全体ゴールはACTIVE。今回の相談UIを任意の実コード競合解消・利用者受入・全体完成へ換算しない。native Luna調査の開始保留を維持する。保存の版移行/旧writer/汎用復旧/性能、外部CLI制御、Jev全gate/日本語/残高上限、知識寿命/複数事例/派生失効、Policy利益と人間承認、履歴最新性、実機safe-area/keyboardは継続する。CI結果空のdraft進捗である。

## 2026-10-04追加: M3の元成果確認と専用の解決Task

[方式・操作・固定版・互換条件・最終証拠](negi-teams-integration-resolution.md)。統合相談→Astraによる全原文/契約/必須仕様/固定検証の再読→全受入条件を引き継ぐ専用案→Material 3 Expressiveの元成果確認→署名契約/新worktree→直接Sol→固定検証→通常レビューを接続した。PCは一覧＋詳細、スマホは選択＋単一詳細。確定前に元成果のレビューと条件を表示し、固定版と原文はdetailsで確認する。

元契約・仕様・artifact・差分・版・取消と新契約の追加仕様を、確定/開始/claim/実thread/start・turn/startで照合する。native→review guardを実RPC応答まで保持し、送信前拒否と送信後の結果不明を区別する。原文・条件・コマンド・資源のunion上限は承認前に拒否し、切捨てない。draft v2とintegration_resolutionの設定/Task class/scheduler記録で、旧readerや元成果admissionを復元できないCLI/runnerを拒否する。元差分・主checkout・人間受入を自動変更しない。未送信終了では元の担当/read-write権限を保持する。

最終の解決2件は2/2・失敗/取消/skip0・278004.3927ms・actual exit0。直前の関連24件中23成功/1再起動fixture手順失敗（actual exit1）を保持し、修正したfixtureの影響範囲だけ再実行した。通常の契約確定/直接Solも正規化修正後に確認。型検査/build/差分検査成功、GUI6ケースと最終buildの代表2ケース、48px・横超過/overlayなし・予期しないconsole/page error0、アニメーション完了後の画像を確認した。重複集合は合算しない。独立read-only監査で追加material blockerなし、監査側変更/テストなし。

実providerでのこの新経路、任意のコード競合の品質、部分作成/unknownの完全な復旧、reader/writer参加・版移行・保持/性能、実機safe-area/keyboard、人の全導線受入を継続する。既存の実Astra結果伝達/別ファイル実コード統合を新経路の実モデル証明へ換算しない。native Luna開始保留、Jev/知識/Policy/履歴等の残工程、全73要件・Phase0–8を維持し、全体の完成宣言ではない。

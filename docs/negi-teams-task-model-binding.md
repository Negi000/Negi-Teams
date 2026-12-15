# CR-03: Taskへモデル設定の固定版をつなぐ

2026-10-10現在: 元登録loaderとV2 participant/revision readerを、明示opt-inの保存済みsetup/indexed通常起動・統括planner・認証M3契約確認へ接続した。新規計画は保存profileと実際のcatalog/accountを照合し、元Taskの再読は元設定・署名・契約を保つ。登録は実行開始と分ける。対応adapter版・検証済みaccount・明示effort・active project共通の常駐統括profileを要求し、異なる割当は保留する。R2の実provider一巡/成果反映、R3a/bの設定UI/切替実適用、R1b残状態は未完了。[検証と残件](negi-teams-implementation-status.md)を参照する。以下は先行段階の記録。

2026-10-09。CR-02の保存基盤に続く実装境界。固定版/V2設定、schedulerと台帳の参加者を実装した。V2 Taskのauthoring・署名・runner・owner・復旧を結ぶ本番経路は未接続で、writerの解禁はしていない。[モデル設計](negi-teams-model-role-design.md)と[証拠台帳](negi-teams-readiness.md)を参照する。

## 通常Taskサービスへの接続の追記

2026-10-10 R1b現在: `originalOwnerRecovery: parent-held/1`を認証Task APIとMaterial 3 Expressiveの照合/確認/復旧へ接続した。元run/config/binding/claim/attempt/intentと署名済み終端・固定check・全Job終了に束縛し、親が証拠/予約をcommitまで保持する。モデル/check/新attemptを開始せず、元profile/model/effort/permission・成果・受入を維持する。実ブラウザーPOSTのACK喪失→再照合→Task/Review→再読込で終了確認済みの枠0を確認し、unknownは保留/枠1のまま。APIへconfig/source digest以外のprivate fieldを渡さない。通常起動のV2/能力登録は既定無効、R1b残状態とR3a/bの自由なモデル/担当割当UI・実適用は未完了。[検証と残件](negi-teams-implementation-status.md)を参照する。

### 先行実装の記録

2026-10-10 R1b最新: 元run/config/binding/claim/attempt/intent、署名付き終端と固定check artifact、全tree/2終了証拠へ束縛したowner finished publisherを追加した。`originalOwnerFinishPublication: signed-terminal/1`は既定無効のhost能力で、モデル送信/check/新attemptを行わない。元profile/model/effort/permissionとscheduler claimを保持する。独立レビューでhelper終了/foreign lock生成とcommitの競合を確認したため、scheduler解放と通知/Review hookを削除した。Nodeがnative source/owned reservationをcommitまで保持する復旧、HTTP/M3、R2通常登録、R3設定UI/実適用は残る。[検証・訂正と残件](negi-teams-implementation-status.md)を参照する。

2026-10-10 R1b owner最新進捗: 新規V2 runnerをrecoverable owner/3へ接続した。元run/config/binding/claim/attempt/intentの6 pinに実Windows PID/作成時刻と元probe path/hashを加え、全tree/2 native署名証拠を再読する機械的照合を追加した。旧owner/2とtree/1は互換読取のみで、crash証拠へ昇格しない。ホスト終了後もfresh hostから書込/compileなしで照合し、live/reused/unknown・未知lock/pendingを保留する。Task固定版、要求/観測モデル、役割割当、permissionは保持した。終了証拠からのnative finished/guard producer、Task authority/lease復旧、R2通常登録、R3設定UI/実適用は残る。[確定検証と残件](negi-teams-implementation-status.md)を参照する。

2026-10-10 R1b最新進捗: 元のindexed scheduler保存を認証`/storage`から照合・明示復旧できるようにした。current signed headとprivate native identity/bytesをpreviewへ束縛し、apply時に再照合する。V2の復旧も明示書込参加者と元revision/abandon verifierを必要とし、通常serverの非登録V2は保留する。元profile/config/binding/permissionとsigned event列を保持し、新モデルturn・固定検証・owner/旧lock削除を行わない。ACK喪失・保存後・再読込はfresh preview、saved表示は読取専用。owner/lease/process終了と残存lock、R2通常V2登録、モデル切替UI/実適用は残る。[検証と残件](negi-teams-implementation-status.md)を参照する。

2026-10-10最新進捗: 元のV2 participant/authority/readerとactive Reviewを使うcommitted修正版の保存復旧APIとM3画面を追加した。`revisionPublicationRepair: committed-prefix/1` は候補放棄と別のhost能力で、既定では無効。一覧GETはTask全体の正常なsnapshotを前提にせず、POSTは元config hash・採用要求UUID・preview hashのみを受ける。サーバが元prepared/commitと不足eventを導出し、両leaf lock内で最新観測を比較してから追記する。モデル固定版・権限・受入履歴を保持し、新規モデルturn/固定検証/採用決定は作らない。ACK喪失後のmetadata反映も新しいpreviewと明示確認を必要とする。別候補の採用後に残るpreparedは認証して非操作の履歴へ投影する。通常起動へのauthority登録、scheduler/owner/lease/残存lockの回復、モデル切替UIは残る。[検証と残件](negi-teams-implementation-status.md)を参照する。

前回記録: 統合元のfresh state/manifest pairをsource gate内で一回照合し、通常統合・競合解決・Reviewで利用する。初期capture・apply前・verification後とReview別passの再読は維持する。最終再照合から署名resultとReview公開までgateを保持し、統合合計の実表示上限を公開前に確認する。indexedの公開/停止はnative→decisionへ統一した。owner終了/guard不在を必須にしたため、終了記録が欠落した旧成果の統合は保留する。元profile・モデル固定版・権限・共有枠の設定と元成果は保持する。旧成果の明示採用、V2通常起動とモデル切替UIは残る。[検証と残件](negi-teams-implementation-status.md)を参照する。

2026-10-10最新追記: R1のindexed schedulerに、元の署名付きSQLite intentから不足bytesだけを戻すtrusted host `FileScheduler.repairJournalPrefix()`を追加した。現在のglobal headがscheduler追記であり、signed predecessor以上の正確なprefix、欠落がscheduler一件だけの場合に限定する。現在のreducer/V2 proofを全eventで照合してからnative handleで追記し、元headを変更しない。通常起動/認証HTTP/M3復旧UI、Review/Task修復との一巡、残存owner/leaseと旧lockの回復は未接続。[検証と残件](negi-teams-implementation-status.md)を参照する。

同じ回帰で統合snapshotの古いlive値を修正した。pending/activeの変化を全読取後に再照合し、dispatchや検証を再送せず状態だけを読み直す。モデル固定版・権限・枠の設定は変更しない。登録時のsource proof重複読取と性能は未完了gateとして保持する。

前回記録: 2026-10-10 R1のReview/Task JSONL途中末尾に、signed commitからだけ不足bytesを追記するtrusted host `repair(revision)`を追加した。別のimmutable repair planと署名付きintentを先に保存・再読し、元scope/event列・base/観測済み/最終hashと正確なfile/parent IDを照合する。署名時点より短いファイル、未知bytes、既存lock、完了したTaskより後の部分末尾は保留する。Reviewを復元して通常readerで証明してからTaskをproof replay・追記し、通常のscheduler復元/登録へ戻す。既存通常read/recoverの途中末尾拒否は維持する。モデル・検証の再実行は不要。通常起動/HTTP/復旧UIは未接続で、残存owner/lease、indexed scheduler、native排他と電源断の耐久性は残る。[最終検証と残件](negi-teams-implementation-status.md)を参照する。

前回の記録: 2026-10-10候補放棄の追記: 元の固定profile/permission/baseを維持し、署名済みvalidation-resultと確認済みowner終了へhuman revision-abandon→server abandonを結ぶ。sourceが古くなっていても未採用childだけを終了でき、採用commitと競合する同じ候補は保留する。Task/Review原本は変更せず、schedulerは専用署名verifierをappend/再生の両方で要求する。通常serviceのlocalRevisionActions: candidate_abandonment/1を明示したhostだけが候補一覧と放棄を利用でき、POSTは認証/same-origin・opaque候補ID/元config・理由のみを受ける。Material 3 Expressiveの確認と通信応答喪失時の再照合を追加した。モデル・固定チェックの追加実行、結果受入/通知は行わない。サービス終了は進行中放棄を待ち、終了済みserviceは新要求を拒否する。productionのauthority/V2登録・採用画面、部分台帳行/lock修復、モデル再修正は未完了。[検証と残件](negi-teams-implementation-status.md)を参照。

前回の記録: 2026-10-10採用公開の追記: 元モデル固定版を維持したlocal candidateの署名をpayload/3へ結び、prepared→別human revision-adopt→server adoption/verification/commit→Review/Task/親revalidate/子settlementのhost publisherを追加した。現在のTask/Review/schedulerを読まないcandidate/readCommittedと、公開済み台帳のreaderを分離し、元Task event直前prefixも検証する。新規model turnや現在registryの再解決は行わない。callbackは通常serviceのpublishResultRevision(runId, verificationRef)へ渡し、現行登録・元会話通知・共有枠wakeを復元する。preparedのstatic署名と実owner/必須role/Job終了を歴史的に再確認する。production/認証採用HTTP/M3、台帳部分行/lock修復、署名済み候補放棄、モデル再修正の開始/overlay/dispatchは未完了。[最新の検証と残件](negi-teams-implementation-status.md)を参照。

前回の記録: 修正候補の固定検証追記: trusted host producerを追加し、元runner authority・Task/Review prefix・全訂正・累積Git結果を固定して、共有枠のchild claimと専用local revision ownerで設定済み検証を実行する。固定した両roleのprofile/account/permissionを継承し、現在のregistryを解決し直さない。検証回数と採用版番号を分け、request/start/resultの決定的署名を復元する。同じ要求の完了は再実行せず、未完了は保留する。human adoption/payload/journal/Task採用と修正実行UIには未接続で、production writerは解禁していない。

修正版Reviewの追記: 署名済みrevision readerから`negi-task-revision-review/2`の現行manifest/result/artifact履歴を導き、Task表示・結果通知の版数と成果SHA・人間受入/取消の照合へ接続した。初回manifestを上書きせず、Task event直前の版から決定を照合し、現在の既定モデルやcacheへ依存しない。親scheduler evidence・元owner終了に加え、固定検証childのsettled状態・claim・証拠を要求する。新しい受入のcurrent-checkは毎回、署名鎖・現在Task・現行manifest・累積Git結果とcheckoutを再照合する。

Reviewのtrusted `registerPinnedRevision`は署名readerが確認した全artifact履歴と現行evidenceへ限定し、原本/中間版のcaseから現行版へcatch-upする。case・current-check・presentation・Task側manifestを同じsource gateで公開する。後の観測読取はgateを保持せず、同時の受入/取消はdurable Review→通知listenerのfresh読取→Task ledgerへ冪等反映する。accepted/revokedで再起動した場合や後日のcheckout編集でも、歴史的署名決定を保持する。authority欠損は新しい受入を拒否し、Taskに照合保留を表示する。

これはlocal revisionのreader/表示/受入のhost接続であり、修正版を作ってjournalを公開するサービス、途中保存の全参加者回復、修正実行UIとmodel correction dispatchは未接続。production writerの無効状態を維持する。[検証記録](negi-teams-implementation-status.md)を参照する。

訂正指摘の追記: Reviewの署名済みコメントと元feedback eventのkey/時刻を照合し、保存→Task通知を同じsource gateで完了する。`correction/current_task`は現在版の新しい受入を保留し、過去の署名済み受入を保持する。V1/V2投影とM3画面は取消/成果不一致/品質指摘を区別する。`negi_read_task_feedback`は元の依頼会話だけが指摘を1件ずつ読み、ページのhashへ対象版・指摘・検証・受入/取消を含める。原文を不変通知へ複写せず、指摘変更後の送信を拒否する。新規はCase100件/版の訂正20件を上限にし、保存済み署名からの中断回復と旧履歴は保持する。20件超は旧revisionを書く前に新しい固定Task契約へ送る。

V2のA→指摘→モデルが作るB→再検証のwriterは未接続。署名済みlocal revision reader/verifierと現行Review接続に続き、親成果と訂正scopeを承認したbaseline authorityからだけ修正実行を準備する。Task原本・profileを固定する構造を維持する。agentのnoteは署名済み品質担当のauthorityを持たないため保留材料に限定する。検証記録は[実装状況](negi-teams-implementation-status.md)の最新追加へ記す。

結果通知の追記: V2の終端結果を既存TaskResultStoreと通常会話へ接続した。masterから開始した作業はその依頼会話へ、Task画面から開始した作業は署名済み計画の元会話へ返す。`negi-task-result-execution/2`として元binding hashと両roleのprofile版/hash・provider・model・effortを保存し、通知更新時の差替えや削除を拒否する。account参照、ローカルパス、認証情報は含めない。受入/取消は新しい不変通知を追加し、同じ会話の次の明示入力で現在を再照合する。準備後に決定が変われば送信を拒否し、未知の伝達は再送しない。自動のmodel turnは開始しない。

facadeへのReview接続を完了してから復元通知とqueued pumpを開始する。接続前のindexed storageでもnative storage→通知logの順序を守り、接続後はnative storage→Review source→通知logとする。Review authorityの同時接続を直列化し、途中の切替を拒否する。終了処理は実行だけでなく、開始失敗・停止・Review決定の通知保存まで待つ。自然な差戻し/品質指摘の順序同期は別の未完了範囲である。

最新追記: V2成果を`negi-task-review/2`として既存Review HTTPへ接続した。runnerは固定検証前後のGit結果を比較し、元のverification receiptへ束縛したresult receiptを最初の不変保存前に検証する。差分・新規テキスト・必須検証・元profileをレビュー原本へ固定し、現在のcheckoutで作り直さない。受入前にはschedulerの同一work/evidenceとmatching ownerの終了、原本・現在差分を確認する。人間決定の歴史的照合では現在のcheckoutを条件にせず、後日の編集後も受入履歴と取消を読める。受入/取消の署名receiptをV2台帳へ順に冪等反映し、再起動や通知の重複・同時更新でも実行を再送しない。case公開とcurrent-check登録は同時に行う。通常Taskサービスの`connectReviews`もV2へ委譲する。

新規binary/無効UTF-8、大きな差分、変更100ファイル超、preview 100KB超はこの段階で保留する。出力全体の予算と固定検証JSONを不変保存前に確認し、成立しない成果を「レビュー可能」と表示しない。合成provider・検証での受入/取消は実利用者受入へ換算しない。自然な差戻し/品質指摘の順序同期、Knowledge、実provider・実機・性能のgateは継続する。

`VersionedTaskService`を`LocalTaskService`の明示opt-in参加者として追加した。承認元と同じproof storeと実際の共有schedulerを使用し、V2固定版を旧astra/sol/luna設定へ変換しない。署名されたproposalからtitleを読み、登録を不変ファイルへ保存する。登録writerは別processと共有し、その中で保存済み全V2登録を再認証・再走査してcheckout/outputの衝突と合計上限を照合する。復元時にもdelegate自身の既存V2を検査へ渡す。

通常一覧・plannerのlist/read/dispatch・認証付きTask HTTP・M3 Task状態表示を同じdelegateへ接続する。runnerのprepareとdispatchを分け、容量待ちをprovider未起動のまま保存する。状態の読取は設定writerを取得せず、元の署名・契約・全eventのbinding/receipt検証を行う。新しいprovider IOは従来どおり実admissionを必須とする。

再起動後に自動で進めるのは、元の開始要求があり、attempt/owner/guardがなく、schedulerも未登録またはqueuedで、原本とclean checkoutを照合できたものだけ。attemptや不確定なownerがある仕事は再送しない。pump失敗はdurable holdとして残す。終端状態にはownerの終了・process tree終了receipt・guard不在を要求し、欠損時は検証結果と受入を表示しない。非localな停止はqueued cancelをscheduler内で確定できた場合のみ保存し、他processが先にclaimした場合はstop markerを作らない。close後の遅延dispatchも拒否する。

これはhost向け接続であり、production startupはopt-inを渡さない。通常のV2契約確認HTTP/M3画面、自然な差戻し、明示した実行復旧UI、Knowledge proof directoryの束縛とwritable root登録、compiler更新gate、実provider受入は残る。旧V1の別processからのdynamic catalog登録は共有されず、V2のconfiguration admissionもprovider待機中にwriterを保持するため並列実行の解禁条件を満たさない。単一runのfixtureをこれらの完了へ換算しない。検証結果は[実装状況](negi-teams-implementation-status.md)へ記す。

## 今回つないだaccount metadata

通常のsaved-setup統括起動に、server-ownedなaccount参照の取得を追加した。ローカルCodex CLI 0.160.1が生成したプロトコルでは`account/read`はtype/email/planを返すが、opaque account IDを返さない。`account/rateLimits/read`の`accountId`はbackendが供給するusage snapshotのaccountを表し、未取得の場合もある。この追加はCLI型の確認と合成protocol試験であり、実accountで取得できたという記録ではない。

- 既存のsetup署名鍵をdomain分離したHMACへ使う。raw account ID、email、plan、token、quotaをsetup/Vault/profileへ保存しない。新しい鍵DBや資格情報のコピーを作らない。
- `accountReference`はsetup内で安定し、provider/account/鍵が異なれば別参照になる。既存鍵の差替え・複数linkを拒否し、導出後も同じfile identityとbytesを再確認する。別setup rootとの共有pool対応は、この参照だけでは解決しない。
- `account/read`でChatGPT経路を確認し、usage metadataから得たIDを匿名化する。ID欠損・旧protocol・読取失敗ではcatalogを`route-only`とし、新profileの実行解決を拒否する。email等への代用はない。
- account参照をcatalog取得前、thread開始前、thread開始後に照合する。新residentではconversation transaction内で返却providerとaccountを検証してから`bound`/`completed`を保存し、開始送信後の不一致を`needs_reconciliation`で保持する。既知参照の変化・後続読取失敗・OpenAI以外の返却providerでは起動を保留し、model turnは送らない。取得できない新metadataだけを理由に既存V1起動を壊さない。
- 遅延・不明なRPC応答とaccount通知のdiagnosticsには本文を渡さない。

これは起動時の観測であり、将来の全dispatchや再起動後のTask account pinを保証するものではない。CR-03のrunner/照合は、その実行の固定accountと同じ匿名化authorityでlive metadataを照合する。profile保存時のcached catalogを、実行時の新しい証拠として流用しない。

## 固定版の形式と署名済み設定からの解決

`taskModelBinding.ts`に`negi-finalized-run-binding/1`のstrict parserとcanonical hash、role pinの解決を追加した。profile全体・選択元・configuration版・contract/context/baseline・統括turn/settings参照を固定する。同じprofileをcoordinatorとimplementerへ使える。model/effortの固定enumは増設しない。これは構造と整合性の検査であり、渡されたhashだけで署名や実provider観測を証明しない。

`LocalProjectConfiguration.resolveTaskModelSettings`は既存の設定writer内で、指定hashの現在の署名済み設定とactive projectを照合して両roleを解決する。Task override > project > global。古い設定hash、未登録profile、account/capability不一致はfallbackせず拒否する。結果は新しいTask候補用の独立snapshotで、保存済みrunを現在の既定値で再解決するAPIではない。将来のauthoring writerは、設定admissionの重複取得を避けてこの解決と永続化の境界を接続する必要がある。

`taskExecutionConfig.ts`は`negi-task-execution/2`を読む。旧astra/sol/lunaキーを持たず、adapter launch、固定binding、context packファイル/hash、署名済み計画参照、固定検証を持つ。run、adapter版、context hash、必須計画、検証の重複/不明fieldを照合する。config digestには全bindingとsnapshot bytesのhashを含める。

context hashは実装担当へ渡すContext Packファイルの正確なbytesを指す。統括へ渡した内容はplannerのturn request参照で固定する。contract hashはVault Task契約の原文hashであり、snapshot JSON bytesのhashとは別に保持する。V2 snapshotは`{schema:"negi-task-contract/2",contract:VersionedContractRef}`のstrict envelopeを使い、config digestへその正確なbytesのhashを含める。runnerは全contract、context bytes、計画artifact bytes、出力先を照合する。元Vault原文・configuration・統括計画の署名authorityは別に必須とし、純粋parserの成功を実行許可へ換算しない。

旧config parserと旧worker/contract/plan/prepare経路は、旧modelキーを併記した混在入力でも`schema`付き登録を拒否する。V1のcanonical項目順と省略規則を保持し、旧署名・hashを再生成しない。現在のserviceは引き続きV1登録だけを扱い、V2を書き始めるgateは解除していない。

## 元の署名済み設定・契約・計画を読むauthority参加者

`versionedTaskAuthority.ts`を追加した。saved-setupの元の署名済みconfiguration history版へ戻り、role pinと選択元、`executionId`、登録した固定検証・scope・limits・実行先を照合する。`binding.projectId`は設定上の安定IDであり、Vault namespaceとは別である。`projects[].id -> executionId`と`preview.settings.project -> contract.project`をそれぞれ確認する。設定更新後も元のTaskのprofileを現在の既定値で解決し直さない。

具体的なpreviewのhashを認証済み最終確認へ渡し、既存の人間承認storeへ`domain=task-authoring-v2`の厳密なoperation receiptを保存する。V1と同じauthoring writerで共有catalog上限と署名publicationを直列化する。初回承認はworktree未作成、元repoのbase一致とcleanを必須にし、既存編集・worktreeを変更しない。同一署名済みreceiptの再確認は先に認証して無副作用で返す。旧`task-authoring` receiptをV2承認へ昇格させない。

Vault原文のactive source closureと再export、source snapshot、catalog、Context Packと計画の実bytes/hashを確認し、独立planner検証後にも固定artifactとVault sourceを再読する。署名鍵のbytes/file identityを成功・例外双方で再確認する。`loadVaultTaskSourceSnapshot`は既存V1のsource検査を共通化した読取で、checkout許可や実行許可を与えるAPIではない。

このauthorityはV2 runner/ledger用の実`verifyBinding`・configuration admission・元setup account匿名化callbackを供給する。合成providerと独立したfixture planner receiptを用いる縦断では、実署名historyと原文の再exportを通す。planner検証には下記の署名済みcall verifierを登録できる。表示用`readMasterTurnOrigin`や静的planner model設定では代用できない。通常authoring/HTTP/service/復旧/UIへの接続と実provider受入は残件であり、productionのwriter gateは解除していない。

## 統括のlive tool callから保存する計画証拠

`appServerClient.ts`は受理したdynamic tool callbackへ、プロセス内のWeakMapで検証する一時的なcapabilityを渡す。呼出しIDの形だけでは作れず、tool名・引数の正確なJSON bytes hash・thread/turn/callと、providerが返したresidentのcwd/model/provider/effortを照合する。callback終了・切断・結果不明・turn終了後は使えない。resident turnのeffortを起動時の観測値から変更する操作も拒否する。欠損effortを要求値で補完しない。

`TaskPlannerProvenance`とBrainのhost専用`plannerProvenance`登録を追加した。実callback内でdurable provider bindを待ち、元の署名済み会話設定、scheduler leaseが保存したrequest/provider artifactの正確なbytes/hash、選択coordinator profile、live account匿名参照、計画本文とtool引数hashを照合してから記録する。opt-inしたV2 proposalは署名記録自体を保存draftとし、旧V1 authoringを重ねて呼ばない。Task作成のための別model turnは発行しない。`profile_id`はimmutable execution IDであり、安定project IDへ直接比較せず、元設定から渡す`VersionedPlannerAuthorityRequest.projectExecutionId`と照合する。

証拠は同じsetupの`authoring/approvals/task-planner-<uuid>.json`へ、`negi-task-planner-receipt/2`の別HMAC domainで保存する。旧planner receipt/1のreaderと24,000 bytes上限は保持し、V2実行の起源へ昇格させない。新V2 planner envelopeだけは96,000 bytesを上限とし、proposal/draftのJSON文字列エスケープを含む。human/worker receiptの形式・上限は変えない。現在のprofileを第2版へ切り替えても旧証拠を現在の既定値で再解決しない。profile単体は共通`parseExecutionProfile`で検証し、registry全体には従来の連続した版履歴を要求する。

`TaskPlannerDraftAuthority`は元のconfiguration admission内で、active execution登録、両roleの選択、登録scope/limits、cleanな実Git root/HEAD、Python compilerが解決した必須仕様と参照closureのid/kind/version/hash/pathを照合する。proposalはclosure全体のid/version/hashを含む必要がある。callのmaster/thread/turn/callから固定draft IDと`task-<id>`のrun IDを決め、署名したdraftへconfiguration版/hash、base、role hash、source closureを保存する。両role pinとその時点のcatalog bytesは同じ`authoring/runs/<runId>/roles.json`と`catalogs.json`へno-replaceで保存し、正確なartifact refをdraftへ固定する。再起動後はその原本と元の署名済み設定履歴から復元し、現在catalogで補完しない。別base・source・role・configuration・catalog artifact・runへの転用は拒否する。

同一callの完全一致したreceipt再保存は原本を返し、差替えは拒否する。新しいplanner draftは100件上限とし、partial/未知namespaceがあれば新規保存を保留する。既存draftの無副作用再読は可能。保存ACK喪失では`saved:unknown`、保存後の照合失敗では既知ref付き`saved:true`を返し、実行を開始せず照合を要求する。hostの`recoverDraft(id)`は署名と元設定・会話・artifactを読み直し、手作業のhash算出やmodel再送を必要としない。電源断でのdirectory entryの永続保証や、自動partial修復の完成を主張しない。

計画文だけを照合すると同じ文面の別契約へ証拠を流用できるため、同じcloned callから生成した引数のJSON bytes全体をreceiptへ保存する。V2 approval inputはその同じbytesコピーを指す`proposalRef`を必須とし、参照hashを人間確認のpreview/receiptへ含め、titleを含むproposal全体をpreviewへ返す。未知fieldを拒否し、objective・対象内外・許可path・不変条件・受入・差戻し・制限・計画・non-self source closureのid/version/hash集合がcontractと完全一致することを確認する。再JSON化による別bytesや、同じ計画文の別契約・別titleは承認しない。integration baselineを持つproposalは、その起源を確認する別gateができるまで保留する。

これは合成providerで実callback/publisher/verifierと実Git/Vault/署名済み設定を通した参加者であり、実モデル観測ではない。toolの公開結果はtitle・固定ID・状態等の小さなversioned viewだけとし、内部設定/source原文を返さない。確認画面は未提供なので`reviewAvailable:false,url:null,humanConfirmationRequired:true`を返し、既存chatのV1リンクを作らない。hostの`VersionedTaskAuthoring.review`で契約原文/context/approval inputを構築し、同じpreview hashの承認からVault公開・独立checkout準備まで進む経路を追加した。元draft IDを承認request IDにも使い、元profile・計画・仕様・baseを維持する。途中のintentからは既存のcleanなcheckoutを照合し、Git addを再送しない。通常HTTP/M3確認画面、service/pump/review/result、実行中の復旧UIとproduction startupは未接続。既存V1 draftを自動昇格させず、production V2 writerは既定無効のまま。

仮想TaskのContext Packも既存`compile_current_pack`を通し、実objectiveとcode class、source/compiler/knowledgeの前後検査を共用する。署名前と公開前後にsource/context/処理版authorityを照合する。本番接続では既存Knowledge proof directoryの束縛が必要で、未束縛のhostはmanaged Lessonを許可しない。また、未完了の署名済み承認がある間のcompiler更新を拒否するか、元compiler bundleを保持すること。現在の回復手順は元処理版へのrollbackと同一承認の再確認で、自動再署名・再計画はしない。

## schedulerと実行台帳の参加者

`scheduler.ts`は同じscheduler JSONLとlockでV1/V2を扱う。`negi-scheduled-task/2`はlogicalRole=`implementer`、slotClass=`worker`、code用permission policy、config/binding hash、account参照を持ち、旧role/checkoutMode/execution等のaliasを持たない。V2のsubmitから照合・終了まで`negi-scheduler-event/2` headerの固定版を要求する。重複keyでもheaderを照合する。旧作業と同じcheckout/resource競合、worker/global枠を使い、unknown中は枠を保持する。model/account名を変えて枠を増やす経路はない。account別のpool設定や別setup rootの統合は、この追加では完成していない。

`taskJournal.ts`は既存のrun JSONL読取・exclusive lock・append/fsyncを共通化する。V1のJSON bytesとaction単位のidempotencyを保ち、旧`FileTaskLedger`/reducerはV2 headerを拒否する。`VersionedFileTaskLedger`は同じrun.jsonlのV2参加者であり、別のapproval DBは作らない。V1/V2の混在run、途中tail、重複keyのbinding差を拒否し、原本を自動修復しない。

V2 createへ全bindingとconfig hashを固定する。`dispatch_intent`はattempt ID、intent key、operation、直前state hash、要求bytes hash、permission hashを記録し、要求model/effort/provider/adapter/accountは保存済みprofileから導く。観測は別eventで、返却provider/model、確認できたeffort（未確認はnull）、account、response hashとdurable evidence参照を持つ。thread/turn bindとcompletionにもresponse hash/証拠参照を要求し、実IDと成果参照をattemptのprovider receiptsへ保存する。不一致は完了やturn bindに進めない。モデルの既定を後で替えても保存済みattemptを再解決しない。

V2の読取・追記には、元の署名済みconfiguration/契約/context/計画由来を検証するbinding callbackを必須にする。thread/turn identityとcompletion、provider観測、固定検証、操作承認、照合/既知失敗、人間受入、result revisionも個別のtrusted evidence callbackを読取時に再要求する。純粋reducerの成功や合成callbackを実署名の検証済みとは扱わない。結果不明からの再dispatchを拒否し、明示した不確定終了から実行中checkpointへresumeしない。

新writerはscheduler・ledger・runnerとも明示opt-inが必要で、未指定はV2追記前に拒否する。production serviceはopt-inを渡さない。`versionedTaskRunner.ts`はclaim、署名済み要求envelope、dispatch intent、V2 ownerを先に保存してからcontained providerをlazy launchする。合成providerで順序を確認したが、実providerの新V2 Taskは未実施。元署名authority、authoring、復旧と全参加者gateが次の接続対象。V2 revisionのscheduler revalidateと旧revision/read-only参加者からの流用も保留する。

## V2 runner・owner・実行証拠の参加者

### V2修正版の読取・検証参加者

実装済みの境界: runnerはledgerの`verifyResultRevision`を追記/再読へ渡す。schedulerは`versionedTaskRevisionWork`で元の設定・account・権限・checkout/resource・共有枠を保った固定検証workを導き、完全一致したclaim済みrunning childだけを構造上の再検証対象にする。`FileScheduler.verifyResultRevision`はconstructor固定path、保存済みprefixとeventから、版採用と検証のauthorityを追記前・全履歴再読時に認証する。未配線/拒否なら失敗する。Task serviceに同じ署名済みreaderを渡す任意のhost参加者を追加した。productionには渡さず、修正版writerを有効化していない。

`versionedTaskRevisionReader`は初回原本を上書きせず、元baselineに対する累積Git結果を版ごとに読む。元binding/profile/account/permission、前の検証receipt・artifact/evidence/journal、対象SHA付き全未解決訂正とfeedback hash、次のresult/artifact/evidence、revision番号・validation claimを不変payload/journalへ結ぶ。人間の`revision-adopt` receiptへ束縛した**版採用authority**と、固定コマンド・結果bytesに結ぶ**検証authority**を専用HMAC domainの別receiptで要求する。ローカル修正へ元モデルattemptのreceiptを流用せず、架空のprovider turnを作らない。readerは欠落・分岐・巻戻し、accepted/revokedの採用prefix、指摘集合変更、新要件、権限/設定変更を拒否する。採用prefix直後の正確なReview revise/verifyを必須とし、後日の指摘から歴史的採用を保持する。元configと違うScheduler pathは拒否する。

readerのhost `loadRun`は元の署名済み登録/config/契約/計画を認証し、schedulerの再帰読取や現在の既定profileへの再解決を行わない。TaskとReviewの別署名鍵を前後で照合する。暗号署名・Git・台帳・native保存と2世代の再読はfixtureで確認したが、host authorityのproduction配線は未完了。対応modeは`local_adoption`だけで、`model_correction`を拒否する。[検証記録](negi-teams-implementation-status.md)を参照する。

モデルが修正版を作る場合は、revision専用dispatch intent/thread/turn/completion receiptと、元結果を正確に引き継いだclean overlayのauthorityがさらに必要。検証receiptだけでモデル実行権限を補わない。署名済みlocal revisionの現行manifest/Task表示・Review版登録・受入照合は接続したが、成果A→モデルが作る修正版B→再検証→受入は未完成。journal公開サービス、途中保存の回復、修正実行UIを次に接続する。解禁前にReview/Task/scheduler/owner/current pointerの各保存境界から、モデル再送なしに同じ署名済み版を復元できることと、同じschedulerを読む全構成箇所のverifier配線を確認する。

`TaskExecutionOwner.acquireVersioned`は同じowner/guard/children/finished保存先にconfig/binding hash、claim/attempt/intentを固定する。roleはimplementerと固定検証の子だけ。旧owner検査・解放経路はV2を扱わない。providerと固定検証のWindows Job終了を確認し、ownerを完了してからschedulerをsettleする。Jobは所属processの証拠であり、外部brokerをOS sandboxへ閉じ込めたという主張ではない。

runnerは元の署名済みconfig/contract/context/計画由来を確認する`verifyBinding`と、そのauthorityのlock内でprovider IOを行う`admit`を必須とする。署名済みcreate/plan eventと現在渡された全contract/計画参照も照合する。現在の既定profileへ解決し直さず、live account、catalog、threadの実効model/provider/cwd/write sandbox/network/tmp除外/approval/historyを確認する。明示effortの観測欠損・不一致ではturnを送らない。nullの観測を要求値で埋めず、台帳に未知観測を保存しても、明示pin一致なしにturnをbindできない。

account匿名化にはTask計画proofとは別の、登録時と同じsetup authorityを必須callbackで使う。別の鍵で同じraw accountを匿名化しても一致とは扱わない。checkoutのcanonical rootとfile identity、Git top/base、tracked/untracked cleanをadmission内で登録前・launch前・thread前・turn前に確認し、既存編集をTask成果へ誤帰属しない。これらの検査で利用者の変更を削除・採用しない。

既存`HumanReviewProofStore`の鍵へ別HMAC domainを使い、request/thread/settings/turn/completion/failure/verificationを署名する。保存名は`task-execution-<uuid>.json`で、人間承認のUUID catalogと件数上限に含めない。native publicationもこの厳密な名前だけを追加許可し、helper fingerprintを更新した。raw account/email/quotaを保存するfieldはない。成果bytesのhash・単一link・安全なrootと署名scopeを追記・再読双方で確認する。要求hashはhost dispatch envelope全体を指し、raw JSON-RPC frameのhashとは呼ばない。これはserver観測の証拠であり、provider自身の署名や人間受入ではない。

`taskExecutionPolicy.ts`のserver-owned `code-workspace-v1`のID/hashだけを解決し、未知・改変policyはclaim前に拒否する。モデルprofileはpermissionを定義しない。この初期policyはworkspace sandboxのnetwork無効、tmp除外、追加dynamic toolなし、昇格拒否、孫model起動無効を要求する。変更可能な個別pathは固定検証で判定する。native tools/MCPはprovider設定を継承し、隔離を保証しない。より強いtool/network/副作用の隔離を要求するpolicyは未対応で拒否し、native調査の保留を解除しない。

初期policyはignore対象fileが存在するcheckoutを開始前に保留し、worker/固定検証後にignore対象fileが生成されてもverifiedにしない。既存ignored dataを消したり、実行成果へ混ぜたりしない。node_modules等の依存物やdist等の生成物を許容するには、server-owned allowlistと元inventoryの保護・差分証拠を追加する必要がある。新dispatchのclean検査より先に保存済みledger/receiptを認証するため、成功/不確定Taskのdirty成果が再読確認を迂回させない。

送信・応答保存・process終了・検証のいずれかが不確定なら、元成果とscheduler lease/owner guardを保持し、自動再試行しない。既知の送信前失敗と確認済みprocess終了だけをfailedとしてsettleできる。成功は`ready_for_review`かつ`acceptedBy:null`まで。復旧authority、一般的なcancel/reconcile UI、review/result、統括provenanceの本番接続は残gateである。

## 最初につなぐ実作業

最初は通常のcode Task一件を、署名済みの統括計画からimplementerへ直接渡す。Codex App Server/OpenAI、text、workspace-write、固定検証、review/resultを通す。役割はモデルと分離し、同じモデルをcoordinatorとimplementerへ選べる。

統括の実turn/settings/accountが選択したcoordinator profileと一致することを証明できる場合だけV2の確定を許可する。Task作成のために別の計画turnは発行しない。現在のresidentが一致しない場合は、CR-04の明示切替が必要となる。

read-only研究、integration_resolution、decomposition、Policy選択、追加adapter、V2の再実行・revision/integration実行は、それぞれ対応gateが揃うまで明示的に保留する。これは最初の実装順であり、全体の要件から削除するものではない。

## 固定する記録

`FinalizedRunBinding`はTask確定時に一度だけ作り、次をcanonical hashへ含める。

- run ID、task class、server-ownedなpermission policyのID/hash。
- coordinatorとimplementerそれぞれのlogical role、profile ID/version/hash、adapter/version、provider、account参照、capability hash、requested model/effort。
- 選択元（Task override/project/global）、署名済みProjectConfigurationのversion/hash、選択bindingのdigest。
- contract、context pack、baseline、planner provenanceの参照とhash。

現在のRoleBindingには独立したrevision chainを増設せず、署名済みProjectConfigurationの版を使う。profile内の権限宣言やrole名からpermissionを作らない。確定済みrunを現在のbindingで再解決しない。

`AttemptDispatchRecord`はattempt ID、binding hash、intent ID、operation、直前state hashを持ち、provider processの起動・RPCより先に永続化する。既存V1 runnerは接続済みclientを受け取る。新V2 runnerはlazy adapter launchを行い、旧serviceへalias変換して通さない。

`ProviderObservation`は同じbinding/intentへ追記し、実thread/turn、返却model/provider、live account参照、確認できたeffort、応答hashを持つ。観測できないeffortはnullとし、要求値で補完しない。要求との不一致や送信結果不明は自動再送せず照合へ進める。

## 実経路の対応表と必須gate

| 現在の経路 | V2で揃えるもの |
|---|---|
| `masterConversations.ts` / `masterTurnAdmission.ts` / `masterTurnRecords.ts` / `taskDispatchTools.ts` | profile/account/settingsへ束縛した統括turnと計画の由来 |
| `taskAuthoring.ts` / `approvedTaskPlan.ts` | 正確なbinding・canonical config・snapshot・plan・originの署名と復元 |
| `vaultRunConfig.ts` | `negi-task-execution/2`等の固有schema。旧astra/sol/luna必須キーを併記せず、旧parserで拒否させる |
| `taskService.ts` / `vaultTaskExecution.ts` / `scheduledVaultRun.ts` | 登録・prepare・submit・execute・pump/viewを同じ固定版で扱う。V2参加条件と対応modeを実行前に検査 |
| `scheduler.ts` | schema、logicalRole、slot class、permission、config/binding digest、account pool。旧roleだけで解釈できない記録にし、モデル変更で枠を増やさない |
| `singleTask.ts` / `versionedTaskLedger.ts` / `versionedTaskRunner.ts` | V2 create/attempt、lazy launch、signed server receipts、固定検証とlease連携を実装。元署名authorityとserviceへの本番接続は残件 |
| `taskExecutionOwner.ts` | V2のconfig/binding/claim/attempt/intent、implementer/verification子、終了とguard保持を実装。V2復旧への接続は残件 |
| `taskPreflightRecovery.ts` / `taskReconciliation.ts` | 同じ固定版からscheduler work/attemptを再構成し、account/provider照合・結果不明・明示終了を扱う |
| `taskIntegration.ts` / revision検証 | V2の未対応modeは明示保留。実装済みのV1の固定成果を維持 |
| review/result | configShaへV2 bindingが含まれた後も、その同じdigestを保持 |

表のファイルは`src/server/orchestration/`配下。V1原本・署名・hashの生成方式は保持する。optional fieldを足して古いreaderへ無視させる方式では、V2 writerの解禁条件を満たさない。

### 計画の由来を復元する条件

現行`readMasterTurnOrigin`はthread/turnと送信・終端を照合するが、callIdは形式検査だけで、保存済みtool callと照合していない。V2では、署名済みTask authoring receiptを計画作成のauthorityとし、V2の統括turn/settings receiptへ明示的に束縛する方式を採る。callIdだけを独立した永続証拠とは呼ばない。tool call自体を独立証拠にする場合は、callId、tool、argument/draft/resultのhash、turn/profile/settings hashを持つbounded receiptを返却前に保存する追加方式が必要となる。

## 解禁前の確認

1. V1の署名済み原本を変更せず、V2をV1 parser/reducerが拒否する。未対応modeも実行前に拒否する。
2. 同じモデルの全役割、project/override、旧profileへの復帰を新規runで通す。既存runのhashと設定は不変。
3. account/provider/model/effort/能力証拠の変化を送信前後で区別し、誤送信や無断fallbackを防ぐ。
4. role/model変更でwrite/network/tool/枠が増えない。account別名から共有枠を二重取得できない。
5. 起動前・intent保存後・RPC前後・応答保存前後の障害で、同じ入力を自動再送せず、ownerと元成果を保持する。
6. UIから確定→実行→固定検証→review/result、停止・再起動・結果不明の明示照合まで通す。
7. 合成protocolの検証後、隔離した実providerの通常Taskで設定一致と成果を確認する。人間受入と常用合格は別に記録する。

このgateを全て揃えた経路だけV2 runを書き始める。現在はregistry保存、account metadata、固定版形式、署名設定からのrole解決、scheduler/台帳、lazy runner/owner/server receipts、元署名authority、実call由来のdraft保存とhostの確認・承認・作業場所準備まで。通常HTTP/M3画面・service・実行復旧を通す一巡、Knowledge authorityとcompiler更新gateは未接続で、productionのV2 Task writerは有効にしていない。

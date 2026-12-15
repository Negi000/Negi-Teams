> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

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

## 2026-10-16 v26: private same-child Task runtime factory in MAIN, activation held

The new host-only taskRuntimeFactory accepts original protected account authority/source capabilities and checks the fixed v24 package before credential reads or run preparation. It creates separate bootstrap cwd/runtime/evidence paths and a disjoint external checkout, then uses the exact /4 Task attestation, fixed argv and10-key environment. The same child stdout/stdin and connection lease remain private. Initialize-only transport renews root/source/authority/credential/Task paths/package before and after its request and notification. No raw process, client, stream, request, account or model API escapes.

Stop requires matching signed Job/2 zero-process receipt plus durable signed readback. Runtime/history/evidence remain retained. A private Set keeps the original prepared-run capability from the first native attempt, including active runs and no-tree uncertainty; retainedRuns is its size, not a completed count. Uncertain launch poisons the owner and retains the run without retry/release. Pre-native cleanup failure retains the original capability and closes the owner.

Final source: unit6pass, build/noEmit/source-dist guards pass. Byte-identical17-file production closure plus actual fixed image in an owned fixture: normal116 and Japanese317-character checkout initialize/renew and signed matching Job-zero/readback; changed selection rejects before initialize and retains run after Job-zero; actual native API overlap refusal returns no tree and keeps terminationUnconfirmed=true/retainedRuns1/no retry/release. Independent review0 remaining must-fix. Evidence: `.qa-temp/isolated-provider-harness-20261014/task-runtime-factory-v26/candidate-record.json`.

Activation blocker: checkout:string is not an original approved worktree capability. Before enabling tools/model turns, issue a host-only brand from authenticated signed prepared-worktree checks, capture physical repository/commonGit/run/config/binding/base identities and trusted protected-root exclusions, then pass that original capability into this factory and runner/correction freshness checks. Plan/config/scope parsed data and verifyPreparedAuthoringWorktree boolean alone are not transferable authority. Next mapping is in the frozen packet's next-worktree-capability-map.json.

No Task install, runner/index connection, backend identity producer, live admission, sidecar, model turn or real-account validation. All execution/account/registration/readiness holds and native TASK_MODEL_TURNS_ENABLED=false persist. Existing native isolation/tool-handler/scratch/source-size/race/loader limits and full roadmap daily-use gates remain. Timing fields are bounded harness evidence, not startup/p95 measurements; backend egress is unmeasured. Old unknown R2 remains held without resend, forced closure or capacity release.

## 2026-10-16 v25: code-owned Task package verifier in MAIN; installation and admission held

MAIN now defines a separate immutable Task runtime profile and fresh fixed-file package verification, unchanged checks and diagnostic status. Exact v24 image SHA/size, ABI, descriptor including `image=checkout-noalias-v1`, argument codec and provenance hashes/sizes are compiled constants. A runtime manifest cannot choose an executable, argument grammar or trust pin. Same-handle hashes/identity plus before/after directory ancestry checks reject aliases, hardlinks and changed/partial files. These snapshots do not grant a live admission brand or close same-user/loader races.

Only a reviewable manifest.template.json is added under tools/negi-task-runtime. No manifest.json, executable or provenance is installed there; current MAIN remains packageVerified=false. A relocated byte-identical module with the actual pinned v24 image in an owned filesystem-only fixture passes verification but retains registered/executionEnabled/taskModelTurnsEnabled/accountProvenanceVerified/liveAdmissionConnected=false and defaultNativeLaunchHold=true. Hardlink/stale-snapshot/old-ABI1-image/partial-image controls reject. New unit tests, MAIN build and client/server noEmit pass. Frozen evidence: `.qa-temp/isolated-provider-harness-20261014/task-runtime-package-v25/candidate-record.json`.

Independent review has zero remaining must-fix findings. Node metadata checks do not prove absence of every non-alias Windows reparse tag. Native attribute rejection and a pinned handle through execution remain necessary; diagnostic snapshots cannot admit a launch. A successful inspection rereads approximately278MB, so any future external status API needs call bounds/throttling.

No provider launch, credential read, real-account observation, registry, private Task producer/factory, sidecar or runner connection is added. Retain v24 native activation limitations, all roadmap gates, user actual-account hold and old unknown R2 hold. Native TASK_MODEL_TURNS_ENABLED remains false. The next implementation must privately bind the same /4 child and fixed image to fresh source/path checks, nonce identity and a new live brand; cached account/read or the separate ABI3 observer cannot supply Task backend authority. Backend egress remains unmeasured.

## 2026-10-16 v24: protected image reads and native helper roundtrip, activation held

The independent candidate adds default-false `ReadFileOptions.reject_task_aliases` and an additive omitted-false `FsReadFileParams`/wire field. Local server and sandbox helper preserve it; protected remote reads fail before lazy client initialization. Task view_image fixes protected read and no-follow metadata after its immutable checkout/remote guard. The direct reader opens once, rejects reparse traversal and multiply linked/non-regular files on that same handle, then retains it through all bytes. Windows omits SHARE_DELETE to pin the checked file against rename/delete; Unix reuses component no-follow plus same-handle nlink1. Ordinary read and missing/false wire behavior are retained.

The monotonic process-owned Task mode also selects a fixed checkout cwd and fresh10-key environment for filesystem helpers. No parent TEMP/HOME value becomes a new writable grant: profile authority stays checkout-only. This fixes the unproven old helper startup route without changing ordinary helper behavior. Current host fixes sandbox cwd/workspace to its checkout; any future environment-selection feature must preserve that boundary.

Fresh Windows selected tests 41, failed0/ignored0, plus actual-image native helper test1 passed. The separately built explicit fixture is declared ignored by default but was invoked with --ignored; acceptance requires1passed0ignored and its positive marker. It proves LocalFS->SandboxedFS->typed request->actual candidate helper under MXC with protected single-link success, private/hardlink/junction denial and ordinary-hardlink positive control. Separate real-handler DirectFS tests cover valid image, hardlink/outside rejection and ordinary compatibility. Actual-image policy/RPC8 and /4 launch/renewal/matching signed Job-zero2 passed at checkout lengths [110, 309]. Neither combination proves a successful model Task or full actual Task-host handler-to-MXC execution.

Descriptor adds `image=checkout-noalias-v1`; `TASK_MODEL_TURNS_ENABLED=false` remains fixed and account success cannot lift it. No install, live producer, runner or sidecar consumption. Overall OS read isolation, other tool/default read routes, native exec child environment, writable-cwd DLL search/loader behavior, same-user races, scratch/toolchain/source-size compatibility and Unix runtime execution remain unverified. Static PE dependencies are observations, not DLL-search attestation. User actual-account hold and old unknown R2 hold persist; all authority/readiness flags remain false and backend egress is unmeasured. The frozen packet is `.qa-temp/isolated-provider-harness-20261014/task-image-read-v24/candidate-record.json`.

## 2026-10-16 v23: native read policy candidate, activation held

The independent v23 fork fixes a Task-only Windows MXC profile: symbolic root deny, checkout write, pinned self-helper read, and explicit source/runtime denies. It rejects full-disk grants, enabled/proxied networking and optional registryRead SID capability; narrows platform grants to declared Windows loader/CLR subtrees; requires native deny-path support before auth and at every native launch; and couples the typed Task mode to immutable core installation. Task exec fixes WindowsPowerShell with -NoProfile, rejects shell/login overrides, remote and outside cwd, and uses a fresh fixed child environment. view_image rejects remote and lexically outside checkout before sandbox filesystem IO.

Final focused Windows tests passed: core/login/app-server 28, MXC 12, all ignored0; actual-image negative policy/RPC cases8; normal and 313-character Unicode /4 launch, fresh proof renewal and matching signed Job-zero cases2. The bounded manual MXC fixture proves checkout IO, denial of direct private/outside reads and writes, junction/nested-cmd/late-link checks and owned loopback denial. Registry testing opens an existing parent-ACL-checked private HKCU key and a public HKLM control only; it reads no values and creates/modifies no registry fixture. This is not yet an ExecCommandHandler-to-child integration test or model tool turn.

Pre-existing checkout hardlinks bypassed both directory and exact-file native denies on this Windows build. Retained failing evidence is part of the packet. The candidate instead rejects multiply linked private source/runtime files, reparse paths and bounded-scan overflow before auth and each launch. This metadata snapshot does not retain no-delete handles or defeat external same-user races. Platform runtime trees retain ambient files, arbitrary outside-image hardlinks remain unresolved, and child scratch/toolchain compatibility is still pending. Overall OS read isolation remains unverified.

`TASK_MODEL_TURNS_ENABLED=false` is unchanged. Descriptor: `negi-task-app-server/1;tools=apply_patch,exec_command,view_image,write_stdin;account=backend-single-get-v1;state=split-home-v1;read=checkout-mxc-deny-v1;execution=held-admission-v1`. Account success cannot enable model turns. The image is not installed or connected to runner/private admission/sidecar consumption. All registration/execution/account/original-dispatch/close/settlement/resend flags remain false. Actual-account validation remains held by the user; backend egress is unmeasured. Preserve old result-unknown R2. Next implement same-handle protected image reads before considering any future activation review. The frozen packet is in `.qa-temp/isolated-provider-harness-20261014/task-read-isolation-v23/candidate-record.json`.

## 2026-10-16 v22: held native Task runtime foundation

The isolated `upstream-task-v22` fork adds a distinct `negi-task-app-server` executable. It captures the initial source CODEX_HOME, validates ten exact environment keys and disjoint existing source/output/checkout roots, installs a process-owned immutable auth source, then transitions CODEX_HOME to writable output before runtime/config/auth initialization. Only file storage may read the original source (bounded to 1 MiB); keyring/Auto, writes, deletes, refresh/reload/logout and external auth are denied. Runtime configuration/state and child homes remain in output. Builtin helper dispatch does not load dotenv or create PATH aliases.

Task config fixes cwd and the sole workspace root. A typed narrow request codec rejects environment/root/provider/sandbox/extra authority overrides, centrally before both JSON and typed dispatch. UnifiedExec/ShellTool/ViewImage are required; native registry construction admits exactly apply_patch, exec_command, view_image and write_stdin. Optional account routing/gateway/model refresh/telemetry/turn-cost work is suppressed. Cached account/read never performs routing discovery. Mandatory managed/cloud requirements are still binding; no global zero-egress claim is made.

**This runtime does not enable model turns.** The current unelevated backend cannot enforce credential read-deny, and host view_image has absolute-path read access. `TASK_MODEL_TURNS_ENABLED=false` is a private native constant: thread/start, turn/start and turn/interrupt remain denied even after backend identity succeeds. The descriptor explicitly includes `execution=held-read-isolation-v1`. Successful account observation cannot lift this hold. Activation needs a separately reviewed deny-read boundary for credential/sensitive runtime state, checkout-safe image reads and native read/write/network boundary tests.

The candidate is built and synthetic-validated, including actual-image /4 launch, fresh connection proof and matching signed Job-zero termination at normal and 306-character Unicode checkout paths. That proves controlled launch identity/pins and negative RPC behavior, not a successful Task thread, account provenance or OS confidentiality. It is not installed or wired into MAIN's runner/private admission factory. Existing ABI2/ABI3 packages, MAIN runtime source, receipt formats and old result-unknown holds remain intact. See the latest status/readiness record and the v22 frozen packet for exact artifacts and limits.

# Original Task account admission

The user held actual-account validation on 2026-10-16 and requested continued implementation. This work uses synthetic inputs. It neither registers an executable provider nor enables a Task.

## Implemented evidence boundary

`taskProviderAdmission.ts` defines a separate `negi-task-account-admission-evidence/1` data format for a future original Task producer. Its task context binds run, config, model binding, scheduler claim, attempt, intent and request hash. Selection binds source/version and the protected account reference/authority. Process context binds version 2 Job identity metadata (including its public key), process start token, image, supervisor, launch proof, environment and credential-pin hashes. The observed protected account reference must match the selection.

Parsing, canonical encoding, hashing and exact context comparison handle serialized data only. They do not authenticate the issuer, verify an archived launch proof, renew a live connection, or establish original dispatch provenance. A JSON copy is still untrusted data. No live capability can be minted from this format; the module exports no execution, registration, settlement or resend operation.

The sidecar remains separate from existing TaskExecutionReceipt, owner2/owner3, VersionedTaskAction, ProviderInvocation and request hashes. Existing records are not migrated or backfilled. Absent evidence cannot become a successful original-account check through a later current-account observation.

## Authenticated issuer storage

`taskProviderAdmissionReceipt.ts` adds `negi-task-account-admission-receipt/1` in its own HMAC domain and `task-account-admission:<id>#sha256=<digest>` namespace. It wraps the existing evidence data with an issuer record ID/time/source. Strict canonical UTF-8 JSON+LF, a 24,000-byte envelope limit, exact IDs, hash/signature and the entire expected Task/source/process context are checked together. The expected context is captured before asynchronous storage work.

The legacy `HumanReviewProofStore` admission methods remain authenticated data APIs in their original HMAC domain. The v29 same-child result path instead uses the original selected `ProtectedAccountReferenceAuthority`, with an additional `negi-protected-account-admission/1` key derivation and its private root. Generic legacy Task-proof records cannot authenticate in this dedicated account-authority domain, even if base key material coincides. A dedicated provisioned signer root and an explicitly approved protected account profile are activation prerequisites. Existing Task approval keys, signatures, namespaces and profile accountRefs are not migrated.

Publication captures canonical evidence/context, reserves an exact ID, flushes staging bytes, performs native handle-pinned no-replace rename under the existing guard and authenticates committed readback. Exact retries preserve the original bytes/time. Replaced keys, foreign contexts, unsafe files, damaged committed records or logical authority invalidation cause permanent refusal without overwriting evidence. Power-loss durability of directory entries is not claimed.

Signed records are data and cannot recreate a live account result. The factory's original result selects its private signer/root and is freshly renewed before and after publication/read; the runner's private publication state additionally binds original Task scope, configured account, original registered child and publication identity. No browser/model writer exists. These host APIs remain opt-in and do not enable production thread/turn dispatch, owner release or scheduler settlement.

## Attested Task launch foundation

`WindowsProcessTree.launch` has an explicit `taskRootAttestation` opt-in. It uses a new signed `/4` proof and a separate decoder; the existing `/2` metadata and `/3` account wire shapes and base native source remain unchanged. Supplying missing, mixed or invalid Task options fails without falling back to ordinary containment.

The Task expectation pins four existing, physically and lexically separate directory roots: a short process bootstrap `cwd` (up to 259 characters), the intended per-thread `checkout` (up to the existing ProviderInvocation limit of 2048), selected credential `output`, and durable owner `evidence`. All four remain outside the credential home. The process bootstrap directory differs from the checkout passed by the future producer to `thread/start`; launch proof alone does not establish that a provider actually used that checkout.

Before any compiler workspace is used, the host captures directory identities and ancestry, rejects aliases and compares actual pins with the expectation. It rechecks that original binding before spawn and after readiness. The native supervisor independently holds no-delete directory ancestry handles, the credential read pin and executable pin, and renews them for prepared/resumed/live proofs and normal exit. HOME/TEMP output points to selected-source output, while signed Job exit evidence goes only to the durable evidence root. Missing roots are rejected without creating them.

The compiler runs in a short application-owned workspace excluded from every declared Task/credential root. This supports long Unicode checkout/output/evidence paths despite the Windows process startup-directory limit. Workspace identity is checked before spawn and after readiness. These are controlled-filesystem checks; the remaining check-to-spawn interval and same-user memory/mappings are not OS isolation.

Synthetic native tests cover split-root launch and renewal, root/credential pin protection, signed Job-zero stop, stale directory identity, wrong environment, missing evidence, declared root mismatch, supervisor-workspace overlap and its junction alias, and long Unicode checkout access/write. They use a small fixture executable and synthetic auth bytes, not a Task model or real backend. The installed ABI2/ABI3 packages are not replaced.

## Next live producer

The current Task runner launches `config.adapterLaunch.executable` through ordinary Job containment. That establishes process-tree identity and signed exit evidence, without proving an expected provider image, ABI, environment or credential pin. Reading the account from that same process adds a provider response but does not establish its credential source.

The ABI3 account host is read-only and supports no Task thread/turn execution. It cannot supply a Task executable or substitute its process for the original Task process.

A future trusted host producer must launch the actual executable using image/credential attestation, bind its original selected-source capability and original RPC streams, and require fresh source/process checks around the same-process account read. It must save the new sidecar before `thread/start` and retain a private live capability before allowing thread/turn dispatch. A parsed sidecar alone must never satisfy that requirement.

The new launch seam can separate selected output from durable owner evidence, but the current Task runner does not consume it. Its future producer must compare the pinned checkout with the exact invocation/config checkout, capture the selected source, bind the original RPC streams once, and renew source/process evidence around the same-process account read. Do not silently use the read-only account host as a Task provider.

The host-only v29 factory now issues original private same-child account results and signed publication capabilities, and the runner has result/context-gated host composition seams. Production `runVersionedTask` still does not invoke its optional verifyAccount/publishAdmission hooks; runner/index/correction activation and mandatory pre-thread enforcement remain unimplemented. Mocked protocol tests call these APIs manually inside an injected launch and then hold the legacy account client path. They do not prove successful production runner admission.

The code-owned v24 Task image/ABI/descriptor/argument profile and v25 package verifier exist; MAIN retains only the manifest template. No Task runtime installation, model turn or real-account validation is performed. Connecting a dedicated protected account profile/origin and signer namespace, without silently reinterpreting old unprotected accountRefs, remains an activation prerequisite.

## Acceptance remains open

Real backend success, positive branded observations, original Task process/source provenance, real repository completion, human/device acceptance, performance and multi-day readiness remain separate gates. All existing account-provenance, original-dispatch, registration, execution, close, settlement and automatic-resend flags remain false. Old result-unknown turns retain their holds.

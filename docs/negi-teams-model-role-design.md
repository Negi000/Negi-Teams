# モデルと担当を後から切り替えられる設計

## 2026-10-13: 設計版29・五設定の自由変更を通常実行へ接続する

**モデル、仕事内容、工程、担当割当、実行条件を独立して版管理し、利用者が後から変更できる設計を保持する。** [計画版67](negi-teams-codex-replacement-plan.md)・[実行プラン42](negi-teams-codex-replacement-execution.md)に対応する。下の設計28の共通adapter/能力/parameter/出典/切替契約を変更しない。現在の五設定編集・署名保存は `staged` / `appliedToExecution:false`、Task3準備は `registered:false` / `executionStarted:false` であり、通常実適用は残る。

R3の最初の実装単位N3-Aは、Task3専用の設定・独立承認・登録である。準備receiptを実行権限へ流用せず、固定definition hashを後の承認refから独立させ、承認がdefinitionを束縛し、登録が両方を保持する。全担当のprofile・adapter/provider/account・model別parameterと元出典を完全固定し、信頼済みserver rootで認証する。JSON parserだけを実行権限にしない。登録だけの成功とrunner/Review/復旧までの完成を区別する。

続いて同じ固定版をHTTP/index/startup/owner/scheduler/runner/Reviewへ渡す。N5で統括と担当の共通adapter、project別session/lease/epoch/handoff、Task例外、任意workflowと成果引継ぎへ接続する。役割ごとに対応adapter/profileを選べる設計とし、全役割が同じadapterである条件を完成設計に置かない。

モデルだけ／仕事・工程だけ／両方／policyだけの変更、A→B→A、一担当・全担当同model・project別指定を実dispatchで受け入れる。新catalogの追加だけで割当を変えず、次Taskへ新版を適用する。確定済みTaskは元の設定と履歴を保持する。対応済みadapter内の新モデルはcatalog/profile更新で追加でき、未知provider/codec/能力には追加実装と実経路の確認が必要である。

R1の公開応答と通知の分離は、モデル切替と独立した保存・応答の改善であり、実行権限、providerへの要求、Taskの固定設定を変更しない。現行Codex App Serverを使った通常作業の受入と、別runtime/providerの受入を区別する。

## 2026-10-13: 設計版28・後から自由に変更できる実行境界

**モデル、仕事内容、工程、担当割当、実行条件を独立して変更できる設計にする。** [計画版66](negi-teams-codex-replacement-plan.md)と[実行プラン40](negi-teams-codex-replacement-execution.md)のR3/N3/N5へ対応する。現在の五設定編集/保存は再利用するが、Task3の通常実適用と共通統括adapterは残実装。本節は完成設計であり、機能の完成宣言ではない。下の版と元の保存契約は保持する。

### 五設定と安定した識別子

| 設定 | 内容 | 変更が独立する例 |
|---|---|---|
| RoleDefinition | 目的/仕事、指示、入力/成果、必要能力 | モデルを保って調査範囲や成果形式を変える |
| WorkflowTemplate | 担当の版、工程/依存、context/成果の引継ぎ | 一担当、逐次、レビュー追加、必要な並列を選ぶ |
| ExecutionProfile | adapter/provider/account参照、モデル、型付きparameter | 仕事内容を保ってモデルや推論設定を変える |
| RoleBinding | role/profileの完全refとglobal/project/Task scope | 全担当同モデルやprojectごとの構成を選ぶ |
| ExecutionPolicy | 編集/tools/network、検証、受入など | モデルを保って許可範囲や検証を変える |

role IDは仕事内容を表す安定した識別子とし、モデル名をroleや権限の条件分岐に埋め込まない。推奨profile/割当は設定として持ち、変更できる。現在の二役割や固定workflowは移行中の実行対応範囲として扱い、任意担当/工程の完成設計の上限にしない。

### provider非依存の境界

統括とTask担当は共通の実行要求を使う。domain側は五設定の解決・固定版・権限・scheduler・保存・Reviewを持ち、adapterがprovider固有protocolを変換する。完成時のadapter契約は次を受け持つ。

- catalog/能力/型付きparameterとaccountの確認。
- session開始、固定入力の配送、tool要求・進捗・成果の正規化。
- 指定したモデル/parameterとproviderの実観測の記録。
- 停止、終了確認、ACK喪失/結果不明の照合。
- 出典付きcontextの引継ぎ。provider固有threadの継続可否を隠さず、会話と成果の履歴を保持する。

hostが強制できないtool/権限は実行可能として公開しない。共通の要求契約だけがある状態と、実adapterで確認した能力を区別する。資格情報はserver側で管理し、profile/export/promptへは秘密を含めない。

対応adapterの能力・parameter契約を満たす新モデルはcatalog/profile更新で追加し、ソース編集・再buildを不要にする。boolean/integer/number/string/enumと範囲/choicesから入力を作り、未指定・非対応・指定済みを区別する。推論設定を持たないモデルへ固定effortを補わない。新provider、未知codec、新しいtool/入出力能力はadapterを追加して個別に確認する。

モデル一覧更新だけで割当を変更しない。新モデルを比較する場合も、同じ仕事・検証条件で記録し、採用は新しいprofile/割当の選択として行う。特定モデルが将来も各役割に最適という前提を持たない。

### 適用・切替・履歴

1. Task→project→全体既定の優先順位で解決する。画面には選択元、仕事内容/工程、モデル/parameter、権限/検証を表示する。
2. 計画生成前に統括のprofileと指示を決める。計画後に統括や計画入力を変えた場合は、元出典を保って新計画を作る。
3. Task確定時に五設定、catalog、adapter版、完全出典、入力/検証を固定する。保存した新設定は次に確定するTaskへ適用し、既存draft/queue/実行中/過去Taskを再解決しない。
4. 統括や進行中の切替はidle/停止と結果照合後、元会話/成果から出典付きhandoffを作り、新session/試行で実観測する。結果不明の元要求を再送しない。
5. A→B→Aの復帰は新しいsnapshot選択として追記する。元設定、成果、署名、観測を上書きしない。
6. 対応モデルの新Taskへの変更は、host再起動を通常手順にしない。保存済み、適用待ち、固定済み、実観測の状態を画面で区別する。

利用不能model、account不一致、能力不足、指定値と観測の不一致は理由付き保留にする。別モデルへの切替は照合した後の明示操作とする。旧providerが使えなくても元の証拠から履歴を読めるよう、schema別readerとarchive/移設契約を保持する。

### 現行経路から置き換える具体的な部分

| 現在の実装境界 | 完成までの変更 |
|---|---|
| [projectModelSettings.ts](../src/server/orchestration/projectModelSettings.ts): Codex/OpenAI、coordinator/implementer、明示effort、全project共通の統括、restart-required | 旧契約のreaderを残し、新形式の任意role/型付きprofile、project別統括session/lease/epoch、専用handoffへ接続 |
| [codexTaskAdapter.ts](../src/server/orchestration/codexTaskAdapter.ts): Codex/code policy、0個またはeffort enum一つのcodec | 共通adapter契約と対応codec/能力/policyを実装。未対応値を既存effortへ変換して通さず、対応する実経路だけ公開 |
| [executionSettings.ts](../src/server/orchestration/executionSettings.ts): staged保存とsaved defaultの解決 | Task例外を含む同じresolverをpreview/confirm/dispatchで使い、独立承認/登録を通した固定版へ適用 |
| [task3PreparationInputs.ts](../src/server/orchestration/task3PreparationInputs.ts): 契約/入力/出典の準備検証 | 新しいauthority/publisher/registrationからowner/scheduler/runner/Review/復旧・移設へ接続。旧V2へ新権限を投影しない |

新形式の構造契約は任意role/工程、型付きcatalog/profile、版付き保存を持つ。これを実dispatchへ接続する工程が必要である。Task→project→globalの高優先度bindingがstaleな場合は、下位設定へ黙ってfallbackせず保留する。previewで示した仕事内容・設定と実際の配送を同じ固定版にする。

project別統括では会話・lease/epoch・profileを区別し、project移動やhandoffで他projectの文脈と設定を混ぜない。過去Taskの認証読取は現在のモデルやproviderの利用可否から独立させ、起動/実行のadmissionはfreshに確認する。

### 残実装と必須の受入

| 作業 | 実装するもの | 合格に必要な確認 |
|---|---|---|
| N3 | Task3の独立実行承認/登録、通常HTTP/index/startup/owner/scheduler/runner/Review | 全参加者が同じ固定版/出典を認証。途中保存、ACK喪失、停止、再起動、復旧、移設。準備確認だけでは実行しない |
| N5a | 共通統括adapter、Task例外の通常編集、project別handoff | 統括と担当へ実指示・context・成果が届く。一担当、全担当同モデル、project別設定を実行 |
| N5b | 任意workflow、次Task適用、旧版復帰、必要な追加adapter | モデルだけ/仕事・順序だけ/両方/policyだけの四変更とA→B→Aを実dispatch。旧Task/他project保持と要求/実観測の一致 |

現在の新設定は `staged` / `appliedToExecution:false`、Task3準備は `registered:false` / `executionStarted:false`。既存V2の限定実行経路と、新方式の編集・準備を混同しない。現行runtimeのCodex App Server利用を保持し、別runtimeは追加adapterの受入で拡張する。R1〜R7/S01〜S12、2実repo・5作業日・10完結実Task・利用者受入まで継続する。

## 2026-10-13: 設計版27・モデル更新と仕事内容の変更を独立させる

**特定モデルへの固定割当を完成設計にしない。** [計画版65](negi-teams-codex-replacement-plan.md)と[実行プラン38](negi-teams-codex-replacement-execution.md)に合わせ、下の設計版26以前の保存・出典・能力契約を保持する。本節は計画の明確化であり、新設定の通常実適用を追加していない。

RoleDefinition（仕事）・WorkflowTemplate（順序/引継ぎ）・ExecutionProfile（provider/adapter/account/model/typed parameter）・RoleBinding（割当）・ExecutionPolicy（権限/固定検証/人受入）を独立して版管理する。Task→project→全体既定で解決し、Task確定時に完全設定/catalog/adapter版/元出典を固定する。モデルだけ、仕事・順序だけ、両方、policyだけを変更できる。一担当と全担当同モデルを許す。

| 操作 | 適用と受入の条件 |
|---|---|
| 対応adapter内の新model追加 | server catalogと能力/parameter契約を確認し、新profile/割当を保存。ソース編集・再buildなしで次Taskへ適用 |
| 担当の仕事・順序変更 | role/workflowを新版にし、同じmodelを保って指示・context・成果引継ぎの実配送を確認 |
| 全体/project/Task指定 | 優先順位と元出典を表示。他scopeを保持。Task overrideの通常編集は残実装 |
| 旧版復帰 | 旧設定の書換えではなく新しい選択として追記。A→B→Aを実dispatchし、要求と実観測を確認 |
| 統括・進行中の変更 | idle/停止・結果照合後に、元会話/成果の出典を持つ新session/試行へ引継ぎ。過去Taskの固定版を変更しない |
| 利用不能・未対応 | 理由を表示して保留。結果不明の仕事を別モデルへ自動再送せず、利用者が照合後に設定と再開を選ぶ |
| 新provider/未知codec/tool能力 | 共通adapter契約を実装し、認証・停止・結果観測・保存/復旧・実呼出しを個別に受け入れる |

資格情報はserverに保持し、profileには参照だけを保存する。model名から仕事内容・工程・権限を決めず、一覧更新だけで既存の割当を自動変更しない。推論設定の未指定/なし/指定はadapterの型付き契約で区別し、他providerへ推測で投影しない。

現在は五設定のM3編集/preview/確認/署名保存/旧版選択まで実装し、保存結果は`staged`/`appliedToExecution:false`。Task3準備は`registered:false`/`executionStarted:false`。N3の独立実行承認・登録/通常runner/Review、新形式の復旧・移設、N5の共通統括adapter・project別handoff・任意workflow・次Task適用が残る。既存V2の実切替経路と区別する。新設定の四変更・旧版復帰・一担当・全担当同model・旧Task/他project保持を通常実経路で確認して自由切替を受け入れる。

現行runtimeはCodex App Serverを利用する。Negi-Teamsで通常作業を完結することを先に受け入れ、別runtime/providerは必要なadapterから追加する。R1〜R7/S01〜S12、2実repo・5作業日・10完結実Task・利用者受入を維持する。

## 2026-10-12: 設計版26・自由変更の編集と保存を実装

**五つの設定の独立を保ち、通常M3画面の編集・完全preview・確認・版付き保存までを実装した。実適用は未接続。** [実行プラン37](negi-teams-codex-replacement-execution.md)、[詳細計画64](negi-teams-codex-replacement-plan.md)の常用条件を保持する。下の設計版25以前は各時点の記録である。

| 設定 | 画面から変更する内容 |
|---|---|
| RoleDefinition | 目的・指示・入力/成果・必要能力・access。任意担当を追加 |
| WorkflowTemplate | 工程と担当・依存・成果の引継ぎ。role変更時に参照も新版へ更新 |
| ExecutionProfile | serverの確認済みcatalogからmodel、model別の型付きparameter、必要能力 |
| RoleBinding | 計画担当と各担当へprofileを割当。全担当同modelも選べる |
| ExecutionPolicy | 編集・network・tools・固定検証・人受入 |

新model/profileのadapter/provider/account参照はserver catalogから導出する。ブラウザーから資格情報・catalog本体・権限証明は受け取らない。boolean/integer/number/string/enumの型と範囲から入力を作り、未指定を明示し、parameterを持たないmodelへ推論設定を補わない。新/変更profileには現在の確認済みcatalogが必要で、意味が同じ保存版と過去refは接続できない時も再選択できる。

global/active projectを対象とし、変更対象のselection/bindingだけを新版へ更新する。過去definition/catalogと他scopeを保持する。Task overrideの編集、次Taskへの実適用、統括handoff、任意workflowの実dispatchは残る。新設定は現在`staged`/`appliedToExecution:false`であり、元Taskと既存V2の担当モデルを変更しない。

`executionSettingsEditing.ts`はstrictなsemantic draftを純粋に合成し、同一内容は元版を再利用する。HTTPは認証済み元source/current hashとactive projectを確認し、server catalogで合成して完全previewを作る。saveは元の署名snapshot承認とnative writerで全hashを再検証する。unknown outcomeでは自動save retryを行わず、元request/source/preview/settingsの一致を認証読取で照合する。既存raw full-snapshot APIのhistorical project scopeは従来契約として残る。

隔離native Git/HMAC/leaseと合成catalogの重点11件が成功し、browserで全体保存・仕事内容/モデル/条件変更・旧model版復帰・project overrideを確認した。保存だけで実呼出し可能と記録しない。実provider/account/parameter観測、四変更の実dispatch、共通統括adapter、旧Task/他projectの実保持、ACK喪失/途中crash・archive/移設は次のN3/N5で受け入れる。[証拠](negi-teams-implementation-status.md#2026-10-12-五設定のm3編集と認証preview保存を接続)。

モデルの進化に対して、担当の仕事内容・工程・権限へmodel名を埋め込まない。Task→project→全体既定で解決し、確定時に五設定・catalog・adapter版・出典を固定する。対応済みadapterで能力契約を満たすmodelは設定更新で追加し、新provider/未知parameter codec/能力にはadapter実装と実経路の受入を要する。現在のruntimeはCodex App Serverを利用する。独立runtimeは対応adapter追加後の受入対象である。

## 2026-10-12: 設計版25・モデルと仕事内容を独立に変更する完成契約

**本節は完成設計と残実装の計画。通常UIから五設定を自由に実適用できる機能は未完成。** [詳細計画64](negi-teams-codex-replacement-plan.md)と[実行プラン36](negi-teams-codex-replacement-execution.md)へ対応する。設計版24の保存出典/計画認証/実compiler入力までの実装を引き継ぎ、下の版は各時点の記録として保持する。現在の新準備は`registered:false`/`executionStarted:false`である。

### 五つの設定を分離する

| 設定 | 保持する内容 | 独立に変更する操作 |
|---|---|---|
| RoleDefinition | 目的、指示、入力/成果、必要能力、担当のaccess要求 | 調査範囲や実装指示、成果形式を変更し、任意担当を追加する |
| WorkflowTemplate | roleの版、工程順、依存、context/成果の引継ぎ | 一担当、逐次、独立並列、レビュー追加等の構成を変える |
| ExecutionProfile | adapter/provider/account参照/model、型付きparameter、元catalog/能力証拠 | 新modelやparameter値を選ぶ |
| RoleBinding | roleとprofileの完全ref、global/project/Task scope | 担当を別modelへ変える。同じmodelを複数/全担当へ割り当てる |
| ExecutionPolicy | 編集範囲、tools/network、固定検証、人受入 | 必要な権限と必須検証を変更する。モデル選択では権限を増やさない |

役割名は仕事内容を表す。モデル名や固定したSol/Luna等の組合せで、役割・工程・権限を決めない。プリセットは編集可能な初期値にし、現在の二役割だけを完成設計の上限にしない。単純な仕事は一担当で完結でき、独立確認が必要な仕事はworkflow/policyで指定する。

例として「調査→実装→レビュー」の三担当をprofile A/B/Aへ割り当てた後、仕事内容と順序を保ってprofile Bを別modelへ変えられる。反対にモデルを保って「調査→実装」の順序や指示だけを変えられる。profile A/Bは利用者が作る設定の例で、特定modelへの割当を固定しない。

### 共通adapterと能力の扱い

最終的な共通adapterは、catalog/能力の観測、session開始、入力・tool要求・進捗/成果の正規化、停止、結果照合を受け持つ。planner/統括とTask担当が同じprovider非依存の要求契約を使い、Taskの権限・scheduler・保存・Reviewはhost側で強制する。これは共通interfaceの完成要件であり、現在の`CodexTaskAdapter`だけで全項目が対応済みという意味ではない。

現行の通常経路はCodex App Server/OpenAIを使う。別provider/runtimeはadapterを追加し、account識別・parameter送信/実観測・停止・tool強制境界・成果と復旧を実経路で受け入れる。未対応providerを名前だけ登録して実行可能にしない。

新しいmodelは、対応済みadapterのcatalogとparameter/能力契約を満たせば、profileの新版と割当変更で追加する。ソース編集・再buildは不要にする。catalog更新だけで既存の割当を自動変更しない。未知parameter codecや追加のtool/入出力能力には実装と受入が必要である。

parameterはmodelごとの型・範囲・choicesから入力UIを生成する。boolean/integer/number/string/enumを扱い、非対応・対応だが未指定・指定済みを分ける。推論設定を持たないmodelへ固定のeffort一覧やdefaultを補わない。要求した値とproviderの実観測reported/unreportedを別に保存し、指定した値の一致を確認する。能力の対応/非対応/未確認も区別し、未確認を推測で昇格させない。

資格情報はserver側の管理領域に置き、profileにはaccount参照だけを保存する。認証情報を画面・prompt・成果・設定exportへ含めない。利用不能modelや結果不明の操作は理由付き保留にし、照合後の新しい設定/試行を利用者が選べるようにする。

### 設定の適用と履歴

1. 全体既定→project指定→今回のTask例外を保持し、解決時にはTask→project→全体既定の優先順位を使う。
2. plannerの選択は計画生成前に行う。計画後にplanner/指示/計画入力を変える場合は、元出典を保って計画を作り直し、新しいpreview/承認へ進む。
3. Task確定時に五設定・catalog・adapter版・完全出典・入力・基準を固定する。確定後は最新設定で再解決しない。
4. 設定保存は次に確定するTaskへ適用する。既存draft/queue/実行中Taskは元版を保持し、古いbase/sourceのdraftを承認する時は再確認する。
5. 統括を変更する時はidle/停止と結果照合を行い、元会話と出典付き引継ぎを保存する。新sessionのmodel/account/parameterを実観測してから利用を開始する。
6. 旧版への復帰は、旧profile等を選んだ新snapshotを追記する。元履歴、署名、Task、成果、観測を上書きしない。

完成後、新Taskの設定変更だけのためにhost再起動を必要としない。既存の統括sessionの変更は専用handoffを通す。現在の再起動待ちやresidentの明示effort制約を、完成済みと記録しない。

画面は「保存した設定」「実行への適用待ち」「次のTaskで使う設定」「実行中の固定設定」「providerの実観測」を区別する。変更する対象・時点・仕事内容・model・権限・検証を完全previewで確認する。schema別readerと明示移行を用意し、未知の形式は操作前に拒否する。元adapter/providerがなくても履歴の認証読取ができるよう、archive/移設へ元証拠を保持する。

### 残実装の順序と受入

| 順序 | 残実装 | 受入 |
|---|---|---|
| N2 | 五設定のM3編集と既存の認証preview/saveへの接続 | 任意role/順序、型付きparameter、global/project、保存比較、旧版選択、stale catalog/base拒否。保存だけで実行対応にしない |
| N3 | 新Taskの独立実行承認/登録、通常HTTP/index/startup/owner/scheduler/runner/Review | 元出典と固定版を全参加者へ伝播。準備確認を権限に借用せず、保存途中/ACK喪失/停止/再起動/復旧/移設を確認 |
| N5a | 統括の共通adapter、project別handoff、任意workflowの成果引継ぎ | 一担当・逐次・必要な並列/独立確認を実行。指示と成果contextが担当へ届くことを確認 |
| N5b | 設定の次Task適用、旧版復帰、必要な追加adapter | 四変更とA→B→Aを実dispatch。全担当同model、推論設定なし、能力不足、model/account不一致、未送信/結果不明を確認 |

必須の四変更は **モデルだけ／仕事・順序だけ／両方／policyだけ**。旧Task/他projectの保持、旧版復帰と要求/実観測の一致も同じ受入に含める。未知parameterや新providerはそのadapterの個別受入が必要で、自由切替のUIに未確認候補を混ぜない。R1〜R7/S01〜S12、2実repo・5作業日・10完結実Task・利用者受入を維持する。

## 2026-10-12: 設計版24・設定と実計画の出典を認証し実入力へ接続

**五設定の独立と後からの自由変更を保持し、保存設定から新計画の署名と実契約検証までを接続した。新Taskの実行採用は未接続。** [実行プラン35](negi-teams-codex-replacement-execution.md)、R1〜R7/S01〜S12を正とし、下の設計版23以前は各時点の記録として保持する。

| 設定 | 後から変える内容 |
|---|---|
| RoleDefinition | 仕事、指示、入力、成果、必要能力 |
| WorkflowTemplate | 担当の順序、依存、成果の引継ぎ |
| ExecutionProfile | provider/adapter/account/model、型付きparameter |
| RoleBinding | どの担当へどのprofileを割り当てるか |
| ExecutionPolicy | 編集/tools/network、固定検証、人受入 |

モデル名を仕事や権限へ埋め込まない。対応済みadapter内の新モデルはcatalog/profileの新版で選び、Task→project→全体既定で解決する。元Taskは元snapshot/出典を保持し、旧版復帰は新しい選択として追記する。新provider/未知codec/能力にはadapter実装と受入が必要である。

### 実計画の独立した出典

[task3PlannerSourceProvenance.ts](../src/server/orchestration/task3PlannerSourceProvenance.ts)を既存Brain callbackへ明示的に渡せる参加者として追加した。通常index/startup/HTTPは今回切り替えていない。実clientのopaque live call、現在のconfiguration lease、認証された完全保存出典、実model/provider/account/effort、選択roleとprofile hash、配信済みrole指示、元の署名会話と固定turn artifact、clean base、raw proposal/planを同時に確認する。IDやhashだけでは出典を作れない。

source proofのschema/HMAC domainは`negi-task3-planner-source/1`、refは`task3-planner:`。専用`authoring/task3-planner-proofs`へ保存し、旧planner proof/human承認を代用しない。ACK喪失後は元IDの署名済みsourceをread-onlyで照合し、モデル再送/再署名を行わない。historical readに現在のprovider/default/clean Gitは不要だが、元設定/元会話/turn artifactの認証は必須である。

準備の実planner verifierは`negi-task3-planner-evidence/2`に元source proofを要求し、完全出典、元planner、base、raw proposal/plan、元project登録と固定版を比較する。旧structural evidence/1は過去の準備形式として残すが、この実verifierを通せない。

### 実compilerと参照内容の確認

[task3PreparationInputs.ts](../src/server/orchestration/task3PreparationInputs.ts)が元計画から契約を生成し、変更しないretained compiler、元Knowledge key/固定選択、依存inventory、現在の必須仕様とsource closure、context/stagingを確認する。10固定slotを現在のadmission内で保持する。GitはHEAD前→clean status→HEAD後を照合し、compiler後にも確認する。全input、compiler用Knowledge siblingと元keyを再読する。

retained content compilerは`knowledge.json`を要求するため、Task3の`knowledge-selection.json`と同じbytesのimmutable siblingだけを渡す。inventoryはそのcompiler refを固定し、実verifierが新固定slotとの同一bytesを前後照合する。契約中の旧approval labelはcompilerの内容形式だけで、新Task3の人承認ではない。旧authoring/承認/config/registration/Python applyへ権限を投影しない。

### 実行へ接続する次の工程と限界

準備確認の独立`task3-preparation/1`は`registered:false`/`executionStarted:false`を保持する。実行承認/登録reader・writer、認証HTTP/M3確認画面、normal index/startup/owner/scheduler/runner/Review、任意workflowの成果引継ぎは未接続。登録時には同じ元出典/会話/全input/compiler sibling/Knowledge/必須仕様/Gitをfreshに再検証する。完了済み準備のread/recoverは実行許可ではない。

常駐plannerの現在の観測は明示effortを要求する。未指定/none/その他parameter、他providerは共通coordinator adapter接続まで保留する。新source storeの100件上限、部分公開とstale writerの復旧、準備/archive/移設reader、長期容量は公開前に必要。今回のprovider応答と人確認は隔離fixtureであり、実利用者受入や実モデルTask完結ではない。[証拠・監査・保持](negi-teams-implementation-status.md#2026-10-12-保存設定から新計画の出典と実契約検証へ接続)を参照する。


## 2026-10-12: 設計版23・保存した設定を新Taskの準備へ固定

**後からモデルと仕事を独立に変える五設定の設計を保持する。今回、新Taskの準備固定版と署名付き準備保存までを追加した。実Taskの実行採用は未接続。** [実行プラン34](negi-teams-codex-replacement-execution.md)とR1〜R7/S01〜S12を正とし、下の設計版22以前は各時点の記録として保持する。

| 独立する設定 | 変更する内容 |
|---|---|
| RoleDefinition | 担当の仕事、指示、入力、成果、必要能力 |
| WorkflowTemplate | 担当の順序、依存、成果の引継ぎ |
| ExecutionProfile | provider/adapter/account/model、型付きparameter |
| RoleBinding | どの担当へどのprofileを割り当てるか |
| ExecutionPolicy | 編集/ツール/networkの範囲、固定検証、人受入 |

新しいモデル名を担当や権限へ埋め込まない。同じモデルを全担当に使うことも許す。対応済みadapter内ではcatalogとprofileの新版から選択し、Task→project→全体既定で解決する。進行中/確定済みTaskは元の版を保持し、旧版への復帰は新snapshotの選択として追記する。新providerや未知parameter/能力はadapter実装と受入が必要である。

### 今回の固定版と元出典

[sourcedExecutionAssignment.ts](../src/server/orchestration/sourcedExecutionAssignment.ts)に`negi-execution-assignment/2`を追加した。既存assignment/1と旧V1/V2のbytesを維持し、新版は完全な元出典 **requestId + configuration version/hash + previewSha256 + settingsHash** とTask overrideをhash対象に含める。同configuration hashの別設定を同一視しない。Task overrideは元snapshotに実在するrole/profileの完全refだけを選び、新しいTask scope bindingへ固定する。後日の既定やcatalogで置き換えない。

[projectConfiguration.ts](../src/server/orchestration/projectConfiguration.ts)の`withSavedExecutionSettings`は現在のconfiguration admission内でactive projectと認証済み元出典を照合し、cloneをtrusted callbackへ渡す。`prepareSavedExecutionAssignment`は`prepared`/`appliedToExecution:false`であり、実行許可を与えない。[providerInvocation.ts](../src/server/orchestration/providerInvocation.ts)は新版を明示parserで受け、thread/turn要求と独立観測に完全なassignment hashを固定する。parserとhashだけではsourceやplannerを認証できない。

### 準備保存の独立した参加者

[taskExecutionAssignmentPreparation.ts](../src/server/orchestration/taskExecutionAssignmentPreparation.ts)は独立rootのpreview/confirm/read/recoverを持つ。契約、source、context、plan/proposal、新planner evidence、compiler manifest、Knowledge/dependency/stagingの10固定slotをhashで保持する。新planner schemaは元出典、planner設定、base、契約/context/plan/proposalを構造照合し、旧planner receiptを拒否する。実署名とcompiler/Knowledge/dependencyの認証は必須trusted verifierへ委ね、今回はfixtureのstand-inだけである。

準備のHMAC receiptは`task3-preparation/1`という独立domainで、完全publication SHA、assignment hash、元出典hashを固定する。完了済み同requestの照合は再署名・再検証・provider再送を行わない。保存途中は明示復旧だけを許し、署名、元設定/元project版、固定inputと同一bytesをlink/unlink前に再照合する。未署名/不明/異なるpendingは保持する。

### 実Taskへ接続する次の工程

現在、HTTP/index、実Task3 planner/source proof、compiler/Knowledge verifier、実行承認、登録/startup/scheduler/owner/runner/Reviewへは接続していない。`humanConfirmed:true`はtrusted内部primitiveとfixtureの準備確認を示し、実利用者の受入証拠ではない。旧Task2の署名domain/config/registration/Python applyへ新設定の権限を投影しない。

次は独立した新planner/source proofと実compiler入力のclosure、実行承認/登録reader/writer/startupをつなぎ、同一固定版を要求/観測/runner/Reviewへ渡す。準備storeのstale writer復旧、長期容量、archive/移設readerも公開前に必要。五設定のM3画面と新Taskの実適用、統括handoff、任意workflowの引継ぎを続ける。[今回の証拠と限界](negi-teams-implementation-status.md#2026-10-12-完全な設定出典を新taskの準備固定版へ接続)を参照する。


## 2026-10-12: 設計版22・五設定を認証された保存世代へ接続

**五設定の署名付き保存・過去の選択への復帰・元出典の読取を実装した。実Taskへの新形式の採用は未接続。** [実行プラン33](negi-teams-codex-replacement-execution.md)とR1〜R7/S01〜S12を保持する。下の設計版21以前は各時点の記録である。

### モデルの進化に合わせて独立して変える設定

| 設定 | 利用者が変える内容 | 今回の保存契約 |
|---|---|---|
| RoleDefinition | 担当の仕事、指示、入力と成果、必要能力 | 任意role IDの定義と版を保持する |
| WorkflowTemplate | 担当の順序、依存、成果の引継ぎ | 任意roleへの手順と依存を固定する |
| ExecutionProfile | provider/adapter/account/modelと型付きparameter | 元catalog・能力証拠と完全な値を保持する |
| RoleBinding | どのroleにどのprofileを使うか | 全体/projectの選択を保存し、Task overrideは確定時に別途固定する |
| ExecutionPolicy | 編集範囲、tools/network、必須検証と人受入 | modelや役割と独立した版として保持する |

[executionSettings.ts](../src/server/orchestration/executionSettings.ts)のsnapshotは五設定と元catalogの全履歴、明示した選択ref、前snapshot hashを持つ。定義の削除/上書き/版の飛びを拒否し、旧版への復帰は選択refを変更した新snapshotを追記する。project指定を全体既定より優先し、公開時は全active projectのplanner/workflow/policyと必要な割当を解決する。archived projectの元定義は残す。Task→project→全体既定と元Taskの完全pinは完成設計として保持し、今回の保存snapshotへTask scopeの既定を入れない。

### 認証された元出典と旧形式の互換性

既存の`negi-project-configuration/1`と`/2`のenvelope、modelRegistry、元hash bytesを変えず、新しい`prepare_execution_settings`の完全snapshotを既存署名対象の`preview.change`に保存する。configurationは版を進めるが従来registryを保持する。同じbaseから別snapshotをpreviewするとconfiguration hashは同じになり得るため、承認はconfiguration hashだけで成立させない。保存時に完全な`previewSha256`と`settingsHash`もwriter内で再照合する。

元出典は **requestId + configurationのversion/hash + previewSha256 + settingsHash** を一組で保持する。HMAC receiptが完全previewを認証する。現在のnative configuration lease内でこの元出典を読めるが、返却は`staged`/`appliedToExecution:false`であり、planner承認やTask実行許可を付与しない。将来のTask3はこの一組を別の署名済み承認/固定版に含める。既存assignment/1のconfiguration hashや旧V2 receiptへ新設定の権限を載せ替えない。

[savedProjectConfigurationEvidence.ts](../src/server/orchestration/savedProjectConfigurationEvidence.ts)をliveと移設archiveで共有する。署名済みpendingの明示復旧、ACK喪失後の同request照合、元setupがないbackup移設先からの認証読取を確認した。新形式の起動/upgradeによる自動採用は行わず、現在のV2実行は従来registryを明示的に使う。保存でconfiguration版が変わるため既存の起動版照合は必要だが、再起動しても五設定の実適用にはならない。

### 現在のモデル一覧と今後の実適用

[codexExecutionCatalog.ts](../src/server/orchestration/codexExecutionCatalog.ts)は既存`model/list`の同じ応答から、確認済みparameter metadataだけを別に投影する。欠落/空/不正metadataは未確認として保留し、非対応やdefaultを推測しない。model IDは固定せず、choice内容に結び付いたschema IDを持つ。インストール済みcodecのfield省略と指定値、providerが報告しない観測を区別する。追加RPCは0。

serverの一覧は現在の統括sessionとbrain世代へ結び付け、新brain開始・停止・取得失敗・account確認失敗後に古い一覧を使わない。同brainの会話切替ではstarting中の読取を止め、idleに戻った同じ観測を保持する。新profile/catalogの公開はserver観測との完全一致を要求し、既に認証された元profileへの選択復帰はofflineで可能である。

対応済みadapter内の新modelはcatalogと設定更新で追加できる設計である。新provider、未知parameter codec、追加policy、read-only参加者にはadapter実装と受入が必要。今回のAPIは保存/preview/署名公開までで、五設定を編集するM3画面、Task3 authoring/承認/dispatch、統括の共通adapterとproject別handoff、任意workflowの実行は次の工程に残す。snapshot320KB・新HTTP400KB・publication500KB・既存configuration64版の上限を守り、履歴の勝手な削除/容量拡大を行わない。長期履歴の圧縮/移行は元署名と旧Task読取を保持する別工程とする。[今回の証拠と限界](negi-teams-implementation-status.md#2026-10-12-五設定の署名付き保存と元出典の認証読取)を参照する。


## 2026-10-12: 設計版21・型付き要求と独立観測を実行へ接続

**既存V2の実装担当の呼出しをcanonical requestとCodex adapterへ接続した。自由な五設定の通常公開と任意workflow実行は未完了。** 下の設計版20以前を各時点の記録として保持する。RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicyの分離と、Task→project→全体既定、確定済みTaskの完全pinを維持する。

[providerInvocation.ts](../src/server/orchestration/providerInvocation.ts)は元bindingの完全内容、run/config/binding/attempt/intent、role/step/profile、checkout、plan/prompt、操作を固定する。thread要求とそれを親に持つturn要求を別hashにし、thread/start応答のmodel/provider/parameterと独立したaccount観測を同じ試行へ結ぶ。指定値は一致した実報告が必要で、未指定値を推測しない。観測値は要求値からコピーしない。新assignmentではworkflowの任意role/stepを選択でき、モデル名や固定された担当名で仕事を決めない。

[codexTaskAdapter.ts](../src/server/orchestration/codexTaskAdapter.ts)はインストール済みCodex/OpenAIのcode policyだけを明示的に実装する。モデル名は固定せず、対応schemaに従ってeffort指定/未指定/effortなしを送信する。未指定とeffortなしではthread/turn両方のfieldを省略する。別adapter/provider、未実装parameter codec、read-only役割、未対応policyはprovider操作前に保留する。別モデルや設定へのfallback、失われたACKの再送を行わない。account/catalogの真正性、freshな実行許可、起動/停止/検証/公開はhostが所有する。

通常V2 runnerのthread/turn呼出しはこのadapterを通る。旧V2 config/event/receiptのfieldと元dispatch envelopeを保持し、既存のrequest/thread/settings署名から決定的な投影を照合する。新sidecarは導出した要求/turn要求/観測と元receipt参照を保存し、追加署名・追加native admissionを要求しない。sidecarのhash自体は真正性ではない。読む側は元三receiptを認証してから照合する必要がある。新assignmentは旧receiptを借用できず、別の認証済み公開/承認経路を必要とする。

新typed assignmentを内部adapterへ渡す合成protocol確認はあるが、通常authoring/設定世代/承認/Task登録/schedulerにはまだ渡していない。旧catalogから作るlegacy parameter schemaは旧証拠の投影に限定し、未確認のprotocol能力を「非対応と実証済み」へ昇格させない。統括の共通adapter、project別handoff、自由な作業順の成果引継ぎ、設定編集と旧形式移行も残る。[今回の確認と限界](negi-teams-implementation-status.md#2026-10-12-型付きprovider要求と観測を既存runnerへ接続)を正とする。

次は認証済み五設定/元catalog/planner出典の公開と新Taskの固定版を、authoring→承認→adapter→runner→Review→停止/再起動へ一続きに接続する。モデルだけ、仕事/順序だけ、両方、policyだけの四変更を通常画面から実dispatchし、既存Task/他projectを保持して受け入れる。[実行プラン32](negi-teams-codex-replacement-execution.md)とR1〜R7/S01〜S12、常用受入を保持する。


## 2026-10-12: 設計版20・型付き設定と版付き割当の基礎を実装

**モデルと仕事を自由に変えるための保存契約を実装した。通常実行への接続は未完了。** 現在公開している二役割/Codex/OpenAIの経路を保持し、以下の新形式を独立したfactory/parserとして追加した。下の設計版19以前は各時点の記録として読む。

| 分離する設定 | 新しいコードで扱う内容 | 次に接続するもの |
|---|---|---|
| RoleDefinition | 任意IDの役割、仕事、入力/成果、必要能力、読取/編集の要求、版/hash | 通常編集画面、認証済み設定公開、authoring |
| WorkflowTemplate | 任意役割への手順、依存、過去工程からのcontext、版/hash。循環・未来context・不一致版を拒否 | scheduler/runnerでの逐次実行と成果引継ぎ |
| ExecutionProfile | adapter/provider/account/model、型付きparameter schemaと値、元catalog/能力証拠、版/hash | adapterの要求/実観測、旧設定移行、通常設定画面 |
| RoleBinding | Task→project→全体既定で解決する割当と完全profile pin。最優先版が古い場合は拒否 | 設定世代の署名保存/承認、新Taskへの適用、project別統括handoff |
| ExecutionPolicy | filesystem/network/tools/必須検証/人受入を独立して固定 | 実行前後のserver強制と通常policy編集 |

新しい`negi-execution-assignment/1`は、五設定の完全内容、元configuration/契約/context/Git SHA、plannerの役割/profileと出典を固定する。モデル名から仕事を選ばない。モデルだけ、仕事/順序だけ、両方、policyだけの四変更を別々に構成でき、古い割当のcanonical bytesは変わらない。編集役割はpolicyと確認済み能力が編集を許すこと、固定検証と人受入が必要なことを構造として確認する。これは実権限の付与や署名認証ではなく、呼出側による認証済みcatalog/設定/出典と実行許可の照合が別に必要である。

parameterはboolean/integer/number/string/enumで型と範囲を持つ。設定側の非対応・対応だが未指定・指定済みと、観測側のreported/unreportedを区別し、未指定のeffortを補完しない。観測値を要求値からコピーしない。新しい観測parserは値の検査までであり、run/attempt/operationへ結び付く認証済み観測envelopeは次の接続で追加する。catalogの能力一覧は対応すると記録された値を持ち、未確認/非対応を含む完全な状態表と実adapterのprotocol検証は未完成である。

P0の基礎部分の成果物は[provider契約](../src/server/orchestration/providerExecutionContract.ts)、[実行割当](../src/server/orchestration/executionAssignment.ts)。重点20/20とserver/client buildはexit0。旧readerは新assignment/将来schemaをfilesystem/provider操作前に拒否する。hashは内容の整合確認であり、真正性や権限を保証しない。[検証・修正・限界](negi-teams-implementation-status.md#2026-10-12-型付きモデル設定と版付き実行割当を追加)を正とする。

次はP0/P2のcanonical request/観測出典/版別readerと認証済み保存・承認を接続し、authoring→Task固定版→adapter→runner→Review→停止/再起動まで進める。Pmの初回setup/旧設定移行、P1のA復帰後の実行、P3のproject別統括handoff、P4の通常編集と実dispatch、P5の必要な追加providerは残る。新しい保存型の合成検査を、自由変更の実利用受入や実Task件数へ加算しない。[実行プラン31](negi-teams-codex-replacement-execution.md)とR1〜R7/S01〜S12の常用条件を保持する。


## 2026-10-12: 現行コードと自由変更の完成設計

現行V2では、catalogで確認したmodel/effortを版付きprofileとrole bindingへ保存し、global/projectとTask個別の実装担当を選べる。確定済みTaskは元のprofile/configuration/policyとhashを保持する。権限をmodel名で追加する処理にはしない。

現在の公開経路はCodex/OpenAI、統括/実装の二役割、code Task class、固定の実行policyである。任意provider、追加role、workflow/task class/policyの編集、typed parameterとeffortなしのschema、project別統括handoffは未完成。以下のRoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicyは自由変更の完成設計として実装し、P0〜P5/Pmで実dispatch・停止/照合・旧版読取・復帰まで確認する。

利用者はモデルだけ、担当の仕事/作業順だけ、両方、権限だけを独立に変更できる。新modelの登録と新provider adapterの開発は分けて扱う。保存済み・次Taskへの適用・適用待ち・実観測を画面で区別し、確定済み/実行中Taskへ変更を遡及しない。

2026-10-12 / 設計版19。現在の実装と自由変更の完成設計の差を冒頭で明示した。第17〜19節の型・互換性・scope別受入を保持し、[実行プラン24](negi-teams-codex-replacement-execution.md)で依存関係と常用条件を管理する。

最新2026-10-11: 同じ通常hostで、M3設定画面の実装担当をA→B→Aへ変更した。B適用後に開始した旧Taskは元のA、Bから作った新TaskはBの要求/実観測で固定検証・Reviewまで到達した。元A profileへの復帰後、新しいA契約を登録し、workerは開始していない。旧Taskの固定入力17ファイル・元のdirty作業ツリー/HEAD・28既存Python source・登録元repoを保持した。二つの実profileの限定経路の確認であり、人受入・反映・部分修正・統括handoff・自由なrole/template・typed parameter/追加providerは未完了。 [実証拠](negi-teams-implementation-status.md)と[実行プラン13](negi-teams-codex-replacement-execution.md)を参照する。以下の先行工程は各時点の記録として保持する。


完成までの実行順、設定の分離、切替操作と現在のコードとの差は[実行プラン](negi-teams-codex-replacement-execution.md)にまとめる。本書の詳細な型・互換性・受入条件を実装契約として保持する。

2026-10-10現在: Material 3 Expressiveの担当モデル画面から、trusted catalogのmodel/effort、共通/project割当、保存済みprofile復帰を一つの署名済みconfiguration版へ保存する。再起動後の新Taskは保存版とlive catalog/accountを照合し、元Taskは元の署名・profile版を読む。通常indexed起動を合成providerで確認した。現在のmodels APIは起動版・active V2・live admissionが一致した時だけ`appliedToExecution:true`を返し、保存後は再起動待ちにする。workerの実設定観測は別receiptで確認する。過去のpreviewと旧metadataの`appliedToExecution:false`は保持する。Task個別の実装担当選択は第15節に接続した。二つの実profileのworker比較、既存統括の別モデルへの引継ぎ、自由な担当構成は未完了。[最新の検証と制限](negi-teams-implementation-status.md#2026-10-10-担当モデルの設定画面と新taskへの固定)を参照する。

2026-10-11 / 設計版16。将来のモデル名・性能・推論強度を固定しない。[常用化計画](negi-teams-codex-replacement-plan.md)のM1、CR-02〜04を中心とする実装設計であり、全役割を現在自由に割当できるという説明ではない。第9節に具体設計、第10節に役割割当と作業構成の切替判定、第11〜12節にproviderを交換する実行境界とR3a/b両方の受入条件、第13節にコードと設定の責任、第14節に先行のモデル設定接続、第15節にTask選択、第16節に要求設定と実行観測、第17節に最初から設ける境界と受入操作、第18節に作業パケットと変更の独立性を記す。

### 設計版18の実装範囲と残る受入

現在実装済みのschemaはExecutionProfile/RoleBindingと二役割のTask bindingである。RoleDefinition/WorkflowTemplateと編集可能なExecutionPolicyは以下の完成設計であり、現runtimeの追加担当や自由な作業順の実装完了を示さない。Task個別の通常overrideは実装担当のみ、全active projectのresident統括profileは共通、現在adapterはCodex/OpenAIと明示effortを要求する。Taskの固定版保持はV2中心で、旧V1/legacyと全role/template/policyへの移行はPmで確認する。

P1は記録済みの設定画面A→B→AとA/B実行を保持し、A復帰後のworker実行を追加する。P0/P2は統括とworkerの共通adapter契約・typed parameter、P3はproject別統括と停止/idle・結果照合・新会話への設定観測付きhandoff、P4は全公開roleのTask scope overrideとtemplate/policy合成解決、Pmは旧形式移行を閉じる。認証情報はaccount参照で扱い、別provider/modelへ無断fallbackしない。新adapterと未対応能力はP5の実装・受入を要する。

### 自由な担当変更の実装契約（設計版14）

「どのモデルに何をさせるか」を次の独立した設定で表す。利用者が各設定の新版を保存し、選んだ適用範囲の次のTaskへ反映できるようにする。

| 設定 | 保存する内容 | 変更する通常操作 |
|---|---|---|
| RoleDefinition | 安定したrole ID、表示名、責任、指示、必要な入力/成果と能力 | 担当の仕事と指示を編集する |
| WorkflowTemplate | 使うrole、依存順、contextと引継ぎ、完了条件 | 一担当/逐次/必要な並列の構成を選ぶ |
| ExecutionProfile | provider/adapter/account参照、model ID、対応する推論等の設定と能力の根拠 | 新modelのprofileを登録する |
| RoleBinding | role IDからprofileの固定版への割当、全体/project/Taskの範囲 | 同じ仕事へ別モデルを割り当てる |
| ExecutionPolicy | 編集範囲、tool/network、承認、必須検証と共有枠 | 作業に必要な権限を別に設定する |

初期の統括・実装・調査・レビュー・判定はbuilt-inのrole IDとして提供する。追加担当を持つ将来schemaはrole catalogを参照し、対応する実行方式と必要能力を確認してから公開する。現行の固定enumへ任意の文字列を通す実装にはしない。model IDはprofileの値として扱い、役割分解や権限の分岐条件に使わない。

設定画面から追加した対応済みmodelを、ソース編集/再buildなしで担当へ割り当てられることを受入条件にする。同じmodelを全担当へ使う構成、担当ごとに異なるmodelを使う構成、以前のprofileへ戻す構成を確認する。新providerまたはadapterが表現できない新能力には、個別adapterの実装と検証が必要である。

適用順位は **Task→project→全体既定**。解決は一つのresolverで行い、Task確定時にrole/template/profile/policy/adapter版を固定する。画面には保存済み・次のTaskへ適用・適用待ち・実観測の状態を表示する。確定済みTaskの版を現在の設定で再解決しない。進行中の担当/統括変更は、停止/idle・結果照合・元会話/成果の出典付き引継ぎを通す。

この契約の実装順は、共通adapter/能力schema→既存二役割の設定とTaskへの実適用→統括handoff→追加role/templateのdispatchと復旧とする。現行の5役割registryと2役割Task形式、OpenAI/Codex App Server、明示effort、保存後の再起動待ちから変更が必要であり、設計版14を自由切替の実装完了として数えない。

### 利用者が編集する設定の契約（設計版13）

モデルの更新と作業の組み方を別々に変更できるよう、役割catalog、作業テンプレート、実行profile、役割割当、権限/検証policyを版付きで分離する。テンプレートは目的・指示・必要な入力/成果・依存・context・引継ぎを保存し、profileはprovider/model/推論設定/account参照を保存する。モデル名を条件に作業分解を分岐しない。必要な独立レビューはcontextと作業条件で定め、同じモデルを割り当てる場合も保持する。

完成後の通常操作は次の通りとする。

1. 設定画面でprofileまたは作業テンプレートの新版を作り、担当と適用範囲を選ぶ。
2. Task→project→全体既定で解決した設定と、前の版との差、適用時点を表示する。
3. 必要な画像入力・tool・出力形式・context量・推論設定をadapter/catalogと照合する。未対応は理由を表示し、利用可能な設定だけを確定する。
4. 次のTaskの確定時にtemplate/profile/policy/adapter版を固定し、dispatchの要求設定とproviderの実観測を分けて保存する。旧Taskは元の版で読む。
5. 進行中の統括/担当を変更する場合は停止/idle・結果照合・出典付き引継ぎを経て、新しい実行へ移る。元会話、元成果、元設定を保持する。

profileの保存だけでrunner対応にしない。追加役割の公開には通常authoring、planner出典、Task binding、runner/scheduler、成果/Review、再起動/復旧の接続が必要である。現行の二役割形式を新形式で上書きせず、版別readerと移行/拒否条件を揃える。対応済みadapterの新model IDを設定で追加する経路と、新providerを実装する経路はそれぞれ受入する。

通常の設定表示は「保存版」「現在の起動/適用版」「次のTaskの解決版」「provider実観測」を区別する。現在の保存APIとmodels APIの適用表示、保存後の再起動待ちを一つの適用状態へ接続する。新Taskの設定変更だけのためのhost再起動を完成後の通常操作から外し、既存residentのモデル変更は専用handoffで扱う。

限定調査では、現行の会話rotationは同じmodel/effortの新threadでありモデル変更handoffではないこと、catalogの入力/effort能力だけでtool/output/context/停止/権限の対応を証明しないことを確認した。根拠は[会話rotation](../src/server/orchestration/masterConversations.ts)、[統括profile一致](../src/server/orchestration/projectModelSettings.ts)、[catalog読取](../src/server/master/appServerClient.ts)、[実行権限](../src/server/orchestration/taskExecutionPolicy.ts)、[V2通常起動](../src/server/orchestration/versionedTaskStartup.ts)にある。能力schemaとadapter契約はこれらの不足を実装してから候補へ公開する。

設計版13は利用者の変更操作と実装境界を整理した。hot apply、自由なrole dispatch、統括切替、追加provider、推論設定なしの通常実行を今回実装したという記録ではない。

### 設計で保証する変更操作

- 「誰が何をするか」は論理役割と作業テンプレート、「どのモデルを使うか」は実行profileとして別に保存する。モデル名を担当の責任・作業分解・権限の条件に埋め込まない。
- 利用者はモデル、対応する推論設定、担当への割当、作業の構成を設定画面から変更する。割当の優先順位は今回のTask→project→全体既定。同じモデルを全担当に使える。
- 設定の新版は次に確定するTaskへ適用する。確定済み/実行中Taskは元の設定で保存・再読し、変更したい時は停止と結果照合後に残作業を引き継ぐ。過去の履歴も保存する。
- 対応済みadapterが扱える新model IDの追加・割当は、ソース編集や再buildを不要にする。新providerや新しい実行能力は共通adapter契約の実装・検証を必要とする。
- モデルが利用不能、catalogが変化、必要能力が未対応の場合は理由を示す。結果不明の仕事を別モデルへ自動再送しない。資格情報、編集権限、必須検証、共有枠はモデル設定と別に管理する。

この変更操作をR3a/bの実適用と通常UIで確認してから、自由に切り替えられる機能として公開する。

### 完成後の切替操作と現在の差（設計版12）

| 操作 | 完成時の流れ | 現在の差 |
|---|---|---|
| 次のTaskの実装担当を選ぶ | 全体既定→project→Task例外を解決し、確定時のprofile版と実観測を保持する | implementerのTask個別選択は接続済み。二設定のworker完了/再起動は合成providerで確認し、二つの実profileでの一巡は未確認 |
| 今回のTaskの統括を選ぶ | 計画前にprofileを選ぶ→必要な引継ぎ/新thread→その統括で計画生成→Task確定 | resolverは両roleの例外を表せるが、通常authoring/HTTPの例外はimplementerのみ。計画したresidentとplanner provenanceの一致を保つ専用経路が必要 |
| 既存の統括会話を切り替える | idle/停止と結果照合→旧会話保存→出典付き引継ぎ→新threadの設定/account観測→利用開始 | resident scopeは型のみで通常保存が未接続。全active projectの同一coordinator制約があり、project割当変更とは別の操作が必要 |
| 担当構成を変える | versionedテンプレートで目的・依存・context・引継ぎ・必要な独立確認を定め、対応roleを実dispatchする | researcher/reviewer/assessorはregistryの列挙で、通常UI、固定版、runner、schedulerの実経路は未接続 |
| 新model/providerを追加する | 能力schemaとadapter契約を照合し、対応catalog/profileを設定へ登録する | 通常経路は現Codex App Server/OpenAI/adapter版と非null effortに固定。設計上のcontext/入力/出力/tool能力も実schemaへの接続が必要 |

全体/project/Taskの選択、同じmodelの全担当割当、profile旧版への復帰、推論設定なしmodel、利用不能model、統括だけの切替を受入ケースにする。変更前後の設定、適用先、適用時点をUIで確認し、新Taskの要求/実観測一致と旧Taskの元設定保持を照合する。未接続role/能力/providerは実行候補へ公開しない。

完成時は保存後の設定を安全に照合して次の新規Taskへ適用し、設定変更だけのためのhost再起動を通常操作から外す。既存統括の切替は専用handoffを経る。adapterと能力schemaの更新はversioned migrationと旧reader拒否を含め、過去のprofileや観測を補完値で書き換えない。

これは切替設計を具体化した追記であり、新しいrole/provider/resident dispatchやhot applyを実装した記録ではない。

### モデル更新で変えるものと実装が必要なもの（設計版12）

| 変更 | 完成後の操作 | 守る条件 |
|---|---|---|
| 対応済みproviderの新model | catalog更新→必要能力の確認→profile新版→担当への割当 | model IDや推論設定の追加にソース編集・再buildを要しない。catalog更新だけでは現在の割当を変えない |
| 「どのモデルに何を任せるか」 | 役割の作業目的・指示・引継ぎを持つversionedテンプレートと、役割別profileを選ぶ | 特定モデル名を作業分解・権限・必須検証の条件にしない。小仕事を一担当で行う構成と、必要な担当を加える構成を持つ |
| 全体/project/今回のTaskの例外 | 設定画面で変更前後、適用範囲、次に使う設定を確認して保存する | Task例外→project→全体既定で解決し、確定時の版/hashと要求/観測を残す |
| 統括または進行中作業の変更 | 旧作業の停止と結果照合→残作業/会話の出典付き引継ぎ→新設定の実行 | 元会話、元Task、元設定と結果を保持する。保存途中・送信結果不明は自動再送しない |
| 新providerや新しい実行能力 | 共通adapterのcatalog/dispatch/観測/停止/復旧/権限対応を追加して検証する | profile登録だけで実行対応にしない。認証はaccount参照で管理し、秘密情報をTaskや会話へ複製しない |
| モデルが廃止・制限された | 対象と理由を表示し、利用者が次の実行の設定を選び直す | 無断fallback、同じ入力の別モデルへの再送、過去履歴の設定書換えをしない |

### コードで確認した現在の制限と次の実装

| 現在の制限 | 次に届けるもの | 受入確認 |
|---|---|---|
| registryは5役割を表すが、Project UIとTask固定版は統括/実装のみ。Task画面の個別選択は実装担当のみ | 必要な調査・レビュー・判定を、versionedテンプレートと役割ごとの実dispatchへ接続する | 公開する役割は担当の目的、必要能力、引継ぎ、停止と実観測まで通す。未対応役割を実行候補にしない |
| 通常UI/startup/runnerはCodex App Server/OpenAIと現adapter版を前提とする | 最初に現在の接続をversioned adapter境界へまとめ、統括とworkerの双方から使う | profile A/Bを割当→新Taskへ実適用→要求/実観測一致を確認する。元Taskの版を保持する。追加providerは別の対応試験を通す |
| resident bindingの通常保存と既存統括のモデル変更は未接続。active projectの統括は同じprofileを要求する | 専用handoff intent、旧会話保存、新会話の設定確認と引継ぎを実装する | 統括だけを切り替え、新会話だけ新設定を使う。ACK喪失・途中保存・遅延eventで履歴消失と二重送信を防ぐ |
| generic registryのeffortなしmodelを通常UI/startupは扱えない | 非対応・指定なし・未観測を区別するschema/adapter経路を、planner由来とreceipt/再起動readerまで接続する | 存在しない推論設定を補わず、対応するmodelだけを選べる。未対応は理由を表示する |

根拠となる境界は[registry](../src/server/orchestration/modelRegistry.ts)、[設定UIの候補と実適用判定](../src/server/orchestration/projectModelSettings.ts)、[Task固定版](../src/server/orchestration/taskModelBinding.ts)、[通常起動](../src/server/orchestration/versionedTaskStartup.ts)、[runner](../src/server/orchestration/versionedTaskRunner.ts)にある。今回の更新は設計の整理で、追加役割・resident切替・effortなしmodel・追加providerを実装した記録ではない。

以下の追記は先行段階の履歴。

現在地の追記: coordinator/implementerの固定版をそのまま扱うV2専用serviceを通常Taskサービスへ明示opt-inで接続した。差分レビューと依頼元への結果通知にも元のprofile/provider/model/effortを残し、受け取る会話のモデル設定や現在の既定値で置き換えない。機械検証と認証付き人間決定の証拠を分離する。新経路の受入/取消はfixture確認で、実利用者の受入は未確認。本番起動とモデル割当画面は未解禁であり、以降の追記は段階ごとの履歴として読む。最新の検証範囲は[実装状況](negi-teams-implementation-status.md)に記す。

CR-02実装追記: モデルregistryを既存の署名付きproject configuration V2へ登録・保存する基盤と、通常起動catalogのmetadata observerを追加した。Task configと統括への適用はまだ接続せず、`appliedToExecution:false`を返す。[証拠台帳](negi-teams-readiness.md)と[実装状況](negi-teams-implementation-status.md)に現在の検証範囲を記す。

CR-03実装追記: 匿名化account照合に続き、immutable Task bindingとV2 configのstrict parser、現在の署名済み設定からのrole解決を追加した。これは固定版の形式と新規選択の基盤であり、V2 Taskの確定・実行は未接続。旧実行経路は新形式を拒否する。[Task固定版の実装境界](negi-teams-task-model-binding.md)に参加者ごとの残条件を記す。

CR-03参加者の追加: 同じscheduler/実行台帳にV2の固定版、worker枠、dispatch intent、要求/観測設定、証拠callbackを追加した。provider/model/account不一致を拒否し、未観測effortはnullで残す。本番の署名・runner・owner・復旧は未接続で、新writerはdefault hold。modelを替えても既存runの固定版と共有枠を変更しない。

CR-03 authority参加者の追加: 元の署名済みconfiguration history版・Vault原文再export・context/plan/catalog bytesを照合する`versionedTaskAuthority.ts`を追加した。設定上の安定project ID、immutable execution ID、Vault namespaceを分離し、設定変更後も元のprofile pinを認証する。実planner/call authorityを必須とし、表示記録や要求model/effortから観測を補わない。productionの通常Task作成・実行・復旧への接続は引き続き未完了である。

## 1. 役割・モデル・権限を分ける

| 概念 | 責任 | モデル変更で変わるか |
|---|---|---|
| LogicalRole | 統括、実装、調査、レビュー、型付き判定の仕事 | 役割の目的は保持 |
| ExecutionProfile | adapter/provider/model/effort等の登録済み実行設定 | 新しい版を登録して選べる |
| RoleBinding | 全体／project／Taskで、どのroleにどのprofile版を使うか | 利用者が新版を確定できる |
| TaskPermissionPolicy | 読取・編集範囲、tool、network、外部副作用、承認条件 | modelやrole bindingから独立。サーバが制約を強制 |
| Scheduler | 実行枠、依存、resource ownership、account側の制限 | model名に依存しない。同じaccountの枠を合算 |
| FinalizedRunBinding | runへ固定した要求設定・由来・署名 | runの確定後は変更しない。実応答は別receipt |

「高度なモデルだから書込み可」「安価なモデルだからread-only」とは判定しない。同じモデルを全役割に使うことも、統括だけ別のモデルに替えることもできる。レビューを別contextで行う条件や必須検証は、同じモデルを割り当てても保持する。

### 論理役割

| 安定したrole ID案 | 仕事 | 既存名との関係 |
|---|---|---|
| `coordinator` | 要件整理、計画、分解、再計画、成果の統合 | 旧Astra担当 |
| `implementer` | 許可された編集、デバッグ、統合、関連検証 | 旧Sol担当。限定編集もtask classで表す |
| `researcher` | 指定範囲の読取・調査・文書化 | 旧Luna調査担当 |
| `reviewer` | 要求・差分・検証からの独立確認 | リスクに応じて使用 |
| `assessor` | 型付き分類・評価 | Jevなどの限定判定器を利用可能 |

旧Astra/Sol/Lunaは既存データと説明の別名として保持する。新規契約や設定UIの固定モデル名にはしない。テスト実行・署名検証・承認・枠管理は通常コードの責任であり、roleを一つ作ってモデルへ委ねない。

## 2. 登録データと固定版

以下は全体の内部構造の案。CR-02で実装したregistry/保存APIの範囲を超える構造や実行への接続は、今後の設計を示す。

```text
ProviderAdapter
  adapterId / implementationVersion / supportedOperations
  enforcedSecurityCapabilities / lifecycleCapabilities

ExecutionProfileVersion (immutable)
  profileId / version / hash / adapterId / adapterVersion / providerId
  modelId / effort? / accountRef / contextOptions
  requiredInputModalities / capabilityEvidenceRef

RoleBindingRevision (immutable)
  bindingId / revision / scope / previousHash
  roleId -> profileVersionId + profileHash
  approvedBy / approvedAt / hash

FinalizedRunBinding (immutable after finalize)
  runId / roleId / taskClass / permissionPolicyHash
  profileVersionId / profileHash / adapterVersion / accountRef
  bindingRevision + hash / selectionSource / policyRevision?
  contractHash / contextPackHash / baselineSHA / plannerProvenance
  requestedSettings

AttemptDispatchRecord (immutable after persistence, before RPC)
  runId / attemptId / finalizedBindingHash / dispatchIntentId
  operation / expectedPriorStateHash / createdAt

ProviderObservation (append-only receipt)
  runId / attemptId / finalizedBindingHash / dispatchIntentId
  observedSettings / providerThreadId / responseHash / observedAt
```

`accountRef`は資格情報の参照だけを持ち、token・認証ファイルを契約やVaultへ複製しない。profileには権限付与の設定を入れない。必要能力の宣言は持てるが、実際の許可はTask契約とサーバ側policyで決める。

CR-02では、取得時のcatalog hashに加えて、選択モデルの入力/effort能力、adapterの強制能力、route/account同一性の証拠を安定digestとして固定する。観測時刻や別モデルの追加だけでは失効させず、選択モデル・実行能力・account証拠の変化では実行を保留する。CR-03の先行部分として、通常起動でbackend account IDを既存setup鍵により匿名化し、起動前後で照合する経路を追加した。ID欠損・読取不可のcatalogは`route-only`とし、resolverは実行を拒否する。元のIDやemailを保存しない。これは起動時metadataの照合で、Task実行へのaccount pinは未接続。[Task固定版の実装境界](negi-teams-task-model-binding.md)に伝播先と解禁gateを記す。未登録residentへのbindingも現在は拒否する。

Task確定時のbinding、送信前に保存するattempt/intent、送信後に得るthread ID・実設定・応答のreceiptを分ける。実応答の到着で署名済みbindingを書き換えず、同じbinding hashへ追記する。未知の応答や欠測を要求値で補完しない。同じrun内のattemptは元のprofile pinを参照し、モデル変更のために再解決しない。新attemptの作成は再実行許可を意味せず、元契約のretry条件と結果照合にも従う。

既存の署名付きproject configuration、immutable `executionId`、profile hash、承認履歴を拡張する。モデルregistryのために第二の承認DBや第二のschedulerを作らない。固定版の正規化・hash算出を一箇所に置き、設定UI、契約、runner、復旧で同じ形式を使う。

### 選択の優先順位

1. 利用者が確定した今回のTask override。
2. 対象projectの承認済みrole binding。
3. 利用者が設定した全体の既定role binding。

任意の自動最適化を有効にした場合だけ、上記が委ねた許可候補の集合からPolicyが選ぶ。明示overrideを上書きしない。自動最適化は無効でも全ての日常操作が使える。モデル自身の提案は設定変更の承認にはならない。

選択をTask確定時に解決・署名し、dispatch intentを永続化してからproviderへ送る。確定済みqueueも固定版のまま開始する。新しい既定値を適用したいqueueは、旧runをterminal取消として保持し、新しいrun ID＋署名済みcontract/configを作成・確定する。同じrun内の新attemptでモデルを差し替えない。

## 3. 新モデルを追加する流れ

1. adapterのcatalogから、利用できるmodel ID・effort・入力形式を取得する。catalogにない手入力は未検証として登録保留にする。
2. adapter/provider/accountとversionに結び付けて能力を保存する。model IDの文字列や世代名から機能を推測しない。
3. role/task classが必要とする入力・実行・権限強制能力を照合する。
4. profileの新版を登録し、設定画面で役割へ割り当てる。
5. 必要な互換スモークを範囲・費用を決めて実施し、次のTaskまたは明示した次会話から使用する。

既存adapter内の対応モデル追加は、model名のソース編集や再ビルドなしで選べることを目標にする。新しいproviderや新しいツール方式にはadapter実装と互換検証が必要。provider名を設定に追加しただけでは対応扱いにしない。

effortはadapterが返す対応値だけを表示する。effort非対応のモデルも許容し、その場合のprovider既定値の扱いを明示する。不明なeffortを勝手に`medium`などへ変換しない。modelの廃止・アクセス不可・catalogの不足では保留し、別modelや有料経路へ黙ってfallbackしない。

### 能力を二種類に分ける

- **モデルの能力**: 入力形式、対応effort、context制約、構造化応答等。
- **実行経路の能力**: workspace/read-only、tool許可リスト、network、承認仲介、隠れた子起動の制御、停止、thread読取/resume、実設定の照合等。

モデル能力だけで、調査のread-onlyや外部toolの隔離を保証しない。adapterが必要な強制境界を持たないrole/task classは割当不可とし、理由を表示する。軽量な判定器は型付き判定の能力だけで使えるが、編集担当の代わりにはしない。

dispatch前にcatalogと固定profileを照合し、thread/turn開始後にprovider route・model・effort・cwd・policyを確認する。実際の設定が要求と異なる場合は、送信済みかどうかを区別して保留し、同じ入力を再送しない。返却値を確認できないadapterは、その制約を持つ別の能力区分として受入を判断する。

## 4. 切替・復帰の挙動

| 状態 | 変更の扱い |
|---|---|
| 未確定のTask案 | 新bindingを再解決し、影響を表示して確定する |
| 確定済み・queue待ち | 保存済みprofileを保持。変更するなら旧runをterminal取消で保持→新run IDと署名済み契約/configとして確定 |
| 実行中のTask/turn | 変更しない。停止して別設定でやり直す時も、終了・結果・基準状態を照合し、新run IDと署名済み契約/configを作る |
| idleの常駐統括 | 次会話への明示切替で適用。新threadとsettings hashを記録 |
| 応答中・承認待ち・結果不明の統括 | その場で切り替えない。停止／結果照合／未解決操作の整理を先に行う |
| profileのrollback | 将来の新規実行が旧profile版を選ぶ。過去・進行中の実行記録は書き換えない |

常駐統括のprofile bindingと、Task契約内の計画担当profileを別に持つ。複数projectが同じresident統括を共有する構成では、projectの設定変更で共有統括を無断変更しない。必要なら別resident sessionを作り、全体枠で計上する。全projectへ同じmodelを強制する制約は解くが、初期実装で複数統括の同時常駐を必須にはしない。

統括の切替は、現行の会話保存・照合・rotationを拡張する。providerが異なる場合や設定互換がない場合は新threadを使う。過去の会話は保持し、必要な要約・仕様・成果の参照を出典付きContext Packとして渡す。元providerのsessionがそのまま続いているように偽装しない。履歴の入力を一括再生しない。

会話切替のintent、旧thread、新profile、settings hashを先に保存し、新threadの設定・idle・永続化を確認してから表示を切り替える。ACK喪失、停止不明、部分保存で自動作成・自動再送しない。model変更のためにunknown記録や古いownerを捨てて回避しない。

## 5. 権限・枠・由来の設計

Taskの実行可否は、server-ownedなtask class、permission policy、execution phase、契約範囲、基準SHA、resource ownership、承認状態から決める。`role === "sol"`やmodel IDからwrite権限を決める分岐を一般化する。

schedulerはplanner/worker枠、accountの共有pool、依存、checkout、一writer、停止・結果不明を管理する。profileが変わっても枠を迂回できない。account別名を二つ登録して同じ実accountの枠を二重に得ることがないよう、管理者が実行poolを対応付ける。catalogをschedulerに持たせず、必要な固定binding/config digestを保持する。

plannerの由来はmodel/effort文字列だけの一致から、署名済みprofile版/hash、resident session、conversation settings hash、対象契約への束縛へ移す。新しいモデルでも権限の由来を再現できることを条件にする。

既存`integration_resolution`の元成果・条件・固定検証の照合、native→review guard、unknownの保留、read-only調査のコードによる開始保留を保持する。モデルの変更や旧roleの別名対応でこれらを回避できる経路を作らない。

## 6. 設定UI

Material 3 Expressiveの「モデルと担当」画面を追加する。通常画面では担当、モデル、推論強度、対応可否、適用範囲を表示する。署名やhash等の詳細は必要時に開けるようにする。

- **PC**: 役割の一覧と選択した役割の詳細。全体既定とproject overrideを区別する。
- **スマホ**: 役割一覧→一件の編集→変更内容の確認。長い設定表を横スクロールさせない。
- 選択候補は実catalog由来。非対応の入力/tool/実行方式は選べない理由を表示する。
- 確定前に「どのprojectの、次の何に適用されるか」を表示する。現在の実行とqueueは固定版を保持すると示す。
- profile比較、以前の版への復帰、Task単位のoverrideを用意する。毎回のモデル選択を必須にしない。
- 新providerへのデータ送信や権限変更が伴う場合は、その対象と変更を別に示す。単なるmodel変更で権限を増やさない。

旧モデル名を残した設定ファイルの手編集を、通常の切替方法にはしない。UIとサーバAPIは同じ正規化・検証・署名手順を使う。

## 7. 現行コードからの移行地図

2026-10-09の限定した読み取り調査による。以下の一般化は未実装。

| 現行の箇所 | 流用するもの | 変更する結合 |
|---|---|---|
| `orchestration/projectConfiguration.ts` | hash chain、人間の署名、immutable execution ID、active/inactive履歴 | 全projectで同一Astra/executableという条件→residentとproject bindingを分離 |
| `orchestration/vaultRunConfig.ts` | 厳格な入力検査と旧固定版 | 必須`astra`と排他的`sol/luna`→profile/binding参照。taskModeと権限を別に検証 |
| `orchestration/taskAuthoring.ts` / `approvedTaskPlan.ts` / `taskDispatchTools.ts` | canonical config、snapshot/worktree intent、署名、planner provenance | model/effort文字列の権威判定→profile版/hash＋conversation設定への束縛 |
| `orchestration/taskProfileSelection.ts` / Phase 7 policy | provider前のcatalog照合とdefault/selected固定、next-run-only | Luna/research・同一modelのeffort比較という限定をcore registryから分離。実験policyは任意の別authority |
| `orchestration/projectSetup.ts` / `projectSetupPage.ts` | 人間が確定するsetup、保存済み設定 | Codex＋Astra/Sol・固定effortの入力→catalogとrole binding |
| `orchestration/singleTaskRunner.ts` / `scheduler.ts` | claim・枠・依存・ownership | Solのみwrite等のrole依存→task class/permission/phase |
| `orchestration/vaultTaskExecution.ts` | App Server lifecycle、固定設定、応答照合 | Codex/OpenAI/ChatGPTの固定生成→まず同じ経路のadapterへ包む |
| `master/appServerClient.ts` | model/effort/modalities catalog、返却identityの照合 | catalogにadapter/provider/account/versionを追加 |
| `master/brain.ts` / `codexAppServerBrain.ts` / `master/index.ts` / `server/index.ts` | brain境界、Codex常駐の固定設定、通常起動の接続 | modelのみの共通optionとCodex特別注入→versioned profileと明示rotation |

表の`orchestration/`と`master/`は`src/server/`配下、`server/index.ts`は`src/server/index.ts`を示す。現在のTask providerはCodex/OpenAI/ChatGPT経路に固定されている。他backend IDの列挙を、新Task経路での実行対応という証拠にはしない。

### 保存互換を壊さない移行

以下のV1/V2はrun config/profile schemaの設計上の呼称であり、既存のTask draft v2やstorageの版とは別の名前空間。実装では固有schema IDとversionを持たせる。

1. V1署名configを変更せず読み取り、内部のlegacy profileへ正規化する。過去run・receipt・contractを再署名しない。
2. 新V2 schemaと全reader/writerの対応gateを用意する。旧parserが未知fieldを落としても、V2を旧`astra/sol/luna`設定として解釈できない形式にする。V2には旧parserの必須roleキーを併記しない。
3. 人間に移行対象・binding・影響を示し、新版の設定として確定する。バックアップを保存し、原本を上書きして失わない。
4. 新規runだけV2で書く。CLI、HTTP、通常起動、worker、再起動、復旧の全参加者がversion gateを通る。旧writerは拒否する。
5. V1の進行中／確定済みrunは既存fenceとpinのまま扱う。読めない旧データは保留し、架空の新規会話やprofileで埋めない。

CR-02はschema・registry・読取・旧版拒否を先行し、新形式のTask実行を有効化しない。最初のV2 run書込みは、CR-03で全Task参加者のversion gateと署名・復旧の伝播が揃った対応経路だけに解禁する。未対応経路は開始を保留する。統括のV2 profileはCR-04のlifecycle gateも満たしてから使用する。CR-08は保存領域全体のbulk migration、storage版の参加条件、backup/restoreを扱い、Task実行のgateをそこまで先送りしない。

既存Claude/Geminiの手動経路も保持する。新しい共通adapterへ移すのは、能力と保存互換を個別に受入した後。Codexのグローバル設定、認証、MCP設定をモデル切替のために書き換えない。

## 8. 実装順と必要な検証

実装順はCR-02 registry/schema/catalog→CR-03 Task署名・権限・scheduler→CR-04 resident切替とUI。まずCodex adapter一つで成立させ、その後に追加providerを個別対応する。Phase 7の任意最適化は、この一般的な割当基盤の上へ最後につなぐ。

必須ケースは以下。設定構造を写しただけのテストを増やさず、誤送信・権限変化・互換解釈の境界を確認する。

- 役割Aのprofile変更が役割Bへ漏れない。同じmodelを全役割に選べる。
- 新しい対応modelをregistryへ追加してもソース編集が不要。非対応effort／画像入力／tool隔離では開始前に拒否。
- role/profile変更でwrite、network、外部副作用、孫起動、scheduler枠が増えない。
- requestedとobservedのmodel/provider/effort不一致、catalog欠損、退役modelで無断fallbackしない。
- 設定変更・rollbackが進行中／確定済みqueue／再起動runのpinを変えない。
- V2を旧parserが拒否し、混在writerを防ぐ。V1原本・署名・receiptのhashを保持。
- 統括のrotation中のACK喪失・保存失敗・遅延eventで、旧会話を失わず入力を再送しない。
- project別bindingと共有residentを取り違えず、別account/providerへ無断送信しない。
- PC/スマホから設定→Task→成果→旧版復帰を通す。キーボードとfocusを確認する。

現行catalog取得や署名境界のfixture確認と、実providerでの設定・継続・復旧確認、利用者がUIを操作した受入は別々に記録する。この設計で、将来のモデル更新を役割表の設定変更として扱い、実行中の仕事と安全境界を保持する。

### CR-03参加者の接続状況（2026-10-09）

V2 code Task用のlazy runner、owner、server署名receipt、固定検証からschedulerの終了連携を追加した。保存済みprofileの任意model/effortを使い、要求と実効値を照合する。元configuration/契約/計画由来の署名確認は必須の別authorityで、本番authoring/service・復旧・設定UIは未接続。モデル変更でserver-owned policyを変えず、未知policyを拒否する。初期policyのnative tool/MCP隔離と個別pathの事前強制は保証しておらず、固定検証・実provider・本番接続の残gateを[実装境界](negi-teams-task-model-binding.md)に記す。production writerは引き続き無効。

## 9. 切替機能を完成させるための具体設計（2026-10-10）

この節は[常用化計画のR3](negi-teams-codex-replacement-plan.md#0-現在から常用開始までの実行計画)へ渡す実装案。registryには5論理役割、profileの不変版、全体/project割当、catalog能力照合がある。Task固定版は現在code作業のcoordinator/implementerを扱う。resident割当、全役割の実dispatch、設定UI、通常起動での新割当の実適用を完成済みとは扱わない。

### 利用者が後で変更できるもの

| 変更対象 | 操作 | 適用先 |
|---|---|---|
| 担当ごとのモデル | 統括・実装・調査・レビュー・判定から選び、登録済みprofileを割り当てる | 全体既定、projectごとの設定、確定前のTask例外 |
| 実行設定 | 対応model/effort・入力能力・provider/accountの参照から新profile版を作る | 次に確定するTask。既存profile版は保持 |
| 作業別の構成 | 小仕事は一担当、必要時に調査/レビュー/並列を使う承認済みの作業テンプレートを選ぶ | 次の作業計画。必須検証・権限・独立確認条件は別に維持 |
| 設定の復帰 | 以前のprofile/割当を比較し、新しい設定版として選び直す | 将来の実行。過去の実行履歴は元の設定で読む |
| 常駐統括 | idle時に変更内容と引継ぎを確認し、次会話へ明示切替 | 新threadと出典付きContext Pack。元会話を保持 |

作業テンプレートは既存Task classと実行phaseから段階的に整備する将来設計で、今のregistry schemaへ未知fieldを足して読み替えない。テンプレートや自動選択Policyを変える場合も、元要求・必須確認・権限を緩めない。毎回全担当を起動する構成にはしない。

### 解決と実行の境界

```text
役割の目的・作業テンプレート
          ↓
Task例外 → project割当 → 全体既定
          ↓
不変profile版 (provider / adapter / model / effort / account参照)
          ↓ catalogと必要能力を照合
新Taskの固定版 → 保存済みintent → adapter → 実設定のreceipt

Task権限・必須検証・実行枠は別に検査し、各実行へ強制する
```

- 優先順位はTask例外→project→全体既定。常駐統括は専用resident bindingを使い、project変更から共有会話を変更しない。
- model IDで役割・編集許可・worker枠を決める分岐をcoreへ追加しない。旧Astra/Sol/Luna名はlegacyの読取・表示互換に限定する。
- 同じモデルを全役割へ割り当てられる。独立レビューが必要な作業では、同じモデルでも別contextと必要な読取制約で確認する。
- dispatchには確定済みprofile版を渡す。設定変更・再起動・復旧で現在の既定モデルを再解決しない。
- 対応する新モデルはcatalog更新→能力確認→profile登録→割当確認で導入する。未知model/effort、画像非対応、必要なtool隔離不足は理由付きで保留する。
- 廃止・利用制限・実設定不一致では黙って別モデルへ移らない。利用者が変更を選ぶ場合は新規実行として記録し、送信済みの同じ要求を再送しない。
- 新providerにはadapter追加が必要。modelを登録しただけで停止・復旧・tool制約・保存互換に対応したことにしない。資格情報は参照先で管理し、Task/Vault/会話へ複製しない。

### M3設定画面とAPIの順序

1. trusted catalogを再取得し、現設定と候補の能力・アクセス可否を表示する。更新だけでは割当を変更しない。
2. 役割、model、effort、scopeを編集する。PCは一覧＋詳細、スマホは役割選択→一件編集→確認にする。
3. 現設定版を添えたpreviewで、変更前後・次の適用対象・対応不可の理由を返す。別タブで設定が変われば再確認し、更新を上書きしない。
4. 認証済み利用者の明示保存をrequest IDで署名付き設定版へ結ぶ。ACK喪失時は同じID/内容を照合し、二度目の変更を作らない。
5. 新Task確定時に元設定版とcatalogを再照合してpinする。resident切替は別操作とし、旧thread/新profile/新thread/settings/Context Packの由来を記録する。
6. 画面では「保存済み」「次Taskへ適用」「実行設定確認済み」「保留」を区別する。保存成功だけを実適用成功と表示しない。

最初は利用者の明示割当とpreset選択を実装する。将来の品質/費用による自動routingは任意Policyとして追加し、その版・選択理由・適用範囲をTaskへ固定する。最新モデルへの無断更新や自動有料fallbackは既定動作にしない。

### 切替機能の受入条件

- 実catalogの対応モデルを、ソース編集なしで追加・割当・実行できる。
- 統括だけの変更、projectだけの変更、Task例外、同モデル全役割、以前の設定への復帰を、PC/スマホの画面から通せる。
- 切替前の承認済み/queued/running Taskは旧profile、切替後の新Taskは選んだ新profileを使い、再起動後も照合できる。
- 設定保存と実dispatchの競合、別タブ更新、thread作成ACK喪失、catalog/account変化を試験し、二重送信・履歴消失・無断切替を防ぐ。
- requested/observedのmodel/provider/accountと、観測可能なeffortを実providerで照合する。未観測は未確認のまま記録し、要求値から補完しない。
- 全役割の割当可能性は、それぞれ必要なadapter能力と実dispatchが確認できた範囲で表示する。登録できることだけを「実行対応」としない。

本節の更新は設計のみ。現在のproduction writer解禁・新モデルの実試験・利用者受入を追加した記録ではない。

## 10. モデル名を固定しない作業構成と完成判定

「どのモデルに何を任せるか」は、利用者が変更する割当と作業構成で決める。モデル名や価格帯から担当・権限・検証を決める条件をcoreへ追加しない。日々の新モデルを採用する際も、必要能力を満たす登録profileへ割当を変更する。

### 設定するものを分ける

| 設定 | 決める内容 | 変更時の扱い |
|---|---|---|
| 実行profile | provider/adapter、account参照、model、対応effort、入力/出力能力 | 新版を保存。既存版と資格情報の参照先を保持 |
| 役割割当 | 統括・実装・調査・レビュー・判定へ使うprofile版 | 全体既定→project→今回のTaskの順で上書きし、確定時に解決 |
| 作業テンプレート | 必要な担当、担当ごとの目的と引継ぎ、任意の並列、利用者が選ぶprofile例外 | 次の作業へ適用。実行中の構成は変更しない |
| 権限・品質条件 | 編集対象、tool/network、必須検証、独立確認、外部副作用の承認 | 契約とサーバpolicyで別に強制。テンプレート/profile変更だけでは緩めない |
| 任意の選択Policy | 利用者が任せた候補集合での選択、理由、費用条件 | 無効化可能。明示割当を上書きせず、選択版をTaskへ残す |

小さな修正は主担当だけで完結できる構成を用意し、調査や独立レビューが必要な時に担当を追加する。必須の独立確認がある仕事ではその条件を保持する。全役割に同じモデルを選んでも、context・作業場所・権限と共有実行枠は役割と実行単位で管理する。

作業テンプレートは今後のversioned schemaとして契約作成に接続する。現行registryへ未定義fieldを足して保存しただけでは実行対応としない。最初はcodeの統括/実装で通常一巡を確認し、調査・レビュー・判定を必要能力と実dispatchが成立した経路から追加する。

現在のV2 runnerは`codex-app-server`/`openai`を検査し、Codex App Server clientへ接続する。registryに別providerのprofileを保存できることと、runnerで実行できることは別である。まず現行の接続を共通adapter境界へ包み、catalog・固定版・dispatch・観測・停止・復旧を同じadapter/versionへ結び付ける。その後に追加providerを個別に実装・受入する。

effort非対応のモデルにも拡張できるよう、必要能力は担当の目的から判定する。現行planner provenanceはcoordinatorの非null effortを要求するため、この経路の対応は未完了。対応時はparser・署名・dispatch・観測・履歴再読を同じschemaで変更し、非対応/指定なし/未観測を区別する。架空のeffortを補わず、旧版を新しい意味で再解釈しない。対応前の画面ではその役割に割当できない理由を示す。

### 実装の責任と順序

1. **通常起動の接続（R2）:** 固定版の元authorityを各参加者へ渡し、実行まで同じprofile hashを保持する。
2. **明示した割当（R3a）:** 共通resolverでTask例外→project→全体既定を解決し、M3設定UIとAPIを接続する。設定履歴・復帰も同じ形式を使う。
3. **統括と作業構成（R3b/R4）:** residentは専用bindingで切替し、旧会話を出典付きで引き継ぐ。テンプレートは担当の目的と依存を契約へ渡す。
4. **追加adapter（R5/M7）:** 共通catalog・停止・照合・保存・権限の能力を個別に確認する。対応済みproviderの新modelは設定で追加し、新providerの接続方式にはadapter実装が必要となる。
5. **任意の自動選択（M7）:** 明示設定が常用できた後に、実測した品質/時間/費用に基づくPolicyを追加する。固定モデルの推奨表をcoreの実行規則にしない。

### 切替の判定表

| 確認する場面 | 合格条件 |
|---|---|
| 同じproviderに新modelが追加された | catalog更新→能力確認→profile登録→割当→新Taskの実設定確認が、model名のソース変更なしで通る |
| 新modelがeffortを提供しない | 対応するschema/adapterで指定なしを扱い、planner由来と実観測を捏造せず照合する。未対応経路は割当を保留する |
| projectの実装担当だけ変更した | 対象projectの新Taskだけ変更し、他projectと常駐統括・確定済みqueue/running Taskは元設定を保持する |
| 今回のTaskだけ例外を選んだ | 確定画面に選択元を表示し、実行/再起動/成果レビューが同じ固定版を参照する |
| 全担当を同modelへ割り当てた | 必要能力を満たす担当だけ実行でき、独立確認・編集制約・共有枠は保持される |
| 以前の設定へ戻した | 復帰を新しい割当版として保存し、将来の実行だけに適用。過去の成果と実観測は書き換えない |
| model廃止、アクセス不能、設定不一致になった | 保留理由と対象を表示し、無断fallbackや同じ入力の再送をしない。送信済み/不明は元の照合を先に行う |
| 切替時に通信断/再起動が起きた | 同じrequest IDと保存済みintentを照合し、二重設定・二重thread・二重turnを作らない |

この表は実装と試験へ渡す設計上の判定条件。切替先モデルの品質同等性や、現在の全役割/全provider対応を保証する記録ではない。実際の選択肢には対応可否と未確認の能力を表示する。

## 11. providerを交換するための実行境界

### 現在の実装との差

registryの5論理役割とcatalogで照合したmodel IDを保存できることと、全役割・全providerの実行対応は分ける。現在のTask固定版はcodeのcoordinator/implementerが対象で、V2 runnerはCodex App Server/OpenAIに接続する。現行catalogの型もCodexの能力情報を参照する。これらを他provider対応済みとは表示せず、通常起動接続、設定UI、resident切替、追加担当の実dispatchを工程別に完成させる。

- Task例外のresolverは存在する。R2/R3では認証済みの確定操作からそのpinを元のplanner由来と照合し、queue前に一つの不変bindingへ保存する。選んだ統括と実際に計画した統括が違う場合は、固定版を書き換えて通さず明示切替後の計画へ進む。
- residentの型はあるが、現在のregistry/configuration publicationはresident割当を拒否する。既存の`chatNew`による会話rotationをモデル変更済みとは扱わない。CR-04に専用の認証済みauthorityとlease/epochを追加し、同時切替・古い要求・新turn開始の競合を検査する。
- 実行枠はscheduler/admissionの責任とし、profile能力の照合を枠の取得へ読み替えない。provider/accountの制限を追加する時も、共有枠の判定と証拠を独立に保持する。

### 共通の実行契約

以下は追加するadapter境界の設計案。既存schemaへ未知fieldを追加して旧readerに解釈させる方式は使わない。

| 境界 | 共通部分の責任 | adapter固有部分の責任 |
|---|---|---|
| catalog・能力 | provider/adapter版/account参照、model ID、入力形式、対応設定、能力の証拠を正規化する | providerから取得し、未確認と非対応を区別する。effortを提供しないモデルも表せる |
| 確定とdispatch | 元の契約・設定・権限・profile版を固定し、attempt/intentを保存してから一度だけ送信する | 固定profileを実requestへ変換する。通常実行時に現在の既定値で再選択しない |
| 観測・成果 | requested/observedを分離し、元のrun/binding/attempt/intentへ記録する | 実際に返却されたmodel/provider/account・設定・thread/turn・成果参照を返す。観測できない項目は未確認で残す |
| 停止・再接続・結果不明 | 元の実行と保存状態を照合し、再送可能性を判断する | interrupt、終了証明、read-only inspection、resumeの対応可否を明示する。単なる通信切断を終了扱いにしない |
| toolと副作用 | Taskごとの編集/tool/network範囲、承認、共有枠を強制する | 強制可能な範囲を証明する。モデルへ禁止文を渡しただけで隔離対応としない |
| 保存と版互換 | 過去のprofile・receiptを元の版で読み、未対応版の操作を保留する | 固定されたadapter版で既存実行を照合できるreaderを用意する。更新だけで旧runを書き換えない |

adapterには入力と結果のversioned schemaを設ける。model固有設定はそのadapterが検証する型付き設定へ隔離し、coreはrole・model名を使った個別分岐を追加しない。資格情報は既存の接続先で管理し、profile/Taskへ保存するのは参照だけとする。

### 利用者が変更する順序

1. **同じproviderの新モデル:** catalog更新→能力照合→profile新版を登録→全体/project/今回のTaskへ割当→新Taskで実設定を確認する。対応済みadapterの範囲ではmodel名のソース変更を不要にする。
2. **担当構成:** 作業テンプレートで目的、必要な担当、引継ぎ、任意の並列を選び、各担当のprofileを独立に割り当てる。model変更だけで必須検証・独立確認・権限を緩めない。
3. **常駐統括:** idle時に次会話のprofileと引継ぎを明示し、旧会話を保持する。新threadの作成・実設定の確認と、Taskの割当変更を別の操作として扱う。
4. **別provider:** 接続adapterを実装・検証してから選択肢に出す。対応するcatalog、停止/照合、権限強制、保存互換を確認する。profileの登録成功だけでは実行を解禁しない。

設定画面の選択優先順位は **今回のTask → project → 全体既定**。新しい割当は次に確定するTaskへ適用し、承認済み/queued/running Taskは元profileを保持する。進行中のモデルを変更したい場合は、元実行の停止・結果照合を先に行い、残りの作業を新しい固定Taskとして確定する。結果不明の同じ要求を別モデルへ自動再送しない。

### R3と追加adapterの受入証拠

- R3aは対応済みadapterの二つの実profileで、新旧Taskの要求設定・署名済み固定版・実dispatch・再起動後の表示を確認する。保存APIの成功と実適用の成功を別に記録する。
- R3bは統括・実装・調査・レビュー・判定の各選択可能な役割、常駐統括、一担当/複数担当の各公開テンプレートについて、実dispatch・出典付き引継ぎ・停止/復帰を確認する。初期の公開テンプレートは単一writerと逐次/読取担当とし、並列writerはR5の枠・worktree・競合境界の受入後に公開する。R3全体はR3a/b両方の受入後に閉じる。最初の統括/実装だけの試用を、全担当の自由切替の完成へ換算しない。未対応の役割/テンプレート/providerは実行選択肢に出さない。
- Task例外、projectだけの変更、全体変更、同モデルの複数担当、旧設定への復帰を確認する。変更対象以外のTask/会話と、Task権限・必須検証・共有枠を保持する。
- 設定の同時更新、catalog/account変化、モデル廃止、実設定不一致、保存/thread作成のACK喪失では、保留理由と照合先を表示し、二重設定・二重実行を防ぐ。
- 追加adapterは共通契約の隔離試験に加え、実providerでの1件の開始・成果・停止/照合を確認する。利用者が選んだ役割に必要な能力を満たした経路だけを実行対応として表示する。
- 共通adapterのversioned interfaceとcatalog正規化を実装し、通常起動の参加者・writer解禁まで確認する。追加adapterではtimeout、ACK喪失、結果不明、接続先変更、account/provider不一致と二重送信拒否も隔離試験で確認する。
- effortを提供しないmodelは、Task・統括・常駐の設定解決と実request、実観測、保存、再起動後再読を通す。指定なしと観測不能を分け、非null effortを要求する旧経路へ流さない。実catalogに対象がない場合は実provider確認を未確認で残し、対応済み表示を保留する。
- モデルの品質・時間・費用は代表作業で測る。自動選択Policyは後から追加できるが、無効でも手動割当だけで日常作業を完結できる。

第11節は設計のみ。新adapter・モデル割当UI・通常起動のV2解禁・新しい実provider試験を追加した記録ではない。

## 12. 日々のモデル更新を設定操作で扱う

### 利用者が行う操作

1. 接続先のcatalogを更新し、利用可能なmodelと対応能力を確認する。新しいmodelが見つかった時も、現在の割当は保持する。
2. modelと対応設定を選び、新しい実行profile版を保存する。推論設定を提供しないmodelや、未対応の入力・tool・停止機能は、adapterの対応状況を表示する。未知能力を対応済みとして登録しない。
3. 統括・実装・調査・レビュー・判定のどの担当に使うかを選ぶ。作業テンプレートで担当の目的、引継ぎ、追加担当の有無も選べる。同じprofileを複数担当へ割り当てられる。
4. 全体既定・project・今回のTaskの変更対象と、次の実行で選ばれる設定を確認する。保存後は新Taskで要求した設定と実観測を確認する。設定保存と実行確認は別の表示にする。
5. 合わない場合は以前のprofileと割当を選び直す。元のTask・会話・成果・受入履歴は元の固定版で読む。

設定画面は「接続先とモデル」「担当への割当」「作業の構成」「変更履歴」を往復できるMaterial 3 Expressiveの導線とする。接続先の資格情報は既存の安全な保存先を使い、profile・履歴・Taskには参照だけを保存する。

### モデル変更でコード修正を必要とする境界

| 変更 | 設定で扱う範囲 | 実装と検証が必要な範囲 |
|---|---|---|
| 同じproviderの新model | 対応済みadapterが扱えるmodel ID、対応設定、担当割当 | adapterが表せない新設定・入力・実行能力の追加 |
| 担当を変更・追加 | 対応済み論理役割の目的・profile・引継ぎを作業テンプレートで選ぶ | 新しい実行方式や権限を要求する担当の追加 |
| 別providerへ変更 | 対応済みadapterと検証済み接続先への割当 | 新adapter、catalog正規化、実観測、停止/照合、tool強制、保存互換 |
| 実行中の変更 | 元実行の停止・結果照合後、残りの作業を新しい固定Taskへ引き継ぐ | 不明な元実行を再送する自動fallbackは設けない |

手動のモデル選択と担当割当だけで常用できることをR3の終了条件にする。R3aのprofile変更に加え、R3bの担当構成・常駐統括・引継ぎの実操作まで受入する。M3設定画面はPC/スマホ、1440/320/375px、明暗、focus/ラベル/reduced motion、保存失敗・ACK喪失・再読込を確認する。自動選択を後で追加する場合も、利用者の明示選択、固定済みTask、権限、共有枠を保持する。品質・時間・費用の比較は代表作業の記録で判断し、新モデルの公開だけを切替の理由にしない。

第12節は設定UI・adapter受入へ渡す設計である。現行のTask固定版が全5役割・全providerを実行できることを示さない。

## 13. 実装へ渡す設定境界

日々のモデル更新と担当割当を、既存の署名付きconfiguration registryの新版として扱う。設定画面・Task確定・resident切替・停止/復旧が同じresolverと固定版を参照する。別のrouting用DBや第二のschedulerは作らない。

| 層 | 変更する内容 | 変更の扱い |
|---|---|---|
| 実行profile | provider/adapter/account参照、model ID、対応設定・入力能力 | immutableな新版を登録する。対応済みadapter内のmodel ID追加ではソース編集・再buildを不要にする |
| 担当への割当 | 統括・実装・調査・レビュー・判定→profile版 | 全体/project/今回のTaskの設定として変更する。同じprofileを全担当に選べる |
| 作業テンプレート | 必要な担当、目的、依存、引継ぎ | 対応済みの役割と実行方式から選ぶ。モデル名を分岐条件へ埋め込まない |
| Taskの実行契約 | 対象、権限、必須検証、profileと割当の固定版 | 確定時に保存し、設定変更で上書きしない。実行中の変更は停止/照合後の新Taskへの引継ぎとして扱う |
| adapter | catalog、実行、観測、tool強制、停止/再接続、保存互換 | 共通のversioned interfaceを実装する。新providerや新しい実行能力は個別の実装・試験が必要 |

### 設定UIの適用表示

- 保存前: 変更するproject/担当、次に選ばれるprofile、既存Taskへの影響、未対応能力を示す。
- 保存後: 設定の保存成功と、新Task/統括への実適用を別の状態で示す。実適用未確認を成功にしない。
- 実行後: 要求した設定と実観測、適用先Task/会話を確認できる。観測不能な設定は未確認とする。
- 復帰: 以前のprofile/割当を新しい設定版として選び、今後の作業へ適用する。過去の成果・履歴を保持する。

最初の通常利用は、現行の対応済みadapterで統括/実装の一件を通す。その後はR3aの手動割当とR4aの自然文の部分修正を優先し、R3bの選択可能な担当構成を完成する。初期構成は単一writerと逐次/読取担当で確認し、並列writer構成はR5後に公開する。追加providerや自動選択の完成をこの一件の前提にせず、共通interfaceと能力照合は最初の接続から守る。

### 現行コードから変更する箇所

| 対象 | 現行の制約 | R3で渡す変更 |
|---|---|---|
| `taskModelBinding.ts` / authoring / runner | registryは5役割を保存できるが、Taskの固定版と実行は統括/実装の2役割 | 新しいschema版のrole mapと作業テンプレートを使い、各役割の目的・必要能力・引継ぎ・実行方式をprofileから分離する。公開する役割ごとに実dispatchを確認する |
| `projectSetup.ts` / `vaultRunConfig.ts` / `taskProfileSelection.ts` | 旧setup・run configにはAstra/Sol/Luna名の必須条件が残る | 新規設定はmodel registryから選ぶ導線に移す。旧config・署名bytesは旧readerで保持し、旧モデル名を新しい担当の必須条件へ持ち越さない |
| startup / planner provenance / brain / receipt | 現行の通常起動と統括は非null effortを要求する | 推論設定を提供しないモデルもversioned adapterの型で表し、指定なし・非対応・観測不能を区別する。Task/常駐統括/再起動まで伝播し、架空の推論設定を補わない |
| `versionedTaskStartup.ts` / resident authority | active projectに同じ統括profileを要求し、resident割当の公開を拒否する | 専用の切替intentと会話引継ぎを追加し、project変更で共有統括を勝手に変えない。新threadの確認後に表示を切り替え、応答喪失は元intentを照合する |
| provider catalog / app server client / runner | 実行はCodex App Server/OpenAIへ固定され、modelの入力能力とhostの強制能力は別 | versioned adapter interfaceへ接続する。入力・設定の対応と、停止/照合・tool/権限強制の対応を別に検証し、登録成功だけで他providerを実行対応と表示しない |

変更は旧形式へfieldを足す方式にせず、新schemaの参加者をauthoring、runner、scheduler、Review、復旧まで揃えてから対応経路を公開する。既存の確定済み・実行中・結果不明のTaskを新resolverへ掛け直さない。統括のTask overrideが元の計画担当と異なる場合は、新しい統括の明示切替・再計画を行い、計画由来を書き換えて通さない。

第13節は実装方針である。現在の設定保存API、特定モデルの品質、全役割/全providerの実適用を確認した記録ではない。

## 14. 担当モデル画面と新Taskへの接続（2026-10-10）

本節は先行段階の実装・検証記録。Task個別指定の追加は第15節に記す。

今回の実装はcode作業の統括/実装、対応済み`codex-app-server/negi-codex-adapter.1/openai`、明示effortを対象とする。model IDやeffort候補はhostで観測したcatalogから取得し、特定モデルの名前・性能・価格で担当を固定しない。新provider・effortなしのplanner・追加役割・作業テンプレートは別のadapter/schema/dispatch受入が必要である。

- **保存:** `select_model`でprofile登録とbindingを一つのconfiguration版へ束縛する。既存の不変profileと元Taskは保持し、同じ能力証拠のprofileは再利用する。共通/projectの実装設定と共通統括設定を扱い、project統括は共通へ戻す操作に限定する。
- **表示:** 起動時に選んだ設定と現在の保存設定を区別する。再起動待ちは新Taskの開始を保留するが、現在版を照合した明示的な設定訂正は可能。起動時の選択をworker観測と表示しない。
- **復帰:** live catalogがなくても、署名付きregistryのverified account・対応adapter・必要能力を持つ既存profileへ戻せる。新profileのoffline作成は不可。実行前のlive照合は必須で、復帰保存だけで実行可能とは表示しない。
- **モデル消失:** verified accountを再照合したcatalogの読取observerを、要求モデルのadmission失敗より前へ置く。thread/turnを開始する権限は与えず、未対応モデルやaccountの違いは元のgateで拒否する。
- **統括会話:** 新規会話の前は旧bindingがあっても対応するcatalog候補を選べる。既存会話は署名済みmodel/effort/providerをpreviewとconfiguration writer内の保存直前で照合する。別モデルへの引継ぎ未対応の間は保存を拒否する。低水準binding、project復元、V1からの初回registry移行も同じ条件を使う。会話authorityが不明なら実装担当を含む設定変更を保留する。
- **通信断:** previewと別チェックを必要とし、保存後のACK喪失は状態GETへ戻る。同じPOSTを自動再送しない。履歴と保存済み版を見て、次の明示操作を決める。

会話記録にはaccountRefがないため、この統括制約だけでaccount同一性を証明しない。profile・startup・Taskのlive account照合は保持する。configuration64版/profile128件の既存上限と、長期履歴の移行はR6で扱う。

**R3a/bは未完了。** R3aにはTask個別指定の通常画面と二つの実profileで要求・固定版・worker実観測を一致させる受入が残る。R3bには既存統括の明示切替intent、出典付き会話引継ぎ、追加役割と作業構成の実dispatch、停止/復帰が残る。M3画面の1440/320/375px・明暗・通信断・保存訂正は合成HTTPで確認し、実スマホ・読上げ・全keyboard導線・利用者受入は未確認。通常設定のsource/現compiled試験全体は約398秒/410秒、復旧全体は約207秒で複数の起動/照合を含む。単一操作のlatencyや常用性能の合格には数えない。


## 15. 今回のTaskの実装担当と承認（2026-10-10）

R3aの個別指定を、認証付きMaterial 3 Expressiveの契約確認画面へ接続した。担当選択→契約確認→チェック→明示確定の順で扱い、狭い幅でも選択したmodel/effortを全文表示する。選び直し・再確認は以前のチェックを解除し、確定済み/承認保存途中/起動保留では選択を無効にする。

- **候補:** 元draftの署名付きconfiguration registryと保存catalogで検証できる実装profile版だけ。GETは契約・選択・provider turnを作らない。候補ID/version/hashだけでPOSTし、account・path・実行commandをUI入力にしない。新profileは設定画面で登録し、新しい設定版で新契約案を作成する。
- **範囲:** 今回の指定→project→共通の優先順位。元の統括と計画由来・proposal・source closure・base・configurationを保持し、最終implementerだけ元registry/catalogのTask pinに置き換える。計画作成時のroles/hash/receiptは上書きしない。統括個別変更は切替・再計画を必要とするR3b。
- **選択履歴:** 最初のexecution.jsonを保持し、選び直しは不変のexecution variantと連番selection chainへ追記する。同じ内容の確認は追加しない。旧形式はrevision 0として読む。128回の変更上限、gap・case alias・不一致は保留。承認前の末尾削除だけはそれ以前の選択に戻り得るため、次のpreviewで担当を必ず再確認する。異なる担当の旧previewは承認不可。
- **承認競合:** configuration writer→共通authoring writerを使う。選択公開時は承認未作成を照合し、承認公開直前は選択headと内容を再読する。preview取得後の別タブの変更はdigestかhead照合でproof公開前に拒否する。承認後の完全一致再要求は元proofで照合する。
- **保存と実行:** ACK喪失では手動GETで元登録を照合し、POSTを自動再送しない。契約登録はworker開始と分ける。要求pinの保存成功を実workerの観測成功と表示しない。

隔離source/compiledの実署名・契約・Git確認と合成HTTPのM3画面は通した。実providerは今回0。二つの実profileによるworker要求/観測一致、既存統括引継ぎ、追加役割・作業テンプレート、実スマホ・利用者受入は未完了。R3a/bとCodex代替の常用合格は完了にしない。[今回の証拠](negi-teams-implementation-status.md#2026-10-10-今回のtaskの実装担当選択と確定前の選び直し)を参照する。

## 16. 要求した設定と最後の実行観測（2026-10-10）

Task詳細のMaterial 3 Expressive画面に、固定契約の要求設定と、署名照合済み台帳の最新attemptが報告したprovider/model/effortを分けて表示する。profileの選択・保存・要求RPCから実観測を補わない。実行権限、start条件、共有枠、署名形式を変更する機能ではない。

| 表示状態 | 表示の意味 |
|---|---|
| 要求した設定 | 元Taskへ固定されたimplementer profile。現在の既定設定を使わない。effort nullは未指定 |
| 最後に観測した設定 | 照合済み最新attemptの報告値。provider/modelを表示し、effort nullは未観測として残す。成功・受入済みとは推定しない |
| 実行時の設定はまだ観測されていません | 最新attemptに観測がない。以前のattemptや要求設定で補わない |
| 実行時の設定を確認できません | 実行・scheduler・Review等の照合にerrorがある、または旧projectionに観測fieldがない。観測値は未確認とし、保存状態を更新する |

projectionにはaccount参照、証拠path、prompt、receipt refを含めない。旧Task画面はこのV2専用表示を隠す。モデル文字列はtextContentとして表示し、markupを実行しない。通常indexed起動と実Windows Jobの合成workerで二つのprofileを確認する試験を追加したが、初回は最初のTaskの終端観測で失敗し、二profile・再起動比較は未合格。実モデル・実スマホ・利用者受入・既存統括の別モデル引継ぎは別gateであり、R3a/bの常用合格を縮めない。[最新の証拠と制限](negi-teams-implementation-status.md#2026-10-10-実装担当の要求設定と実行観測の表示)を参照する。

## 17. 最初から設ける境界と受入操作（設計版15）

役割・作業テンプレート・実行profile・割当・権限を独立した版付き設定にする。統括とworkerは同じprofile解決とadapter契約を通り、coreへmodel名別の仕事や権限の分岐を追加しない。利用者が変更するのは設定であり、model更新のたびに担当コードを編集する運用を避ける。

### 実装へ渡す境界

| 層 | 固定する責任 | 設定から変更するもの |
|---|---|---|
| 役割 / 作業テンプレート | 入力・成果・依存・引継ぎを検証し、対応roleをdispatchする | 担当の目的、指示、構成、逐次/対応済み並列 |
| 実行profile / 割当 | Task→project→全体で解決し、確定時の版を保存する | provider、model ID、対応する設定、どの役割に使うか |
| 能力 / adapter | catalog、実request、event、成果、停止、結果照合、resumeを正規化する | catalogで確認できる対応modelとparameterの候補 |
| 権限 / 検証 | 編集・tool・network・承認・検証・共有枠を実行時に強制する | 利用者が認めた作業範囲と必須確認。model変更だけでは変えない |

推論設定は「非対応」「対応しているが指定なし」「指定済み」を設定側で区別する。実観測はさらに「未報告」を表せる。provider固有parameterはadapterの版付きschemaで検証し、UIはそのschemaから候補と条件を表示する。未対応parameterを黙って無視せず、存在しないeffortを補わない。未知能力は未確認として残す。

### 届ける順と終了条件

1. **共通契約:** 現在のCodex App Server接続を版付きadapterで包み、統括とworkerのcatalog/dispatch/観測/停止/照合を共通契約へ寄せる。旧Taskは元版で読む。
2. **次のTaskの変更:** 設定UI→profile保存→scope別解決→固定Task→実dispatchを接続する。完成後は新Taskの設定変更だけのためにhostを再起動しない。起動時hashへ固定されたadmission・draft作成・authoringを、版付きruntime generationへ接続する。実行中Taskと既存draftは元版を保持し、新draftだけが新しい設定世代を使う。
3. **統括の変更:** idle/停止と結果照合→出典付きhandoff→新会話の実設定確認を接続する。projectごとのresident bindingと会話を独立させ、別projectの統括を巻き込まず変更できるようにする。全体/projectの統括既定値を保存しただけでは既存residentを変更せず、handoff待ちを表示する。新draftのplanner出典は実際に計画したresidentのprofileへ固定する。同じmodelの会話rotationだけでこの工程を完了扱いにしない。
4. **担当構成の変更:** role catalogとtemplateをauthoring・Task形式・scheduler・runner・Review・復旧へ接続する。最初は一担当/逐次/読取担当を公開し、並列writerはR5後に公開する。
5. **追加provider:** 必要なproviderのadapterと認証接続を追加し、同じ受入契約を通す。対応済みadapter内の新model IDはcatalog/profile更新で追加できるようにする。

現行の再起動待ちは設定APIだけの制限ではない。[startup](../src/server/orchestration/versionedTaskStartup.ts)、[draft作成](../src/server/orchestration/taskPlannerDraft.ts)、[authoring](../src/server/orchestration/versionedTaskAuthoring.ts)も起動時configurationとの一致を要求する。これらを同じ設定世代へ接続し、既存のhash照合を削除するだけのhot applyにしない。project別residentも現在の共通coordinator制約からの変更であり、実装・実受入前に対応済みと表示しない。

### 自由に変更できると判断する操作

| 利用者の操作 | 確認する結果 |
|---|---|
| 新model IDを登録し、担当へ割当 | 対応済みadapterならソース編集/再buildなしで新Taskへ適用し、要求と実観測を照合できる |
| 全体、project、Taskで別々に割当 | 優先順位がTask→project→全体となり、対象外のproject/Taskを変更しない |
| 同じmodelを全担当へ使う / 担当ごとに別modelへ変える | 役割の仕事・引継ぎ・権限を保ち、選んだ公開構成で実dispatchする |
| 保存後に新Taskを作る / 過去のprofileへ戻す | host再起動を必須にせず新しい固定版へ適用し、旧Taskの元設定を保持する |
| 統括だけ変える / 実行途中で変更を求める | 結果照合とhandoffを経て新実行へ移り、元会話・成果と元実行を保存する |
| effortを持たないmodelを選ぶ / model廃止や能力不足が起きる | 正しいrequestまたは理由付きの保留となり、無断fallbackと結果不明の再送を行わない |

この節は設計と今後の受入条件である。実model二profile、統括handoff、追加role/provider、hot applyを新しく確認した記録ではない。

## 18. 自由なモデル・仕事変更を実装する作業パケット（設計版16）

第17節の受入条件を、現在の二役割・明示effortの実装から進める単位へ落とす。これは設計であり、新schema、effortなしmodel、統括handoff、追加role/templateの実装完了を示さない。既存の対応済み二役割の実モデル確認と、将来schemaの開発は別の証拠で判断する。

### R3の依存関係と成果物

| パケット | 開始条件・成果物 | 終了条件 |
|---|---|---|
| P0 / adapterと保存形式の契約 | 現行adapterのcatalog/request/観測/停止/照合を棚卸しする。typed capability/parameter schema、canonical request、実観測の状態、版別readerと旧schemaのreplay資料を固定する | 統括とworkerに同じ型を使う。能力、選択parameter、実観測、権限を別に表現できる。旧署名付きbytesと意味を変更しない |
| P1 / 対応済みprofileの切替 | 既存の対応済みadapter/二役割を使い、設定世代を新draft/Taskへ適用する。通常M3設定画面・API・broker・Task固定版を一つの操作へつなぐ | 同じhostでA実行→B実行→A復帰後の実行を行い、三実行の要求/実観測、切替後の旧Task開始と入力不変を確認する。設定画面のA→B→AとA/Bの二実行だけではこの全条件を閉じない。設定保存/適用だけではturnを増やさない |
| P2 / typed parameterとeffortなし | P0の契約を、新catalog/profile、binding/execution、planner出典、receipt/ledger/Review、再起動readerまで接続する。UIだけの入力緩和はしない | 合成adapterで指定なしと型付きparameterを往復し、旧schemaを元readerでreplayする。実providerのprotocolを確認した候補のみ実行候補へ公開し、実観測または観測できない理由を記録する |
| P3 / project別の統括handoff | project別resident/bindingを独立させる。idle/停止、結果照合、会話・目的・決定・成果・未完了作業・出典を固定したhandoffを接続する | 別modelの新統括が実設定を観測し、新しいplanner出典でTaskを作る。他projectの会話・実行・設定は変わらない。通信断/中断後も元と先を照合できる |
| P4 / roleとworkflowの編集 | RoleDefinition/WorkflowTemplateの版付き編集をauthoring、Task binding、scheduler、runner、成果/Review、再起動/復旧へ接続する | 一担当・逐次・読取担当の限定公開と、統括/調査/実装/レビュー/判定の全公開受入を別に記録する。公開する各roleが実dispatch・引継ぎ・停止復帰まで通る。並列writerはR5合格後に公開する |
| P5 / 必要な追加provider | P0/P2の共通契約へ認証・catalog・request/event・停止/照合/resumeを実装する。対応済みadapter内の新model追加は設定更新で行う | 既存providerと同じ受入表を通す。未対応のprotocol、能力、parameterは理由付き保留になり、別model/providerへの無断fallbackをしない |

P1の既存schema経路は先に実モデルで確認できる。P0/P2は自由なparameter選択を公開する前の必須ゲートである。R4の自然文部分修正は、対応済みP1経路を使って並行して進める。P3/P4の実装でP0の型を使い、後からモデル名別の分岐へ戻さない。

### typed parameterの保存・観測契約

catalog/profileにはadapter ID・版、parameter schema ID・版・hash、型を検証したcanonical選択値とそのhash、能力の根拠を持たせる。accountは資格情報そのものを入れず参照と照合根拠を保持する。未知field、型/範囲外の値、未確認能力は開始前に保留する。providerへのwire変換とobserved値のparserはadapterが担当する。

推論設定の設定側は `unsupported` / `supported-but-unspecified` / `specified`、観測側は値を得た状態と `unreported` を区別する。省略されたeffortを `medium` やprovider既定の推測値へ補完しない。requestからobservedをコピーしない。観測不能なparameterはその制約を表示し、必要な実効値を照合できない実行は保留する。後から観測が得られるadapterは元attemptへ結び付け、再送して証拠を作らない。

既存catalog/profile/binding/execution/ledger等のschemaへ未知fieldを足して再解釈せず、新しいschema系列と版別reader/runnerを追加する。Task確定時にadapter・parameter schema・canonical値・role/template/profile/policyの版とhashを固定する。旧Taskは元bytes・署名・版・実観測で読み、現行defaultsで埋めない。必要な旧adapter/schemaが失われた場合は理由付きで保留する。

実protocolには未確認がある。effortなしをmodel/listがどう表現するか、thread/turnが省略した設定をどう報告するか、parameterがどの粒度で送受信されるか、再起動後の実効値再取得を確認してから各adapterへ接続する。合成adapterの成功を実provider対応へ換算しない。初回setupの旧Astra/Sol入力も別の版付き移行が必要であり、post-setup対応だけで初回導入を完了扱いにしない。

### 変更の独立性を確認する表

| 操作 | 新しい版を作るもの | 維持するものと確認 |
|---|---|---|
| model/parameterだけ変更 | ExecutionProfileとRoleBinding、設定世代 | RoleDefinition/WorkflowTemplate/ExecutionPolicy不変。新Taskの要求/実観測を確認し、旧Task不変 |
| roleの仕事/workflowだけ変更 | RoleDefinition/WorkflowTemplate、設定世代。必要なら明示した割当 | 選択model/parameter/policyを自動変更しない。必要能力と依存を再確認し、新draftで計画を確認する |
| modelと仕事の両方を変更 | 変更したprofile/binding/role/templateと設定世代 | 合成された解決版を確認してから新Taskを確定する。policyは変更しない。旧Taskと実行中attemptは不変 |
| 権限/必須検証だけ変更 | 明示確認したExecutionPolicyと新Taskの固定版 | model選択だけでは権限を付与しない。serverが対応policyを強制し、未知policyを拒否する |

Task→project→全体のresolverを全経路で共通にし、画面のpreviewと確定/dispatchの解決版を一致させる。レビュー/判定roleの出力は人間の受入操作や署名を代行しない。

### role/workflow変更中のTaskと会話

既存draft、確定済み/queue済みTask、実行中attemptへ新版を自動適用しない。既存draftは元の設定を保持し、変更後の計画が必要なら別のdraftを明示して作る。queue済みTaskの固定bindingは書き換えず、取消状態を保存してから新版の契約を別Taskとして確認する。実行中は停止/idleと結果照合・handoff後に別契約で再計画する。元成果・元受入・元指摘・新契約を辿れるようにする。ACK喪失を設定/確定/startの自動再送で解決しない。

### R7へ渡す証拠

2実repo・5作業日・10実Task以上の条件に加えて、Task/project/globalの割当、A→B→A、role/workflow変更、project別統括handoff、旧Taskの再読、利用不能/未対応/未報告による保留を証拠表へ割り当てる。実成果の人受入・登録元repo反映・同じ会話の継続を含む代表作業を完結する。保留/互換性の隔離試験は補助証拠として残し、合成Taskを10実Taskへ算入しない。必要な実provider候補が存在しない条件は未確認として残し、対応範囲と受入判断に反映する。

## 19. 自由変更を常用へ届ける追加ゲート（設計版17・2026-10-12）

P0〜P5の設計を、現在の二役割/Codex/OpenAI/明示effortから移行する具体的な受入へ補強する。この節は計画であり、追加role/provider/parameterの実装完了を示さない。

### Pm / 初回setupと旧形式からの移行

P0の新schema契約を前提とし、P2と同じ版別readerを使う。旧 `negi-execution-profile/1`、`negi-model-registry/1`、`negi-finalized-run-binding/1` と `astra/sol/luna` templateに、元の意味と対応する新RoleDefinition/WorkflowTemplate/ExecutionProfile/RoleBinding/ExecutionPolicyを明示する。移行は新しい設定版と対応表を追加する。旧署名付きbytes、旧draft/queue/attempt、旧会話はその版で読む。未対応の旧入力は理由付き保留とする。

終了条件は、初回導入から新形式の設定と新Taskを作れること、既存の設定から明示移行して新Taskを作れること、旧Task/Review/会話を再起動後も元版で読めること、旧版復帰・中断・ACK不明・archive/restoreを照合できること。設定画面だけのpost-setup対応を移行完了にしない。

### P4 / 役割・作業順を通常画面で編集する

M3設定画面と認証済みAPIで、役割の目的・入力/成果・必要能力、作業の依存順・引継ぎ・終了条件を編集する。preview→版保存→新Taskへの明示適用→旧版復帰を一巡する。preview/GETはprovider起動や保存を行わず、保存/適用は厳密な版/hashと要求IDを持つ。ACK不明は同じ要求を読み直す。実装時に既存route規約へ沿ってendpoint契約を固定する。

必要能力のresolverはRoleDefinitionの入力/成果/能力要求とadapterの確認済み能力を照合する。編集/tool/network/承認/必須検証はserverがExecutionPolicyを別に強制する。model名から役割や権限を推測しない。新roleを公開する前に、authoring→binding→scheduler→runner→成果/Review→停止/復旧を接続する。

終了条件は、一担当・逐次・読取担当を通常画面から選んで実dispatchし、modelのみ/role-workflowのみ/両方/policyのみの変更が独立すること。変更中の旧draft/queue/attemptは元版を保持し、必要な別契約とhandoffを出典付きで作る。

### P1/P3/P4 / scope別の必須受入表

| 設定 | 確認する操作 | 保持するもの |
|---|---|---|
| 全体既定 | 新project/新Taskへ適用、既定の旧版復帰 | project/Taskの明示指定、既存Taskの固定版 |
| project指定 | 同一roleへproject別profileを選び新Taskを開始 | 別projectの会話・設定・実行 |
| Task指定 | project/globalより優先する選択をpreview/確定/dispatchで一致させる | 元draft、他Task、元policy |
| project別統括 | idle/停止→結果照合→出典handoff→新統括で次Task | 元会話と未完了作業、別projectのresident |
| role/workflow版 | 同じmodelの全role割当と役割別model、依存順の変更と旧版復帰 | 旧role/template/profile/bindingと受入履歴 |

各行は通常UI/API、実dispatchの要求/実観測、再起動読取、通信断/保留の証拠を持つ。P1のA→B→Aは一部の証拠であり、この表の全行を閉じない。P3はP0/P2/Pmの型と旧版境界を使い、P4はscope resolverと能力resolverを共通にする。追加providerはP5で同じ受入表を通す。R7はこの対応範囲を明示したうえで、2実repo・5作業日・10完結実Task・S01〜S12・利用者受入を判定する。

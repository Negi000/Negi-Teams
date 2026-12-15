# Codexの代わりに常用するための開発計画

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

> 2026-11-06に [Negi-Teams v3.0の開発方針](negi-teams-v3/README.md) へ移行。CodexはChatGPT Proの実装・解析担当として継続し、Museとの資料中継とスマホ管理を先に進める。本書の受入条件と試験記録は、流用する機能の履歴として保持する。

## 2026-11-05 実プロジェクトの検証用コピーで一巡

接続済みの実アカウントを使い、通常画面から同じTaskの依頼、編集、固定検証、差分確認、試験用の受入、反映、取り消しを確認した。R1-3とR2-3を達成し、常用に向けた確認は **12/28（43%）**。次は起動と反映の待ち時間、停止・再起動時の復旧、利用者受入を優先する。詳細は[進捗台帳](negi-teams-development-progress.md)。

## 2026-11-05 実アカウントで編集と固定検証に合格

専用の試験リポジトリで、接続済みアカウントから署名付きTask3を動かし、指定ファイル1件の編集と固定検証を確認した。R5-2を達成し、確認済みは **10/28（36%）**。残り18項目。通常画面の実行と、実プロジェクトでのReview・受入・反映を続ける。[進捗台帳](negi-teams-development-progress.md)。

## 2026-11-05 既存画面で実作業を完結する経路を最優先

内部のnative実装・検証に偏っていた進め方を修正し、接続済みアカウントから通常Taskを動かし、
実repo一件の編集→固定検証→Review→受入→反映・復旧を完成させることを最優先にする。
追加のtools・並列・UI拡張は、この一巡を成立させるために必要な範囲から進める。
全R/S/Phase/NT/CRの要件と継続利用の合格条件は保持する。

今回、ログイン済みChatGPT ProをDの同じhomeのまま、本人確認用native runtimeからTask用の
選択元へ接続した。元processのbackend本人確認と署名付き終了を確認し、画面と同じ接続APIも成功した。
再ログイン・認証コピー・新たな推論は行っていない。通常Taskのモデル実行は引き続き保留。
**確認済み32%（9/28）・残19・常用未合格**。具体的な不足と順序は[進捗台帳](negi-teams-development-progress.md)へ整理した。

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

## 2026-11-05: 開発再開・サブスク実接続と達成率の可視化

利用者の指示で実アカウント検証の保留を解除した。公式Codex CLIでChatGPT Proのログイン、8モデルのcatalog取得、CLI再起動後の認証継続、gpt-6.1-solの実応答を確認した。接続専用のhome/tempはDに置き、既存Codexの設定・認証・履歴をコピーしていない。Docker/Rust buildは追加していない。

[進捗台帳](negi-teams-development-progress.md)と `/development-progress` にR1〜R7の28確認項目を整理した。現在は **32%（確認済み9/28）・残り19項目・常用未合格**。均等配点のチェック項目率であり、残工数・残日数の割合ではない。計画70/実行47/モデル設計29と全S01〜S12・Phase/NT/CR、2実repo・10完結実Task・5作業日・性能・実機・利用者受入を保持する。

次は通常の承認済みTaskへの認証/実行条件接続、実repo一件の依頼→固定検証→Review→受入→反映・復旧を優先する。疎通テスト成功をnative Task3のfactory/issuer/turn所有権や通常dispatchの合格へ流用せず、通常モデル実行の保留は維持する。[接続手順](ops/codex-subscription-connection.md)を参照。

## 2026-10-13: 計画版70・通常一巡は成功、速度改善と実作業の完結を続ける

**Codexの代わりとして常用できるまで、R1〜R7/S01〜S12を継続する。現在は常用合格前。** [実行プラン47](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)へ対応し、下の計画版69以前と全Phase/NT/CR・受入条件を保持する。

通常v12で初回Task→修正失敗→native復元/解放→再起動/再送なし→新修正→採用→同じReviewの新未受入成果版まで成功した。原本/履歴を保持し、795 launch hashとHEADが一致した。約29.18分、採用POST166秒/採用後Task取得166秒で速度は未合格。終端後に採用sourceのreadonly共有4ファイルを反映し、MAIN重点6件/noEmit/buildを通したが、変更後sourceの通常全一巡は未確認。実provider/実repo/利用者受入の証拠は追加していない。[現在地](negi-teams-implementation-status.md#2026-10-13-通常v12の全一巡が成功読み取り共有を本体へ反映常用と速度は未合格)

主経路はR1基本動作/復旧/速度→R2実repo一件→R3自由なモデル/仕事/工程/実行条件とR4日常入力/文脈→必要なR5 tools/並列→R6 Windows運用/M3全画面→R7継続利用。次は初回replayとReview登録の大きいreadを絞って改善し、書込・署名・provider前にscopeを閉じる。改善後の通常経路と初期性能を確認し、対応済み構成で実repo一件を完結する。

五設定の独立管理・確定Task/history snapshot・対応adapter内のモデル追加・未知providerへのadapter追加を保持する。五設定M3保存はstaged/実適用false、Task3準備は登録/実行falseで、通常dispatch接続が残る。M3は各backend操作とともに刷新する。限定試用はR1対象経路と実repo一件/使用toolの権限・停止・復旧の確認後、常用は2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入で判断する。起動15秒・受付p95 1秒・一覧/詳細p95 2秒・1000run/10000eventは未合格。完了日は基本経路の速度と実repo一巡の実測後に更新する。

## 2026-10-13: 計画版69・性能を整えて実プロジェクトでの完結へ進む

**Codexの代わりとして常用できるまで、R1〜R7/S01〜S12を継続する。現在は常用合格前。** [実行プラン46](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)へ対応し、下の計画版68/67の全工程と合格条件を保持する。

通常v11は復元/解放・再起動/モデル再送なし・新修正の固定検証まで通過し、修正版採用POSTの180秒timeoutでexit1。次は採用前のprepare/publication/readbackの大きい反復を改善し、同じ期限で全一巡を通す。実測で数msのregistration削減と、summary競合が未検証の全snapshot保存scope案はMAINへ採用しない。[現在地](negi-teams-implementation-status.md#2026-10-13-通常v11は採用postの180秒timeout性能改善へ重点を移す)

主経路はR1基本動作/速度/復旧→R2実repo一件→R3自由なモデル/仕事/工程/実行条件とR4日常入力/文脈→必要なR5 tools/並列→R6 Windows運用/M3全画面→R7継続利用。RoleDefinition・WorkflowTemplate・ExecutionProfile・RoleBinding・ExecutionPolicyを独立して版管理し、確定Taskを元の完全snapshotで保持する。五設定M3保存はstaged/実適用false、Task3準備は登録/実行falseで、通常dispatchへの接続が残る。

M3は各backend操作とともに刷新する。限定試用はR1対象経路と実repo一件/使用toolの権限・停止・復旧の確認後、常用は2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入で判断する。起動15秒、受付p95 1秒、一覧/詳細p95 2秒、1000run/10000eventは未合格。完了日の見積もりは基本経路と実repo一巡の実測後に更新する。

## 2026-10-13: 計画版68・結果公開後の読取を整えて実repo一巡へ進む

**Codexの代わりとして常用できるまで、R1〜R7とS01〜S12を完成目標として継続する。現在は常用合格前。** [実行プラン45](negi-teams-codex-replacement-execution.md)・[モデル設計29](negi-teams-model-role-design.md)へ対応する。下の計画版67の工程と合格条件を保持する。

通常v10は復元/解放・再起動時のモデル再送なし・新修正の固定検証・公開POSTまで通過し、公開直後のTaskが要照合となってexit1。保存ロック競合を単独のnative試験と実facadeの再現で確認し、同じTaskの追跡通知が終わってから画面のfresh読取を進める修正を追加した。重点試験の成功と、fresh通常一巡・実provider・実repo・利用者受入は分けて判断する。[現在の実装と限界](negi-teams-implementation-status.md#2026-10-13-結果通知と公開後のtask読取を調整常用と通常一巡は未合格)

| 次の順序 | 終了条件 |
|---|---|
| R1 / N1a | 同じTask300秒/HTTP180秒のfresh通常経路で、初回Task→修正失敗→native復元/解放→再起動→新修正→未受入の新成果版Reviewを完結。通知失敗、ACK喪失、二重実行なしを確認 |
| R1 / N1b → R2 / N4 | 起動・受付・一覧/詳細・公開を計測して改善し、対応済み構成で実repo一件を依頼から受入・元repo反映・次依頼まで終える |
| R3 / N3・N5 → R4〜R7 | 五設定の実dispatch、共通adapter/project handoff、日常入力/文脈、実tools/並列、Windows運用とM3全画面を順に完成し、継続利用で受け入れる |

モデルと担当を固定しない。RoleDefinition（仕事）、WorkflowTemplate（工程）、ExecutionProfile（provider/model/型付きparameter）、RoleBinding（割当）、ExecutionPolicy（権限/検証）を独立して版管理する。Task→project→全体既定で解決し、確定Taskと過去履歴は元のsnapshotを保持する。対応adapter内の新モデルは設定追加、未知provider/codec/能力はadapter追加で扱う。現在の五設定M3保存はstaged/実適用false、Task3準備は登録/実行falseで、通常実行への接続が残る。

Material 3 Expressiveは復旧・会話/差分/成果・設定・添付/toolsの各backend操作と一緒に刷新し、R6で元ebi-teamの残画面を統一する。限定試用はR1対象経路と実repo一件、使用toolの権限/停止/復旧を確認した時点で判断する。常用は**2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入**で判断する。起動15秒・受付p95 1秒・一覧/詳細p95 2秒、1,000run/10,000eventの性能は未合格である。

## 2026-10-13: 計画版67・常用できる操作を順に完成させる

**完成目標は、普段の開発をNegi-Teamsで依頼し、編集・検証・修正・受入・元repo反映・次の依頼まで完結できること。現在は常用合格前。** [実行プラン42](negi-teams-codex-replacement-execution.md)、[モデル設計29](negi-teams-model-role-design.md)へ対応する。下の版とPhase/NT/CR、S01〜S12の残要件を保持する。

### 現在地と最初に直す問題

五設定のMaterial 3 Expressive画面は編集・確認・版付き保存・旧版選択まで接続済み。ただし新設定は `staged` / `appliedToExecution:false`、Task3準備は `registered:false` / `executionStarted:false`。任意の設定を通常実行へ渡す接続は残る。

固定sourceでの通常試験v8は、失敗した修正の署名付きnative復元・解放、再起動時のモデル再送なし、新修正の固定検証まで確認した。修正版採用POSTは180秒で応答せずexit1。**新しいReviewの通常公開と一巡は未合格。** 実Git/HMAC/Windows Jobを使った隔離試験で、providerと確認操作は合成である。終端記録

保存したmetadataと独立したコードレビューでは、commit・Review/Task反映・scheduler settlement後に、結果通知と完全な状態読取を繰り返し待つ経路を確認した。自己Promise待機は確認されず、処理は進行している。最初の修正は、**認証済みcommitと現在のReview登録の確認後に応答し、会話への結果通知を追跡・再照合できる処理へ分けること**。通知前のfresh authority / `TaskResultStore.stillCurrent`、再起動でのcatch-up、モデルの再送禁止を保持する。診断。原本metadataだけを新Reviewの成功証拠へ換算しない。

### 開発順と終了条件

| 順序 | 実装するもの | 完成と判断する操作 |
|---|---|---|
| R1 基本動作・復旧 | 上記公開応答、起動・受付・状態表示の速度、停止、結果不明の照合、保存/復元 | 初回Task→修正失敗→復元→再起動→新修正→新しい未受入Reviewを通常経路で完結。ACK喪失・途中保存でも二重実行しない |
| R2 実repoで一件完結 | 依頼・計画・編集・固定検証・差分・部分修正・利用者受入・元repo反映・会話継続 | 対応済み構成で実作業を一件終え、同じ会話の次依頼へ戻る。既存dirty作業と競合時の成果を保持 |
| R3 モデル・担当の自由切替 | 五設定の実適用、独立したTask3承認/登録、Task例外、共通adapter、project別統括とhandoff | モデルだけ／仕事・順序だけ／両方／実行条件だけの変更、A→B→A、一担当・全担当同モデルを実dispatch。要求値と実観測、旧Task・他project保持を確認 |
| R4 日常の入力・文脈 | ファイル/画像、AGENTS/skills、調査・文書、長い会話、project移動 | バグ修正・機能追加・画像付きUI修正・調査/文書を通常導線で進め、要求・指摘・修正版を追える |
| R5 ツール・必要な並列 | terminal/browser/MCP、成果物、独立worktree、競合と統合 | 実操作・停止・権限拒否、独立二作業、取消・部分失敗、統合と再修正を確認 |
| R6 導入・運用・UI完成 | Windows導入/更新、保存互換、backup/restore、容量・性能、M3全画面 | 更新・復元後も旧履歴を読んで新作業を開始。PCと実スマホで確認・停止・差戻し・再接続を操作 |
| R7 継続利用 | 普段の実作業、障害修正、利用者による最終判定 | 2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入。通常作業を妨げる重大障害が残らない |

主経路は **R1→R2→R3/R4→必要なR5→R6→R7**。設定設計など独立した作業は並行する。R2は対応済みの構成で始め、新providerと全workflowの完成を待たせない。実repoで使用する経路の権限、停止・復旧・backup/restoreは試用前に確認する。

直近は **公開応答の修正と重点確認・独立レビュー → 同じ5分Task契約でfresh通常一巡 → 段階別の速度改善 → 実repo一件 → 新Task3承認/登録と自由構成の実適用**。通知が遅い場合、失敗する場合、保存後に終了する場合を確認し、timeout延長や鮮度確認の省略を解決方法にしない。部品・fixture・実provider・実ブラウザー・実機・利用者受入を区別して記録する。

### 日々進化するモデルへの設計

| 独立して版管理する設定 | 後から変更する内容 |
|---|---|
| RoleDefinition | 仕事内容・指示・入力/成果・必要能力 |
| WorkflowTemplate | 工程・依存・担当間の成果引継ぎ |
| ExecutionProfile | adapter/provider/account参照、モデル、モデル別の型付きparameter |
| RoleBinding | 各担当へのprofile割当。全体/project/Task別指定 |
| ExecutionPolicy | 編集範囲、tools/network、検証、停止条件、利用者受入。既存fieldと予算等の将来拡張を区別 |

モデル名を仕事内容・工程・権限の条件分岐に埋め込まない。推奨構成は変更可能な初期値とし、一覧更新だけで担当の割当を変更しない。一担当、全担当同モデル、projectごとに異なる構成を許す。

設定はTask→project→全体既定で解決する。確定時に五設定・catalog・adapter版・元出典を固定し、実行中と過去Taskは元設定を保持する。保存した変更は次に確定するTaskへ適用する。進行中の切替は停止と結果照合後、会話・成果の出典を保つ新しい試行へ引き継ぐ。対応済みadapterの能力・parameter契約を満たす新モデルは設定から追加し、ソース編集・再buildを不要にする。新provider/未知codec/追加tool能力はadapterを実装・確認する。

統括とTask担当は共通adapter契約を使い、権限・scheduler・保存・Reviewはhostで強制する。秘密はserver側に保持し、設定にはaccount参照を保存する。利用不能・能力不足・要求/観測不一致は理由付きで保留し、結果不明の仕事を別モデルへ自動再送しない。現在はCodex App Serverを使うruntimeであり、別runtime/providerの受入は追加adapterで進める。

### Material 3 Expressiveの実装タイミング

色・文字・shape・spacing・motion・状態表示の共通基盤を使い、R1の復旧、R2の会話/差分/成果、R3の設定、R4/R5の添付/tools/並列を各backend操作の完成と一緒に刷新する。R6で残る元ebi-team画面まで統一する。PCでは会話と差分/成果を扱い、スマホでは確認・停止・追加指示・レビューを操作しやすくする。

色・形・大きさ・動き・containmentで主要操作と情報のまとまりを示す方針は[Google公式のExpressive設計研究](https://design.google/library/expressive-material-design-google-research)に沿う。操作ラベル、明暗・狭幅、keyboard/focus、読上げ、reduced motion、空/待機/失敗/取消/再接続を確認し、使いやすさは実操作で判断する。

### 試用と常用の判断・日程

限定試用はR1の対象経路、R2一件、使用するtoolの権限・停止・復旧が通った時点で判断する。常用はR3〜R6とS01〜S12、**2実repo・5作業日・10完結実Task・利用者受入**が揃った時点で判断する。初期性能目標は通常起動15秒以内、ローカル受付p95 1秒以内、一覧/詳細p95 2秒以内、1,000run/10,000eventで、現在は未合格。provider待ちは別計測とする。完了日はR1と実repo一巡の実測後に見積もり、最低5作業日の継続利用を別に確保する。

## 2026-10-13: 計画版66・Codexを置き換えるまでの完成計画

**目標は、日常の開発をNegi-Teamsの通常画面で完結し、Codexの代わりとして使えること。現在は常用合格前。** モデルと担当の固定組合せを前提にせず、Material 3 Expressiveへの刷新を各機能の完成と一緒に進める。[実行プラン40](negi-teams-codex-replacement-execution.md)と[モデル設計28](negi-teams-model-role-design.md)を対応する計画とする。今回は計画文書の更新であり、実装・実モデル試験・利用者受入を追加していない。下の計画版65以前と全体のPhase/NT/CRは履歴・残要件として保持する。

### 現在地

- 通常sourceと実Git/HMAC/Windows Jobを使う最新の隔離試験v7は、失敗した修正の署名付き復元・解放、再起動時のモデル再送なし、新しい修正の固定検証まで確認した。修正版の公開はHTTP409で失敗し、**新Reviewの公開と通常一巡は未合格**。providerと確認操作は合成fixtureで、実利用者の作業完結ではない。保存した終端記録
- 五設定のM3編集・確認・版付き保存・旧版選択は接続済み。ただし新方式の設定は `staged` / `appliedToExecution:false`、Task3準備は `registered:false` / `executionStarted:false`。設定保存と実行への適用を分ける。
- Review公開の改善候補は実装・重点確認中。独立レビューで署名authorityの読取終了時の再照合不足と候補hashの不一致が指摘されている。修正・最終確認前の候補を採用済みにしない。未合格の監査
- 実repoでの一件完結、自由切替の通常実dispatch、日常入力/tools、導入・更新・容量、M3全画面・実機、継続利用の受入は残る。

### 段階と完成の判断

| 段階 | 作るもの | 終了を判断する利用者の操作・証拠 |
|---|---|---|
| R1 基本動作と復旧 | 起動・受付・状態表示、停止、通信断/結果不明の照合、保存/復元 | 初回Task→修正失敗→復元→再起動→新修正→新しい未受入Reviewを通常経路で完結。ACK喪失・途中保存でも二重実行しない。S09/S10/S11 |
| R2 一件の開発完結 | 依頼、計画、編集、検証、差分、部分修正、利用者受入、元repoへの反映 | 実repoで一件を終え、同じ会話の次依頼へ戻る。既存dirty作業を保持し、競合時は成果を保持して解決できる。S01/S02/S04/S07 |
| R3 モデルと仕事の自由変更 | 五設定の実適用、Task例外、共通adapter、統括切替、工程/成果の引継ぎ | モデルだけ・仕事/順序だけ・両方・実行条件だけを変えて実行。A→B→A、一担当、全担当同モデル、project別設定、旧Task保持を確認。S06/S07/S11 |
| R4 日常の依頼と文脈 | ファイル/画像、AGENTS/skills、調査/文書、長い会話、project移動 | バグ修正・機能追加・画像付きUI修正・調査/文書を共通導線で進め、元要求→指摘→修正版を追える。S01〜S05/S07 |
| R5 開発ツールと必要な並列 | terminal/browser/MCP、成果物、独立worktree、競合/統合 | 実操作・停止・権限拒否、独立した二作業、競合、取消、部分失敗、統合後の再修正を確認。S08/S09/S11 |
| R6 導入・運用とUI完成 | Windows導入/更新、保存互換、backup/restore、性能、M3全画面 | 更新・復元後も過去を読んで新作業を開始。PCと実スマホで確認・停止・差戻し・再接続。S01/S10/S12 |
| R7 日常利用で最終判定 | 実作業を続け、障害と不要な手動介入を修正 | 2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入。日常作業を妨げる重大障害を解消 |

主経路は **R1→R2→R3/R4→必要なR5→R6→R7**。使用するtoolの権限境界と最低限の停止/再起動/backup/restoreは、そのtoolや実repoを試用する前に成立させる。モデル設計・設定UIの独立作業はR1と並行できる。R2は対応済みの一つのadapterと構成で始め、任意provider・全workflowの完成を一件目の前提にしない。

### 直近の作業を実装へ渡す

1. **N1a / 最優先:** historical sourceの読取をschedulerから独立させつつ、stage・署名key・authority directory・ownerの前後一致を閉じる。監査指摘を解消し、最終sourceを固定して対応するnative/provenance回帰・型検査・build・独立レビューを確認する。既存fixture不一致の回帰失敗も原因と影響を明確にし、全回帰成功と記録しない。
2. **N1a / 通常一巡:** 上記固定候補でfreshな隔離試験を行い、元の5分Task契約で復元→再起動→新修正→新Reviewの公開まで確認する。旧unknown操作は再送せず照合対象として保持する。試験driverの観測上限とTaskの終了を区別する。
3. **N1b / 速度:** 起動、受付、Task/Review読取、dispatch前後、検証/公開を分けて計測し、重複読取と待ち時間を減らす。認証や終了確認を省くことや、timeout延長だけを性能改善にしない。
4. **N4 / 実repo一巡:** 対応済み構成で依頼→編集→検証→自然文修正→利用者受入→元repo反映→会話継続を完結する。通常画面から行い、内部JSON/DBの手修正を必須にしない。
5. **N3 / 新設定の実適用:** Task3の独立した実行承認・登録を作り、HTTP/index/startup/owner/scheduler/runner/Reviewへ同じ完全固定版を渡す。準備確認を実行許可へ流用しない。
6. **N5 / 自由切替の完成:** 統括と担当の共通adapter、project別handoff、任意workflow、Task例外、次Taskへの適用を接続し、R3の変更ケースを実dispatchで確認する。

各作業単位は「変更範囲・完成操作・対応する検証・残事項」を持つ。基盤やテスト件数の追加だけで段階を完了にしない。実装、fixture、実provider、実ブラウザー、実機、利用者受入を別々に記録する。

### モデルの進化に対応する設計

| 独立する設定 | 後から変える内容 |
|---|---|
| RoleDefinition | 仕事内容、指示、入力/成果、必要能力 |
| WorkflowTemplate | 工程の順序、依存、担当間の引継ぎ |
| ExecutionProfile | provider/adapter/account参照、モデル、型付きparameter |
| RoleBinding | どの担当にどのprofileを割り当てるか |
| ExecutionPolicy | 編集範囲、tools/network、予算/停止条件、検証、利用者受入。現在のfieldと将来拡張は区別 |

モデル名から仕事・工程・権限を決めない。推奨割当は変更可能な初期値とする。モデル一覧の更新は既存割当を変更せず、利用者が選んだ新版を次Taskへ適用する。同モデルの全担当割当、一担当での完結も許す。

Task→project→全体既定で解決し、Task確定時に五設定・catalog・adapter版・出典を固定する。進行中/過去Taskを最新設定で再解決しない。途中変更は停止と結果照合後、元会話/成果を持つ新しい試行へ引き継ぐ。旧版への復帰は新しい選択として追記する。

対応済みadapterの能力・parameter契約を満たす新モデルは設定/catalog更新で追加でき、ソース編集・再buildを不要にする。新provider・未知parameter形式・新tool能力にはadapter実装と実経路の確認が必要。統括と担当の両方を共通契約に接続する。資格情報はserver側に置き、要求値と実観測を別に保持し、利用不能/不一致/結果不明は理由付きで保留する。結果不明の仕事を別モデルへ無断再送しない。

現在のruntimeはCodex App Serverを利用する。普段の操作をNegi-Teamsで完結する段階と、別runtime/providerでの実行を確認する段階を分け、同じadapter境界で拡張する。[設計28の実装境界と受入](negi-teams-model-role-design.md)を参照する。

### Material 3 Expressiveへの作り替え

最初に色・文字・shape・spacing・motion・状態表示を共通化し、R1の復旧、R2の会話/差分/成果、R3の設定/履歴、R4/R5の添付/tools/並列の順に実操作と接続する。R6で残る元ebi-team画面を含めて統一する。現在の五設定M3編集は再利用し、実適用や全画面完成とは分ける。

主要操作の見つけやすさと情報のまとまりを、色・形・大きさ・動き・containmentで設計する方針は[Googleの公式Expressive設計研究](https://design.google/library/expressive-material-design-google-research)に沿う。PCは会話と差分/成果を扱い、スマホは確認・停止・追加指示・レビューを操作しやすい構成にする。明暗、狭幅、keyboard/focus、読上げ、reduced motion、空/待機/失敗/取消/再接続を確認する。使いやすさの合格は実操作と利用者の理解で判断する。

### 試用開始・常用開始・日程

- **限定試用:** R1の対象経路とR2一件、使用するtoolの権限境界、停止/再起動/backup/restoreが通った時点で判断する。
- **Codex代替としての常用開始:** R3〜R6とS01〜S12、2実repo以上・5作業日以上・10完結実Task以上・利用者受入が揃い、二重実行・保存破損・成果取り違え・通常復旧不能が残らない時点で判断する。
- **全体計画:** 常用開始後もPhase 0〜8、知識寿命、Jevのgate、比較/改善、追加adapter等の残工程を継続する。

性能の初期目標は通常起動15秒以内、ローカル受付p95 1秒以内、一覧/詳細p95 2秒以内、1,000run/10,000event。provider待ちは分けて測る。完了日はN1と実repo一巡の実測後に見積もり直し、継続利用の最低5作業日を別に確保する。

## 2026-10-13: 計画版65・実際の開発を完結するための順序

**完成目標は、日常の開発をNegi-Teamsの通常画面で完結し、Codexの代わりとして常用できること。現在は常用合格前。** [実装状況](negi-teams-implementation-status.md)と[受入台帳](negi-teams-readiness.md)を現在の証拠とする。下の計画版64以前は履歴として保持する。

### 現在できていることと不足

- 実行・固定検証・未受入Reviewへ進む経路、署名付き保存、停止・照合・復旧の部品がある。実モデルの先行確認と、合成providerによる隔離確認は区別する。
- 五設定（仕事内容・工程・モデル・割当・実行条件）はM3画面で編集・preview・確認・保存・旧版選択まで接続済み。現在は`staged`/`appliedToExecution:false`。新方式のTask準備は`registered:false`/`executionStarted:false`で、通常実行への接続は残る。
- 最新の通常source試験では、元の5分契約の初回Taskが固定検証と未受入Reviewを通った。修正previewの409を修正して再確認した後、修正が`needs_reconciliation`となり試験は失敗した。復元→再起動→新しい修正は未確認。起動43.232秒（module-ready基準）、詳細GET 7.617〜40.288秒の観測で、性能目標も未合格。p95や実モデルの常用実績ではない。

### 開発順と終了条件

| 順序 | 実装するもの | 完了と判断する操作・証拠 |
|---|---|---|
| R1 | 起動・受付・状態表示、停止、結果照合、復元・再起動 | 同じ5分契約で初回Taskと修正を完結。失敗→復元→再起動→別修正、ACK喪失・途中保存・backup/restoreを確認。結果不明を二重送信しない。S09/S10/S11 |
| R2・R4a | 一件の実repo開発を最後までつなぐ | 通常画面で依頼→実編集→検証→差分→自然文の部分修正→利用者受入→元repo反映→同じ会話の次依頼を完結。dirty作業を保持。S01/S02/S04/S07 |
| R3 | 五設定の実適用、共通adapter、統括切替、workflow引継ぎ | モデルだけ／仕事内容・順序だけ／両方／policyだけを変更して実dispatch。A→B→A、一担当、全担当同モデル、project別設定、旧Task保持を確認。S06/S07/S11 |
| R4 | ファイル・画像、AGENTS/skills、調査・文書、長い会話、project移動 | バグ修正・機能追加・画像付きUI修正・調査/文書を共通の依頼導線で行い、指示・参照・成果の版を追える。S01〜S05/S07 |
| R5 | terminal/browser/MCP、成果物、必要な並列・worktree・統合 | 実操作・権限拒否・停止、二つの独立作業、競合、取消、部分失敗、統合後の再修正を確認。S08/S09/S11 |
| R6 | Windows導入・更新、保存互換・容量、M3全画面、PC/実スマホ | 更新・移設・復元後にも過去を読んで新作業を開始。PC/実スマホで確認・修正・停止・再接続。S01/S10/S12と性能測定 |
| R7 | 継続利用と障害修正、常用開始の判断 | **2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入**。日常作業を妨げる重大障害を解消 |

使用する経路の保存・停止・復旧・権限を閉じ、R2の一件を完結した時点で限定試用を判断する。常用の判断はR7で行う。R3の独立作業はR1と並行でき、R2は対応済みV2でも進められる。任意providerや全workflowの完成を一件目の実利用の前提にしない。

### 次の具体的な作業

1. **N1a:** 保存した通常失敗fixtureを読み取り、修正の実送信・process終了・receipt・scheduler・保存状態を照合して`needs_reconciliation`の原因を特定する。状態を無条件に`failed`へ変えず、判定の根拠と必要な復旧操作をつなぐ。
2. **N1b:** 起動とTask/Review読取の重複・待ち時間を削減し、同じ契約で修正→復元→再起動→新修正を再確認する。受付応答と処理完了を区別し、freshな権限・元出典・終了照合を保持する。
3. **N4:** 対応済み設定で実repo一件を完結し、限定試用の判断点を作る。未受入成果へ利用者受入を勝手に追加しない。
4. **N3:** 新設定を独立した実行承認・登録とHTTP/index/startup/owner/scheduler/runner/Reviewへ接続する。準備確認を実行承認へ流用せず、全参加者へ同じ固定版を渡す。
5. **N5:** 共通統括adapter・project別handoff・任意workflowと次Task適用をつなぎ、四変更・旧版復帰・実観測を受け入れる。

N2の編集・保存は完了した範囲として再利用する。全体計画の未完了をfixture件数や設定保存件数で縮小しない。主担当が統合と最終確認を持ち、署名・保存互換・権限・並行処理には対象を絞った独立レビューを付ける。

### モデルを後から変更する設計

| 独立した設定 | 変更できる内容 |
|---|---|
| RoleDefinition | 仕事内容、指示、入力、成果、必要能力 |
| WorkflowTemplate | 工程の順序・依存、担当間のcontext/成果の引継ぎ |
| ExecutionProfile | provider、adapter、account参照、model、型付きparameter |
| RoleBinding | 担当とprofileの対応 |
| ExecutionPolicy | 編集範囲、tools/network、予算・停止条件、固定検証、利用者受入。実装済みfieldと将来拡張を区別 |

役割名や条件分岐にモデル名を埋め込まない。推奨構成は編集可能な初期値とし、一担当・同モデルの全担当割当も許す。Task→project→全体既定の順に解決し、確定時に完全な設定・catalog・adapter版・出典を固定する。設定変更は次Taskから適用し、進行中/過去Taskを再解決しない。進行中に変更する必要がある場合は、停止・結果照合後に引継ぎを明示した新しい試行を作る。

対応済みadapterの能力・parameter契約を満たす新モデルは、catalog/profile/割当の更新で追加でき、ソース編集・再buildを不要にする。新provider、未知parameter codec、追加tool能力にはadapter実装と実経路の確認が必要。モデル一覧更新だけでは既存割当を自動変更しない。未対応・利用不能・account不一致は理由を表示して保留し、別モデルへ無断で再送しない。要求値と実際のmodel/provider/account/parameter観測は別に保存する。資格情報はserver側に置き、設定へは参照だけを保存する。[モデル設計27](negi-teams-model-role-design.md)を実装境界とする。

現在のruntimeはCodex App Serverを利用している。通常操作をNegi-Teamsへ移す段階と、別runtime/providerでの実行対応は別の受入とし、後者は共通adapterを追加して進める。

### Material 3 Expressiveを作り替える時期

共通の色・文字・shape・spacing・motion・状態表示を使い、各機能の実操作と一緒に画面を刷新する。色・形・大きさ・動き・情報のまとまりで主要操作を見つけやすくする方針は[Googleの公式Expressive設計研究](https://design.google/library/expressive-material-design-google-research)に沿う。

- R1: 起動、接続、停止、結果不明、照合・復旧。
- R2: 会話、依頼・契約、進捗、差分・検証、部分修正、受入・反映。
- R3: 五設定、変更前後、履歴、保存/次回適用/実適用/実観測、統括handoff。編集・保存画面は今回以前に接続済み。
- R4/R5: 添付、成果物、tool確認、並列・競合・統合。
- R6: 全画面の統一とPC/実スマホの受入。

元のebi-team画面も対象に含め、単なる配色変更で完了にしない。明暗、狭幅、keyboard/focus、読上げ、reduced motion、空・待機・失敗・取消・再接続を実ブラウザーで確認し、実スマホと利用者の理解を別途確認する。

### 日程と測定

まずN1の復旧完結とN4の一巡に要した実時間で残期間を見積もり直す。新たな完了日を推測で約束せず、開発とは別に最低5作業日の継続利用を確保する。初期性能目標は通常起動15秒以内、ローカル受付p95 1秒以内、一覧/詳細p95 2秒以内、1,000run/10,000event。provider応答は分けて記録する。これらと全体計画の知識寿命・比較/改善・追加adapter等の残工程を保持する。

## 2026-10-12: 計画版64・Codex代替として常用するまで

**完成目標は、日常の開発をNegi-Teamsの通常画面から完結できること。現在は常用合格前。** 最新の実装は[実装状況](negi-teams-implementation-status.md)、受入の証拠は[readiness](negi-teams-readiness.md)を正とする。本節は利用者の「Codexの代わりとして使えるまでの計画」「モデルと担当を後から自由に切り替える設計」「Material 3 Expressiveへの刷新」をまとめた計画更新であり、新しい実装や実作業の成功を追加していない。下の計画版63以前は各時点の記録として保持する。

### 完成した時にできること

日本語で依頼し、必要なファイルや画像を渡し、調査・計画・編集・検証・差分確認を行う。「ここだけ直して」という指摘から修正版を作り、利用者が受け入れた成果を元リポジトリへ反映し、同じ会話で次の作業へ進める。停止・通信断・再起動・更新後にも会話と成果を保つ。日常操作で内部JSONの手修正や残存processの手動処理を必要としない。

モデル名と役割の組合せは、後から設定画面で変更する。同じモデルを全担当に使う構成、一担当で終える構成、調査・実装・レビューを分ける構成を選べる。必要な検証と権限は、選んだモデルと独立して守る。

### 現在地

| 領域 | 確認済みの範囲 | 常用までに残ること |
|---|---|---|
| 実作業 | 一部の通常実モデル経路で編集・固定検証・未受入Reviewまで到達 | 自然文修正、人受入、登録元repoへの反映、同じ会話の続きを含む一巡 |
| モデル切替 | 通常UIで二つの実profileのA→B→A、確定済みTaskの元設定保持を確認。復帰後の新A契約は未開始 | 自由な仕事内容・workflow・policy変更と統括handoffを通常実行へ接続 |
| 自由な五設定 | 型、版付き保存、元出典、Task固定版の準備、独立planner/source認証と実compiler入力検証 | 通常編集UI、実行承認・登録、startup/owner/scheduler/runner/Review、新形式の復旧・移設 |
| 性能・復旧 | 部品の照合と隔離復旧試験、待ち時間の診断 | 通常5分試験の失敗を解消。起動・開始・詳細の待ち時間、復元後の新しい作業を確認 |
| UI・運用 | 共通M3層と一部画面、隔離ブラウザー確認 | 全操作のM3 Expressive刷新、Windows導入/更新、実スマホ、継続利用の受入 |

五設定の保存結果は現在`staged`/`appliedToExecution:false`。新Taskの準備は`registered:false`/`executionStarted:false`である。保存や準備の成功を通常実行の対応済み表示へ変えない。先行の実モデル証拠と合成providerの確認を区別する。

### 開発順と各段階の完了条件

| 順序 | 作るもの | この段階を完了と判断する条件 |
|---|---|---|
| 1 / R1 | 通常起動・開始・状態確認の性能、停止・結果照合・再起動・復旧 | 元の5分試験を通し、失敗→復元→再起動→別の修正を完結する。ACK喪失後に同じ仕事を二重送信しない。対応経路のbackup/restoreも確認 |
| 2 / R2・R4a | 実repo一件の依頼から反映、自然文の部分修正、会話継続 | 通常画面から依頼→実モデル編集→検証→差分→指摘→修正版→人受入→元repo反映→次の依頼を通す。dirtyと元成果を保持 |
| 3 / R3 | 五設定のM3編集と実適用、共通adapter、統括切替、workflow引継ぎ | モデルだけ／仕事・順序だけ／両方／policyだけの四変更と旧版復帰を、通常画面と実dispatchで確認。旧Taskと他projectを保持 |
| 4 / R4 | ファイル・画像、AGENTS/skills、長い会話、project移動、調査・文書 | バグ修正、機能追加、UI修正、調査/文書を同じ依頼導線で行い、指示・参照・成果の版を追える |
| 5 / R5 | terminal/browser/MCPと成果物、必要な並列・worktree・統合 | 実操作と停止・権限を確認。禁止操作を実拒否し、独立二作業、競合、取消、部分失敗、統合後の再修正を通す |
| 6 / R6 | Windows導入/更新、backup/restore、診断、容量、M3全画面、PC/実スマホ | 更新・移設後も元履歴を読め、新しい作業を開始できる。PC/実スマホで確認・修正・停止・再接続を操作し、性能目標を測定 |
| 7 / R7 | 実利用と残障害の修正、常用開始の判断 | 2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入。日常作業を妨げる重大障害が残らない |

R1とR3は独立した範囲を並行できる。R2の実作業一巡を、任意providerや全workflowの完成まで待たせない。試用するtoolの権限境界、使用する実行形式の保存・停止・復旧は、その経路を公開する前に閉じる。R1全体と全体計画の未完了条件は保持する。

### 直近の実装へ渡す単位

| 単位 | 対象と成果 | 前提と検証 |
|---|---|---|
| N1・通常性能 | index/startup、configuration admission、authority/planner読取、Task/Review表示の時間を分解し、同じ操作内の重複を減らす | 先行5分失敗を残して同じ契約で再確認。freshな元出典・開始/終了照合・停止/leaseを保持。重い並行QAを止めて測る |
| N2・五設定編集 | `executionSettingsEditing`/`executionSettingsPage`、setup HTTP/page。任意担当・順序・profile・割当・policyの編集→完全preview→確認→保存→旧版選択 | 既存の認証・同一origin・完全preview承認・版履歴を保持。server catalogから型付き入力を生成。保存/適用待ちを明示し、実行可能に偽装しない |
| N3・新実行接続 | 独立した実行承認/登録reader・writer、Task3 HTTP/index/startup/owner/scheduler/runner/Review | 同じ完全出典と全固定inputを登録前に再確認。準備確認を実行承認へ流用しない。未知形式を旧readerが拒否し、途中保存・ACK喪失・再起動・archive読取を確認 |
| N4・実一巡 | 対応済み設定で実repoの一件を、通常画面から修正・人受入・反映・会話継続まで完結 | N1の使用経路が復旧可能であること。N3完成前でも対応済みV2を使える。既に受入待ちの成果へ人受入を勝手に追加しない |
| N5・自由変更受入 | planner/担当の共通adapter、project別統括handoff、任意workflowの成果引継ぎ、次Taskへの設定適用 | N2/N3後に四変更・旧版復帰・全担当同model・一担当構成・利用不能設定を確認。複数adapter対応は必要なproviderから追加 |

主担当が統合と最終確認を持ち、通常は一領域一writerで進める。保存互換・署名・権限・並行処理の変更には、対象を絞った独立レビューを付ける。各単位の成果は利用者が操作できる機能と未完了条件で報告し、fixture件数を完成率へ換算しない。

### モデルの進化へ対応する設計

[設計版25](negi-teams-model-role-design.md)を実装境界とする。

| 独立した設定 | 後から変更する内容 |
|---|---|
| RoleDefinition | 担当の目的、指示、入力、成果、必要能力 |
| WorkflowTemplate | 担当の順序・依存・context/成果の引継ぎ |
| ExecutionProfile | provider、adapter、account参照、model、型付きparameter |
| RoleBinding | どの担当をどのprofileへ割り当てるか |
| ExecutionPolicy | 編集範囲、tools/network、固定検証、人受入 |

設定はTask→project→全体既定で解決し、確定したTaskへ完全な版を固定する。設定変更は次に確定するTaskへ適用し、実行中/確定済みTaskや過去の成果を再解決しない。統括の変更はidle/停止と結果照合後、出典付き会話を新しいsessionへ引き継ぐ。

モデル名を条件分岐・権限・担当の仕事内容へ埋め込まない。対応済みadapter内で能力とparameter契約を満たす新modelはcatalog/profileの更新で追加し、ソース編集・再buildを不要にする。新providerや未知parameter codec・tool能力にはadapter実装と受入が必要である。現行runtimeはCodex App Serverを利用しているため、別runtimeの対応はそのadapterを追加して確認する。

候補の選択と実際の呼出し/観測を分ける。必要能力が未対応・未確認なら理由を表示し、実行を保留する。モデルが利用不能になった時は、照合後に利用者が新しい設定で再開を選べる。結果不明の仕事を別モデルへ自動再送しない。資格情報はserver側で保持し、設定には参照だけを保存する。

### Material 3 Expressiveを作り替えるタイミング

共通の色・文字・shape・spacing・motion・状態表示を使い、主要操作と情報のまとまりを明確にする。[GoogleのExpressive設計研究](https://design.google/library/expressive-material-design-google-research)と[公式motion仕様](https://m3.material.io/styles/motion)を参照し、本製品の操作へ適用する。

- R1/N1: 起動、停止、接続、結果不明、照合・復旧。
- R2/N4: 会話、契約確認、進捗、差分・検証、修正、受入と反映。
- R3/N2〜N5: 五設定、変更前後の比較、履歴、保存/次回適用/実適用/実観測、統括handoff。
- R4/R5: 添付、成果の版、ツール確認、並列・競合。
- R6: 全画面の統一、Windows導入/更新、PC・実スマホの受入。

各画面はbackend操作と一緒に刷新する。実ブラウザーで操作し、明暗、狭幅、keyboard/focus、読上げ、reduced motion、空/待機/失敗/取消/再接続を確認する。実スマホと利用者の理解は最後に別途確認する。

### 試用開始・常用開始・日程

限定試用は、使用経路の停止・保存/復元・権限を確認し、R2の一件を完結した時点で判断する。対象repo・model・tool・作業種類と制約を示す。常用開始はR7の継続利用とS01〜S12、人受入で判断する。

性能の初期目標は通常起動15秒以内、ローカル受付p95 1秒以内、一覧/詳細p95 2秒以内。provider応答時間は分けて記録する。1,000 run/10,000 eventの容量、測定機と保存先も記録する。先行の長い待ち時間・5分試験失敗・未計測p95を、期限延長や軽い状態表示の成功で合格へ換算しない。

実装期間はN1/N4の実作業一巡とN3/N5の接続難度を実測して更新する。開発とは別に最低5作業日の継続利用を確保する。常用合格後も、全体計画の知識寿命・Jev・比較/改善・追加adapter等の残工程はそれぞれの受入条件で継続する。

## 2026-10-12: 常用開始までの優先順位

**現在は常用合格前。** 完成は、通常画面から日本語で依頼し、調査・編集・検証・差分確認・部分修正・利用者受入・元repoへの反映・同じ会話の続きまでを完結できること。以下の実装順は[実行プラン](negi-teams-codex-replacement-execution.md)の7段階と一致させる。

1. **安定した起動と復旧。** 起動時の重複監査を減らし、通常hostの修正→復元→新しい修正を通す。結果不明・途中crash・ACK喪失の照合を残す。
2. **実repoの一件を完結。** 実モデルの編集とReviewから、利用者受入→反映→会話継続までをつなぐ。自然文の部分修正を含め、限定試用の判断点にする。
3. **モデルと仕事を自由に変更。** 共通adapter/typed parameter、版付きの役割・作業順・profile・割当・権限、project別統括handoffを接続する。
4. **普段の入力と会話。** ファイル/画像、AGENTS/skills、調査/文書、長い会話とproject移動を通常導線で仕上げる。
5. **必要なツールと並列。** terminal/browser/MCPの実操作、禁止操作の拒否、独立worktree、競合・取消・統合後の修正を確認する。
6. **導入・更新・全画面。** Windows導入、backup/restore、保存互換、性能と容量、Material 3 Expressive全画面、PC/実スマホを確認する。
7. **実利用で常用判定。** 2実repo以上・5作業日以上・10完結実Task以上とS01〜S12、利用者受入を揃える。全体計画の残工程も保持する。

対応するモデルを決める設定は、仕事・権限から分離する。優先順位はTask→project→全体既定、Task確定時に各設定版を固定する。既定変更で確定済み/実行中Taskを書き換えず、統括変更は停止/idle・結果照合・出典付き引継ぎを通す。対応済みadapter内の新modelは能力契約を満たせばcatalog/設定更新で追加する。新providerはadapter実装と実経路の受入を要する。[モデル設計](negi-teams-model-role-design.md)のP0〜P5/Pmを使う。

UIは各操作を接続する工程で刷新する。会話・Task・差分/レビューは実作業、モデル設定は自由変更、復旧・導入は保存/運用の工程で仕上げる。共通tokens・type・shape・motion・状態表示を共有し、全画面と実機の受入を最後に揃える。[公式M3 Expressive](https://m3.material.io/get-started)と[Webに適用するmotion仕様](https://m3.material.io/styles/motion)を参照し、keyboard/focus・明暗・狭幅・reduced motionを確認する。

期間は実作業一巡とモデル切替の残工程を実測してから見積もる。最低5作業日の継続利用は別途確保する。試験件数や設定保存の成功を常用合格へ換算しない。現在の実装/実測と次の具体作業は[証拠台帳](negi-teams-readiness.md)を参照する。

2026-10-12 / 計画版63。目標は、普段の開発をNegi-Teamsへ移し、Codexの代わりとして使えること。現在は主要な基盤と一部の通常操作を実装・隔離検証した段階で、常用合格前である。以下に完成までの優先順位、モデルを後から変更できる設計、UIを更新するタイミングを示す。調査基準は `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876` と現在の未commit作業ツリー。先行工程・要件・証拠は後半に保持する。

関連: [完成までの実行プラン](negi-teams-codex-replacement-execution.md) / [モデルと役割の設計](negi-teams-model-role-design.md) / 全体計画 / 要件対応表 / [実装証拠](negi-teams-implementation-status.md)

## 2026-10-11最新: 通常UIの実モデルA→B→Aと自由変更の実装計画

同じ通常hostで、M3設定画面の実装担当をA→B→Aへ変更した。B適用後に開始した旧Taskは元のA、Bから作った新TaskはBの要求/実観測で固定検証・Reviewまで到達した。元A profileへの復帰後、新しいA契約を登録し、workerは開始していない。旧Taskの固定入力17ファイル・元のdirty作業ツリー/HEAD・28既存Python source・登録元repoを保持した。二つの実profileの限定経路の確認であり、人受入・反映・部分修正・統括handoff・自由なrole/template・typed parameter/追加providerは未完了。

Task開始/読取とReview表示には長い待ちがあり、180秒/240秒/60秒/30秒の観測timeoutを保持した。同じTaskとnativeを保持し、完了したPOSTを再送せずGETから継続した。待機時間を増やした成功を性能合格にしない。Browser plugin not availableのためbundled Playwright/既存Edgeを使用し、通常URLの1440pxと375pxのtheme/overflowを確認した。実スマホ・全画面・人受入は未確認である。

**Codex代替として常用開始できるとは、まだ判断しない。** [実行プラン13](negi-teams-codex-replacement-execution.md)と[モデル設計第18節](negi-teams-model-role-design.md)に、typed adapter/parameterの前提ゲート、変更の独立性、旧draft/queue/実行中Task、公開role、R7の代表操作を固定した。R1〜R7、2実repo・5作業日・10実Task・利用者受入を維持する。受入待ちのR2 hostは変更していない。

次は人受入後のR2反映/同じ会話、長い起動/開始/読取の改善、R4自然文部分修正を優先する。自由なparameter/role公開の前にR3の共通契約と版別保存を接続する。

[実証拠・失敗・限界](negi-teams-implementation-status.md)を参照する。

## 常用化の実行順（計画版63）

### 復元した反映・undo履歴の照合

元Task/Reviewへ、署名付きapplication/undo catalogと通常readerのreadonly IOを接続した。元成果、反映確認時の受入、固定checkとJob終了、native/object/undo証拠を照合する。missing phaseは履歴無しとせず、既知の不一致は拒否する。合成・共有readerの重点確認、Python identity、noEmitと同じ保持archiveの元root不在の読取は成功した。先行native試験のsession扱いの失敗も残した。[実ログと限界](negi-teams-implementation-status.md)を参照する。

全capabilityはfalseで、稼働restoreではない。実nativeでの完了済み反映/undo/recoveryのarchive一巡、外部退避object、原projectとtargetの対応、全revision、新authority/index/追記/再起動と復旧UIを続ける。R2〜R7とモデル自由切替、M3全画面/実機、2repo/5作業日/10実Task・利用者受入を保持する。


### 復元Taskの元実行終了と署名付きJob終了を接続

同じimmutable archive sessionで、元owner/3をTask/config/binding/claim/attempt/intentへ結合した。元の署名済み検証から固定コマンドと実際に開始した検証役割を決め、children/finishedと各RSA署名付きJob終了を照合する。合格した検証はJob終了コード0も要求する。保存途中/lock/証拠不足/legacyは保留、既知の不一致は拒否する。現在PIDや保存exe、現在の保存先を使わない。先行重点16件、日時修正後の最終owner八件、共有live readerのnative二件、最終noEmitと同じ保存済みarchiveの最終読取一件は成功した。重複件数を合算せず、元/archive/provider bytes不変・追加turn0を保持する。[実ログと限界](negi-teams-implementation-status.md#2026-10-11-復元taskの元実行終了と署名付きjob終了を接続)。

次は全revision/反映/undo、known no-turn failureと結果照合、必要な外部参照を合成し、新authority/index/追記/再起動と通常復旧画面へ接続する。今回の終了証明を稼働restoreや常用合格へ換算しない。R2の実repo/実モデル一巡、R3のモデル/担当/統括の自由切替、自然文修正、tools/並列、性能・Windows/更新・Material 3 Expressive全画面/実機、2 repo・5作業日・10実Taskと利用者受入を全体条件として維持する。

### 復元Taskと元の実行台帳を同じsnapshotへ接続

元runtime HMAC/index/head/native identityを読む既存処理を、元Taskの固定入力/成果/Reviewと同じarchive sessionへ接続した。64MBの元schedulerを8MBずつ読み、全journalの構造、元work/config/binding/account/policy、claimと検証参照を照合する。改変は拒否し、保存途中/後続の無効化/未対応revision権限は保留する。初回13成功/試験fixtureの1失敗を保持し、正規候補受付へ修正後のruntime四件、最終decoder四件、Task結合二件、Python六件とserver noEmitを確認した。同一停止Taskのbackup→復元→元root退避→archiveだけの照合も1/1・exit0、全archive/original/provider bytes不変・追加turn0だった。native起動後に加えたdecoder事前容量照合は別の最終確認へ分け、全体の稼働restoreへ換算しない。[実ログと限界](negi-teams-implementation-status.md#2026-10-11-復元taskへ元の実行台帳を接続)を参照する。

次は元owner/3と署名付きJob終了を元claim/attemptへ結合し、全revision/反映/undo、必要な外部参照、新authority/index/追記/再起動と通常復旧画面へ接続する。R2の実repo/実モデル一巡、R3の自由なモデル/担当/統括切替と自然文修正、tools/並列、性能・Windows/更新・Material 3 Expressive全画面/実機、2 repo・5作業日・10実Taskと利用者受入を全体条件として保持する。

初回独立監査で別Taskのrevision/pending holdによる不一致検査の抑止を確認し、対象/親IDごとの保留と保留前の既知evidence検査へ修正した。最終TS14/14・server noEmit・保存済みarchiveの最終source再読取1/1はexit0、元/archive/provider全bytes不変・追加turn0。修正前の証拠と指摘を保持し、稼働restoreと常用合格へ換算しない。

### 通常起動と詳細の監査を一括読取へ接続

既存の実行台帳・会話記録の監査を、一回限りのreadonly Python helperへまとめた。元の署名/owner/二回scan/Runtime scopeを維持し、開始runtime→stageと、別processの終了stage→runtimeをfreshに照合する。既存26 Pythonは不変。新読取7件、Python7件、既存paired Authority7件、stage-only3件、OS timeout/mutation1件とserver noEmitが成功した。通常nativeは同じ保持TaskのGET一回までactual exit0、first54.2秒/ready82.4秒/詳細25.7秒、Task/Review/provider全bytes不変・追加turn0。保持版57のready111.7秒/詳細38.7秒との一回の比較であり、p95/起動15秒/詳細2秒の合格ではない。[実ログ・境界・限界](negi-teams-implementation-status.md)を参照する。次は残る照合とnative guardの実行費用を改善し、対応経路の稼働restoreと通常UIの実モデル一巡を閉じる。R1〜R7とモデル自由切替、M3全画面、実機、2 repo/5作業日/10実Task・利用者受入を保持する。

### 直近の性能調査を反映した進め方

同じ保持Taskを通常indexed起動から測ると、変更前はfirst応答70.4秒・ready114.8秒・詳細40.4秒だった。詳細では元Task authorityを8回読み、統括の出典と保存監査にも外部helperの起動費用がかかっている。署名付き受入/取消が反映済みのReviewを一つのreadonly開始・終了確認で読む変更を行い、未反映の決定・revision・binding変更は従来のfresh保存処理へ渡す。最終nativeはfirst70.3秒/ready111.7秒/詳細38.7秒、詳細の元authority load8→6、Task/Review/provider全bytes不変・追加turn0だった。原版とrevision2のread/no publicationを確認し、終了時の元authority不一致は保留する。これは認証回数を減らした部品の進捗であり、起動全体やp95の性能合格ではない。試験の待機枠を延ばした結果も製品の性能合格にはしない。[実測・先行失敗・検証・残件](negi-teams-implementation-status.md#2026-10-11-起動task詳細の性能調査と反映済みreviewの読取)に残す。

次は、before/afterとwriter/provider境界を保持した監査helperのbatch読取または共通実行方式を設計し、起動・詳細・人の決定を通常操作の時間として測る。起動15秒、一覧/詳細p95 2秒、操作受付p95 1秒の初期目標を維持する。性能改善と並行して対応経路の稼働restoreとR2の実repo一件を閉じ、通常画面の日本語依頼→実モデル編集→検証→差分→人の受入→反映→同じ会話の続きへ進む。

モデルの仕事はRoleDefinition/WorkflowTemplate、実行モデルはExecutionProfile/RoleBinding、権限と必須検証はExecutionPolicyに分ける。新モデル追加・担当割当の変更をソース編集なしで行える設計をR2から共有し、R3で設定画面・新Taskの実適用・統括handoff・自然文修正へ接続する。現在の実装が全provider/任意の役割を自由に切り替えられるとは扱わない。Material 3 Expressiveは会話・Task・差分/レビューをR2、モデル設定をR3、復旧・導入をR1/R6で完成させる。R1〜R7と2 repo/5作業日/10実Taskの利用者受入は全体の完成条件として保持する。

### 開発で優先する利用者の操作

次の三つを、通常画面で完結する成果として順に届ける。

1. **復元して、作業を続ける。** 対応済みV2/indexed形式の元Task・成果・会話を読むだけでなく、別領域で新しいTaskを追加し、再起動後も続けられるようにする。compiler・Task台帳・Reviewの残る照合をこの操作へ接続する。
2. **実repoの一件を、最後まで仕上げる。** 日本語の依頼から実モデルによる編集、検証、差分確認、利用者受入、反映、同じ会話の続きまでを通す。会話・作業・差分の画面はこの工程でMaterial 3 Expressiveへ刷新する。
3. **モデルを変更し、「ここだけ直して」と続ける。** 新Taskのモデル変更を設定画面から反映し、自然文の部分修正を同じ導線で仕上げる。統括の引継ぎと追加担当は、その次に接続する。

共通adapter・能力schema・役割とprofileの分離は最初から設計し、R1の復元実装と並行して共通境界を整える。R2を特定のmodel IDに依存する実装へ増築しない。新providerの実装は必要になった段階で共通契約へ追加する。

進捗は「通常UIへ接続済み」「隔離検証済み」「実モデルで確認済み」「利用者受入済み」で報告する。完成率を試験件数から推定しない。開発日数の確約はR2一巡とR3aの実測後に行い、常用判定には別途5作業日以上の実利用期間を確保する。計画版51は計画更新、計画版52は下記R1の資料選択照合を実装・隔離検証した版であり、稼働restoreや常用受入の合格にはしない。

### 目標と現在地

**完成は、Negi-Teamsの通常画面で普段の開発を継続できること。** 日本語の依頼、調査、編集、検証、差分、部分修正、受入、元repoへの反映、同じ会話での続きまでを通す。停止・通信断・再起動・更新後にも成果と会話を保ち、モデルと担当を利用者が変更できることを含む。

現在はTaskの確定・実行・固定検証・Review・反映/undo・設定履歴とM3共有層がある。隔離環境と合成providerの証拠、一部の先行実モデルの証拠は保持する。必要な稼働restore、現在の通常導線での実作業一巡、自然文修正、自由な担当/統括変更、全画面と実機、継続利用の受入は未完了である。新たな実モデル実行や常用合格を、この計画更新の成果として数えない。

現在のV2通常経路は保存済みsetupへの明示opt-inであり、全環境の既定経路として解禁済みではない。設定保存後の再起動待ち、Task選択の実装担当限定、統括の同じ設定での会話rotationも残る。R2で対応経路を通常起動から完結し、R3で保存・適用待ち・実適用・実観測を画面と実行処理で一致させる。

先行R1のplanner工程では対応済み元処理のraw資料・契約/context本文に加え、V2/indexedの元planner署名・提案時のrole/catalog/設定・統括会話とturn出典をarchiveだけから照合した。最終Taskの実装担当overrideも元registryへ束縛する。保存途中や欠損したstage/turnは原文を保持して保留し、改変は拒否する。重点六件・通常登録からのnative archive一件・修正後pure五件とnative追加二件が成功した。重複を合算せず、最終native追加確認の状態と読取順修正前後の証拠は[実ログと限界](negi-teams-implementation-status.md#2026-10-11-元planner出典のarchive照合)に残す。[先行raw証明](negi-teams-implementation-status.md#2026-10-11-元raw資料task契約context本文のarchive照合)も保持する。Knowledge承認/選択・全compiler・全ledger/Review、元資料不足/未対応planner、新index/追記と稼働restoreは残る。実provider/実保存領域/実機/常用受入は今回0。

計画版50では元Knowledgeの完全な承認chain・固定Lesson本文・Task分類とcontext選択をarchive内で照合した。選択後の失効/別Lesson追加でも元選択を保持する。未知処理は元承認を保持して早期保留し、元Windowsの非ASCII path規則が不足する比較も保留する。修正後pure8件（元Pythonとの比較を含む）・native復元1件・server noEmitが成功し、実provider/実機/常用受入は今回0。[証拠と限界](negi-teams-implementation-status.md#2026-10-11-元knowledge承認とtask選択のarchive照合)。全compilerの順位/閉包、全ledger/Review、新index/追記と稼働restoreは残る。

計画版52では、対応済み六source hash/CPython 3.12・optimize 0の元stageについて、必須依存closure・候補順位・role/任意Task除外・依存先全文昇格・14,000 codepointの選択をarchive原文から照合した。元のhistorical Knowledge flagとTask overlayを使い、元候補のbytesが欠ける場合は保留する。pure9件（trusted Pythonとの8変種比較を含む）、隔離native復元四件、修正後の通常indexed起動→Task確定→元root不在のnative archive一件とserver noEmitはactual exit0。[実ログ・先行失敗と修正・証明範囲](negi-teams-implementation-status.md#2026-10-11-元compilerの資料選択と依存closureのarchive照合)を参照する。全Task ledger/Review、新index/追記、外部参照物、復旧UI/性能と稼働restoreは残る。通常起動は合成providerであり、実モデル・実機・常用受入は今回0。

計画版53では、元Task台帳のbinding・実行要求/HMAC・provider観測・固定成果/検証とReviewの署名付き受入/取消/指摘を同じarchive readerへ接続した。照合した台帳入力と操作可能な状態を分け、元signed runtime/scheduler・owner終了、成果修正版、反映/undo全履歴が未照合の場合は保留を維持する。[実ログと制限](negi-teams-implementation-status.md#2026-10-11-元task台帳とreview受入履歴のarchive照合)を参照する。これはR1部品の進捗であり、新index/追記・復旧UIを含む稼働restoreや常用合格ではない。実モデル・実機・常用受入は今回0。

最終の停止fixtureによるnative読取は成功したが、通常操作全体は900秒の試験上限でcancelledとなった。編集・固定検証・受入・指摘の保存は残り、HTTP取消→Task通知→復元の全体成功は未確認である。R1/R2では各操作の受付・照合・保存・通知の時間と保留理由を測り、必須authorityを維持して待ち時間を改善する。試験期限の延長だけで常用合格にしない。

計画版54では、作成済みV2 checkoutを共有worktree親との重複として拒否する通常再起動の不具合を修正し、Review通知の重複準備と最初の接続/台帳readをまとめた。正確な元V2 child・署名済み設定・作成markerだけに例外を限定する。同じTaskの再起動→指摘/取消HTTPは成功し、取消通知と署名を停止後の元root不在archiveでも確認した。全体HTTP試験は最後のTask取得前に420秒でcancelledであり、通常導線と性能は未合格である。起動124秒・Task取得51秒・指摘94秒・取消90秒の一回の観測から、通常操作の待ち時間と実作業一巡を直近の優先項目にする。[実ログ・変更・限界](negi-teams-implementation-status.md#2026-10-11-保存済みv2-taskの通常再起動とreview通知)。実モデル/providerの追加turn・実機・常用受入は今回0。

計画版55では、全human受領書を確認後にfreshなTask台帳を一度読む処理と、Reviewへの保存後にTask/Reviewを一つのreadonly開始・終了確認で表示する処理を接続した。後続の取消受領書が不足する場合に受入だけを部分追記しない回帰と、終了時のauthority不一致で受入表示を保留する回帰を確認した。Knowledge作成時の不要な関連一覧も省き、現在成果と署名付き指摘の確認は維持する。初回nativeは保存監査APIの短いtimeoutを重ね、180秒以内に起動確認を得られなかった。監査応答10〜14秒を受けて各応答を待つ別確認は起動とTask/Review取得・指摘POSTまで進んだが、正常nullのQA期待値で停止した。続く別driverは保存済み指摘を再送せず、元署名/候補、同じ取消IDのretry、最終Task表示まで228秒で完結した。元取消key一件、追加provider turn0を確認した。続行の起動117秒・Task取得35/34秒・取消retry31秒は一回の値であり性能基準は未達。[実ログと残件](negi-teams-implementation-status.md#2026-10-11-同一task表示とreview通知の照合削減)。先行全体試験の失敗を別driverの成功で置き換えず、稼働restore・実モデル一巡・常用合格を成功扱いにしない。

計画版56では、cookie認証の軽いhost観測を通常M3画面へ接続し、通信接続と実行準備を分けた。手動/画面復帰の再確認、timeout/切断の保留、draftとstopの保持を確認した。通常UIは元々full storage auditを呼んでいないため、Task詳細遅延の解消とは扱わない。同一保存Taskの通常起動で監査中の観測は2〜6ms・full audit5.5秒、first71秒/ready161秒でcold startupは未達。1440/320pxの明暗・再接続・入力focusを確認し、QA driverの二つの失敗と最終表示だけの続行成功を保持する。[実ログと画面](negi-teams-implementation-status.md#2026-10-11-m3起動状態と軽いホスト観測)。次はlistener前の起動/モデル準備とTask詳細の必須照合時間を測り、通常UIの実モデル編集から同じ会話の続きまでを閉じる。R1稼働restore・R3自由なモデル/担当/統括切替、自然文修正・tools/並列・Windows/更新/M3全画面/実機・2 repo/5作業日/10実Taskの全体条件を保持する。実モデル追加turn・実機・常用受入は今回0。

### 届ける単位と判定

| 順序 | 実装する単位 | 利用者が得る成果・合格条件 |
|---|---|---|
| 1 / R1 | 停止・結果照合・再起動・更新互換、必要なbackup/restore、待ち時間の改善 | 会話・設定・Task・Review・Knowledge・必要な外部undo参照を保存し、別領域で復元できる。元署名/資料の照合、新しいindex/authority、新規追記を通す。結果不明を再送せず、復旧操作と保留理由が画面から分かる |
| 2 / R2 | 通常画面の実作業一件を完結 | 実repoのバグ修正等を、依頼→計画/契約→実モデル編集→検証→差分→利用者受入→元repo反映→同じ会話へ戻る順で通す。dirty保護、競合保留、停止/ACK喪失、別確認のundoも確認する |
| 3 / R3a・R4a | 実装モデルの選択と自然文の部分修正 | 全体/project/Taskの設定を次のTaskへ反映し、二つの実profileの要求/実観測を比較する。「ここだけ直して」から元成果→指摘→修正版→再検証→受入を通常導線で完結する |
| 4 / R3b・R4 | 統括の切替・作業構成・日常入力 | 停止/idleと結果照合後、出典付き会話を新統括へ引き継ぐ。一担当・逐次・必要な調査/レビューの構成、指示、contextと引継ぎを版付き設定で選ぶ。ファイル・画像・AGENTS・skillsを実入力へ接続する |
| 5 / R5 | terminal・browser・MCP・成果物と並列作業 | 実操作、許可、停止、成果を追える。禁止操作を実拒否し、独立worktreeの並列、競合統合、取消と部分失敗を扱う。利用するtoolの権限境界は、そのtoolを試用する前に通す |
| 6 / R6 | Windows導入・更新・診断・性能・M3全画面 | 起動/更新/復元を通常操作で行う。PCと実スマホで会話・レビュー・修正・停止・再接続を操作する。受付p95 1秒、一覧/詳細p95 2秒、通常起動15秒を初期目標として測定し、1,000 run/10,000 eventの容量を確認する |
| 7 / R7 | 実プロジェクトで継続利用 | 2実repo以上・5作業日以上・10実Task以上。バグ修正、機能追加、UI修正、調査/文書、差戻しを含め、S01〜S12と利用者受入を揃える。データ消失・二重実行・成果取り違え・通常の復旧不能等の重大障害が残る場合は常用開始しない |

最初の限定試用は、R1の対応経路の保存/復元・停止・権限を確認し、R2の一件を完結した時点で判断する。対象repo・作業種類・利用するtool/モデルを明示する。**日常開発の候補はR3〜R6、常用開始はR7で判断する。** 限定試用中に未対応の操作を有効にしない。旧履歴の欠損・未対応形式は元bytesと保留理由を残し、当時の内容を後日の資料から補わない。R1全体の残件は残件として保持する。

### 次の作業と工程の区切り

直近は、通常のTask詳細・指摘/取消・結果通知の待ち時間を測り、freshな元authorityと現在状態の確認を保って同じreadonly操作内の重複を減らす。受付・照合・保存・通知・表示を区別し、軽い起動状況表示と重い保存監査を分ける。表示を実行許可のauthorityには使わず、操作の開始時には元の照合を行う。外部compilerの起動回数と各入出力を計測して共通実行の改善を選び、署名・現在入力の開始/終了確認を省かない。取消後の最後のTask取得まで通常画面で完結する。停止・結果不明・再起動から戻る導線を揃え、R2の実repo一件を通常起動から実モデル編集・受入・反映・同じ会話の続きまで通す。R1の未接続の元signed runtime/scheduler・owner終了、成果修正版とprovider照合/operation承認、反映/undo履歴、外部参照物、新index/authorityと追記、復旧UIを含む稼働restoreも保持する。元資料不足/未対応形式は保留理由と元資料を保持し、一般化した旧形式の復旧、追加provider、最大容量への拡張は対応経路の試用と並行して進める。全体要件と常用受入は維持する。

各単位は「実装→変更に応じた検証→通常UI接続→実経路/利用者確認」で閉じる。成功済みの検証は、新しい変更や残る具体的なリスクがない限り繰り返さない。部品試験数を完成率に換算せず、利用者が完結できる操作を進捗として示す。R2一巡とR3a切替/修正の実績から残工数を再見積もりし、R7の最低5作業日は開発期間とは別に確保する。

### 直近三つの実装パケット

| パケット | 成果物と終了条件 | 次へ渡すもの |
|---|---|---|
| A: 復元して作業を続ける / R1 | 対応経路のTask・会話・Review・Knowledge・設定を別領域へ復元し、元成果の確認と新Taskの追記、再起動を通常の復旧画面から行える。元repoが必要な操作は必要なrepo/undo参照も照合する | 対応する保存形式、保留となる履歴、復旧方法と実測待ち時間 |
| B: 通常画面で実開発を一巡 / R2 | 実repoの一件を依頼→計画→実モデル編集→検証→差分→受入→反映→同じ会話で続ける順に通す。別確認で停止/結果不明/dirty競合/undoを確認する | 限定試用の対象repo・作業・tool・モデル、利用者が完結できた操作と残件 |
| C: モデルを選び、ここだけ直す / R3a・R4a | 全体/project/Taskの割当を画面で変え、二つの実profileで新Taskの要求と観測、旧Taskの元設定保持を確認する。自然文の部分修正→再検証→再受入を同じ会話から行う | 日常開発の候補へ進める判断とR3b〜R7の再見積もり |

Bの画面構成・M3共通部品・model adapterの共通契約はAと並行して整備できる。復元後の操作解禁と実repoの限定試用はAの対応経路を確認した後に行う。各パケットの開始時に対象と終了条件を固定し、結果を実装状況と受入台帳へ残す。

計画版49は実装順と設定変更の受入条件を整理する文書更新であり、新しい実モデル実行・稼働restore・常用合格の証拠ではない。

### 後からモデルと仕事を変更する設計

以下を別々の版付きデータとして持つ。具体的な型と現在の未接続箇所は[モデル設計](negi-teams-model-role-design.md)に集約する。

| 設定 | 利用者が変更できる内容 |
|---|---|
| 論理役割・作業テンプレート | 目的、担当への指示、依存順、渡すcontext、成果と引継ぎ。一担当/逐次/必要な並列の構成 |
| 実行profile | provider、adapter版、model ID、対応する推論設定、context/入力能力、account参照 |
| 割当 | どの役割にどのprofile版を使うか。優先順位は **Task→project→全体既定**。同じモデルを全役割に割り当ててもよい |
| 権限・検証 | 編集範囲、tool、network、承認、必須検証、共有枠。モデルの選択と分離してサーバが強制する |

新設定は次に確定するTaskへ適用し、元Taskの設定と要求/実観測は保持する。実行中の変更は停止・結果照合・引継ぎを経る。対応済みadapterで扱える新model IDはcatalog/profileの設定更新で追加できる設計にし、統括とworkerの両方に同じ境界を使う。新providerや未対応能力はadapter実装と検証を必要とする。推論設定を持たないモデルも表現し、必要能力がない場合は理由を表示する。設定保存だけで実適用を成功扱いにせず、無断のモデル代替や結果不明の自動再送をしない。

### Material 3 Expressiveの適用時期

共通tokens・文字・shape・motion・状態表示・navigationを土台に、**R2で会話/作業/差分、R3でモデル/担当設定、R1/R6で復旧/導入、R6で全画面を仕上げる。** 既存M3共有層を使い、機能の通常導線への接続と一緒に旧ebi-teamの画面構成を置き換える。PCは会話と作業/差分を並べ、狭い画面は主操作へ集中できる配置にする。

色・形・大きさ・動き・まとまりで主操作と状態を示す方針は[GoogleのM3 Expressive設計資料](https://design.google/library/expressive-material-design-google-research)に沿う。コード/長文の可読性、明暗、focus、読上げ、reduced motion、通信断、保存中、320px/375pxと実機のsafe-area/keyboardを各導線で確認する。全画面のM3置換と利用者による操作確認を常用開始前に完了する。

先行の計画版46は開発順と設計判断を整理した文書更新である。計画版47では上記のR1部品を実装・隔離検証した。どちらも実provider・実機・利用者受入の新しい成功証拠にはしない。以下の計画版45以前の詳細、M0〜M7/CR、Phase 0〜8、NT-001〜075、S01〜S12の範囲と証拠を保持する。

## 計画版45までの実装に基づく詳細

### 完成の定義と現在地

日本語で依頼し、調査・編集・検証・差分確認・部分修正・成果反映まで同じ会話から進められること。停止・通信断・再起動から戻れて、モデルと担当を自分で変更でき、既存の作業を保護して日常開発を続けられることを完成条件にする。

到達点を三つに分ける。**限定試用**はR1で使用経路の復元・停止を揃え、R2の実作業一件を通常画面から完結した時点。**日常開発の候補**はR3〜R6のモデル切替・差戻し・tools・導入と実機確認が揃った時点。**Codex代替としての常用開始**はR7の実プロジェクト継続利用と利用者受入を満たした時点で判断する。部品の試験成功数を総合完成率へ換算しない。

現在は契約・実行・レビュー・反映/undo・設定保存の基盤とM3の共有層がある。直近の実装では起動時の結果照合を一つのfreshな復元へまとめ、最初の統括への通知表示だけで検証済みの履歴を使う。復元後の通知保存失敗は再照合し、その後の統括起動とprovider入力のfresh照合は維持する。最終source/buildの新しい通常compiled/indexed/実Windows Jobの合成試験で、二設定のworker完了→再起動→両Taskの成果・要求/観測・元registration/journal bytes一致・追加turn0まで成功した（actual exit0、約1,426秒）。初期統括起動は約86秒、再起動の結果復元は約44.6秒で、通常起動15秒やp95性能の合格にはしない。元Task/署名と先行失敗fixtureを保持し、実モデル・利用者一巡・常用合格にはしない。[最新の実装・検証・残件](negi-teams-implementation-status.md#2026-10-11-起動時の結果復元を一本化し二taskの再起動を確認)を参照する。

新規V2 Taskの承認へ、読み取り処理の6モジュール・原compile filename・Python runtimeを保持するmanifest参照を承認署名へ固定した。更新後の元処理による再照合、欠落/改変/非対応runtimeの保留、新規承認の保存コード必須、元設定と署名を保った再開を隔離検証した。現在のwriterだけが公開を担う。保存コードを持たない旧承認は従来の照合/保留を維持し、自動補充・再署名をしない。これは更新互換の一部であり、アプリ全体の更新、Knowledge、backup/restore、実モデル・実利用者の合格ではない。[今回の証拠と限界](negi-teams-implementation-status.md#2026-10-11-taskの元compiler保持と新規承認の更新互換)を参照する。

Knowledgeの保存済みsetupへの接続、V2 Reviewの指摘候補化、承認済みLessonのTask選択と実行前確認を実装した。Task確定時に元Lesson全文・署名済み承認履歴・選択contextを固定し、後日追加したLessonを旧Taskへ混入させない。過去の読取/承認再照合は元bytesを認証し、新しい準備/provider操作は現在の失効・原資料版・適用条件を確認する。失効前の成果・修復・反映/undoを読む経路を保持する。保守起動では鍵を作らない。合成providerと隔離Git/実署名による確認であり、実モデル・利用者受入・backup/restoreの合格ではない。[今回の証拠と限界](negi-teams-implementation-status.md#2026-10-11-taskのknowledge選択固定と実行前失効確認)を参照する。

停止中のsetupと、設定の全履歴に登録されたVaultを保存し、別の場所へ `archive_only` として取り出すCLIを実装した。設定履歴に加え、元の署名とlogical参照を保持する会話・依頼・応答の専用readerを追加した。元のsetup/Vault/repoが使えない場合、完全に未公開のturn directory、欠損したstage、送信前停止と応答保存後の確定待ちを扱う。署名付きruntime intentとschedulerの全Masterを照合し、未対応のV2 revision authorityでは生の履歴を保持して状態を保留する。これは履歴読取の基礎である。Task/Review/Knowledgeの移設読取、新index世代、新規追記、外部repoの参照物、通常UIと高容量の性能を含む稼働可能なrestoreは未完了で、R1全体の合格にしない。[実ログ・残件](negi-teams-implementation-status.md#2026-10-11-別領域の会話依頼応答を元署名で読む)と[操作・制限](negi-teams-backup-archive.md)を参照する。

今回、Task/Reviewの移設読取に必要なnative sessionと署名証跡readerを追加した。読取中は全archiveを変更/削除拒否で保持し、終了時の全再照合と実child終了まで待つ。元のhuman/実行/修正/planner/反映/undoの署名方式を通常readerと共有し、元root不在でも固定済みReview内容を照合できる。既定human証跡24KB、V2 planner96KB、期限と読取後の失効を確認した。重点3件と通常reader回帰7件、server型検査/外部emitはactual exit0。これは合成Task binding/stateを使う部品検証である。元承認・全ledger・plannerの会話出典・Knowledge・保存compiler inventory、Review受入/取消を含む完全なTask archive readerは未接続で、稼働restoreや実利用者受入の合格にしない。[今回の証拠と次の単位](negi-teams-implementation-status.md#2026-10-11-task証跡と固定reviewの移設読取基盤)を参照する。

今回、元設定・model pin・source/plan/proposal/context等の承認候補を照合するpure処理を通常authorityから抽出した。隔離した元rootを移動した後も、staged Knowledge/旧形式の候補が元署名のdataとpreview hashを再現する。署名・plannerの会話出典・全ledger・Knowledge/compiler inventoryの完全なarchive認証は別に接続する必要があり、このcandidateだけでは操作を許可しない。主画面はM3共有primitiveとworkspace配置を整理し、最終ビルドの1440px/320px、明暗・会話・検索・drawer・再接続・取得失敗からの復帰を合成HTTP/WSで確認した。実モデル・実保存領域・実機・利用者受入は今回0。[実ログと修正した回帰](negi-teams-implementation-status.md#2026-10-11-元承認の比較処理とm3主画面の整理)を参照する。

### 開発する順序・成果・合格条件

| 順序 | 届ける成果 | 次へ進む条件 |
|---|---|---|
| 1 / R1・R2 | 保存・再起動の既存成果を維持し、更新互換・Knowledgeの照合・最低限のbackup/restoreと長い待ちを閉じる | 二Taskの再起動成功に加え、更新前のTaskと元設定を読める。必須/選択資料の変更・改変は拒否する。隔離した復元試験で成果・会話・設定を保持し、試用経路の停止・復旧を確認する |
| 2 / R2 | 普段の画面から一件を最後まで終える | 依頼→契約確認→実モデルの編集→固定検証→差分→利用者受入→元repo反映→同じ会話への結果を通す。競合時の保留、別確認のundo、応答喪失からの復帰を確認する |
| 3 / R3a・R4a | モデル変更と「ここだけ直して」を使えるようにする | 全体/project/Taskの設定、二つの実profile、設定履歴と復帰を確認する。元成果→自然文の指摘→モデル修正版→再検証→受入を同じ会話で完結する |
| 4 / R3b・R4 | 統括の切替・担当構成と日常入力を完成する | 出典付き会話引継ぎ、一担当/逐次/読取担当の実dispatch、ファイル・画像・AGENTS/skills/contextを確認する。画面に公開する役割は実行まで接続する |
| 5 / R5 | 普段使うツールと必要な並列作業を接続する | terminal・browser・MCP・成果物の操作、停止と結果を追える。禁止操作の実拒否、独立worktree、競合時の統合・取消・部分失敗を確認する |
| 6 / R6 | 導入・更新・復元・性能と全画面の使い勝手を整える | Windowsの起動/更新、backup/restore、診断を確認する。PCと実スマホで会話・停止・レビュー・差戻し・再接続を操作できる。段階別の待ち時間を測り、試用時に決めた基準を満たす |
| 7 / R7 | 実プロジェクトで常用可否を判断する | 2 repo以上・5作業日以上・10実Task以上でバグ修正、機能追加、UI、調査/文書、差戻しを通す。必須gateと利用者受入を揃え、二重実行・データ消失・成果取り違え・通常の復旧不能を閉じる |

順序は依存関係に従う。使用するtoolの権限境界と最低限のbackup/restoreは、そのtool・実repoを使う試用より前に閉じる。未知の旧lock全般の復旧や追加providerの完成を、一件の対応経路の完成まで待つ条件にはしない。R2の通常一巡とR3aの実適用にかかった実績から残工程を再見積もりする。R7の5作業日以上は開発期間とは別の利用観測期間である。

新しい二Taskの再起動比較は先行の最終buildで成功した。元compiler保持と今回のKnowledge選択/実行gateを維持し、次は最低限のbackup/restoreを閉じ、R2の実モデル・利用者一巡を進める。先行の失敗fixtureと元署名は保持し、今回の新環境の成功を元失敗の原因確定や復旧へ置き換えない。初期の統括起動約86秒、結果復元約44.6秒、Task読取の30秒前後の照合失敗2件を記録した。受付/一覧/詳細と起動の待ちも、freshな権限・変更検知を維持して改善する。観測期限延長・元Task再送・旧署名の再作成は行わない。第5節の初期性能目標（受付p95 1秒、一覧/詳細p95 2秒、通常起動15秒、1,000 run/10,000 event）を保持し、今回の重なる合成計測を性能合格には使わない。

Knowledgeの選択/実行gate、停止中backupと設定履歴、会話/依頼/応答の移設readerを進めた。次は元の署名bytesを変えず、Task/Review/Knowledgeのlogical参照とphysical配置を分離する。live authorityや保存compilerを実行せず、元承認・planner・全ledger evidence・Review受入/取消・Lesson選択を認証する。外部repoのundo退避object等の参照物を揃え、旧indexを再利用せず、新しいindex世代と新規追記を検証する。大量履歴は全snapshot cloneによるscheduler replayの時間/RSSを実測・改善し、少数fixtureの成功を容量/性能合格へ使わない。復元履歴の読取を実行・反映・undoの許可へ換算せず、新しい操作は明示した新authorityで開始する。稼働可能なrestoreを必要な範囲で閉じた後、R2の実モデル・利用者一巡とM3メイン画面へ進む。モデルと担当の自由な変更、統括handoff、自然文修正、tools/並列、Windows導入/更新・実機・性能、R7の継続受入を完成条件として保持する。

Task証跡reader、固定Reviewのmapped IO、元設定履歴のshared reader、元承認のcandidate比較と署名/固定入力/compiler inventory readerを再利用する。今回、元sourceの宣言行と固定contract/proposal/plan、contextの必須・任意資料を元bytesへ照合する内部readerを接続した。通常処理の元path pin・現在Vault全export・live staging比較は保持する。これは宣言された資料とcontextの参照照合であり、当時の必須資料全体、本文の再構成、Task全体の意味検証は保留である。[今回の実ログと限界](negi-teams-implementation-status.md#2026-10-11-元taskのsource固定contractcontext資料のarchive照合)を参照する。

新規承認時の全候補資料inventoryをcompilerのbefore/after fence内で捕捉し、元staging authorityとhuman承認へhash付き参照を固定する処理を接続した。current資料とhistorical Knowledge/virtual Task置換後のeffective資料、required seed・依存closure・任意contextを分ける。新規preview/confirmは全候補のfreshな一致、署名済みTaskの再読は元inventoryと参照資料の一致を要求し、後日追加した無関係なTaskを旧承認へ混入させない。これは署名されたproducer metadataの検証であり、元raw資料全体の独立parser検証ではない。旧Taskの不足は元bytesと保留理由を維持し、再署名しない。

対応済みの元source hashとCPython 3.12に限り、raw資料parser・Task本文契約・記録済みcontextのrenderingを接続した。候補順位/Knowledge選択と全compiler意味は未認証である。必要なraw資料が欠ける旧Taskは元署名と不足理由を保持し、後日のVaultから推定しない。次はplannerの会話出典、Knowledge承認/選択、全compiler、全ledger evidenceとReview受入/取消を合成する。完全なTask readerを公開する前に各callbackを揃え、欠落/未対応は理由付き保留にする。保存Pythonをarchive内で実行せず、旧rootや現在の設定へfallbackしない。最低限の復元と通常一巡へ必要な単位を優先し、追加providerや最大容量への拡張は対応経路の試用を妨げない順序にする。

元設定履歴は、通常処理と共有する署名・hash・版・model registryの照合へ抽出し、archive全体を保持する同一session内の元logical rootと元鍵で読む経路へ接続した。旧設定CLIの結果形式と実行/反映/undo不可を維持する。今回、そのsessionへ元human Task承認・固定入力・保存compiler inventoryを接続した。元署名と元model pinを照合し、通常Task storeと同じ24KB上限を使う。compilerの六sourceとmanifestのhashを読むが、保存Pythonは実行せず、未知runtime情報も保留のまま保持する。次はsource/contract/contextと当時の依存資料集合、Knowledge、planner出典、compilerの意味検証、全ledger/Review受入を順に合成する。署名の一致、参照bytesの一致、Task全体の意味検証をそれぞれ確認し、一部分だけで完全なTask認証として公開しない。[今回の実ログと限界](negi-teams-implementation-status.md#2026-10-11-元task承認固定入力compilerのarchive読取)を参照する。

元Taskが参照した資料の集合と、Task確定当時の必須資料の網羅性は別に確認する。復元時点のVault全体や `sourceNotes` だけを当時の全資料の証明にしない。元inventoryまたは署名済みの依存集合が必要な判定に欠損があれば、生の履歴を保持して理由付き保留にする。旧Taskの再署名や保存Pythonの実行で不足を埋めない。

### Material 3 Expressiveへの作り変え

最初に共通の色・surface・文字・形・余白・motion・状態表示とナビゲーションを整える。次にR2の会話・作業一覧/詳細・差分/レビューを更新し、R3でモデル設定、R1/R6で復旧・導入画面へ展開する。メイン画面を含む旧ebi-teamの導線の置換を常用開始前の必須成果にする。既存の個別M3画面は共通部品へ統合する。

主画面の旧style.cssの色とcontrolをM3 token aliasへ移し、expressive.cssの重複したshell/registry/chat primitiveを整理した。共有層は色・theme・control・focus・navigationを、画面側は機能状態とworkspace配置を担う。PCの作業一覧と狭い会話の最終ビルドをブラウザーで確認し、抜けた段組みと元幅への伸長を修正した。再接続時の下書き、権限付きnavigation、mobile drawerのfocus/inert、HTTP/WSの機能コードを保持する。差分/Review・設定・復旧等への展開、実端末/資料の回帰、実機と利用者の操作受入は引き続き必要であり、主画面の合成確認を全画面完成へ換算しない。

PCは会話と作業/差分を並べて扱い、狭い画面は一つの主操作へ集中できる構成にする。主操作、進捗、保存中、要判断、保留、失敗を見分けられるよう、色・形・大きさ・動き・まとまりを使う。この適用方針は[GoogleのM3 Expressive設計資料](https://design.google/library/expressive-material-design-google-research)に基づく。コードと長文は読みやすさを優先し、明暗・keyboard/focus・読上げ・reduced motion・再接続・保存状態を各画面の合格条件に含める。ブラウザー確認と実機/利用者の受入を分けて記録する。

### モデルを固定しない実装契約

役割の責任、作業テンプレート、実行profile、割当、provider adapter、権限・必須検証を分離する。割当は全体既定→project→今回のTaskで上書きし、同じモデルを全役割へ使う構成も許す。対応済みadapterの新model IDと推論設定はcatalogと設定データで追加できるようにする。新providerや未対応の実行能力にはadapterの実装・検証が必要となる。

役割の目的・指示・依存・引継ぎも版付きテンプレートとして利用者が変更できるようにする。model名で作業分解を分岐しない。必要なtool、画像入力、構造化出力、context量、推論設定の有無はmodel/providerの能力catalogで判定し、未対応の設定を補完して実行しない。資格情報はaccount参照で管理する。切替の受入では、二つの実profile、同じmodelの全役割割当、旧版復帰、推論設定なしmodel、利用不能model、統括だけの引継ぎを確認する。

設定変更は次に確定するTaskへ適用する。確定済みTaskは元の設定版と要求/実観測を保持し、進行中の切替は停止・結果照合・明示した引継ぎで扱う。既存統括の切替には会話引継ぎを伴う専用操作を作る。モデル廃止・能力不足・設定不一致では理由を表示し、結果不明の作業を別モデルへ自動再送しない。現在の実行接続はCodex App Server経路であり、追加providerの実行対応は未完了である。[設計版13](negi-teams-model-role-design.md)に変更の分類と受入条件を示す。

各成果は設計・実装・合成試験・実provider・ブラウザー・実機・利用者受入・継続利用を別に記録する。限定試用と常用開始を分け、現在の失敗ログ、保存済みTask、元署名、未commit作業を保持する。

### 直近の開発を実装へ渡す単位

| 単位 | 作るもの | 終了条件 |
|---|---|---|
| A / 更新と復元 | Taskが参照した処理版の保持、Knowledgeの承認/選択条件、停止中のbackupと別領域へのrestore | 更新前のTaskを元署名・元設定で照合する。欠落/改変/非対応runtimeは理由付き保留。復元後の会話・Task・Review・設定を確認し、元の実行権限が有効かを別に照合する。単なるファイルコピーをundo権限の復旧へ換算しない |
| B / 普段の一巡 | 通常起動と主画面から、依頼→実モデル→検証→差分→受入→元repo反映→会話への結果を接続 | 小さな実作業一件を手作業の内部データ編集なしで完了。dirty/競合は保留。停止、再起動、応答喪失から同じ成果へ戻れる。会話・作業・差分/受入画面のM3刷新をこの単位へ含める |
| C / 切替と再修正 | 二つの実profileでの設定適用と履歴復帰、自然文からの修正実行 | 新Taskだけ新設定を使い、既存Taskは元設定を保持する。成果A→指摘→実モデルの成果B→再検証→利用者受入を同じ会話で通す |

Aの元compiler保持とKnowledgeの一覧/指摘候補保存・選択/実行gateを実装・隔離検証した。backup/restoreは残件であり、Bの実repo試用前に必要な範囲を閉じる。復元は停止中の完全な保存単位を扱い、元署名の照合、保存領域の識別情報とindexの再構築、別領域での旧会話/Task/Review/設定の読取と新規追記を確認する。単なるコピーは稼働可能な復元としない。大きい単位は所有ファイル・依存・検証を固定した小さなpacketに分ける。各packetで利用者に見える操作を届け、対象を広げる前に一件を完結する。過去の合成試験や一部の実モデル実績を、この新しい通常一巡の受入へ流用しない。

### 後から変更できるものと切替の順序

完成時の設定画面は、役割の作業目的/指示、作業テンプレート、provider/model/推論設定、全体/project/Taskの適用範囲、変更履歴と復帰を扱う。テンプレートは一担当、逐次担当、独立した読取/確認担当から始め、並列編集はR5の統合確認後に公開する。

- **実装担当の変更:** 次のTaskの確定前にprofileを選ぶ。保存した設定の変更前後と、実行に使う設定を画面で確認できるようにする。
- **そのTaskの統括変更:** 計画を作る前にprofileを選び、必要な会話引継ぎ/新threadを完了して、その統括で計画を生成する。計画済みTaskの統括名だけを後から書き換えない。
- **既存の統括会話の変更:** projectの将来Task設定とは別に、停止/idleと結果照合→出典付き引継ぎ→新threadの実設定確認を行う専用操作を作る。
- **新modelの追加:** 対応済みadapterではcatalog/profile設定で登録する。推論設定を持たないmodelも表現し、入力形式・context・tool・出力能力を確認する。現在のeffort必須の経路はschemaとreader/runnerを更新する。
- **新providerの追加:** adapterのcatalog・認証参照・dispatch・実観測・停止・再開・復旧・tool権限を接続してから候補へ出す。登録できる文字列と実行対応を区別する。

完成時は保存済み設定を安全に照合し、次の新規Taskへ画面から適用できるようにする。現行の保存後再起動待ちは解消する対象とし、resident統括は専用引継ぎで扱う。設定版を固定した既存Task、必須検証、権限、共有実行枠は保持する。詳細と切替の受入ケースは[モデルと役割の設計](negi-teams-model-role-design.md)へ集約する。

### 常用開始までの進捗と日程

限定試用の開始、常用開始、全体計画の完了を別に判断する。常用開始は第5節のS01〜S12、2 repo以上・5作業日以上・10実Task以上、実provider/実機/利用者受入を揃えて判断する。重大な未解決障害が残れば件数を満たしても開始しない。

各工程では実装、合成試験、実provider、ブラウザー、実機、利用者受入、所要時間/手戻りを記録する。通常の受付/一覧/起動とprovider待ちを分けて測り、第5節の初期性能目標を維持する。BとCの実作業に要した時間で残工程を再見積もりし、R7の最低5作業日は別に確保する。現時点で完成日や総合完成率は確定しない。

計画版34は文書を整理した。計画版35では新規V2承認の元compiler保持を実装・隔離検証し、backup/restoreの必要な保存単位と再構築の境界を調査した。backup/restore、統括切替、追加provider、UI全面改修の完成記録ではない。実モデル、実機、利用者受入は今回行っていない。

## 計画版28までの実装・検証記録

最新の新しい通常compiled/indexed/実Windows Jobの合成試験では、二つの設定のworkerを認証HTTPで`ready_for_review`・保存完了まで観測し、要求model/effortとの一致を確認した。二件目のplannerも送信された。ただし再起動後の最初のTaskがstaging authorityの不一致で照合保留となり、全体はactual exit1（約1,220秒）。二Taskの再起動前後比較・実profileでの一巡・常用性能は未完了。元署名と失敗fixtureを保持する。段階別のinclusive計測は重なりがあり、合算や性能合格へ使わない。

先行試験では最初のTaskは完了したが次plannerの180秒観測上限で失敗し、actual exit1（約790秒）だった。当時の未送信ACK理由は未記録のため確定しない。今回の進捗で先行の失敗記録を取り消さない。

元fixtureの起動保留は、実行前のconfiguration admissionが残したoperationなしのwriter lockで説明できた。Windowsの新しいadmissionだけをCREATE_NEW/DELETE_ON_CLOSEの親process所有leaseへ変更し、今後のNode中断ではOSが自分のfile objectだけを解放する。用途不明/出版writerの旧lockは保持し、旧fixtureの復旧は成功扱いにしない。source/compiledのnative故障試験、既存の設定競合、通常起動の接続を別に記録した。[最新の変更・失敗・限界](negi-teams-implementation-status.md#2026-10-10-照合ロックのprocess寿命と通常一巡の段階別計測)を参照する。

段階別ログから、結果publicationが約84秒native storageを保持し、別scopeの状態読取が30秒ずつ待つ競合を確認した。同一scopeのscheduler再入は成功しており、この箇所を自己deadlockとは扱わない。今回、V2の一つの読取でconnectionとjournal replayを入口/出口の二回の認証にまとめ、scope終了・nested escape・並行callはfresh照合へ戻す。incoming appendとprovider前後の照合は保持する。ブラウザー再接続は保存済みの通知を読み、全Taskの結果publicationを繰り返さない。起動時と新しい統括入力の結果contextは引き続き現在sourceへ照合する。実装・重点試験と通常二profileの観測結果は[最新の証拠](negi-teams-implementation-status.md#2026-10-10-task読取の認証scopeと通知の復元)へ記録する。

次はV2 overlayのContext Pack任意選択から兄弟Taskを除き、後から別Taskを追加しても元のpackを照合できるようにする。mandatory/明示requiredのTask、任意Spec/Lesson/Policy、compiler/knowledge authorityと厳密な元署名比較は保持する。通常/legacyのpack仕様は変えず、新しい二Task・再起動と資料変更時の拒否を確認する。旧署名の再作成や元Taskの再送で成功へ置き換えない。その後、結果source/Review/contextの重複と共有保存待ちを減らし、R2の実モデル・利用者一巡を閉じる。モデルの役割分離・設定版固定とMaterial 3 Expressiveの段階導入、R1〜R7の完成条件は保持する。

先行段階で、Task詳細へ要求した実装設定と署名照合済みの最新観測を分けて表示した。通常indexed/実Windows Jobの合成worker試験は最初の完了・検証・Reviewファイル保存まで進んだが、API終端観測が5分の試験上限を超えactual exit1。元Taskの再送なしで開き直す観測も180秒の起動上限を超えた。二つのprofileと再起動後の比較は未完了で、成功扱いにしない。通常一巡の終了保存・結果context・起動の待ち時間をR2の優先課題として調査し、実行契約を延長して性能合格とは扱わない。[証拠と残件](negi-teams-implementation-status.md#2026-10-10-実装担当の要求設定と実行観測の表示)を参照する。

調査で通常起動の同一Review再接続を除去した。最新compiledの新しい隔離試験で必須接続一回と未照合providerの開始保留を確認したが、元fixtureの開き直しは保存状態の照合でReview接続前に保留された。元記録と失敗を保持し、通常一巡・再起動復元・待ち時間の合格は引き続き未完了。次は段階別の時間と保留理由を記録し、利用者が一つの依頼を終端まで観測できる経路を閉じる。

### Codex代替として使えるまでに閉じるもの

完成判定は「普段の開発の入口をNegi-Teamsへ移せる」こと。現在は常用合格前である。実装の存在、隔離試験、実モデルの操作、利用者の受入、継続利用を別々に記録する。

| 優先 | 利用者ができること | 残る作業・合格の確認 |
|---|---|---|
| 1 | 普段の起動から依頼を最後まで進める | 依頼→契約→実モデルの編集→固定検証→差分→利用者受入→元repo反映→同じ会話の結果を完成する。使う経路の停止・再起動・応答喪失・復元を先に確認する |
| 2 | モデルと推論設定を自分で選ぶ | 全体/project/Taskの設定と履歴復帰を通常操作で通す。要求した設定とworkerの観測を分けて表示し、二つの実profileで一致を確認する。元Taskは変更しない |
| 3 | 同じ会話から「ここだけ直して」と頼む | 元成果と指摘を固定してモデル修正→再検証→差分→利用者受入へ接続する。現行の候補検証・採用基盤にはモデル修正開始の入口がないため、専用の永続dispatchを追加する |
| 4 | 統括と担当構成を変更する | 既存統括の明示切替・出典付き会話引継ぎ、一担当/逐次/読取担当の構成を実dispatchまで確認する。対応していない役割を実行選択肢に出さない |
| 5 | 普段使う入力とツールを使う | ファイル・画像、AGENTS/skills/context、terminal/browser/MCP/成果物、独立作業と競合統合を接続し、操作・成果・取消が追えるようにする |
| 6 | 自分の環境へ導入して継続運用する | Windowsの起動・更新、backup/restore、診断、段階別の待ち時間を改善する。PC/実スマホ、keyboard、再接続を確認する |
| 7 | Codex代替として常用開始を判断する | 2 repo以上・5作業日以上・10実Task以上で代表作業と差戻しを通す。通常作業を妨げる未解決の不具合を閉じ、最後に利用者が判断する |

Material 3 Expressiveは各操作を通常導線へ接続する段階で更新する。共通の色・形・余白・動き・ナビゲーションを使い、成功・保存中・保留・失敗を区別する。画面だけを完成とせず、狭い画面、明暗、focus/reduced motion、通信断と保存状態を同時に確認する。

### モデルを後から自由に変更する設計

| 分けて保存するもの | 方針 |
|---|---|
| 役割 | 統括・実装・調査・レビュー等の責任を定義し、特定のモデル名や性能に依存させない |
| 実行設定 | provider、model ID、推論設定、必要な能力をprofileとして登録する。対応済みadapter内の新model IDは設定追加で扱う |
| 割当 | 全体の既定→project別→Task別で上書きできる。同じモデルを複数役割へ割り当てる構成も許す |
| 権限と検証 | 読取・編集・反映・承認の条件はモデルとは別に決める。モデル変更で権限や必須検証を変えない |
| 履歴と引継ぎ | 確定したTaskは設定版を固定し、要求と実観測を残す。進行中の変更は明示的な停止・引継ぎとして扱い、黙って別モデルへ代替しない |

現在の実dispatchは統括・実装と対応済みadapterに限る。追加役割、既存統括のモデル変更、新providerは順に接続・検証する。「設定で選べる」と「実際にその設定で動いた」を分けて受け入れる。具体的な型・版・保存・互換条件は[モデルと役割の設計](negi-teams-model-role-design.md)に記す。

以下は既存の工程・証拠と今回の優先順位を結び付けた記録。全体の終了条件を小さなpacketの成功へ置き換えない。

今回の到達点: 契約確認画面で、この案の署名済みregistry/catalogに対応する実装profileを選べる。確定前は選び直し・既定へ復帰でき、再確認でチェックを解除する。別タブに残った異なる担当の旧preview、承認writer取得前の選択競合、Windows case aliasをproof公開前に拒否する。元の統括・計画由来・仕様・範囲・設定版は保持し、確定したTaskは選び直せない。これは合成provider/HTTPと実署名・Gitの隔離確認であり、実workerのモデル比較ではない。[今回の実装と残条件](negi-teams-implementation-status.md#2026-10-10-今回のtaskの実装担当選択と確定前の選び直し)を参照する。

先行の到達点: trusted catalogのmodel IDと対応effortを固定名にせず表示し、profile登録と担当割当を一つの署名済みconfiguration版へ保存する。保存済み・再起動待ち・起動後に新Taskへ使える状態を区別し、確定済みTaskの元pinを保持する。再起動前の設定訂正、catalog取得失敗時の署名済みprofile復帰、必要モデル消失時の読取catalogも接続した。既存統括の署名済み会話記録と異なるmodel/effort/providerはpreviewと保存直前の両方で拒否する。会話がまだ無い時は既存bindingがあっても別候補を選べ、会話の照合不明時は変更を保留する。[今回の実装・検証・未確認事項](negi-teams-implementation-status.md#2026-10-10-担当モデルの設定画面と新taskへの固定)を参照する。

前回の到達点: 元の受入版と反映先をsource/acceptance lock内で再照合し、そのままnative反映・固定検証・終了保存まで保持する。新しい公開writer capabilityは保存済みsetupのV2明示opt-inに限定し、legacy・未指定は無効。反映とundoは別の表示・チェック・POSTとし、操作IDをURLに保持する。ACK喪失・再起動・同ID再要求は元の記録を観測し、自動再編集しない。署名済みphaseとoperation directoryを照合した履歴は、元storage欠落・case alias・未完了を保留に残す。元会話への通知は既存の保存・配送経路にoperation集計を追加し、元会話と固定profileを変更しない。[前回の実装・検証・未確認事項](negi-teams-implementation-status.md#2026-10-10-通常画面の受入成果反映と明示undo)を参照する。現在のファイルが保存記録の状態のままとは推定しない。

次の順序は、試用する経路に必要な保留状態の説明・復旧/運用条件（R1）と通常起動の実利用者一巡（R2）を閉じる→モデル設定の実適用（R3a）と自然文の部分修正（R4a）→常駐統括の切替・担当構成/引継ぎ（R3b）と残るR4→必要なtools/並列（R5）→導入・backup/restore・実機・性能（R6）→2 repo・5作業日・10実Taskの継続受入（R7）。Material 3 Expressiveは各機能の通常導線と合わせて更新する。実装・fixture・実provider・実機・利用者受入を分け、合格条件をこのpacketだけに縮めない。

前回の到達点: nativeのready raw bytes・helper/parent identity・完全なlease・exact packet/source/guard/lock/journalを編集前の別署名へ保存する。元intentと計画を保存後に再読し、native journalへの一回のbindが完了するまで編集を許可しない。計画削除/改変を実native・別Nodeで注入し、bind/undo/finish各0とguard保持を確認した。[前回の証拠](negi-teams-implementation-status.md#2026-10-10-編集前のnative開始証拠とundo計画の再照合)を参照する。

前回の到達点: 保存済みsetupによるV2通常起動の明示opt-inに、終了を署名保存済みの反映/undoだけを扱うmetadata復旧capabilityを接続した。認証画面で保留・状態保存待ち・保存完了を区別し、対象を選び確認した後、freshな元証拠を再照合して結果保存を完了する。通信断後はPOSTを繰り返さず「保存状態を更新」で読む。1440/320/375px・明暗の隔離ブラウザー確認と、実native/Git/Windows Job・別Nodeからのsource/compiled復旧を確認した。通常画面から対象を編集する操作や実利用者の受入は未完了。[最新の証拠と未確認事項](negi-teams-implementation-status.md#2026-10-10-認証付きの反映保存状態とmaterial-3-expressive復旧画面)を参照する。

先行段階（2026-10-10のV2通常起動接続時）: R1bの限定host復旧に続き、R2.1〜R2.3のV2参加者・元登録loader・実catalogの照合・一turn一契約案・認証付きMaterial 3 Expressiveの確認画面を通常serverへ接続した。保存済みsetup/indexed環境の明示opt-inで、登録は実行開始と分ける。既定では無効。終了待ちの順序を修正し、関連runner/client回帰92件と最後の期限/取消診断を含む重点7件は成功した。その後の単独隔離実provider試験では実モデルの編集・固定検証・署名済み完了・Review保存を確認した。一方、最初のHTTP観測は通知保存中の一時的な照合失敗を最終結果と判断しactual exit1となった。失敗記録を保持し、同じTaskを再実行せずに元の署名から検証成功・レビュー待ちを読み直した。completionPendingをTask詳細・統括の読取tool・作業一覧へ追加し、Material 3 Expressive画面では「結果を保存しています」と表示する。この段階では利用者受入・対象repo反映が未完了だった。[段階別の検証・独立レビューと残件](negi-teams-implementation-status.md)を参照する。

前回R1bのpage/HTTP/native capacityは22件成功。今回の通常起動・契約確認の検証は[実装状況の最新節](negi-teams-implementation-status.md)へ別に記録する。fixture・実provider・実機・利用者受入の証拠を分け、重複する試験を加算しない。

保存済みの実Taskは、元authorityとindexed inventoryから通常Task serviceを開き直し、認証detail HTTPで固定検証成功・レビュー待ち・保存完了を確認した。Task journal/verification/ownerのbytesは不変、新しいmodel turnは0。最初のHTTP試験の失敗や、新規一巡・実利用者受入の未完了は保持する。

前回、元Taskの署名済みconfigurationから対象repositoryを解決し、現在の受入版・元成果・対象HEAD/ref/index・変更前後のbytesを照合する読取専用captureを、通常facade・認証GET・Material 3 Expressiveの「反映先を確認」へ接続した。cleanで同じbaseの対象だけを確認し、dirty・別HEAD・隠れたGit index flags・別repository・junction・不明読取は保留する。`ready`でも`canApply:false`で、writerの承認には使えない。保存済み実Taskの受入前GETは`needs_review`、追加model turnと元Taskの書込みは0。その段階では実際の反映と復元は未実装だった。[前回の証拠](negi-teams-implementation-status.md#2026-10-10最新-受入成果と反映先の読取専用確認)を参照する。

### 先行パケットの反映候補と条件（履歴）

`application-writer-20261010`では、反映確認を別の署名領域へ保存し、変更前後のbackup、順序付きnative journal、Windows Job終了証拠、反映後照合、結果署名、保護解放の署名を扱うprivate候補を追加した。結果署名だけでは完了と表示せず、再起動やACK喪失では元operationを読み、再送しない。検証が対象外へ書いた場合はその編集を保持して保留する。公開経路は読取専用のままで、反映ボタン・POST・実target反映は解禁していない。

前回の実native/Git統合2件の失敗を保持したうえで、今回のprivate候補はread/mutation handleを分け、deleteを同volumeの操作storageへno-replace移動し、同じfile objectを戻す方式へ変更した。Git照合、add/modify/delete、実Windows Jobの成功検証と既知失敗時の復元を通す統合2件は成功した。元objectのADS・DACL・Windows属性とphysical identityの復元、成功終了後の元object backup保持も部品試験で確認した。これは実利用者が受け入れたTaskの通常反映ではない。

独立レビューでは、read handleがforeign write/deleteを許すため、最後の検証後に対象が変わっても完了を保存できるP1を検出した。安定phaseのread handleをwrite/delete排他とし、role切替では旧handleを閉じた後、次handleのpath・UID・bytes・metadataを照合してからmutationする方式へ修正した。renameのnative command中は該当directory pinを一時的に閉じ、strong file/guard/common lockを保持し、同じdirectoryを再取得してから応答する。再取得失敗やhelper喪失は保留し、再送しない。postimageは既存fileの親chainを完全一致にし、作成fileのrollbackで親も消えた場合だけ連続した内側の欠落を許す。修正後の実Windows11ケースとactual-host混在変更2ケースは成功し、独立再監査でprivate候補のP1/P2をcloseと判定した。明示undo・途中状態の復旧・認証人間操作と通常UIの一巡を閉じてから反映経路を解禁する。[今回の実装・検証・残件](negi-teams-implementation-status.md#2026-10-10-元file-objectの退避復元と排他の確認)を参照する。

| 次の単位 | 実装・確認すること | 完了条件 |
|---|---|---|
| R2.4a native/Gitの両立 | 安定phaseはwrite/deleteを排他し、handle切替後の完全一致確認まで書かない。終了境界で期待する対象・Git状態を再照合する | Git/Node read、foreign write/delete拒否、実nativeのadd/modify/delete、実検証、既知失敗の復元が一巡する。再取得やhelper終了が不明なら解放・再送しない |
| R2.4b 元file objectと明示undo | 削除対象は同volumeで同じobjectを退避・復元する。成功終了後もbackupを保持し、別hostからのundoと保持期限を設計する | ADS・security descriptor・Windows属性・physical identityを保持する。undoは別の人間確認、元backupと現在postimageの一致、競合拒否を必要とし、別の編集や同名objectを消さない |
| R2.5 通常UIからの反映 | 元成果/現在の受入のlock、別の人間確認、target ref・前後情報・intent・writer・通知を認証serviceへ接続する | 普段の起動で依頼→実モデル→固定検証→利用者受入→元repo反映→同じ会話への通知を通す。dirty/競合・ACK喪失・再起動・停止を確認する |
| R3a/R4a 次の操作 | 全体/project/Taskのモデル設定と、元成果からのモデル修正をMaterial 3 Expressive画面へ接続する | 二つの実profileの切替・再起動・履歴復帰と、「ここだけ直して」→再検証→受入を通す |

R2.4bは次の小単位に分ける。順番は、元object証拠の保存→fresh hostの照合→別の人間確認によるundo→途中状態の復旧と通常UI接続。元objectのprimary bytesだけでは、ADSやowner/group/DACL、属性、creation/LastWriteの改変を判断できないため、新しいnative protocolとbundle/postimage版へ明示して保存した。旧版の記録には後からundo権限を付けない。独立監査で見つかった属性差の自動補正は削除し、差は保留、Archiveなしの既存対象はmutation前の非破壊拒否とする。保存証拠の追加だけでundo完成とは扱わない。SACLやACL変更の完全な排他、電源断、保持期限の受入は別に閉じる。[今回の実装・確認と残件](negi-teams-implementation-status.md#2026-10-10-明示undoに向けた元object証拠の束縛)を参照する。

前回、fresh hostの読取専用照合を実nativeと別Nodeプロセスで確認した。元intent/result/releasedと実Windows Job終了を検証し、現在のtargetとdelete backupのUID・bytes・metadata、Git pinsと差分、全親UID列を照合する。native handleを保持したhost読取の後、最終capture・handle close・正常終了まで確認してからpreviewを返す。安定した親の置換やbackup ADS改変は保留する。旧形式や復元済み結果はundo previewを許可しない。`canRollback:false`であり、このpreviewは別の人間確認やundoの実行権限ではない。旧証拠には作成した親directoryの所有記録がないため、undo planは親directoryを残す。[前回の証拠と残件](negi-teams-implementation-status.md#2026-10-10-fresh-hostからのundo前照合)を参照する。

前回、別の`task-rollback`確認、専用undo intent/result/released、freshなnative sessionを追加した。変更は同じobjectの元bytesとLastWriteへ戻し、削除は元backup objectをno-replace移動で戻す。追加objectはundo storageへ退避して保持し、親directoryは消さない。別Nodeプロセスのsource/compiled隔離確認を通し、その時点では解放ACK喪失は結果署名があっても保留、再要求は再実行せず元証拠を読む。確認後のLastWrite driftは予約・native開始前に拒否する。[前回の実装と確認](negi-teams-implementation-status.md#2026-10-10-成功した反映のprivate明示undo)を参照する。

今回、同じ直接childのfinished frame・actual exit0・stdout drainを確認した後、native packet・helper指紋・終端journal/object/quarantine・process/output provenanceを署名済み`native-finish`へ束縛する。新規releasedにはその参照を必須とし、元executeの再要求と先行operationの照合へ限定reconcilerを接続した。別Nodeプロセスからapplication/undoのACK喪失を復旧し、native・検証の起動が0、元targetと証拠が不変であることをsource/compiledで確認した。現在helperの指紋はlive publicationに必要とし、過去の読取は元署名のtuple（undoは元plan）を使う。旧1-field releasedは読取互換のみ保持する。stdout errorや出力上限超過も正常EOFと区別し、終了署名を作らない。[今回の実装と確認](negi-teams-implementation-status.md#2026-10-10-正常終了を観測した反映undoの解放公開復旧)を参照する。

先行段階では、署名済み終了証拠のあるmetadata公開だけを認証service/画面へ接続した。版20でmutation前のready leaseを元intent/journalへ署名束縛し、版21で「署名済み終端resultがあり、元parent/helperの両方が終了し、finishだけ未観測」の専用private復旧を追加した。helperだけ喪失したlive parent、一般的な部分mutation、resultなし、当初の保護の片方欠損、旧形式で署名leaseがない操作は保留する。版22で、選択した署名済み終端操作だけに新native cleanup capabilityを接続した。旧形式・一般的な途中操作は利用不可として理由を表示する。元operationの再送や手動guard削除を復旧手順にしない。その後、通常認証service/Material 3 Expressiveの別の人間確認・反映・undo・通知へ接続する。公開の`canApply:false`/`canRollback:false`、保持期限、SACL/ACLの完全排他、電源断、実利用者の通常一巡の未完了を保持する。

モデル設計は[設計版12](negi-teams-model-role-design.md)を使う。論理役割、実行profile、割当、作業テンプレート、provider adapter、権限・実行枠を分ける。対応済みadapterの新モデル追加・担当変更は設定で行い、役割名へ特定のモデル名を埋め込まない。実行中Taskは確定版を保持し、変更は次のTaskまたは明示した停止・引継ぎへ適用する。自由な設定UIと実dispatchの一致を確認してR3完了とする。

### 完成した時の利用体験

Windows PCでNegi-Teamsを起動し、既存projectを開いて日本語で依頼する。調査・編集・検証の進捗、コード差分、成果物を確認し、同じ会話から修正を頼める。停止、切断、サーバ再起動後も、対象の作業と次にできる操作が分かる。モデル選択と担当構成は設定画面で変更できる。普段の開発の入口をNegi-Teamsにできることが目標で、推論・実行backendには対応済みのCodex App Server等を利用する。

**現在は常用合格前。** 明示opt-inのV2通常起動・契約確認・実行・レビュー・受入成果反映/別undo・元会話通知、M3のモデル設定保存/復帰、Task個別の実装担当選択を接続した。今回の試験は合成providerであり、実利用者の一巡、二つの実profileによる要求/worker観測一致、既存統括の切替と担当構成、自然文の部分修正、実機・性能・継続利用の受入が残る。現在のモデル状態APIは起動版とlive admissionを照合して表示し、保存だけで適用済みにしない。過去のpreviewの`appliedToExecution:false`と元Taskの固定版は書き換えない。

`src/server/index.ts`は明示opt-in時にV2参加者と元revision readerをTaskサービス、scheduler、保守、統括の計画へ渡す。元登録loaderは現行の既定モデルを再解決せず、元設定・契約・署名を照合する。初期hostは対応済みadapter版・検証済みaccount・明示effortを必要とし、active projectの常駐統括profileが異なる場合は開始を保留する。project別の実装担当は固定版から選べる。常駐統括の複数profile切替と自由な担当構成はR3bで閉じる。

### 開発順と終了条件

直近はR2の最小一巡に必要な不具合と未接続を閉じる。R1はその試用に必要な状態を先に確認し、未知processやlockを手で消す手順へ置き換えない。

| 順序 | 開発する成果 | 次へ進むための終了条件 |
|---|---|---|
| R1 復旧を閉じる | 保存途中、owner・実行枠、残存process・旧lockを照合し、通常画面から明示復旧する | 保存応答喪失・再起動・停止を隔離環境で通す。確認済みの終了と結果不明を表示し、二重実行・成果消失・枠の誤解放を防ぐ |
| R2 通常起動で1件を完結 | V2の元authorityを契約確認・実行・Review・結果通知・保守へ接続し、受入成果を対象repoへ単一writerで反映する | 普段の起動手順と画面から、依頼→契約確認→実モデルの編集→固定検証→差分→利用者受入→反映→元会話への結果まで通る。対象ref・反映前後SHA・受入版を記録し、dirty/競合は保留、rollbackを確認する。Knowledge/compiler・権限・保存版の必須gateも成立する |
| R3 モデルと担当変更を実適用 | R3aの役割別profile・全体/project/Task割当・履歴/復帰と、R3bの常駐統括・担当構成/引継ぎを設定画面へ接続する | R3aとR3bの両方を通す。二つの実profileで新Taskへの適用、画面に出す各役割/テンプレートの実dispatch・引継ぎ・停止/復帰を確認する。初期テンプレートは単一writerと逐次/読取担当とし、並列writerはR5後に公開する。既存Task、権限、共有枠、受入履歴を保持する |
| R4 普段の依頼と差戻し | ファイル・画像添付、AGENTS/skill/context、自然文の部分修正、進捗・成果表示を完成する | バグ、機能、UI、調査/文書を扱い、成果A→指摘→実モデルの成果B→再検証→利用者受入を同じ導線で通す |
| R5 必要なツールと並列 | terminal/browser/MCP/成果物、強制できるtool境界、独立worktreeと競合統合を接続する | 実操作と成果が追え、禁止操作は実際に拒否される。独立した二作業、競合、取消、部分失敗、統合後の修正を確認する |
| R6 導入と継続運用 | Windowsの起動・更新、backup/restore、診断、性能、PC/実スマホの全導線を完成する | clean/dirty repoを保護して導入・更新・復元できる。実スマホで停止・レビュー・差戻し・再接続を操作し、keyboard/safe-areaを確認する |
| R7 実作業で常用を判断 | 2 repo以上、5作業日以上、10件以上の実Taskで課題を修正する | 第5節の必須シナリオ・検証・利用者受入が揃い、通常作業を妨げる未解決の不具合がない。最後に利用者が常用開始を判断する |

### 直近の着手順

| 順 | 作るもの | 完了の確認 |
|---|---|---|
| 1 | 終了待ちと結果保存中を区別し、通常観測を最後まで通す | 実モデル→固定検証→Reviewの保存は確認済み。completionPendingのbarrier回帰、認証HTTP/tool/一覧の公開を確認した。元のHTTP試験は保存途中で観測を終了した失敗として保持する。新しい一巡では同じhandleを追い、`!live && !completionPending`と最新の認証済み終端状態の両方を必要とする。結果不明のTaskは再送しない |
| 2 | 受入済みV2成果を元repoへ反映する操作 | 差分を確認して受け入れた版だけを反映する。取消・新版・対象変更・競合を再照合し、既存編集を保護する。反映前の復元情報と反映後の内容hashを保存し、戻す操作まで確認する |
| 3 | 通常画面から一件を完結する | 日本語の依頼→契約→実編集→検証→差分→利用者受入→反映→同じ会話の結果を通す。停止・再起動・応答喪失も確認する |
| 4 | 手動のモデル割当と自然文の部分修正 | 設定画面で新Taskの担当/modelを変更し、元Taskの設定は保持する。同じ会話から「ここだけ直す」→修正版→再検証→受入を通す |

第2項のV2受入成果反映は通常画面へ接続済みで、working treeへ反映しHEADを保持する。local commit・pushは別の明示操作として設計する。commitを作らない反映で架空の「新commit SHA」を記録せず、元HEAD、反映前後の内容hashと対象pathを記録する。元repoが変化していた場合は保留する。実nativeの成功/失敗復元・別undo・限定復旧は隔離fixtureの証拠であり、実利用者のR2一巡と一般的な部分反映復旧の合格は残る。

反映先repositoryは元Taskのconfiguration版/hashとproject IDから署名済み履歴を読んで解決する。今日の既定projectやモデル設定で置き換えない。元のGit refをbaseShaから推定せず、読取専用captureで現在ref/HEADをdigestへ束縛する。通常の認証操作は別の反映確認署名と永続intentを使い、writerは同じ受入版とtarget lockの中でfresh照合し、成果bytes・元object・反映前後の内容hashを確定する。source/acceptance lockを反映・検証・終了保存まで保持し、undoは別確認とする。fixtureのconfirmationを実利用者の受入とは扱わない。

実provider試験の通常起動・状態読取には長い待ち時間も観測した。修正後の試験では5分上限のうちdispatch intent→bind_providerに約4分37秒を観測し、実モデルは終了していてもhostは結果不明のままだった。単独の別試験では通常起動が約121秒、実workerのdispatch intent→bind_providerが約35秒、完了→固定検証→settlementが約84秒だった。通知保存の遅延も残る。R2の一件から段階別に計測し、不要な重複照合を減らす。先行診断の結果source一回17 loads、context準備二回34 loadsから、短い一読取に限るconnection/replay共有を実装した。各読取は入口/出口の二回のfull authenticationと全eventのbinding検証を行い、変更・scope逸脱・並行callを拒否する。複数操作をまたぐcache、writerやprovider中の共有は行わない。provider前後、公開とdispatchingのfresh確認は残す。resultSource全体には別の読取やReview照合もあり、全体を二loadsとは表現しない。観測用の待機上限が過ぎてもTaskの終了とせず、同じprocess/Taskを追う。原因とp95は未確定で、上限を引き上げるだけで常用性能を達成したとは扱わない。

主経路はR1→R2→R3aとR4a→R3bとR4の残件→必要なR5→R6→R7。R2で一件を通した後、手動モデル割当と自然文の部分修正を優先する。R3bの初期公開テンプレートは単一writerと逐次/読取担当に限定し、並列writerの構成はR5の枠・worktree・競合境界を確認した後に公開する。追加役割の広い対応を理由にR4aを後回しにしない。R5のtool強制とR6のバックアップ・停止/再起動は、それを必要とする実repo試用より先に組み込む。各段階で**通常起動から使える一件**を作り、実装と検証を終えてから対象を広げる。設定UIのpreviewは先に作れるが、保存成功だけで実適用を表示しない。

### 試用開始と常用合格を分ける

| 判断点 | 必要な状態 |
|---|---|
| 限定した実作業の試用開始 | R1の試用対象に必要な復旧、R2の通常起動での一巡、使用するtoolの強制境界、停止・再起動・backup/restoreが確認済み。まず一つの対応adapterと統括/実装で始める |
| Codexの代わりとして常用開始 | R3の手動モデル/担当切替、R4の日常入力/差戻し、必要なR5のtools/並列、R6の導入/実機が揃い、R7の継続実作業と利用者受入を通す |
| 常用開始後に広げる機能 | 追加provider、新しい実行能力、自動モデル選択・費用最適化、高度な知識制御を個別に実装・受入する |

未対応の復旧状態は理由と保持された成果を通常画面から確認できるようにし、その状態を起こす未確認の機能は試用対象へ含めない。全種類の旧lockや追加providerの完成を待って実作業の一件を後回しにせず、使用する経路の必須条件を閉じてから試す。限定試用を常用合格とは表示しない。

### 最初に完成させる通常利用の一巡

R2では、既存projectを開く→日本語で小さなバグ修正を依頼→対象と検証を確認→対応済みの一つのprofileで実装→検証結果と差分を表示→利用者受入→受入版を対象repoへ反映→元会話へ結果、を最初の対象とする。R4で同じ会話から部分修正→再検証→再受入を追加し、日常の一巡を完成する。添付・複雑な並列・追加providerは、それぞれの工程でこの経路へ足す。

R2の最小反映は一件の成果と単一writerに限定する。反映intentをTask/run/revision、受入proof hash、対象repo/refと反映前SHAへ固定する。同じwriter lock内で現在版・受入の有効性/取消・対象SHA/dirty状態・成果SHAをfresh照合し、新版採用や受入取消があれば成果を保持して保留する。反映の照合から公開までReview側の版変更と直列化し、途中で受入版を取り替えない。利用者の別作業や変更したbaselineを上書きしない。対象の選択・反映の承認を画面へ接続し、競合時は成果を保持して保留する。反映後の検証・実SHAと元会話への通知を結び付け、別の変更を消さずに戻せるrollbackを確認する。commit/push/公開は個別の承認対象として扱い、受入だけで自動実行しない。複数writerと複雑な競合統合はR5へ渡す。

通常serverの起動手順、対象repoとcheckout、要求した設定と実観測、検証、利用者の操作、再起動後の保存状態を同じ記録へまとめる。各パケットにはこの一巡へ接続する変更点と完了確認を置き、基盤の追加だけでその工程を完了にしない。既知の誤解放・二重送信・保存破損は解禁前に修正する。次の作業は未対応owner/lockの区別、部分承認の明示復旧、R2aの実provider編集・受入・反映である。

### 直近の作業パケット

1. **R1bの残件:** 認証M3の限定復旧は接続済み。未確認のexited欠損、未知pending/旧lock、通常finishの置換を保留として区別し、Task/Review/schedulerと同じ元authorityによる保守の一巡を閉じる。ACK喪失はfresh再照合へ戻し、モデルと検証を再送しない。未対応状態の一般解禁はせず、確認済み経路からR2aの通常起動を完成させる。
2. **R2a:** 元authority・V2 participantと認証済み契約確認は通常serverへ明示opt-inで接続済み。登録から1件の開始・固定検証・Review・利用者受入・単一writer反映・結果通知までを接続し、実providerで確認する。部分承認だけ保存された状態は元証拠を照合する明示復旧を実装してから試用へ含める。
3. **R3a/b:** 共通/projectの統括/実装model・effort保存と履歴復帰、Task個別の実装担当選択はM3画面へ接続済み。二つの実profileによる新旧Task・要求/worker実観測・再起動後の比較を完成させる。既存統括の別model/effortへの変更は現在保存を拒否し、R3bで明示切替と会話引継ぎを実装する。R3aを優先し、R4aと独立に進める。初期のR3bは単一writerと逐次/読取構成を公開し、各選択可能な役割/テンプレートの実dispatch・引継ぎ・停止/復帰まで確認して閉じる。並列writer構成はR5へ渡す。
4. **R4a:** 元成果と指摘を固定したモデル修正用checkout/dispatchを接続し、「ここだけ直して」の一巡を完成する。小さな仕事は主担当で進め、担当追加は目的と期待する利益がある時に使う。

### R4aを実装へ渡す境界

現行の通常会話toolは既存Taskの初回startとfeedbackの読取までで、V2のモデル修正開始tool/HTTPはない。既存のrevision validator/publisherは外部で修正したcheckoutを検証・候補化する基盤であり、`modelTurnStarted:false`の証拠をモデル修正の証拠として流用しない。

1. 元Task/run/config/binding/baseと元Review版、全current correctionのID/hashを照合する専用authoring authorityを追加する。`new_requirement`は新Taskへ分ける。元会話のrecipient gateと固定implementerを使い、今日の既定モデルへ解決し直さない。
2. author request・dispatch intent・開始/終了・checkoutの状態を署名保存する。停止・再起動・ACK喪失で同じモデル作業を二重起動しない。結果不明は保持して照合する。
3. originating master専用のopaque revision request toolを接続する。自由なpath/profile/command/receiptを受け付けず、まず検証済みcandidateまでを返す。
4. 既存の固定検証とcandidate publisherへ、モデルauthor phaseを認証できる新版のpayload/readerを接続する。旧local adoptionの履歴は旧readerで保持する。
5. Reviewの通常画面で修正前後と指摘の対応を表示し、別の人間adoptionを保存してから公開する。元成果、過去の受入、元会話への結果を保持する。

合格経路は「元成果A→同じ会話の部分修正→実モデルの成果B→固定検証→差分→利用者adoption→再起動後もA/Bと指摘が読める」。候補の放棄やpublication repairだけをR4a完成とは扱わない。

各パケットの記録は、変更範囲、実際の操作、検証結果、未確認事項、復旧/rollbackを含む。fixture、通常起動の実provider、ブラウザー、実機、利用者受入を分けて残す。日程はR2aの一巡に要した実績で見直す。R7の5作業日は継続利用の観測期間として別に確保する。

### R2を実装する依存順

| 作業 | 実装する接続 | 次へ進むための証拠 |
|---|---|---|
| R2.1 元の登録を読む | 保存済みsetupから元の署名済みTask登録・設定・契約を読む。revision readerをservice起動前に組み、同じ検証参加者をTask、scheduler、保守、統括起動へ渡す | 設定変更後も元Taskのpinを保持。原本の不一致は保留し、起動の循環依存や暗黙の現行設定への置換がない |
| R2.2 実際の統括を計画へ結ぶ | 実providerのcatalog/accountと保存profileを照合し、実際の統括turnの設定・計画・tool callを元のplanner由来へ固定する | 起動前の仮catalogや要求値を観測として使わず、計画した統括と確定設定が一致する |
| R2.3 通常の依頼と契約確認 | 統括のTask作成tool、認証済みV2契約preview/confirm、M3画面を接続し、旧経路の保存互換を保持する | 手作業で登録ファイルを作らず、日本語の依頼から一件だけ確定・開始できる。送信応答喪失と再読込で二重実行しない |
| R2.4 成果を戻す | 固定検証→差分Review→利用者受入→単一writer反映→元会話への通知を結ぶ | writer lock内で現在版と受入proofの有効性、対象ref、前後SHAを確認する。受入取消/新版採用/dirty/競合で保留し、復元が通る |
| R2.5 通常起動で一件を確認 | 保存済みsetupの通常起動と対応済み実providerで、小さな実バグ修正を通す | M3のPC/スマホ導線、停止/再起動、元設定の再読、成果と利用者受入を同じ作業記録で確認する |

R2.1〜R2.4の基盤確認だけではR2を閉じない。今回の接続を実providerによる一件の編集・Review・受入・反映へ進め、R2.5の一件に必要な接続を連続して完成させる。承認だけ保存され登録完了を確認できない状態は再送せず保留し、元証拠に基づく明示復旧を次の接続に含める。統括と実装のprofileを変更できる設定境界はこの段階で守り、割当UIと常駐統括の切替操作はR3で完成する。

### 各段階のMaterial 3 Expressive合格条件

R1〜R5は対象画面のM3 tokens・状態表現と、PC/スマホ専用フローの実操作を工程の終了条件に含める。ブラウザーで1440/320/375px、明暗、空・待機・失敗・通信断・再読込を確認し、横切れ・操作の重なり・誤った成功表示がないことを記録する。keyboard/focus順・操作後のfocus・読上げラベル・reduced motionも各画面で確認する。R1は照合/復旧、R2は依頼/契約/進捗/レビュー/反映、R3はモデル/担当設定、R4は添付/差戻し、R5はツール/並列/統合が対象となる。未確認の項目があれば、その工程のUI合格は保留する。R6では実スマホのkeyboard/safe-areaと実機の読上げ・利用者受入を含めて全導線を確認する。

### モデルとUIの方針

**担当の目的 → 役割割当 → 不変profile版 → adapter → 実設定の記録**という構造を採る。profileはprovider/model/effort等を持ち、Task権限・必須検証・実行枠は別に管理する。同じモデルを全役割に割り当ててもよい。作業テンプレートで必要な担当と引継ぎを変更でき、新モデルに合わせて固定の「このモデルはこの仕事」というコードを増やさない。具体的なprovider境界は[モデル設計の第11節](negi-teams-model-role-design.md#11-providerを交換するための実行境界)へ渡す。

Material 3 Expressiveは各操作の実装と同じ段階で完成させる。PCは会話・作業一覧・差分/検証を並べ、スマホは要判断→一件の詳細→停止/差戻し/受入の専用導線を使う。色・形・大きさ・motionで主操作と状態を示し、ラベル、操作の予測可能性、keyboard/読上げを保つ。[Googleの設計方針](https://design.google/library/expressive-material-design-google-research)に沿った方針であり、このツールの使いやすさの実測結果ではない。

今回の開発順では、R1で復旧、R2で会話・契約確認・進捗・成果、R3でモデルと担当の設定、R4で添付・差分・修正依頼を完成させる。共通の色・文字・形・motion・状態表示を再利用し、各画面で空・待機・失敗・停止・再接続も確認する。PCのkeyboard/focusとスマホのsafe-area/keyboard、明暗、motionを減らす設定を含め、R6で実機の一巡を確認する。

新モデルへの変更は、catalog更新→対応能力確認→profile新版の登録→担当への割当→新Taskで実設定確認、という設定操作にする。対応済みadapterが扱える新model IDはデータで登録する。新providerや新しい実行能力はadapterの実装・検証が必要となる。変更対象の優先順位は今回のTask→project→全体既定。常駐統括の切替は会話の引継ぎを伴う専用操作として別に確認する。

版6/7では完了条件、限定した復旧UI/APIの証拠、通常起動の依存順と試用・常用の判定を整理した。版8では通常起動の合成検証と契約確認の接続を反映した。版9では初回の実provider観測と中断を反映し、完了待ちの修正→受入成果反映→通常画面の一件→モデル割当/部分修正を直近の順とした。実providerの成功一巡や常用合格は引き続き未確認である。

## 0. 現在から常用開始までの実行計画

### 今回の目標と現在地の要約

完成時には、利用者がNegi-Teamsを開き、依頼→調査/計画→編集→検証→差分確認→自然文での修正→受入→次の作業まで進められる。停止・再起動・接続断も通常画面から扱えることを含む。モデルは利用者が後から変更でき、モデルの追加や変更だけで担当の目的・編集権限・必須検証が変わらない構造にする。

| 領域 | 現在の位置 | 常用までに必要な成果 |
|---|---|---|
| 実行・成果・レビュー | 既存の限定した実作業の証拠と、V2固定版/署名/検証のhost基盤がある | 新しいV2経路を通常起動から通し、実モデルと利用者の操作で一巡する |
| 修正・復旧 | 指摘・候補検証・採用/放棄・保存途中修復の基盤を段階的に実装 | 自然文の指摘から修正版を作り、読取不能な保存状態からも復旧画面へ入れる |
| モデル切替 | registry保存、catalog照合、固定版の解決がある。保存APIは実適用を示さない | 実行への接続、設定UI、常駐統括の切替と新Taskでの実設定確認 |
| UI | 主要画面にMaterial 3 Expressiveを導入し、隔離ブラウザー確認の記録がある | モデル設定・添付・差戻し・復旧・導入をPC/スマホの専用導線で完成し、実機で確認 |
| 常用の実証 | 代表作業・継続試用・人間受入の必須条件が残る | 第5節の基準に沿った実作業と障害回復の記録、利用者の常用判断 |

上表は現在のコードと証拠文書の棚卸し。今回、実モデル・実機・利用者受入を新たに試験した記録ではない。画面数やテスト件数から完成率を付けない。

### 現在の判断

2026-10-10 R1b最新進捗: indexed schedulerの保存途中を、元authority/native identity/bytesの読取専用照合→認証M3保守画面→確認後の不足追記へ接続した。ACK喪失・保存後・再読込はfresh previewを要求し、savedは読取確認だけ。V2の明示参加者なし、未知bytes、欠損authority、既存lockは保留する。隔離Windows/Edgeの1440/320/375px・明暗・通信断で元head/DB/key/prefix保持とモデル/検証非実行を確認した。R1b全体のowner/lease/残存process/lock復旧、R2通常V2登録、実providerと人間受入は未完了。[検証と残件](negi-teams-implementation-status.md)を参照する。

2026-10-10最新進捗: R1aの署名済み修正版の保存復旧を、明示host opt-inの認証HTTPとMaterial 3 Expressive画面へ接続した。Task詳細を読めない途中保存でも、採用済み記録を照合→対象確認→明示復旧→元のTask表示へ戻れる。元の署名・両台帳・file/parent identityとpreviewを再確認して不足bytesだけ追記し、ACK喪失時は再読から明示確認へ戻す。古い準備記録は「別の候補を採用済み」と表示し、操作対象から外す。PCの一覧/詳細とスマホの一覧→詳細→戻るを隔離ブラウザーで確認した。通常起動の一般解禁、scheduler途中保存との一巡、owner/lease/旧lockの回復は残る。[検証と残件](negi-teams-implementation-status.md)を参照する。

前回記録: 統合元のstate/manifestをsource gate内の一回のfresh照合で返す`readCurrent()`を、通常統合・競合解決・Reviewへ接続した。適用前/検証後とcapture/verify別passの再照合は保持し、重複読取を減らした。元Taskのowner終了も統合前に要求し、終了記録欠落の旧成果は不変で保留する。さらに元成果の最終照合から署名result・Review公開まで排他を保持し、統合合計100ファイルと実rendererの100000 UTF-8 bytesを成功公開前に確認する。indexedの公開/停止はnative→decisionの順に統一した。段階別の成功・失敗と単独時間観測は[実装証拠](negi-teams-implementation-status.md)を参照する。

**Codexの代わりとしての常用合格にはまだ達していない。** 署名付きモデル設定・Task固定版・実行台帳・差分レビュー・結果通知・修正候補の固定検証と採用/復元の基盤はある。主要画面にもMaterial 3 Expressiveを導入済みだが、新しい設定・差戻し・復旧まで通常UIから一巡できる状態ではない。

前回の129件の回帰成功は、実Git・署名・Windows Jobの固定検証を含むhost/fixtureの証拠である。モデル実行と人間操作はfixtureで、通常起動のV2 participant登録、実モデルによる自然な差戻し、実スマホと利用者受入を証明しない。モデルregistryの保存APIも現在は `appliedToExecution:false` を返す。実装件数から完成率や残日数は算出しない。

2026-10-10現在の進捗: R1のindexed schedulerに、元の署名付きSQLite intentから不足bytesだけを戻すtrusted host `FileScheduler.repairJournalPrefix()`を追加した。現在のglobal headがscheduler追記であり、signed predecessor以上の正確なprefix、欠落がscheduler一件だけの場合に限定する。現在のreducer/V2 proofを全eventで照合してからnative handleで追記し、元headを変更しない。通常起動/認証HTTP/M3復旧UI、Review/Task修復との一巡、残存owner/leaseと旧lockの回復は未接続。[検証と残件](negi-teams-implementation-status.md)を参照する。

前回の回帰で、統合Review登録中の長いreadが古いlive値を返す既存競合を修正し、完了・停止・再開の3件を確認した。その後fresh pairで重複読取を減らしたが、indexed確認の待機時間・実providerの性能測定はR6へ保持する。重点試験の成功を通常起動の解禁や常用合格へ換算しない。

前回記録: 2026-10-10 R1のReview/Task途中末尾に、signed commitと別署名intentによるhost修復を追加した。元ファイルと観測済み位置を正確に照合し、不足bytesだけ追記する。通常起動/復旧UI、残存owner/lease、indexed schedulerは残る。[確定した試験と残件](negi-teams-implementation-status.md)を参照する。

前回の記録: 2026-10-10進捗: R1の署名候補放棄・そのchild枠解放・同じ判断のmetadata再試行を実装し、明示host opt-inの認証HTTP/M3画面へ接続した。PC/スマホ幅の隔離実ブラウザー確認を追加した。部分台帳行/残存lockの明示修復、R2の通常起動authority/participant接続は残る。[確定した試験と残件](negi-teams-implementation-status.md)を参照する。

### 次に作るものと順番

各行を、小さく実装・検証・画面確認できる単位へ分ける。前提を満たした範囲から進め、一般解禁前に同じ通常起動経路で確認する。

| 順 | 具体的な成果 | 対応する工程 | 終了時にできること・必須確認 |
|---|---|---|---|
| R1 修正候補と保存途中の復旧 | 署名付き候補放棄、部分台帳/残存lockの照合、同じ採用要求の復元。Task/Review/枠の整合性を表示する復旧画面 | CR-03/06/07、M2/M3 | 完了を確認できた候補だけを明示放棄し、その子の枠を解放できる。元成果と受入は保持。送信/終了不明は再送しない。署名済み操作の途中保存を復元し、手でJSONを直さず戻れる |
| R2 通常起動への接続 | 元authoring authority、全reader/writerの版gate、V2 participant、Review/通知callback、認証済み契約確認・採用HTTP、単一writerの成果反映を接続 | CR-03/07、M1〜M3 | 契約確認→開始→固定検証→差分→人間受入→対象repoへの反映→同じ会話への通知を通す。対象ref/前後SHA/受入版を記録し、dirty/競合の保留とrollbackを確認する。再起動・ACK喪失で二重実行せず、Knowledge/compiler更新gateも閉じる |
| R3 モデルと担当の切替 | R3aの実catalog・全体/project/Task割当・履歴/復帰と、R3bの常駐統括・担当構成・M3設定画面 | CR-02〜04、M1 | R3a/b両方を通す。公開する各役割/テンプレートの実dispatch・引継ぎ・停止/復帰を確認する。新Taskへの実設定一致と全役割への同モデル割当が可能で、既存Taskの固定版と権限・枠を保持する |
| R4 日常作業と自然な差戻し | 会話・選択ファイル・画像添付、AGENTS/skill/context引継ぎ、進捗・diff・検証表示。固定した元成果から修正用checkout/dispatchを作る | CR-05〜07、M2 | バグ・機能・UI・文書を依頼し、「ここだけ直す」→モデル修正版→再検証→受入までUIで完結する。追加要求は別の範囲として扱う。小仕事は一担当で進め、不要な委任や重複確認を増やさない |
| R5 ツールと必要な並列 | terminal/browser/MCP/成果物の共通入口、強制できるread-only/tool/network境界、独立worktree・競合統合 | CR-09〜11、M4 | 登録済みツールの実操作と成果が追える。禁止操作が実際に拒否される。別領域の並列、競合時の保留・統合・取消・再修正を通せる |
| R6 導入・継続運用 | setup、更新、backup/restore、保存移行、診断・保持・性能、PC/スマホ全導線 | CR-08/12、M3/M5 | dirty作業を保護して導入/更新/復元できる。PCで開発全体、実スマホで確認・停止・差戻し・再接続を操作できる。実機keyboard/safe-area・読上げ/focus・性能の証拠を残す |
| R7 実プロジェクトの常用判定 | 2 repo以上・5作業日以上・10実Task以上を記録し、障害と人間介入を修正 | CR-13、M6 | バグ・機能・UI・調査/文書・差戻しを含み、必須検証と利用者受入を記録する。S01〜S12の必須gateを閉じ、利用者が常用可否を判断できる |

R1→R2を最初の主経路とする。R3の設定保存・プレビューは並行して設計できるが、実適用はR2の固定版伝播が成立してから行う。R4の新しいmodel correction writerはR1/R2の採用・復旧境界を再利用する。R5の強制ツール境界は、R4でそのツールを使う実provider試験より前に成立させる。R6のバックアップと最低限の停止/再起動確認は、実repoでの試用開始前に先行する。

R2では、同じ通常起動で認証したconfig、Task authority、Review authority、revision readerをTask/Review/scheduler/publisherの各参加者へ渡して一致を確認する。Task用とReview用の署名領域を分離したまま、それぞれの元proof root/key identityを固定する。欠損・不一致がある対象V2経路は起動/操作を保留し、fixtureの代替callbackで解禁条件を満たした扱いにしない。

### 直近の作業をレビュー可能な単位に分ける

| 単位 | 実装する範囲 | 完了を確認する操作 | 次へ渡す条件 |
|---|---|---|---|
| R1a 署名済み保存の復旧画面 | committed修正版の読取専用照合、変更対象の表示、確認後の不足bytes追記。Task詳細を読めなくても入口を表示 | 保存途中→照合→復旧→元の差分/検証へ戻る。再読込と送信応答喪失でもモデル・検証を再送しない | 未知bytes、残存lock、古いプレビューは保留でき、同じ署名済み操作を辿れる |
| R1b 起動・所有権・枠の復旧 | scheduler途中保存、owner/lease、残存process/lockの証拠を組み合わせ、終了確認後の操作を表示 | 停止→サーバ再起動→照合→再接続。結果不明と終了確認済みを分ける | 元成果・受入・共有枠を保持し、未確認processやlockを推測で消さない |
| R2a 通常起動の最小一巡 | 元authorityと全参加者、認証済みの契約確認・開始・結果・レビュー・単一writer反映・通知を接続 | 普段の起動手順だけで1件を確定→実行→固定検証→差分→利用者受入→対象repoへ反映→元会話へ戻す | 通常起動の実provider、対象ref/前後SHA/受入版、dirty/競合の保留とrollbackを確認する。必須仕様/compiler/権限gateを閉じる |
| R3a 新Taskへのモデル変更 | 対応済みadapterで二つの実profile、全体/project/Task割当、設定履歴、M3プレビューと保存を接続 | 旧設定のTaskを保持して新設定を保存→新Taskだけ変更→再起動→以前の設定へ復帰 | 設定値、署名済み固定版、実dispatch/観測が一致する。保存だけの成功を実適用表示にしない |
| R3b 常駐統括と作業構成 | residentの明示切替、出典付き引継ぎ、一担当/複数担当の作業テンプレート | 統括だけの変更、同モデルの全担当割当、調査/レビュー/判定追加、停止/復帰を確認する | 公開する各役割/テンプレートの実dispatchと引継ぎを確認する。未対応の役割/テンプレート/providerは実行選択肢に出さず、R3a/b両方でR3完了とする |

各単位で変更範囲、関連試験、通常UIの操作証拠、未確認事項を記録する。冒頭の各段階のM3合格条件も必須とする。R1aの合格だけでR1全体を閉じず、R3はR3a/b両方で閉じる。R2/R3では最初の1件を完成させてから対象を広げ、一般解禁に必要なgateを省略しない。

直近の実装所要時間を記録し、R2a/R3aの通常起動での一巡が通った時点で残工程の日程を再見積もりする。R7の5作業日以上は実利用の観測期間で、開発日数の見積もりとは別に確保する。

### 使い始める判断点

- **限定試用:** R1〜R4の対応経路、必要なR5の権限境界、バックアップ・停止・再起動を確認した後、対象repo・作業種類・データ送信先・費用上限を決めて始める。未対応機能は画面で保留理由を示す。
- **常用開始:** R7と第5節を満たして判断する。件数だけを満たしても、二重実行・データ消失・成果取り違え・通常の復旧不能が残る場合は合格にしない。
- **追加改善:** Jevの節約最適化、知識寿命/複数事例、適応Policy、追加providerはM7/CR-14〜16で継続する。既存の仕様・知識の権威と必須検証を守るgateは常用前に通す。

### UIを作り変えるタイミング

R1〜R6の各操作が成立する時点でMaterial 3 Expressiveの画面へ接続する。共通の色・形・文字・motion・状態表示を使い、主操作、要判断、進捗、成果を読み取りやすくする。これは[GoogleのM3 Expressive設計方針](https://design.google/library/expressive-material-design-google-research)をこのツールへ適用する方針であり、使いやすさの測定済み結論ではない。

PCは会話・作業一覧・差分/検証の詳細を並べる。スマホは要判断→一件の詳細→停止/差戻し/受入の専用導線にする。空・実行中・失敗・取消・結果不明・再接続・旧リンクまで確認する。画面上の署名/hash/pathは通常操作に必要な説明へ変換し、診断詳細は展開して読めるようにする。

### モデル進化への対応と進捗管理

担当の目的、実行profile、割当、Task権限、実行枠を分離する。対応adapter内の新しいモデルはcatalogから登録して設定で選び、モデル名を替えるためのソース編集を不要にする。新providerはadapterの停止・復旧・権限強制・保存互換を個別に検証して追加する。設定変更は新規Task/明示した次会話に適用し、過去の固定版を保持する。[具体設計と切替の受入条件](negi-teams-model-role-design.md#9-切替機能を完成させるための具体設計2026-10-10)を参照する。

各R/CRの記録は「設計」「実装」「fixture」「通常起動の実provider」「ブラウザー」「実機」「利用者受入」に分け、失敗・保留・未計測も残す。次の実装単位はR1bのowner/lease・残存process/lockの終了証拠と明示復旧。scheduler保守操作とTask/Review復旧を含む全参加者の一巡を確認してから、R2の元authority/V2 participantの通常起動接続を進める。日程はこの単位とR2の通常起動縦断に要した実績から見積もり、試用に必要な5作業日は別に確保する。

計画版2の制定時は文書のみを更新した。その後のR1実装進捗は上記と実装証拠へ追記する。通常起動の一般解禁、追加provider実行、実Task件数、人間受入を増やした記録ではない。

計画版3も文書の更新。到達点、直近の実装単位、モデル切替の判定を整理し、既存の実装証拠・署名済み契約・Vault仕様は保持する。

### これまでの進捗記録

2026-10-10採用公開の進捗追記: 元Task/profile/permission/baseを保持した実固定候補から、署名済みprepared・別human採用・signed commitへ結び、Review/Task/scheduler公開と成功child枠の解放、metadata-only復元をhostへ実装した。静的commitと公開済み台帳を別々に照合し、通常serviceの現行登録/元会話通知/枠wake APIも追加した。production/認証採用HTTP/M3は未配線。次は部分台帳行/残存lockの明示修復、未採用候補の署名放棄、通常hostのhuman採用導線を閉じてからモデル修正開始/overlay/dispatchと自然な差戻しを接続する。実provider・実機・2 repoの継続利用判定は未完了である。

前回の記録: 修正候補の実固定検証追記: 元Task/profile/permission/base、全訂正と現在の累積Git結果を固定して、同じ共有枠のchildと専用ownerでWindows Job配下の固定検証を実行するhost producerを追加した。採用版と検証回数を分け、署名済み完了と失敗settlementは台帳だけ復元し、未知の検証を再送しない。候補の人間採用・payload/journal/Task/Review公開・成功lease解放とproduction/UIへの配線は次の範囲である。実固定検証とfixtureのモデル/人間操作を区別し、常用完了とは扱わない。

再修正の参加者追記: 長い指摘を24KB以内の本文cursorで最後まで読めるようにした。V2固定検証work/共有枠と版採用・検証authority境界、local revision専用署名と不変readerに続き、現行manifest/表示・結果通知の版数/成果SHA・Review登録と署名受入/取消の再起動を接続した。検証完了前やauthority欠損は新しい受入を保留する。次は修正版を作る公開サービスと保存途中の全参加者回復を接続する。モデル修正の開始点/dispatch/clean overlay、修正実行UIとproduction writer解禁は未完了。

実装開始後のCR/シナリオ別の現在地は[常用化の証拠台帳](negi-teams-readiness.md)で管理する。CR-02の登録・保存と、CR-03/04の実行への適用を区別する。CR-03の伝播先と解禁条件は[Task固定版の実装境界](negi-teams-task-model-binding.md)に記す。

訂正指摘の進捗追記: 現在版への訂正による新しい受入の保留、過去の受入保持、元会話への指摘通知、対象版・署名・更新hashを照合する原文読取まで接続した。ローカル修正版readerは元成果・採用した全訂正・累積Git結果と別署名を照合し、現行版Reviewの受入/取消と再起動へ接続した。修正版をモデルが作るV2実行は未接続であり、host元authority・公開/途中回復を先に接続する。[最新の検証と残件](negi-teams-implementation-status.md)を参照する。

進捗追記: 現在はM1のCR-03。署名済み計画・モデル固定版・独立作業場所の準備に続き、通常Taskサービスの一覧・開始・停止・状態読取、固定検証時の差分レビュー・認証付き受入/取消の台帳同期、依頼元の会話への結果通知をV2専用参加者へ明示opt-inで接続している。通知には元の両roleのprofile/provider/model/effortを残し、同じ会話の次の明示入力で現在を照合する。新経路の確認は合成provider/検証・ブラウザーHTTPを使うfixtureであり、実利用者の受入ではない。本番起動、モデル割当画面、自然な差戻しを含む一巡、復旧UI、実provider・実機での常用判定は未完了。以降の「現在地」表は計画基準commit時点の棚卸しとして読む。

## 1. 完成条件を「日常開発を任せられる」に置く

Negi-Teamsを普段の開発の入口にし、依頼から結果の確認・修正・次の仕事までを完結できる状態を目指す。バックエンドにはCodex App Serverなどを利用する。独自IDEや推論エンジンの開発は必要ない。

標準の利用環境はWindowsのPC。PCでは会話、コード差分、検証結果、複数プロジェクトを扱う。スマートフォンには、要判断の確認、停止、結果レビュー、追加指示の専用導線を用意する。スマートフォンへPCの全作業画面を縮小して詰め込まない。

普段の一巡は次のとおり。

1. プロジェクトを開き、日本語の依頼と必要なファイル・画像・仕様を渡す。
2. 担当が既存コードと指示を確認し、必要な範囲の計画・契約を作る。
3. 許可済み範囲で実装・調査・検証を進め、進捗と判断が必要な理由を表示する。
4. 差分・成果物・検証・未確認事項を確認し、「ここを直して」と自然に指示する。
5. 元の成果を保持して修正版を作り、利用者の受入／差戻しを記録する。
6. 同じ仕事を継続するか、別の会話・プロジェクトへ移る。再起動しても対象と状態が分かる。

通常の作業でJSON、DB、署名ファイルの手修正や不明なプロセスの手動killを要求する状態は、常用合格にしない。契約や証拠はシステムが生成し、利用者には作業範囲と成果を読める形で示す。既に許可された操作を繰り返し確認させず、新しい権限・対象・外部副作用が必要になった時に確認する。利用者による成果の受入は、ツール操作の許可やテスト成功とは区別する。

### 常用合格と全体計画の完了

本書のM6が「Codexの代わりに常用してよいか」の判断点。全体計画のPhase 0〜8、既存NT-001〜073は保持し、今回のNT-074〜075を追加する。Jevの全gate、知識寿命、適応制御、追加providerなどの残工程もM7で継続する。常用合格を全Phaseの完成宣言へ換算しない。

## 2. 現在地と再利用するもの

現在は、狭い実作業の縦断と主要画面を作った段階。普段の開発全般を任せられるという証拠はまだ足りない。次表は基準コミットの記録であり、今回新しい実モデル試験を行った結果ではない。

| 領域 | 確認できた範囲 | 次に埋める差 |
|---|---|---|
| 1件の実作業 | 実統括→契約→実装→固定検証→レビュー待ち→同じ統括へ結果通知の小さな実例 | 作業種類を広げ、利用者の修正指示・受入まで通す |
| 並列・統合 | 別ファイルの限定作業を並列実行し、統合・次baselineへ進む実例 | 同一領域の競合、取消、部分失敗を含む日常運用 |
| 競合解決 | 元成果と条件を固定する専用`integration_resolution`経路と限定fixture試験 | 新経路での実provider実行と実コードの品質確認 |
| 会話・保存 | 保存済みsetup＋indexed通常起動の単一Codex統括で、保存・同一会話再開・idle時の通常切替 | モデル変更を伴う切替、一般的なunknown・owner・切断復旧 |
| UI | Material 3 Expressiveの主要画面、PC一覧＋詳細、スマホ単一詳細。ブラウザーで狭幅・明暗を確認 | 復旧・モデル設定・添付・差戻しまで一巡を完成。実機keyboard/safe-areaと利用者受入 |
| モデル設定 | catalog照合、署名済み設定、runの固定版、限定したeffort選択 | 固定役割名とmodel・権限・枠の結合を解く |
| 調査ツール | native調査の開始はコードで保留。CLI設定再読込によるMCP隔離不足が記録されている | 実際に強制できるツール境界を用意し、権限拒否を実証 |
| 知識・Jev・Policy | 候補／承認／次回適用／取消やshadow・限定比較の土台 | 日本語校正、知識寿命、複数事例、効果、人間承認。一般的な節約効果は未実証 |

証拠: [実行と結果伝達](negi-teams-verification-handoff.md)、[実コード統合](negi-teams-code-integration-qa.md)、[専用競合解決](negi-teams-integration-resolution.md)、[会話ライフサイクル](negi-teams-conversation-lifecycle.md)、[M3設計](negi-teams/material3-expressive-ui.md)、[Phase 5](negi-teams-phase5.md)、[Phase 6](negi-teams-phase6.md)、[Phase 7](negi-teams-phase7.md)。調査の開始保留は`src/server/master/researchToolPolicy.ts`にも存在する。

## 3. 実装する順番

役割・実行profileの固定化を先に作り、それに日常作業・復旧・ツール・UIをつなぐ。画面は各段階の操作が成立する時点でM3に統合する。既存画面を再び一括作り直す順番にはしない。

| 段階 | 作るもの | 終了条件 | 元のPhaseとの関係 |
|---|---|---|---|
| M0 現在地の固定 | 代表作業、能力表、証拠台帳、未完了一覧 | 実装／fixture／実provider／人間受入を区別し、次の1件が選べる | 0〜8を横断。本書は計画の入口であり、全シナリオの棚卸し完了ではない |
| M1 モデルを後から替えられる基盤 | provider profile、役割割当、権限分離、Taskへの固定版、統括の明示切替 | 役割ごとのモデル変更、同じモデルで全役割、旧版への復帰ができる。既存runに影響しない | 3〜4・7〜8の共通基盤 |
| M2 一人で普段使いする一巡 | 依頼・添付・計画・実行・diff・固定検証・自然な差戻し・受入・継続 | バグ修正／機能追加／UI修正／文書作業をUIから完結。小仕事に不要な委任や承認を増やさない | 2〜3・6・M3 UI |
| M3 止めても戻れる | 停止、再接続、unknown照合、owner、残存process、backup/restore、保存版移行 | 二重送信・証拠の消失・旧承認の流用を防ぎ、復旧画面から現在地へ戻れる | 3〜4・8 |
| M4 調査・ツール・限定並列 | 強制できるツール境界、必要なMCP/browser等の登録、並列と競合解決 | 許可内の調査・編集が使え、禁止操作が拒否される。部分失敗でも元成果を保つ | 4・8 |
| M5 導入と運用の仕上げ | 初回setup、更新、診断、性能、PC/スマホの全導線 | 通常操作を手順書なしで辿れる。更新・復元・実機操作の証拠がある | 0・8・M3 UI |
| M6 実プロジェクトで常用判定 | 代表作業の継続利用、利用者のレビュー、残件の整理 | 第5節の必須条件を満たし、利用者が常用可と判断する | 常用開始の受入点 |
| M7 全体計画の残工程 | Jev校正、知識寿命、評価・限定比較・Policy、必要な追加provider | 各NT要件の実装・検証・受入を個別に閉じる。利益のない自動化は無効で運用できる | 5〜8ほか残要件。M6後も継続 |

M1〜M7は要件をまとめる工程名として保持し、現在の実装順は冒頭のR1〜R7とR2の依存表を正とする。M4は権限境界、M5は日常導線と保存互換が揃ってから受入する。途中の実プロジェクト試用は可能だが、保留中の機能や未確認の復旧を常用合格とは扱わない。

### 実装へ渡せる作業単位

各CRは1件の変更契約または小さな連続契約に分ける。主担当が統合し、通常は一つの作業領域に一人のwriterを置く。保存互換・署名・権限・並行実行の変更は、範囲を絞った独立レビューを付ける。

| ID | 作業と主な変更対象 | 前提 | その単位の受入 |
|---|---|---|---|
| CR-01 | S01〜S12を既存証拠へ対応付け、導入環境／実catalog／未完了の能力表を作る。実装状況docs | なし | 未確認を成功で埋めず、baseline・対象・結果・実行種別を記録 |
| CR-02 | versioned profile/role bindingとprovider別catalog。`projectConfiguration`、`vaultRunConfig`、`appServerClient`、setup | CR-01 | V1読取とV2旧reader拒否。対応model/effortのみ登録。権限はprofileに混ぜず、新形式のTask実行はまだ有効化しない |
| CR-03 | Task署名／planner provenance／実行台帳／schedulerへ固定版を伝播。`taskAuthoring`、`approvedTaskPlan`、`taskDispatchTools`、`singleTaskRunner`、`scheduler` | CR-02 | 全Task参加者gate後だけ対応経路のV2 run書込みを解禁。role/model変更で権限・枠は増えず、確定済みTaskは再解決しない |
| CR-04 | 常駐統括とTask担当のbinding分離、設定画面と明示した次会話切替。`master/brain`、`codexAppServerBrain`、session、setup UI | CR-02〜03 | 切替前後のthread/settings/proofが一致。失敗時に履歴と旧設定を保持 |
| CR-05 | 日常入力とcontext。会話UI、添付、Context Compiler、指示読取 | CR-03〜04 | 日本語、選択ファイル・画像、repoのAGENTS/適用skillを扱う。長い会話は出典付き引継ぎ。秘密や履歴全文を無条件送信しない |
| CR-06 | diff／検証／成果レビューと自然な再修正。artifact、review、Task authoring、会話UI | CR-05 | 「この部分だけ直す」が元要求・差分・指摘へ結び付き、元成果を失わず次版を受入できる |
| CR-07 | 通常停止・切断・結果不明・再起動の照合とprocess所有権。Task execution、Master、storage | CR-03〜04 | intent保存前後とRPC前後の障害を分類。同じ要求を自動再送せず、未確認の終了を完了表示しない |
| CR-08 | 保存領域全体のbulk migration、storage版reader/writer参加条件、backup/restore、保持 | CR-07 | 移行失敗で旧原本が読める。混在版writerを拒否。署名履歴・profile・成果を復元。V2 Taskの開始gateはCR-03で先に実施 |
| CR-09 | 調査と外部ツールの強制境界。provider adapter、tool policy、MCP仲介 | CR-03・07 | 隠れたMCP・未登録tool・write/network禁止を実拒否。native調査の保留は実証後のみ解除 |
| CR-10 | 日常で必要なbrowser/MCP/terminal/成果物の入口。登録toolとM3進捗・確認UI | CR-05・09 | 必要な操作の入力→許可→実行→成果が追える。登録名だけで「対応済み」にしない |
| CR-11 | 限定並列と新しい競合解決経路の実作業検証。worktree、integration_resolution | CR-06〜09 | 別領域並列、同一領域拒否、統合・取消・再開・固定検証を実コードで確認 |
| CR-12 | setup/更新/診断/性能とM3全導線。project setup、storage console、フロント | CR-04〜08・10〜11 | dirty作業を保護し、更新→復元可能。PC/狭幅/実機で操作できる |
| CR-13 | 2 repo以上で試用し、障害と介入を直す。第5節の証拠台帳 | CR-06〜12 | 常用基準を満たす実作業証拠と利用者の判断。未解決事項を残して判定可能 |
| CR-14 | Jevのgate別日本語校正・費用上限・off/shadow/active。Phase 5 | CR-03・06 | 必須検証／権限を削らず、gate別の独立ケースで品質・保留・費用を評価 |
| CR-15 | 知識寿命・複数事例・訂正・依存／派生cache失効。Phase 2・6 | CR-06・08 | 誤ったLessonの取消と対象限定が次Taskへ反映される |
| CR-16 | 承認した範囲での比較・Policy改善（16a）、追加adapter（16b）。Phase 7・8 | 16a: CR-02〜04・14〜15。16b: CR-02〜04・07・09 | 固定条件で利益を評価、将来runのみ適用、旧版へ戻せる。新providerは個別に能力受入し、Jevの完成を追加providerの前提にしない |

最初の実装はCR-01で実際の不足を固定し、CR-02→CR-03の最小縦断へ進む。役割割当の全UIを先に作らず、「二つの登録profileを切り替えて新しいTaskだけに適用する」サーバ境界を先に確認する。次にCR-04のM3設定画面へつなぐ。

## 4. 常用前に通す代表シナリオ

各行について、未着手／fixture確認／実provider確認／利用者受入／保留を別々に記録する。記録にはcommit、環境・adapter/profile版、操作、固定検証、成果、未確認事項を含める。

| ID | シナリオ | 確認する結果 |
|---|---|---|
| S01 | 初回導入・既存repo・dirty repo・別projectへ移動 | 既存作業を消さない。現在の安全条件を満たさない時は理由とworktree等の選択肢が分かる |
| S02 | バグ修正と機能追加 | 調査→短い計画→編集→固定検証→差分→利用者受入をUIから完結 |
| S03 | 画像を添付したUI修正 | 参照画像と実画面を照合し、必要なbrowser確認を証拠へ結ぶ |
| S04 | 自然文による部分差戻し・要求追加 | 元要求と追加要求を区別し、成果A→指摘→成果Bを辿れる |
| S05 | 調査／仕様／文書作業・AGENTS/skillの適用 | 実装権限を使わず、出典と未確認事項を返す。必要な指示を保持 |
| S06 | 役割ごとのmodel変更・同じmodelの全役割割当・旧版へ復帰 | 設定画面から次回へ反映。進行中・確定済みrunのprofileと権限は変わらない |
| S07 | 会話継続・長い文脈の引継ぎ・新規会話・再起動 | 依頼の混線、旧承認の持越し、無断再送がない。モデル変更時の新会話を表示 |
| S08 | 二つの独立作業・競合・統合後の再修正 | 同一領域は二重writerにしない。元成果と条件を保持し、統合結果を検証 |
| S09 | 停止・接続断・RPC ACK喪失・途中保存失敗・残存process | 未送信／終了確認／結果不明が分かり、照合後に安全に次の操作を選べる |
| S10 | 更新・保存形式移行・旧writer・backupから復元 | 混在版を拒否し、証拠と署名付き設定を保つ。復元の成功を実際に確認 |
| S11 | 未登録MCP・禁止write/network・期限切れ承認・返却model不一致 | provider前または強制境界で拒否し、成功を偽装せず監査記録を残す |
| S12 | PCと実スマホで確認・停止・差戻し・再接続 | 各専用導線、キーボード、safe-area、深いリンク、空/失敗/取消、読上げ・focusを確認 |

障害・禁止操作の試験は隔離したfixture／一時repoで行い、実プロジェクトの原本を故障試験に使わない。外部送信や費用を伴う実試験は、対象・データ・上限を決めた試験契約で行う。

## 5. 「そろそろCodexの代わりに使える」の判定基準

以下は計画上の初期基準。件数だけで品質を保証せず、代表シナリオと重大障害の有無を併せて判断する。

- **2つ以上の実repo、5作業日以上、合計10件以上**の実作業をNegi-Teamsから実施する。バグ修正・機能追加・UI・調査/文書・差戻しを含める。並列/競合と障害は別の隔離試験でもよい。
- 成果ごとに必須検証と利用者の受入を記録する。`ready_for_review`、検証成功、AIレビューを人間の受入へ換算しない。
- S01〜S12に対応する証拠があり、禁止操作・二重実行・復旧の必須ケースに未解決の失敗がない。
- 無許可の送信／書込み、データ消失、成果の取り違え、二重実行、復旧不能、通常の開発を阻む不具合が残っていない。軽微な既知制約は影響と回避方法を明示する。
- 通常の一巡で内部ファイルの手修正を必要としない。利用者の質問・好みの指示と、障害回避の介入時間を区別して記録する。
- Windows PCでの導入・更新・backup/restoreと、実スマホの確認・停止・差戻しが通る。
- 性能の初期目標は、ローカルの操作受付p95 1秒以内、一覧・詳細p95 2秒以内、通常起動15秒以内。目標データは1,000 run／10,000 event、測定機のCPU・メモリ・保存先を併記する。provider応答待ちは別計測とし、巨大履歴の全件読み込みを画面表示の条件にしない。
- 最後に利用者が代表作業を確認し、常用開始の可否と残す制約を判断する。

以前のCodex作業と比較する場合は、要求を満たした成果あたりの時間・手戻り・費用・人間介入を記録する。同じ本番編集を二重に実行して比較しない。モデルや要求が異なる履歴のトークン差を、改善効果とは断定しない。

## 6. UIを作り変えるタイミング

Material 3 Expressiveを共通のtokens・type・shape・motion・状態表示に使う。主要画面の既存実装を引き継ぎ、以下の順に追加する。

1. R1で停止、結果不明、照合、復元、再接続の導線。
2. R2で会話、契約確認、進捗、diff・検証、成果受入と反映。
3. R3で接続先/モデル、役割→profile、作業構成、変更履歴と復帰。
4. R4で添付、自然な差戻し、成果の版と再受入。
5. R5で調査・ツール確認・並列・競合の状態。
6. R6でPCとスマホの一巡を通して調整し、実機と利用者が確認。

PCは一覧と詳細を同時に扱い、スマホは要判断を入口に一件ずつ扱う。状態変更中、空、失敗、取消、再接続、旧リンクも同じ完成条件に含める。見た目のスクリーンショットだけで操作受入を閉じない。

共通tokensは色、typography、shape、spacing、状態、motionを一つの設計として管理する。M3 Expressiveの適応するcomponentsと強調表現を各工程へ適用し、Webのmotionは[公式のmotion physics仕様](https://m3.material.io/styles/motion/overview/how-it-works)を参照して実装する。操作を中断・変更した時の動きとreduced motionも確認する。Androidのcomponent導入だけでWeb画面の刷新が完了した扱いにはしない。

## 7. 仕様・進捗・実装との関係

本書は製品の到達点、実装順、受入条件の計画。既存のPhase 2運用仕様の正本`NT-SPEC-VAULT-PHASE2` v3や署名済みTask契約を置き換えない。実装に進む時は、対象CRに必要な仕様変更を同じ正本の新版または適切な新仕様として確定し、既存runへ遡及適用しない。

進捗はCRとNT要件に対して、設計済み／実装済み／fixture確認／実provider確認／人間受入を更新する。Phaseの一部成功を総合の完成率へ換算しない。日程は最初の縦断の実績、復旧の難所、利用者の試用時間を確認してから見積もる。

計画初版の作成時点では文書と要件対応だけを更新した。その後のCR-02実装は[証拠台帳](negi-teams-readiness.md)と[実装状況](negi-teams-implementation-status.md)へ記録する。モデル割当UI、追加provider、実モデルでの新しい割当の実証は未完了。

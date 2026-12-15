# Codexの代わりに使うための実行プラン

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

## 2026-10-13: 実行プラン47・通常一巡成功後は大きい読取費用と実repo一巡へ進む

**常用合格前。** [計画版70](negi-teams-codex-replacement-plan.md)・[モデル設計29](negi-teams-model-role-design.md)と全R1〜R7/S01〜S12を保持する。通常v12は全一巡/exit0、原本/履歴/再送なし/未受入の新成果版を確認した。約29.18分、採用166秒/採用後Task取得166秒で速度は未合格。変更後sourceの重点6件/noEmit/buildは成功したが、通常v12の全一巡は変更前sourceの証拠。[詳細](negi-teams-implementation-status.md#2026-10-13-通常v12の全一巡が成功読み取り共有を本体へ反映常用と速度は未合格)

| 順序 | 次の成果と終了条件 |
|---|---|
| N1b / R1 | 初回replay・Review登録の大きいpure readの重複を減らす。readonly scopeはappend/署名/register/provider前に閉じ、登録bytes/title/digest、closing拒否・履歴・結果不明/再送禁止を保持する。全snapshot scopeはsummary6並列とwriter待機の証拠まで広げない |
| N1a/N1b / R1 | 改善後の固定sourceでfresh通常一巡、起動・受付・一覧/詳細・公開を実測。Task300秒/HTTP180秒/driver1800秒を保持し、既存の全操作・期待を通す。単一fixture時間をp95へ換算しない |
| N4 / R2 | 対応済み構成で実repo一件の依頼→計画→編集/固定検証→差分/修正→利用者受入→元repo反映→同じ会話の次依頼を完結。dirty workと競合時の成果を保持 |
| N3/N5 / R3 | 五設定の独立承認/登録と通常dispatch、共通adapter/project handoff/Task例外/任意workflow。モデル/仕事/工程/policyを独立変更し、A→B→A、一担当・同モデル全担当を実行 |
| R4〜R7 | 日常入力/文脈・実tools/必要な並列/統合、Windows導入/更新/保存互換/容量、M3全画面/実機、2実repo・5作業日・10完結実Task・S01〜S12・利用者受入 |

RoleDefinition/WorkflowTemplate/ExecutionProfile/RoleBinding/ExecutionPolicyの独立版管理、Task→project→全体既定、確定Taskの完全snapshotを保持する。対応adapter内の新モデルは設定追加、未知provider/codec/能力はadapter追加と受入で対応する。五設定保存はstaged/実適用false、Task3準備は登録/実行false。M3刷新は各backend操作と合わせ、R6で残画面を統一する。全Phase/NT/CR・知識寿命/Jev/比較改善/追加adapterと初期性能目標は継続する。

## 2026-10-13: 実行プラン46・採用処理の大きい反復を改善して実repo一巡へ進む

**常用合格前。** [計画版69](negi-teams-codex-replacement-plan.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。通常v11は復元・再起動/再送なし・新修正検証を確認し、採用POST180秒timeoutでexit1。通常全一巡は未合格。[証拠と次の判断](negi-teams-implementation-status.md#2026-10-13-通常v11は採用postの180秒timeout性能改善へ重点を移す)

| 順序 | 作業と終了条件 |
|---|---|
| N1a/N1b / R1 | 採用prepare/publication/readbackの反復を実測・監査して改善。署名前/commit前/closingの照合・原本・結果不明/再送禁止を保持し、同じTask300秒/HTTP180秒/driver1800秒で通常全一巡を完結 |
| N1b / R1 | 起動・受付・一覧/詳細・公開の大きい費用を減らす。数msの候補を主たる改善に数えず、全snapshot scopeはsummary6並列/hold/writer待機を確認するまで導入しない |
| N4 / R2 | 対応済み構成で実repo一件を依頼→編集/検証→差分/修正→利用者受入→元repo反映→次依頼まで完結 |
| N3/N5 / R3 | 五設定の独立承認/登録・通常dispatch、共通adapter・project handoff・Task例外・任意workflow。モデル/仕事/工程/policyの独立変更とA→B→Aを実行 |
| R4〜R7 | 日常入力/文脈・実tools/必要な並列/統合、Windows導入/更新/保存互換/容量、M3全画面/実機、2実repo・5作業日・10完結実Task・S01〜S12・利用者受入 |

五設定の独立管理、Task→project→全体既定の解決、固定snapshot保持、対応adapter内の新モデルの設定追加と未知provider/codec/能力へのadapter追加を保持する。保存はstaged/実適用false、Task3準備は登録/実行false。M3刷新は各backend操作と合わせる。全体Phase/NT/CR・知識寿命/Jev/比較改善/追加adapterと性能目標は継続する。

## 2026-10-13: 実行プラン45・通知と画面読取を調整して通常一巡と実作業へ進む

**常用合格前。** [計画版68](negi-teams-codex-replacement-plan.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。通常v10は公開POST成功後のTask要照合でexit1。public snapshotだけが追跡通知を待ち、通知自身のsource読取は直接照合する修正を追加した。重点試験の成功を通常全一巡へ換算しない。[証拠と限界](negi-teams-implementation-status.md#2026-10-13-結果通知と公開後のtask読取を調整常用と通常一巡は未合格)

| 順序 | 次の成果と終了条件 |
|---|---|
| N1a / R1 | 修正後の固定sourceでfresh通常一巡。同じTask300秒/HTTP180秒、保存済み原本・履歴prefix・同じReviewの新成果版・未受入・正確なprovider回数・再起動時の再送なしを確認 |
| N1b / R1 | 追加したsnapshot/planner内訳で起動・読取・公開を実測。既知通知待機は速度改善とは数えず、重複処理を減らす。通知登録前の読取、別Task/別操作のguard競合、通知固着は別に確認 |
| N4 / R2 | 対応済み構成で実repo一件を依頼→編集/検証→差分/修正→利用者受入→元repo反映→次依頼まで完結 |
| N3/N5 / R3 | 五設定の独立承認/登録と通常dispatch、共通adapter・project handoff・Task例外・任意workflow。モデルだけ/仕事・工程だけ/両方/policyだけ、A→B→A、一担当/同モデル全担当を実行 |
| R4〜R7 | 日常入力/画像・AGENTS/skills・長い会話、実tools/並列/統合、Windows導入/更新/保存互換/容量、M3全画面/実機、継続利用 |

常用条件は2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入。五設定の独立管理と固定snapshot保持、対応adapter内の新モデルの設定追加、未知provider/codec/能力へのadapter追加を保持する。五設定保存はstaged/実適用false、Task3準備は登録/実行false。M3刷新は各backend操作の完成に合わせる。初期性能目標と全体Phase/NT/CR、知識寿命/Jev/比較改善/追加adapterの残要件も保持する。

## 2026-10-13: 実行プラン44・通知と通常読取の競合を確認して実repo一巡へ進む

**常用合格前。** [計画版67](negi-teams-codex-replacement-plan.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。通常v10は復元/解放・再起動/モデル再送なし・新修正固定検証・保存POSTのHTTP200/publishedまで通過したが、直後のTask表示needs_reconciliationでexit1。通常一巡は未合格。Taskの工程別計測と失敗時の認証済み応答保存を追加し、投影互換性・診断安全性・既存HTTP契約・適用後noEmit/buildを確認した。[現在の証拠](negi-teams-implementation-status.md#2026-10-13-通常v10は公開後のtask要照合で未合格読取の工程別計測を追加)

| 順序 | 次の成果と終了条件 |
|---|---|
| N1a / R1 | planner確認の固定サブフェーズで通知/読取のguard競合を再現・確定。権限・fresh確認・自己待機/再送禁止を保持して修正し、同じTask300秒/HTTP180秒でfresh通常一巡を完結 |
| N1b / R1 | 起動・受付・Task/Review・公開を実測して重複を減らす。照合の省略や期限延長を改善にしない。ACK喪失・途中保存・backup/restoreを照合 |
| N4 / R2 | 対応済み構成で実repoの依頼→計画→編集→検証→差分/自然文修正→利用者受入→元repo反映→次の依頼を完結 |
| N3/N5 / R3 | 五設定の独立承認/登録と通常dispatch、共通adapter・project handoff・Task例外・任意workflow・次Task適用。四変更・A→B→A・一担当/同モデル全担当を実行 |
| R4〜R7 | 日常入力/画像・AGENTS/skills・長い会話・調査/文書、実tools/並列/統合、Windows運用/容量、M3全画面/実機、継続利用で受入 |

常用条件は2実repo以上・5作業日以上・10完結実Task以上・S01〜S12・利用者受入。五設定の仕事内容/工程/model/profile/割当/policy独立管理と確定snapshot保持、対応adapter内の新モデルの設定追加、未知provider/codec/能力へのadapter追加を保持する。現在の保存はstaged/実適用false、Task3準備は登録/実行false。M3刷新は各backend操作の成立と一緒に進める。起動15秒・受付p95 1秒・一覧/詳細p95 2秒・1,000run/10,000event、全体Phase/NT/CRと追加要件は未合格のまま保持する。

## 2026-10-13: 実行プラン43・Reviewの版を正しく確認して通常一巡から実repoへ進む

**常用合格前。** [計画版67](negi-teams-codex-replacement-plan.md)・[モデル設計29](negi-teams-model-role-design.md)と全R1〜R7/S01〜S12を保持する。通常v9は修正版公開POSTが155,223msでHTTP200/publishedを返したが、新Review IDを要求する誤った試験期待でexit1。認証済み修正版GETと全旅程は未証明である。独立監査で同じReview IDの新成果版・履歴prefix保持と追記を確認し、試験を訂正した。公開HTTP重点ケースは同じID、新成果/前成果hash、未受入、再起動時のモデル再送なしまで成功した。[現在の証拠](negi-teams-implementation-status.md#2026-10-13-通常v9は公開応答後の試験期待で失敗reviewの版を確認する契約へ訂正)

| 順序 | 作業と終了条件 |
|---|---|
| N1a / R1 | 訂正したfresh通常v10で初回Task→修正失敗→署名付きnative復元/解放→再起動→新修正→同じReview内の新しい未受入成果版を完結。Task300秒/HTTP180秒/driver1,800秒を保持し、原本・履歴prefix・実認証GET・正確なprovider回数を確認 |
| N1b / R1 | 起動・受付・Task/Review・dispatch・公開を段階別に実測。保存ACK喪失、途中保存、backup/restoreを照合。鮮度や認証を省略せず、初期性能目標へ改善 |
| N4 / R2 | 対応済み構成で実repo一件。依頼→計画→編集→検証→差分/自然文修正→利用者受入→元repo反映→同じ会話の次依頼。dirty作業を保持 |
| N3/N5 / R3 | 五設定の独立承認/登録・完全固定版の通常dispatch、共通統括adapter・project handoff・Task例外・任意workflow・次Task適用。モデルだけ/仕事・工程だけ/両方/policyだけ、A→B→A、一担当/全担当同モデルを実行 |
| R4/R5 | 添付/画像・AGENTS/skills・長い会話・調査/文書、terminal/browser/MCP、成果物、必要な独立worktreeと並列/統合/取消/部分失敗 |
| R6 | Windows導入/更新・保存互換/backup・restore・容量/性能、Material 3 Expressive全画面とPC・実スマホの操作 |
| R7 | 2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入。日常作業を妨げる重大障害を解消 |

モデル・仕事内容・工程・担当割当・実行条件を独立して版管理する。設定はTask→project→全体既定で解決し、確定Taskの完全snapshotを保持する。対応adapter内の新モデルはcatalog/profile更新で追加し、未知provider/codec/能力は追加adapterで確認する。五設定保存は現在staged/実適用false、Task3準備は登録/実行falseであり、実適用の完了とは扱わない。

Material 3 ExpressiveはR1の復旧、R2の会話/差分/成果、R3の設定、R4/R5の入力/toolsと各backend操作の完成時に刷新し、R6で元ebi-teamの残画面を統一する。限定試用はR1対象経路と実repo一件/使用toolの権限・停止・復旧が通った時点で判断する。日程はR1と実repo一巡の実測後に見積もる。通常起動15秒・受付p95 1秒・一覧/詳細p95 2秒・1,000run/10,000eventと、全体Phase/NT/CR・知識寿命/Jev/比較改善/追加adapterの残要件を保持する。

## 2026-10-13: 実行プラン42・修正版の保存応答と結果通知を分ける

**常用合格前。** [計画版67](negi-teams-codex-replacement-plan.md)・[モデル設計29](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。固定sourceの通常v8は署名付きnative復元/解放、再起動時のモデル再送なし、新修正の固定検証まで確認したが、採用POSTが180秒timeoutとなりexit1。全795pathのlaunch hashは終端で一致した。**新Reviewの通常公開と全一巡は未合格。** 終端記録

保存済みmetadataと独立したコード監査は、commit/Review・Task反映/scheduler settlement後も同期POSTが結果通知と完全な状態読取を待つ経路を示した。自己Promise cycleは確認されず、timeout直前まで進行している。監査。旧fixtureを再送・修復して合格扱いにしない。

| 順序 | 次の作業と終了条件 |
|---|---|
| N1a | 認証済みcommitとcurrent Review登録後に保存応答を返し、通知を追跡する固定候補を実装。重点3ケース/noEmit/build/独立監査accept済。fresh authority/stillCurrent保持。通常全一巡は未合格 |
| N1a通常 | 固定候補で同じ5分Task契約のfresh試験。失敗→復元→再起動→新修正→新しい未受入Reviewを通常経路で完結 |
| N1b | 起動/受付/Task・Review/dispatch/公開を分けて実測し、重複読取を減らす。ACK喪失・途中保存/backup・restoreを照合。timeout延長や認証省略を性能改善にしない |
| N4 / R2 | 対応済み構成で実repo一件。依頼→編集→検証→自然文修正→利用者受入→元repo反映→同じ会話の次依頼 |
| N3 / R3 | Task3専用の固定設定・独立実行承認・登録を作り、HTTP/index/startup/owner/scheduler/runner/Reviewへ伝播。準備だけで実行しない |
| N5 / R3 | 共通統括adapter、project別handoff、Task例外、任意workflow、次Task適用。四変更・A→B→Aを実dispatchし、旧Task/他project保持を確認 |
| R4〜R7 | 日常入力/tools/並列/統合、Windows導入・更新/容量、M3全画面/PC・実スマホ、2実repo・5作業日・10完結実Task・利用者受入 |

新方式の設定保存はstaged/実適用false、Task3は登録/実行false。通常起動15秒、ローカル受付p95 1秒、一覧/詳細p95 2秒、1,000run/10,000eventの性能目標、知識寿命/Jev/比較改善/追加adapter等の全体残要件を保持する。

## 2026-10-13: 実行プラン41・出典認証を閉じて通常Review再試験へ

**常用合格前。** [計画版66](negi-teams-codex-replacement-plan.md)のR1〜R7/S01〜S12と[モデル設計28](negi-teams-model-role-design.md)を保持する。過去planner sourceをstage inventoryのfresh前後観測へ独立させ、V2/Task3へ接続した。署名key・root/masters/master・owner bytes・canonical cwdのclosing照合を追加し、7実filesystem変更のred→green、runtime欠落/改変保留、最終noEmit/build、固定source3pathの独立監査acceptを確認した。[現在の実装](negi-teams-implementation-status.md#2026-10-13-過去taskの出典読取を独立させ認証の前後一致を確認)

通常v7はnative復元/解放、再起動/モデル再送なし、新修正の固定検証まで成功し、修正版公開409で終端失敗。新sourceの通常一巡は未合格。最終sourceのV2/Task3 live/replay2経路と承認前後のcontext変更保留1件も確認した。旧エラー期待を現在の依存資料拒否に合わせ、公開なしの確認を保持する。固定candidate `b52729eae1238497799eaec79dc1b583844bdb281d602d85c64f53541a53d327` と元5分契約でfresh通常v8を行う。既存driverはimport/moduleとGET間隔の調整だけを保持し、旧unknown操作を再送しない。

| 次の単位 | 成果と終了条件 |
|---|---|
| N1a | 関連provenance回帰は確定。fresh通常経路で失敗→復元→再起動→新修正→新Reviewを完結。旧原本/履歴を保持 |
| N1b | 段階別実測で起動/受付/Task・Review読取を改善。unknown/ACK喪失/途中保存/backup・restoreを照合。fresh認証/終了確認保持 |
| N4 | 対応済み構成で実repoの依頼→編集→検証→自然文修正→利用者受入→元repo反映→会話継続を完結 |
| N3/N5 | 新方式の独立承認/登録/通常dispatchと完全固定版伝播、共通統括adapter/Task例外/handoff/任意workflow/次Task適用。四変更・A→B→Aを実dispatch |
| R4〜R7 | 日常入力/tools/並列/統合、Windows運用/容量、M3全画面/実機、2実repo・5作業日・10完結実Task・利用者受入 |

五設定M3編集/保存はstaged/実適用false、新Task3準備は登録/実行false。部品の検証や合成fixtureを常用合格へ換算しない。現在の初期性能目標（起動15秒/受付p95 1秒/一覧詳細p95 2秒/1,000run・10,000event）は未合格。知識寿命/Jev/比較改善/追加adapter等の全体残要件も保持する。

## 2026-10-13: 実行プラン40・Review完結から自由切替と常用へ

**常用合格前。** [計画版66](negi-teams-codex-replacement-plan.md)と[モデル設計28](negi-teams-model-role-design.md)の完成条件を保持する。これは計画更新で、新しい実装採用・実モデルのTask完結・利用者受入を追加していない。下の版は履歴として保持する。

最新の通常source隔離試験v7は、署名付きnative復元/解放、再起動時のモデル再送なし、新修正の固定検証まで確認し、修正版公開のHTTP409でexit1。新Review/通常全一巡は未合格。provider/確認はfixtureであり、利用者の実作業受入ではない。終端記録を現在の試験結果とする。

historical source改善候補は独立レビューでkey/directory/ownerのclosing equality不足と候補hash不一致が指摘されている。監査の修正・最終source固定・関連回帰・型検査/build・再レビュー後にfresh通常試験へ進む。現在はv8未起動。元の失敗操作の再送や、部分公開metadataだけを成功へ換算しない。

| 優先 | 作業単位 | 終了条件 |
|---|---|---|
| 1 | N1a: source closure/監査修正と最終候補の確認 | stage/署名key/authority directory/ownerの前後一致、schedulerから独立した履歴読取、live admission保持。回帰のfixture失敗を明示し、候補を完全固定 |
| 2 | N1a: fresh通常一巡 | 元5分契約で失敗→復元→再起動→新修正→新しい未受入Review。旧出典/原本保持、二重送信なし |
| 3 | N1b: 速度とunknown照合 | 段階別実測、重複と待ち時間削減、ACK喪失/途中保存/backup/restore。認証と終了確認保持 |
| 4 | N4: 実repo一件完結 | 依頼→実編集→検証→自然文修正→利用者受入→元repo反映→同じ会話の次依頼。dirty作業保持 |
| 5 | N3: 新設定の実適用 | 独立実行承認/登録と通常HTTP/index/startup/owner/scheduler/runner/Reviewへ完全固定版を伝播 |
| 6 | N5: 自由変更 | 共通統括adapter/Task例外/handoff/任意workflow/次Task適用。四変更、A→B→A、一担当/同モデル全担当、旧Task保持を実dispatch |
| 7 | R4〜R7: 日常機能・運用・継続利用 | 入力/画像/指示/長い会話、実tools/並列/統合、Windows導入/更新/容量、M3全画面/PC・実スマホ、常用判断 |

N2の五設定M3編集と署名保存は再利用し、staged/実適用falseを表示する。Task3準備は登録/実行false。独立したモデル設計/UI作業はN1と並行でき、N4を全provider/任意workflowの完成まで待たせない。使用するtoolの権限と停止/再起動/backup/restoreは実repo試用前に確認する。

常用判断はR1〜R7/S01〜S12、**2実repo以上・5作業日以上・10完結実Task以上・利用者受入**で行う。初期性能目標は起動15秒、ローカル受付p95 1秒、一覧/詳細p95 2秒、1,000run/10,000event。次の日程見積もりはN1/N4の実測後に行い、継続利用の5作業日は別に確保する。全体Phase/NT/CR、知識寿命/Jev/比較改善/追加adapterの残要件も保持する。

## 2026-10-13: 実行プラン39・native復元の出典修正後に通常一巡を閉じる

**常用合格前。** [計画版65](negi-teams-codex-replacement-plan.md)のR1〜R7/S01〜S12と[モデル設計27](negi-teams-model-role-design.md)を保持する。深いhelper path/終了証拠、独立分類した既存binaryの完全Git結果保存、native復元/owner保存の固定source pinを修正した。通常試験は修正失敗の確定と復元previewへ進んだが、復元はpin不一致でexit1。pin修正後の個別確認と通常全一巡を区別する。[現在の実装と証拠](negi-teams-implementation-status.md#2026-10-13-通常修正の結果保存とnative復元の固定出典を修正)。

| 次の単位 | 具体的な成果 | 終了の判断 |
|---|---|---|
| N1a / R1 | 修正後のfresh通常一巡、元unknown operationの照合 | 元5分契約で失敗→復元→再起動→新修正→未受入Review。旧出典/原本を保持し、不明操作を再送せず照合 |
| N1b / R1 | 起動・受付・Task/Review読取の重複と待ち時間を削減 | freshなauthority/source/終了確認を維持。起動15秒、受付p95 1秒、一覧/詳細p95 2秒、容量。ACK喪失/途中保存/backup/restore |
| N4 / R2・R4a | 対応済み経路で実repo一件を完結 | 依頼→実編集→検証→差分→自然文修正→人受入→元repo反映→同じ会話の次依頼 |
| N3 / R3 | 新Taskの独立実行承認/登録とHTTP/index/startup/owner/scheduler/runner/Review | 完全五設定/出典/固定inputを全参加者へ伝播。途中公開/停止/復旧/移設。準備確認を実行承認へ借用しない |
| N5 / R3 | 共通統括adapter、project別handoff、任意workflow、次Task適用 | 四変更、A→B→A、一担当/全担当同model、要求/実観測一致、旧Task/他project保持を実dispatch |

N2のM3五設定編集/署名保存は接続済みだが、staged/実適用false。新Task3は登録/実行false。モデル名で担当や権限を決めず、仕事/工程/モデル/割当/実行条件を別々に版管理し、確定Taskの完全固定版を使う。N3と独立する作業は並行でき、N4を全provider/全workflowの完成まで待たせない。

その後R4の日常入力/会話、R5の実tools/並列/統合、R6のWindows導入/更新/保存互換/容量/M3全画面/PC・実スマホ、R7の継続利用と障害修正を進める。常用開始は**2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入**で判断する。今回の合成28重点確認を実Task/性能/人受入へ換算しない。

## 2026-10-13: 実行プラン38・復旧完結と実repo一巡を優先

**常用合格前。** [計画版65](negi-teams-codex-replacement-plan.md)のR1〜R7/S01〜S12、[モデル設計27](negi-teams-model-role-design.md)を現在の完成条件とする。N2の五設定M3編集・署名保存は接続済みだが、`staged`/`appliedToExecution:false`。新方式の通常実適用は残る。

通常sourceの元5分契約で初回Taskは固定検証と未受入Reviewへ到達した。修正previewの元process role集合の不一致を修正し、同じ通常経路のpreview読取まで再確認した。次に修正が`needs_reconciliation`となり試験は失敗した。復元・再起動・新修正、性能、実モデル/利用者受入の合格は追加していない。[実装・失敗ログ](negi-teams-implementation-status.md#2026-10-13-通常修正previewの修正と未完了の復旧試験)。

| 次の単位 | 具体的な成果 | 終了の判断 |
|---|---|---|
| N1a / R1 | 保存した失敗fixtureから修正の送信/終了/receipt/scheduler/保存を照合し、原因と復旧操作を接続 | `needs_reconciliation`を根拠なく成功/失敗へ変えない。未送信・終了確認・結果不明を区別 |
| N1b / R1 | 通常起動/受付/Task・Review読取の重複と待ち時間を削減 | 元5分契約と失敗→復元→再起動→別修正、ACK喪失/途中保存/backup/restore。freshな元出典/権限/終了照合を保持 |
| N4 / R2・R4a | 対応済みV2等で実repo一件を最後まで完結 | 依頼→実編集→検証→差分→自然文修正→人受入→元repo反映→同じ会話の次依頼。限定試用の判断点 |
| N3 / R3 | 新Taskの独立実行承認・登録とHTTP/index/startup/owner/scheduler/runner/Review | 同じ完全設定/出典/固定inputを全参加者へ伝播。準備確認を実行承認へ流用しない。途中公開/停止/復旧/移設 |
| N5 / R3 | 共通統括adapter、project別handoff、任意workflow、次Task適用 | 四変更・A→B→A・一担当/全担当同model・要求/観測一致・旧Task/他project保持を実dispatch |

その後R4の普段の入力・会話、R5の実tool/並列/統合、R6のWindows導入・更新/保存互換・容量/M3全画面/PC・実スマホ、R7の継続利用と障害修正を進める。R1と独立するR3は並行でき、N4を追加providerや全workflowの完成まで待たせない。使う経路の権限・保存・停止・復旧は試用前に閉じる。

常用開始は2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入で判断する。性能目標（起動15秒、ローカル受付p95 1秒、一覧/詳細p95 2秒、1,000run/10,000event）と全体計画の残工程を保持する。UIは各backend操作と一緒にM3 Expressiveへ刷新し、R6で全画面と実機を確認する。

## 2026-10-12: 実行プラン37・五設定編集を接続し実適用へ進む

**目標は日常の開発をCodexの代わりに完結できること。常用合格前。** [詳細計画64](negi-teams-codex-replacement-plan.md)のR1〜R7と完成条件を保持する。N2の仕事内容・工程・モデル・割当・実行条件の通常M3編集を、認証preview/確認/版付き保存へ接続した。保存は`staged`/`appliedToExecution:false`で、新方式の実行登録・dispatchは未接続。下の実行プラン36以前は各時点の記録である。

### 常用までの順序と完了条件

| 順序 | 成果 | 合格の判断 |
|---|---|---|
| R1 | 起動・開始・状態表示の性能、停止・結果照合・再起動・復旧 | 元5分試験と失敗→復元→再起動→別修正。結果不明を自動再送しない。対応経路のbackup/restore |
| R2・R4a | 実repo一件の依頼から反映、自然文の部分修正、会話継続 | 依頼→実編集→検証→差分→指摘→修正版→人受入→元repo反映→次依頼を通常画面で完結 |
| R3 | 自由な五設定の実適用、共通adapter、統括handoff、workflowの成果引継ぎ | モデルだけ／仕事・順序だけ／両方／policyだけと旧版復帰を実dispatch。一担当・全担当同modelも確認 |
| R4 | 添付・画像、AGENTS/skills、長い会話、調査/文書、project移動 | 普段の作業を同じ依頼導線で行い、元指示・参照・成果の版を保持 |
| R5 | terminal/browser/MCP、必要な並列worktree・競合・統合 | 実操作と禁止操作拒否、停止、部分失敗、競合、統合後の再修正 |
| R6 | Windows導入/更新・保存互換・backup/restore・容量・M3全画面 | 更新/移設後の歴史読取と新作業、PC/実スマホの操作、性能/容量測定 |
| R7 | 継続利用と残障害の修正、常用開始判断 | 2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入 |

R1と独立するR3は並行できる。使用経路の停止・保存/復旧・権限を閉じてR2一件を完結した時に限定試用を判断し、R7で常用を判断する。実装期間はN1/N4の一巡とN3/N5の接続難度から更新し、最低5作業日の受入期間を別途確保する。初期性能目標は起動15秒、ローカル受付p95 1秒、一覧/詳細p95 2秒、1,000run/10,000eventであり、現在は未合格。

### 今回のN2と次の実装単位

N2は任意担当と工程、global/active project、catalog別boolean/integer/number/string/enum、完全preview、明示確認、署名save、保存/再読込、旧版選択へ接続した。旧設定と他scopeを保持し、model/account/catalogはserverで確定する。元role変更時にworkflowの固定refも新版へ更新する。保存結果不明では編集を凍結して認証読取で照合する実装だが、ブラウザーの応答喪失操作は未確認。実fixtureでの重点11件・型検査/build、実browserの保存・旧model版復帰・project別変更を確認した。[証拠と限界](negi-teams-implementation-status.md#2026-10-12-五設定のm3編集と認証preview保存を接続)を参照する。

| 次の単位 | 接続する内容 | 必須の確認 |
|---|---|---|
| N1 / R1 | 通常性能と元の修正復元経路 | fresh source/authority、開始/終了・stop/leaseを保ち、元失敗契約で再確認 |
| N3 / R3 | 新Taskの独立実行承認/登録、HTTP/index/startup/owner/scheduler/runner/Review | 完全出典と全固定input。準備確認を実行承認へ借用しない。途中公開/ACK喪失/再起動/停止/復旧/移設 |
| N4 / R2 | 対応済みV2でも進められる実repo一巡 | 未受入成果へ人受入を勝手に追加せず、修正版→人受入→反映→会話継続 |
| N5 / R3 | 共通統括adapter、project別handoff、任意workflow、次Task適用 | 四変更・旧版復帰・実観測、一担当/全担当同model、利用不能時の保留 |

モデル名で担当や権限を決めない。[設計版26](negi-teams-model-role-design.md)の五設定とTask→project→全体既定、確定Taskの完全固定版を使う。対応済みadapter内の新modelはcatalog/profile更新で追加し、新provider/未知codec/能力にはadapter実装と受入を行う。資格情報はserverへ置き、実行中のTaskを最新設定で書き換えない。

M3 Expressiveは各操作と一緒に刷新し、R6で全画面とPC/実スマホを受け入れる。今回の五設定画面はその一部である。

## 2026-10-12: 実行プラン36・常用までの実装単位を確定

**常用合格前。今回の変更は計画策定であり、実装・実provider・人受入の成功を追加していない。** [詳細計画64](negi-teams-codex-replacement-plan.md)を現在の順序と判断点、[モデル設計25](negi-teams-model-role-design.md)を自由変更の境界とする。下の実行プラン35以前は各時点の記録として保持し、[実装状況](negi-teams-implementation-status.md)と[readiness](negi-teams-readiness.md)の失敗・未完了を維持する。

| 直近の単位 | 実装する成果 | 終了の判断 |
|---|---|---|
| N1 / R1 | 通常起動・開始・状態確認の待ち時間と対応経路の復旧 | freshなauthority/plannerと開始/終了照合を保ち、元5分試験と失敗→復元→再起動→別修正を通す。p95は負荷を統制して測る |
| N2 / R3 | Material 3 Expressiveの五設定編集、preview/確認/保存/旧版選択 | 完全履歴、server catalog、同一origin、完全preview承認を保持。`staged`と実適用を区別。実ブラウザーで編集一巡を確認 |
| N3 / R3 | 独立した新Task実行承認・登録と通常startup/owner/scheduler/runner/Review | 完全出典と全固定inputを再確認し、同じTask固定版を全参加者へ渡す。新形式の保存途中/ACK喪失/停止/再起動/復旧/移設readerを確認 |
| N4 / R2・R4a | 対応済み設定で実repo一件を反映と会話継続まで完結 | 通常UIの依頼→編集→検証→差分→自然文修正→人受入→元repo反映→同じ会話の次依頼。N3完成前は対応済みV2経路を使用できる |
| N5 / R3 | 統括と担当の共通adapter、project別handoff、任意workflowと新設定適用 | 四変更、全担当同model、一担当構成、旧版復帰、利用不能設定を実dispatchで確認し、元Taskと他projectを保持 |

N1/N2/N3は独立する範囲を進める。N3は既存の五設定保存を実行へ接続し、N2の通常UIと合わせて受け入れる。N5はN3後の固定版伝播を使う。N4は使用経路の性能・権限・保存/復旧を前提とし、任意provider/全workflowの完成を待たせない。今回の準備は`registered:false`/`executionStarted:false`で、登録承認や旧Task2/Python applyの権限を借用しない。

全体は **R1安定/復旧→R2実一巡→R3自由変更→R4日常入力→R5ツール/並列→R6導入/運用/全UI→R7継続利用**。使用するtoolの強制境界はその実試用前に閉じる。R1〜R7、S01〜S12、2実repo以上・5作業日以上・10完結実Task以上・利用者受入を保持する。常用開始と全体計画の全工程完了は、それぞれの条件で判断する。

通常起動15秒、受付p95 1秒、一覧/詳細p95 2秒は計画の初期目標で、達成済みではない。開発期間は通常一巡と主要接続を実測して更新し、最低5作業日の実利用を別に確保する。Material 3 Expressiveは各操作のbackend接続時に刷新し、R6で全画面/PC/実スマホを揃える。

## 2026-10-12: 実行プラン35・保存設定から認証された計画と契約へ

**目標は日常の開発をNegi-Teamsで完結できること。Codex代替として常用合格前。** [詳細計画63](negi-teams-codex-replacement-plan.md)、下の7段階、R1〜R7/S01〜S12を保持する。保存した五設定を独立したplanner/source proofと実compiler/Knowledge/dependency検証へ接続した。新Task3の実行承認・登録・通常起動への接続と実作業受入は残る。[今回の証拠と限界](negi-teams-implementation-status.md#2026-10-12-保存設定から新計画の出典と実契約検証へ接続)を正とする。

### 常用までの順序と完了条件

| 工程 | 利用者ができること | 完了の判断 |
|---|---|---|
| 1 / R1・通常性能 | 起動、開始、状態確認、停止、再接続、明示復旧 | 元の5分契約で固定検証と未受入Reviewへ到達。失敗→復元→再起動→別要求の修正を通す。起動15秒・一覧/詳細p95 2秒・受付p95 1秒を通常hostで測る |
| 2 / R2・実作業一件 | 日本語依頼→編集→検証→差分→自然文の部分修正→人受入→登録元repo反映→同じ会話 | 対象repo、受入版、前後hash、元会話が一致し、dirtyを保持する。対応済み設定で一巡を優先する |
| 3 / R3・自由なモデルと担当 | モデル、仕事、順序、割当、権限を独立に変更して新Taskへ適用する | 今回の認証計画/実入力から独立承認・登録/startup/runner/Reviewへ接続する。モデルだけ/仕事だけ/両方/policyだけの四変更と旧版復帰を実dispatchで確認 |
| 4 / R4・日常入力 | 添付、AGENTS/skills、長い会話、自然文の指摘と要求追加 | バグ、機能、UI、調査/文書を同じ導線で扱う。成果A→指摘→成果B→再検証→再受入を辿れる |
| 5 / R5・ツールと並列 | terminal/browser/MCP、独立worktree、競合と統合 | 停止と権限を実際に強制し、二作業・競合・取消・部分失敗・統合後の再修正を確認 |
| 6 / R6・導入と継続運用 | Windows導入/更新、backup/restore、診断、PC/実スマホ | 更新/移設後も署名と履歴を読め、通常速度と容量を満たす。実機で停止/レビュー/修正/再接続を通す |
| 7 / R7・常用判断 | Codexの代わりに日々の開発を進める | **2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入**を揃える |

工程1と3は独立する範囲を進める。工程2の一巡を任意provider/全workflow完成まで待たせず、使用経路の復旧とtool境界を閉じて一件を完結させる。今回、受入待ちの実hostと実Task追加操作は行っていない。先行の通常5分試験の失敗は未解決で、隔離準備の成功を性能合格へ換算しない。

### モデルが進化した時に変える設定

[モデル設計24](negi-teams-model-role-design.md)の RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicy を独立した版付きデータとして保持する。Task→project→全体既定で選び、確定済みTaskは元のsnapshot/catalog/出典を保持する。同じモデルを全担当に使える。対応済みadapterの新modelは設定で追加し、新provider/未知parameter/能力はadapter実装と受入を要する。model名や担当名で権限を決めない。

今回、元設定の完全出典、選択roleの指示を含む入力、実呼出しのmodel/provider/account/明示effort、元会話、計画本文を一つの独立署名へ固定した。元の計画だけから実契約・Knowledge選択・依存inventoryを生成し、現在のcompiler/仕様/基準と確認する。署名は準備用で、`registered:false`/`executionStarted:false`。現在の常駐plannerは明示effortだけを実観測でき、未指定/none/他parameterは共通adapter接続まで保留する。

次はこの認証済み入力を新Task3の実行承認/登録writer・readerへつなぎ、通常index/startup、要求/観測、runner/Reviewと復旧へ渡す。長期容量、stale writer、planner部分公開、archive/移設readerを公開前に閉じる。旧Task2承認やPython applyを新設定の権限として使わない。

### Material 3 Expressiveを仕上げる時点

共通の色・文字・形・motion・状態表示を使い、会話/Task/Reviewを工程2、五設定と切替を工程3、導入/復旧を工程1/6のbackend操作と一緒に仕上げる。PC/実スマホ、keyboard/focus、明暗、狭幅、reduced motionと通信断を受入条件にする。今回新しい画面は追加していない。完成日は通常一巡と主要接続の実測後に更新し、開発期間とは別に最低5作業日の実利用を確保する。


## 2026-10-12: 実行プラン34・実作業の完結とモデル自由変更

**目標は、日常の開発をNegi-Teamsで完結できること。現時点は常用合格前。** [詳細計画63](negi-teams-codex-replacement-plan.md)、下の7段階、R1〜R7/S01〜S12を保持する。モデル設定の保存から新Taskの準備固定版までを追加したが、実行参加者の接続と実作業の受入は残る。[今回の実装と確認範囲](negi-teams-implementation-status.md#2026-10-12-完全な設定出典を新taskの準備固定版へ接続)を参照する。

### 常用までの開発計画

| 工程 | 利用者ができること | 完了の判断 |
|---|---|---|
| 1 / R1・通常性能 | 起動、作業開始、状態確認、停止、再接続、明示復旧 | 元の5分契約で固定検証と未受入Reviewへ到達。修正失敗→復元→再起動→別要求の修正を通す。起動15秒・一覧/詳細p95 2秒・受付p95 1秒を通常hostで測る |
| 2 / R2・実作業一件 | 日本語依頼→編集→検証→差分→部分修正→人受入→登録元repo反映→同じ会話で次の依頼 | 対象repo、受入版、前後の内容hash、元会話が一致し、dirtyを保持する。対応済み設定でこの一巡を優先する |
| 3 / R3・モデルと担当の自由変更 | モデル、担当の仕事、順序、割当、権限を独立に編集して新Taskへ適用する | 今回の準備を実planner/source proof、compiler/Knowledge/dependencies、独立承認/登録/startup/runner/Reviewへ接続。新旧形式を保持し、モデルだけ/仕事だけ/両方/policyだけの四変更と旧版復帰を実dispatchで確認 |
| 4 / R4・普段の入力 | ファイル/画像添付、AGENTS/skills、長い会話、自然文の指摘と要求追加 | バグ修正、機能追加、UI、調査/文書を同じ導線で扱い、成果A→指摘→成果B→再検証→再受入が辿れる |
| 5 / R5・ツールと並列 | terminal/browser/MCP、独立worktreeでの並列作業、競合と統合 | 停止と使用権限を実際に強制し、二作業・競合・取消・部分失敗・統合後の再修正を確認する |
| 6 / R6・導入と継続運用 | Windows導入/更新、backup/restore、診断、PC/実スマホ | 更新/復元後も履歴と署名を読め、通常速度と保存容量を満たす。実機で停止/レビュー/修正/再接続を通す |
| 7 / R7・常用判断 | Codexの代わりに日々の開発を進める | **2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入**を揃え、通常作業を妨げる失敗を解消する |

工程1と3は独立する範囲を並行する。工程2を任意providerや全workflow完成まで待たせず、使用する経路の復旧・tool境界を閉じて一件を完結させる。初回の実Task追加操作と受入待ちの実hostは今回行っていない。前の通常5分試験の失敗は未解決で、準備の合成確認では性能合格に変わらない。

### 後からモデルを切り替える設計

[モデル設計23](negi-teams-model-role-design.md)の五設定を独立した版付きデータにする。Task→project→全体既定の順に選び、確定済みTaskは元の設定/catalog/出典を保持する。同じモデルを全担当へ割り当ててもよく、役割名やmodel名で権限を決めない。対応済みadapter内の新modelは設定で追加し、新provider/未対応能力やparameterにはadapterの実装・受入を要する。常駐統括は停止/idle・結果照合・出典付きhandoffで切り替える。未指定の値や実観測を推測で補完しない。

今回の新固定版は元設定のrequestId、configuration version/hash、完全previewSha256、settingsHashとTask overrideを含む。署名済み設定を現在のlease内で認証し、元snapshotだけからモデルを選ぶ。準備確認の署名は実行承認とは別domainで、現在は`registered:false`/`executionStarted:false`。実Taskの新形式採用、M3五設定画面、自由なworkflow実行は次の接続に残る。

### Material 3 Expressiveを仕上げる時点

共通の色・文字・形・大きさ・motion・状態表示を使い、工程2の会話/Task/Review、工程3のモデル/担当設定、工程1/6の導入/復旧を各backend操作と一緒に完成させる。[Googleの設計方針](https://design.google/library/expressive-material-design-google-research)を参照し、主操作を見つけやすくしつつラベルと慣れた操作を保持する。PC/実スマホ、keyboard/focus、明暗、狭幅、reduced motionと通信断を受入条件にする。今回、新しい画面は追加していない。

完成日は通常一巡と主要接続の実測後に更新する。開発期間に加え、最低5作業日の実利用を確保する。試験件数、保存成功、未受入Reviewを完結実Taskや完成率へ換算しない。


## 2026-10-12: 実行プラン33・五設定の保存完了と常用までの順序

**完成条件は日常の開発をNegi-Teamsで完結できること。Codex代替として常用合格前。** 下の7段階、[詳細計画63](negi-teams-codex-replacement-plan.md)、[モデル設計22](negi-teams-model-role-design.md)、R1〜R7/S01〜S12を保持する。五設定を認証されたconfiguration公開へ接続し、元出典/過去選択/署名pending/移設archiveを読めるようにした。現在は保存用stagedで、実Taskの新形式採用と自由なworkflow実行は未完了。[今回の証拠](negi-teams-implementation-status.md#2026-10-12-五設定の署名付き保存と元出典の認証読取)を正とする。

### 次に実現する操作と判定

| 順序 | 利用者ができるようにすること | 次の作業と終了条件 |
|---|---|---|
| A / 通常実行と復旧 | 普段のhostで開始し、状態/差分を素早く確認して修正する | 元の5分契約で固定検証/未受入Reviewまで到達する。修正失敗→明示復元→再起動→新修正、ACK喪失/crash照合を元成果/dirty保持で確認。起動15秒・一覧/詳細p95 2秒・受付p95 1秒の目標を実測する |
| B / 保存した五設定を新Taskへ | モデル、担当、手順、割当、policyを独立に選び、その固定版で新Taskを作る | 今回の署名保存APIを元に、新Task3 participant、完全な元出典の署名承認、planner出典、authoring/Task固定版、要求/観測、runner/Review、旧形式reader/移行を接続する。旧receiptを新形式の権限に借用しない |
| C / 実作業一件を完結 | 日本語依頼→編集→検証→差分→自然文の部分修正→人受入→登録元repo反映→同じ会話の続きを使う | 受入版/登録repo/前後SHA/会話出典が一致する。対応済み設定での一巡はB全件完了を待たず進め、限定試用の判断点にする |
| D / 自由変更とM3設定 | モデルだけ、仕事/順序だけ、両方、policyだけを編集し、新版/旧版へ切り替える | M3のpreview/保存/適用待ち/実観測を接続し、四変更を実dispatchで確認する。旧Task/他projectを保持。project別統括は停止/idle・結果照合・出典付きhandoff、任意workflowは成果引継ぎまで受け入れる |

AとBは独立する範囲を進める。前の通常5分試験は固定検証前に照合待ちとなって失敗しており、今回の設定確認で性能合格には変わらない。期限延長や結果不明要求の再送を成功に数えない。43既存Python不変の条件下で、静的構築とfreshな可変入力/署名/DB照合を分ける安全な改善点を先に確定する。

### モデルが進化した時の変更方法

RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicyを独立した版付き設定にする。役割や権限をmodel名で決めず、Task→project→全体既定で解決し、確定済みTaskは元の版/元catalogを保持する。対応済みadapterの新modelは設定で追加する。新providerや未対応parameter/能力はadapterの実装と受入を要する。未指定parameterのdefaultや実観測を推測で埋めない。新Taskの通常切替は再起動不要を完成条件とし、統括の変更は明示したhandoffで行う。

今回の保存はstagedで、再起動/upgradeでもTask3を自動採用しない。元出典のrequestId・configuration version/hash・完全previewSha256・settingsHashを新Taskの承認に含める。既存configuration hashだけで別snapshotを同一視しない。保存容量と既存64版の上限があり、長期運用の履歴/移行をR6へ残す。

### UIを作り変える時点と残る常用工程

Material 3 Expressiveは各操作のbackend接続に合わせて仕上げる。共通の色・文字・形・motion・状態表示を揃え、会話/Task/ReviewはC、五設定/切替はB/D、導入/復旧はR1/R6で作り変える。今回、五設定の新しい編集画面は追加していない。全画面のPC/実スマホ、keyboard/focus、明暗、狭幅、reduced motionと再接続の受入を残す。

日常の添付/AGENTS/skills/長い会話（R4）、terminal/browser/MCP・停止/権限・独立worktreeの並列/競合/統合（R5）、Windows導入/更新/backup/restore・履歴容量/通常性能（R1/R6）を閉じる。最後のR7は **2実repo以上・5作業日以上・10完結実Task以上、S01〜S12と利用者受入**。合成試験・設定保存・未受入Reviewは完結実Taskに数えない。開発期間とは別に最低5作業日の実利用を確保し、完成日の見積りは通常一巡と主要接続の実測後に更新する。


## 2026-10-12: 実行プラン32・モデル設定の呼出し接続と次の成果

## 2026-10-13: 実行プラン41・通常Review公開の出典確認を独立させる

**常用合格前。** [計画版65](negi-teams-codex-replacement-plan.md)、[モデル設計27](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を保持する。通常v7は復元の202受付、native署名済み解放、同fixture再起動、新修正の固定検証まで成功した。新修正adoptが409となり新Reviewまでの一巡はexit1。保存済み形式のcommit/Task更新/revalidateを観測し、同じ操作を再送していない。[現在地と実ログ](negi-teams-implementation-status.md#2026-10-13-通常復元再起動新修正は確認review公開が未確定)。

| 次の単位 | 具体的な成果 | 終了の判断 |
|---|---|---|
| N1a / R1 | historical plannerの独立fresh source確認とReview公開完結 | 前後stage/HMAC/owner/terminal/固定turn bytesを維持し、scheduler再観測を除く。通常loadRun双方とTask3保存sourceへ接続。新Reviewまでfresh通常完結、旧unknownは認証照合/明示復旧で再送なし |
| N1b / R1 | 起動・受付・Task/Reviewの待ち時間短縮 | overlap/guard/helper時間を区別。fresh検証を保つbarrier付きhelperは条件付き候補。起動15秒、受付p95 1秒、一覧/詳細p95 2秒、容量と停止/backup/restore |
| N4 / R2・R4a | 対応経路で実repoの作業一件を最後まで完結 | 依頼→実編集→検証→差分→自然文修正→人受入→元repo反映→同じ会話の次依頼。限定試用判断 |
| N3 / R3 | 五設定を新Taskの通常実行へ適用 | 独立実行承認/登録、HTTP/index/startup/owner/scheduler/runner/Reviewと停止/復旧/移設。準備承認を実行許可へ借用しない |
| N5 / R3 | 統括を含む仕事・工程・モデル・割当・条件の自由変更 | 共通adapter、project別handoff、任意workflow、四変更/A→B→A/一担当・全担当同modelの実dispatchと元Task/他project保持 |

五設定M3編集/保存はstaged/実適用false、Task3準備はregistered/executionStarted false。R1と独立するR3は並行でき、N4を全provider/workflow完成まで待たせない。使用経路の保存/権限/停止/復旧を閉じて限定試用する。UIは各操作と一緒にMaterial 3 Expressiveへ刷新し、R6で全画面とPC・実スマホを確認する。

R4の添付/画像/長い会話/AGENTS/skills、R5のterminal/browser/MCP/並列worktree/競合/統合、R6のWindows導入/更新/保存互換/backup/restore/容量、R7の継続利用を進める。常用開始は**2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入**で判断し、実装期間の見直しと最低5作業日の受入期間を分ける。

## 2026-10-13: 実行プラン40・受付競合修正後の通常復旧と実作業を閉じる

**常用合格前。** [計画版65](negi-teams-codex-replacement-plan.md)のR1〜R7/S01〜S12と[モデル設計27](negi-teams-model-role-design.md)を保持する。通常v6のrestore-start409にもdurable受付とraw appliedがあり、成功/未受付と断定しない。start/resumeの認証済み受付読取をnative wakeより先にし、読取中のcapacity wakeも遮断した。隔離HTTP一巡と契約の異なる重点3件、noEmit/buildは成功したが、最終sourceの通常一巡は未合格。[実装と証拠](negi-teams-implementation-status.md#2026-10-13-復元の応答読取とnative開始の競合を修正)。

| 次の単位 | 利用者ができるようになること | 終了の判断 |
|---|---|---|
| N1a / R1 | 失敗した修正を復元し、再起動後に同じTaskへ新しい修正を依頼 | 最終sourceのfresh通常5分契約で失敗→署名済み復元/解放→再起動→新修正→新しい未受入Review。旧unknown操作は再送せず認証照合 |
| N1b / R1 | 開始と状態確認に長く待たず、応答喪失や途中停止から復帰 | 起動15秒、受付p95 1秒、一覧/詳細p95 2秒、1,000run/10,000event。fresh authority/source/終了照合、停止/backup/restoreを保持 |
| N4 / R2・R4a | 実repoの依頼から修正・受入・反映・次依頼まで完結 | 通常画面で依頼→実編集→検証→差分→自然文修正→人受入→元repo反映→同じ会話の次依頼。限定試用の判断点 |
| N3 / R3 | 保存した仕事・工程・モデル・割当・条件を新Taskへ適用 | 独立実行承認/登録writer・reader、HTTP/index/startup/owner/scheduler/runner/Reviewまで完全な出典とinputを伝播。途中公開/停止/復旧/移設。準備承認を流用しない |
| N5 / R3 | 統括を含むモデル/仕事内容を後から自由に切り替え | 共通adapter・project別handoff・任意workflowの実引継ぎ。四独立変更、A→B→A、一担当/全担当同model、要求/観測一致、旧Task/他project保持を実dispatch |

N3の必要な接続をreadonly登録mapへ整理した。新Task3を旧V2 runnerへ投影するだけではN3を閉じない。N2のM3五設定編集/署名保存は接続済みだがstaged/実適用false、Task3準備はregistered/executionStarted false。モデル名を担当/権限へ埋め込まず、仕事・工程・model profile・割当・policyを別々に版管理する。Task→project→全体既定で解決し、確定Taskの完全固定版を使う。

N1と独立するN3は並行でき、N4を全provider/全workflow完成まで待たせない。使用経路の保存/権限/停止/復旧を閉じてから限定試用する。UIは各操作のbackendと一緒にMaterial 3 Expressiveへ刷新し、R6で全画面とPC・実スマホを確認する。

その後R4の添付/画像/長い会話/AGENTS/skills、R5の実terminal/browser/MCP・並列worktree/競合/統合、R6のWindows導入/更新/保存互換/backup/restore/容量を進める。R7の**2実repo以上・5作業日以上・10完結実Task以上、S01〜S12、利用者受入**で常用開始を判断する。実装期間は通常一巡とN3/N5の接続実績から更新し、最低5作業日の受入期間を別に確保する。

**完成条件は日常の開発をNegi-Teamsで完結できること。Codex代替として常用合格前。** 下の7段階、[詳細計画63](negi-teams-codex-replacement-plan.md)、[モデル設計21](negi-teams-model-role-design.md)、R1〜R7/S01〜S12を保持する。新canonical request/独立観測/Codex adapterを既存V2 runnerの実呼出しへ接続した。合成protocolと実署名store/Gitの隔離fixtureで確認した範囲であり、自由な五設定の通常公開・実モデル新Task・実作業受入を完了したという判定ではない。[今回の証拠](negi-teams-implementation-status.md#2026-10-12-型付きprovider要求と観測を既存runnerへ接続)を参照する。

### 次に届ける操作と終了条件

| 順序 | 利用者ができるようにすること | 終了条件 |
|---|---|---|
| A / 通常実行と復旧 | 通常hostで開始し、状態/差分を確認して部分修正する | 元の5分契約で固定検証/未受入Reviewまで到達。失敗→明示復元→再起動→新修正、ACK喪失/crash照合を元成果/dirty保持で確認。期限延長を性能合格にしない |
| B / 版付き設定を新Taskへ | 五設定と元catalog/planner出典をpreviewして保存し、その固定版でTaskを作る | 認証済み設定世代/公開/承認/authoring、新旧reader/移行、実行時要求と観測を同じ固定版へ接続。新形式は旧署名を借用しない |
| C / 実作業一件を完結 | 日本語依頼から編集・検証・差分・自然文の部分修正・人受入・登録元repo反映・同じ会話の続きを使う | 受入版/前後SHA/登録repo/会話出典が一致し、限定試用を判定できる。対応済み設定の実作業はB全件完了を待たず進める |
| D / 自由な変更 | M3設定でモデルだけ、仕事/順序だけ、両方、policyだけを変更して新版/旧版へ切り替える | 新Taskで要求/観測が一致し、旧Task/他projectを保持。project別統括は停止/idle・結果照合・出典付きhandoff。任意workflowを実行し成果を引き継ぐ |

AとBは独立する範囲を進める。今回追加したadapterはcode policyのprovider-native toolsを使う限定参加者であり、native toolごとの隔離、任意provider、追加policy、read-only作業を保証しない。モデル名の追加は対応済みadapter内の確認済みcatalog/schemaと設定更新で行い、新parameter codecやproviderには実装/受入を要する。旧catalogの不明な能力を推測で公開しない。

Material 3 Expressiveは共通color/type/shape/motionと状態表示を各操作へ適用する。会話/Task/ReviewはC、五設定と切替はB/D、導入/復旧はR1/R6に合わせて作り変える。全画面・PC/実スマホ、keyboard/focus・明暗・狭幅・reduced motionの受入を残す。見た目の変更だけで操作完了を判定しない。

日常の添付/AGENTS/skills/長い会話（R4）、terminal/browser/MCP・停止/権限・独立worktreeの並列/統合（R5）、Windows導入/更新/backup/restore・容量/通常性能（R1/R6）を閉じる。最後のR7は2実repo以上・5作業日以上・10完結実Task以上、S01〜S12と利用者受入。合成Task/設定保存/未受入Reviewは実Task件数に加算しない。開発期間とは別に最低5作業日の実利用期間を確保し、完成日は通常一巡と主要接続の実測後に更新する。


## 2026-10-12: 実行プラン31・自由な割当の基礎と次の接続

**完成条件は日常の開発をNegi-Teamsで完結できること。Codex代替として常用合格前。** 下の7段階、[詳細計画63](negi-teams-codex-replacement-plan.md)、[モデル設計20](negi-teams-model-role-design.md)、R1〜R7/S01〜S12を保持する。現在、実モデルの編集・固定検証・Reviewと対応済みprofileのA/B確認はあるが、人の受入→登録repo反映→同じ会話までの実作業一巡、通常性能、自由な設定の実dispatchは未完了である。

今回、RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicyを分離した型付き新schemaと版付き実行割当を追加した。Task→project→全体既定の解決、元Taskの完全pin、モデル/仕事/policyの独立、未指定parameterの保持を重点20/20とbuildで確認した。[今回の証拠と限界](negi-teams-implementation-status.md#2026-10-12-型付きモデル設定と版付き実行割当を追加)を参照する。純粋なfactory/parserであり、設定の公開・provider request・実行・通常画面にはまだ接続していない。

### 直近に届ける成果と終了条件

| 順序 | 実装するもの | 完了の判断 |
|---|---|---|
| A / 通常実行の性能と復旧 | authority/planner/保存監査の静的構築とfreshな可変入力照合を分け、初回固定検証と修正→明示復元→再起動→新修正を通常sourceで一巡する | 元の5分契約で検証/未受入Reviewまで到達し、元成果とdirtyを保持する。ACK喪失/crashは保存済み証拠で照合する |
| B / 新設定を実行へ接続 | canonical request/観測の出典、認証済み設定世代の保存/公開/承認、authoring/Task固定版、adapter/runner/Review、旧形式reader/移行をつなぐ | 合成adapterで新旧Task/停止/再起動を確認し、実protocolを確認した設定だけを実行候補へ公開する。要求と実観測を独立に記録する |
| C / 実作業一件を完結 | 日本語依頼→実モデル編集→固定検証→差分→自然文の部分修正→人受入→登録元repo反映→同じ会話の続き | 受入版・元repo・前後SHA・会話出典を照合し、限定試用を判定する。対応済み設定を使う実作業接続はB全件完了を待たず進める |
| D / 自由変更を通常画面へ | M3設定で役割/順序/profile/割当/policyをpreview→版保存→新Taskへ適用→旧版復帰し、project別統括を引き継ぐ | modelのみ/仕事・順序のみ/両方/policyのみを実dispatchで確認する。旧Taskと他projectを保持し、未対応を理由付き保留にする |

AとBは独立する範囲を進め、保存と認証の境界を先に固める。通常5分試験は前packetで検証前の照合待ちとなったため未合格のまま。停止済みfixtureのprofileから、batch内bootstrap6回/authority5回を確認したが、43既存Pythonを変えず静的構築だけを共有する安全な注入口はまだない。freshなready/authorityを省く変更や別call間の監査cacheで解決しない。

### 後続の常用受入

日常の添付/AGENTS/skills/長い会話（R4）、terminal/browser/MCP・停止/権限・独立worktreeの並列/統合（R5）、Windows導入/更新/backup/restore・容量/通常性能（R1/R6）を閉じる。Material 3 Expressiveは共通tokens/文字/shape/motion/状態表示から各操作へ適用し、会話/Task/ReviewはC、設定はD、導入/復旧はR1/R6と一緒に作り変える。最後に全画面・PC/実スマホ・keyboard/focus・明暗・狭幅・reduced motionを受け入れる。

R7の常用判定は、2実repo以上・5作業日以上・10完結実Task以上、S01〜S12と利用者受入。合成契約試験・設定保存・未受入Reviewは完結実Taskに数えない。開発日数に加えて最低5作業日の実利用期間を確保し、完成日は通常一巡と主要接続packetの実測後に更新する。モデルの新旧によってこの判定条件を緩めない。


## 2026-10-12: 実行プラン30と監査費用の切り分け

**完成条件は日常の開発をNegi-Teamsで完結できること。常用合格前。** 下の7段階、[詳細計画63](negi-teams-codex-replacement-plan.md)、[モデル設計19](negi-teams-model-role-design.md)とR1〜R7/S01〜S12を維持する。直近は次の三成果を届ける。

1. **通常経路で固定検証まで完了する。** 署名authority/planner/保存監査の費用を改善し、元の5分契約で初回固定検証と、修正失敗→明示復元→再起動→新修正を確認する。期限延長や結果不明要求の再送を合格にしない。
2. **実repoの一件を最後まで仕上げる。** 日本語依頼→実モデル編集→検証→差分→自然文の部分修正→利用者受入→登録元repo反映→同じ会話の続き。会話・Task・差分/Reviewをこの操作と一緒にMaterial 3 Expressiveへ仕上げ、限定試用を判定する。
3. **モデルと仕事を独立して変更する。** RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicyを別々の版付き設定にする。Task→project→全体既定で解決し、既存Taskの固定版を保持する。typed parameter・任意role/workflowの新schemaからauthoring/runtime/adapter/runner/UIへつなぎ、modelだけ・仕事/順序だけ・両方・policyだけの変更を実dispatchで確認する。設定保存と実適用と実観測を分ける。

日常入力/長い会話、terminal/browser/MCP・並列/統合、Windows導入/更新・backup/restore、全画面M3とPC/実スマホの受入を後続段階で閉じる。常用判定は2実repo以上・5作業日以上・10完結実Task以上と利用者受入を必要とする。開発日数は実作業一巡とモデル切替の残工程を実測してから見積もる。

停止済みの通常失敗fixtureをreadonlyでプロファイルし、batch一回内の`assert_bootstrap_ready`6回・`authority`5回を実装と実測で一致させた。反復の主な内訳は静的設定の再構築とfreshな保存証拠の再読であり、両者を分けて扱う。43既存Pythonソースの不変条件下では、既存APIに静的構築だけの安全な共有点がない。今回の計測ではproduction処理を変更せず、次の最適化はfreshな`ready`/key/tree/DB checkpoint照合を保持する独立した境界設計を先に固める。別callや前後childへ監査結果をキャッシュしない。[実測と限界](negi-teams-implementation-status.md#2026-10-12-通常保存監査の反復費用を切り分け)を参照する。

M3の共通color/type/shape/motionを各操作へ適用し、keyboard/focus・明暗・狭幅・reduced motionを確認する。[公式M3 Expressive](https://m3.material.io/get-started)と[Web向けmotion仕様](https://m3.material.io/styles/motion)を参照する。本文/コード/長い差分の読みやすさを保つため、表現的な書体は見出し等に限定する。[公式Typography](https://m3.material.io/styles/typography/applying-type)


## 2026-10-12: 実行プラン29のprovider準備と通常経路

[詳細計画63](negi-teams-codex-replacement-plan.md)・[モデル設計19](negi-teams-model-role-design.md)、下の7段階、R1〜R7/S01〜S12の完成条件を維持する。**Codex代替として常用合格前。**

providerの初期化・最初のaccount確認・catalog取得を、既存のfreshな開始/終了認証とnative admissionを持つ一つの準備区間へまとめた。RPC間の期限/停止確認を追加し、準備後のaccount、thread/turn開始、完了待機の独立認証は残す。実署名authority/Gitとin-process合成providerの180秒診断は未受入のready_for_reviewまで成功したが、通常source/実Windows Jobの5分契約試験は、初回作業の完了記録後に検証unknown・照合待ちとなり失敗した。修正/復元/再起動/改訂公開には到達していない。[実ログと限界](negi-teams-implementation-status.md#2026-10-12-provider準備の認証と通常経路の再検証)を正とし、期限延長や結果不明要求の再送で成功へ置き換えない。

次の直近packetは、通常hostの署名authority/planner出典確認と状態読取の費用を切り分け、mutable入力のfresh確認・元Task pin・unknown-no-resendを維持する改善である。通常の初回固定検証を閉じてから、修正失敗→明示復元→再起動→新要求の修正→未受入改訂差分公開を一巡する。ACK喪失/途中crashと汎用backup/restoreも残す。

自由設定では、RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicyの五設定を分離し、モデル名で仕事を固定しない。次の設定packetは、workflow・型付きparameter・policy・任意roleの完全profile pinを持つ新しい版付き実行割当を厳密にparse/hashし、旧binding/configを変更しない設計とする。旧readerは未知の形式を保留し、legacy実行へ落とさない。新schemaだけで自由なdispatch完成とはせず、authoring/runtime/adapter/runner/UIへの接続と四種類の独立変更の実dispatch受入まで進める。

実モデル成果の人受入→登録repo反映→同じ会話、M3 Expressiveの各工程/全画面・PC/実スマホ、導入/更新/復旧・tools/並列・性能、2実repo/5作業日/10完結実Taskと利用者受入を保持する。今回の合成試験を実Task件数へ加算しない。

## 2026-10-12: 実行プラン28の書込前確認と次の開発順

[詳細計画63](negi-teams-codex-replacement-plan.md)・[モデル設計19](negi-teams-model-role-design.md)と下の7段階を維持する。**常用合格前。** 完成は、通常UIで依頼・編集・検証・差分確認・部分修正・人の受入・登録repo反映・同じ会話の続きまでを完結し、R1〜R7とS01〜S12を実利用で受け入れた時点とする。

直近は、通常Taskの開始・状態確認・保存の遅延と修正/復元一巡を進める。今回、Taskの一回の追記で既存履歴と新イベントを別々に確認する処理を、二回のfresh authority確認を持つ書込前scopeへまとめた。eventごとの署名/operation evidence、provider前後のcurrent Knowledge、writer lock、期限、重複キー照合は維持する。scopeは物理書込前に終了し、既存prefixのbyte変更と承認期限を再確認する。空の初回作成は従来の独立確認を使う。readonly scope借用・detached callbackの期限切れ・並行call独立も確認する。[今回の検証と限界](negi-teams-implementation-status.md#2026-10-12-taskの書込前確認をまとめる)に結果を記録する。

次の開発パケットは、(1) 今回の既存runner接続がReview到達せず照合待ちになった失敗の原因を取得し、通常source hostの開始/状態/差分と修正→明示復元→新要求の再修正、ACK喪失/途中crashの照合、(2) 共通adapter/typed parameter・版別reader/旧形式移行、(3) 実モデル成果の人受入→登録repo反映→同じ会話の次作業。対応済み経路の実作業一件を限定試用の判断点とし、R1の残る汎用復旧/backupを並行して進める。待機上限やTask budgetの延長を性能改善には数えない。

モデルと仕事は RoleDefinition / WorkflowTemplate / ExecutionProfile / RoleBinding / ExecutionPolicy の五設定に分離する。Task→project→全体既定で解決し、確定したTaskは元の版を保持する。新Taskの設定変更は再起動不要にし、project別統括変更は停止/idle・結果照合・出典付きhandoffを通す。対応済みadapter内の新modelはcatalog/能力schemaと設定更新で追加し、新providerはadapterの実装と受入を要する。モデルだけ・仕事/順序だけ・両方・policyだけの四変更を実dispatchで確認する。現在の二役割のA/B確認を、自由なrole/workflow/provider/parameterの完成とは扱わない。

Material 3 Expressiveは、先に共通tokens/文字/shape/motion/状態表示を整え、会話/Task/ReviewはR2、設定はR3、復旧/導入はR1/R6で作り直す。R6で全画面・PC/実スマホ・キーボード・再接続を仕上げる。R7は2実repo以上・5作業日以上・10完結実Task以上、S01〜S12と利用者受入で閉じる。開発期間とは別に最低5作業日の実利用を確保し、完成日は通常一巡と残る主要機能の実測後に見直す。


## 2026-10-12: 実行プラン27のTask工程別診断

[詳細計画63](negi-teams-codex-replacement-plan.md)・[モデル設計19](negi-teams-model-role-design.md)と下の7段階、五つの独立した版付き設定を保持する。Codex代替としての常用は未合格。

Taskの承認再読・前後stage/compiler・planner出典・provider操作前後のadmissionと、runnerの準備/claim/署名/ledger保存/Job起動/account/model/thread/turn/終了/固定検証/成果公開へ工程別診断を追加した。既定は無効、管理者用 `NEGI_TASK_EXECUTION_TRACE=1` でのみ固定phase・ローカルspan番号・所要時間を記録する。Task ID・設定値・モデル値・path・内容・例外本文は記録しない。診断sinkの同期throw/非同期rejectやclock故障で結果・例外identityを変更せず、処理を再送しない。Task/Knowledgeのfreshな前後照合・別read間の再認証・native終了証拠・期限・cancel条件を維持した。

診断の重点4/4、実行許可/停止/署名済み完了の重点5/5、Knowledgeのoperation後変更とreplay境界/escape/並行の重点3/3はexit0。初期candidateのserver noEmitと、最終sourceのserver/client buildはexit0。独立レビューで非同期sinkの未処理rejectを指摘され、修正・回帰確認済みである。通常Windows Supervisorのcompile Promiseは既に同じparent/canonical root内で再利用されているため、毎回compileされるという原因説明は採用しない。compileの単独実測はない。

初回Taskだけを切り出した新しい合成provider診断を実行した。一時project/契約へ15分のTask budgetを明示し、GET間隔を15秒にした。production期限・既存試験の既定5分は変更していない。準備・起動・初回Task・固定検証・未受入Reviewの確認範囲を下の実ログで区別する。今回は部分修正/復元/採用、人受入、実provider、登録元repo反映、M3ブラウザー/実機の確認は0である。広い待機上限や合成Taskの成功を性能合格・常用受入に数えない。traceの観測費用、source/import・OS/filesystem cache・host負荷の差を統制しておらず、nested/concurrent spanを足して壁時計時間としない。

freshな通常source/実Windows・Git/合成providerの初回Task診断は1/1・exit0、case 811313.8955ms、全体814860.6388ms。Taskはready_for_review、固定検証passed、Reviewはawaiting_reviewで人受入なし。planner 1回/worker 1回、登録元temp repoのHEAD/作業ツリーを保持した。import後の作業受付可能は88.487秒、Task start POSTは130.274秒。runner全体は300.256秒、claim直後からfinish観測までは252.330秒であったが、実行契約は15分の診断値であり、5分設定の再合格とはしない。authority load 111回（うち1回拒否）、中央値5.437秒、planner照合の中央値3.245秒。拒否したauthority loadは31.108秒、planner照合は30.040秒で戻り、その直後にauthority loadが拒否された。戻り値/例外本文は診断に含めないため根因は未確定で、後続観測はReviewまで進んだ。admission 16回の中央値12.950秒、runner ledger追加6回の中央値15.387秒。一覧model取得のprovider操作41.250msに対しadmission全体15.682秒。Task GETは13.082〜50.922秒、Review GETは16.913秒。一経路の観測でありp95・性能合格・速度改善の証明ではない。起動15秒は未達、一覧/詳細p95 2秒・受付p95 1秒の合格は確認できていない。

前packetの通常修正/復元試験v1（未追跡2.1MB binaryのpreview上限）/v2（5分でcompletion保存前の期限超過）は未解消の実ログとして保持する。今回の初回Task診断のv1は、packetのmodule指定不足でESM helperがCommonJSとして読み込まれ、host起動前に `import.meta.resolve` で失敗した。packetだけにESM指定を追加し、別のfresh fixtureで再実行した。v1のfixture/log/source identityを保持する。結果不明要求の再送・受入待ち実R2/実A/B hostの操作・real repo commit/push・既存43 Python source変更は行っていない。

次は一回のTask ledger追記で既存prefix replayとincoming eventの認証が別に走る範囲を、書込前のfreshな閉じ方を保ってまとめる。planner出典の長い照合/一回の拒否とTask/Review読取・公開の費用を切り分ける。通常hostで修正→復元→新要求の再修正を一巡し、ACK喪失/途中crashを確認する。共通adapter/typed parameter/版別readerを設定編集より先に接続し、実モデル成果の人受入→登録repo反映→同じ会話の次作業を完成する。 UIは会話/Task/Review、自由なモデル設定、復旧/導入の操作を実装する時点でMaterial 3 Expressiveへ更新する。R1〜R7・S01〜S12・2実repo/5作業日/10完結実Task・利用者受入を閉じる。[実ログと限界](negi-teams-implementation-status.md#2026-10-12-通常taskの工程別診断と初回taskの実測)を参照する。

## 2026-10-12: 実行プラン26の通常経路試験

2026-10-12 / 実行プラン26。[詳細計画63](negi-teams-codex-replacement-plan.md)・[モデル設計19](negi-teams-model-role-design.md)の7段階と自由変更の五設定を保持する。現在は常用合格前である。

通常起動の合成provider試験を追加した。初回は2.1MBのbinaryを未追跡の新規成果として作り、現在の新規テキストpreview上限75KBを超えて、修正操作前に照合待ちへ進んだ。v1は0/1・exit1、804154.5289ms。検証summaryとReviewは生成されておらず、復元成立の証拠はない。失敗fixtureとログを保持した。

新しい試験ではbinaryを生成したtemp repoのbase commitへ置き、最初のworkerはresult.txtだけを作る。試験を、失敗修正の前から元manifest/artifact/Task ledgerを比較し、採用previewの修正文と新Reviewのartifact SHAを結合する構成へ変更した。productionの新規binary制約は変えていない。修正後のfreshな通常source indexed試験もexit1で停止した。到達点・停止理由は下の実ログに残し、通常修正/復元の一巡を成功扱いにしない。 v2は0/1・exit1、920728.3146ms。Task ledgerに「Task time limit expired before completion confirmation」を保存し、最初のworker開始後・completion receipt保存前に5分期限へ到達した。Review/固定検証/修正/復元は未到達。失敗fixtureを保持した。

今回のproviderは合成であり、実モデル・実利用者受入・登録元repo反映・M3ブラウザー操作・常用受入の確認は今回0である。採用操作の確認範囲は上の到達点に従う。通常操作の長い時間を待機上限で合格扱いにしない。実R2/実A/Bの受入待ちhostには操作を送っていない。


[実ログと保持](negi-teams-implementation-status.md#2026-10-12-通常sourceの修正復元試験と元成果の比較を追加)を参照する。直近は通常経路の性能と途中crash復旧、実作業の利用者受入・反映・同じ会話の続き。共通adapter/typed parameter/版別readerを役割やworkflow編集より先に整え、M3画面は会話/Task/Review、モデル設定、復旧/導入の各操作と一緒に更新する。R1〜R7と最低2実repo・5作業日・10完結実Taskの常用判定条件を維持する。

## 2026-10-12: 実行プラン25の進捗と次の作業

初回会話の5段階保存で重複していたstandalone stage監査5回/owner-baseline helper5回を減らした。同じnative排他内で取得したclean headだけを使い、native commitのfreshなartifact/owner/process/署名付きstage/runtime baseline/transition/head CAS、intent先行保存、書込後のfresh監査を維持する。provider I/O後は新しい観測を使う。新規native 2/2、安全性重点14/14、通常source起動/再起動1/1とbuildはexit0。import後の初回HTTP待受28.794秒/受付可能156.362秒、再起動27.150秒/82.050秒。統括準備は初回124.038秒/再起動51.799秒。 初回会話取引 `master-thread-start` は前回59.197秒→今回78.916秒。 各1回のsource/trace有効/実Windows/合成providerの観測で、OS/filesystem cache・host負荷を固定していない。HTTP待受前と再起動のresumeは本変更の主範囲外であり、全時間差を変更の効果と断定しない。今回の初回/再起動と会話取引は前回より長く、速度改善は証明できていない。起動15秒は未達、p95は未測定。built server起動、実provider・通常修正/復元一巡は未確認。 [実ログ・保持・独立レビュー](negi-teams-implementation-status.md#2026-10-12-会話開始の段階保存で重複native照合を削減)を参照する。

次は残るstorage/lease費用を分けて改善し、通常hostの修正→復元→freshな再修正を完結する。ACK喪失/途中crashは別packetで確認する。P0のadapter/typed parameterと版別reader契約を先に整え、任意role/workflow/policyとproject別統括handoffへ共用する。実R2/実A/Bの受入待ち状態、下の7段階と常用受入条件を保持する。

2026-10-12 / 実行プラン25。利用者の依頼を、現在の[詳細計画63](negi-teams-codex-replacement-plan.md)と[モデル設計19](negi-teams-model-role-design.md)から実行する単位へ整理する。最初の実作業を完結するための依存関係、モデルを自由に変更するための実装差分、Material 3 Expressiveへ作り変える時期を示す。基準は `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876` と現在の未commit作業ツリー。互換な実装担当設定の世代切替と、Task部分修正のservice/API/M3画面を接続した。合成providerと実モデルの証拠を区別する。対応済み二profileの設定画面A→B→Aと、A/Bの要求・実観測は記録済み。A復帰後は新契約登録まででworkerは未開始であり、A→B→Aの三実行、実作業の人受入/反映を含む一巡と常用受入は未完了とする。

2026-10-12の直近packetで、専用native復元coreを公開service/API/M3へ接続した。失敗修正の差分/原本確認→明示復元→queued再開/取消→署名済み終了/解放→最新source確認→別要求の再修正を届けた。合成provider・fixture確認判断と実Windows native/Git/scheduler/HTTPによる最終統合1/1、HTTP/index重点2/2、ページ17/17、server/client buildはexit0。分離したactual page/mock APIで1440/390/320pxと応答喪失後のGET-only reloadを確認した。通常indexed hostの一巡と性能、claim後のACK喪失/途中crash、新形式archive/restore、実provider・実利用者受入は残る。[実装・失敗ログ・限界](negi-teams-implementation-status.md#2026-10-12-公開復元操作から再修正までを接続)を正とする。

2026-10-12の後続packetでは、通常source indexed起動/再起動の段階別診断を追加し、実Windows storage・合成providerで1/1を確認した。import後の初回HTTP待受39.463秒/受付可能181.880秒、再起動27.780秒/102.880秒。モデルturnは0、再起動は同じ保存済み会話へ戻った。起動15秒目標は未達。次は統括準備（初回137.520秒/再起動72.010秒）の内訳と監査/lease費用を改善する。[実測と限界](negi-teams-implementation-status.md#2026-10-12-通常起動の段階別診断と初回再起動の実測)を参照する。通常hostでの修正/復元一巡と途中crash、実provider・人受入、自由設定と常用条件は保持する。

## 今の実装から常用までに閉じる差分

| 項目 | 現在の確認範囲 | 次に閉じること |
|---|---|---|
| 実作業 | 実モデルの編集→固定検証→Reviewまで到達 | 利用者による成果受入→登録repo反映→同じ会話の次作業 |
| モデル変更 | 対応済み二profileの設定画面A→B→A、A/Bの要求・実観測、旧Taskの固定設定保持 | A復帰後の実行、typed parameter、project別統括handoff、役割/作業順の編集、必要な追加adapter |
| 部分修正 | service/API/M3から明示復元・queued再開/取消・署名済み解放後の再修正までfixtureで確認 | 通常indexed host/性能、claim後のACK喪失・途中crash、新形式archive/restore、実providerと人受入 |
| UIと常用品質 | M3共通層と主要導線、一部PC/狭幅のブラウザー確認 | 全画面、実機、導入/更新、通常性能、2実repo・5作業日・10完結Task・利用者受入 |

先行packetで修正前snapshotの新要求形式と復元前照合へ、保護された復元用署名のnative公開と大きな保存blobの読取を接続した。署名/公開8/8、snapshotの初回5/5と対象2/2、server emit後の3形式smokeを確認した。2.1MBの元ファイルを含む失敗candidateのpreview統合と、新旧要求から未受入の修正版Reviewまでの統合は各1/1・exit0である。先行timeoutとfixtureのimport漏れは別ログに保持する。[先行の実装・実ログ](negi-teams-implementation-status.md#2026-10-12-復元用の署名公開と大きな元ファイルの読取を修正)と、直近のnative復元統合は別の証拠として読む。隔離試験の成功を通常起動/操作性能の合格にしない。公開復元操作と再修正のfixture接続を確認済み。次は通常起動/待ち時間を閉じ、途中crashの復旧を必須の別packetで扱う。R1完了・常用合格とは扱わない。

## 利用開始までの実装順と完了条件

**現在は限定試用に向けた開発段階。Codex代替としての常用は未合格。** 実モデルの編集・固定検証・Reviewと対応済みprofileの切替を土台に、次を通常画面で完結させる。段階ごとの完了条件を満たした証拠を残し、保存・停止・復旧とモデル共通契約は、それを使う機能の前に整える。

| 段階 | 届ける操作 | 完了条件 |
|---|---|---|
| 1 / 復旧と通常起動（R1/R2） | 失敗した修正の差分確認→明示復元→再修正、停止/通信断/再起動後の照合、安定した起動 | 元成果・外部dirtyを保持する。結果不明の再送を防ぎ、途中書込のcrashを含む必要な復旧を確認する。通常native経路で同じ操作を一巡する |
| 2 / 実作業一件（R2/R4） | 日本語の依頼→調査/編集→固定検証→差分→「ここだけ直して」→再検証→利用者受入→元repo反映→同じ会話の次作業 | 実モデルを使い、元成果・指摘・修正版・受入版・対象repo・前後SHA・会話の出典を照合する。ここで限定試用を判定する |
| 3 / モデルと仕事の自由変更（R3） | 全体/project/Taskのmodel指定、parameter変更、役割と作業順の編集、統括の引継ぎ | 五つの版付き設定と共通adapter契約を実dispatchまで接続する。新旧Taskの同居、旧版復帰、projectの独立、未対応候補の保留を確認する |
| 4 / 日常の入力と会話（R4） | ファイル/画像、AGENTS/skills、長い会話、project移動、調査/文書の成果 | 添付・指示・決定・未完了作業・成果の出典を保ち、再起動とhandoff後にも作業を継続できる |
| 5 / ツールと並列作業（R5） | terminal/browser/MCP/成果物、許可/停止、独立worktreeの並列と統合 | 必要な実操作を確認し、禁止操作を実拒否する。部分失敗・取消・競合から戻れる。並列writerはこの確認後に公開する |
| 6 / 導入・更新・全画面（R6） | Windows導入/更新/診断、backup/restore、Material 3 Expressiveの全画面、PC/実スマホ | 保存互換、通常更新と失敗からの回復、実機操作、性能と容量を確認する。起動15秒・一覧/詳細p95 2秒・操作受付p95 1秒の初期目標を対象環境で複数測定し、1,000 run/10,000 eventを確認する |
| 7 / 継続利用（R7） | 二つ以上の実repoで普段の開発を続ける | 5作業日以上・10件以上の完結した実Task、S01〜S12、利用者受入を揃える。重大なデータ消失・二重実行・成果取り違え・復旧不能を残さない |

この表は依存関係の基準であり、独立するモデル共通契約・UI共通部品・実作業の接続は並行して進める。実作業で使う復旧経路を確認後、R1の全件完了を待たずに段階2へ進める。常用判定までにR1〜R7全体を閉じる。

### モデル進化への対応を先に設計する

特定のモデル名と仕事をコード内で結び付けない。**役割の仕事、作業の進め方、実行モデル、割当、実行権限を別々に変更できること**を設計条件とする。五つの独立した版付き設定は、第3節の `RoleDefinition` / `WorkflowTemplate` / `ExecutionProfile` / `RoleBinding` / `ExecutionPolicy` を使う。

- 選択の優先順位は **Task指定→project設定→全体既定**。同じmodelを全担当へ割り当てる構成も、担当ごとに別modelを使う構成も設定で選ぶ。
- modelだけ、仕事/作業順だけ、両方、権限だけを変更する四ケースを実際に確認する。モデル選択から権限を自動追加しない。
- 対応済みadapterの新modelは、能力・parameter・停止・照合・会話継続が既存契約で扱える場合、設定/catalogの更新だけで追加する。新providerにはadapter実装と実経路の受入が必要になる。
- UIは版付きの能力/parameter schemaから入力候補を作る。推論設定の非対応・指定なし・指定済みと、実観測の未報告を区別し、未知値を黙って補完しない。
- 確定時の設定をTaskへ保存する。既存draft・queue・実行中・保存済みTaskへ新設定を遡及適用しない。実行途中/統括の変更は停止/idle、結果照合と明示handoffを経て進める。
- 旧版を保持して復帰できるようにする。設定保存、次Taskへの適用、実行時の観測を別々に表示し、別model/providerへの無断fallbackをしない。
- 新しい形式への移行も独立した完了条件にする。初回setupと既存profile/registry/binding/旧templateの対応を明示し、旧Taskを元の版で再読できることと、新形式から新Taskを作れることを確認する。
- 役割・作業順は通常の設定画面からpreview→保存→適用→旧版復帰まで操作する。必要な入力/成果/能力をRoleDefinitionで解決し、実行権限はExecutionPolicyで別に検証する。global/project/Taskとproject別統括の割当表を、実dispatch・再起動・handoffの証拠で閉じる。

### 現在の設定でできることと追加する実装

現在のruntimeは既存adapterの統括/実装二役、全体/projectの割当、実装担当のTask個別指定、V2 Taskの固定版を扱う。五つの独立設定のうちRoleDefinition/WorkflowTemplateと編集可能なExecutionPolicyは、完成時の設計であり未実装である。Task→project→全体の全role解決、project別resident統括、任意の統括handoff、共通ProviderAdapter契約も追加する。

モデル設定の完了は、次の四変更を通常画面と実dispatchで確認して判定する。

1. 仕事を保持してモデルだけ変更する。
2. モデルを保持して担当の仕事・作業順だけ変更する。
3. モデルと担当の仕事・作業順を変更する。
4. モデルと仕事を保持して、権限・必須検証だけ変更する。

公開する全roleのscope別割当、停止/idleからの引継ぎ、旧Task再読と旧版復帰を確認する。既存Taskと旧形式の履歴を保持する移行を含め、対応済みadapterの新モデル登録をソース編集/再buildなしで操作できることを条件にする。未対応parameter/能力は理由付き保留とする。

### UIを作り変えるタイミングと見積り

Material 3 Expressiveの共通token・文字・shape・motion・navigationを先に整える。会話/Task/Reviewは段階2/4、モデルと担当設定は段階3、復旧/導入は段階1/6で通常操作と一緒に作り変え、段階6で残る全画面と実機を仕上げる。色・大きさ・形・まとまりで主操作を分かりやすくする方針は[Googleの公式資料](https://design.google/library/expressive-material-design-google-research)に従う。コード/長文の可読性、明暗、focus/読上げ、reduced motion、狭い画面と実機keyboard/safe-areaを各導線で確認する。

完成日と残工数は、段階2の一巡とモデル切替/部分修正の実測を基に更新する。R7の最低5作業日は開発期間に加えて確保する。各報告には利用者が新しくできる操作、確認した経路、残る課題と次のパケットを記載し、隔離試験・実モデル・利用者受入・元repo反映を区別する。

### この計画で優先すること

**通常画面で一件を最後まで仕上げられる状態から、日常開発全体へ広げる。** 各実装パケットは、利用者の開始・進捗・停止・結果確認までを接続して届ける。内部moduleの合格は、その内部経路の確認として記録する。常用判定には第2節のR1〜R7と第5節の実利用条件を使う。

直近はTask画面へ接続した部分修正の回復と通常native一巡を閉じ、その後に会話からの修正依頼と旧会話のhandoffをつなぐ。Task画面から既存の指摘を使う操作は、旧会話のtool更新を前提にしないため先に進められる。実R2の成果受入待ちを保持し、独立する開発を進める。起動・操作受付・読取の遅さも通常経路のphase計測で扱う。

## 2026-10-11先行: Taskの部分修正を通常service/API/M3へ接続

未受入の修正指摘があるTaskから、元成果・全指摘・固定担当を確認し、非同期開始→モデル編集→固定検証→差分/新規ファイル全文→明示したrevision採用→未受入の修正版Reviewへ進む入口を接続した。状態/差分のGETは実行writerを取得せず、開始・再開・停止・採用は認証済み同一originのPOSTで行う。通信断は保存済みの要求IDから読み直す。新しい既定モデルを旧Taskへ適用しない。

停止前にclaimしていない検証は、hostのdispatch intentを停止し、枠が空いただけでは再開しない。再起動後の要求も明示した再開を待つ。固定検証が完了して修正版保存だけが中断した場合は、署名済みの結果から保存を続け、モデル/検証を再実行しない。結果不明は照合保留にする。M3画面は実行中・順番待ち・再開待ち・採用前・Review待ちを分けて表示する。

service/APIと実Windowsの固定検証を使う隔離fixtureで、準備中断/再起動/明示再開/採用/未受入Reviewの全経路と、claim済み固定検証の停止を2/2確認した。ページ29/29、server noEmit、既存Edgeでの表示/通信断/再開待ちの表示も成功した。通常indexed native hostでは起動readyの観測上限に到達し、Task/model turnを始めていない。default startupのcapability接続は実装済みだが、そのhostでの一巡は未確認。試験の待機上限を増やしても性能合格とはしない。[検証・失敗・残件](negi-teams-implementation-status.md#2026-10-11-taskの部分修正をservice-api-m3画面へ接続)に、最終結果と通常起動の失敗を記録する。

次の順で限定試用の条件を閉じる。

1. **失敗した部分修正を明示復元し、別要求で再修正する。** correction開始前のrawファイルを保存し、署名済みの失敗candidateと現在checkoutの完全一致を再確認してから、稼働中のnative transactionで元のpath/bytes/Git結果を戻す。native取引中はHEAD/ref/index/configを元pinへ厳密に照合する。解放後の新修正admissionだけ、原本raw bytesを再照合したpathのv2/v3 index stat cacheを限定して許容し、その他のmetadata変化は保留する。差分確認と明示操作を必須にし、nativeの終了/解放証拠と元成果の一致が揃った場合だけ新UUIDの修正を許可する。元成果、指摘、失敗候補と外部dirtyを保持する。旧要求に復元用snapshotがない場合や容量上限を超える場合は理由付き保留とし、Git差分から元bytesを推測しない。rollbackで候補を保持した状態とheld/unknownを復元成功へ換算しない。
   - この最初のパケットは、ready/intent後から署名済みterminal result前までのcrash復旧を完了条件に含めない。**その途中状態の照合/復旧は別の必須R1パケットとして残す。** 現行native回復は署名済みterminal result後のcleanup/releaseに限られ、今回の復元接続だけで停止/再起動復旧やR1全体の完了を主張しない。
   - claimed検証停止後と結果不明の照合、準備/採用中断、新保存形式のarchive/restore、履歴replay、terminal後の解放、pre-terminal crash、再起動後の再修正を各々の終了条件へ分ける。復旧のためにモデルを再送せず、稼働restoreを履歴読取だけの成功で閉じない。
2. **通常起動で同じ操作を一巡し、待ち時間を改善する。** 起動・開始・状態・差分・採用のphaseを計測する。保存済みTask/要求を保持して同じhostから観測を続け、timeout後に新Taskやmodel turnを作って成功証拠を置き換えない。
3. **同じ会話へ接続する。** 旧会話からの出典handoffと自然文の指摘を認証し、この修正系列へつなぐ。実R2の具体的な成果への利用者受入後に、登録元repoへの反映と次作業を確認する。
4. **モデル自由切替を拡張する。** R3のP0/P2でadapter/typed parameter/版別保存を先に接続し、その型でproject別統括handoffとrole/workflow編集を実装する。設定変更が実行中Taskや別projectを上書きしないことを確認する。

M3の共有tokenを使うTask部分修正画面を届け、会話・Task・ReviewをR2/R4、担当/モデル設定をR3、復旧/導入をR1/R6で順次作り変える。色・文字・形・motion・可変layoutは[公式M3 Expressive](https://m3.material.io/get-started)と[公式motion仕様](https://m3.material.io/styles/motion)を基準にし、reduced motionと操作状態の読みやすさを確認する。全画面/実スマホ/利用者受入はR6に残す。

R1〜R7、2実repo・5作業日・10実Task・S01〜S12と利用者受入を維持する。現時点はAの途中で、Codex代替として常用開始できるとの判定は行わない。

## 2026-10-11先行: 部分修正のモデル実行と固定検証を接続

元成果・全指摘・契約・担当設定を固定するhost内部の修正要求と、共有worker枠を使うモデル編集を追加した。モデルの要求/実観測、turn、成果、Job終了を別の署名付き実行記録へ保存し、その結果を既存の固定検証candidate・人によるrevision採用・修正版Reviewへ結ぶ。元のTask/Review/成果は採用まで変更せず、採用後の修正版も人の成果受入を待つ。新しい既定モデル名への置換や旧Task設定の書換えはしない。

隔離fixtureで修正から再レビューまで確認した段階である。通常起動・共有native journal・認証済みHTTP・統括tool・M3画面には未接続で、今回のproviderは合成である。実Windowsの設定leaseと固定検証を使った確認を、実モデル・利用者受入・登録元repo反映へ換算しない。新しいmodel-correction保存形式のarchive/稼働restoreも未確認である。[検証・先行失敗・監査](negi-teams-implementation-status.md)を参照する。

### 直近の実装パケット

1. **Task画面から部分修正を完結する。** `VersionedTaskService`、通常起動、認証済みHTTP、M3画面へ専用の修正capabilityを接続する。元成果・全指摘・固定担当を確認し、非同期開始、進捗、停止、固定検証、修正版差分、明示的なrevision採用、成果受入待ちReviewへ進む。画面読取だけでモデル・検証・採用を始めない。共有native journalでの再起動・枠待ち・通信断・結果不明を確認し、同じ要求を二重実行しない。既存の受入待ちTaskは保持し、隔離Taskで確認する。
2. **同じ会話から修正を依頼する。** 元成果/全指摘と会話・Taskの出典を認証して、1の操作へ接続する。旧会話から新tool構成へ引き継ぐhandoffを追加する。元契約を広げる依頼は新しいTaskへ分ける。元成果→指摘→修正版→固定検証→再受入の系列を再起動後も辿れることを終了条件にする。
3. **実作業の受入・反映・継続を閉じる。** 固定check、差分、全指摘への対応、モデル出典を通常Reviewへ表示する。利用者の成果受入後、登録元repoへ反映して同じ会話から次の作業へ進む。対象・受入版・前後SHAと通知を照合し、dirty保護、競合保留、別確認のundoを揃える。合成の人判断をR7の実Task件数へ数えない。修正の新保存形式のarchive/稼働restoreも対応してから、その復旧経路を公開する。
4. **モデル自由切替の共通契約を仕上げる。** 第3節と[モデル設計第18節](negi-teams-model-role-design.md)のP0/P2を先に固定し、typed parameter・指定なし・版別保存を統括/worker、planner出典、実行/Review、再起動readerまで接続する。続いてproject別統括handoff、role/workflow編集、必要な追加adapterを実装する。公開した各構成で実dispatch・停止/復帰を確認する。性能計測と改善は1〜4が使う通常経路で並行して進める。

R1〜R7の終了条件と既存の実R2受入待ちTaskを保持する。性能は通常経路で測り直し、長い待機枠を設けた試験成功を改善と扱わない。UIは会話・Task・ReviewをR2/R4、モデル/担当設定をR3、復旧/導入をR1/R6でMaterial 3 Expressiveへ置き換え、R6で全画面・実機を確認する。常用判定は2実repo・5作業日・10実Task・S01〜S12と利用者受入を揃えてから行う。

## 2026-10-11最新: 部分修正のための元成果読取

統括へ`negi_read_task_result`を追加した。元の依頼会話だけが、固定成果本文・成果/検証hash・目的・受入状態を版付きで読み、長い本文を同じsource hashの続きとして取得できる。Task契約は`negi_read_task`、指摘は`negi_read_task_feedback`で読む。旧/新版Task、訂正指摘あり、再起動後の読取と、別会話・古いcursor・変更済み成果/検証の拒否を隔離確認した。[実装・証拠・限界](negi-teams-implementation-status.md)を参照する。

元成果の読取はReview生成・登録・台帳同期を実行しない。登録が欠ける時は読取を保留し、hostの復旧経路が準備を終えてから読む。

ツール追加前の保存済み会話は、元の設定hash・履歴・ツール構成で再開する。明示的に新しい会話を作ると新ツール構成を使う。旧Taskの出典を新しい会話へ引き継ぐ専用経路は未接続である。読取を、自然文によるモデル修正・再検証・再受入・反映の完成と扱わない。次のR4パケットでは、元成果と全指摘を固定した修正依頼、モデル編集、停止/結果照合、修正版の固定検証・Reviewを通常会話へ接続する。元契約を広げる追加要件は別の契約とする。

起動/読取の遅さは、Taskの固定入力・Review・schedulerの再認証と、planner admissionの重複storage auditが候補である。まだphase計測しておらず、provider側とlocal側の内訳や改善効果は未確定。重複を減らす場合も、guard/journalの前後確認、writer除外、ACK不確実時の再照合を維持する。

## 2026-10-11: 通常UIの実モデルA→B→Aと自由変更の実装計画

同じ通常hostで、M3設定画面の実装担当をA→B→Aへ変更した。B適用後に開始した旧Taskは元のA、Bから作った新TaskはBの要求/実観測で固定検証・Reviewまで到達した。元A profileへの復帰後、新しいA契約を登録し、workerは開始していない。旧Taskの固定入力17ファイル・元のdirty作業ツリー/HEAD・28既存Python source・登録元repoを保持した。二つの実profileの限定経路の確認であり、人受入・反映・部分修正・統括handoff・自由なrole/template・typed parameter/追加providerは未完了。

Task開始/読取とReview表示には長い待ちがあり、180秒/240秒/60秒/30秒の観測timeoutを保持した。同じTaskとnativeを保持し、完了したPOSTを再送せずGETから継続した。待機時間を増やした成功を性能合格にしない。Browser plugin not availableのためbundled Playwright/既存Edgeを使用し、通常URLの1440pxと375pxのtheme/overflowを確認した。実スマホ・全画面・人受入は未確認である。

**Codex代替として常用開始できるとは、まだ判断しない。** [実行プラン13](negi-teams-codex-replacement-execution.md)と[モデル設計第18節](negi-teams-model-role-design.md)に、typed adapter/parameterの前提ゲート、変更の独立性、旧draft/queue/実行中Task、公開role、R7の代表操作を固定した。R1〜R7、2実repo・5作業日・10実Task・利用者受入を維持する。受入待ちのR2 hostは変更していない。

次は人受入後のR2反映/同じ会話、長い起動/開始/読取の改善、R4自然文部分修正を優先する。自由なparameter/role公開の前にR3の共通契約と版別保存を接続する。

[実証拠・失敗・限界](negi-teams-implementation-status.md)を参照する。

## 1. 目標と現在地

**完成は、Negi-Teamsの通常画面だけで普段の開発を続けられること。** 日本語で依頼し、調査・編集・検証・差分確認・部分修正・受入・元repoへの反映を行い、同じ会話で次の作業へ進む。モデルと担当を自分で変更でき、停止・通信断・再起動・更新後も会話と成果を保つ。

現在はTaskの確定・実行・検証、Review、反映/undo、版付きモデル設定、Material 3 Expressiveの共有層と一部画面がある。通常経路を確認した隔離試験と先行の実モデル証拠はあるが、現在の通常UIでの実作業一巡、稼働restore、自由な担当/統括変更、全画面・実機・継続利用は未完了。**Codex代替として常用開始できるとは、まだ判断しない。**

### 今の優先順位

1. 使用する保存・停止・復旧経路を確認し、通常UIで実repoの小さな修正を一件完結する。R1の一般的な復元形式や最大容量への対応は、依存しないR2の作業と並行して進める。
2. 対応済み二profileの切替確認を基に、共通adapter/parameter契約を仕上げる。同じ会話の「ここだけ直して」から再検証・再受入までつなぎ、長い起動/開始/読取を改善する。
3. project別の統括handoffと編集可能な役割・workflowを接続し、日常入力・tools・並列・Windows導入/更新を仕上げる。R1〜R7の終了条件は維持する。

### 利用開始までの判断点

| 判断点 | できるようにすること | 次へ進む条件 |
|---|---|---|
| A / 限定試用 | 対応済みのrepo・model・toolで、一件を通常画面から完結する | 使用する保存/停止/復旧を確認し、実モデルの成果を人が受け入れ、登録した元repoへ反映し、同じ会話から次の作業へ進む。dirty保護・競合保留・undoは隔離確認も含めて揃える |
| B / 日常開発の候補 | 担当変更、部分修正、ファイル/画像、必要なtools、長い会話、導入/更新を普通に使う | R1〜R6の必須条件と公開するmodel/role/templateの実適用を閉じる。下記のM3画面別確認、実機、性能/容量、停止/通信断/再起動後の継続を確認する |
| C / Codex代替として常用 | 実プロジェクトの日常開発をNegi-Teamsで続ける | 2実repo以上・5作業日以上・10実Task以上で代表作業を完結し、S01〜S12と利用者受入を満たす。データ消失・二重実行・成果取り違え・通常の復旧不能を残さない |

現在はAの途中で、実モデル成果はReview待ち。利用者の受入判断を待ちながら、独立するモデル切替と復旧/性能の開発を進められる。人受入の操作を試験の合格へ置き換えない。Cの最低5作業日は開発日数とは別に必要で、完成日の見積りはAの一巡とモデル切替/部分修正の実測後に更新する。

直近の一件は、実Negi-Teamsのcleanなdetached worktreeを登録し、通常UIの会話→現行コンパイラーを固定した契約確認→開始→実モデルの一行修正→固定検証→Reviewまで通った。通知履歴のrecordコピー不具合が対象で、変更は`src/server/noticeBuffer.ts`のみ。変更前の3件中2件失敗から、登録runnerの固定回帰確認と差分チェックの合格へ進んだ。Taskは`ready_for_review`、Reviewは`awaiting_review`/受入可能。人の受入・登録した元repoへの反映・同じ会話の次作業は未完了である。普段のdirty作業ツリーの通知sourceはまだ変更していない。

初回のaccount照合失敗は、検証用hostが署名付きsetupの保存前にaccount参照を要求した順序が原因だった。保存前guardの拒否、保存後の実identity検証、個人識別情報を保存しないことを確認し、作成途中のsetupを保持したまま順序を直して継続した。provider/account実装の変更はない。保存した初回失敗と診断を残す。診断の`modelTurnStarted:false`は診断時点だけの記録で、その後の実モデル実行は別の証拠へ記録する。次は具体的な成果への人の受入後、登録repoへの反映と同じ会話を確認する。

直近は通常起動/詳細の監査を一回限りの一括読取へ接続し、同一保持Taskの合成provider測定は、起動ready111.7秒→82.4秒・詳細38.7秒→25.7秒だった。Task/Review/provider全bytes不変・追加turn0を確認した。起動15秒、一覧/詳細p95 2秒、操作受付p95 1秒の初期目標に対する性能合格ではない。一回の測定をp95に換算しない。[実装と実ログ](negi-teams-implementation-status.md)を保持する。

復元Taskの固定入力/成果/Reviewへ元signed runtime/schedulerを同じarchive sessionで結合した。独立監査で見つかった別Taskのrevision/pendingによる影響と不一致検査の抑止を修正し、最終TS14/14、server noEmit、同じ保存済みarchiveの再読取1/1を確認した。元データ不変・追加turn0。全revision/反映/undoと新authority/index/追記/再起動はR1の残件である。

元owner/3と署名付きJob終了も、元Taskのclaim/attempt/intentと固定検証へ結合した。元root不在の同じ保存済みarchiveで実装/検証三Jobの終了を確認し、元データ不変・追加turn0だった。現在PIDや保存exeを使わず、終了証拠不足と保存途中は保留する。全revision/反映/undo、新authority/index/追記/再起動を含む稼働restoreは未完了である。

### 復元した反映・undo履歴の照合

元Task/Reviewへ、署名付きapplication/undo catalogと通常readerのreadonly IOを接続した。元成果、反映確認時の受入、固定checkとJob終了、native/object/undo証拠を照合する。missing phaseは履歴無しとせず、既知の不一致は拒否する。合成・共有readerの重点確認、Python identity、noEmitと同じ保持archiveの元root不在の読取は成功した。先行native試験のsession扱いの失敗も残した。[実ログと限界](negi-teams-implementation-status.md)を参照する。

全capabilityはfalseで、稼働restoreではない。実nativeでの完了済み反映/undo/recoveryのarchive一巡、外部退避object、原projectとtargetの対応、全revision、新authority/index/追記/再起動と復旧UIを続ける。R2〜R7とモデル自由切替、M3全画面/実機、2repo/5作業日/10実Task・利用者受入を保持する。

### 新しい保存先から履歴を参照して新規Taskを作る

通常の新規setup/configurationとauthority/stage/runtime indexへ、元archiveの署名済み参照を結び付ける入口を接続した。新しい保存先の設定を利用者が保存し、M3 Expressiveの「復元履歴」で元の設定・会話を確認できる。元Task登録・claim・鍵は取り込まず、新Taskの通常経路を使う。

Windowsの実nativeでは、元root不在で履歴を結び付け、別の新しい保存先から通常会話→契約確認→新規Task登録まで確認した。保持済みTaskを再送せず再起動し、元の会話履歴と新Taskの登録、確認IDを読み戻した。再起動の追加turn0、元/archive/providerと新登録・参照のbytes不変。モデル応答は合成providerであり、実モデルの作業完了ではない。固定返却IDにより新旧fixtureの論理Task IDは一致するが、新設定・保存先・登録bytesは別である。先行driverの誤ったID不一致条件による失敗も保持する。

重点TS9/9・client/server noEmit、実ブラウザーの明示確認→応答不明→再読込→同一ID照合、および別確認IDの競合を確認した。1440/320/375px・明暗・reduced motion・48px操作を確認し、元設定と依頼/返答は読みやすいカードで表示する。実機と利用者受入は未完了。[操作と残件](negi-teams-backup-archive.md#新しい保存先へ履歴を結び付ける)、[失敗を含む実ログ](negi-teams-implementation-status.md#2026-10-11-復元履歴と新しい保存世代を結び付ける)を参照する。

この入口は新規Taskへの継続である。元Taskの実行再開、旧会話の同一providerへの引継ぎ、全revision/provider結果照合/承認、外部undo objectとtarget対応、途中公開の汎用回復、履歴最大容量と性能はR1の残件に保持する。

### 通常会話から契約の確認へ進む

保存済みV2 proposalに確認ボタンが出ない不具合を修正した。既存のM3 Expressiveカードを確認可能な形式/IDへ接続し、320pxでは操作ログとカードを縦に並べる。通常indexed起動の同じ保持会話から実native V2画面の登録を読み、元会話へ戻れた。追加turn/POST/再登録/worker開始0。最初のdriverのテーマselector失敗を保持し、最終表示は1440/320/375px・明暗・reduced motion・48px操作とログ展開を確認した。

復元元のpath/digestがモデル子プロセスへ渡る境界も修正した。重点TS7/7、client/server noEmit、固定source/test差分の独立監査は成功した。実providerは合成であり、R2実作業一巡と全R1〜R7の受入を完了した証拠ではない。[実ログ・失敗・保存照合の範囲](negi-teams-implementation-status.md#2026-10-11-通常会話からv2契約の確認へ進む)を参照する。

### 保存済み実モデルTaskの保留を説明する

先行の実モデルTaskを現在の通常起動で読み直した。固定検証の記録は残っているが、コンパイラーを固定するmanifest/bundleがない旧契約は現在のstaging/compiler authorityと不一致だった。正当な保留を維持し、M3 Expressiveの保存状態へ理由と元の作成環境を確認する案内を接続した。旧Taskの確認資料を作り直したり、QA操作で人受入の署名を作ったりはしていない。

重点5/5・authority比較1/1・server noEmitと通常native/frontendの最終表示三確認は成功した。旧driverの404/503とreceipt envelope誤認の失敗も保持する。起動前snapshotからsettings/Vault/original QA repo全bytes不変、provider request/追加turn0。現在の通常UIで人の受入・反映まで閉じた証拠ではない。[実ログと限界](negi-teams-implementation-status.md#2026-10-11-保存済み実モデルtaskの起動保留を説明する)。次は現行の固定コンパイラーを保存した新規契約で実モデル一巡を進める。

## 2. 完成までの開発順

| 順序 | 完成させる利用者の操作 | 主な開発内容 | 終了条件 |
|---|---|---|---|
| 1 / R1 | 保存・停止・復旧の前提を揃える | 最初の実作業で使う保存/停止/再起動を先に確認する。起動・詳細・決定通知の改善、対応形式のbackup/restore、新index/authority・追記と復旧画面を並行して続ける | R1全体は、別領域へ会話・設定・Task・Review・Knowledge・必要なundo参照を復元し、新Taskを追加して再起動後も継続できること。結果不明は照合し、元資料不足は理由付きで保留する |
| 2 / R2 | 実repoの一件を最後まで仕上げる | 日本語依頼→契約→実モデル編集→検証→差分→人の受入→反映→同じ会話。会話・作業・レビューをM3 Expressiveへ刷新 | 通常起動・通常UIから小さな実バグ修正を一巡する。dirty保護、競合保留、停止/ACK喪失、別確認のundoを確認する |
| 3 / R3a・R4a | モデルを選び、「ここだけ直して」と続ける | 全体/project/Task設定の新Taskへの適用、再起動不要の設定世代、自然文の指摘→修正版→再検証→再受入 | 二つの実profileで要求と実観測を確認する。旧Taskの元設定を保持し、部分修正を同じ会話から完結できる |
| 4 / R3b・R4 | 統括と担当構成を変更し、日常の入力を使う | 統括handoff、役割・作業テンプレート、ファイル/画像、AGENTS/skills、長い会話の引継ぎ | project別の統括切替が他projectを巻き込まない。一担当・逐次・読取担当の構成を設定で選び、入力・成果・出典を保持する |
| 5 / R5 | ツールと並列作業を使う | terminal/browser/MCP/成果物、許可と停止、独立worktreeの並列、競合統合 | 使用toolの禁止操作を実拒否する。実操作と成果を追跡でき、取消・部分失敗・競合から戻れる。並列writerはこの確認後に公開する |
| 6 / R6 | 導入・更新・復旧を普通に操作する | Windows導入/更新/診断、保存互換、性能・容量、残る全画面のM3化、PC/実スマホ | 通常導入と更新、再接続、停止、差戻し、復元が操作できる。性能を通常経路の複数測定で判断し、1,000 run/10,000 eventの容量を確認する |
| 7 / R7 | 実プロジェクトで継続して使う | 2実repo以上・5作業日以上・10実Task以上の実利用と不具合修正 | バグ修正・機能追加・UI修正・調査/文書・差戻しと[必須S01〜S12](negi-teams-codex-replacement-plan.md)を確認し、利用者が常用開始を受け入れる |

この順を依存関係の基準にする。最初の実作業で使う保存/停止/復旧を確認後、R1の全件完了を待たずにR2を進める。M3共通部品とモデルadapterの共通契約も先に整える。必要なtoolの権限境界、backup/restore、停止/再起動は、そのtoolやrepoを試用する前に確認する。一般的な旧形式の拡張や追加providerは、対応済み経路の実作業一件と並行して進める。常用受入までにR1〜R7全体を閉じる。

### 次の三つの作業パケット（2026-10-12更新）

1. **通常起動と途中crash復旧を閉じる。** 修正前snapshot・専用native transaction・公開service/API/M3の明示復元と再修正はfixtureで接続済み。全原本raw bytes/Git結果と署名済みnative終了/解放、元Task/Review出典をfresh照合してから新要求を許可する。GET/同ID観測から自動writerを再送しない。通常source indexed hostの初回/再起動phaseを実測済み。次は最大の統括準備をlocal storage/resident/providerへ分け、fresh照合とnative排他を保持して監査/lease費用を減らす。開始/状態/差分/復元/新修正も同じ通常hostで実測し、待機枠の延長を性能改善にしない。終了条件は通常hostでの同じ操作一巡、外部dirty/競合保護、必要な性能改善と実測。署名済みterminal前のcrash・claim後のACK喪失は、途中保存と実processを照合して二重実行/成果取り違えを防ぐ別の必須R1 packetで閉じる。candidate-retainedの実native経路と新形式archive/稼働restoreも別に受入する。
2. **通常画面の実作業一件を最後まで閉じる。** 保持した実repo修正の具体的な差分と検証結果への利用者受入後に、登録repoへ反映し、同じ会話から次の作業へ進む。終了条件は成果・受入版・対象repo・前後SHA・会話への通知が一致すること。自然文の「ここだけ直して」と旧会話handoffを、この系列へ接続する。失敗/停止/通信断は使用する復旧経路で確認し、dirty保護・競合保留・undoは隔離対象で確認する。ここを限定試用の判断点にする。
3. **モデルと仕事を自由に変更する設定を仕上げる。** 独立してP0のadapter/保存契約を進め、P2のtyped parameterとPmの旧形式移行を統括/worker・planner出典・receipt/Review・再起動readerまで接続する。続いてP3のproject別統括handoff、P4のrole/workflow通常UI/APIと能力解決、必要なP5 adapterへ広げる。終了条件はmodelだけ・仕事/作業順だけ・両方・policyだけの四変更とscope別割当を、実dispatchと旧Task不変で確認すること。二つのprofile切替の合格を全role/parameter/provider対応へ換算しない。

復旧/性能は各パケットが使う範囲を先に確認し、一般的なR1残件を並行して進める。元Taskの再開・全revision・provider結果照合、外部undo参照とtarget対応、途中公開の汎用回復、残る照合/native guardの実行費用を扱う。起動/開始の長い待ち時間と実行枠の一時的503も残件である。R1全体の終了条件を限定試用の成功で閉じない。

各パケットの開始時に対象・変更範囲・終了条件を固定し、実装→必要な検証→通常UI接続→実経路/利用者確認で閉じる。具体的な残るリスクがなければ、成功済みの試験を繰り返すことより次の利用者操作を優先する。

## 3. モデルと仕事を後から自由に変える設計

現在の通常画面では、全体/projectの担当設定と、契約確認時のTask個別の実装担当選択を接続済みである。projectの作業条件と常駐統括が同じ場合、保存した実装担当設定を「新しいTaskに適用」で同じhostへ反映する経路を追加した。統括は全active projectで同じprofileを要求する。通常経路は現OpenAI/Codex App Serverと明示effortに制限され、Task形式は統括・実装の二役である。以下は、この制限を解消する完成時の設計である。

モデルの世代や名前を仕事の分岐条件にしない。次の五つを独立した版付き設定として持つ。

| 設定 | 内容 | 利用者が後から変える例 |
|---|---|---|
| RoleDefinition | 担当の目的、必要な入力/成果、必要能力 | 統括・調査・実装・レビュー・判定の指示、対応済み追加担当 |
| WorkflowTemplate | 必要な担当、依存順、渡すcontext、引継ぎと終了条件 | 一担当で進める、調査→実装→レビュー、対応済み並列を使う |
| ExecutionProfile | provider/adapter/account参照、model ID、対応parameterと能力の根拠 | 新modelを登録する、推論設定を変える、旧profileへ戻す |
| RoleBinding | 各役割に割り当てるprofileの固定版と範囲 | 全役割に同じmodel、役割ごとに別model、今回のTaskだけ変更 |
| ExecutionPolicy | 編集範囲、tool/network、承認、必須検証、共有実行枠 | 作業に必要な権限と検証を設定する |

解決は **Task指定→project設定→全体既定**。統括・workerとも同じprofile解決とadapter契約を使う。provider固有の接続はadapterが担当し、catalog取得、parameter検証、実行、event/成果、停止、結果照合、会話継続を共通形式へ変換する。UIはadapterの能力/parameter schemaから候補と制約を表示する。

対応済みadapter内の新model IDは、catalog/profile登録と割当の変更だけで使えるようにする。ソース編集・再buildを不要にする。新providerや新しい実行能力は、そのadapterの実装と受入を必要とする。

モデル名で「このモデルは統括」「このモデルは実装」と分岐させない。同じmodelを全役割へ割り当てる構成も、各役割へ別modelを割り当てる構成も設定で表す。推論強度等のparameterはadapterのschemaと実能力から検証し、model名の世代から推測しない。

providerのprotocol変更もadapter境界で扱う。catalogの取得成功だけでaccount・tool・停止・会話継続まで対応済みと判断しない。対応protocol版と未対応時の理由を保持し、既存Taskの保存版・観測を新protocolの値で補完しない。今回の初回account失敗の原因は検証用hostのsetup保存順序である。実provider/accountの確認は、署名付きsetupの保存後に通過した。

### 切替の挙動を先に固定する

| 変更操作 | 完成後の挙動 |
|---|---|
| 全体/projectの設定を保存 | 新しい設定世代を公開し、新draft/新Taskへ適用する。新Taskの設定変更だけのためのhost再起動を不要にする |
| 今回のTaskの担当を指定 | 確定前に選択を確認し、確定時の設定・役割・template・policyを保存する。既存draft/実行は元版を保持する |
| 実行中にmodelを変更 | 停止/idleと結果照合を経て新しい実行へ引き継ぐ。送信済み要求の内容を上書きしない |
| 統括だけ変更 | 元会話・目的・決定・成果・未完了作業・出典をhandoffし、新会話の実設定を確認する。project別residentを独立して扱う |
| modelの廃止・能力不足 | 理由を表示して保留する。別model/有料経路へ無断で代替しない。結果不明の入力を自動再送しない |
| 推論設定を持たないmodelを使う | 非対応、対応しているが指定なし、指定済みを表現する。要求と実観測の未報告を区別する |

設定画面では「保存版」「新Taskへの適用版」「既存統括のhandoff待ち」「実行時に観測した設定」を区別する。保存成功を実モデルの適用成功と表示しない。

### 現在のコードから必要な変更

1. [registry](../src/server/orchestration/modelRegistry.ts)と[Task binding](../src/server/orchestration/taskModelBinding.ts)の土台を使い、固定二役のTask形式から版別role/template形式へ拡張する。authoring・runner・scheduler・Review・復旧まで対応したroleだけを実行候補へ公開する。
2. [設定処理](../src/server/orchestration/projectModelSettings.ts)のOpenAI/Codex App Server・明示effortの制限を、adapterの能力検証へ移す。未知parameterを無視しない。
3. [起動](../src/server/orchestration/versionedTaskStartup.ts)、[draft作成](../src/server/orchestration/taskPlannerDraft.ts)、[authoring](../src/server/orchestration/versionedTaskAuthoring.ts)を同じ版付きruntime generationへ接続する。現在の起動時hash照合を単に削除しない。
4. project別統括bindingと専用handoffを接続する。同じ設定で新threadを作る会話rotationを、別modelへのhandoff成功として扱わない。

最初の切替パケットは、既存の実装担当選択を使い、署名付き設定の新しい世代を新draft/新Taskへ再起動なしで適用すること。既存の署名付きconfiguration historyを不変の世代保存に使い、version/hash・registry・catalogから有効世代を選ぶbrokerを追加する。新draft/確定は有効世代、保存済みTaskの読取/受入/反映はそのTaskの固定世代、実行は固定世代とlive catalog/accountの照合で許可する。世代の公開を原子的にし、進行中のprovider操作は受け取った世代のleaseを保持する。既存draftは元版を保持して変更保留、確定済みTaskは確定時のrole pinsとコンパイラーmanifestで継続する。統括profileがresidentのhashと変わる設定は、このパケットではhandoff待ちとして保留する。起動時hashを可変化するだけ、または照合を削除するだけで実現しない。新実装profileの保存→reload→新draftの選択、旧draft/Taskと進行中操作の不変、旧Taskの開始/受入/反映、新旧世代の同居、統括変更の保留、reloadでprovider turnが増えないことを重点検証する。parameter schema/effortなしmodel、統括handoff、追加role/templateは分けて実装・受入し、二つの実profileによる実適用確認まで閉じる。

切替前は、同じhostでAからBへ保存すると、旧boot hashのadmissionが開始と次のprovider操作を保留した。今回のbrokerは明示適用後の有効世代を使用し、旧Taskは元の署名設定と固定binding・コンパイラー・live profileを照合して継続する。統括の送信からprovider完了・host toolの保存・terminal保存までnative設定leaseを保持し、その間の設定保存/適用は拒否する。通信断・timeoutでも、受理済みhost toolの処理を設定の変更と交錯させない。Task読取と停止の経路は別に確認する。

2026-10-11に、署名付きhistoryを使うbroker、通常起動・draft/authoring・Task authority、認証済み適用APIとM3設定画面を接続した。単体確認、同じauthorityでの旧Task admission、合成providerを使う通常indexed hostのA→Bと新旧契約の固定、遅延toolと実native leaseの競合を確認した。[検証と限界](negi-teams-implementation-status.md#2026-10-11-新taskの担当設定を同じhostへ適用する)を参照する。**対応済み二profileの設定画面A→B→A、A/Bの要求/実観測と切替後の旧A Task開始は記録済みである。** A復帰後の新workerは未開始であるため、三回の実行まで完了したとは扱わない。追加パケットではA実行→B実行→A復帰後の実行を閉じ、各requested/observed・旧Task固定入力・再起動再読を照合する。 scope別の代表実操作、統括handoff・追加role/template・別adapter・parameter schemaは残件であり、R3全体の完了ではない。受入待ちの実R2 hostへ途中の切替を適用した証拠ではない。

「自由に変更できる」の対応範囲は、検証済みadapter/catalog/能力schemaと実dispatchへ接続したrole/templateである。必要な能力、parameter、停止/復旧の対応がない候補は理由を示して保留する。新model名の登録だけで新providerや未接続roleを実行可能と判断しない。

受入では、新model追加、scope別指定、同じmodelの全担当割当、役割ごとの別model、旧版への復帰、effortなし、利用不能model、実行途中/統括の切替を確認する。詳細の型・互換性・受入操作は[モデル設計第17節](negi-teams-model-role-design.md)を実装契約として使う。

### モデル自由切替を完成させる追加パケット

[モデル設計第18節](negi-teams-model-role-design.md)に、共通adapter/保存形式、対応済みprofile切替、typed parameter/effortなし、project別統括handoff、role/workflow編集、必要な追加providerの開始条件・成果物・終了条件を固定する。第19節は旧形式移行、通常UI/API、能力解決とscope別受入表の追加ゲートである。対応済みprofileの実適用と、将来parameter/schemaの開発を別に判断する。

自由なparameter選択を公開する前に、統括とworkerのrequest/実観測/停止/照合、版付きcatalog/profile/binding/execution/ledger/Reviewと旧schema再読まで接続する。実protocol未確認のeffortなしやparameterをUIだけで選択可能にしない。モデルの能力と、編集/tool/networkの実行権限は分離する。

profileだけ変更、role/workflowだけ変更、両方変更、policyだけ変更の四ケースを受入表にする。確定済み・queue済みTaskのbindingを書き換えず、変更が必要なら取消と結果照合を残して新しい契約を別Taskとして確認する。統括/調査/実装/レビュー/判定の公開roleは、各々の実dispatch・引継ぎ・停止復帰まで確認し、限定templateの合格を全role対応へ換算しない。

R7の証拠表には2実repo・5作業日・10実Task以上に加え、scope別割当、A→B→A、role/workflow変更、project別統括handoff、旧Task再読、理由付き保留を割り当てる。実成果への人受入・登録元repo反映・同じ会話の継続を含む代表作業を完結する。合成TaskやQAの受入待ちTaskは、完結した実Taskの件数へ換算しない。

## 4. Material 3 Expressiveへ作り変える時期

**会話・Task・差分/レビューはR2、モデル/担当設定はR3、復旧/導入はR1/R6で作り変え、R6で全画面を仕上げる。** 共通tokens・文字・shape・motion・navigation・状態表示を先に揃え、旧ebi-teamの画面構成を通常操作へ接続する工程で置き換える。

色・大きさ・形・まとまりで主操作と状態を示す方針は[GoogleのM3 Expressive資料](https://design.google/library/expressive-material-design-google-research)を参照する。PCは会話と作業/差分を並べ、狭い画面では今の主操作へ集中できる配置にする。コードと長文の可読性、明暗、focus/読上げ、reduced motion、通信断/保存中、320px/375pxと実機のkeyboard/safe-areaを各導線で確認する。

2026-10-11に確認した[公式M3の導入資料](https://m3.material.io/get-started)と[motion仕様](https://m3.material.io/styles/motion)も実装時の基準とする。文字階層、サイズ/形状、状態とmotionの共通部品から通常導線へ適用する。

### 全画面を仕上げるための確認表

| 画面/導線 | 主工程 | 通常操作で確認すること |
|---|---|---|
| project移動・会話・workbench・会話履歴 | R2/R4 | 依頼、添付、長文/コード、引継ぎ、結果への復帰 |
| 契約確認・Task一覧/詳細・開始/停止 | R2 | 現在の対象、確認内容、進行、保存、取消/結果不明 |
| Review・反映・undo・反映復旧・統合 | R2/R5 | 差分、固定検証、部分修正、受入と対象repo、競合/復旧 |
| 初期設定・モデル/担当・権限 | R3/R5/R6 | 候補/能力、保存版と適用版、変更範囲、統括引継ぎ、理由付き保留 |
| Knowledge・保存状態・復元履歴・導入/更新 | R1/R4/R6 | 検索と出典、保存/再接続、復元、互換性、更新失敗からの回復 |
| terminal/browser/MCP・成果物と通知 | R5/R6 | 入力/成果、許可、停止、部分失敗、操作後の主画面への復帰 |

各行の実装担当は主工程の担当とし、親担当が最終受入を持つ。対象routeと版、PC/320px/375px、明暗、reduced motion、実機、操作内容、証拠、未確認事項を記録する。48px操作、横overflow、focus/キーボード/読上げ、文字の可読性とコントラスト、空/失敗/保存中/通信断、実機keyboard/safe-areaを確認する。共通部品の合格を未確認画面へ換算せず、新しい画面を追加した場合はこの表へ加える。表は確認の計画であり、現在の全画面合格を表すものではない。

## 5. いつ「使える」と判断するか

- **限定試用:** 使用する経路の保存/復元・停止・権限を確認し、R2の実作業一件を通常UIで完結した時点。対象repo・作業・tool・modelを明示する。
- **日常開発の候補:** R3〜R6のモデル/担当変更、部分修正、日常入力、必要なtool/並列、導入/更新、性能、M3全画面と実機確認が揃った時点。
- **Codex代替として常用開始:** R7の2実repo・5作業日・10実Task、S01〜S12と利用者受入を満たした時点。データ消失・二重実行・成果取り違え・通常の復旧不能等の重大障害が残れば開始しない。

報告は「通常UIへ接続済み」「隔離検証済み」「実モデルで確認済み」「利用者受入済み」を分ける。試験件数から完成率を算出しない。残工数はR2一巡とR3a切替/部分修正の実測後に見積もり直す。R7の最低5作業日は、開発日数とは別に確保する。

本書は完了条件を縮小しない。全体の要件・互換性・保存済み履歴・過去の失敗/成功証拠は[詳細計画](negi-teams-codex-replacement-plan.md)、[readiness](negi-teams-readiness.md)、[実装状況](negi-teams-implementation-status.md)に保持する。

### Material 3 Expressiveの実装根拠とタイミング

共通tokenと操作状態は[公式foundations](https://m3.material.io/foundations/)を参照し、motionは[公式motion](https://m3.material.io/styles/motion)を参照する。会話・Task・差分/レビューはR2の通常操作をつなぐ工程で作り直し、モデル設定はR3、復旧/導入はR1/R6で仕上げる。色、文字、形状、motion、狭い画面と操作状態を共通部品に集約する。これらの参照確認は、現在の全画面や実機のM3受入を意味しない。

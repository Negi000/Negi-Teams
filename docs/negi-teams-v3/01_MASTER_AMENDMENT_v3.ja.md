---
id: NEGI-TEAMS-ARCHITECTURE-AMENDMENT-V3
kind: authoritative-design-amendment
project: Negi-Teams
status: proposal-for-local-integration
version: 3.0
created: 2026-11-06
supersedes-role-design:
  - NEGI-TEAMS-MASTER-PLAN sections 3,4,11,13,25 where inconsistent
  - NEGI-TEAMS-AUTONOMOUS-ORCHESTRATOR-V2.1 where inconsistent
base-plan: NEGI_TEAMS_MASTER_PLAN.ja.md
---
# Negi-Teams v3.0：Dots × Codex × Muse × File Bridge 統合改訂仕様

> **2026-11-16の設計追補**：[統合開発環境への引継ぎ](INTEGRATED_IDE_DIRECTION_20261116.ja.md)を、製品体験・次の実装順・仲間表示・記憶分離・将来の配置の追補とする。以下のPC常時稼働は現行構成の記述であり最終像の必須条件にはしない。Piへの軽量常駐機能の分離は将来の検証候補で、今日はPi操作・Wi-Fi監視変更・Core停止を行わない。役割・単一Scheduler・承認・出典・独立レビューは維持し、本人接続が未確認のAIを接続済みと表示しない。

> 第一原則：**Dotsが上位司令塔・独立レビュアー、Negi-Teamsは実行・連携の制御基盤、CodexはChatGPT Proの実装/ローカル解析、Museは別系統の独立調査**。利用者はスマホから指示と承認を行う。自宅PCは常時稼働を前提とする。

**設計基準日**：2026年11月6日。**この文書は設計であり、実機連携済みの報告ではない。** 既存Ebi-Teamの最新checkout、Museの実アカウント接続可否、Dotsの権限、Codexのモデル選択は実機で検証する。

## 0. 経緯と設計変更の理由

以前のv1（2026-09-24）は、Astraを全体統括、Sol/Lunaを実装、Jevを判定器とする、ローカル開発基盤だった。v2.1（2026-11-04）はAPIクレジットで独自の上位オーケストレーターを運用し、Codexを委任先とした。

現在の実際の開発体制は以下へ変化した：Dots（ゲコ太）が計画とレビュー、Codexが実装・解析、Museが手の足りない時の独立解析。ボトルネックは**Museが自宅PCのローカル解析資料に直接アクセスできず、スマホで手動転送していること**、加えて**PCに向かわずスマホから進捗確認・指示・承認したいこと**。

したがってv3は「最強のAIモデル選択」より「一つの案件の依頼・資料・結果を各AIが共有すること」を第一優先にする。

## 1. 役割・権限の決定版

| Actor | 主責任 | してはいけないこと / 境界 |
|---|---|---|
| Owner（あなた） | 目標、方針、重要操作の承認、最終的な事業意思決定 | 毎回のファイル転送役を強制されない |
| Dots（ゲコ太） | **唯一の上位PM**、期限・優先順位、独立成果レビュー、品質に対する異論、課題発見 | 任意のローカルShellを無審査実行しない。実際のテスト合否を創作しない |
| Negi-Teams Core | **唯一のScheduler**、状態・依存・権限・承認・通知・証拠保存 | Dotsとは別の上位戦略司令塔を作らない |
| API Coordinator | Dotsの指示をタスク契約化、例外処理、限定的な日常運用判断 | Dotsの長期計画・独立レビューを毎回二重実施しない |
| Decisions API | 旧Jevの固定選択・分類・採点（Shadow→Active） | テストの実合否、課金額、ACL、受入承認を決めない |
| Codex（Proサインイン） | 技術設計、実装、ローカル解析、テスト、修正、レビュー対応 | APIキー課金へ無断移行しない。保護ブランチへ無断pushしない |
| Muse（スマホ/クラウド） | 並列・独立解析、外部視点での調査、仮説検証 | ローカルPCアクセスや無制限APIが当然あると仮定しない |
| Git/CI | ソース・テスト・差分の事実 | AIの自己申告だけでPASSにしない |

**レビュールール**：通常の完了候補は `CI/テスト証拠 → Review Package → Dots判定 → 条件を満たせばAccepted`。Dotsに連携できない・レビューが未完なら `REVIEW_PENDING` / `BLOCKED` とする。例外的に軽作業を自動受入できる条件は、Ownerが事前に定義した規則のみ。

## 2. 標準のデータフロー

```text
                   スマホ (Dots / Negi-Teams PWA)
                              |
                  Dots: 目標・優先度・レビュー
                              |
                     [Negi-Teams MCP]
                              |
                +-------------v--------------+
                |  Task & Event Hub           |
                |  Cloudflare + Supabase      |
                |  job / artifact metadata    |
                +------+------+---------------+
                       |      |
              PC Worker|      |外部閲覧権限のある共有ストレージ
                       |      v
                       |  Google Drive (MVP)
                       |      ^  ^
                       |      |  |
                   +---v------+  +----> Muse (コネクター試験)
                   |自宅Windows PC|
                   |Ebi-Team Core|
                   |Codex/解析/Obsidian|
                   +-----------+
```

**Control Plane**：Task Contract、優先度、担当、状態、承認、通知、リトライを管理。

**Data Plane**：解析資料、Markdown依頼書、JSONログ、Zip、画像、報告書をArtifact Storeで管理。

**Execution Plane**：Windows側のWorker / Codex App Server / 利用許可された解析ツール。

**Knowledge Plane**：Obsidianの承認済み仕様・Lesson（SSoT）、Gitのコード正本、SQLite/JSONLの実行正本。

クラウドのSupabaseはローカルSQLiteの全テーブルをコピーした第二の正本にしない。**同期するのはモバイル表示に必要な投影とタスク/通知キューだけ**。オフライン復旧時にはIDと版で整合を取る。

## 3. 第一優先：Negi File Bridge

### 3.1 基本原理

ローカル全ファイルのクラウド公開やGoogle Driveの全フォルダ同期を避ける。**指定案件の許可済みファイルだけをパッケージ化し、Google Driveのタスク別フォルダへ転送**する。

MVPのフォルダ例：

```text
Google Drive / Negi-Teams-Exchange/
  R1999-ANALYSIS-0042/
    manifest.json
    instructions.md
    inputs/
      battle_events_sample.json
      unresolved_calls.md
    outputs/
      muse/
        report.md
      codex/
        report.md
    review/
      dots-review.md
```

ローカル側で `approved_paths` と `artifact_allowlist` を適用。`auth.json`, `.env`, SSH鍵, 認証トークン, 無関係な個人情報を除外。解析対象のゲーム資産・逆コンパイル結果等は再配布権限・機密性を確認し、タスクごとにクラウド送信対象を限定する。

### 3.2 Artifact Provider（置換可能）

```ts
interface ArtifactProvider {
  put(taskId: string, source: LocalFile, policy: SharePolicy): Promise<ArtifactRef>;
  get(ref: ArtifactRef, destination: LocalPath): Promise<VerifiedDownload>;
  list(taskId: string, prefix?: string): Promise<ArtifactRef[]>;
  verify(ref: ArtifactRef, expectedSha256: string): Promise<boolean>;
}
```

最初は `GoogleDriveArtifactProvider`。代替としてR2、Google Docsテキスト、ファイルへの署名付き期限URLを検討できるが、いずれも**Museが実際に読める経路であること**を最優先する。

Google DriveのOAuth認証はローカルWorker側に保存し、専用フォルダを最小権限で操作する。公開リンクの自動生成は禁止。Muse側にGoogle Drive接続ができる場合は、Museから読める対象を検証し、必要なフォルダのみに共有する。

### 3.3 送信の仕組み

1. DotsまたはOwnerがタスクID・目的・必要資料を指定。
2. Negi-Teamsがローカルパスの存在・サイズ・許諾・除外規則を検査。ローカル側でmanifestとSHA-256を生成。
3. サンプル・関連ログ・要約を生成し、必要な場合だけZipなどに固める。巨大な元データを無差別に転送しない。
4. Google Driveへリジューム可能なアップロード。転送後にハッシュ/サイズを照合。`artifact_id`とDrive IDを保存。
5. Museが入力を取得できる場合は連携機能から取得。できなければ**一つのタスクリンクと依頼文だけ**Museへ貼り付ける半自動方式。
6. Museが出力をDriveへ保存できるか試す。不可ならMuse回答を一度だけ共有テキストへ貼り付け/書き出しするフォールバックを用意。出力取り込み時には実施方法・原文・出典を保存。
7. PC Workerが成果を同期、DotsにReview Packageとイベントを通知。

**重要**：Driveに置くこととMuseが自律的に読み始めることは別機能。自動開始はMuseのコネクター/APIや継続タスクの実機検証を通過した後に有効化する。

### 3.4 安全性・信頼性

- ファイルIDとSHA-256、Task ID、親子成果、生成時刻、ソースバージョン、取り込みactor、権限を記録。
- アップロード・結果取り込みは `idempotency_key` で二重処理を防ぐ。
- 一時ファイル作成→ハッシュ検証→manifestで「公開完了」をコミット。途中ファイルはREADYにしない。
- Driveの変更監視はポーリング/通知に依存しすぎない。再起動時に定期差分照合を行いイベント取りこぼしに対応。
- マルウェア・バイナリ解析に用いるファイルは、Muse側が安全に扱えるか、共有する権利があるかを確認。実行ファイルを自動実行しない。
- 大きなファイルは要約・分割・対象絞り込みを先行。ソース全量クラウド化は採らない。

## 4. 接続先ごとの現実性と代替経路

| 接続 | 公式技術 | 未確定点 | 最初の代替 |
|---|---|---|---|
| Codex | App Server / SDK / ChatGPTサインイン | 実環境での認証・モデル権限・WSL差異 | 既存CLIとログの読み取り専用連携 |
| Dots | ChatGPT plugin（MCP）、MCP Events | 個人Dotで使えるツール・操作権限、通知からのアクション | Negi-Teamsスマホ管理画面にReview Packageを表示 |
| Muse | Meta Muse custom connector / 共有Drive | スマホアプリの当該アカウントがGoogle Drive・Markdown/JSON・Zipの読み書き/自動実行に対応するか | Task Link + 入力資料Drive置き場 + 手動依頼開始 |
| スマホ | PWA / Cloudflare Access | 認証の使い勝手、モバイル通知 | HTTPS管理画面の読み取り専用ビュー |

MetaのMuse Connector Platformで公開申請に承認が必要なことと、ユーザー自身の私用Connectorを使えるかは別。後者もMuseで実機確認して初めて確定させる。

## 5. 自宅PC常時稼働・遠隔管理

- 既存Ebi-TeamのWeb UI/PTY/バックエンドを最大限流用。独自IDEを作らない。
- Windows上でWorkerを常時運用。再起動後のサービス自動復帰・元ジョブの整合再取得・接続切断時の再試行を用意。
- WindowsネイティブかWSL2かは既存依存・PTY・監視の動作を実測して選ぶ。SQLiteを異なるOSから同時書込みしない。
- PC→Supabase/Cloudflareは原則**外向きの接続のみ**。Codex App Server、RDP、SQLiteポートを無認証でインターネットに公開しない。
- スマホはHTTPS/PWAで `today`, `projects`, `tasks`, `artifacts`, `reviews`, `approvals`, `logs` を参照。
- 画面には「確認済み進捗/推定進捗」「経過時間」「残時間（推定できる場合のみ）」「現在の工程」「直近ログ」「何がブロックしているか」を表示。
- 認証付きアクセス（Cloudflare Access等）、短命セッション、RBAC、監査ログ、再試行・停止操作の二重送信防止を採用。
- スマホだけで新規指示、タスク一時停止、レビュー参照、承認/拒否、調査資料リンクの取得ができる。

## 6. Dots × Negi-Teams（上位PM・レビュアー）

### 6.1 Dots連携の最小MCP操作

読み取り：`get_portfolio`, `get_project_status`, `list_tasks`, `get_task`, `get_review_package`, `list_artifacts`, `get_blockers`。

制約付き書き込み：`propose_task`, `set_priority_proposal`, `submit_review`, `request_more_evidence`。

これらは**Negi-Teams内部で設計するツール名**であり、OpenAI提供済みAPI名ではない。

### 6.2 イベント

- `task.blocked`（期限・依存・権限不足）
- `artifact.ready`（Muse/Codexの調査資料・結果が完成）
- `review.requested`（Dotsにレビュー依頼）
- `review.changes_requested`（修正指摘が発生）
- `approval.requested`（Owner判断が必要）

重複イベントは購読ID＋イベントIDで排除。イベント循環（レビュー→報告→レビュー）を最大回数・版管理で防ぐ。MCP EventsでDotが希望のアクションを確実に実施できるかは、実際に購読して受信・操作まで検証する。

### 6.3 Review Package標準

`requirements`, `base_sha`, `head_sha`, `changed_files`, `diff_ref`, `test_evidence`, `screenshots`, `limitations`, `artifact_refs`, `questions_for_reviewer` を含める。Dotsは**実ファイルを読める**ことが条件。パス文字列しか渡せない場合はレビューを完了扱いにしない。

Dotsの返却状態：`accepted | changes_requested | needs_human_decision | insufficient_evidence`。受入は契約と機械検証条件の両方を満たす場合のみ。人間の明示承認が必要な処理をDotsが独断許可しない。

## 7. Negi Orchestrator の位置づけ（v2.1から修正）

v2.1ではAPI側を上位の自主判断者として置いていたが、v3では**Dotsが唯一の上位PM**。API Coordinatorは工程補助であり、以下に限定する。

- Dotsの目標・タスク依頼を機械可読なTask Contractへ変換。
- 完了・失敗・再試行・依存のイベントを要約して通知。
- Decisionsで未分類イベントや優先度候補を分類（承認ではない）。
- Dotsが応答しない間も**既存の承認済みTask Contractの範囲内**でCodex実行を継続。
- 目標変更、重大な設計変更はDotsへエスカレーション。期限超過を放置しない。

APIはChatGPT ProのCodex実装を重複しない。旧JevはDecisions APIで置換し、テキスト長文の評価を無理にDecisionsへ任せず、必要ならAPI Responsesで狭く補う。

### 7.1 支払い境界

- `billing_path=chatgpt_codex_plan`：ローカルCodex実装/解析。ChatGPTサインイン。使用枠とAPI料金は別集計。
- `billing_path=openai_api_credit`：Coordinator/Decisions。月ごとのクレジット・残量・上限を計測。特典の消滅/失効・超過時の有料枠への自動切替禁止。
- `billing_path=third_party`：Muse等。Museアプリの現行の利用条件を尊重し、API別料金を勝手に発生させない。

## 8. 共通タスク状態と受入条件

### 8.1 タスク状態（提案）

`PROPOSED → READY → PREPARING_ARTIFACTS → INPUTS_READY → DISPATCHED → RUNNING → RESULT_RECEIVED → VERIFYING → REVIEW_PENDING → ACCEPTED`。

例外: `WAITING_MUSE`, `WAITING_DOTS`, `NEEDS_APPROVAL`, `PAUSED_BY_QUOTA`, `BLOCKED`, `FAILED`, `CANCELLED`, `UNKNOWN`。

状態変更はDBの単一トランザクションで確定。`DISPATCHED`をMuse側で実際に開始した証拠なしに`RUNNING`にしない。

### 8.2 最低限の永続エンティティ

`projects`, `task_contracts`, `task_assignments`, `artifacts`, `artifact_transfers`, `agent_events`, `run_attempts`, `reviews`, `approvals`, `outbox`, `sync_cursors`。

各エンティティに `id`, `project_id`, `task_id`（該当する場合）, `created_at`, `updated_at`, `schema_version`, `origin`, `idempotency_key`（必要な処理）を設ける。既存Ebi-Teamに対応テーブルがあれば二重作成しない。

### 8.3 API境界

`POST /tasks`：Owner/Dotsからのタスク提案。

`GET /tasks/{id}` / `GET /tasks/{id}/evidence`：状態・証拠。

`POST /tasks/{id}/artifacts:prepare`：明示的に許可したローカル資料の準備。

`GET /tasks/{id}/artifacts`：権限付き一覧。

`POST /tasks/{id}/reviews`：承認されたレビュアーの結果。

`POST /tasks/{id}/approvals`：対象差分・操作・期限に紐づくOwner承認。

これらは内部APIの設計例。認証・認可・監査・レート制御・CSRF/重放攻撃対策を適用し、公開状態での動作を前提にしない。

## 9. 開発優先順位と各ゲート

### Priority 0：最新現物の監査（作業開始前の短いGate）

既存Ebi-Team/Negi-TeamsのHEAD、dirty worktree、既存機能、Windows/WSL、Codexサインイン状態、既存SQLite/UIを確認。MuseのDrive/カスタムコネクター機能は**アカウントの画面で確認**し、未確認は未確認と報告。設計書の更新先を確定。

### Priority 1：File Bridge MVP（最優先の開発成果）

- ファイル許可リスト、manifest、SHA-256、タスク別Driveフォルダ、認証付きアップロードを実装。
- 同一ファイルの二重送信防止・途中アップロード復旧・秘匿情報除外をテスト。
- MuseでまずMarkdown/JSONを**実際に読める**ことを確認。ZIP/大容量は後回し。
- Museで読めない場合はWebで閲覧できる権限付きファイル/短い抽出レポートの代替を検討し、手動で最小依頼文を送る半自動経路を用意。

**P1受入**：対象PCのローカル許可済み2ファイルをスマホへコピーせずに共有ストレージへ転送でき、取得先とSHA-256をログで追跡できる。Museの実読取は別ゲートとして実測する（未検証なら「Muse対応済み」と表示しない）。

### Priority 2：スマホ進捗・コマンド

- 既存Web UIをスマホ向けに整え、HTTPS認証を通してタスク/ログ/資料/承認を表示。
- PC停止やネットワーク切断を`OFFLINE`表示、キューを保持。PC復帰時に重複実行しない。

**P2受入**：PCを直接操作せず、スマホから1タスクの指示・現在工程・ログ・成果物を確認。承認/停止を安全に実行できる。

### Priority 3：Dotsの統括・独立レビュー連携

- 読取MCPプラグインから着手。Dotに実際のタスク状態・Review Packageを取得させる。
- `review.requested`のイベント購読を試験。結果を書き戻せる場合のみ`submit_review`を有効化。

**P3受入**：Dotsが実際の証拠を読み、対象SHA/ファイルに紐付いたレビュー結果をNegi-Teamsへ返せる。または権限不足なら`REVIEW_PENDING`で保留し、スマホで確認できる。

### Priority 4：Museの半自動→自動委任

- Muse側でDrive参照・Custom Connector・成果の書戻しを個別に疎通試験。
- 可用性に応じ、①Driveリンク1回手動、②自動結果回収、③自動タスク開始の順に機能を増やす。
- Museが外部の依頼を自律受諾できない場合、無理にUI自動操作や非公式APIを実装しない。

**P4受入**：Muse独立解析1件が`task_id`付きで実際に回収され、Codex結果と並んでDotsレビュー対象に入る。開始時の手作業有無は明記する。

### Priority 5：継続的な自律管理・最適化

- 承認済み契約に沿った自動委任、定期/イベント監視、Decisions移行、原因付き再試行、長期Lesson蓄積を段階的に有効化。
- Dotsが優先順位・仕様の最終判断、Coreが単一Scheduler。利用枠・安全設定・重要承認により停止/保留できる。

**P5受入**：1件の開発または調査が、Ownerの最初の指示後に、資料準備→実行→成果回収→レビュー→次タスク生成まで辿れる。重要権限は自動承認しない。

## 10. 品質と安全の非機能要件

1. **可観測性**：進捗％・経過時間・原因付きステータス・ログ（GUI/ファイル）を保持。ウィンドウを勝手に閉じて診断情報を失わせない。
2. **一意性**：同じイベント・タスク・資料の再取り込みや再起動で件数/費用/成果を二重計上しない。
3. **出典**：解析結果は元バージョン、入力ハッシュ、観測方法、未確認事項を記載。
4. **権限**：`auth.json`, `.env`, token, private keyはクラウド転送対象外。秘密のあるフォルダをglobで再帰収集しない。
5. **隔離**：非信頼のMuse/分析文章をコマンド実行指示として扱わない。Codex実行は対象worktreeと最小権限で行う。
6. **安全な外部操作**：Drive/Meta/ChatGPTへの共有・公開、Git push、productionデプロイ、破壊的変更は明示されたポリシー/承認に従う。
7. **性能**：すべてのログをLLMへ送らず、まずローカルでフィルタ・構造化・圧縮する。数GBデータの全量アップロードを避ける。
8. **寛容な劣化**：Museが使えない時でもFile BridgeとCodexの開発を止めない。Dotsが使えない時でも承認済み範囲のジョブは進めるが、Reviewの受入は偽装しない。
9. **期限管理**：明示した期限・未解決リスト・依存関係をDBで追跡し、遅延・停滞・推定不能を通知する。目視しない残時間を断定しない。
10. **ロールバック**：旧UI/既存接続を壊さず、Gate単位で切り戻せる機能フラグとDBマイグレーションを用意。

## 11. 旧計画から残す部分 / 上書きする部分

| 旧計画の要素 | v3の判断 |
|---|---|
| Ebi-TeamのUI、PTY、既存backend/MCP | **流用**。現物を調べてから変更 |
| ObsidianのSSoT、Git正本、SQLite/JSONL正本 | **維持** |
| Knowledge Router、Context Compiler | **維持**。まずファイル共有に必要な範囲から |
| Astraを唯一の統括モデルとする | **変更**。上位司令塔はDots。Codex内Astraは難所担当 |
| API Orchestratorが上位PMを代行 | **変更**。Dots配下の補助Coordinator |
| Jev System One実接続 | **変更**。OpenAI Decisionsへ段階的に移行 |
| APIでコード実装/詳細レビューを多数行う | **廃止**。基本はCodex Pro、独立レビューはDots |
| モデルルーティング最適化を初期優先 | **後回し**。先にMuse連携とスマホ管理 |
| Phase 0/1のログ解析 | **維持・既存成果を再利用**。ただし新しい最優先ではない |
| 独自IDEの開発 | **しない**。既存UIを拡張 |
| 全サービスの初回同時連携 | **しない**。Muse/Driveの実機検証を先行 |

## 12. 参考公式資料（2026-11-06確認）

- OpenAI Dots（製品概要）：https://openai.com/index/introducing-dots/
- OpenAI Dots権限：https://help.openai.com/en/articles/20001554-managing-dots-in-chatgpt-workspaces
- OpenAI MCP Events（Dots対応）：https://developers.openai.com/plugins/build/mcp-events
- OpenAI Codex App Server：https://learn.chatgpt.com/docs/app-server
- Codexのプラン認証：https://learn.chatgpt.com/docs/auth
- OpenAI Decisions API：https://developers.openai.com/api/docs/guides/decisions
- Meta Muse日本提供：https://about.fb.com/ja/news/2026/10/muse-personal-ai-agent-launches-in-japan/
- Meta Muse Connector Guidelines：https://platform.muse.ai/docs
- Meta Muse Connector Terms：https://platform.muse.ai/terms
- Google Drive API：https://developers.google.com/workspace/drive/api/guides/about-sdk

本文のTypeScriptインターフェース・内部API名・状態名は実装案であり、既存Ebi-Teamに存在する機能の保証ではない。現在のcheckoutと比較し、重複を避けること。

---
id: NEGI-TEAMS-V3-CODEX-DIRECTIVE
kind: executable-project-instruction
version: 3.0
created: 2026-11-06
status: ready-to-paste
---
# Codex / VS Code Copilot Agent に渡す実装指示

2026-11-08の運用更新：自動継続は停止したまま。[最小実用化計画](MINIMAL_DELIVERY_PLAN.ja.md)から利用者が指定した一回だけを行い、次の回を自動開始しない。下記の「継続判断」よりこの最新の利用者指定を優先する。既存の保護・重要操作の承認境界は維持する。

以下のセクションを、そのまま現在のEbi-Team/Negi-Teamsのリポジトリで、CodexまたはVS Code Copilot Agentに渡すこと。

---

## 指示本文（コピペ用）

あなたは既存Ebi-Team（ebi-team）をベースにしたNegi-Teamsの技術リード兼実装担当です。**既存コードを調査し、その資産を壊さず、Negi-Teams v3.0への方針修正と最小実用版の実装を進めてください。** 計画書を作るだけで終了せず、許可されたローカル範囲で動く成果とテストを残してください。

### 1. 必読・版の優先順位

- 本パッケージの`00_README_FIRST.ja.md`, `01_MASTER_AMENDMENT_v3.ja.md`, `03_MUSE_DRIVE_PROBE.ja.md`, `04_CONTRACT_EXAMPLES.json`を読む。
- 既存の`NEGI_TEAMS_MASTER_PLAN.ja.md`および`Negi-Teams_2.1_Autonomous_Orchestrator_2026-11-04.md`を読む。
- 新旧設計が矛盾する場合、役割・MVP優先順位・Muse連携については**v3を正**とする。ただし旧資料のSSoT、ログ管理、セキュリティ、レビュー独立性、過剰実装抑制、検証原則は維持。
- 旧資料は消去せず、`docs/`内で参照関係と新方針への変更履歴を明記する。

### 2. 確定方針（変更不可の原則）

1. **Dots（ゲコ太）が唯一の上位司令塔・独立レビュアー**。事業/プロジェクト目標と優先順位、受入評価の最終責任を担当。Negi-Teams内で同等の戦略PMを二重構築しない。
2. **Negi-Teams Coreが唯一の実行Scheduler**。タスク、依存、承認、予算、成果、ファイル共有、イベントを管理。API CoordinatorはDots配下の限定的な運用補助。
3. **CodexはChatGPT Proサインインのローカル利用枠**で、実装・解析・テストを実施。既存のログインを壊さず、APIキー経由の課金へ無断切替しない。
4. **Museは独立調査・並列解析**。ローカルファイルへの直接アクセスを仮定せず、Google DriveなどのArtifact Providerを経由して必要資料を渡す。
5. **OpenAI Decisions APIに旧Jevを置換**する。ただし初期は実通信を必須とせず、最初はインターフェース/Mock/Shadowから開始。OpenAI APIクレジットはCoordinatorとDecisionsに使用し、実装/詳細レビューをAPIで重複実行しない。
6. **スマホからの操作が最優先UX**。進捗・現在工程・ログ・失敗/ブロッカー・指示・承認が見えること。自宅PCは常時稼働だがオフライン/再起動へ備える。
7. Obsidianは承認済み仕様・知識のSSoT、Gitはコードの正本、SQLite/JSONLは実行事実の正本。Supabaseは必要な共有キューとモバイル投影のみ。

### 3. 第1ステップ：現物監査（無断外部通信なし）

- 既存checkoutのHEAD SHA、branch、dirty worktree、worktree、Node/Windows/WSL、起動スクリプト、DB、UI、API、Codex接続、Google Drive利用コード、MCP、既存Ebi-Teamの機能、テストを調べる。
- 最初から大幅な依存更新、Node/Pythonへの全面移植、UI全面改修、独自IDEや巨大マイクロサービスを作らない。
- 既存のPhase 0/1ログImporterが実装されているか確認。未実装ならMVPに必要な最小のTelemetryを先行し、ログImporterの全面実装でFile Bridgeを遅らせない。
- 秘密情報の値は表示・転載しない。資格情報・未コミット変更・既存Vault・Git履歴を変更しない。
- まず`docs/negi-teams-v3/AUDIT_GAPS.md`に「既存流用・不足・未確認・優先対応」の表を記録してから着手する。**監査だけで停止せず、次のローカル実装へ進む**。

### 4. 第2ステップ：File BridgeのローカルMVPを実装

- 既存構成に適合する場所へ、`TaskContract`、`ArtifactManifest`、`ArtifactProvider`、`TransferService`、`SyncState`を最小限追加。既存同等機能があれば再利用。
- `LocalArtifactProvider`＋`MockDriveArtifactProvider`で、許可済み2つのテストファイルをタスクID付きパッケージにできること、SHA-256/サイズ/ソース/共有ポリシーを記録できることを実装。
- `manifest.json`, `instructions.md`, `inputs/`, `outputs/`, `review/`の構造を定義し、1タスク分のローカルサンプルを生成するCLIまたは既存Web UIの小機能を提供。
- 外部送信許可のないファイルの除外、秘密ファイルの除外、パストラバーサル、シンボリックリンクの逸脱、重複実行、部分転送/復旧、manifest検証をテストする。
- 実Drive連携は安全なOAuth手段と許可済みフォルダが確認できた場合に有効化。**アカウントの接続・秘密入力・外部共有は必要な時だけ具体的な操作でOwnerの許可を求める**。資格情報なしでもMockでMVPを完成させる。
- Muse連携の可否は未確認として明記し、M-01〜M-08の試験を行うための短い指示とサンプル資料を生成する。Museアプリを非公式な方法で自動操作しない。

### 5. 第3ステップ：スマホ運用の縦断スライス

- 既存Web UIのレスポンシブな最小画面を拡張し、プロジェクト/タスク/現在状態/進捗/経過/ログ/成果物リンク/停止/承認を表示。使える接続がない場合はMockで表示し、画面にMockと明記。
- ローカルサービスを外部へ無認証公開しない。最初はlocalhostで動作確認。Cloudflare Access/Tunnel/Supabase接続は既存設定を確認し、安全な導入計画を作る。実際の公開は対象ホスト・認証・権限の確認後。
- CoreにイベントキューとIDempotencyを追加し、プロセス再起動後もタスク状態を失わず、同じタスクを二重開始しない。
- GUIの見た目より、**実情報・ログ・未確認・失敗理由を正確に表示すること**を優先する。

### 6. 第4ステップ：外部アダプターの形を整える（実環境未確認のまま成功としない）

- `DotsAdapter`は読取用タスクAPI / Review Package / イベントを公開できる設計にする。初期はMockかlocalhostの内部APIで動作確認。MCP Eventsはイベント名・署名・購読解除・リトライ・重複・循環防止の仕様を設計。外部MCPサーバー接続の成功は実機確認後にだけ記載。
- `MuseAdapter`は接続方法を`direct_connector | drive_read | semi_manual | unavailable`で管理。自動依頼開始を仮定しない。
- `CodexAdapter`は実インストール・認証・App Server/SDKの能力を確認し、ChatGPTプラン利用を維持する。既存実行がある場合はそれを再利用。実モデル・実Codex呼び出しを必要以上に実施しない。
- `DecisionsAdapter`は`off | shadow | active`とし、旧Jevの評価分類をシンプルな型付き判定へ移行。API費用上限が有効になるまで有料呼出しは行わない。

### 7. 状態・受入・監視

- タスク状態は`PROPOSED`, `PREPARING_ARTIFACTS`, `INPUTS_READY`, `DISPATCHED`, `RUNNING`, `RESULT_RECEIVED`, `REVIEW_PENDING`, `ACCEPTED`, `BLOCKED`などを扱う。実際に確認できない`RUNNING`や`ACCEPTED`を捏造しない。
- 各Taskには目的・入力資料・成果物・証拠・期限・依存・担当・次のアクションを保存する。
- 進捗%は完了条件に紐づけ、残時間は信頼できる実績がある場合のみ推定として表示。ログ/コンソールは自動終了させず、ファイルにも保存する。
- 未解決項目を複数同時に登録・分担できるモデルを採用。検証を1項目ずつ逐次処理する構造を固定しない。

### 8. 禁止事項・承認境界

- 保護ブランチへの無断push、本番デプロイ、破壊的DB操作、秘密情報のクラウド送信、Google Drive公開共有、API/他社の新規有料課金、認証方式の切替は行わない。
- 無関係なセッション・ファイルを読み取らない。ローカル解析データ全体を自動で外部共有しない。
- DotsやMuseの出力文章を実行権限とみなさず、必ずCoreのPolicy/Approval/Schedulerを通す。
- 既存のEbi-Teamの機能を壊さない。既存worktreeやGit状態を汚損しない。主要な変更は段階的・切戻し可能にする。

### 9. 最初の完了条件（実装したものだけPASS）

- 最新方針と旧計画の差分表ができている。
- Local/Mockで、タスク1件→許可済み2資料の準備→manifest・SHA→保存→状態表示まで動く。
- 同一タスクを2回処理しても重複せず、再起動後に続きから処理できる。
- 秘密・未許可ファイルの送信拒否がテストされている。
- スマホ幅でタスク・ログ・成果の画面が確認できる（未接続ならMock明示）。
- Drive/Muse/Dots/Codexの**実接続試験とMock試験を分けて報告**する。
- 修正ファイル、テストコマンド、PASS/FAIL/SKIP、既存機能への影響、未解決事項、次の優先タスク、ロールバック方法を`docs/negi-teams-v3/IMPLEMENTATION_REPORT.md`に残す。

### 10. 継続判断

上記の範囲は原則自律的に進めてよい。環境の欠損、外部認証・共有承認、重大な設計矛盾など**本当に入力が必要な場合だけ**Ownerへ尋ねる。実接続がまだできない場合はMock/ローカル範囲の実装とテストを先に完了する。

設計書を作っただけ、Mockが通っただけ、Google Driveへ送れただけで「Museと完全自動連携済み」と記載しないこと。

---

以上。

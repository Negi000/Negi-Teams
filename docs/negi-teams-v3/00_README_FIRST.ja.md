---
id: NEGI-TEAMS-V3-README
version: 3.0-proposal
created: 2026-11-06
status: handoff-package
---
# Negi-Teams v3.0 — まず読むファイル

## このパッケージの目的

既存の **Ebi-Team / ebi-team ベースの Negi-Teams** を破棄せず、2026年11月6日までの最新方針に軌道修正する。主目的は、**スマホでDots（ゲコ太）を司令塔として使いながら、自宅PCのCodexとクラウド側のMuseとの調査依頼・ファイル受け渡し・結果回収を省力化すること**。

このパッケージは設計とCodexへの作業指示であって、ローカルの実装・Muse接続・Google Drive接続が完了した証明ではない。

## 同梱物

| ファイル | 用途 |
|---|---|
| `01_MASTER_AMENDMENT_v3.ja.md` | 方針の正式な差分、責任分界、技術設計、実装順序、受入条件 |
| `02_CODEX_IMPLEMENTATION_DIRECTIVE.ja.md` | VS Code Copilot Agent / Codex に渡す改修指示 |
| `03_MUSE_DRIVE_PROBE.ja.md` | MuseからDriveを使えるかの疎通試験・失敗時の代替経路 |
| `04_CONTRACT_EXAMPLES.json` | Task / Artifact / Review の契約・状態のサンプル（例示データ） |

## 既存の設計資料と優先順位

1. **本書 + `01_MASTER_AMENDMENT_v3.ja.md`**：役割と優先順位の最新方針。
2. **`NEGI_TEAMS_MASTER_PLAN.ja.md`（2026-09-24）**：既存資産の流用、SSoT、Telemetry、監査、安全性の基礎資料。
3. **`Negi-Teams_2.1_Autonomous_Orchestrator_2026-11-04.md`**：イベント駆動の自律運用とCodex認証境界の参考。ただし「API側を最上位PMとして動かす」点はv3で上書き。
4. **`Negi-Teams_2.0_AI_Gateway_Design_2026-11-04.md`**：旧版・参考のみ。APIによる実装/詳細レビュー中心の割当は採用しない。
5. 既存の`CODEX_START_HERE.ja.md`：旧Phase番号・開始指示であり、今回の**着手指示は同梱02**を優先。

原本を消去・上書きしない。移行時は履歴と参照リンクを残す。既存実装が設計と異なる場合は実コードを調べて差分を報告する。

## 直近の唯一の最重要成果

**ローカルPC上の許可済み解析資料2点以上を、スマホで手動転送することなくMuseに渡せる経路を確認・実装し、その結果をNegi-TeamsがタスクIDで追跡する。**

Muse側が自動開始・Drive書き戻しに対応しなければ、それは別の未解決課題として扱う。最初から自動開始・レビューまで全部を必須にして開発を停止させない。

## Codexへの渡し方

既存Ebi-Teamのcheckout / forkをVS Codeで開き、本パッケージを`docs/negi-teams-v3/`等へ配置して、`02_CODEX_IMPLEMENTATION_DIRECTIVE.ja.md`をCopilot AgentまたはCodexへ渡す。作業範囲・禁則・確認点・受入条件をそこに記載した。

## 重要な確認事項

- Museスマホアプリの**当該アカウント**で、Google Driveまたはカスタムコネクターを使えるかは未確認。
- Muse Connector Platformの**一般公開申請**と、個人アカウントでのプライベート接続の可否は別問題。公開審査が要る構成をMVPの必須条件にしない。
- DotsのMCP接続、イベント購読、ローカル操作にはアカウントごとの権限・承認がある。自律レビューの完了を保証しない。
- Codexは**ChatGPTプランで認証したローカル経路**を使用し、OpenAI APIキー使用に無断切替しない。
- 既存の原本データ・資格情報・保護ブランチ・ゲーム運営環境を壊さない。

公式参照：
- OpenAI Codex認証：https://learn.chatgpt.com/docs/auth
- Codex App Server：https://learn.chatgpt.com/docs/app-server
- OpenAI MCP Events：https://developers.openai.com/plugins/build/mcp-events
- Meta Muse日本提供：https://about.fb.com/ja/news/2026/10/muse-personal-ai-agent-launches-in-japan/
- Meta Muse Connector Guidelines：https://platform.muse.ai/docs

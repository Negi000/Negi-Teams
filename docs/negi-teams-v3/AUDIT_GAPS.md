# Negi-Teams v3.0 現物監査

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

対象は `E:/Negi-Teams/ebi-team` の `negi-teams-foundation`、基準 `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`。未コミット変更と別worktreeが存在する。Windows 11 HomeとNode 24.22.1を確認した。WSLの登録はあるが、今回の実装はWindowsネイティブで検証する。認証値、Vault本文、私用の会話ログは監査対象外とした。

| 項目 | 既存から流用できるもの | 不足・未確認と優先対応 |
| --- | --- | --- |
| Task3成果の資料化（2026-11-08反映） | 署名済みレビュー読取と既存File Bridgeを接続。成果の選択→出典確認→Local/Mock保存、コードのbyte/SHA保持、再保存時の重複防止をPC/スマホ幅で確認。実README成果の確認画面も成功 | 型検査・65件・独立監査が通過し実用Coreへ反映済み。実Taskの保存確認、実Drive/Muse往復、物理スマホ・常用条件は未完。 [操作と検証範囲](../ops/task3-file-bridge.md) |
| Task3成果からの資料化（2026-11-08監査） | 既存の署名済みレビュー読取 `readTask3ReviewEvidence`、File Bridgeのbyte/hash検査・Local/Mock保存・冪等性を流用可能 | Task3画面のリンクは同じIDの資料閲覧だけで、成果をコピーせずに資料化する経路がなかった。選択した照合済みテキスト成果を出典付きの固定snapshotへ変換し、PC/スマホで確認後にLocal/Mock保存する。実Drive送信は別承認のまま。Google画面取得の自動承認拒否を回避しない |
| 実用CoreのFile Bridge起動（2026-11-08） | Local/Mock転送、許可資料の選択・hash確認・保存、PNGプレビュー、認証付き画面を流用した。非秘密の任意パス設定を追加し、Dの専用フォルダで通常起動・2資料の準備/再保存・再起動後の一致を確認 | 起動設定から指定できなかった不足を解消。型検査と関連52件、PC/gatewayのスマホ幅が成功。Drive認証/外部送信/Muse取得は未確認。 [現行の操作と証拠](../ops/core-file-bridge-profile.md) |
| 実行とタスク | TypeScriptサーバー、既存PTY、Task3の準備・承認・登録、共有Scheduler、Windowsの停止・照合、JSONLと署名付きSQLite索引 | Coreを単一Schedulerとして維持する。File Bridgeは既存のタスクIDを参照する資料台帳として追加する |
| スマホ | 既存Web画面、ログインCookie、タスク計画・差分・停止・承認の画面、`docs/mobile-setup.md` | まず資料と転送状態を既存サーバーの読み取り画面に追加する。スマホ実機、自宅PCの死活、外出先の認証付きアクセスは別途検証する |
| Codex | 既存 `codexSubscription` とApp Server、ChatGPTサブスクでの接続・試験記録 | 保存済み認証を流用する。今回のFile Bridge試験はモデル呼び出しを伴わない |
| Telemetry・取り込み | `usageStore`、`usageHistory`、`usage-report.mjs`、`historical_codex.py`、実行台帳 | Codex履歴・使用量の部分取り込みは存在する。旧Phase 0/1の全ソース統合は今回未確認。File Bridgeは保存済み資料と検証結果の事実を優先する |
| Drive / Muse | 調査した `src` と `scripts` で稼働中のDrive転送を確認できなかった | LocalとMock Driveで許可リスト、パッケージ、ハッシュ、復旧を実装する。実Drive/Museの接続、共有権限、読み書きは未確認 |
| Dots / MCP | MCP定義・内部制御と既存Review証拠 | Dotsの権限、実ファイル参照、イベント購読・返却は未確認。Owner承認と既存実行権限の境界を維持する |
| Jev / Decisions | 旧設計の型付き判定と運用上の判定境界 | Decisionsへの切替はまずShadow。費用、実行許可、検証合否は既存Coreの証拠で決める |

マスタープラン原本の流用、SSoT、Telemetry、監査、安全性を引き継ぐ。役割、優先順位、Muse連携の競合は[正式なv3改訂](01_MASTER_AMENDMENT_v3.ja.md)を優先する。v2.1の独立原本は確認できた設計ディレクトリに見つからなかったため、v2.1との差分は添付改訂の記述を根拠とし、原本単位の突合を未確認として残す。

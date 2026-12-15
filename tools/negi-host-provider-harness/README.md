# Negi専用provider harness候補

現在は **candidate-not-adopted / registered:false / executionEnabled:false**。v5の26-file候補でLinux型検査、Windows build、16 native fixture processの自然終了と10件の起動拒否を確認した。別のWindows Job検証3経路では署名付き終了記録・activeProcesses:0・元PID/start identityのdeadを確認した。検証binary SHA256はmanifestに記録している。既存のnative起動停止ガードは保持する。Codex代替の全R1〜R7/S01〜S12は継続する。

公式Codexの固定commitへ26ファイルのpatchを適用し、別名の`negi-host-app-server.exe`を作る。インストール済みCodexを変更しない。モデル名と推論強度はここへ固定せず、将来のhost登録・Taskの設定で選ぶ。

専用入口はruntime/config/authの前に変更不能なprocess policyを設定する。user/project config、MCP、plugin更新・capability、hooks/notify、host skills、memory、web/hosted/builtin tools、環境変数や保存設定によるexec環境を排除する。managed requirementsは保持し、矛盾する機能・権限・MCP・provider・承認設定を拒否する。全設定の構築と再構築、runtime feature変更後、thread/turn、raw/typed RPC、最終tool registryに制限を適用する。

`--tools`はhost登録が渡す一意の`negi_*`名のJSON配列。既定namespaceのdynamic brokerだけがその完全一致名で登録できる。起動前に実`ToolRegistry`/`DynamicToolHandler`で登録の成功とtrusted/builtin/未登録/別namespaceの拒否を確認する。空配列はmetadata専用で、thread start/resume/inject、turn start/interrupt、ページ化turn/items一覧をRPC境界で拒否する。`thread/read includeTurns:true`も拒否し、既存paged履歴の完全照合は未対応として保留する。probeの成功はモデルによるtool選択やbroker応答の成功を意味しない。

認証は通常ChatGPT OAuth/ChatGPT host tokenだけを読み取り対象とする。APIキー、PAT、headers、agent/workload identityの初期化とfallbackを排除し、OAuth client/refresh endpointの環境変数による変更を拒む。metadataではcached authだけを読み、更新・reload・401 recovery・保存を止める。共有SQLite/log DBの起動、backfill/corruption recovery、installation_id保存、cloud/model cacheの更新も止める。cached認証は既知の個人/Team系9プランだけを許可し、管理系・未知・欠落したプランを起動前に拒否する。Desktop名を含む専用hostでは共有Windows登録を呼ばず、metadataではanalytics disabled clientを使いOTEL provider/計測/reloaderを作らない。現時点で実アカウントはこの候補へ渡していない。設定や認証のファイルをbuild用コンテナへ渡さない。

`Cargo.lock`は公式lockの第三者1,312件を変更せず、リリースtagに合わせた内部161件のversionだけを修正したもの。`check-lock.py`でパッケージ内容と依存参照が同じことを確認する。最初の全面lock生成は採用せず、Rustと依存の更新へすり替えない。

## Build（旧入口は停止済み）

`build-windows.ps1` は容量上限のない旧builderだったため、2026-10-22に停止した。
引数の有無にかかわらず、clone・フォルダー作成・Docker起動の前に
`NEGI_LEGACY_UNBOUNDED_BUILD_DISABLED` で終了する。既存buildやvolumeを削除しない。

新しいネイティブ候補は[residentソースパッケージ](../negi-resident-execution-source/README.md)
の固定ソース・パッチを使う。大きなソース・成果物はDドライブ、Docker保存先は
`D:\DockerData\wsl` とする。再ビルド時は `D:\NegiTeamsBuild` 内のレビュー済み
packetと `docker-build-budget-v45-20261016/RUN-POLICY.json` を確認し、同packetの
`guarded-build-entrypoint.py` 経由で実行する。旧harnessを新residentへ自動で置き換えない。

現行手順は同時build 1件、既存の書込みcache 1個・共有cacheは読取専用、新しい版別volume禁止、
source読取専用・networkなし、CPU 2・メモリ8 GiB、書込みcache 16 GiB・既知cache計32 GiB、
D空き開始時40 GiB・実行中20 GiBを監視する。これは定期観測による停止条件であり、
ファイルシステムの即時quotaではない。失敗や観測timeoutを理由に旧builderへ戻さない。

旧builderのソース・新規clone検証・過去の実行証拠はD上の検証記録に保存している。
過去にbuildできた事実は、現在の入口の再利用許可や通常runtimeの採用を意味しない。

## Offline native検証

`native-protocol-check.py --binary <新しいexe> --output <検証フォルダー>`は新しいfixture homeだけを作る。偽API/PAT/identity、MCP/notify trap、ローカルexec/auth endpoint listenerで、起動・RPC拒否・metadata-only・環境/認証経路の抑止・自然終了を確認する。実アカウント、実モデル、既存の未確定turnを使わない。結果はfixture証拠で、Windows Job containment・broker response correlation・実利用者受入の証拠ではない。

`node --import tsx tools/negi-host-provider-harness/native-job-check.ts --binary <manifestと一致するexe> --output <新規フォルダー>`は既存Job監督処理でmetadata EOF・metadata停止・active候補停止を確認する。全経路はfake home/無モデルturn。停止後に署名付きdurable receiptを再読し、元PID/start tokenを照合する。外部brokerや実model turnの終了はこの試験の対象外。

`metadata-layer-fixture.rs`は同じv5ライブラリへ偽system configのパスだけを注入する別の試験入口。production入口にこのオプションはない。`native-telemetry-check.py`で既定・明示有効HTTP OTLP・gRPC OTLPの3条件を確認し、2回のconfig再読込と終了までlocal OTLP接続0・全fixtureファイル不変を確認した。専用試験exeのhashはproduction exeと別に記録する。canonical外部analytics宛先とprovisioning service IPC/共有記録は動的監視しておらず、disabled constructor/登録skipはsource監査の証拠である。

`compile-telemetry-fixture.sh`は今回の隔離cache `/cache/source-check` とpacketの `/out/changed-source.sha256` を使った検証手順の記録。全26入力hashを照合して別のtest binaryだけを作る。通常の新規package buildへそのまま適用するscriptではない。新規buildのJob検証には `--build-record <そのbuild-record.json>` を追加し、manifestと一致するpatch/lock/commitおよび新exeのhashを照合する。

本採用前には、exact binary hash/descriptorの登録、実turnのJob終了証拠、通常account identity、実モデルの許可tool call ID/応答の相関と未登録tool拒否、managed衝突・reload、署名付き設定/履歴復旧を確認する。元R2未確定依頼には当初のcontainment証拠がなく、この新候補の証拠を過去へ付与しない。今回のsource候補だけでschedulerを解放・旧依頼を再送しない。

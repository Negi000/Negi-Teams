# 共有事実とAIごとの私的記憶

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-19 JST。試用プロジェクト `sample-project` の既存Obsidian Vaultに共有事実の置き場を追加した。

| 用途 | 保存先 | 使い方 |
| --- | --- | --- |
| 共有事実 | `D:/NegiTeamsData/vaults/sample-project/SharedMemory` | 既存VaultをObsidianで開いて `SharedMemory` を見る。初回の1件はスマホで確認した作業復帰の記録。 |
| AIごとの私的記憶 | `D:/NegiTeamsData/private-ai-memory/sample-project` | Codex、ゲコ太（Dots）、モカ（Muse）、将来のOpenClawに個別の空ノートを用意した。閲覧する際は、必要なAIのフォルダをObsidianで別のVaultとして開ける。 |

共有事実は出典・ID・版・更新日・確認状態を持つ。検証時点の事実と後日の状態を区別し、訂正時は出典と日付を更新して版を上げる。出典が食い違う場合はそれぞれの観測を明記し、結論を保留する。同じIDのノートが2つある場合は検索を止める。共有フォルダの状態 `active` はこのローカル検索での公開範囲を表す。

```powershell
python -B -X utf8 E:/Negi-Teams/ebi-team/scripts/negi_shared_memory.py --vault D:/NegiTeamsData/vaults/sample-project --project sample-project --query スマホ実機
```

`--query` を省略すると共有事実を一覧にする。検索する範囲は `SharedMemory` 直下のみ。出力にはID・版・出典・ファイルのSHA-256を含む。共有対象として明示した同じプロジェクトの確認済みノートを手作業で選ぶ。スクリプトは本文の機密性を自動判定しない。既存のVault検証・検索・TaskのContext Packでは `SharedMemory` を参照せず、私的記憶はVaultの外に置いた。これは読み取り範囲の分離であり、同じWindowsアカウントで動くプロセスへのアクセス制御は別の作業となる。

既存Vaultの22件と新規4件のテストに合格した。合成ノートで共有検索とTask Packへの私的記憶の混入が0件であること、共有側に置かれた私的ノート・別プロジェクト・下書き・出典なし・重複ID・ハードリンクを拒否することを確認した。実Vaultでも共有検索で新規ノート1件が見つかり、既存ノート3件を通常の検証に通し、既存Task向けPackから新しい記憶フォルダが除外されることを確認した。元の3ノート、Vault初期化記録、Coreのruntime設定のSHA-256は前後一致した。Obsidian用のUTF-8 MarkdownとYAMLを検証し、Obsidianアプリの起動は行っていない。

## GBrainの適合調査

**共有事実の索引候補として適合。採用は保留。** 公式資料では既存Markdownフォルダを索引化でき、埋め込みなしのローカルキーワード検索とMCPを利用できる。Negi-TeamsではObsidianのMarkdownを正本に保ち、将来試す場合も `SharedMemory` の確認済みノートだけを対象とする。 [GBrain公式README](https://github.com/garrytan/gbrain/blob/master/README.md#how-to-get-data-in) · [公式の取り込み手順](https://github.com/garrytan/gbrain/blob/master/INSTALL_FOR_AGENTS.md#step-4-import-and-index)

公式資料ではソース設定そのものは、ファイルやDB資格情報を共有するAI間のアクセス分離にはならない。また、有効にした埋め込み・再順位付け・合成のプロバイダーへテキストを渡す場合がある。私的記憶は将来も共有索引の対象外とする。採用判断では、日本語の検索品質、出典と版の保持、共有索引への私的ノートの混入が0件であること、外部送信のないキーワード検索を合成データで確認する。 [GBrain公式の記憶と共有の境界](https://github.com/garrytan/gbrain/blob/master/docs/guides/memory-boundaries.md#sharing-and-backup-limits) · [検索と外部プロバイダー](https://github.com/garrytan/gbrain/blob/master/README.md#two-ways-to-query-your-brain)

調査は公開資料の確認まで。GBrainの導入・索引化・MCP設定・外部送信は0件。通常Coreへの反映、自動継続、Task実行・成果の受入や反映、Pi操作も0件。

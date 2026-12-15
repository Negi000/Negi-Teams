# Muse実読取とNegi-Teamsへの回答取り込み

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-14 JST。利用者が指定した一巡を実施。自動継続は停止を維持し、実スマホ試験・Core起動/再起動・新しい継続ジョブには進んでいない。

**同日の追加依頼による追記**：以下は最初の一巡時点の記録。その後、別途指示された[Core復旧と画面再表示](core-muse-display-20261114.md)も成功した。下記の「通常Core画面での再表示は未確認」は、この追加作業で解消済み。保存済み原回答は変更していない。

## 結果と範囲

**Museの実Drive読取、回答の元Taskへの保存、保存後のCLI再読込は確認できた。通常Core画面での再表示は未確認。**

| 確認対象 | 結果 |
| --- | --- |
| Museアカウント | 本人が普段のアカウントでWeb版へログイン。新規登録なし |
| 実行範囲 | 専用サイドチャットへ、転送済み合成資料だけを読む依頼1回 |
| instructions.md | 資料内の検証値を返し、ローカル照合が `matched`（M-03） |
| inputs/sample.json | 資料内のprobe_idを返し、ローカル照合が `matched`（M-04） |
| Museの実操作 | アクティビティでinstructionsの実ファイルID取得と、JSONの同一IDに対する `alt=media` 取得成功を確認 |
| 回答の取り込み | 既存 `FileBridgeMuseResults.importFile` で元のTask/manifestへ1件保存 |
| 保存後の確認 | 新しい `FileBridgeMuseResults` インスタンスで1件を読込。原回答・manifest SHA保持、照合2件ともmatched、needsCheck=false |
| 通常Core画面 | 準備時の `http://127.0.0.1:8787/file-bridge?task=MUSE-PROBE-001` は未応答。画面再表示・実スマホは未確認 |

Museへの依頼文には2つの検証値を入れず、Driveの資料に置いた値を報告させた。資料本体の再アップロードや公開共有はしていない。実取得と一致を組み合わせた確認であり、モデルの自己申告だけで合格にしていない。

## 資料・回答の対応

- Task：`MUSE-PROBE-001`
- manifest SHA-256：`394de15f4ccb5ffe8c9ba9701c3b6f1e500dd731d9e7999d7cfd7036f84890b5`
- instructionsのDrive ID：`非公開`
- JSONのDrive ID：`非公開`
- Negi-Teams result ID：`8d1c4957a0ba253d3d0d626974986057c8cf9bb38062192cb5838fe358216824`
- 回答SHA-256：`df916f33e90606f6495e57033ada02d70999f8373cdcd550d7810e80c2bbb350`
- 保存先：通常起動設定の `fileBridgeRoot` と同じ `D:/NegiTeamsData/FileBridge`。

回答は認証済みMuse画面のJSON本文をそのままコピーしてローカルファイルに保存し、既存CLIの取り込み関数を使用した。内容をこちらで埋め直していない。取り込みの `origin: local-file-import` と `producer_verified:false` を維持し、Museの暗号学的な作成者認証やDriveからの回答回収として扱わない。

## 未確認・失敗記録

Museのアクティビティには、ファイル一覧取得の一部エラーもあった。一方、指定IDによるJSON取得はexit 0で、instructionsとJSON双方の取得履歴・値の一致を確認した。「Museの全操作が成功した」とはしていない。Museから返ったJSONは `unresolved_questions:[]` だが、この観測上の制限を本報告に別途残し、原回答は変更していない。

Museが `outputs/muse/report.json` を同じDriveファイルIDで更新する方式、無人の依頼開始、PC側CoreのHTTP画面、物理スマホ・外出先操作は今回の確認に含めない。現在の実データ保存と再読込を、これらの受入へ換算しない。

## 証拠

- Museへ渡した既存形式の依頼文
- Museから受け取った原回答JSON
- Muse画面の取得履歴と回答
- 取り込み・再読込の検証結果

Museの回答とJSON取得履歴

取り込み検証はexit 0。アプリケーションソース変更、依存導入、ビルド、Docker追加は0件。資料・原回答・証跡はDに保持。最小実用化計画3の実読取とCLI経路は確認済みだが、通常Coreの画面再表示条件は未完として残す。

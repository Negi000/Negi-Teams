# 選んだ計画履歴の詳細読取を全受付の照合と並行する

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。現行Coreの署名付き大規模fixtureを読み、受付履歴のoverviewが約4秒かかることを再確認した。全受付の読み取り後に対象の会話・実行証拠を読む順序を変更し、明示的に選択したrequestの詳細を早く読み始める。既存の署名、全履歴、元のバイト列、終了時の照合を維持して実用Coreへ反映した。

## 読取の条件

- 先行読取は登録済みprojectと明示requestがある場合だけ行う。署名付きreceiptを読み、そのprojectが一致した場合だけ詳細を読む。
- この先行読取は全履歴への所属を確定しない。元envelopeのSHA-256を全inventoryに照合し、freshに読んだintentとも完全一致させる。
- 全receiptの `confirmUnchanged()` と現在configurationのhashを確認してから、依頼・応答・計画案を表示する。
- inventory失敗時も先行readerをdrainする。詳細のMaster/Runtime監査の終了待ちも従来どおり維持する。
- 先行読取が使えない場合は全inventoryから読む。projectの直近を開く経路や一覧は従来の読み取りを使う。

別requestへ持ち越すcache、provider起動、dispatch、Owner受入・反映の権限は追加していない。

## 検証と測定範囲

server型検査と関連36件が成功し、失敗・skipは0。次のコマンドで、通常HTTP、モデル選択、PNG、保存済み受付の復旧、部分保存・改変の拒否、終了待ちを確認した。

```text
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json
node --import tsx --test --test-reporter=tap --test-concurrency=1 test/task3PlanningRequests.test.ts test/task3PlanningService.test.ts test/task3PlanningRecordedTurn.test.ts
```

新しい試験は、意味が同じで署名も有効なreceiptでもenvelopeのバイト列が変われば先行結果を拒否すること、詳細とinventoryが並行すること、closing前には応答しないこと、inventory失敗後も詳細readerの終了を待つことを確認する。独立した読取監査でもP1/P2の確定指摘なし。監査で挙がった別projectの観点は、独立した合成configurationを使うcall-counter probeで、status reader呼出し0件を確認した。

性能比較では既存の1,000実行グループ・10,000イベント・1,000計画受付を再利用した。完全に検証したTask3は1件で、他は合成ジョブ。現在の配布コードと候補の2クラスを、同じ認証付きoverview HTMLハンドラーで交互に各20回実行し、各側の最初の1回を除いた。

| 選択した受付の履歴HTML | 変更前 | 変更後 |
| --- | ---: | ---: |
| 中央値 | 3,844.085ms | 3,300.977ms |
| p95 | 4,084.976ms | 3,556.670ms |

中央値約14.1%、p95約12.9%短縮した。全応答のHTML SHA-256は `3ddad02027200cb2b6f0ec4083af58c758a84ea6d04bddbef716a99d3c9d530b` で一致し、保護fixtureの6ファイルも不変。provider・session生成は0件。 比較結果

この比較は配布用の2モジュールを使う局所測定で、Core全体を2版起動する比較や1,000件の実作業試験ではない。新規受付・Task詳細・通常起動は今回測っていない。履歴p95 2秒にも未達で、R1-4と常用受入16/28項目（57%）は変更しない。

## 実用Coreと既存状態

変更は `task3PlanningRequests.js` と `task3PlanningService.js` の2モジュール、2,182B増。現在のCoreは437ファイル・282,494,207B、manifest SHA-256は `47a13a837fe88a7c14d13eb62965b97981f6a3d2c0644bc0691ca87aeee49e4f`。

global操作のidleと所有プロセスを確認して終了し、通常ランチャーで再起動した。元の実受付のHTML SHA-256 `6db2c2f431b45252dd18e47eb8566170a6920ac8fb05b08b46ff966b400a4897` とAPIのSHA-256 `ef66a78c443466590b8f26850700cf80c480e4f75338f63fb2a0d208bea41aef` は一致した。設定v4/pending=false、ChatGPT ready/8モデル、認証/起動JSON/接続選択のhash3件、Native関連6件、同じreview hash/未受入、旧不合格2Task、File Bridgeの同じ2資料と `INPUTS_READY` を照合した。既存アカウント参照の再選択1件、新規モデル要求・Task3の受入/反映・外部送信は0件。Coreは通常の入口で稼働中。

通常再起動後の照合 · 集計・容量・全receipt

## 切戻しと残件

idleのCoreを終了し、反映前の退避 の旧2モジュール、manifest、runtime参照、承認receiptを戻す。元のmanifest `f4207ac893193c73606b4a8743cee8bfe117cd6884c978c8125180076b793b5e` をrelease検証して通常起動する。認証・起動JSON・Task・File Bridgeのデータを戻す操作は不要。今回、切戻し操作自体は行っていない。

性能全体、実モデルでの普段の一巡、Owner受入、実スマホ、Drive/Muse/Dots、2実repo・10完結Task・5作業日の受入は継続する。README成果の受入/反映とS03画像の実送信は承認待ちを維持する。

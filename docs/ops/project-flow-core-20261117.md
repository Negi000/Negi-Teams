# ② 作業導線：通常CoreへのUI反映

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-17 JST。利用者の明示依頼により、[ローカル検証済みの②](project-flow-local-20261117.md)のUI変更だけを通常Coreへ反映した。Task成果の受入・反映とは別のアプリUI配布である。

## 利用入口と表示確認

https://mobile.example.invalid:8792/

既存のTailscale・HTTPS・アクセストークン・公開範囲を維持した。内蔵ブラウザで既存キーを使い、実際のHTTPS入口から以下を確認した。依頼フォームの送信やTaskの操作は行っていない。

- プロジェクトの「依頼 → 計画 → 承認 → 実行・ログ → 成果」は1組。現在の段階は「成果」、Task状態は「確認待ち」。
- 「依頼」から同じプロジェクトに固定された既存の計画受付を開き、保存した計画案へ移動。
- 同じTaskの実行計画、承認済みポリシー、ログの6件の署名付き工程記録、成果の固定検証2件合格・README変更項目を表示。
- プロジェクトへ戻るリンクが同じプロジェクトへ戻ることを確認。
- PC 1280×900、スマホ相当390×844・320×720で確認。390pxのclient/scroll幅は375/375px、320pxでは305/305pxで横はみ出しなし。5項目のタップ領域は高さ60px以上。ブラウザerror/warnは0件。

2026-11-18 JSTに、利用者から実スマホでも②の画面と導線を確認できたとの報告を受領した。この確認は画面と導線に対するもので、Taskはレビュー待ちのまま。

## 配布と保持した状態

既存の `task3ProjectSpace.js`、`task3PlanningPage.js`、`task3PlanPage.js` と新しい `task3ProjectFlow.js` の4モジュールだけを変更した。増加は10,956B。HTTPハンドラ、Task処理、認証、mobile gateway、Native、SDK、依存には変更を加えていない。

入力hashは前回44テスト・型検査が合格した候補と一致したため結果を再利用した。配布した4ファイルのJS構文検査と、配布前後のmanifest全体検証に合格した。新しいmanifest SHA-256は `cefdbfcc11a497fa5250e5f2b118ac58a52829b1916902d7b6f2f13fc804fb42`、検証済み441ファイル。

Coreがレビュー待ち・操作なしであること、元launcherのPID・開始時刻を確認してから正常終了し、4モジュールとmanifest/runtime pointerを更新、既存launcherでCoreだけを再起動した。gatewayは再起動していない。新しいCoreの所有記録は `D:/NegiTeamsData/Mobile/project-flow-core-owner.json`。

Task `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa` は前後とも `review`。設定SHA-256は `f3eb4be7544351781154d25aa10d42e70e02cdcf61601b5f5f567c10e534ecf1`、固定検証2件合格、実行イベントは前後一致した。Core認証・起動設定、元repoとTask checkoutのREADME、gateway設定・資格情報・証明書と鍵のhashも不変。

自動継続の再開、追加Task作成/実行、Task成果の受入/反映、Pi操作は0件。Coreとgatewayは表示用に稼働保持し、この作業はここで終了する。

## 証跡と切戻し

- 前後照合・配布検証
- PC画面・スマホ画面
- 旧3モジュール・manifest・pointer

切戻す場合は新しい所有記録でCoreだけを確認して正常終了し、上記の旧版とmanifest/pointerを復元する。新規helperは配置済みhashを確認して取り除き、元manifestを完全検証して再起動する。Task・認証・Vault・gatewayは戻さない。今回の正常配布後の切戻しは未実施。

初回ログイン後、プロジェクトの読取り中にブラウザ観測が時間切れになったが、再送せずURLと画面で正常な遷移を確認した。Task読取り直後の待機も観測側の上限に達したため、再要求せず表示状態を読み取って正常描画を確認した。既知のプロジェクト読取り時間の改善は今回行っていない。

容量管理は既存Dのpolicyと共通coordinator、各工程8MiB＋余裕を使用した。stage・旧版保存・表示検証の出力は計1,065,680割当Bで、全てmetadata計測complete。保持整理はdry-runのみ。既存データの削除、source/SDK/cache treeの複製、Docker追加は0件。この計測はCore/Task/Vault/認証/履歴を含むD全体の容量ではない。

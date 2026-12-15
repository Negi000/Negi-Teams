# 実用Coreの実サブスクTaskと残作業

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

現行のD/E反映経路は [Git別ドライブの反映対応](task3-git-volume-application.md) を参照。Nativeの配置制限を修正して実用Coreへ反映し、人の受入後に実反映を行う準備まで確認した。以下の同一volume制限の記述は修正前の証拠として保持する。

2026-11-08。既存ChatGPTアカウントの利用枠で、Negi-Teams自身を対象にした新規Task `example-id-15` が、計画・Native実装・固定検証を経てレビュー待ちになった。固定検証2件は合格。README.mdの末尾へ、この開発機の起動手順16行を追加した。既存本文は保持し、キーの値は扱っていない。成果の受入・反映は未実施であり、完結Taskにはまだ数えない。

## 今すぐ確認できる成果

- 実用CoreのTask画面
- worker内の変更: `D:/NegiTeamsData/setup/worktrees3/task-example-id-15/README.md`
- 追加内容: `powershell.exe -NoProfile -File D:/NegiTeamsData/start-core.ps1`、入口 `http://127.0.0.1:8787/setup`、既存キーの保管先、既存アカウントを維持すること、通常起動にDockerや依存の再導入が不要なこと。この開発機に限る手順であることも明記した。
- 反映先候補: 登録済みの隔離作業ツリー `D:/NegiTeamsData/projects/sample-project`。元の `E:/Negi-Teams/ebi-team` は今回のTaskの反映先ではない。

保存済みのTask権限は `humanReview: required`。画面で固定検証と変更前後を確認し、Ownerが受入を判断する。受入後の反映も、元のbase・差分hash・反映先を再照合する別操作である。開発者側の合成試験や画面試験をOwnerの受入として記録しない。

## 今回解消した実行上の障害

新しいTaskだけ、承認baseに必要なGit管理領域を作業先の内側へ置く。元の共有Git管理領域のRead許可を広げず、Nativeから裸の `git --version`、status、rev-parse、diffが成功し、READMEの編集まで進んだ。旧2件の不合格Taskは再実行せず、履歴を保持した。 [方式・27件の回帰・Native試験](task3-self-contained-checkout.md)

追加で、従来の保存previewが1ファイル16KBまでのため、約45KBのREADMEは固定検証が合格でも表示できず受入不可になることが判明した。保存済みのartifact・review hash・固定検証を上書きせず、元のdeltaのGit blob OIDと結果SHA-256に照合して本文を再構成する。UIと独立レビューadapterで同じ処理を使い、受入時は別途再照合する。作業先が失われたり変化した場合も元の履歴は読めるが、欠けた本文の受入は保留する。後続依頼の作成には本文再構成を要求しない。

新しい再構成は片側75,000B、本文合計150,000B、preview JSON200,000B、実読取り最大8ファイルに制限する。NUL・不正UTF-8・上限超過は本文なしのまま受入不可。ゼロバイトのファイルも件数を消費する。これは大きな任意ファイルやバイナリを全面的にレビュー・受入できる機能ではない。

回帰で、従来の反映captureが成果と反映先の共通Git管理先の一致を要求し、新方式では受入後に反映準備ができないことも検出した。一般のcaptureはこの条件を維持する。Task3だけ、元の登録・claimから確認したrepository/checkout/run/config/binding/baseとdeltaのpath/SHAをcapture前後で照合する入口を追加した。ブラウザーからの許可フラグや、同じcommitを持つだけの別repoを許可する変更ではない。呼出し元の署名付き受入とcapture後の再検証も維持する。

実際の登録先はDのlinked worktreeで、Git管理領域はEにある。両ドライブの`dev`は異なり、既存のNative反映条件は作業先とGit管理先の同一volumeを要求する。この条件は今回緩和していない。Dだけの合成試験が通っても、この実プロジェクトへそのまま反映可能とは扱わない。次はGit管理領域もDに持つ登録元の準備方法を整え、既存project・承認・旧Taskを置き換えず、新しい作業経路を検証する必要がある。

## 確認率と残り

常用受入の確認率は **16/28項目（57%）、残り12項目**。これは実装時間の消化率ではない。今回の実Taskは固定検証まで合格したが、未受入・未反映であるため割合を増やしていない。 [集計元](../../src/shared/codexReplacementProgress.ts)

| 残り | 完了とする証拠 |
| --- | --- |
| R2-4 実成果の受入・反映 | 今回のREADMEを通常画面でOwnerが受入し、照合した反映先へ反映 |
| R1-4 性能 | 起動15秒、新規受付p95 1秒、一覧・詳細p95 2秒と履歴規模の合格 |
| R3-4 モデル設定 | 実モデル追加・切替と、過去Taskの元設定保持 |
| R4-2 普段の対話 | 会話・追加指示・画像・ファイル・文脈を実作業で一巡 |
| R5-3 実作業のtools | 必要なtools、並列、共有枠、結果不明時の保持 |
| R5-4 停止・権限 | 待機・再試行・実行中の停止、期限、権限境界を実機確認 |
| R6-3 画面・実スマホ | 全画面の刷新と、スマホ実機で確認・停止・差戻しを受入 |
| R6-4 運用・障害復旧 | S01〜S12、退避・復元・障害復旧の受入 |
| R7-1 実repo | 2つ以上の実リポジトリで利用 |
| R7-2 実Task | 10件以上を受入・反映まで完結 |
| R7-3 継続 | 5作業日以上の利用 |
| R7-4 最終受入 | 重大な常用障害を解消し、利用者が最終受入 |

v3の優先経路では、Drive Desktop OAuthの用意、非公開専用フォルダへの実転送、Museの取得・返却、実Dotsの独立レビュー、Decisionsの実運用比較が残る。既存の外部設定の安全確認による停止を迂回しない。外出先の接続先・証明書とスマホ実機の検証も残る。現時点では完全なCodex代替の常用合格とはしない。

## 実Taskの固定された証拠

- 計画request: `example-id-05`
- config SHA-256: `cdf5f9d09ab380ec0652ff861a12454af5c41ee99e806f34af9bad44ee69da30`
- review SHA-256: `619db048fcff8ebbaf1c6d8f1ae746376e3bd88e7be3db85e83072bc0e2ca97e`
- verification SHA-256: `8b98df3488b55af53c1bcd16023afa8e1888e990b89d876ffc85720a87e69ed0`
- base commit: `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`
- 実計画: `D:/NegiTeamsBuild/core-scale/g/actual-core-trial-plan/429126ae2f82ab190502d8771aa2498a5ae6f77a35492e42cc71b7795537fc12/payload/result.json`
- 実行・固定検証: `D:/NegiTeamsBuild/core-scale/g/actual-core-trial-execute/5dd6398d36690e4797e58d99c698bf83b2b8be92ccbb0baa705f2095435e1764/payload/result.json`

## ローカル修正の最終確認と反映

本文再構成2件、通常ホスト1件、capture関連19件の成功を、成功済み検証の再利用を含めて確認した。server型検査も成功。通常ホストの約575秒の合成試験では、元artifactの不変、独立レビュー、作業先変更後の履歴と後続依頼、受入拒否、復元後の受入、反映先競合の拒否、Native反映・取消・公開記録の復旧まで確認した。実アカウントや追加モデル要求は使っていない。

失敗記録は3世代とも保持する。初回は独立adapterの検証をHTTP専用の同一journal assertの内側へ置いた試験側の誤り。2回目は新方式が旧common Git前提に拒否される実装上の不足。3回目は通常ホストとcapture18件が成功したが、偽capabilityを正しく拒否したエラー文の正規表現が違った。3回目のproduct source・成功ログhashを照合し、テストの正規表現1箇所だけ直した1件を再試験して成功。全件を最終世代で新たに再実行した記録ではない。独立監査では、本文のない履歴読取りと空ファイルの処理件数について見つかったP2を修正後、bridgeも含め未解決P1/P2なし。

- 統合した検証記録: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-checkout-preview-test/075a4947c0ca82b8ffde9713463ede91f649b1cc22af204c1c52ddb589b86aa4/payload/result.json`
- 正常ホストとcapture18件の元ログ: 同用途 `3dc4ab5f79e3e6debb5b3a72acb9278b7abee7e1b069aa4bb94ad84f36b09911/payload`
- stage: `generated/task3-checkout-preview-stage/f9d0217d932b829944509fa590c425e038ffd8be7664961d2a399999d2360c78/payload`
- 反映と旧2モジュール・manifest/runtime参照の退避: `generated/task3-checkout-preview-adopt/b1fcdbf586f3c508972f1e4387868af949f6153d4554bd0e7aaf120d7dc48e11/payload`
- 実Core再起動後: `generated/task3-checkout-preview-check/0fb2d95b9262c8ce3171f351febad10fad7f76630b45e68c9f8cc2149ff0895e/payload`

上の `generated` は同じ `D:/NegiTeamsBuild/task3-sampling-windows-20261105` 以下。初回の起動後照合はserverがlistenする前に接続して失敗したため、その記録を保持し、同じ通常起動のreadyを待って再確認した。別Coreやモデルを重ねて起動していない。

実用Coreは修正3モジュールを反映済みで、436ファイル・282,479,762B、今回5,712B増。manifest `13a9d1713b30100ad334f0bd672d2db5d5a03b95c39b7a37e4e92bd01215d231`。通常起動を保ち、既存ChatGPT接続・8モデル・設定version4・適用待ちなしを確認した。旧2件の不合格と元hashは一致。今回の実Taskは同じreview/verification hashのまま、変更前44,782B・変更後45,855B・元本文保持、受入可能な表示となった。acceptedAtはnullで、人の受入・反映はしていない。認証・起動JSON・既存selectionを保持し、Native/SDK/compiler/依存の再導入・コピー、Docker追加0件。

この修正の切戻しは、idle Coreを止めて上の退避から旧2モジュールとmanifest/runtime参照を照合して戻し、新しいpreviewモジュールだけを退避する。その版では大きな本文の受入・独立Git成果のcaptureは使えない。さらに古いschema /1だけのCoreへ新Task /2を読ませる切戻しは行わない。ユーザーTask・成果・署名記録を巻き戻さない。

実用CoreのPC1280×900・スマホ幅390×844で、レビュー画面・全文のDOM一致・起動案内・確認欄未チェック・受入ボタンの確認待ちを検証した。ページ全体の横はみ出し0、page/consoleエラー0、ブラウザーの書込み要求0。変更前後の本文はpre整形のため、長い行は枠内の横スクロールを使う。PC/スマホ幅の画像も目視し、実スマホの受入とは区別した。画面試験の前後で元のreview hash・未受入を保持した。

- 画面結果・4枚の画像: `D:/NegiTeamsBuild/core-scale/g/actual-core-trial-review/7ea266a1aa17d7d5659678cd90fc64db052ec006c64a043dc83b0713f1ee58e7/payload`
- 最終の容量・検証要約: `D:/NegiTeamsBuild/task3-checkout-preview-20261108/final-evidence.json`

試験の有限保持枠は、Core-scaleが同用途5世代・96MiB、Native側の既存poolが4世代・17GiB。Native側は試験の失敗証拠3件を保持してエラー文照合1件を再検証するため、最後に3→4だけ変更した。空き予約20GiBとbyte上限は維持し、policy旧版と理由を作業packetに残した。metadata計測はNative pool8,721,024割当B/626entries、Core pool44,211,104割当B/5,399entries、両方complete・割当不明/外部リンク0。retentionはdry-runのみ、削除・圧縮・移動0件。これは分類済みpoolだけの計測で、保護領域や利用中のCore・Native・ユーザーTaskを含むD全体の総量ではない。guardもOSハードクォータではない。

Coreは通常起動・既存ChatGPT接続を保持する。次はGit管理領域もDに置く登録元の準備方法を整え、既存project・承認・旧Taskを保持したまま、ドライブ制限のない実作業経路でレビュー・反映を確認する。人の受入・反映と常用合格は未完了。

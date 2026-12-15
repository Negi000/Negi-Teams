# スマホ専用入口と閲覧試験

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-14 JST。本人用入口を新設し、PCの内蔵ブラウザから同じHTTPS入口でTask・工程ログ・Muse回答を閲覧できた。**その後、本人からスマホでTask・ログ・Muse回答を一通り確認できたと回答を受領。従来導線の閲覧確認を完了し、別途依頼されたトップUI改善も反映した。新UIの実スマホ受入は未受領。** 自動継続は停止したまま。Taskの実行・停止・承認・成果受入・反映要求は0件。

## 実スマホで判明した導線の問題

本人のAndroid画像は「計画と実行」の一覧で、Task詳細ではない。「最近の計画受付」と「登録済みのプロジェクト」に同じプロジェクト名があり、Task・工程ログ・Muse回答への入口が明確でない。前の案内は一覧から詳細へ進む操作を省略していた。ネットワーク疎通やPCの表示成功を、スマホで使えるUIの合格へ換算しない。

現在の実画面とリンクを再確認した。上側の「最近の計画受付」→「Negi-Teams 実プロジェクト試用（隔離worktree）」→「独立新規試行：割当checkoutでREADMEにWindows Core起動節を追記の計画案を開く」で対象Task詳細へ進む。詳細の下部「工程ログと成果」→「記録を取得」は保存済みログのGETであり、Task実行ではない。後続の明示依頼で[トップ導線を改善](mobile-home-20261114.md)し、稼働Coreへ反映した。この確認でCoreの設定・実装・実行状態は変更していない。

## 適用済みの入口

本人から「URLは未設定」と回答を受けた後、Tailscaleと専用Ownerキー・HTTPS証明書の新設（端末名のCTログ記載を含む）を承認された。本人がPCとAndroidへ公式Tailscaleを導入し、同じ本人アカウントでログインした。CLIでもRunning、オンラインのAndroid 1台、別所有者のpeer 0台を確認した。

- URL：`https://mobile.example.invalid:8792/`
- Core：`127.0.0.1:8787`、専用HTTPS gateway：`127.0.0.1:8792`
- Tailscale Serve：8792のTCP転送のみ。Funnel、Core全体の公開、subnet route、exit node、他ユーザー招待、追加課金は設定していない。
- 設定・TLS鍵・CurrentUser DPAPI資格情報・起動手順：`D:/NegiTeamsData/Mobile/`。鍵の内容は記録しない。
- 専用スマホキー：同フォルダの `negi-mobile-login.txt`。Coreキーは渡さない。通常起動は `start-mobile.ps1`。OSの自動起動登録は行っていない。

PCの自動導入コマンドは自動承認審査に `blocked by policy` で拒否された。自動導入を別経路で再試行せず、本人の手動導入で完了した。専用ログイン案内のTaildrop転送は対象が同じ所有者のAndroidであることを再確認して1回試したが `502 Bad Gateway`。受信は確認できず再送していない。本人にはPCの専用ファイルを案内した。

## Task閲覧を止めていた原因と修正

署名済み設定v4が指す古いCodex実行ファイルがアプリ更新後に消失していた。保存済み履歴を読む起動処理にもそのファイルの存在を要求するため、Task画面と計画APIが保留／503になっていた。配布済みモジュールの設定照合でも旧パスのENOENTを再現した。別のCLIを旧パスへコピー・リンクせず、署名済み履歴も直接編集していない。

明示した履歴用起動でのみCodex実行ファイルのENOENTを扱い、他の署名・ディレクトリ・検証プログラムの検査は維持する。その状態では既存の実行スケジューラを起動時から保留し、Task3は接続なしの読取専用hostを使い、固定エージェント、新規Task、計画送信、成果操作を開始させない。履歴の初期化が終わった後の書込ゲートも閉じる。CLIの接続設定を修理して実行を再開することは今回の範囲外。

ソース4モジュールと2テストを変更。既存の多数のdirty変更を一括配布せず、稼働配布の4モジュールへ該当差分だけを反映した。元モジュール・manifest・runtime参照を退避した。親PIDと開始時刻が一致する所有CoreのコンソールへSIGINTを送信し、終了ログと接続拒否を確認してから通常launcherで再起動。Core配布は1,032B増、manifestは `c5e1200167361331813a1a4ec35ac45d1fe57b3a9d704ac2d656495b06640cb5`。

## 検証と限界

- サーバー型検査：成功。
- 回帰テスト58項目：初回55成功・3失敗。3件はいずれも試験保存先のWindows長パス制限でGit worktree作成に失敗した。失敗receiptを保持し、短いDの合成試験先でその3件だけ再実行して成功。新しい欠落CLI／実行スケジュール保留の試験も成功した。
- 当初の一般preflight：`core_planning_unavailable / 503`。原記録を保持。
- 反映後の同じ一般preflight：`TASK_UI_LOCAL_VERIFIED`。
- HTTPS：証明書検証を有効にしたまま成功。未認証302、専用Ownerログイン200。
- `/control/spawn` と `/ws`：404。
- Task一覧・実Taskのdetail：200。既存Task `example-id-15` は登録済み・レビュー段階。画面で固定検証合格、保存済み記録の表示、工程ログの元の要求・起動・結果・完了を確認した。今回新しく実行した結果ではない。
- File Bridge `MUSE-PROBE-001`：保存済みMuse回答を展開し、所見・根拠とM-03/M-04一致を確認。`ファイル取り込み・出所未確認` の表示を保持。
- 物理スマホ、Wi-Fi OFF、携帯回線：未確認。PCからの成功を実機合格へ換算しない。

PC用URL・ログインキーの新設承認やPC/スマホのTailscaleログインは完了済み。残る本人操作は、Wi-FiをOFF・Tailscaleを接続したスマホから上記URLへログインし、Task／「記録を取得」／File Bridgeの保存済みMuse回答を閲覧して結果を返すこと。実行・承認・保存操作は不要。

## 証拠と戻し方

- 反映後のHTTPSとroute検証
- Taskの保存済みdetail
- 工程ログ画面／Muse回答画面
- 旧CLIの診断
- 初回回帰失敗receipt：`D:/NegiTeamsBuild/task3-sampling-windows-20261105/receipts/mobile-runtime-history-f847a39e9853036fd2107346a6c91f6023dff745c8faa72e33c965d5f6649e4d.json`
- 追加3件とstage：同receiptsの `mobile-runtime-history-c67324b3d2f4428c48f1d60169f46ffc9e97283ee35eecc1b15e564d884c565e.json`
- 配布反映と退避先

新設入口だけの停止は `tailscale serve --tcp=8792 off`。gateway停止は記録した所有launcherの正常終了を使い、Core本体・認証・Task・Muse回答を削除しない。Core差分の切戻しは所有Coreを正常終了し、上記adoptionの `previous` にある4モジュール・core-release.json・runtime.jsonを復元して元manifestを検証後、通常launcherで起動する。切戻し操作そのものは未実施。

生成物は既存Dのpolicy・共通coordinator・保持枠のもとで計測し、依存・Native・SDK・compiler・source treeの追加コピーやDocker追加は0件。失敗slotも保持し、削除・圧縮は行っていない。

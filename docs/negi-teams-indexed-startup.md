# 登録した保存先から通常起動する

## 統括準備の詳細診断と観測の境界

固定phaseとしてidle/storage互換照合、初回resident読取、client initialize/catalog、provider前のfresh resident、初回会話取引/resume、resume後のfresh residentと終了storage照合を記録する。診断は要求設定や保存会話のsettings hashへ含めない。既定無効と、元の順序・一回実行・情報非公開を維持する。

indexed startup/residentのローカル読取は、既存native guard内の一観測として開始/終了のfresh auditで囲む。二つの署名済みraw snapshot、idle scheduler/turnと必要なresident scanを照合してから返す。次の観測、provider I/O、admission、durable writeの後は新たに照合する。writerの段階保存、途中保存の保持、結果不明時の非再送を省略しない。観測時間の比較は[実ログと限界](negi-teams-implementation-status.md#2026-10-12-起動の重複監査を削減し初回再起動を実測)を参照する。

初回会話の各stageは同じnative guard内のfresh clean headを使う。standaloneの重複照合だけを減らし、native intentのowner/process/署名付きstage/runtime baseline/artifact/transition/head CAS、acquisition/release、dispatch前/応答後と書込後の監査を維持する。別guardやprovider I/O後は新たに照合する。import後の初回HTTP待受28.794秒/受付可能156.362秒、再起動27.150秒/82.050秒。統括準備は初回124.038秒/再起動51.799秒。 初回会話取引 `master-thread-start` は前回59.197秒→今回78.916秒。 各1回のsource/trace有効/実Windows/合成providerの観測で、OS/filesystem cache・host負荷を固定していない。HTTP待受前と再起動のresumeは本変更の主範囲外であり、全時間差を変更の効果と断定しない。今回の初回/再起動と会話取引は前回より長く、速度改善は証明できていない。起動15秒は未達、p95は未測定。built server起動、実provider・通常修正/復元一巡は未確認。 [実ログと境界](negi-teams-implementation-status.md#2026-10-12-会話開始の段階保存で重複native照合を削減)を参照する。

2026-10-12。Phase 0–8、NT-001–073の範囲を維持する。初回設定と保存状態のMaterial 3画面を、通常の統括チャット・Task受付へ接続する。

## 起動の待ち時間を診断する

管理者が起動環境に `NEGI_STARTUP_TRACE=1` を指定すると、stderrへ `negi-startup-trace/1` のJSON行を出す。未指定/その他の値では出力しない。HTTPやモデルtoolから有効化する入口はない。値・path・token・会話・model/account・例外本文は出さず、固定されたphase、開始/終了、span番号、所要時間、`returned` / `threw`だけを記録する。出力やclockが失敗しても処理を再送せず、元の結果/例外を維持する。

host lease、設定読取、保存監査、versioned構成、Task/Review/Knowledge、結果通知の復元、統括のadmission/準備を区別する。`http-listening`はHTTPが待受を始めた観測で、作業開始可能を意味しない。`execution-ready`は設定admission・統括準備・結果表示から戻り、開始保留を解除した後に記録する。起動を保留した場合、このpointは出ない。`returned`は対象関数が戻ったことを示し、監査結果やモデル成果の合格を示すものではない。

traceの起点はmodule import完了後である。Node/loader/importを含む起動全体は、起動側のwall timeと併せて測る。親子spanは重なるので時間を合算しない。診断の有効/無効、source/built、cold start/restart、保存件数、対象環境とproviderを記録し、一回の成功をp95や通常性能の合格にしない。測定中の状態GETもnative監査を行うため、その頻度を測定条件に含める。

## 起動の選択

`NEGI_STORAGE_MODE=indexed` はサーバーを起動する人の明示設定である。HTTP、Task catalog、モデルのtool引数、ブラウザー保存から選ばない。未指定または`legacy`は従来の互換性検査を使い、登録済みの索引や初回準備のmarkerがあれば開始を保留する。不明な値は起動を保留し、従来方式へ切り戻さない。

今回のindexed通常起動は、`NEGI_SETUP_ROOT`で保存済みのプロジェクト設定を持つワークスペースを対象にする。設定が固定する`negi-master`、Codex、モデル/effort、checkoutと共有schedulerを使用する。別のlegacy catalogや固定agentを併用しない。複数プロジェクトの保存済み設定は同じTask受付を使う。任意のMaster/CLI/PTy配置をこの登録に自動移行するものではない。

## 画面から進める順序

1. `/setup`でプロジェクトと担当条件を保存する。
2. 同じ保存先へ書く旧サーバー・外部ツールを停止する。
3. 同じ設定と認証tokenで`NEGI_STORAGE_MAINTENANCE=1`のサーバーを起動する。
4. `/storage`で「初回の保存先」「会話の保存記録」「実行の保存記録」を確認して明示保存する。既存保存先では必要な登録を確認する。
5. 「保存の登録が完了しました」の管理者向け手順を確認し、メンテナンス用サーバーを終了する。
6. `NEGI_SETUP_ROOT`と認証tokenを保持し、メンテナンス設定を解除して`NEGI_STORAGE_MODE=indexed`で起動する。
7. 保存・担当モデル・ログイン・起動条件の確認後、`/storage`の「作業一覧へ」からTaskと統括チャットへ進む。

保存確認画面はサーバーの再起動やprovider処理を開始しない。登録済みであることと、担当の起動が確認できたことを別に表示する。通常起動は状態の確認だけを許可し、初回作成・baseline採用・復旧を行わない。通信失敗時は次の操作の案内を隠し、状態を再取得してから表示する。

## 実行と保留

Task stateを開く前に、固定されたroot/key/bootstrap、会話・実行の索引とMasterの起動時状態を検査する。未完了の保存、未解決の会話、残存owner、不一致は保持して開始を保留する。Task、統括の受付、統合実行は同じ登録のschedulerを使用する。モデル/ログインの確認失敗や設定版の変更でも新規開始を保留する。

indexedでは動的PTY追加と独立したsupervisor要約をサーバーで拒否し、画面の追加・要約操作も出さない。モデルへは登録済みTask操作だけを渡す。stopと診断は既存の明示操作を保持する。起動・再接続・読取によって保存済みturnを再送しない。

中断したTaskの照合は、そのTaskに残る実行枠を使用し、新しいthread/turnを開始しない。同一Taskのinspect/closeを`reconciliation.lock`で直列化し、provider読取とGit確認の間はroot全体の保存guardを保持しない。schedulerの読取・追加は登録済みwriter自身のguardを使う。provider読取の前後で固定した事実を再確認し、変化した観測を保存しない。クラッシュで残るlockをPIDだけで自動解除しない。checkoutの外部編集をOSで禁止する保証はない。

## 検証と残る条件

Windowsの実ファイル・native helperと、実サーバー/子プロセスが話す合成providerプロトコルを使用する。実モデルの成果品質、provider全体の終了、外部broker、実機safe-area/仮想キーボード、人の操作性の受入は別の条件である。

全Masterの移行、未知の処理・残存lockのGUI復旧、10,000件規模の性能、Jev/Policyの日本語校正と人の承認など、[実装状況](negi-teams-implementation-status.md)の残条件は継続する。この通常起動の接続はPhase 0–8全体の完成を意味しない。

### 常駐統括の会話保存と再開

後続実装では、初回threadを永続的に束縛し、再起動で同じthreadを照合・再開する。idle時のM3「新しい会話」を確認付きで有効にした。要求結果が不明なら再作成せず同じUUIDを保持し、起動保留中も`/storage`から読み取りだけで確認できる。表示ログは現在threadだけの復元に使い、providerの会話IDのauthorityには使わない。[対象・排他・残条件](negi-teams-conversation-lifecycle.md#2026-10-03-常駐codexの会話を保存再開する)。旧会話の署名済みchainがない記録は移行の照合を必要とする。実providerの再開/切替、外部broker、実機、人の受入は未実証である。

### 先行する通常起動接続の確認結果

この節の新しい空thread準備と未対応表示は、常駐会話の保存を接続する前の観測である。現在の通常再起動は同じ保存済みthreadを再開する。

関連6ファイル60件は成功・失敗/取消/skip 0（376374.5047ms）。その後のメンテナンス案内とカード余白の調整には関連2ファイル13件を再実施し、成功・失敗/取消/skip 0（102668.7058ms）。それぞれ実行中のsrc/scripts/test 323ファイルのhash一致と実際のexit 0を確認した。二つの集合は重複するため件数を合算しない。最後の空Task案内文の変更には型検査・ビルドと実ブラウザーの導線確認を行った。

通常サーバーの合成providerで、初回準備→stage/runtime登録→通常起動、明示送信1回、停止後の再起動を確認した。再起動で新しい空threadは1件準備し、保存済みturnの再送は0件だった。既定方式・不明な方式・メンテナンスではprovider送信を行わず保留した。不明ownerと不足した登録を上書きしなかった。中断Taskの並行inspectは同一Taskで拒否し、provider読取中の別scheduler追加は完了した。変化した事実の観測は拒否し、未解決の元枠を保持した。

Browser plugin not availableのため既存Playwright CLIのChrome/Chromiumで、ビルド済み通常サーバーを操作した。ログイン後に指定保存画面へ戻り、登録完了→管理者向け手順のEnter操作→設定往復、通常起動→「作業一覧へ」→チーム→明示送信→再読み込み→「新しいTask」への遷移を確認した。GUIの送信は合成providerの1turnだけで、Task実行・Jev・実モデル送信は0件。新しい会話は既存の未対応表示を保持した。

1440×1000、375×812、320×812の明暗テーマで、本文幅とscroll幅が一致し、次の操作は48pxだった。375pxの送信bottom 712px < 下部ナビtop 740px、reduced motion 0s、テーマ再読み込みを確認した。HTTP読取を1回意図的に中断した際は次の操作を隠し、再取得で復帰した。予期しないconsole/page errorは0。画像・合成台帳・実行記録は公開差分の外へ保存した。

初期QAではfixtureのcwdが保存rootを包含して設定を保留した。fixtureを独立したserver-homeへ変更した。またnative処理に対する15秒の観測期限、隠れたリンクの高さを測るselector、Windows file URL/quote、最初の非TTY helper入力はQA手順の失敗として保持した。最終試験は60秒の観測上限、表示中の操作、正しいfile URL、終了を確認できるhelperを使用した。観測期限の延長は起動/送信の速度改善を意味しない。規模を増やした性能測定は継続する。

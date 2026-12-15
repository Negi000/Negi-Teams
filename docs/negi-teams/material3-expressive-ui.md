# Negi-Teams UI: Material 3 Expressive

## 2026-10-12最新: 五設定を仕事に合わせて選ぶ画面

通常setupへ、役割・工程・モデル・割当・実行条件の五tabを追加した。tonal heroと適用待ちcard、rounded surfaceとpill action、変更前後の比較と完全preview、明示確認を使う。モデル名で仕事内容や権限を決めず、型付きparameterをserver catalogから生成する。元ebi-teamの設定入力を、この操作単位へ再構成した。画面の要素と主要操作の強弱は[GoogleのExpressive設計研究](https://design.google/library/expressive-material-design-google-research)を参照する。

版付き保存と旧版選択、global/project draft保持、role変更時のworkflow ref更新、保存結果不明の照合を扱う。新設定の実適用は未接続のため、保存版を適用待ちとして明示し、既存Taskの担当モデルへの導線を説明する。

隔離native fixtureの実browserで編集/比較/保存/再読込、仕事内容を保った旧model版復帰、project別設定を確認した。CSS実幅1280/320で横超過なし。狭いtabは横scroll、Home/Arrow/Endで選択・focus移動。実themeのdark、reduced motionのtransition0s、console error取得は空。viewport指定値とCSS実測の倍率差を補正した。図と不具合修正は[実装状況](../negi-teams-implementation-status.md#2026-10-12-五設定のm3編集と認証preview保存を接続)へ記録した。

browserのsave ACK喪失/競合、実読上げ、PC/実スマホと利用者の理解、実model自由変更、M3全画面の受入は残る。各操作のbackend接続に合わせて刷新し、導入更新・復旧・全画面の統一はR6で仕上げる。

## 2026-10-11最新: 通信接続と実行準備の表示

主画面のM3 tonal surfaceに、起動状態のcopyと設定・保存状態への操作を追加した。会話には準備/保留の理由を表示する。通信の「接続済み」だけで実行可能と表示せず、ready以外で新Task・送信・新会話・承認回答を抑止し、draftとbusy中のstopを保持する。5秒ごとの背景観測で入力focusを失わせず、手動/画面復帰は確認中に戻す。

1440×960/320×812・light/darkの最終buildでoverflowなし、保留/復帰/再接続とdraft/停止導線を確認した。新APIはschema/phaseだけのhost観測であり、Task/model/file authorityや設定の実適用証拠ではない。実機・人の理解・実モデル一巡・M3全画面の受入は未完了。QA driverの二つの失敗と続行の範囲を保持する。[ログと図](../negi-teams-implementation-status.md#2026-10-11-m3起動状態と軽いホスト観測)。

ユーザーの2026-10-01の追加要件。Phase 0–8の目的を維持し、元のebi-team UIから画面構造と操作の流れを作り変える。

## 2026-10-11: 主画面の共有primitiveとworkspace配置を整理

旧色/controlをshared Material token aliasへ移し、主画面の重複shell/registry/chat primitiveを整理した。作業一覧の判断カード・activity・チーム、会話のsurface/composer、PC railと狭幅の下部navigationを共通の色/形/余白へ揃える。機能DOM・capability・hidden・drawer focus/inertと再接続/下書き保持は維持する。[実装証拠](../negi-teams-implementation-status.md#2026-10-11-元承認の比較処理とm3主画面の整理)。

最終外部Vite buildをpacket-ownedな合成HTTP/WSで確認した。実CSS幅1440×960のoverviewは段組み・幅1294.42px、320×812の明暗は横超過なし。狭いchatのtextarea bottom698.67px < 下部navigation top738px。drawerのinert/初期focus/Escape復帰、下書き/WS再接続/検索/取得失敗からの復帰、managed構成で旧追加非表示を確認した。console warn/errorの取得結果は空、chatSend0。PCの段組み/flex欠落を実browserで見つけ、単一blockへ戻した。先行候補画像と最終assetsの証拠は区別する。

legacy foreground aliasもworkspace内の現在themeへ揃えた。最終assetsの1440px lightと320px darkを再確認し、foregroundはon-surfaceと一致、文書幅・入力位置を保持し、warn/error一覧は空だった。所有fixture/tab/viewportは終了した。

実provider、通常serverの保存データ、実terminal/viewerの操作、実使用量表、実スマホのsafe-area/キーボード、人の受入は今回確認していない。Task/Review/設定/復旧など全画面の刷新と実モデル一巡は引き続き常用前の条件である。共有tokenと画面固有の状態/layoutを分離し、UIに特定のmodel名や世代名を固定しない。

## 2026-10-04: Task環境の操作表示と案内の折返し

[管理dispatchの境界](../negi-teams-managed-dispatch.md)をcapabilitiesへ反映した。legacy保存でもTaskカタログ/setup rootの環境は旧「担当を追加」と要約を表示しない。チームの空状態は統括の接続確認と作業一覧への操作を示す。案内は`text-wrap: balance`でPC/スマホとも文末2文字だけの行を避ける。独立した互換ホストの追加dialogは開閉できる。

compiled通常server、Cookieログイン、実model/PTY開始0でGUI7ケース成功。1440×1000・375×812・320×812の明暗で、URL/title・本文・横超過/overlayなし、旧追加操作非表示、Taskの深いリンク・契約のキーボード開閉・reload、互換dialogを開きEscapeで取消を確認した。console/page error0。案内の行は1440/375pxで16・17文字、320pxで10・10・13文字。最終画像を直接確認し、server/CSS原文SHA一致と所有server/browser終了を確認した。最終assetsは`index-DHYLeU02.css` / `index-pKJQL3xk.js`。最初の非表示optionを待つselector失敗と、折返し修正前のGUI成功を合算しない。

Browser plugin not availableのため既存Playwrightを使用し、私有証拠は公開差分外に保存した。実機safe-area/仮想キーボード、実providerの通し作業と人間の使いやすさの受入は未確認。

## 2026-10-03: 調査の開始保留と更新中の読取

[native調査の権限競合](../negi-teams-luna-tasks.md#2026-10-03追記-native調査の開始を保留する)を実CLIで確認したため、開始前の現在地に「Lunaの調査は準備中のため、まだ開始できません。契約と保存済みの成果は確認できます。」を表示する。開始操作を隠し、内部原因は通常本文へ出さない。契約を読む操作と保存済み成果の確認は使える。通常Taskへ切り替えると、そのTaskの開始可否と案内に戻る。

同じTaskを手動更新するとpaneが一度非表示になり、更新中に操作した契約の開閉とfocusが失われる問題もブラウザで観測した。同じTaskの読取中はcurrentとpaneを保持し、更新後も契約の開閉を保つ。別Task、対象不明、読み込み失敗の扱いと、照合確認の失効は維持する。

最終compiled通常server、Cookie認証、一時Git/Vault、モデル未起動でGUI8case成功。ライト/ダークは実際のtheme操作と背景RGBで確認し、1440×1000・375×812・320×780でURL/title、空白/overlayなし、横超過なし、48px操作、下部navと案内の非重複、キーボード開閉と更新中の保持を確認した。直接HTTPの開始409、要求/owner未作成、scheduler不変、通常Taskの開始可表示とresearchへ戻る案内も確認した。console error/warning・page error0。最終320px darkと1440px light画像を直接確認し、編集した2ソースのSHA不変、私有server/browser終了を確認した。

Browser plugin not availableのため既存Playwrightを使用した。初期QAのselector/cleanup誤り、更新中のfocus喪失を検出した失敗は最終成功に換算しない。script/画像/ログは公開差分外に保持する。実機safe-area/仮想キーボード、人の使いやすさの受入、実model調査と強制policyは残る。

## 2026-10-03: 狭い画面の見出しとTaskの状態案内

0c0610bの画面を改めて操作すると、320pxの「まず、目的を統括へ」が横の操作に押されて細く折り返し、受入取消後の通常本文に内部の操作IDが表示されていた。共通の見出しを折り返せる配置にして、長い見出し・chip・操作もカード内に収めた。スマホの作業段階は2列で「計画・調査」を読み、PCの4列と一覧/詳細は維持する。[Material 3 Expressive](https://m3.material.io/)の色・形・type・motionを用いる既存の共有tokens上で調整した。

Taskの現在地の直下に、開始前・計画・担当の作業・枠待ち・検証・停止要求・成果の更新/取消に応じた次の操作を表示する。エラーの原文は「詳細な記録を確認」で展開する。Taskや原因が変わると閉じ、同じ記録の更新では展開を保持する。原文はtextContentで表示し、前のTaskの記録は消す。開始前の重複表示も除いた。

最終ソースの型検査・ビルド・差分検査はactual exit0。既存の認証と会話表示の85件は全成功・失敗/取消/skip0で、これは新しい画面の単体試験とは別の既存機能確認。compiled通常server、Cookie認証、一時Git/Vaultと合成モデル成果を用いた最終GUIは92項目成功。契約確定→Task、原文変更時の受入保留→復元→署名付き受入→server再起動→取消、Task切替、キーボードでの記録展開、同じ記録の更新、エラー変更による閉じ直し、HTML文字列のテキスト表示を確認した。

Chromium1440×1000・375×812・320×780で契約案/Task/レビューを確認し、ライト/ダークはテーマ操作で実際に切り替えて背景色も照合した。横超過・framework overlay・console error/warning・page errorは0。320pxの見出し幅248px、操作高48px、作業段階は各121×48px。長い空白なし見出しとchipでも文書幅は320px。最終画像を直接確認し、試験前後で編集した2ソースのSHA一致、私有server/browser終了を確認した。過渡状態/各エラーはcontrolled HTTP payloadによる表示試験で、実providerの失敗・終了やmodel/Jev実行を観測したものではない。実機safe-area/仮想キーボード、人の使いやすさの受入、全Phaseの完成は引き続き未確認。

Browser plugin not availableのため既存Playwrightを使用した。script/画像/fixture/ログは公開差分外に保存し、先行GUI20/39項目と最終92項目を合算しない。

## 2026-10-03: 実成果のレビューから元のAstraへ

独立した実Codex QAで、Astraの案保存→画面で確認・確定・開始→Solの実装→固定検証成功→成果レビュー→元のAstraへの結果添付と回答→再起動後の通知保持を確認した。人間受入は未実施。M3の丸みのあるtonal cardで現在の状態と3つの参照操作を示し、PCはrailとpane、スマホは下部navigationと一列の48px操作を使う。1440/375/320px各明暗、横超過なし、下書き保持、レビュー本文と作成元会話のdeep linkを確認した。320pxのカードと3操作が入力欄・下部navの上へ収まる画像も直接確認した。

観察scriptの最後のAPI項目誤認によるexit1を保持し、保存詳細の追加読取で受入未実施・配送completed・使用枠0・native audit clean・元111ファイルSHA不変を補った。モデル再実行は0。実機safe-area/keyboardと利用者による使いやすさの受入は残る。[検証の順序と制限](../negi-teams-verification-handoff.md)。

## 2026-10-03: 契約案の元会話へ戻る結果カード

Task画面から開始した結果を、署名済みの契約案を作った同じ会話へ表示する。丸みのあるtonal cardで状態と伝達を示し、「Taskを確認」「契約案を作った会話」を独立した48px以上の操作へ揃える。開始した人と作成した会話を分け、通知だけではモデル処理や人間受入を行わない。PCはチャットpane、スマホは単一のスクロール領域と下部navigationへ接続する。

保存済みの実Codex会話を同じIDへresumeし、Chrome1440/375/320px各明暗で失敗結果カード、元の会話の特定turn、保持されたTaskへの参照を確認した。横幅はviewport内、測定したTaskリンクは48pxで、320pxのカードと二つの参照操作が入力欄/下部navigationより上へ収まった。テーマと幅変更中の未送信入力も保持した。新しいmodel turn/Task attemptは0であり、実Astra→Sol→レビュー→Astra一巡の成功ではない。実provider事前確認の失敗、診断記録の修正、関連43件と先行試験、実機/人間受入の残条件は[実装状況](../negi-teams-implementation-status.md#2026-10-03追加-契約案の元会話へ結果を返す)に記録する。

## 2026-10-03: 常駐統括の会話切替と確認の継続

保存済みsetupのindexed通常起動で、同じ会話の再開と確認付き「新しい会話」を接続した。M3のdialog、tonalな確認操作、状態表示と既存のPC rail/スマホ下部navigationを使う。完了前は現在の履歴と入力を保持し、不明な結果では「作成結果を確認」へ切り替えて同じ要求だけを読む。起動保留中も保存状態画面に「会話の作成結果」のカードを表示し、要求IDを保持したまま読み取りで照合できる。[実装範囲と残条件](../negi-teams-conversation-lifecycle.md#2026-10-03-常駐codexの会話を保存再開する)。先行記録のCodex切替未有効化という状態は、この限定構成で更新された。

最終カードは保存状態画面の上部に置き、初期viewportから同じ要求を確認できる。Chrome1440/375/320px各明暗で横超過なし、48px、reduced motion 0s、320pxの操作bottom616.27px < 下部nav top740px。確認dialog、下書き保持、再読、resume、不明結果と通信失敗の回復を確認した。予期しないconsole/page errorは0。合成送信2件・正常切替1件・不明な切替1件で、実provider/実機/人の受入とは区別する。関連244件と最後の表示順・案内文調整の検証順序は[実装状況](../negi-teams-implementation-status.md#今回の検証)に記す。

## 先行記録: 保存の登録から通常の作業へ

[登録した保存先からの通常起動](../negi-teams-indexed-startup.md)を接続した。登録完了、起動条件の確認中/保留、通常起動を区別し、確認できた場合は「作業一覧へ」を表示する。管理者向け起動設定はdetailsに収め、通常の依頼画面には持ち込まない。保存状態のカードに28pxの丸みとPC/スマホの余白を付け、通信失敗時は古い次の操作を隠す。登録済み担当を使う構成では、開始できないPTY追加・独立要約を表示しない。

Chrome/Chromium1440/375/320px、明暗、48px、reduced motion、キーボード、保存確認→作業一覧→統括チャット→合成送信1回→再読み込み→新しいTaskを確認した。空Taskの案内は「新しいTask」とチャットから依頼を確認する文へ切り替えた。送信bottom712px < 下部ナビtop740px、横超過なし。意図したGET失敗1件の回復後に予期しないconsole/page errorは0。実モデル品質、実機safe-area/キーボード、人の受入、全Phaseの完成は別の残条件である。

## 2026-10-02: 端末操作の共通デザインとCtrl状態

チーム画面の端末ヘッダー、担当・接続先のchip、終了操作、スマホの入力補助を共通のMaterial tokensへ揃えた。端末本文のANSI出力は従来の黒背景で保持する。スマホは8キーを4列・2行へ並べ、48px以上の操作領域と下部navigationとの余白を確保する。Ctrlは`aria-pressed`とtonalな選択状態、矢印はキー名、Ctrl+Cは中断キーとして説明する。Web上の48pxは本UIの設計値であり、Androidの48dpと実機の物理寸法を同一視しない（[Androidのtouch target guidance](https://support.google.com/accessibility/android/answer/7101858?hl=en-GB)）。

旧画面ではキー44×44px、終了操作36×32pxを観測した。Ctrlを押して別担当へ移動し、戻って`c`を入力すると、表示は解除済みでも実際にはCtrl+Cが送られた。非表示の端末、補助バーの非表示、接続切断で修飾を解除し、同じ端末の再選択では実際の状態を表示するよう修正した。物理入力と補助キーに同じ一回限りの修飾処理を使用する。

最終ソースの型検査・ビルド成功。既存の会話表示/配線/inline TUI試験は75件中74成功・実Claude依存1スキップ・失敗0（688.4729ms）。これは新しい端末操作のDOM回帰試験ではなく、既存機能の限定的な確認である。端末操作はビルド済みUI、Cookie認証付きHTTP/WS、2担当の合成端末を用い、Chromium1440/768/600/599/481/375/320pxの両テーマで確認した。文書幅は各viewport幅と一致し、終了操作48×48px、320pxのキー68×48px、補助バーbottom734px < navigation top740pxだった。高さ480/420pxへ縮めても横超過・下部navigationとの重なりはなく、端末の表示領域は120/60pxを保持した。高さ縮小は実機キーボードの確認を代替しない。

キーボードでCtrl選択、一回の消費・明示解除、担当切替、同じ端末の再選択、Ctrl+C、Esc/Tab/4矢印、補助バー非表示、切断/再接続を操作した。最終GUI監視区間の入力14件は全て選択した担当に一度ずつ届き、期待する文字/制御sequenceと一致した。spawn/kill/chatSend/chatNewは0、providerプロセス・model turn・Jevは0。console error/warning/page errorは0、reduced motionは0s。実PTYでのコマンド実行、ネイティブ端末safe-area/キーボード、人の使いやすさの受入は未確認。

Browser plugin not availableのため既存Playwright CLIを使用した。初期QAの誤ったelement ref、workspace外へのスクリーンショット保存拒否、入力件数の誤記とfocus待機不足は手順の失敗として保持した。最終試験では入力ごとに新しいWS観測と正確な件数を待ち、同じ文字の直前の観測を代用しない。CLIの制限により実行用script/画像だけ公開外の`.playwright-cli/`へ置き、最終画像とfixture原本はworkspace外へ保存した。ログは公開外の`.ebi-team/`に保持する。Codexの新しい会話とPhase 0–8全体の残る条件は引き続き未完了である。

## 設計

- 視覚方針: 緑を基調にした明るいtonal surface、大きさの異なる丸み、強い見出しと主要操作で作業と判断を見分ける。端末の出力は可読性を維持する。
- 内容構成: 作業一覧を入口に、要判断、現在のTask、チームの順で表示する。詳細は必要な場面で開く。使用量・契約hashは個別の詳細で確認する。
- 操作方針: ナビゲーションの選択、一覧から詳細への遷移、ボタンの押下で状態変化を短い動きで示す。reduced motionを尊重する。
- PC: 常設navigation rail、Taskのlist-detail、成果本文とレビュー操作のsupporting pane。
- スマホ: 下部navigation、Task切替と単一詳細、本文→コメント→受入の順。停止と送信を分離し、48px以上の主要操作とsafe-areaを確保する。
- 共通: 実データの状態だけを表示する。未取得と0を分ける。コメント、操作許可、成果受入、将来の知識承認を別の判断にする。共有Cookie認証と版指定を維持する。

CSS tokens、形、type scale、選択状態、motionはworkspace/Task/review/loginで共有する。ブラウザが外部のfont/icon CDNへアクセスする依存は追加しない。既存の端末、Claude/Gemini/Codex接続、ファイル閲覧、会話の履歴と送信先を維持する。

## 改修の順序

1. Task・Review APIの現状を基準に共通shellと実データの作業一覧を実装する。
2. Task/reviewを同じ設計で再構成し、深いリンク、キーボード、空・通信失敗・停止・受入取消の状態を検証する。
3. 次の知識管理・統合・Jevの操作をこのshellへ接続する。未実装機能を装飾だけの操作として出さない。
4. PCと320/375pxでブラウザ検証。ネイティブ端末のsafe-area/keyboard確認と人間の受入は別の残存gateとして記録する。

## 参考

- [Material 3 Expressive: building guidance](https://m3.material.io/blog/building-with-m3-expressive)
- [Google Design: expressive design research](https://design.google/library/expressive-material-design-google-research)
- [Material: canonical layouts](https://m3.material.io/foundations/layout/canonical-examples/overview)

本UIにGoogleの調査結果と同じ効果があるとは主張しない。Web向けの独自実装であり、Android Composeの公式component implementationを使用するものではない。

## 実装と検証（2026-10-01）

- 共通tokensとSVG、ライト/ダークテーマ、selectionと押下のshape変化を実装。認証画面・作業一覧・Task・レビュー・チーム・使用状況・資料選択を同じ基準へ接続した。新しいfont/icon CDNや依存パッケージは追加していない。
- 作業一覧はCookie認証付きのTask/レビューsummaryを参照する。実行開始や成果受入は行わない。未取得・通信失敗・個別Taskの状態不明を実行中0件へ置き換えない。訂正・取消・integrity errorも要確認へ含める。
- プロジェクト/文字検索、未接続、深いリンクの対象不明を確認。指定対象が無いときは別成果へ自動で移動しない。フィルタしても判断待ちの成果を隠さない。HTTP失敗の合成応答では値を「—」とし、再取得後に実データへ戻ることを確認した。
- Task/成果の一覧が空の合成応答から、ページの更新ボタンで実カタログを再取得して詳細が表示されることを確認した。成果では再取得後にも合成台帳の受入取消が維持された。
- Taskの生成済み成果はMarkdownとして表示し、契約上の受入条件・記録された検証・完全な原文を保持する。HTMLは文字列として描画し、リンクはhttp/httpsだけを許可する。表示整形は受入判定を変えず、署名とartifact hashは完全な原文を対象にする。
- Chromiumの1440px/320px/375pxで作業一覧、Task、レビューを確認。320pxのTask/レビューはclient/scroll幅305pxで一致した（デスクトップscrollbarを除く）。操作ボタン48px、入力52px以上。スマホでは本文からコメント/受入へ移動できる。
- 合成専用成果で自由文保存・明示受入・理由付き取消と再起動後の保持を確認。HTMLコメント・成果内scriptは実行されず、javascriptリンクにhrefが付かないことを確認した。実Taskの現在の修正版は未受入のまま。
- キーボードでdrawer、資料/担当追加のnative dialog、Escで手前だけを閉じる操作とfocus復帰を確認。ライト/ダーク設定は非機密の`negi-theme`だけを保存し、旧認証tokenは削除する。reduced motionではanimationがnone、transitionが0sになることを確認した。
- 標準TSテスト621成功・2スキップ・失敗0。Python36件、型検査、ビルドも成功。最後の画面調整後に関連52テストとブラウザ操作を再確認した。新規モデル/Jev turnは追加していない。

スクリーンショットと合成QA台帳はローカルの`output/playwright/`と`.ebi-team/material3-ui/`に保存し、公開差分には含めない。実機iPhone/Androidのsafe-area・仮想キーボード、実ユーザーによる使いやすさの受入、全通常dispatchのTask Contract移行、統合実行/Jev画面は残る条件である。

### 知識の承認画面

[Phase 6の知識循環](../negi-teams-phase6.md)を`/knowledge`へ接続した。レビューの指摘原文→候補編集→限定的な参照の承認→理由付き失効の順に操作する。PCでは一覧・詳細・承認pane、スマホでは候補切替と単一詳細を使う。元の指摘と対象成果へ戻れる。途中の保存は同じ署名済み操作の再試行で回復し、手編集は上書きしない。成功・進行・エラーの表示色も分けた。

Chromium1440px/320px/375pxで編集・承認・失効・テーマ再読込を確認した。320px/375pxのclient/scroll幅はそれぞれ320/375pxで一致し、ボタン48px以上、入力52px以上、右端は幅内だった。指摘のHTML文字列は実行されない。ブラウザのHTML pattern仕様でハイフンを含む分類欄がエラーになる問題を修正し、再読込後のエラーがないことを確認した。通常schedulerの次の合成Taskで参照と失効を確認し、実カタログは読み取り専用で開いた。実Taskの現在の版は未受入、実Vaultは変更していない。

### 統合成果のレビュー

[Phase 4の署名付き統合レビュー](../negi-teams-phase4.md)を同じ成果一覧とレビューpaneへ接続した。本文・受入条件・検証・折りたたんだ元Taskの版/hashを読み、明示受入と理由付き取消を行う。元Taskや統合checkoutが変われば受入を止め、表示した固定版を保持する。統合の実行は別のCLI操作である。

合成果で1440px/320px/375pxを確認した。320pxはclient/scroll305px、375pxは360pxで一致し、版を展開しても右端が収まる。操作は48px、ダークテーマ・コメント保存・受入・取消・レビューサービス再起動後の保持も確認した。実統合成果は読取のみでレビュー待ちのまま。実機と実利用者の受入は残る。

### 最初のプロジェクト

[初回設定](../negi-teams-project-setup.md)を同じshellへ接続した。PCは作業場所と担当条件を並べ、スマホは入力順に読み進める。確認した正確な条件と保存操作を分け、保存後は再起動待ち、起動確認後は新規Taskと統括チャットを表示する。モデル確認が失敗した場合は保留を示し、作業の開始を受け付けない。

通常ビルド済みサーバーで1440/320/375px・ライト/ダーク・キーボード保存、検証の追加/削除、詳細の展開、再起動後の導線を確認した。Taskをまだ作っていない状態で実CodexのChatGPTログインと両モデルの起動条件を確認した。スマホのチャット空欄案内の切れも短い案内で修正した。場所・契約の移行、実機safe-area/keyboard、人の受入は残る。

### 設定履歴と複数プロジェクト

同じ `/setup` に設定編集・追加・一覧から外す操作・履歴の確認を接続した。共通Codex/Astraの変更は影響する全プロジェクトを確認し、過去の条件を戻す場合も新しい版として保存する。保存後は再起動待ちを表示し、新しい作業の開始を保留する。完全な署名済み途中保存は、条件の展開と明示完了から復旧する。

通常ビルド済みサーバーで一連の操作と2プロジェクトの復元を確認した。1440/320/375pxの横幅、ライト/ダーク、キーボード確認・保存・復旧を確認し、スマホで編集ボタンが縦に崩れる行をカード内の縦配置へ直した。新しいTaskの通常画面にも2プロジェクトが表示された。モデルturnとTaskは開始していない。汎用の結果不明/残留lockの照合、実機と人の受入は継続する。

### 中断したTaskの照合

[Task画面](../negi-teams-task-ui.md)の照合待ちに、明示確認のカードを接続した。tertiary tonal surfaceで現在の作業と照合判断を分け、保存された実行・所有者・成果・変更範囲・保留理由を先に表示する。会話/turnやhash、操作許可の履歴は詳細で展開する。確認時点を表示し、古い観測を現在の状態として扱わない。別Taskへ移動すると確認内容を消す。

確認完了後のキーボードfocusは照合見出しへ移り、3pxのoutlineを表示する。確認/終了ボタンとcheckboxのラベルは48px以上。ログインから指定Taskへ戻る導線も保持した。WindowsのJob所属終了記録に対応した後も、外部サービス経由を含む起動済み処理全体の終了証明は未実装のため、照合待ちの実Taskでは終了ボタンを無効にして実行枠を保持する。終了と枠解放の原型は合成runtimeでの検証だけである。

通常ビルド済みサーバーに合成の保存済みunknown試行を登録し、実Codexの読取接続で未確認を表示する流れを検証した。Chrome上のChromium、1440×960/320×780/375×812、明暗両テーマで詳細を展開してもclient/scroll幅は1440/320/375pxで一致し、横の超過はなかった。Enterによる確認とfocus移動、48px操作、終了不可、console error/warning各0を最終画面で確認した。Browser pluginは利用できず、キャッシュ済みPlaywright CLIで通常サーバーを操作した。スクリーンショットと合成記録は公開差分の外へ保存した。

最終関連テスト73件成功、型検査とビルド成功。全体テストは740件中737成功・3スキップ・失敗0で、その後のログイン導線/CSS調整には関連テストとブラウザ確認を実施した。実Taskの復旧、実機safe-area/keyboard、人の使いやすさの受入、Phase 0–8全体の完成を示すものではない。

検証結果が不明なTaskは、完了したSolの成果を保持して同じ照合カードから確認できる。Windowsで所属プロセスの終了記録が揃った場合も、外部brokerの残存処理が未確認である理由を表示して終了不可を維持する。[管理方式と実証範囲](../negi-teams-task-ui.md#windowsのjob所属プロセス管理2026-10-02)を運用記録に記した。今回の変更は実行状態と保留理由の整合性を扱い、実機の操作性や受入の残る条件は継続する。

### 成果の修正・受入・取消後の通知

同じMaterial 3 shellで、作業一覧はTaskごとの最新通知、チームのチャットは通知の履歴を表示する。通知番号・成果修正版と変更の種類を添え、古いカードには新しい結果があることを表示する。入力中の下書きは通知で変更しない。次の明示送信に委任元会話の最新通知だけを渡す。受入が保存されて通知更新だけが失敗した場合は、成果レビューに別のstatusメッセージを表示する。

Chrome上のビルド済みUIを、実HTTP/Task・Review service/Brain/schedulerと合成providerへ接続して確認した。委任→初回通知→ローカル修正版→受入→取消→次の送信→再読み込みで、取消後の最新通知1件だけが一度添付された。最終fixtureの明示送信は2回、TaskのAstra/Solは1回ずつで、再読み込みからの再実行はなかった。別の2Task fixtureでは通知log lockの合成障害に対して受入保存と通知更新失敗を区別し、lock解放後の作業一覧で通知が修復された。このfixtureは明示送信3回、各TaskのAstra/Solは1回ずつ。ローカル改訂の検証では実Nodeコマンドを使ったが、実モデルによる成果品質の証明ではない。

1440×1000、320×780、375×812、明暗両テーマで確認し、320pxの文書幅は320px、通知カードの操作高は48px以上だった。スマホの作業一覧は状態chipを本文の下へ置き、本文幅を確保した。受入取消の案内に内部の操作IDを表示しない。テーマ切替直後のアニメーション途中の画像は採用せず、完了後の色とスクリーンショットを確認した。最終の作業一覧読取のconsole error/warning・HTTP失敗は0。障害注入時の通知GET 503を1件記録し、回復後の新しい読取とは区別した。Browser plugin not availableのため既存Playwright CLIを使用し、画面/操作記録は公開差分の外へ保存した。スマホ実機safe-area/仮想キーボード、人の使いやすさの受入、通常の実モデル一巡は残る。
## 2026-10-02: 新しいVaultと必須仕様の採用

`/setup`の初回・追加フォームへ[新しいVault作成](../negi-teams-project-setup.md#新しいvaultを作成する2026-10-02)を接続した。本文を読む→文書の全文と版を必要に応じて確認→採用チェック→作成→通常の実行設定の確認、という順に操作する。復旧一覧も同じ本文表示と明示完了を使う。既存設定が読める場合、Vault補助記録の不整合だけで設定画面全体を失敗させない。

PCは場所・仕様と担当条件を二列に置き、スマホは縦の単一フォームと下部ナビを使う。長いmetadataを初期表示から詳細へ移し、仕様本文を先に読む配置にした。初期本文と完全な文書はtextContentで表示する。

ビルド済みセットアップUI、実Git/Vault/HTTPと合成の停止状態で、確認・入力変更による確認失効・採用・新しいVault・通常の設定保存・store再読込・署名済み途中要求の明示完了を確認した。Chromium1440/320/375px、ライト/ダーク、48px操作、キーボード、全文展開、横幅と下部ナビより上の承認ボタンを確認した。実Codexの起動・モデルturn・Jev・実機safe-area/仮想キーボード・人の成果受入の証拠ではない。

## 2026-10-02: 統括チャットとチーム一覧の仕上げ

統括の承認・質問・ツール結果・担当からの返信・引用・状態表示を共通のMaterial tokensへ揃えた。チーム一覧の旧オレンジのcell背景と固定担当の旧アクセントを除き、選択行・担当chip・接続切替も共通配色にした。接続切替と返信、承認、画像の操作は48px以上。返信ボタンは本文と重ねず、質問は選択行全体で操作する。

既存Claude/Geminiの「新しい会話」はブラウザ標準confirmから、内容を説明するMaterialのnative dialogへ変更した。キャンセルからfocusを開始し、Tab/Shift+Tabをdialog内で循環、Escで元へ戻す。接続切断・起動中・対象Master変更・Codexへ変更した確認は閉じる。会話・使用量のリセットはサーバの`cleared`受信時に行い、送信しただけではリセットしない。Codexの新規会話は既存の未対応条件を維持する。入力の高さは画面幅と表示切替で再計算し、下書きを保持する。

画像表示もnative modalへ変更し、Material surface・独立した閉じる/前/次操作・安全領域の余白を使う。画像の左右キー切替とEsc、元のサムネイルへのfocus復帰を保つ。背面drawerのキー処理は前面dialogを優先する。

最終ソースの関連テスト77/77成功（505.8384ms）、型検査・ビルド成功。ビルド済みUIを合成Cookie認証付きHTTP/WS fixtureでChromium1440×900/375×812/320×812、ライト/ダークの両方へ接続した。本文と操作、横幅一致、48px、入力欄bottom724px < 下部ナビtop740px、reduced motion、キャンセル未送信、明示確定1回、結果未確認時の使用量/入力保持、Codex切替/切断で確認失効、拒否と質問回答、画像キー/focus、drawer内dialogのEsc順序、サーバ`cleared`後だけの表示リセットを確認した。承認本文contrast8.00以上、拒否5.31以上、許可hover6.52以上。最終対象console error/warning・page errorは0、providerプロセス/model turn/Jevは0。実モデルの新規会話、実機safe-area/仮想キーボード、人の使いやすさの受入を実施したという意味ではない。

Browser plugin not availableのため既存Playwright CLIを利用。最初のfixtureのWindows ESM path指定、CLIの非ref click、非表示通知への待機はQA側の誤りとして別記録を保持した。初回の画像Tab循環試験は失敗し、focus循環を追加した後、チーム一覧の最終CSSも含めて全操作を再確認した。既存の全件回帰を今回の変更の全件成功に換算せず、スクリーンショット・fixture・ログは公開差分へ含めない。

## 2026-10-02: 元の会話へ戻る

[会話の記録画面](../negi-teams-conversation-ui.md)をTask・契約案・統括の結果通知・作業一覧へ接続した。tertiary surfaceに作成元/開始元と記録状態を置き、PCは送信と応答を並べ、スマホは縦に読む。元のturnとhashは詳細で展開し、現在の統括と元の記録を同じ会話として扱わない。browser開始、記録なし、応答待ち、照合が必要な状態を表示する。

Chromium1440/375/320pxの両テーマ、48px、reduced motion、ログイン後の指定会話への復帰、各入口の往復、キーボード、長いtoken、旧応答の破棄、通信失敗の回復を確認した。最終の予期しないconsole/page errorは0。関連75/75と最終source/auth/Master試験49/49、型検査・ビルド成功。試験集合は重複する。provider/model送信を行った証拠ではなく、一時Git/Vaultと合成runtimeでの確認である。全会話復元・10,000件超の履歴索引・Codexの新しい会話・実機と人の受入は残る。

### 調査Taskの固定された設定

通常のLuna Taskで承認済みPolicyを使う設定を明示した場合、契約詳細の「調査の設定」に開始前の固定方針と、保存後の適用版/既定設定を表示する。「担当」は台帳へ保存した選択effortを使う。更新・再起動・Policy authority未設定時の保存済み読取でも元の表示を保持する。[選択と検証の境界](../negi-teams-phase7.md#2026-10-03-通常のluna-taskへの固定版接続)を参照。

compiled通常serverと合成保存TaskでChromium1440/375/320px・両テーマ、契約のキーボード開閉、更新後pin保持、48px操作、横超過/overlay/console/page error0、開始前案内とHTTP409、再起動後の版を確認した。計8case。Browser plugin not availableのため既存Playwrightを使用し、私有画像/ログを公開差分外に保存した。native modelは起動しておらず、実機safe-area/keyboard・人の操作とPolicy受入は残る。

### 会話切替の準備・失敗・終了

[会話のライフサイクル](../negi-teams-conversation-lifecycle.md)へ既存Claude/Geminiの確認操作を接続した。準備中に二重操作や入力を開始せず、新しい統括の準備完了後だけ表示と使用量を切り替える。失敗時は入力・元の表示・使用量を保ち、終了済みの質問を回答不可にする。サーバ終了後に再起動しない。Codexは準備中の説明と無効状態を維持する。

最終の関連194件、型検査・ビルドと、実MasterSession＋合成brainのGUIを確認した。Chromium1440/375/320px・明暗両テーマで確認ダイアログ、48px操作、focus、reduced motion、横幅、下部ナビとの非重複、再接続、切替失敗と明示再試行、終了競合を確認した。最終GUIのconsole/page error0、UIの追加送信0、明示切替3回のうち成功した表示境界は1回だった。実モデルと実機の受入ではない。Codexの永続切替要求・active/unknown claimと起動時照合など全残条件は継続する。

## 2026-10-03: 現在のbuildでPC・スマホ表示を再確認

保存/復旧部品の追加後もclient assets `index-CvLJ6iRB.css`/`index-C-cjKz75.js`は一致した。現在のbuilt clientをprovider processなしの合成Cookie/WS server `http://127.0.0.1:8866`へ接続し、Playwright CLIのChromiumでログイン→作業一覧→チーム、明暗テーマ切替を確認した。Browser plugin not availableのため既存CLIを使用した。

| 確認 | 結果 |
| --- | --- |
| URL/title | 作業一覧・チームが指定URLと一致 |
| 空画面・framework overlay | 意味のある本文を表示し、overlayなし |
| console | 対象error/warning0。ログイン時のusername補助欄についてのDOM verbose通知は別記録 |
| PC | 1440×900の作業一覧、左railと判断を先に置く配置を画像で確認 |
| スマホ | 375×812 light・320×812 dark、document client/scroll幅が375/320pxで一致 |
| 操作 | チーム移動・テーマ切替後のtitle/表示を確認。320pxの操作48px以上、入力/送信bottom712px < 下部nav top740px |

画像3枚はローカルvisualizationsに保存し、公開差分へ含めない。私有browser/serverを終了した。今回Task実行、成果受入、実provider/model送信、Codex新規会話、実機safe-area/仮想キーボード、人の使いやすさの受入を検証したものではない。今後の保存確認画面も同じtokensとPC/スマホ別導線へ接続する。

## 2026-10-04: 統合の重複範囲を相談するカード

既存の色・shape・type・focus・48px操作とPCの選択/内容2列、スマホの1列/下部ナビを使い、[重なる変更範囲の案内](../negi-teams-integration-execution.md#2026-10-04-重なる変更範囲を統括へ戻す)を追加した。短い見出し、重なるファイル、元レビュー、確認できる依頼文、コピーと統括への移動を一つの判断単位にする。内部パスやモデル権限の設定を通常の画面へ追加しない。

境界/既存統合4件、型検査/build/差分検査成功。compiled HTTPと保存されたfixture成果の5ケース＋未完了1ケースを確認し、見出し修正後の最終buildは合成sourceで1440/375/320px・明暗6ケースを確認した。最終の実theme、見出し1行、48px、横幅、focus/Enterコピー、clipboard読戻し、overlayなしと予期しないconsole/page error0を確認。preview409の期待resource error6件を分けて記録する。補助script/初期theme設定の途中失敗は保持し、成功に合算しない。画像・証拠は公開差分外。実コード競合の解決・人間受入・実機safe-area/仮想キーボードは未確認。

## 2026-10-04: 解決契約で元成果を確認する

[固定原文を使う解決Task](../negi-teams-integration-resolution.md)を、統括の契約案カードと契約確認へ接続した。確定操作より前に元成果のタイトル・引き継ぐ受入条件・元レビューを表示し、固定版と元契約の条件、全成果原文を別のdetailsで確認できる。PCは一覧＋詳細、スマホは契約選択＋単一詳細を使い、同じMaterialの色・shape・type・focus・48px操作を保持する。通常契約への切替や取得失敗で古い元成果を消し、同じ選択の更新では展開状態を保持する。

Browser plugin not availableのため既存Playwright/Chromiumで、compiled HTTPと合成の契約viewを操作した。1440/375/320px・明暗6ケースでURL/title、元原文のtextContent表示、review link、keyboard開閉、同じ選択の更新、通常契約への切替、deep link/reload、stale時の確定拒否、取得失敗後の消去、明示確定1回、48px・横超過/overlayなし・予期しないconsole/page error0を確認した。期待するstale409のresource error6件は別記録。

その後のbackend修正でpage/HTTP sourceが同じであることを照合し、最終buildで1440px light・320px darkの代表2ケースを再確認した。初期galleryは表示アニメーション途中の画像だったため、完了とopacity1を待って画像を撮り直し、最終2枚を直接確認した。画像の撮直しを追加機能や6ケースへの件数加算と扱わない。所有browser/serverは終了し、ログ・画像・途中失敗は公開差分外に保存した。実保存と固定コード検証は別のGit/Vault/Task/Review試験で、GUIの合成viewを実provider・実機safe-area/keyboard・人の使いやすさの受入へ換算しない。

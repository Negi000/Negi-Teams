# Task3 Windows runtime の検証

2026-11-05の作業packetは `D:\NegiTeamsBuild\task3-windows-runtime-20261105`。
Windows向け本体buildと、このPCでの合成起動probe12項目が通過した。
配布先へのinstall・通常dispatch・常用合格は未確認。
現在の確認済み項目率32%（9/28）を変更しない。

## 再利用する環境

既存のDのnative source全9016ファイル、Rust 1.95.0、Cargo cacheとtargetを使う。
Windows標準libraryとcargo-xwin 0.23.1、LLVM20、CMake/Ninjaを
`D:\NegiTeamsBuild\portable-rust-v82-20261023\windows-tools`へ追加する。
新しいsource/compiler/cache一式やDocker imageを版ごとに作らない。
システムのVisual Studio、apt、Rustup、認証/config/MCP/Vault/Codex履歴は変更しない。

公開配布物19件115,981,881Bは元のSHA-256と一致した。
展開は実行installerを使わず、D内の専用prefixへ行う。
archiveのpathと相対linkを検査し、SDK内の既知linkは外へ出ないことを確認する。
RustのLinux compiler/cargoのhashは元と同じ。Windows追加stdのarchiveは
既存のRust 1.95.0 channel manifestのhashで固定する。

LLVMの各コマンド、CMake/Ninjaの起動確認は `tool-smoke-a2.json` に保持する。
初回のclang-cl別名不足とllvm-rcヘルプ引数の違いによる失敗も保持する。
SDK向けはx64/desktop、CRT14.44.17.14、SDK10.0.26100を選ぶ。
MSのmanifest本体は広告されたsize/hashと一致しなかった。xwin0.10.0の元実装が
同じ既知の不一致を説明しているため、受信したHTTPS metadataの実hashを別に固定し、
広告hashと一致したとは記録しない。SDK本体のpayload checksum検証は保持する。
詳細は `manifest-resolution.json` と `sdk-selection.json`。

## 容量と検証の境界

共通coordinatorは `D:\CodexScratch\storage-guard\coordination`。
公開download、展開、SDK取得、Windows実行probe、native buildを別purposeでguardに通す。
元配布物と一意の失敗logはpool外に保持し、payloadは再生成可能な小さい結果indexだけ。
これは協調的な予約と終了時検出で、OS hard quotaではない。
SDKの事前予約は選択package全体のdownload量とinstall量2個分（展開の重複）から
5,943,837,583Bと25%余裕を算出した。SDK領域7GiB、D空き20GiB、15分を監視する。
対象x64 subsetだけの実量をこの予約量とは扱わない。

本体build開始前のtarget auditはcompleteで、13,694entries、logical9,049,662,712B、
unique allocation8,954,235,128B。終了時auditもcompleteで、21,588entries、logical13,727,162,209B、
unique allocation13,127,367,320B。allocation差4,173,132,192B（約3.89GiB）は
開発用cacheで、通常利用ログや配布物の容量ではない。
compile成功、Windowsでの起動、OS/PSEC、実backend本人確認、署名発行/共有枠、
sampling、通常Task、実repoでのReview/反映、常用受入をそれぞれ分けて報告する。
既存 /2 v24 packageのmanifestや配布先を /3 用に差し替えない。

## SDK展開の結果とWindows実行probe

最初のcargo-xwinによるCAB展開は15分上限で未完了となり、exit125で停止した。
元payload40ファイルのSHA-256を選択されたMSのpackage metadataと照合した。
3ファイルは広告sizeと実sizeが異なったが、SHA-256は一致した。実sizeと広告sizeは別に記録する。

Windows標準expand.exe（hash固定）でCABを展開し、MSIのDirectory/Component/File表から
xwin0.10.0と同じ相対pathを構成した。12package・6,440ファイル・1,431,348,444Bについて
MSI記載sizeとZIPのCRCを確認し、cache用のmetadataを発行した。
実際のmarker名はxwin0.10.0の `.unpack`。これは代替展開処理のcacheであり、
元のCAB展開処理が成功した証跡にはしない。所要113.547秒。
`native-unpack-files.json`に出力hashを保持し、余分なSDKファイルがないことも確認した。

その後、元のcargo-xwinの配置処理（splat）を再実行し、19秒で正常終了した。
SDKのDONE markerを確認。初回失敗と再実行の両cohortを保持し、保持上限2に達した。
同一purposeへの次の別cohortは事前レビューが必要。

C++20（windows.h/vector/printf）とRustのMSVC向けprobeをコンパイルし、
Windowsで実際に起動して期待する出力とexit0を確認した。実アカウントやproviderは使っていない。
初回probeでGNU linkerを選んだ失敗も保持し、cargo-xwinと同じlld-linkの選択で再検証した。
結果は `windows-probe-results.json`。この2本のprobeを本体の動作やOS権限隔離の合格とは扱わない。

## 初回Windows本体buildの予算

Linux用の16GiB監視とは別に、今回の2platform共存を24GiBへ明示的にレビューした。
開始時owned logical量14,451,467,957B、追加予約11,452,553,547Bと25%余裕。
既存Linux target9.05GBをcold buildの参照とし、Windows SDKの実量と追加target、link/logの重複を含める。
これは生成予定量ではなく、上限に達した時点で止めるための保守的な予約。
`two-platform-budget-review.json`、`build-plan-a1.json`を参照する。

同じtarget/Cargo cache、2jobs、debug0、incremental無効、30分、log16MiB、D空き20GiBを使う。
Cargo本体はofflineとlock固定。不足するregistry artifactだけ、元lockのchecksumと一致する
公開配布物を明示的に取得する。解凍前のtar記載量まで測り、最初は追加分128MiB・80artifactに制限した。実際のWindows依存のtar量を測り、
256→384MiBへ明示レビューした。累計growth上限は301,945,055Bで、取得物は元lockのhashと一致した。
全workspaceの依存一式を取得したり、Linux用OpenSSLの環境をWindows buildへ引き継いだりしない。

## 本体buildの継続

a1/a2は不足依存の累計上限で停止し、a3は中心moduleのcompile中に30分上限で停止した。
compile errorは観測していない。全9016 sourceと9277 regular SDK入力は不変だった。
唯一の失敗記録を保持するため、保持数2→3→4を各reviewに記録した。
a4は同じtargetを再利用し、追加downloadなし・完全offlineで最大60分のwarm buildを行う。
容量上限24GiB・空き20GiB・2jobs・debug0・incremental無効・log16MiBは維持する。
`retention-and-time-review-a4.json`、`build-plan-a4.json`が根拠で、OS hard quotaではない。

Windowsの監督processのCodeDom作業領域も、Eのapplication配下から
`D:\NegiTeamsBuild\windows-task-supervisor`へ変更した。既存Eの領域は移動・削除しない。
pathはhostの固定値で、Task/model/environmentから指定できない。
既存の物理directory identityとcredential/checkoutとの分離確認は維持し、server noEmitは通過した。
このD領域を使う実際の署名付き起動・接続・停止も、後述の最終probeで確認した。

## 最終結果と残る接続

a4の本体buildは784.36秒、Cargo表示13分03秒で正常終了した。追加downloadなしのofflineで、
9016 sourceと9277 regular SDK入力は不変だった。SDK link全体の再検証を主張しない。
実行ファイルは278,813,696B、SHA-256は
`85ff8039c8bb6b160862e386a62a7faeabf65dc74a11400140d5c69c55b44627`。

Cargoの最終imageはdepsとhardlink（nlink2）になり、最初の/4監督起動が拒否した。
同じhashの独立したimage1本だけをpacket内 `candidate/bin/negi-task3-app-server.exe` にstageした。
nlink1、278,814,720Bのallocationを確認し、その後は同じ1本を再利用した。
これは配布候補で、通常ホストへinstall/登録した記録ではない。

合成probe最終a4は4.454秒、12項目が通過した。新規の空の合成authだけを使用し、
CLI help/version/必須引数、不正hash/issuer/署名・追加model引数の拒否、Dの監督作業領域、
署名付き起動、実際の同じ子processへの/4 lease、initialize、本人確認前のthread/challenge要求の拒否、
署名付きJob-zero終了を確認した。元の合成credential bindingは不変だった。

最初のa1はhardlinkで失敗、a2は内部gateを想定した試験に対し実際は外側gateの-32601、
a3はtransport Error.messageのprefixを試験側で考慮していなかったため失敗した。
元の制限を変更せず、a4は実際の外側拒否code/messageを厳密に確認する。
timeoutやunknown-methodへのフォールバックを合格にしたものではない。
全失敗logと各driverを保持する。native-buildとstartup-smokeは各4cohortで保持上限4に達した。
次の別cohort前には再レビューが必要で、自動削除はない。

`final-validation.json`、`build-a4/terminal.json`、`native-smoke-a4/result.json`、
`native-smoke-harness-a4/terminal.json`が最終証跡。target/candidate/supervisorのauditも保存した。
startup到達によりWindows PSECのavailability gateは通過したが、実toolのfilesystem/network隔離、
元workflow・共有枠に基づく署名発行、実backend確認後のchallenge/accept、sampling所有、
通常Taskの実repo完結は未確認。今回のnative probeは実アカウントやmodel turnを使っていない。
公式CLIでの実サブスク応答確認とは別の範囲で、`TASK_MODEL_TURNS_ENABLED=false`は維持する。

# Task3 native source差分

このディレクトリは、開発したnative変更をプロジェクト内でレビュー・保持するためのソース差分。
コンパイラ、キャッシュ、実行ファイル、認証情報は含まない。ビルド生成物はDに置く。
既存の `tools/negi-task-runtime` を置換するインストーラではない。

最新のnative-sampling適用後9017-file sourceはWindowsでビルドし、固定Task3 packageへ配置済み。
実機の共通sandbox・合成auth起動とhostの起動前失敗の終端を確認した。
以下の各patch段階の記録は、その時点の検証範囲を保持する。
通常Taskのモデル送信は未完了。[最新の配置と残作業](../../docs/ops/task3-sampling-windows.md)を参照。

後続の `native-model-gate.patch` は `native-sampling.patch` 適用後の9017ファイルを基準に、
4ファイルを変更する。元の署名付きTask3だけにモデル実行を開き、従来の /2 は保留する。
`native-model-gate-manifest.json` に前後のfile hashを記録した。
関連35件とWindows起動14件が通過し、固定packageへ配置済み。
[モデル実行ゲートの配置と検証範囲](../../docs/ops/task3-model-gate.md)を参照。

`entrypoint-scope.patch` は、検証済みv83 a8の9011-file native sourceを基準にした差分。
7ファイルの変更と2ファイルの追加を含む。Core policyはその基準と同一で、
`TASK_MODEL_TURNS_ENABLED=false` を保持する。
`manifest.json` に基準inventory、変更前後のfile hash、patch hash、検証範囲を記録する。
manifestとpatchは出典データであり、実行権限やインストール済みruntimeの証明ではない。

対象はnative sourceルート（`codex-rs` の親）。別のupstream checkoutへ直接適用しない。
準備した基準sourceのhashと状態を確認し、`git apply --check` で照合してから適用する。
差分適用前後のfile hashも確認する。ここでは適用やbuildを自動実行しない。

Linuxでapp-server libraryの13件（新scope8件・既存policy5件）と専用binの4件を確認した。
Windowsの実行、署名issuer/admission、factory/共有枠/予算、sampling時点のturn所有、
通常dispatch、実repoの作業完結は別の未完了条件。
詳細は [native起動口の運用](../../docs/ops/task3-native-entrypoint.md)を参照。

後続の`signed-startup.patch`は、上記patch適用後の9013ファイルを基準に、
署名付き起動の6ファイル変更と2ファイル追加を行う。結果は9015ファイル。
同じnative-sourceルート（codex-rsの親）へ、entrypoint-scope.patchの後に適用する。
`signed-startup-manifest.json`に前後hash・patch hash・検証範囲を記録する。
元の混在した改行を保持するため、core.autocrlf=falseで適用してbyte hashも照合する。

Linuxでlibrary13件と専用bin11件の計24件を確認した。Nodeの元host処理で作った
署名をRustが検証する合成fixtureを含む。対象8ファイルのpatch再構成も、
コンパイルしたsourceと全byte hashが一致した。Coreの秘密のモデル実行保留は解除しない。
これはWindowsへの配置や同じ子processの実行admissionを行うインストーラではない。
詳細は[署名付き起動の運用](../../docs/ops/task3-signed-startup.md)を参照。

その後の`admission-challenge.patch`は、signed-startup.patch適用後の9015-file sourceを
基準にする。11ファイルの変更と1ファイルの追加を含み、結果は9016ファイル。
`admission-challenge-manifest.json`に元と結果のhash、patch hashを記録する。
適用順はentrypoint-scope.patch→signed-startup.patch→admission-challenge.patchで、
すべて同じnative-sourceルート（codex-rsの親）を対象にする。

backend本人確認の元接続、nativeの一回限りの乱数/PID、署名付き許可の記録を接続した。
既存の本人確認RPCの受付漏れも修正した。Linuxの最終35件と12ファイルのbyte一致再構成を確認した。
hostの元OS/共有枠の照合・署名発行、Windows実機と通常dispatchの受入は残り、モデル実行の保留は維持する。
詳細は[native接続と実行許可の運用](../../docs/ops/task3-native-admission.md)を参照。

後続の`native-sampling.patch`は、admission-challenge.patch適用後の9016-file sourceを
基準とする。27ファイルの変更とCoreのopaque ownership module 1ファイル追加で9017ファイル。
適用順はentrypoint-scope.patch→signed-startup.patch→admission-challenge.patch→native-sampling.patch。
元の混在した改行を維持し、`native-sampling-manifest.json`の前後hashも照合する。

元RPCから実際のCore Session/内部submission/TurnMetadata/client/requestまでを接続し、
既知のCompletedだけが次のsamplingを解放する。停止・切断・期限・不明結果/dropで失効する。
SDK内HTTP retryをnativeだけ無効化し、WebSocket workerと実送信pumpへ元の停止・期限を渡す。
無所有のprewarm/unary/compactionは引き続き拒否し、通常経路の振舞いを維持する。

最終LinuxのAPI4・app library15・専用bin20・Core26、計65件が通過した。
対象28ファイルのbyte一致再構成も確認した。Windows runtimeの更新・モデル実行は未実施で、
`TASK_MODEL_TURNS_ENABLED=false`を保持する。詳細は[送信所有と停止の運用](../../docs/ops/task3-native-sampling.md)。

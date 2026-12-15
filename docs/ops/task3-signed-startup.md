# Task3の署名付き起動情報

2026-11-05に、[元タスクの起動context](task3-original-launch-context.md)から、
専用native起動口までの署名検証を追加した。通常Taskへの登録とWindows実行は未完了。
確認済みの進捗は32%（9/28）、残19項目、常用未合格を維持する。

## 元情報から署名まで

`consumeTask3SignedNativeLaunch`は元の起動contextを一度だけ消費し、元の契約・context・
承認済みstepと先行工程の出力からpromptを作る。呼出側から別のpromptを与えられない。
承認されたnative codecでpolicyを作り、次の値を署名に含める。

- 新しいlaunch IDとpolicy/request/config/contract/contextのSHA-256。
- 元のclaim IDとaccount/source/authority参照。
- 最初の署名付きworkflow開始時刻と、契約から固定した終了期限。

一回の起動用にEd25519鍵を生成し、`negi-task3-signed-startup/1`と改行を前置した
payloadのUTF-8 byte列へ署名する。秘密鍵はファイル・環境変数・返却値へ出さない。
返すのは公開鍵、署名済みJSON、JSONのraw SHA-256、launch IDと固定したpolicy。
外側の署名JSONは16KiB以内。元の一度限りの処理であるため、失敗や応答欠落で再発行しない。

## native起動時の確認

`negi-task3-app-server`はpolicyのpath/hashに加え、次の引数を必須とする。

| 引数 | 固定する値 |
| --- | --- |
| `--launch-grant-path` | 署名済み起動JSONの正規のpath |
| `--launch-grant-sha256` | 読み込むraw byte列のSHA-256 |
| `--issuer-public-key` | 元のhost起動処理が発行した32-byte公開鍵の小文字hex |

元のprocess factoryは、この公開鍵・hash・pathを元のOS起動証跡のargvへ固定する必要がある。
任意の呼出側が選んだ公開鍵だけでは、元タスクからの出所を証明できない。

認証/configの読込前に、ファイルの上限・hash・正規path・credential/runtime/checkoutとの
分離を確認する。Rustの`VerifiedTask3Startup`は署名をstrict検証し、policyの元hash、
request/config/claim/account、開始時刻と期限、参照の形式を照合する。
外側とpayloadは未知field・重複fieldを拒否する。payloadは再serializeせず、署名された元byteを検証する。

nativeのTask3 policy導入には、この検証済み型が必要になる。Core内へ保持し、live確認でも
同じpolicyと期限へ結び付くことを確認する。旧`negi-task-app-server`の引数は変更しない。
native descriptorに`startup=ed25519-sha256-v1`を追加した。

これは起動前の条件であり、同じ子processのアカウント確認・動的challengeへの署名付きadmission・
共有予算・samplingのturn/submission/generation/nonceを証明しない。
署名JSON自体は別OS processへの再利用を防がないため、元factoryの一回限りの起動と
その後のprocess固有のadmissionが必要。`TASK_MODEL_TURNS_ENABLED=false`は保持する。

## 検証と保存

証跡は`D:\NegiTeamsBuild\task3-signed-startup-20261105`。
hostの3件は112.74秒で通過し、署名の元タスクとの一致、秘密鍵が返却されないこと、
一度限りの消費、偽contextの拒否、従来の起動context経路を確認した。
683入力の実行中不変、server noEmitと新試験・依存helperのstrict noEmitも確認した。

最初のhost試験は、合成設定が計画担当の接続方式まで変更したため元の出所照合で拒否された。
元の計画担当を維持し、実行担当に別の合成catalog/profileを設定して修正した。
本体の照合条件は緩めていない。失敗した入力・log・receiptを保持する。

そのhost試験が発行した公開データをRustのfixtureに使い、言語間の署名検証を確認した。
nativeはofflineでコンパイルし、library13件と専用起動口11件、計24件が通過した。
新しい署名試験は7件で、元署名の受理、署名対象byte、別公開鍵/不正署名、権限/アカウント変更、
期限、重複/余分field、raw上限/hashを含む。コンパイルと試験は290.48秒。
全9015 sourceファイル、driver/toolchain、SDKの実行中不変を確認した。Windows PSECや実toolsの合格ではない。

[保存したソース差分](../../tools/negi-task3-source/README.md)は6ファイルの変更と2ファイルの追加を含む。
元の6ファイルへpatchを適用して対象8ファイルを再構成し、コンパイルしたsourceと全byte hashが一致した。
元の混在した改行も保持する。全体のsource/compiler/cacheを複製していない。

同じDのtargetを再利用し、終了時のallocationは7,385,287,528→8,378,868,992B、
増分993,581,464B（約948MiB）。開発用の再コンパイルcacheで、通常利用のログ増加量や配布物サイズではない。
16GiBの外部出力監視、20GiBの空き確保、30分上限とstorage-guardを使い、Dockerは使わなかった。
guardは協調的な事前予約と終了時検出であり、OS quotaではない。

後続の[native接続と実行許可](task3-native-admission.md)で、同じ接続の本人確認・乱数・PIDを署名検証へ結び付けた。
host factory・共有予算・sampling・Windows実機と通常dispatchの受入は引き続き残る。

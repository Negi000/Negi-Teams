# Task3のnative接続と実行許可の記録

2026-11-05のnative側実装。[署名付き起動](task3-signed-startup.md)の後に、
同じ接続でのbackend本人確認と一回限りのchallengeを結ぶ。
host factoryとの実接続・共有予算・sampling所有・Windows実機・通常Taskは未完了。
確認済み32%（9/28）、残19項目、常用未合格を維持する。

## nativeの状態

```mermaid
stateDiagram-v2
  [*] --> Fresh
  Fresh --> Account: 固定backend確認の成功
  Account --> Challenged: 一回限りのnative乱数を発行
  Challenged --> Recorded: 元issuerの署名と全条件が一致
  Fresh --> Poisoned: 切断または期限切れ
  Account --> Poisoned: 重複要求・不正条件・切断・期限切れ
  Challenged --> Poisoned: 重複要求・不正署名・切断・期限切れ
  Recorded --> Poisoned: 重複要求・切断・期限切れ
```

`core/src/negi_task3_admission.rs`の状態は、署名付き起動の検証済み型から作成し、
実際のCoreへ導入した一つのinstanceだけをRPCへ接続する。別に作成した値をCoreへ導入するAPIはない。

既存の固定backend GETが選択アカウントとcached tokenの一致を確認した後、
元の接続ID・account RPCのnonce・backendで確認したIDをCoreへ渡す。
IDはdomainを分けてSHA-256化し、生のIDをこの状態へ保存しない。
単なる`account/read`や読み込んだJWTだけでは、この状態へ進めない。

`task3/admission/challenge`は、nativeが生成する32-byte乱数、実際のPID、元の接続ID、
launch ID、起動署名/policy hash、本人確認のnonceとbackend ID hash、元の期限を返す。
返す前に一回分を消費する。失った応答を再発行せず、重複した実処理で状態を無効化する。

`task3/admission/accept`は、起動時に固定した同じ公開鍵で、
`negi-task3-execution-admission/1`と改行を前置したpayloadの元byte列をstrict検証する。
task/config/request/claim/account/source/authority・起動署名・policy・PID・接続ID・
乱数・本人確認のnonce/hash・期限が一致し、turn数が一つであることを確認する。
payloadは8192B以内、署名は128文字の小文字hex。未知field・重複fieldを拒否する。

受理の試行は署名検証前に消費する。失敗、切断、観測した期限切れで無効化し、
時計が戻っても復活させない。並行要求で複数のchallengeを発行しない。
同じ起動署名を別のruntimeへ再利用しても、新しいPID/乱数の条件に一致しない。

## 記録と実行の区別

受理時は`recorded:true, executionEnabled:false`と記録のhashを返す。
thread/turnの実際の枠取得でも同じ接続の記録を必要とし、元の一thread・一turnの検査を保持する。
しかし`TASK_MODEL_TURNS_ENABLED=false`は解除しない。この記録だけでモデルを開始できない。
失効はTaskの完了や共有scheduler枠の解放、OS processの終了証明ではない。

署名に含む`rootProofSha256`と`sharedClaimSha256`は外部の証跡参照で、nativeでは形式を確認する。
元のhostが、実際のOS起動・同じ子processの接続・元の共有実行枠を独立に認証してから
署名する必要がある。任意のhashを渡すだけで、その元証跡を検証したことにはならない。
現在のhost起動鍵は起動処理内だけに保持するため、後続署名も元factoryの有効範囲へ接続する必要がある。
秘密鍵や署名機能を、任意のHTTPデータ・モデル出力・呼出側のcallbackへ渡して代用しない。

## 本人確認RPCの受付修正

既存のTask3受付では、`account/identity/read`をtyped dispatch前の別経路と誤認して
許可対象へ入れていなかった。実際は通常のtyped経路を通るため、必要な本人確認まで拒否していた。
liveなpolicyと固定64文字の小文字hex nonceだけを通し、実際のbackend呼出は既存の
一回限りのgateで制御するよう修正した。token refreshや別のlogin方式を許可した変更ではない。

account-authの待機列を抜けた後、backend要求を行う直前にも期限・失効を再確認する。
受付時の確認だけで、待機後の期限を延長しない。backend呼出後のtoken/account一致検査も保持する。

## 証跡

packetは`D:\NegiTeamsBuild\task3-admission-challenge-20261105`。
`final-validation.json`、各`check-*/terminal.json`、`patch-reconstruction.json`を参照する。
最初のa1は34件が通過したが、上記の受付漏れを覆っていなかった。
sourceの実際の呼出経路で発見し、専用の回帰試験を追加してa2で再確認した。
最終a2はlibrary15件と専用bin20件、計35件が通過した。コンパイルと試験は349.22秒。
全9016 source、driver/toolchain、SDKの変更なしを確認した。
合成IDと合成署名でnative状態・typed wireを検証し、実アカウントの資格情報は使わない。
Windowsの実際のbackend要求・OS権限・共有予算・通常Taskを合格とした記録ではない。

source/compiler/cache一式のコピーやDockerを使わず、Dの同じtoolchain/target/SDKを使う。
9015ファイルの元sourceと照合し、変更前11ファイル804,281Bだけを保持した。
追加sourceはnative状態の1ファイルで、全9016ファイルとなる。
guardは外部16GiB観測、20GiB空き確保、30分上限、offline、log16MiB上限を使う。
これは協調的な事前予約と周期観測で、OS hard quotaではない。
対象12ファイルの差分再構成は、コンパイルしたsourceと全byte hashが一致した。
同じtargetのallocationは8,378,868,992→8,954,235,128B、増分575,366,136B（約549MiB）。
開発用再ビルドcacheの変化で、通常利用のログ増加量やWindows配布物サイズではない。

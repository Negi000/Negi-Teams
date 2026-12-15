# Task3 Windows本体と起動前失敗の終端

2026-11-05。証跡は `D:/NegiTeamsBuild/task3-sampling-windows-20261105`。
通常Taskのモデル送信・実repoでの完結・利用者受入は未完了。

## 配置と実機確認

Linuxで確認した9017-file sourceからWindows版をコンパイルし、固定package
`D:/NegiTeamsRuntime/task3-win-x64` へ配置した。
package IDは `negi-task3-win-x64-sampling-20261105`、本体は278,997,504B、SHA256は
`fb90d63309557520ae7609dea3a813888769da1e672b8bd724effeb0d066f97f`。
manifestと9件の出典記録を、配置後に独立したmoduleで照合した。

Windows上で既存のMXC capability/enforcement試験2件と起動probe12項目が通過した。
前者はcheckout書込可・network不可の共通policyに対する実機確認で、全policyの合格ではない。
後者は空の合成authを使った署名付き起動・同じ子processの接続・早期RPC拒否・Job-zero確認。
実アカウントやモデルは使用していない。`probe-harness-a1/terminal.json` を参照。

## 起動前失敗で実行枠を解放

native factoryの元エラー、元の実行中Task、元の承認・共有枠・worktree・アカウント参照と、
未起動または署名付きJob-zeroを照合してから、IDを捏造しない失敗結果を保存する。
既存の署名付きfailure記録で結果全体を結び、終端の認証後にだけ枠を解放する。
汎用エラー、複製した診断、結果不明の送信は従来どおり枠を保持し、自動再送しない。

`terminal-check-a3/terminal.json` はserver/対象testの型検査と7件の試験の通過、
入力778件の不変を記録する。native試験4件には、実Windows本体の空auth起動拒否から
失敗確定・枠解放・再起動後の再読取、診断複製の拒否、公開終了証跡の改変検出と復元を含む。
通常完了・結果不明保持・停止時のdrainの回帰3件も通過した。
最初の同時消費、異なる元pending、照合中の各所有元変更の全競合表は未確認。

初回の型エラーと2回目の試験host PATH不足もa1/a2に保持する。
旧a1の実行flagは意図を記録してしまったため、実行証拠に使わない（補足JSONを併置）。

## 次の作業

`TASK_MODEL_TURNS_ENABLED=false` と通常dispatchの未登録は維持している。
この保留はmetadataだけでなくnativeのRPC gateで、本人確認後もthread/start・turn/startを拒否する。
元native接続の固定Taskだけを送信するhostの `execute(signal)` と結果通知を接続したが、
配置したpackageの保留があるため、実モデルではまだ実行していない。
返却IDより通知が先に届く場合をbufferし、両方の元IDを照合してから結果を読む。
矛盾した通知ID・切断・再送・routing変更は結果不明のまま保持する。
元の正常な終端を確認した後の返答形式違反は、同じIDの失敗結果として扱い、
終了と元contextの照合後に通常journalへ渡す。モデル本文からIDや実行状態を採用しない。

`model-turn-check-a3/terminal.json` はserver/対象testの型検査と、最終版の通知7件・既存codec8件、
計15件の通過、入力785件の不変を記録する。追加のnative buildや実アカウント呼出はない。
a1では同じprompt生成の署名付き起動2件も通過したが、完了log転送時のCP932例外でwrapperは失敗した。
元logと入力不変の独立確認を `model-turn-check-a1-observation.json` に保持し、wrapperの正常終了とは扱わない。
a2/a3ではUTF-8を明示し、promptの変わらない署名試験を繰り返さず、変更した通知処理と型を再検査した。
独立レビューで発見した矛盾ID受理を修正し、両方向の拒否を確認した。

次は元Task3だけのnative送信保留を解除・検証し、接続済みアカウントの所有・更新と明示的な
新アカウント参照のcatalog、通常画面の実行経路を接続する。歴史的なTask参照は変更しない。
その後、実repoの一件を編集・固定検証・Review・反映まで通す。
確認項目率32%（9/28）、残19、常用未合格。実機部品の試験を実Taskの完結に数え替えない。

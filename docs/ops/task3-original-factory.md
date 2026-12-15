# Task3の元承認から起動するWindows factory

## 2026-11-05 継続: 実アカウントと同じTask本体のadmission成功

`D:\NegiTeamsBuild\task3-managed-admission-20261105` のa2で、元のmanaged enrollmentを使い、
テスト用の承認済みTask・共有枠・物理worktreeから、同じWindows子processのbackend本人確認、
一回限りのchallengeと署名付きaccept、署名付きJob-zeroを確認した。実モデルのthread/turnは送っていない。
完了したモデル処理を装わず、同じ共有枠を結果不明として保持し、別readerからの再送も拒否した。

初回a1はchallenge段階で失敗し、元Task署名時刻からの5分期限近傍で終了した。
台帳の3回replayを、元要求artifactの前後照合と1回の認証済みledger snapshotへ変更し、
native観測後の完全なscope再検証と重なる先行の再検証を削減した。
ledgerのreplay後の元registration/terminal/anchor、bytes/stamp/parent再確認は保持する。
期限の延長・再起算はない。a1は382.063秒、a2は302.219秒で、通常経路の性能測定とは扱わない。

a2後にrequest全体hash/config全体の終了直前照合を追加した。
要求文脈の変更・config変更・並行closeとwatchdog、計6件は最終コードで通過した。
a2の736入力不変の成功と、その後の引数guardの回帰は別実行である。
独立レビューで最終の配置も確認し、追加指摘はなかった。

回帰childはexit0・6/6だったが、storage-guard wrapperはexit1（budget-overrun）。
原因は保存した合成fixtureのGit領域に対するPRIVATE_STATE_SKIPPEDで、pool計測が不完全だった。
観測できたallocation約8.7MBを全体容量と主張しない。以後このpoolへの追加生成は行っていない。
失敗・成功・合成fixture・profileを保持し、削除/移動や別pathへの同じ生成の迂回はしていない。

nativeモデル実行の保留、preturnの正当な終端/容量解放、sampling所有・retry/queue/cancel、
実tools OS境界、新しい参照鍵領域の保護、認証refresh所有、通常dispatchと実repo受入は残る。
以下は前段の空auth試験の記録である。

2026-11-05のhost側実装。packetは `D:\NegiTeamsBuild\task3-original-factory-20261105`。
実装と検証を区別し、確認済み32%（9/28）・残19項目・常用未合格を維持する。
元Task・共有枠・Git worktreeと空の合成authを使う実Windows試験3項目が通過した。
成功したbackend本人確認・challenge/accept・sampling・通常dispatchは未確認。

## 固定package

`src/server/master/task3RuntimePackage.ts` が `/3` 専用packageのimage/manifest/provenance hashを固定する。
場所は `D:\NegiTeamsRuntime\task3-win-x64`。旧 `/2` v24 manifest/配布先は置換しない。
呼出側・環境変数・HTTPからruntimeのpathやhashを指定する入口はない。
元の9016-file source inventory、build結果、Windows起動probe、Cargo.lock、3patch、LICENSEの
公開出典を含む10file・281,058,328Bを配置した。実行ファイル1本と出典metadataで、
source/compiler/Cargo cache一式の複製ではない。package配置は通常dispatch登録ではない。
各fileのhash、nlink1、物理directory identityを確認し、元fileを変更しない。

## 元の実行scope

`launchTask3NativeRuntime(context)` は、元のpending・稼働中の共有枠・worktree claim・
保護されたaccount authorityと選択元を保持する既存contextだけを受け取る。
startup署名の秘密鍵を受け取れるのは同じmodule内の固定されたfactoryだけ。
既存の公開startup callbackへ秘密鍵や一般署名機能は渡さない。

同じsourceの新しいrun、bootstrap/runtime/evidence/controlを作り、
argvにpolicy/grantの元byte hashと公開鍵を固定してWindows /4監督processから起動する。
新規のTask3 runはD上の元namespaceだけに作り、既存のcredential homeは移動・複製しない。
checkoutとpackage・credential・runtime/evidenceの物理分離も確認する。

同じ子processの元pipeを一度だけleaseへ結び、initializeのdescriptor/runtime/OSを確認する。
host内で生成したnonceによるnative backend本人確認を行い、実IDから元authorityが導く
account referenceと、承認済みprofile・選択元のreferenceを照合する。生のIDを結果へ保存しない。
続いてnative乱数/PID/接続ID/startup/policy/account nonce/ID hash/期限が一致するchallengeだけを使う。

共有枠のhashは、元handleを再認証して実ledgerから読むentryとcapacityから計算する。
OS rootのhashも、固定image・argv・env・credential/task directoryと同じ子pipeを照合した
元 /4 proofから計算する。任意のhashや診断objectを署名権限として受け取らない。
awaitの前後で元pending・source・authority・worktree・共有枠・期限・同じ子pipeを更新確認する。
一つの実行admissionを同じ一時鍵で署名し、nativeのdomain付き受理hashと
`recorded:true, executionEnabled:false`を厳密に照合する。鍵はfactoryの処理外へ保存しない。

## 失効と終了

返す元sessionはinspect/stopだけで、任意RPCやthread/turnを開始するAPIはない。
`TASK_MODEL_TURNS_ENABLED=false`を維持し、元samplingの所有確認を省略しない。
source/共有枠/期限/pendingの失効や異常frameは接続を無効化して停止を要求する。
停止結果は元Jobの署名付きzero receiptと保存された終了証跡の一致を必要とする。

独立レビューで、idle監視の冒頭で同期的に失効した場合の停止漏れを検出した。
`ownedScopeWatchdog.ts`で同期例外・非同期拒否を同じ停止処理へ接続した。
重複refreshを避け、失効時は監視を閉じて停止を一度要求する。停止失敗は終了成功に変換しない。
外側scopeのcallback終了後の再確認で失敗した場合も、保持した元childを停止してから拒否する。

startup失敗の診断は元Errorだけに結び、stage・数値remoteCode・停止確認の有無を返す。
backendの生error・ID・tokenを公開しない。この診断だけでworkflowを完了したり共有枠を解放しない。
provider turn前の失敗を偽のthread/turn IDなしで正式に記録する後続処理は未実装。
失敗run・結果不明の共有枠は保持し、自動再送しない。

## 検証と残作業

重点検証a1は8項目中7項目が通過した。native試験だけが旧adapterのfixtureを選び、
起動前のroute検査に正しく拒否されていた。既存のnative-startup fixtureへ変更したa2は、
実Windows起動・空認証のidentity拒否（-32600）・署名付きJob-zero・共有枠保持まで通過したが、
証跡exportがrun/evidenceを誤参照して失敗した。契約上のrun/out/evidenceへ試験だけを修正した。
最終a3は3項目が通過、242.218秒、全661入力が実行中不変だった。実際のpublicな署名付きexitを
validation-a3/evidenceへ保存した。stageはidentity、native codeは-32600であり、
初期化に失敗した別の経路をこの合格に混ぜていない。実アカウント・モデルturnは使っていない。

a1以後に変わったのは試験fileだけで、native/host runtime codeは同一。
a1のwatchdog3件と元startup署名2件の通過も保持する。一括8項目が全件通ったという記録にはしない。
server noEmitと追加2試験・依存helperのstrict noEmitも通過した。
既存の元launch contextと共有schedulerの回帰試験10項目も全件通過、731.937秒、
同じ661入力の実行中不変を確認した。二重起動、応答不明時の保持/再送拒否、認証元変更、
close、期限/時計巻戻し、role間の共通期限、三roleとresidentの共有枠、署名付き解放を含む。
上記時間は合成の承認/Git/ledger fixtureを含む所要時間で、通常経路の性能合格ではない。
最終集約はpacketの `final-validation.json`。関連Python28fileも前段のsnapshotと後照合で一致したが、
今回の661 typed入力cohortへ含めた全依存固定とは主張しない。

独立レビューは読み取りのみで、前記のidle停止漏れを修正した後、追加の確定指摘はなかった。
自動試験の通過とは別の記録である。失敗したa1/a2のlogと入力hashは保持し、
保持数2→3をretention-review-a3.jsonへ明示した。poolのbyte上限と空き確保は変更していない。

成功handshake、accept ACK欠落、実nativeのadmission成功後の失効とJob-zero、
本物の選択元の接続、sampler/queue/retry/cancellation、実toolsのOS権限、
通常Task・実repoのReview/反映・性能・2repo/10Task/5作業日の常用受入が残る。

今回のguardは同じ共通coordinator、D空き20GiB、768MiB pool、25%余裕、保持数3（上記reviewで2から変更）。
packageの追加予約は実image/provenance/manifestの合計と64MiBから348,167,192Bを算出した。
試験の64MiB予約は従来の同種検証cache約9.1MB、native合成runtime約2.7MB、
Git fixture/log/Node cacheの余裕を含む。協調的な事前予約で、OS quotaではない。
実認証/config/MCP/Vault/Codex履歴、旧source/compiler/cacheは変更しない。


終了時のpackage metadata auditはcomplete、13entries、logical281,058,328B、
unique allocation281,076,232B。guardのpool/receiptは計約42KBで、配布物とは別の量である。
最終native試験と回帰試験のtmp/cache auditもcompleteで、allocationは各約7.65/7.70MBだった。
新規のsource/compiler/cache全体の複製、実認証の変更、削除・移動はない。

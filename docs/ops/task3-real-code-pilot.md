# 実Codexによるコード修正・失敗検証・再検証

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-08。文書の追加に続き、接続済みChatGPTの利用枠を使う実Native workerで、既存コードの回帰修正を試験する。計画と登録承認は開発用fixtureによる合成であり、Ownerの受入、実用CoreのTask、完結Taskの件数には数えない。

## 対象と境界

既存の隔離リポジトリにある `src/shared/backendBadge.ts` で、未知のbackend名が `toString`、`constructor`、`__proto__` などの場合に、通常オブジェクトの継承プロパティを表示メタとして返す問題を再現した。呼出し側が期待する `UNKNOWN_BACKEND_BADGE` やbooleanのusage値を返さない。

既存の隔離リポジトリ、Native package、Node、依存、ChatGPT接続を再利用する。変更許可は上記ソースと、新規 `test/backendBadgeFallback.test.ts` の2ファイルだけ。ネットワークは拒否、実ツールは `apply_patch` と `exec_command`。モデルは既存カタログの `gpt-6.1-sol` / low、実行開始は1回だけ。依存追加、認証変更、API課金への切替、Docker追加は行わない。

`test/helpers/task3PlannerSourceFixture.ts` に、範囲・目的・手順・worker指示を限定したcode QA用オプションを追加した。合成planner/承認を実workerと区別し、従来の文書fixtureは維持する。商品側の権限・起動経路は変更しない。

## 検証の組立て

1. 独立したホストの固定検証で、元コードが継承名のfallbackに失敗することを確認する。
2. 実Codexにソースを読ませ、Node組込みだけの回帰テストを先に作成させる。
3. 実 `exec_command` で失敗を確認してから、実 `apply_patch` で本体を修正する。
4. 同じテストの成功を実コマンド出力で確認する。
5. workerが変更できないホスト側の固定検証で、Object.prototypeの全own名と通常の未知名、空文字、null/undefined、既存3backend、usage整形を照合する。
6. 署名付き工程・実Nativeポリシー・共有枠0件への復帰・元repo/実用Core/認証の不変を照合する。成果はレビューまで保持し、受入・反映をしない。

ライブ出力の観測は診断情報であり、単独では実行権限や試験合否の証拠に使わない。独立固定検証と、元の登録から続く署名付き結果を併用する。

## 作業packetと再現

著作したQAスクリプトは `D:/NegiTeamsBuild/task3-real-code-20261108`。ローカル回帰は `python -B D:/NegiTeamsBuild/task3-real-code-20261108/run.py local`。`real` は接続済みサブスクでモデル要求を行う開発用試験であり、実行済み成果の確認目的で再実行しない。

storage-guardは既存 `D:/NegiTeamsBuild/task3-sampling-windows-20261105/storage-policy.local.json` と共通coordinatorを使う。byte/metadata/世代/空き予約の上限は維持する。ログ上限1MiB、D空き20GiB、全体期限、所有プロセスへの停止要求を設定する。guardはOSハードクォータではなく、別途保護された短い試験TEMPも最後に計測する。

サーバ型検査、変更したfixtureを含む個別TypeScript型検査、従来の登録済み3役ワークフロー1件は成功した。実worker試験の結果は同packetの `final-evidence.json` と、この文書の追記を参照する。

初回の実Task `example-id-08` は、ソース読取と回帰テスト作成まで進んだが、workerのPATHにNodeがなく停止した。`needs-reconciliation`、未受入・未反映としてfixture `D:/NegiTeamsBuild/t3g-qa-20261108/negi-authoring-PYJsTN` を保持する。Coreの計画カタログはその後も利用可能で、元のキー・起動profile・account selectionのhashは一致した。再実行や枠の強制削除はしていない。 [Node実行経路の修正と検証](task3-node-toolchain.md)

初回raw reportの `providerTurns: 0` は正常終端時だけ代入する旧observerの初期値であり、モデル要求0件を意味しない。Native dispatchは1回、実コマンド出力と複数のHTTPS sampling進行を観測した。以後のobserverはdispatch時に計数し、失敗理由の型付き診断を保存する。

Node対応後の試験は、別のfixture `D:/NegiTeamsBuild/t3g-qa-20261108/negi-authoring-Xyq10L` に新規登録した。合成plannerの固定originを使うfixtureのためTask UUID自体は同値だが、authority root・署名鍵・設定SHAは別である。旧設定 `6b3aa20599f62eb4ca9b1d7e8c16b304f17b253441fcc97abd543c8c073b8883` に対し、新設定は `3d80f9aeb52cffa86a773fa86c19ac0d62bfd036901d0d1e3fc79a7ef14f0122`。旧Taskの再実行や未知結果の解除はしない。

この2回目もNodeを見つけられず、元コードを変更しないままworkerは終了した。独立固定検証が不合格を判定し、試験全体は `verification-failed`。元の検証済みschedulerから共有枠0件を確認し、host/accountのdrainは保留なし。PSECのMinimal読取がProgram Filesを含まないため、PATH追加とNode.exeのpinningだけでは不足していた。raw失敗receiptは同じ用途の2世代目として保持し、Node実行成功として扱わない。

## 最終結果：実コードの一巡に合格

最終fixtureは `D:/NegiTeamsBuild/t3g-qa-20261108/negi-authoring-8yeSET`、設定SHA `2b2f7f7420fb4491cf4bd62087bfaed9c87f9051281ec05feeb2672e9bb1f3bc`。既存ChatGPTの `gpt-6.1-sol` / lowで、実Nativeの実行開始はこの独立scopeで1回。最初の2scopeは未再実行のまま保持する。

- 実workerは回帰テストを先に追加し、14件中12失敗・2成功、終了コード1を確認した。
- `backendBadge` にown propertyの確認を追加し、同じテスト14件すべて成功、終了コード0を確認した。
- 元のNative pipeの `commandExecution` 完了通知を、元のobserverによる検証後に観測した。stdoutの文字列やモデルの最終報告だけで合格にしていない。
- workerが変更できない独立固定検証と `git diff --check` の2件が成功。工程はreview、`canAccept=true`、レビューSHA `f6d26739291a1ba951bae2591dd140478612d11bb81a61170693bd7555cb4343`、検証SHA `61b92d23eea83b1d7770d9be8813bd389af73dd41c9c9296a2317914451e2806`。
- 差分は `src/shared/backendBadge.ts` と新規 `test/backendBadgeFallback.test.ts` の2ファイルだけ。元の隔離repoはclean/HEAD/README/本体hashが一致した。元Eの開発repoへこのコード候補を適用していない。
- この最終試験の共有枠は0件へ復帰し、host/accountのdrainに保留なし。Coreの元のレビュー待ちTask、キー・起動profile・selectionのhashも一致した。

QA setupを含む観測時間は約368秒。通常Coreの性能合格を示す値ではない。Nodeの起動を支える基盤修正は通常Coreに反映済みで、コード修正候補は上記fixtureの `settings/worktrees3/task-example-id-08/` から確認できる。 最終集計

## 残る受入

この限定試験だけでR5-3全体を合格にしない。並列作業・同時変更・禁止操作の実行中拒否・部分失敗・未知結果・停止/期限、画像、実スマホ、Drive/Muse、Owner受入/反映、継続常用は別に確認する。常用受入は16/28項目（57%）、残り12項目を維持する。

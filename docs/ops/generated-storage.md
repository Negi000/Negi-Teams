# この開発機の生成物

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

## 2026-11-08 Task3成果からFile Bridgeへの資料化

既存Dのpolicy・共通coordinator・保持5世代・17GiB/96MiB・metadata12,000/6,000・空き予約20GiBを維持し、テスト32MiB（最大入力8MiBのsource/Local/Mockと余裕）、通常8MiB、Chrome64MiBとpolicyの25%余裕でpreflight/runした。新規10cohortは失敗画面1件を保持して2,151,744割当B。Coreは既存5/新規2モジュール・19,156B増。Native/SDK/compiler/依存/Chromeを再利用し、Docker・依存導入・Native再build・source treeのコピーは0件。成果のsnapshot保存はユーザーデータとして扱い、実Taskについては確認画面までで保存確認を送らず、元のFile Bridge8ファイルを保持した。

最終Native poolは35,005,632割当B・1,923entries、Core-scaleは47,205,280B・5,407entries。両metadata計測はcomplete・割当不明/外部hardlink/特殊entry/issueは0。retentionはdry-runのみで既存用途の枠超10件・当変更用途0件、retentionによる削除・移動・圧縮0件。Core/Task/Vault/Git/認証/本人確認run/private build homeを含むD全体の容量ではなく、guardはOSハードクォータではない。 [実装・検証・切戻し](task3-file-bridge.md) · 集計

## 2026-11-08 通常Coreのサブスク接続復帰

既存DのNative/Core-scale policy・共通coordinator・保持5世代・17GiB/96MiB・metadata12,000/6,000・空き予約20GiBを維持した。通常工程8MiB、Chrome工程64MiBと25%余裕でpreflight/runし、新規6cohortは失敗stage1件を保持して836,304割当B。Coreは5モジュール・7,292B増。導入済み依存・Chrome・Native/SDK/compilerを再利用し、Docker・Native再build・source/SDK/cache treeの複製は0件。

最終Native poolは32,853,888割当B・1,748entries、Core-scaleは47,205,280B・5,407entries、両metadata計測はcomplete・割当不明/外部hardlink/特殊entry/issueは0。retentionはdry-runのみ、既存用途の枠超10件・当変更用途0件。削除・移動・圧縮0件。認証/authority/本人確認runなどの保護データは走査・cache化しておらず、Core/Task/Vault/履歴/private build homeを含むD全体の容量ではない。guardはOSハードクォータではない。 [実装・検証・切戻し](subscription-startup-restore.md) · 集計

## 2026-11-08 スマホ用Muse回答フォームの保存

既存DのNative/Core-scale policyと共通coordinator、保持5世代、17GiB/96MiB・metadata12,000/6,000・空き予約20GiBを維持した。通常工程8MiB、Chrome工程64MiBと25%余裕でpreflight/runし、新規9cohortは失敗2件も保持して740,432割当B。Coreの変更は2モジュール・1,432B増。導入済みChrome/依存/Nativeを再利用し、Native再build・SDK/compiler/source/cache tree複製・Docker追加は0件。元の認証・Task・File Bridge資料は移動・削除していない。

最終Native poolは32,017,584割当B・1,693entries、Core-scaleは47,205,280B・5,407entries、両metadata計測はcomplete・割当不明/外部hardlink/特殊entry/issueは0。retentionはdry-runだけで既存用途の枠超10件・当変更用途0件、削除・移動・圧縮0件。Core/Task/Vault/認証/履歴/private build homeを含むD全体の総量ではなく、guardはOSハードクォータではない。 [実装・確認・切戻し](mobile-muse-result.md) · 集計

## 2026-11-08 実コード検証とNode/PSEC実行環境

既存のDのNative/Core-scale policy、共通coordinator、17GiB/96MiB・metadata12,000/6,000・同用途5世代・空き予約20GiBを維持した。Native source/compiler/SDKを共用し、offlineの同じtarget cacheでビルドした。最初の本体buildの実測一時ピーク増加207,028,517Bを基に、warmなWindows再buildは追加1GiBと25%余裕を予約し、共有監視対象の既存24GiB上限も維持した。監視対象の論理量は18,455,116,342→18,885,077,299Bであり、物理割当の差や回収量ではない。

PATH追加版21ファイル/281,456,640割当Bと、最終Node Read/起動設定版23ファイル/281,505,792割当Bを、それぞれ1個だけDへ配置した。新規固定package2個を保持し、旧Git版も切戻し用に保持する。SDK/compiler/Native source treeの版ごとの追加複製、Docker追加、依存の追加導入は0件。Task用の隔離作業先は、これらと別の保護データとして扱う。Core本体の追加は1,262B。

実コード試験の3scopeを保持した。最初はNode不足から未知終端、次はPSECによるNode拒否で独立検証不合格、最後は実テスト12失敗→修正→14成功、独立固定検証2件、レビュー可能・最終scopeの共有枠0件に到達した。最初の未知結果の解除や同じscopeの再実行は0件。SDK指定漏れ、stderr混在文字コードと不十分な起動証拠、Nodeのroot lstat拒否を含むPSEC probeの3失敗も保持し、同じ用途の4/5世代以内で実PSECの成功に到達した。

最終Native poolは31,277,152割当B・1,512entries、Core-scaleは47,205,280B・5,407entries。poolのmetadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-run、既存用途の超過候補10件、当変更用途0件。retentionによる既存生成物の削除・移動・圧縮は0件。Task/Vault/認証/Git/private build homeを含むD全体の容量ではなく、それらは走査・cache化しない。guardはOSハードクォータではない。 [結果と切戻し](task3-node-toolchain.md) · 全receipt/容量集計

## 2026-11-08 選んだ計画履歴の読取を並行する

既存Native/Core-scaleのD policy・coordinator・保持枠・byte/metadata・空き予約を維持し、署名付き大規模fixtureとSDK/compiler/依存/Nativeを再利用した。Docker追加・元repoやSDK/Native PEの複製・履歴移設は0件。新規の現行traceはCore-scaleに1,495,040割当B。Native側はbaseline94,208B、型検査/36件20,480B、20回ずつの比較73,728B、stage73,728B、反映と旧2モジュール/manifest/runtime/receipt152,272B、通常再起動後8,192B。実用Coreは2,182B増。

最終Native poolは15,217,400割当B・1,132entries、Core-scaleは47,205,280割当B・5,407entries。両方complete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-runのみで、既存用途の枠超候補10件、当変更用途0件。削除・圧縮・移動は0件。保護された試験TEMP・ユーザーTask/File Bridge/Coreを含むD全体の総量ではなく、guardはOSハードクォータではない。 [実装・測定・切戻し](planning-overview-overlap.md) · 集計

## 2026-11-08 実用CoreでFile Bridgeを有効化

既存DのNative/Core-scale policyとcoordinator、保持枠5・byte/metadata上限・空き予約を維持した。SDK/compiler/Native PE/依存を再利用し、Docker追加・既存source/auth/Vaultの移動は0件。実用Coreは2ファイルを反映して1,271B増。無効なFile Bridgeのstatusを503と予想したbaseline失敗は4,096割当Bで保持し、実応答404に観測を訂正した。成功baseline33,024B、型検査/構文/52件20,480B、stage24,944B、反映と旧配布物/manifest/runtime/receipt/起動JSON107,472B、画面/API421,888B、再起動後8,192B。

新規の永続ユーザーデータは `D:/NegiTeamsData/FileBridge` が17,248割当B・5,020 logical B・23entries、`FileBridgeInbox` が4,208割当B・995 logical B・3entries。合成テキストとPNGだけを準備し、管理cacheとは区別して保持する。元repo・Codex履歴・認証を資料としてコピーしていない。

最終Native poolは14,794,792割当B・1,076entries、Core-scaleは45,710,240割当B・5,403entries。上記2ユーザーフォルダを含め各metadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-runのみで、既存用途の枠超候補10件・今回用途0件。削除・移動・圧縮0件。保護された試験TEMPを含むD全体の容量ではなく、guardはOSハードクォータではない。 [操作・検証・切戻し](core-file-bridge-profile.md) · 最終集計

## 2026-11-08 実用Coreの標準ホームと依頼への入口

同じDのNative/Core-scale poolとcoordinatorを使用し、既存依存・Chrome・SDK・Native PEを再利用した。実用Coreは2モジュールの変更で合計969B増。Docker・依存の追加導入・SDK/Native PE/元repoの複製は0件。baselineの観測誤り2件、Pythonラッパー1件、Core画面確認の誤り3件とgatewayの実不備1件の失敗receiptを保持した。成功した型検査・関連29件の最終runは16,384割当B、最終のPC/gateway画面と照合は581,632割当B。

4件のCore画面確認の失敗を残したまま、修正したgateway導線を検証するため、Native poolの有限保持枠だけ4→5へ変更し、旧policyを作業packetへ保存した。17GiB・12,000entries・空き20GiB・25%余裕と共通coordinatorは不変。用途変更や失敗slotの再利用による回避はしていない。最終Native poolは14,174,696割当B・1,012entries、Core-scaleは45,710,240割当B・5,403entries。両方complete、割当不明・外部hardlink・特殊entry・issueは0。retentionはdry-runで、既存用途の保持枠超候補10件、当変更の用途は0件。削除・圧縮・移動は0件。保護された共通試験TEMPやユーザーTask/Vaultを含むD全体の総量ではなく、guardはOSハードクォータではない。 [操作・検証・切戻し](task3-core-home.md) · 最終集計

## 2026-11-08 S03の固定ブラウザ検証

既存の合成PNG・HTML・配布Core・Playwright/Chromeを再利用し、新しいDの検証コマンドを通常のWindows固定検証経路で4ケース実行した。管理成果は61,224割当B、設定どおりの相対コマンド確認は12,288割当B。短い所有記録用の保護試験領域 `D:/NegiTeamsBuild/t3g-qa-20261108/s03v-eb304b07e845` は528,192割当B。既存repoはread-only researchのCWDとしてだけ使い、Gitコミット・source/SDK/Native PE/依存の追加コピー・Docker追加・Core書換えは0件。Dの検証スクリプトは著作したソースで、管理poolの生成cacheと区別する。

最終Native poolは12,321,864割当B・897entries、上記保護試験領域は68entries。各metadata計測はcomplete、割当不明・外部hardlink・特殊entry・issueは0。byte・metadata・同用途世代・空き予約、共通coordinatorは不変。retentionはdry-runのみで、既存生成物の削除・圧縮・移動は0件。D全体の総量ではなく、guardはOSハードクォータではない。 [証拠・再現・実送信の承認対象](task3-s03-real-image-pilot.md)

## 2026-11-08 履歴の前後監査を同じ短命プロセスで実行

既存のNative/Core-scale policyと共通coordinatorを維持した。既存の署名付き大規模fixture、依存、Coreを再利用し、Native PE・compiler/SDK・依存の追加コピー、Docker追加は0件。型検査と132件は40,960割当B、compiled局所比較は135,168B、stage221,184B、反映と旧3ファイル/manifest/runtime/receipt299,728B、再起動後の照合4,800B。別途、現行の読取内訳のtrace1,499,136BをCore-scaleに保存した。保護された共通試験領域はこれらのpool計測と区別する。Coreの追加は1,905B。

最終metadata計測はNative pool12,248,352割当B・867entries、Core-scale pool45,710,240割当B・5,403entries。両方complete・割当不明/外部hardlink/特殊entry/issueは0。retentionはdry-run、削除・圧縮・移動0件。byte・metadata・同用途世代・空き予約の上限は不変。D全体の総量ではなく、guardはOSハードクォータではない。 [実装・検証・切戻し](task3-stage-audit-observation.md)

## 2026-11-08 結果操作の工程表示

既存のNative pool・Core-scale poolと共通coordinatorを使用し、保持枠・byte上限・metadata上限・空き予約は変更していない。型検査の設定名誤り、テストfixtureの不足、ブラウザの応答喪失fixtureの誤りを含む失敗receiptを保持し、最終の28件・型検査・PC/スマホ幅検証が成功した。4モジュールの反映で実用Coreは5,964B増、437ファイル・282,487,880B。Native PE・compiler/SDK・依存の追加コピー、Docker追加は0件。

最終metadata計測はNative pool11,546,512割当B・817entries、Core-scale pool44,211,104割当B・5,399entries。両方complete・割当不明/外部hardlink/特殊entry/issueは0。retentionはdry-runのみ、削除・圧縮・移動0件。保護試験領域・共有依存・稼働中Core/Native・ユーザーTask/Vault/authを含むD全体の総量ではなく、guardはOSハードクォータではない。 [証拠と切戻し](task3-result-operation-progress.md) · 最終集計

## 2026-11-08 Gitが別volumeにある反映の準備

同じNative poolの17GiB・metadata12,000件・同用途4世代・空き20GiB、Core-scaleの96MiB・6,000件・5世代・空き20GiBを維持した。coordinatorも共用。source/SDK/compiler/Native PE/依存の新しい複製・Docker追加0件。元repo・registered projectを別に作る方法は採らず、target-volumeの退避を維持するNative sourceの小さな差分と、旧tupleの互換readerを更新した。

baseline344,064割当B、試験は構文誤り57,480B・元のrollback時刻契約より強いassert16,520B・source/log hashを照合した成功再利用と1件再検証8,568B、実D/E readonly probe8,192B、stage339,968B、反映と旧6ファイル/manifest/runtime参照324,304B、通常再起動後の確認103,576Bを保持する。稼働中の試験とのprobe preflightは同じcoordinatorで拒否され、実行中の試験が終わるまで待った。別用途・別coordinator・失敗slot再利用による迂回は行っていない。保護された合成fixtureはDの短い既存試験rootを使い、pool計測に含めていない。

実用Coreは6ファイルを反映し2,154B増、436ファイル・282,481,916B。Native PEは不変。元D/Eに書込みを行う試験はまだ実施せず、Ownerレビュー対象のREADMEも未受入・未反映で保持する。通常起動と既存アカウントを維持した。

最終metadata計測はNative pool9,923,696割当B・721entries、Core pool44,211,104割当B・5,399entries、両方complete・割当不明/外部リンク0。retentionはdry-runのみ、削除・圧縮・移動0件。分類済みpool外の共有依存、保護されたfixture、ユーザーデータ、稼働中のCore/Nativeを含むD全体の総量とは区別する。guardはOSハードクォータではない。 [実装・証拠・切戻し](task3-git-volume-application.md)


## 2026-11-08 自己完結Gitと大きな本文レビューの実用Core反映

既存のDのNative poolとCore-scale poolを共用し、source/compiler/SDK/Native PEの追加コピー・依存導入・Docker追加を行わなかった。新しいGit方式の4モジュールと、本文レビュー/反映captureの3モジュールを順次反映。実用Coreは434/282,452,512Bから436/282,479,762Bとなり、合計27,250B増。直近3モジュールの増加は5,712B。各旧モジュール・manifest/runtime参照を保持する。

旧Native不合格2Taskは再実行せず、新しい実サブスクTaskがREADME16行追加・固定検証合格・レビュー待ちまで到達した。初回の画面observerは旧16KB previewでcanAccept=falseを検出し、4,096Bの失敗証拠を保持。修正後の実用Core画面確認は331,776割当B。PC/スマホ幅の4画像・hash不変・書込み0・未受入を確認した。worker/登録repo/Task/VaultはDの保護されたユーザーデータで、poolのcacheとして削除しない。

Core-scaleの有限保持枠だけ3→5へ変更し、96MiB・metadata6,000件・空き予約20GiBを維持した。Native poolは17GiB・metadata12,000件・空き20GiBを維持し、レビュー試験の同用途失敗3件を残してエラー文assert1件を訂正するため、有限保持枠だけ3→4へ変更。用途名変更・失敗slotの再利用を行わず、旧policyと理由を作業packetに保存した。通常ホスト/型/本文/capture18件の成功済み証拠をsource/log hashで再利用し、残り1件だけ再確認した。通常起動のready前に接続した4,096Bの照合失敗も残し、同じCoreのreadyを待ったreadonly確認が103,552Bで成功した。

最終metadata計測はNative pool8,721,024割当B・626entries、Core pool44,211,104割当B・5,399entries、両方complete・割当不明/外部リンク0。retentionはdry-runのみ、削除・圧縮・移動0件。この値は分類済みpool内のもので、保護試験領域・既存共有build/依存・稼働中Core/Native・ユーザーデータを含む全D容量とは区別する。guardはprospectiveな協調制御であり、OSハードクォータではない。

実Taskの登録元はD worktree/E Git管理領域のため、既存Nativeの同一volume制限による反映保留が残る。全D合成試験の反映・取消成功を、実TaskのOwner受入や反映成功に数えていない。 [実装・検証・容量要約・切戻し・残作業](actual-core-readme-trial.md)


## 2026-11-08 NativeのGit参照と実用Coreの更新

既存の `D:/NegiTeamsBuild/task3-sampling-windows-20261105/storage-policy.local.json` を使用し、17GiB・metadata12,000件・同用途3世代・空き予約20GiB・margin25%を維持した。既存のNative source、compiler、SDK、Cargo targetを共用し、依存のダウンロード・SDK/source/compilerの版ごとの複製・Docker追加を行わなかった。pool外の共有target等には既存24GiB論理容量・空き20GiB・ログ16MiBの監視を使用し、OSハードクォータとは区別した。

Native buildのコマンドと入力再照合は成功したが、新規試験HOME内の `.codex` をguardが計測せず、元receiptは `PRIVATE_STATE_SKIPPED` の失敗として保持した。中身を読まず、終了済みprocessとcanonical/非reparse/同一volume・inode一致を確認し、試験HOME全体を `D:/NegiTeamsBuild/task3-git-toolchain-20261108/private-build-home` へ保護した。回帰の最初の8失敗は長いTMPでGitがworktreeを作れなかったもので、失敗fixture全体も `D:/NegiTeamsBuild/t3g-qa-20261108/failed-a1` へ保全した。元receipt/logは不変で、元path-bound証拠の再生には元パスへの復元が必要。これらの内部容量は未計測であり、総量や回収容量を確定しない。保護先をpolicyへ追加し、byte/generation上限は変更していない。

新Native PEはcacheのhardlink2本から1回だけ、別の固定 `D:/NegiTeamsRuntime/task3-win-x64-git-20261108` へコピーした。旧packageは保持し、唯一の新packageは19ファイル・281,418,748論理B・281,456,640割当B、リンク/割当不明0。OS試験のloader指定漏れによる失敗後も、同じ候補inode/hashを再利用し、追加PEコピー0件で成功した。新packageのprovenanceに今回の成功・元guard失敗と照合を記録する。

Native pool最終は7,415,272割当B・424エントリ、metadata計測complete、リンク/割当不明0。baseline1世代、単体probe3世代、build1世代、OS試験2世代、package配置・source切替各1世代、型/回帰2世代、Coreのstage/adopt/check各1世代、既存Taskのreadonly切り分け1世代を保持する。単体probeの3世代上限に達しており、再生成しない。実Coreのcompiled module1件とmanifest/runtime参照の旧版を退避し、実Coreは431B増。Native pool内のpublic evidenceはcache/scratch、稼働中のCore・新旧Native・ユーザーTask/Vault・保護試験領域は利用中の消費先として扱う。

実計画と実行は既存のCore-scale policyの同用途として追加した。プール最終43,786,968割当B・5,366エントリ、complete。実行はGit起動成功後に外部Git管理先のRead制限で編集前に停止し、変更0件・固定検証不合格を保持する。`actual-core-trial-execute` は既存2世代と今回の1世代で上限3に達したため、用途名変更や失敗削除で迂回しない。削除・圧縮は0件。移動は上記の新規生成試験領域2件だけで、既存の認証・Codex履歴・MCP・Vaultを移していない。 [修正・証跡・切戻し](task3-git-toolchain.md)

## 2026-11-08 実用Coreの最初の実プロジェクトとTask

同じDの96MiBプール・metadata走査6,000件・同用途3世代・空き予約20GiB・共通coordinatorを使用した。実用Coreのproject/Vault/Taskは `D:/NegiTeamsData` の保護されたユーザーデータで、生成cacheではない。ここへの追加ピークも申告したが、guardのpool計測やOSハードクォータには含まれない。元Eのdirty workをcommit/stashせず、Gitオブジェクトを共有するdetached worktreeをDへ1つ作った。追跡534ファイル・Git blob13,652,687B。依存/SDK/compiler/Runtimeの複製、Docker追加0件。

実repo worktreeの準備に追加24MiBを各回申告し、最初のCRLF比較失敗4,096Bと、同じworktreeの再照合8,192Bを保持する。Vaultは追加4MiBずつで、保存後の戻り値の読取誤り12,288B、作成済みtargetへのpreview拒否4,096B、署名付きcreated状態のreadonly再照合12,288B。同用途3世代に達したため追加生成を止める。初回project保存は追加4MiBで16,384B。保存記録と旧2担当の準備は追加40MiBで47,744B。五設定は追加4MiBで86,680B。

実計画は追加8MiBで9,136B。実装と検証は追加40MiBずつを申告した。監視側の状態名の誤りによる停止は62,184Bで、監視コードとTask開始応答を保持する。監視Nodeだけ停止し、同じTaskを再開せず観測を引き継いだ2件目は21,560B。モデルの変更0件・固定検証不合格を保持してassertも不合格となった。Coreの通常起動JSON更新は追加1MiBで5,160B。再起動後の実CoreのPC/スマホ幅の確認は追加20MiBで380,928B。既存Chrome/Playwright・本番依存を使用した。Dのプール外の作業用スクリプト11件は42,496B。

最終プール43,706,920B・5,344エントリ、metadata計測complete・リンク/割当不明0・running0。開始43,036,184B・5,249エントリから670,736B・95エントリ増。204世代のretentionはdry-runのみ、削除/圧縮/移動0件、容量/世代上限の拡張0件。実worktreeのmetadata観測は14,848,136B、worker用 `setup/worktrees3` は14,729,856Bの割当を読めたが、private stateを意図的に省いたため両方incompleteで、総量や回収可能量とは数えない。保護されたprivate stateを計測完了のために読み直さない。

Coreキーと既存selectionは保持し、起動JSONだけをindexed/saved-setupへ更新した。旧JSONを切戻し証拠として残す。通常起動と実接続を維持し、未受入の不合格Task・worker worktree・元repo worktree・Vault・署名記録を保持する。NativeのGit参照の不備を特定したが、このターンはNative buildと新packageの作成を行っていない。既存Native packageとbuild cacheは次の修正の消費先として保持する。

project保存 · 計画 · 実行と不合格 · 再起動後

## 2026-11-08 プロジェクト切替時の未送信入力を分ける

同じDの96MiBプール・metadata走査6,000件・同用途3世代・空き20GiB・共通coordinatorを使用した。既存ChromeとPlaywright、TypeScriptと依存を共用し、Docker/Native/依存追加0件。認証・Vault・Codex履歴・合成履歴のコピー0件。未送信入力はページ内のメモリーのみで保持し、永続保存は増やしていない。

旧版の再現と新版の画面確認に追加20MiBをそれぞれ申告し、208,896Bと401,408B。1モジュールのコンパイルは追加512KiBで57,960B。HTTP6件・型検査は追加4MiBで8,192B。実用Coreへの反映と旧1ファイル・manifest・runtime参照の退避は追加1MiBで144,080B。再起動後の実接続確認は追加20MiBで413,696B。全6run成功、割当不明/容量超過0件。Dのプール外の作業用スクリプト5件は21,830Bで、OSハードクォータには含まれない。

最終プール43,036,184B・5,249エントリ、metadata計測complete・リンク/割当不明0・running0。開始時41,801,952B・5,201エントリから1,234,232B・48エントリ増。191世代のretentionはdry-runのみ、削除/圧縮/移動0件、容量/世代上限の拡張0件。`subscription-reconnect-real` は今回で3世代に達したため、同用途の追加生成は止める。利用中のCore・配布候補・依存・ランタイム・ユーザーデータは保持し、空き枠作りの削除を行わない。実用Coreは再接続済み、今回の試験serverとChromeは終了した。外側のbrowser一時領域や常用データをハードクォータで制限するものではない。

再現 · 画面操作 · 反映と退避

## 2026-11-08 固定の保存監査helperの起動負担を減らす

同じDの分類済みプールを使用し、保存容量96MiB・metadata走査6,000件・同用途3世代・空き予約20GiB・margin25%と共通coordinatorを維持した。元の合成履歴・認証・Vault・Codex履歴をコピーしていない。Docker・依存ダウンロード・Nativeコードの追加/複製0件。固定Python helperの7起動でsite初期化を省き、監査と保護の条件を維持した。

既存履歴の追跡1世代は1,499,136B。試験は追加40MiBを各回申告し、3世代を保持する。最初の132件と次の64件は古いテストhookによる同じ失敗を記録し、修正後の6件と型検査は成功した。3世代に達したため、空き枠作りの削除や用途名変更は行わない。コンパイルは追加512KiBずつを申告し、4モジュール77,824B、進捗値を含む5モジュール90,112B。既存compilerを共用し、最終コンパイルでもサーバーの型診断0件を確認した。

比較は追加4MiBずつを申告し、子Coreの出力先の保護で停止した初回28,672Bと、成功した比較330,720Bを保持する。反映と旧5ファイル・manifest・runtime参照の退避は追加1MiBを申告し172,752B。実用Coreの再接続を既存Chromeで確認する試験は追加20MiBを申告し413,696B。キー・起動JSON・既存選択JSONは不変で、秘密を成果物に保存していない。配布物は434件、153B増。今回のD上の作業用スクリプト8件はプール外に28,569Bあり、OSのハードクォータの対象ではない。

最終プールは41,801,952B・5,201エントリ、metadata計測complete・リンク/割当不明0・running0。開始時39,127,600B・5,089エントリから2,674,352B・112エントリ増えた。185世代のretention確認はdry-runのみ。削除・圧縮・移動0件、byte/generation上限変更0件。常用Coreを再起動して接続済みを維持し、試験Core・Chromeは終了済み。外部依存・ランタイムと常用Coreのデータを利用中の消費先として保護する。切戻しは実装報告に記録した旧5ファイルとmanifest/runtime参照を使い、認証やTaskを巻き戻さない。

比較 · 反映と退避 · 実接続

## 2026-11-07 保存済み接続の1操作復元を反映・実接続で検証

同じDプールの96MiB・同用途3世代・空き予約20GiB・margin25%・走査6,000件と共通coordinatorを使用。3モジュールのコンパイルに追加512KiB、模擬browser試験に各20MiB、実用Coreへの反映と切戻し保存に1MiB、実接続のbrowser試験と移動先の読取確認に各20MiBを申告してguardで実行した。静的アイコン配信がなかった最初のbrowser試験の失敗は保持する。Coreキー・起動JSON・既存の選択JSONは比較だけで、レシートや生成物に秘密を書かない。 ステージ · 模擬画面 · 反映 · 実接続 · 移動先

配布物は434ファイルのまま1,627B増。Docker・依存ダウンロード・Nativeコードの追加と複製は0件。Dのプール外の作業用スクリプト6件は28,265B。最終プールは39,127,600B・5,089エントリ、metadata計測complete・リンク/割当不明0・running0。開始時37,107,432B・5,032エントリから2,020,168B・57エントリ増加した。175世代のretention確認はdry-runのみ、削除・圧縮・移動は0件。byte/generation上限を変更していない。実用Coreは接続済みを保持し、試験用のChrome・component serverは終了済み。一時browserプロファイルと常用Coreの書込みをOSのハードクォータで制限するものではない。

## 2026-11-07 初回設定からTask3へ進む導線の検証と反映

分類済みプールの走査件数6,000、保存容量96MiB・同用途3世代・空き予約20GiB・margin25%と共通coordinatorを使った。3モジュールのコンパイルは追加512KiBを申告し、212,992B・11エントリ。通常Core/ChromeのPC・スマホ幅の導線試験は追加20MiBを申告し、442,368B・9エントリ。実用Coreへの反映と3旧ファイル・manifest・非secretなruntime参照の切戻し保存は追加1MiBを申告し、295,632B・10エントリ。Docker・依存・Nativeコードの追加や複製は0件。作業用スクリプト4件はプール外のDに18,760B。 ステージ · 画面 · 反映

最終プールは37,107,432B・5,032エントリ、計測complete・リンク/割当不明0・running0。開始時36,156,440B・4,999エントリから950,992B・33エントリ増。169世代のretention確認はdry-runのみ。全4重複コピーと成功/失敗証拠を保持し、削除・圧縮・移動は0件。旧削除依頼は撤回済みで、遅れて承認が届いても実施しない。実用Coreは再起動を保持し、試験用Core・Chromeは終了済み。試験用Coreの一時状態と常用Coreの書込みをOSのハードクォータで制限するものではない。

## 2026-11-07 分類済みプールのmetadata走査件数を見直す

`maxEntries` は保存容量の上限ではなく、`measure/pool_state` のmetadata走査を打ち切る件数。skillの `references/policy.md` は “do not silently raise it on unclassified existing trees” としている。現行プールを再監査し、166世代すべてのmanifestと用途・パス・scratch分類の束縛が有効、137 completed・29 failed・running0、4,999エントリ・36,156,440B・計測不完全0・リンク/割当不明0を確認した。

この分類済み範囲を引き続き計測できるよう、同じlocal policyの `maxEntries` だけを5,000→6,000へ変更した。約20%のmetadata走査余地で、対象ルートは増やさない。保存容量96MiB・同用途3世代・空き予約20GiB・不確実性25%・共通coordinator・保護範囲を維持する。未分類の木で走査を増やしたものではない。旧4コピーの削除提案は撤回し、削除・圧縮・移動を一切行わない。過去の記録で「5,000エントリの上限」と記した値は当時の走査設定であり、ディスク上のハードクォータを意味しない。

## 2026-11-07 実用Coreの作成・起動とアカウント接続

利用者の承認に基づき `D:/NegiTeamsData/Core`・`setup`・`core-launch.json` を作成した。これらと既存認証・照合元はユーザーデータで、生成cacheではない。既存policyのprotectedRootsへ `D:/NegiTeamsData` と `D:/NegiTeamsRuntime` を追加した。96MiB・5,000エントリ・用途別3世代・共通コーディネータ・空き20GiBの上限は変更していない。

実用Coreは既存の配布物を434ファイル・282,445,971Bとして利用する。更新11ファイル、追加3、増分8,856B。本番依存96件、約262MiBの本人確認用ランタイム、既存の実行用・planner用Nativeコードを共用した。依存ダウンロード・Native実行ファイルの複製・Docker追加は0件。共用先は `D:/NegiTeamsData/Core/runtime.json` に記録する。本人確認コードは `E:/Negi-Teams/ebi-team/tools/negi-account-runtime`、実行用は `D:/NegiTeamsRuntime/task3-win-x64`。配布物と `D:/NegiTeamsBuild/windows-core-release-qa/generated/windows-core-install/99e619ff772e0a7e7c9ce41275b8b1e03d9a857e6c5c25e924b3981901c1a18f/payload/app` の本番依存も実用Coreの消費先であり、旧テスト名・generated名だけで削除対象にしない。

承認計画の適用は追加64KiBを申告し、レシート用スロット4,672B。差分反映は追加1MiBを申告し、旧8ファイルとmanifestを含む切戻し証拠475,136B。起動構成は追加64KiBを申告し、レシート8,192B。private領域の起動スクリプト類を修正し、検証器の416Bのassetsメタデータを追加した。本機の起動時はデータ先をDに固定し、Nodeのcompile cacheとPython pycを無効にする。常用データ・ログ・CLIによる通常の認証更新・モデルの履歴は生成プールのOSハードクォータでは制限されず、別の保護対象として扱う。 作成 · 反映と退避

ブラウザーの一時状態などを含む追加20MiBを各回申告した。実用Coreの入口・モデル一覧の記録274,432B、未設定のaccount runtimeによる再接続の停止4,216B、設定後の再接続127,472B。固定応答の試験スクリプトがモデル欄を読み違えた停止は4,224Bで、要求前だった。修正後の実応答記録は119,344B。Coreキー・既存選択JSON・照合用メタデータを維持し、認証情報は報告へ保存していない。Coreは最後の起動を維持しており、候補・依存・Runtimeは利用中。 実入口 · 再接続 · 実モデル応答

初回設定の合成probeは追加20MiBで380,928B。catalogの最初の13件は追加1MiBで4,096B、17件の再試験は追加8MiBで4,096B。コンパイルは追加256KiBずつで159,744Bと200,704B。合成の担当設定UIは追加20MiBずつで20,480B・471,040B・401,408B。最後の画面試験は履歴件数のassertで停止しており、同用途3世代に達したため再生成を止めた。失敗の全スロットと `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-initial-model-picker-y2Nfq4` の合成状態は保持する。空き枠を作るための削除・用途名変更・上限拡張はしない。

最終プールは35,402,776B・4,957エントリ、計測完了。開始時32,742,592Bから2,660,184B増えた。全件の割り当て測定に不明なファイルはなく、retention確認はdry-runだけ。残りは43エントリで、次の生成前に同じpolicyで再評価する。退避・認証・履歴・失敗証拠は削除しない。次回の候補更新ではCoreを安全に停止し、元ファイルを保持してmanifestを再照合し、private起動設定のmanifest参照を更新してから再起動する。初回作成コマンドを再実行してキーを作り直さない。

## 2026-11-07 起動プロファイルの段階を指定する

Dの既存96MiBプール・5,000エントリ・用途別3世代・共通コーディネータ・空き20GiBの予約を維持した。関連23件は追加1MiBを申告し、割り当て4,096B。3ファイルのステージには追加128KiBを申告し、割り当て24,576Bだった。Coreの試験は一時状態とログを含む追加16MiBを各回申告し、4起動の確認は29,848B、元の受付JSONと回答HTMLを加えて確認した1起動は22,520B。ログはメモリー内64,000文字に制限し、失敗時だけ試験用キーを伏せて保存する。今回の失敗は0件。 23件 · ステージ · 4起動 · 受付の再読取

既存の合成履歴は複製・移動せず、元ファイル6件のhashは不変。試験用Core・空の接続先・起動プロファイルは各スロットに隔離した。実用の認証情報・Vault・Codex履歴は生成cacheに含めない。Dのプール外に置く作業スクリプト3件は15,168Bで、こちらもOSのハードクォータでは制限しない。

最終プールは32,742,592B・4,839エントリ、計測完了。開始時32,661,552Bから81,040B増えた。今回のCore・候補を参照するNode/Pythonプロセスは0件。用途別世代数とエントリ数を保持し、自動削除・容量枠の拡張は行わない。現在は候補へ未反映のため、配布候補の切戻し対象はない。採用時は3ファイルのhashとmanifestを照合し、旧ファイルを保持する。

## 2026-11-07 過去の計画受付を並行検証する

同じDの96MiBプール・5,000エントリ・用途別3世代・共通コーディネータ・空き20GiBの予約を維持した。既存の1,000受付・10,000イベントの合成履歴は読取だけで使い、複製・移動・修復しない。元ファイル6件は記録済みhashと一致し、比較前後も不変だった。Coreの新規作成計画と431ファイルの配布候補を保持し、Docker・依存パッケージ・ランタイムの追加は0件。

関連73件は一時状態を含む追加40MiBを申告し、終了コード0、スロットの割り当て4,096B。ステージ用のコンパイルは追加256KiBを申告し、2モジュールなど126,976Bだった。HTTP比較は追加4MiBを申告し、最初の検証器未登録による停止は4,096B、修正後の比較結果は12,288B。失敗証拠は保持する。追加の作業スクリプト3件はDのプール外に13,531Bあり、作業用のソースとして使う。プール外の一時状態・プロセス・これらのスクリプトをOSのハードクォータで制限するものではない。

最終プールは32,661,552B・4,790エントリ、計測完了。開始時32,514,096Bから147,456B増加した。各runに容量超過はなく、retention確認はdry-runのみ。削除や枠の拡張は行わない。試験・ステージ・候補を参照する今回のNode/Pythonプロセスは0件。切戻し対象となる配布候補の変更はなく、反映する場合は改めて差分hashと現行manifestを照合する。 テスト · ステージ · 失敗した比較 · 完了した比較

## 2026-11-07 初回設定のモデル候補選択をステージ検証する

96MiB・5,000エントリ・同用途3件・Dの空き予約20GiBと共有コーディネータを維持した。接続確認・モデル候補選択の関連14件の報告は4,096B。追加3モジュールのステージは各86,016Bを3件保持する。既存のTypeScriptと依存を使い、コンパイラー・ネイティブ実行ファイル・配布物全体を複製していない。配布候補の実ファイルは変更していない。

通常CoreとChromeの画面試験は、前回同様にブラウザーの一時プロファイルとCore状態を含む追加20MiBを申告した。初回の待機条件の失敗は536,576B、修正後の成功は458,752B、最終文言とスマホ選択欄の確認は434,176B。成功した合成一時状態は通常の試験終了処理で閉じた。最初の `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-initial-model-picker-7c5TGR` は失敗証拠として保持し、metadata監査は8,832B・20エントリで完了した。プロバイダー接続はメモリー内の合成データで、実際のCodex認証を読み込んでいない。

実アカウントへの読取試験は、既存CLIの起動・通常キャッシュと報告の見込みとして追加4MiBを申告し、報告の割り当ては4,544Bだった。既存の専用homeからアカウント・モデル一覧を読むだけで、ログイン・選択・推論要求は0件、接続の終了を確認した。専用home内のCLI管理データはプール計測に含まれず、申告値が外側の書込みをハードクォータで制限するものではない。 読取試験の容量レシート

最終プールは32,514,096B・4,767エントリ、計測完了。開始時30,817,904Bから1,696,192B増えた。`initial-model-picker-code` と `initial-model-picker-qa` は各3件に達したため、追加生成・自動再利用を止める。失敗証拠の削除や保存枠の拡張は行わない。プール外の試験状態やChromeの一時領域を含むOSのハードクォータではない。

現在承認待ちの配布候補・作成計画は保持した。追加分を採用する場合の差分は新規1ファイル・4,945B増の見込みであり、現行の431ファイルへはまだ書き込んでいない。候補と保持した失敗状態を参照するプロセスは0件。 最終ステージの容量 · 最終画面試験の容量

## 2026-11-07 Coreの初回準備と親フォルダからの起動

既存 `core-scale` の96MiB・5,000エントリ・同用途3件・Dの空き予約20GiBを維持した。新規準備のコード生成は24,576B、起動元の修正は152,120Bで、既存のTypeScriptと本番依存を再利用した。再発行は、排他マニフェストで失敗し復元した初回102,400B、準備コマンド追加176,128B、起動元修正319,488B。ネイティブ実行ファイルを複製・再生成せず、最終配布物は2ファイル・9,306B増えた。

Chromeを含む画面試験は、既存の16,000,000Bのブラウザー試験見込みにCore状態・画像などの余裕を加え、追加20MiBを申告した。最初の2件の失敗報告は各4,744B、成功したPC・スマホ幅の画像と結果は184,968B。ブラウザーは既存のChromeとPlaywrightを使い、依存を追加導入していない。成功試験の合成一時状態は通常の試験終了処理で閉じ、実用のCore状態・認証は作成していない。

失敗状態 `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-core-first-run-browser-LZxiiY` と `negi-core-first-run-browser-brBW1B` は保持した。metadata監査はそれぞれ8,808B・12エントリ、8,904B・21エントリで完了した。これはファイルの割り当て計測で、ファイルシステムの全コストや容量回収の約束ではない。候補と両状態を参照するプロセスは0件。秘密の値は読まず、既存のCodex homeを試験状態へコピーしていない。

最終プールは30,817,904B・4,698エントリで計測完了。開始時29,836,448Bから981,456B増えた。外側の合成状態や公式Codexのhomeはプール全量計測に含まれず、ガードはOSのハードクォータではない。`core-first-run-reissue` と `core-first-run-qa` は各3件に達したため、追加生成・自動再利用を止める。失敗slotを消さず、保持枠を拡張していない。

実用先の作成計画は8,192B。新しいCore認証の作成には利用者の承認を待つ。 実用の読取専用計画 · 最終UI試験の容量 · 最終再発行の容量

## 2026-11-07 作業ツリー確認の保存領域ガード

96MiB、5,000エントリ、同用途3件、Dの空き予約20GiBを維持した。既存のコンパイラーと依存を使い、1モジュールの生成は割り当て25,176B、旧モジュールとマニフェストを保持する再発行は192,512B、最終HTTP検証は4,816B。配布物本体の増加は214B。最終プールは29,836,448B・4,620エントリ、計測完了で、開始時29,605,752Bから230,696B増えた。未知の割り当て・外部hard link・特別ファイルは0。 生成 · 再発行 · 最終HTTP検証

初回試験は索引形式の試験設定の誤りで中止した。元のガードPIDと全子プロセスの不在を確認し、同じ共有コーディネータのロックを取得して、この試行の予約だけを閉じた。元の実行中メタデータと理由を失敗レシートに保持した。子の終了コードと外側の試験状態の総容量は未確認で、`exitCode` と `budgetOverrun` はnullのまま。失敗slotは再利用しない。 中止と予約照合の記録

中止時の `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-authoring-PVm2oS` は失敗証拠として保持した。metadata監査は390,440B・147エントリを計測したが、`PRIVATE_STATE_SKIPPED` により不完全で、全体や回収可能容量とは扱わない。修正後の6試験は完了・終了コード0・容量超過なし。両試験は外側の一時状態を含む見込み40MiBを申告したが、ガードはOSのハードクォータではなく、プール外の試験状態・公式Codexのhomeを全量計測したものではない。

`worktree-input-read-code` と `worktree-input-read-qa` は各3件に達したため、追加生成・自動再利用を止める。比較結果は標準出力と実装報告に記録し、結果ファイルは追加生成していない。最終候補と保持した成功・失敗状態を参照するプロセスは0件。Docker追加、認証変更、証拠削除、保存枠の拡張は行っていない。

## 2026-11-07 作業ツリーの読み取り確認を短縮する

`core-scale` の96MiB、5,000エントリ、同用途3件、Dの空き予約20GiBを維持した。最終4モジュールの生成は割り当て114,688B、旧4モジュールとマニフェストの退避を含む再発行は274,432B、差し替え前後のHTTP検証出力は各4,816B。配布候補本体は4,727B増で、ネイティブ実行ファイル・コンパイラー・本番依存の複製はない。 最終生成の容量 · 最終HTTP検証の容量

最終プールは29,605,752B、4,588エントリ、計測完了。開始時29,088,216Bから517,536B増えた。元の計測1件と索引付き入力を見つけられなかった2件は保持し、`worktree-observation-profile` は3件に達したため追加生成しない。後続の交互比較は同じ入力を読み、標準出力のみで実施した。保存枠のリセット、結果ファイルの追加、別用途への付け替えはしていない。比較値・条件は[実装報告](../negi-teams-v3/IMPLEMENTATION_REPORT.md#読み取り時間の比較)に記録した。

実Sol試験は、報告だけでなく外側のGit worktree・接続先ログ等を含む見込みとして40MiBを申告し、余裕を含む事前計算は96MiB以内だった。報告の割り当ては8,192B。実状態 `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-authoring-gyAHA2` は独立再読の証拠として保持する。この領域のmetadata監査は15,431,336B・758エントリを計測したが、`PRIVATE_STATE_SKIPPED` により不完全だった。総容量・回収可能容量とは扱わず、秘密状態の除外を解除しない。 実行の容量レシート

外側の試験状態・公式Codexの接続用homeは上記プール計測に含まれず、ガードはOSのハードクォータではない。最終照合後、候補と保持した実状態を参照するプロセスは0件。Docker追加、認証変更、証拠の削除、保存枠の拡張は行っていない。

## 2026-11-07 工程表示の修正と実モデル2構成の検証

既存 `core-scale` の96MiB、5,000エントリ、同用途3件、Dの空き予約20GiBと共有コーディネータを維持した。Task3表示の1モジュールだけの生成は131,072Bを申告し、割り当て16,976B。旧モジュールと旧マニフェストを保持する再発行は262,144Bを申告し、184,320Bだった。配布物は1ファイル・66B増加した。既存のコンパイラー、本番依存、ネイティブ実行ファイルを再利用し、リリース版ごとの複製は行っていない。 生成の容量 · 再発行の容量

実モデル試験とHTTP再読の小さい報告出力は各131,072Bを申告した。初回の表示不一致は4,544Bのまま保持し、実Solと実Terraの成功報告は各8,192B、HTTPの差し替え前・差し替え後は各4,584B、保持した実Terra記録の独立再読は4,792Bだった。最終プールは29,088,216B、4,523エントリ、計測完了で、開始時28,852,032Bから236,184B増えた。未知の割り当て・外部hard link・特別ファイルは0。`native-workflow-order` と `workflow-order-qa` は各3件に達したため追加生成・自動再利用を行わない。 実Terra報告の容量 · 独立再読の容量

このプール計測には、既存の試験用tmpに作成するTask3状態、Git worktree、公式Codexが管理する接続用homeの記録は含まれない。Solの成功状態は既存の試験終了処理で閉じ、初回失敗の `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-authoring-jj0bxG` と、再読用のTerra状態 `D:/NegiTeamsBuild/windows-core-shared-account-v3/tmp/negi-authoring-kWOctc` は保持した。後者は元リポジトリの追跡済み画像などを含むGit worktreeが主な容量で、ネイティブ実行ファイルのコピーではない。

保持した2状態のmetadata監査は、失敗側382,328B・110エントリ、Terra側15,346,000B・748エントリを計測したが、`PRIVATE_STATE_SKIPPED` により両方とも不完全だった。したがって実際の総容量や回収可能容量とは扱わず、秘密状態を含む既存の保護と元証拠を維持する。候補と両状態を参照する残存プロセスは0件。Docker追加、保持枠の拡張、証拠や認証の削除は行っていない。ガードは報告・生成物の協調実行の見積もりと終了時検査であり、外側の試験状態を含むOSのハードクォータではない。

## 2026-11-07 起動プロファイルと既存状態の再利用

既存 `core-scale` の96MiB、5,000エントリ、同用途3件、Dの空き予約20GiBと共有コーディネータを維持した。新しい生成はプロファイルの1モジュールとランチャーだけで、131,072Bを申告、割り当て17,112B。旧ランチャーと旧マニフェストを保存する再発行は262,144Bを申告し、176,128Bだった。配布物は新旧差分6,020B増加した。元の署名付き合成履歴、Core状態、本番依存と275,412,992Bの実行環境を再利用し、版ごとのコピーを行っていない。 生成の容量 · 退避の容量

QAは既存の起動試験の出力を基準に追加ピーク各2,000,000Bを申告した。初回は接続サービスの指定の有無による表示差で保留し、失敗出力37,488Bを保持した。同じ接続条件を対照にした5ケースと、差し替え後の実ファイルだけの最終5ケースは各90,736Bで完了。最終プールは28,852,032B、4,474エントリ、計測完了、未知の割り当て・外部hard link・特別ファイルは0。今回開始時28,431,640Bからの増加は420,392B。`core-launch-profile-qa` は3件に達したため追加生成・自動再利用を行わない。削除、上限拡張、Docker追加は行っていない。ガードは協調実行の見積もりと終了時検査で、OSのハードクォータではない。 最終QAの容量

## 2026-11-07 読取中の台帳保護と履歴表示の比較

既存 `core-scale` の96MiB、5,000エントリ、同用途3件、共有コーディネータ、Dの空き予約20GiBを維持した。元の署名付き合成履歴、本番依存、配布候補を再利用し、DB・ソース・コンパイラ・ネイティブランタイムの版ごとのコピーは行っていない。初回の3モジュールとPythonヘルパーの生成は524,288Bを申告し、割り当て122,880B。追加の1モジュールだけの生成は各131,072Bを申告し、各25,000Bだった。3回の再発行は旧コードと旧マニフェストを退避し、割り当て270,336B・188,416B・192,512B。配布物の増加はこの変更全体で15,499Bだった。 最終候補 · 最終コンパイル · 最終退避

中核の交互比較は20組の先行比較の小さい出力を基準に131,072Bを申告し、割り当て8,192B。通常HTTPの計測は既存の同種レシートを基準に各2,000,000Bを申告し、3系列それぞれ173,552Bだった。入力は元の場所を読むだけで再生成しない。不採用にしたmetadata並行化のコードと比較、別の試験も同時に実行していた最初の計測も保持した。 中核比較の容量 · 最終HTTPの容量

最終HTTP後のプールは28,431,640B、4,384エントリで計測完了。今回の開始時26,806,376Bからの増加は1,625,264Bで、プール外の元入力やOS/ディレクトリ管理領域を含めた機械全体の容量とは区別する。`runtime-stable-code`、`runtime-stable-reissue`、`runtime-stable-http` は各3件に達したため追加生成・自動再利用を行わない。削除、保持枠の拡張、Dockerの追加は行っていない。ガードは協調実行の見積もりと終了時検査であり、OSのハードクォータではない。

## 2026-11-07 起動中の停止と再起動の検証

配布候補の実ファイルでの最終検証は割り当て40,960Bで完了した。終了時のプール全体は26,806,376B、4,212エントリ、計測は完了していた。 最終検証の容量

既存 `core-scale` の96MiBプール、保持数3件、共有コーディネータ、Dの空き予約20GiBを維持した。既存の配布候補、本番依存、署名付き合成履歴、Core状態を再利用した。入口のみの調査用コンパイルは262,144B、最終3モジュールのコンパイルと旧版退避は各524,288B、既存の起動レシートを基準に各検証の追加ピークを2,000,000Bとして申告した。最終コンパイルの割り当ては380,928B、旧3モジュールとマニフェストを含む再発行の割り当ては544,768B、反映前の最終停止・復帰検証は45,056Bだった。余裕を含む容量枠内で、配布物の増加は1,287B。ネイティブランタイム、ソース、コンパイラ、認証を複製していない。 再発行 · 最終コンパイル · 再発行の容量

失敗した依存先指定・切り分け・検査側のレシート参照を保持した。同じ用途の `startup-shutdown-check` と `startup-shutdown-diagnostic` は各3件に達したため追加生成・自動再利用を行わない。削除や保持枠の拡張は行っていない。停止した単体試験の合成フォルダはプール外の既存Dの試験用tmpに保持し、その経緯と場所は実装報告に記録した。

## 2026-11-07 PC用の保存先固定と更新後の再起動

既存 `core-scale` の96MiBプール、共有コーディネータ、Dの空き予約20GiBを使った。対象はランチャーと状態パスの2ファイルで、既存の配布候補・本番依存・署名付き合成履歴・成功した起動試験の状態フォルダを再利用した。コンパイルは131,072B、2ファイルと旧マニフェストの退避は262,144B、起動検証は既存の同種出力を基準に2,000,000Bを申告した。配布物はこの変更全体で770B増え、ネイティブランタイムのコピーは行っていない。

最終コンパイルの割り当ては16,992B、旧版の退避を含む再発行は184,320B、既存の状態を再利用する更新後の検証は24,776B。検証で使うCoreの `.env`、設定JSON、目印ファイルのバイト列を維持した。初期2回の検査側の待受情報取得に失敗したレシートは、各22,264Bのまま保持する。削除と保持数の拡張は行っていない。 最終再発行 · 更新後の容量レシート

## 2026-11-07 現行Coreの大規模状態表示を測る入力

`D:/NegiTeamsBuild/core-scale-status` に、署名付きTask3一件、合成の一般実行999組、受付1,000件、Schedulerイベント10,000件を用意した。実Task3を1,000件実行した試験とは区別する。既存の生成結果ではSQLiteが9,605,120B、JSONLが2,312,547Bだったことを基準に、受付ファイル・固定成果・一時出力を含めた追加ピーク40,000,000Bを申告した。専用64MiBプール、最大6,000エントリ、共有コーディネータ、Dの空き予約20GiBを設定した。

作成コマンドは終了コード0で、署名付き履歴と保存済み成果の確認に合格した。ただし、終了時の容量ガードは合成の保護対象を `PRIVATE_STATE_SKIPPED` として除外し、計測を未完了と判定した。計測できた割り当て16,612,496Bは全体の値として使わない。レシートは `failed` のまま保持し、この領域での追加生成・自動再利用を止めた。 専用ポリシー · 未完了の容量レシート

作成した合成履歴は署名と元バイト列を照合する読取専用の入力として保持する。生成をやり直さず、既存 `core-scale` の96MiBプールへ少量の計測結果だけを保存した。通常Coreの計測前後で元の受付、レビュー、固定検証、SQLite、JSONL、登録のSHA-256が一致した。初回1件と後続20件のHTTP計測の出力は割り当て165,360B、同じ入力のPython関数別プロファイルは122,880Bで、両方の容量レシートは完了した。既存の配布物と本番依存を再利用し、Dockerとコンパイラの複製は行っていない。 通常Coreの計測 · 関数別計測

## Schedulerの大規模履歴試験

従来形式の合成1,000実行・10,000イベントの試験は `D:/NegiTeamsBuild/file-bridge-v3-20261106/runtime-replay-perf` に分離した。イベント1件を最大500バイトとしてJSONLを5 MB、同等のSQLiteと作成時の重複を含めて16,000,000バイトを申告した。32 MiBのプール、25%の余裕、同じ用途のcohortは2件、既存の共通コーディネータとDの空き容量20 GiBを使った。開始時の空き容量は159,039,037,440バイト。cohortには試験スクリプト、実装とヘルパー、NodeとPythonの識別情報、依存ロックとポリシーを含めた。

完了時の割り当ては4,116,608バイトで、候補の確認は保持枠内だった。測定データと試験用の署名履歴は別々に保存した。 ローカルポリシー · 試験スクリプト · 容量レシート

版付きTask3の追加試験は同じポリシーの2件目のcohortを使用した。4,000件のJSONLとSQLite行をそれぞれ1件あたり約1 KiB、SQLiteの署名・行管理・書込時の重複を見込み、16,000,000バイトを申告した。開始時のDの空きは159,032,365,056バイト。追加試験の割り当ては11,374,720バイトで、プール全体は15,491,328バイト。候補一覧で2件とも完了し、保持枠に達したことを確認した。 Task3試験スクリプト · 容量レシート

SQLiteの10,000行監査試験は `runtime-replay-perf/prefix-audit/scale10k` に別のプールを設けた。前回のJSONLとSQLiteの実測から、行数の比率2.5倍とSQLiteの書込時の重複を考慮して48,000,000バイトを申告した。64 MiBのプール、25%の余裕、1 cohort、共通コーディネータと20 GiBの空き確保を使用した。開始時のDの空きは159,011,061,760バイト。終了時の割り当ては28,913,792バイト。 ポリシー · 容量レシート

## 現行Windows配布版の検証用領域

Task3画面のChrome検証は `D:/NegiTeamsBuild/windows-core-browser-qa` に分離する。既存のWindows配布物と導入履歴を保護側とし、共通コーディネータ、Dの20GiB空き予約、32 MiBの上限を使う。結果の照合画面では既存のChromeを使い、ブラウザーの一時プロファイル込みで16,000,000Bを申告した。横はみ出しがあった初回と修正後の証拠を同じ上限で保持し、終了時の両試験の割り当ては37,392Bだった。 容量レシート

`D:/NegiTeamsBuild/windows-core-release-qa` に新しい配布候補とオフライン導入試験を分離した。既存の候補、導入済みの旧版、実Codexの元履歴を保護対象とし、共有コーディネータと20GiBの空き予約を使う。配布ビルドは過去の同種ビルドから25,557,999B、導入は過去の展開計測から64,000,000Bを申告した。入力のSHA-256、Windowsのアーキテクチャ、Node実行ファイルをビルドのcohortへ含めた。候補は419ファイル、6,756,191B。失敗した導入試験を含む配布・導入プールの測定は、論理57,693,708B、割り当て64,863,944B。再検証は展開済み配置を使い、依存の再コピーを行わなかった。 ビルドレシート · 導入時の失敗レシート

## Windows Coreの隔離導入試験

`D:/NegiTeamsBuild/windows-core-install-qa` はWindowsの空の配置先での導入試験専用。配布候補と既存の履歴は保護側に置く。共有コーディネータとDの20GiB空き予約を使い、試験プールは96MiB、保持は1cohort。npmロックの本番依存96件のキャッシュを事前照合した。圧縮済み10,140,222B、展開42,802,895B、4KiB単位のファイル割り当て見積もり52,801,536Bに、候補・ConPTYの配置・一時出力を足し、64,000,000Bを申告した。外部ダウンロードや既存キャッシュの複製を伴わず、`npm ci --offline --omit=dev --foreground-scripts` で展開した。 見積もり

展開済みの計測は論理50,683,485B、割り当て57,018,352B。最初の一括試験は端末内のシェルが出力を返して終了した後も検証用Nodeプロセスが残り、所有を確認して終了したため容量レシートは失敗のまま保持した。その展開結果を固定し、起動・端末・保存履歴を独立に再検証した。対象の配布ファイル413件と、本番依存96件の版を照合した。再検証後のプール割り当てはレシートと一致した。 容量レシート · 導入結果

## 計画ランタイムを同梱するWindows Core配布候補

2026-11-07の更新版は `D:/NegiTeamsBuild/windows-core-shared-account-v3` に保管した。既存の本人確認用ランタイム1本を起動設定で共用する。候補の再発行では、容量ガードでTypeScriptの出力だけを別スロットに作り、配布候補の元のマニフェストと変更前コード3点を証跡として保存した。同梱した計画用バイナリはその場で維持し、再発行後の配布物424ファイルは282,285,195バイト。実サブスクの試験は以前の合成Gitを元の場所で再利用した。 再発行結果 · コード再コンパイルの容量レシート

v3の操作経路を修正した版も同じ配布候補を利用した。サーバーの再コンパイルは25,557,999Bを申告し、割り当ては6,280,600Bだった。候補全424ファイルのうち変更は入口の `index.js` 1点で、更新後の配布物は282,285,416B。旧マニフェストと入口を保存し、既存のネイティブランタイムを共用した。 再発行結果 · 容量レシート

署名付き設定履歴の比較は合成履歴と署名の保存に7,000,000Bを申告し、割り当ては2,703,392Bだった。比較用と最終配布用のサーバー出力はそれぞれ6,280,600B。最終配布候補は5モジュールを更新し、全424ファイルで282,286,931B。既存ランタイムを共用し、前版のマニフェストと差し替えたコードを試験証跡に保存した。 合成履歴の容量レシート · 配布用の容量レシート

状態フォルダを分離した版の再コンパイルは25,557,999Bを申告し、割り当ては6,292,888B。配布候補は425ファイル、282,293,526Bで、同梱ランタイムを共用して再発行した。通常起動とスマホ用起動の隔離試験は2,000,000Bを申告し、状態と証跡の割り当ては25,800Bだった。両起動の前後で配布フォルダの項目一覧とマニフェストが一致した。 再発行結果 · コンパイルの容量レシート · 起動試験の容量レシート

Task3詳細の比較では前後の起動用領域の割り当ては各22,008B。再コンパイルは25,557,999Bを申告し、割り当ては6,292,888Bだった。元の配布候補で5モジュールを更新し、425ファイル、282,294,790Bを再照合した。 再発行結果 · コンパイルの容量レシート

Task3の実行結果でロック取得を比較した版は、同じ候補の4モジュールを更新して425ファイル、282,295,442Bを再照合した。再コンパイルは25,557,999B、計測起動は各2,000,000Bを申告し、同じ署名付き合成Taskと同梱ランタイムを共用した。 再発行結果 · コンパイルの容量レシート

2026-11-07。配布物の形式 `/2` は、Windows x64の計画ランタイム1本と上流の `LICENSE`・`NOTICE` を同梱する。275,412,992バイトの実行ファイルと11,168バイトの通知文、従来ビルドで申告した25,557,999バイトを合わせ、追加ピークを300,982,159バイトとした。`D:/NegiTeamsBuild/windows-core-planner-v2` の専用ポリシーでは、共有コーディネータ、Dの空き予約20 GiB、25%の余裕、416 MiBの上限を使う。元のビルド成果と旧配布物を保護側に置く。cohortには旧手順の入力に加え、照合スクリプト、同梱定義、実行ファイルと上流通知文3点のパス・SHA-256を含める。

チェックアウトのルートで、実行ファイルと上流通知文のディレクトリを絶対パスで渡す。照合にはビルド側が出力した承認用マニフェストのSHA-256を指定する。

```powershell
$packet = 'D:/NegiTeamsBuild/windows-core-planner-v2'
$native = 'D:/NegiTeamsBuild/resident-connection-boundary-v67-20261022'
$env:TEMP = "$packet/tmp"
$env:TMP = $env:TEMP
$env:NODE_DISABLE_COMPILE_CACHE = '1'
$guard = Join-Path $HOME '.codex/skills/codex-storage-guard/scripts/storage_guard.py'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$image = "$native/native-a2/negi-resident-master-app-server-v67.exe"
$paths = @(rg --files src public) + @(rg --files scripts -g 'negi_*.py') + @(
  'LICENSE', 'package.json', 'package-lock.json', 'tsconfig.server.json', 'vite.config.ts',
  'scripts/start-server.mjs', 'scripts/build-windows-core.mjs', 'scripts/verify-windows-core.mjs',
  'scripts/windows-core-planner-assets.json', 'scripts/fix-pty-helper.mjs',
  'scripts/gen-master-mcp.mjs', 'scripts/negi-mobile-windows-task.ps1',
  $image, "$native/source-a2/LICENSE", "$native/source-a2/NOTICE"
)
$runtime = "win32|$(& $node --version)|$((Get-FileHash -LiteralPath $node).Hash)|$([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture)"
$inputs = @($runtime) + @($paths | Sort-Object -Unique | ForEach-Object { "$($_)|$((Get-FileHash -LiteralPath $_).Hash)" })
$cohort = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($inputs -join "`n")))).ToLowerInvariant()
python $guard run --policy "$packet/storage-policy.local.json" --expected-bytes 300982159 --purpose windows-core-planner --cohort $cohort --class scratch --regeneration 'Windows Core from pinned source, npm lock and planner image v67' -- $node scripts/build-windows-core.mjs $image "$native/source-a2"
```

ビルドは終了コード0で、候補424ファイルの論理サイズは282,281,852バイト。ガードの最終計測は、マニフェストと管理情報を含めて割り当て283,211,728バイトだった。起動検証には以前オフライン導入した本番依存をロック一致の確認後に再利用した。実行ファイルの欠損・差し替え試験では同じ試験候補内で名前を一時変更し、元に戻してから全件を再照合した。 容量ポリシー · 容量レシート · ビルドとマニフェスト

## Windows Core配布候補のビルド専用領域

当時のWindows Core配布候補は `D:/NegiTeamsBuild/windows-core-candidates/generated` に置いた。設定は 旧ビルド専用の容量ポリシー にある。署名付き履歴が参照する旧プールを保護対象に加え、旧プールの保留を維持した。共有コーディネータとDの空き容量20GiBは共通。出力プールは64MiB、同じ用途のcohortは2つまで。開始時のDの空きは159,352,655,872B。既存ビルドのピーク見積もりと同梱ファイル分から追加25,557,999Bを見込み、ポリシーの25%余裕とメタデータを加えて予約した。QA用状態とログは同じパケットの `qa` に分けた。

以下は旧形式で使った手順。入力の相対パスとSHA-256を安定順で並べ、Windowsのアーキテクチャ、Nodeの版と実行ファイルのSHA-256を含めてcohortを決めた。対象は `src`、`public`、同梱するPythonと起動ファイル、ライセンス、npmのマニフェストとロック、ビルド設定とビルドスクリプト。開始前後の入力ハッシュを照合した。

```powershell
$packet = 'D:/NegiTeamsBuild/windows-core-candidates'
$env:TEMP = "$packet/tmp"
$env:TMP = $env:TEMP
$env:NODE_DISABLE_COMPILE_CACHE = '1'
$guard = Join-Path $HOME '.codex/skills/codex-storage-guard/scripts/storage_guard.py'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$paths = @(rg --files src public) + @(rg --files scripts -g 'negi_*.py') + @(
  'LICENSE', 'package.json', 'package-lock.json', 'tsconfig.server.json', 'vite.config.ts',
  'scripts/start-server.mjs', 'scripts/build-windows-core.mjs', 'scripts/fix-pty-helper.mjs',
  'scripts/gen-master-mcp.mjs', 'scripts/negi-mobile-windows-task.ps1'
)
$runtime = "win32|$(& $node --version)|$((Get-FileHash -LiteralPath $node).Hash)|$([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture)"
$inputs = @($runtime) + @($paths | Sort-Object -Unique | ForEach-Object { "$($_)|$((Get-FileHash -LiteralPath $_).Hash)" })
$cohort = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($inputs -join "`n")))).ToLowerInvariant()
python $guard run --policy "$packet/storage-policy.local.json" --expected-bytes 25557999 --purpose windows-core --cohort $cohort --class scratch --regeneration 'Windows Core from pinned source and npm lock' -- $node scripts/build-windows-core.mjs
```

2026-11-06の最終ビルドは終了コード0。出力とスロットのメタデータを含む計測は論理6,662,802B、割り当て7,485,144B。初回候補は `negi_task_authoring_v2.py` を同梱していなかったため、選別条件を修正して27ヘルパーをすべて元のSHA-256と照合した。初回と最終候補の2件を保持しており、次の新規cohortには保持の見直しが必要。容量ガードは協調する処理の事前予約と終了時の計測を行う。 入力照合 · 容量レシート

2026-11-07は同じ64 MiBのプール内で、配布版一式をビルドし、署名付き合成Taskの再起動とHTTPS入口を確認する一連の試験を `windows-core-integrated-qa` として管理した。以前のビルド候補と試験配置の実測に基づき20,000,000バイトを申告した。配布候補と試験用コピーを合わせた完了時の割り当ては15,550,136バイト。プール全体は30,491,752バイト。既存の導入済み本番依存を参照した。 容量レシート

## 2026-11-06 Windows配布候補のビルド

`codex-subscription-20261105/generated` の計測を止めていたのは、終了済みの `task3-browser-repo` の浅い検証用Gitクローンだった。同じDドライブの `codex-subscription-20261105/retained-evidence/task3-browser-repo` に、元のディレクトリ構成とマーカーを保って移した。共有コーディネータのロック内で該当処理の終了状態を確認し、移動後にマーカーと元のレシートのSHA-256が変わっていないことを照合した。クローンの内部は保護対象で計測していない。元の場所、移動先、元レシートと照合値は移動記録に残した。同一ドライブ内の移動による空き容量の回収は集計しない。 移動記録

同じ容量ポリシーとコーディネータで `mobile-core-startup` を実行。既存ビルドを基に24,509,423Bの追加ピークを見積もり、20GiBの空き容量を維持した。WindowsのTypeScriptとViteのビルドが完了し、`payload/dist` は論理5,815,107B、割り当て6,563,544B。出力プール全体の終了時測定もcompleteだった。試験では既存Node依存を参照し、Dockerや依存ライブラリの追加コピーを使っていない。 容量ガードの結果

追試で、保存済みTask3の署名付き計画履歴が検証クローンの元の絶対パスを参照していると判明した。クローンとマーカーは共有ロック内で `generated/task3-browser-repo` に戻した。元の失敗レシートと既にビルドした配布候補は保持した。既存プールの新規ビルドは再び保留される。今後の生成物は、署名付き履歴が参照する作業コピーとビルド出力を、生成前に分離する。 移動を戻した記録

## 2026-11-05 Task3のモデル実行ゲート

既存Dのsource、SDK、Cargo targetを再利用し、Dockerや全体コピーは追加していない。
`task3-sampling-windows-20261105` の同じcoordinatorと空き容量reserve20GiBを使用した。
target/実行領域の24GiB監視上限と128MiB余裕から、追加peak8,523,672,937Bを事前予約した。
この予約値を実際の増分として扱わない。

ビルド前後のtarget計測はいずれもcomplete。unique allocationは16,781,256,712Bから
17,539,837,248Bへ増加し、増分は758,580,536B（約723MiB）。
本体278,987,264BはhardlinkのCargo出力から一度だけ独立させ、Windows起動検査後に
同じファイルを固定packageへ配置した。前の本体は以前からの独立PEをrollbackに使う。
今回のtarget差分は開発用cacheであり、通常Taskのログ容量や空き容量回収の実測ではない。

新しい検証出力はDに置く。現在の小規模な接続機能の検証用policyは
`D:\NegiTeamsBuild\codex-subscription-20261105\storage-policy.local.json`。
helperは `%USERPROFILE%\.codex\skills\codex-storage-guard\scripts\storage_guard.py`。
容量が増える生成処理は、事前計測と非秘密の入力/toolchain hashでcohortを決め、このhelperの `run` を使う。

このpoolは256MiB、Dの空き容量reserveは20GiB、同じpurposeのcohortは最大2。
2026-11-05の開始時点のD空き容量は約192GB、Eは約58GBだった。これは現在値を保証する値ではない。
runtime/auth/source/Vaultと過去の唯一の失敗証跡はpoolに置かない。
共通のcoordination rootは `D:\CodexScratch\storage-guard\coordination`。
このcoordinatorに参加していない従来buildや他プロジェクトを制限したことにはしない。

## 2026-11-05 Windows sampling本体と起動前失敗の確認

最新packetは `D:/NegiTeamsBuild/task3-sampling-windows-20261105`。
同じDのsource/toolchain/Cargo targetを再利用し、Dockerや全体コピーを追加していない。
Windows build後のtarget allocationは16,781,256,712B、開始前から1,066,153,256B増加した。
これは開発cacheであり、日常Taskのログ容量ではない。候補PE2個のallocationは307,126,272B、
配置した固定packageは281,362,432B。保持済みの旧本体を再利用し、旧本体の追加コピーは作っていない。

server/対象testの型検査とnative4件・通常完了/結果不明/停止3件が完了した。
最終のtarget、配置先、a3試験領域、pool、receiptのmetadata計測はすべてcomplete。
a3領域1,370,424B、pool46,552B、receipt28,672Bで、Rust targetは試験前後同一だった。
packet全体の完全計測や空き容量の回収を主張しない。

失敗a1/a2の証跡を保持するため、終端・事前容量を確認してこのpacketの保持数だけ3へ変更した。
同purposeの3枠を使用済み。追加の別cohortには明示的な保持レビューが必要。
pool17GiB・D空きreserve20GiB・25%余裕と共通coordinatorは維持する。
先行するprivate-state計測不完全の2poolは保留のままで、削除・移動・同じ生成処理の迂回再実行はない。

同packetの新しい作業送受信hostの検査は `model-turn-check` の3cohortを使用した。
最終a3は型検査と15件が正常終了し、入力785件は不変。native buildや実アカウント呼出はない。
a1は試験16件の通過後にwrapperのCP932出力例外で失敗し、元logと独立照合を保持した。
3runの終了時allocationは各約1.36MB、すべてcomplete。model-turn-checkも保持枠3/3で、
新しい別cohortには保持レビューが必要。通常利用のログ増加量を測った値ではない。

protocolの小規模probeは約0.55MBだった。server/client buildは同じsrc/lock/toolchain/cohortの出力を再利用する。
新規のsource/compiler/node_modulesコピー、Docker buildは行わない。
helperは事前判定と終了時の過大出力検出であり、OS hard quotaではない。自動削除機能はない。
新規の一時テスト領域は `D:\NegiTeamsBuild\codex-subscription-20261105\test-tmp` を使う。

## 2026-11-05 native Coreの検証再開

検証packetは `D:\NegiTeamsBuild\native-core-verify-20261105`。
このpacketの `storage-policy.local.json` は同じ共通coordinatorを使い、
`run-existing-core.py` が既存v83の検証scriptをforegroundで実行する。
非秘密のsource全9011ファイルを保存済みa5 snapshotと照合してから起動する。
cohortはそのsnapshot・driver・検証script・Cargo.lock・既存rustc/cargoの実hashで固定する。

既存target `D:\NegiTeamsBuild\portable-rust-v82-20261023\target` を再利用し、
source/toolchain/cacheの複製やDockerを使わない。targetの事前auditはcompleteで、
logical 4,602,525,690B、unique allocation 4,507,850,992B、12,319 entriesだった。
portable環境全体のauditはreparse/private-stateをskipして不完全だったため、
その集計を完全な容量とせず、実際に増えるtargetへ範囲を絞って測定した。
既存cacheは新poolへ移動・採用していない。

guardのpayloadは再生成可能な結果indexのみ。唯一の失敗logとsource照合証跡は
従来のv83 packetに保持する。従来wrapperはsource/cache/検証packetの合計logical
16GiBとD空き20GiBを5秒周期で観測し、期限切れ/予算超過時は所有するcompiler群だけを止める。
offline、incremental無効、debug情報なし、同時build jobs 2、全体30分上限。

追加growth予約は、16GiB上限から測定済みtargetを差し引き、log等128MiBを加えた
12,711,561,222Bと25%余裕。native検証poolの上限17GiBはこの保守的な予約を収める値で、
実際に17GiB生成する指定ではない。実行前D空きは約192GBだった。
新pool/既存cacheともOS quotaではなく、他の非協調processを制限しない。
既存cacheの終了時差分は別計測し、guardのpayload receiptだけで全増加量を主張しない。

今回のCore/追加unitは正常終了した。終了時target auditもcompleteで、12,326 entries、
logical 5,238,329,028B、unique allocation 5,143,669,424B。
今回のtarget allocation差は635,818,432B（約606MiB）。空き容量差から他のwriterの
増減をこのbuildへ帰属させない。新poolのindex/receiptは合計約12KBで、
既存targetの増分とは別である。両purposeのretentionは上限内、削除実行はない。

## 2026-11-05 Task3起動口の検証

次のpacketは `D:\NegiTeamsBuild\task3-native-entrypoint-20261105`。
同じcoordinator、portable Rust/Cargo/target/SDKを使い、旧source全9011 fileを照合してから
7ファイルだけのpreimage約502KBを保持した。修正前2ファイル約275KBも別に保持する。
native sourceの全体コピーはない。repository内の約33KBのpatch/manifest/READMEは
レビュー・再構成に必要なソースであり、compilerやbuild artifactのコピーではない。
patch再構成試験もDのguarded scratchに対象9ファイルだけを置いて実施した。

offline依存欠落とE0425の失敗slotを残すため、completeなpool計測と終端確認の上で
このpacketだけの保持数を2→3へ明示的に変更した（`retention-review-a3.json`）。
17GiBの予約用pool上限・20GiB空き確保・外部16GiB監視を拡張していない。
必要な公開crate8個だけを既存Cargo cacheへ取得し、その後はofflineへ戻した。
Docker・システムへの開発ライブラリ追加・削除/退避は行っていない。

終了時target auditはcomplete、13,528 entries、logical 7,480,901,162B、
unique allocation 7,385,287,528B。今回のallocation差は2,241,618,104B（約2.09GiB）。
開発用library/binの検証cacheの増分であり、通常Taskのログ増加や配布物容量の測定ではない。
一つのtargetへ出力を再利用しており、cache全体を世代ごとに複製していない。

## 2026-11-05 Task3 host起動contextの検証

packetは `D:\NegiTeamsBuild\task3-launch-context-20261105`。
Node/依存は既存のものを使い、Docker/Rust buildとsource/compiler/cache一式の複製はない。
実アカウントを触らず、合成一時repo/homeをDの専用領域で使った。
32MiBの事前予約と25%余裕、256MiBのpool、Dの20GiB空き確保、同じcoordinatorを使う。
これは協調的な事前判定で、OS quotaや他writerの制限ではない。

初回14件中13件通過、試験側の読取手順を直した残り1件の再試験は通過した。
失敗と成功の2cohortをそのまま保持する。次の別cohort前には保持数を確認する。
payloadは再生成可能な結果indexのみで、元の失敗log・入力hash・一時homeはpool外。

終了時のpool/receiptのallocationは合計16,720Bで、pool外のNode/tsx cacheは
completeなmetadata auditで計9,125,888B（約8.7MiB）だった。
後者は終了時の容量であり、この試験だけの増分ではない。
試験の所有する合成repoはfixtureの終了処理で片付け、既存のsource/認証/設定/履歴や
過去の失敗証跡を削除していない。

## 2026-11-05 Task3署名付き起動の検証

packetは`D:\NegiTeamsBuild\task3-signed-startup-20261105`。
前の9013-file sourceを照合し、変更前6ファイル489,515Bだけを保存した。
9015-file sourceの追加はRust verifierと合成host公開vectorの2ファイル。
repositoryには約27KBの追加patchとmanifestを保持し、元の改行を保った8ファイルの再構成も確認した。
全体のsource/compiler/cacheのコピーやDockerは使わず、同じDのCargo targetを再利用した。

開始前のportable/source/packet合計logical 10,418,653,804Bから、外部16GiB上限までの差と
log/一時重複128MiBを足し、6,895,433,108Bを追加growthの事前予約とした。25%余裕と
Dの20GiB空き確保、共通coordinator、30分上限、offline、log16MiB上限を使った。
これはOS hard quotaではなく、外部出力の周期観測を併用する。予約量を実際の生成量とは扱わない。

native検証は290.48秒で正常終了、9015-file source/runtime/SDKの変更なし、24件通過。
完了後targetのauditはcomplete、13,679 entries、logical 8,474,307,339B、
unique allocation 8,378,868,992B。開始前の7,385,287,528Bから993,581,464B（約948MiB）増加した。
開発用再コンパイルcacheの増分で、通常利用のログ増加量や配布物容量の測定ではない。
host試験の最初の合成設定不一致も含め失敗証跡を保持する。元認証/設定/履歴は変更しない。

## 2026-11-05 Task3 native challenge/許可の検証

packetは`D:\NegiTeamsBuild\task3-admission-challenge-20261105`。
元9015ファイルを照合し、変更前11ファイル804,281Bだけを保持した。
11ファイルの変更と1ファイルの追加で9016ファイルになった。同じDのtoolchain/Cargo/target/SDKを再利用し、
全source/compiler/cacheを複製せず、Dockerも使わない。

a1は34件通過したが、実際の呼出経路で見つけた本人確認RPCの受付漏れを覆っていなかった。
scope/実際のbackend前gateだけを直し、回帰試験を追加したa2は349.22秒で35件が通過した。
両cohortの入力/結果を保持する。native purposeは保持上限2に達したため次の別cohort前には確認が必要。
12ファイルの再構成もguarded scratchで行い、コンパイルしたsourceとbyte hashが一致した。

外部16GiB監視、Dの20GiB空き確保、30分上限、offline、2jobs、log16MiB上限を使用。
追加予約はa1で5,909,194,849B、a2で5,328,669,254Bと25%余裕で、
実測したowned logical量から16GiBまでの差とlog/一時重複128MiBを算出したもの。生成予定量ではない。
協調的な予約と周期観測で、OS quotaではなく他writerも制限しない。

開始前target auditと終了時auditはcomplete。終了時13,694entries、logical9,049,662,712B、
unique allocation8,954,235,128B。前の8,378,868,992Bとの差は575,366,136B（約549MiB）。
開発用再コンパイルcacheの変化であり、通常利用のログ増加やWindows配布物サイズの測定ではない。
実アカウント/認証/config/MCP/Vault/Codex履歴は変更せず、原本・唯一の失敗証跡も保持する。

## 2026-11-05 Task3 Windows本体と起動

packetは `D:\NegiTeamsBuild\task3-windows-runtime-20261105`。
[Windows runtimeの検証](task3-windows-runtime.md)にtool/SDK・明示budget review・失敗・最終結果を保持する。
Linux用の同じsource/compiler/Cargo cache/targetへWindows標準libraryと一つのSDK/LLVMを追加した。
2platform共存のowned logical上限は24GiB、空き20GiB、guard pool17GiB、共通coordinatorは従来と同じ。
MSVC本体buildはa4で正常終了、合成Windows起動probeは最終a4の12項目が通過した。
各purposeは4cohortの保持上限に達したため、次の別cohort前にreviewが必要。自動削除はない。

終了時target auditはcomplete、allocation13,127,367,320B、開始前から4,173,132,192B増加した。
これは開発用cacheで、通常ログ容量ではない。Cargo imageのhardlinkを解消するため、
実行ファイル1本278,813,696BだけをDのcandidateへstageし、その同じ1本で全後続probeを行った。
全source/compiler/cache一式の複製、Docker、認証/config/MCP/Vault/Codex履歴の変更はない。
Windows監督processのCodeDom作業領域も `D:\NegiTeamsBuild\windows-task-supervisor` に固定した。
旧Eの領域を移動・削除した記録ではない。stageは通常runtimeへのinstall/登録や常用受入とは区別する。

## 2026-11-05 元Task3 factoryの配置と検証

packetは `D:\NegiTeamsBuild\task3-original-factory-20261105`。
[元TaskからのWindows factory](task3-original-factory.md)に固定packageと失敗/検証範囲を記録した。
Dの専用runtimeへ実行ファイル1本と8出典/manifestを配置し、全10file281,058,328B。
metadata auditはcomplete、allocation281,076,232B。旧 /2 runtime・認証・source/compiler/cacheは変更しない。
実Windows空認証失敗/署名付き終了の最終3件、watchdog3件、元起動署名2件を分割で確認し、
既存の元context/shared scheduler回帰10件も通過した。実account/model/常用の合格ではない。
768MiBの新pool・25%余裕・D空き20GiB・共通coordinatorを使い、
試験の失敗2cohortを保持するため上限2→3をreviewした。配布物/試験cacheはpool外も別に監査した。
originals-validationは3cohortで上限、次の別cohort前にreviewが必要。自動削除はない。

Muse回収状況の画面試験では、コンパイル済み候補の2モジュールを更新した。初回のChromeで検出した画面内移動の失敗を保持し、再取得に修正した候補で再試験した。試験用の成功成果物は84,384B、失敗の成果物は22,480B。再試験1回だけ同じプールと上限で2世代を保持した。既定ポリシーのエントリ上限5,000に対し、試験終了時は4,958。 保持の照合記録
## 2026-11-07 初回の担当モデル設定の循環依存修正

既存Dプールの96MiB・5,000エントリ・同用途3世代・空き予約20GiBを維持した。関連試験には一時状態を含む追加40MiB、4モジュールのコンパイルには512KiB、通常Core/Chromeの画面試験には20MiB、実用Coreへの差分反映・切戻しには1MiBを申告し、storage-guardで実行した。初回テストの失敗証跡を保持し、修正後35件と型検査を通過。ブラウザーは既存の合成fixtureを使い、認証情報・配布物一式・依存・Nativeコードを複製しない。今回のDocker追加は0件。 テスト · ステージ · 画面 · 反映・旧ファイル

実用Coreの変更は4ファイル、配布物の差分は2,411B。旧ファイル4件とmanifest・非secretなruntime参照JSONを平坦な切戻し先へ保存した。キー・認証は保存対象に含めず、実用Core・起動定義は保護対象のまま。Dのプール外にある作業用スクリプト5件は21,941B。一時状態や常用Coreへの書込みをOSのハードクォータで制限するものではない。

最終プールは36,156,440B・4,999エントリ、metadata計測完了。開始時35,402,776B・4,957エントリから753,664B・42エントリ増加した。retentionはdry-runのみ、削除・上限拡張なし。今後の新しい生成はエントリ上限に近いため、既存証跡と利用中の切戻し先を保持して事前計測する。実用Coreは起動を保持、合成試験Core/Chromeは終了済み。切戻し手順は [実装報告](../negi-teams-v3/IMPLEMENTATION_REPORT.md#初回の担当モデル設定を旧統括の起動から切り離す) に記録した。

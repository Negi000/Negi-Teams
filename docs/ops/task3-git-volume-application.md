# D作業先とE Git管理領域を使う反映

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

現行Coreには[結果操作中の工程表示](task3-result-operation-progress.md)も反映した。以下のNative6ファイルと実Taskのreview hashは維持し、Ownerの受入・Dへの反映の承認待ちも同じ状態で保持する。

2026-11-08。実用Coreの登録先 `D:/NegiTeamsData/projects/sample-project` は、Git管理領域がEにあるlinked worktree。従来のNative反映は同一volumeを要求して保留していた。元repo・既存project・承認・Taskを複製や置換せず、退避をD内に保てる配置に限って対応した。

## 現在の成果と人の受入

実Task画面のREADME起動案内16行は固定検証合格・未受入・未反映。変更前44,782Bを保持し、末尾へ1,073Bを追加した。反映先は `D:/NegiTeamsData/projects/sample-project/README.md`。元の `E:/Negi-Teams/ebi-team/README.md` はこのTaskの反映先ではない。Coreの起動コマンド、ローカル入口、キーの保管先だけを案内し、キーの値は含めていない。

- Task: `example-id-15`
- review SHA-256: `619db048fcff8ebbaf1c6d8f1ae746376e3bd88e7be3db85e83072bc0e2ca97e`
- verification SHA-256: `8b98df3488b55af53c1bcd16023afa8e1888e990b89d876ffc85720a87e69ed0`
- base: `7c31c7dde90a12e6fcc9bffe88cd7c67318fa876`

保存済みTaskは `humanReview: required`。Ownerの明示的な受入後に、同じreview hashと反映先を照合して反映する。Nativeの協調ロックだけは登録済みの共通Git管理領域に一時作成するが、対象ファイル・退避・取消用保管はDに置く。今回の試験で実際のD/Eをまたぐファイル変更までは行っておらず、このTaskの反映が新配置での最初の実試行となる。

## 許可する配置

新しい経路は署名付きcheckpointを必須とし、作業先とstateのvolumeが同じ、Gitディレクトリと共通Git管理領域のvolumeが同じ場合だけ、Gitを別volumeに置ける。削除前のファイルのrename退避はstateへ、追加ファイルの取消用保管はundo stateへ行うため、すべて対象ファイルと同一volumeになる。旧非checkpointの経路は別volumeを許可しない。

従来の「対象/Gitが同一volumeでstateだけ別volume」という配置も保持する。その場合の退避は従来どおりGit管理領域側。Gitとstateの両方が対象と別volumeの配置、Gitディレクトリと共通管理領域のvolumeが異なる配置は保留する。既存のcanonical path、非reparse、単一link、元bytes/ID、署名、元Task、共有lock、handleによる保護と20MBの内容上限は変更していない。

Nativeとホストの配置判定を一致させた。復旧の対応表へ新しいsource tupleを追加し、旧tupleの意味と保管先を保持した。任意の過去writer sourceは実行しない。inspectionとundoにも同じ退避選択が適用される。

補助プロセスの早期終了で、write callbackの後に届くstdinのEOF/EPIPEが未処理になり得る問題も修正した。streamの生存中はerrorを受け、失敗したreaderはbuffer済みframeより先に拒否する。結果不明のmutationを勝手にkill・解放する処理は追加していない。

## 検証の範囲

162通りの配置で、旧Python既定値の意味不変、ホストと新Nativeの判定一致、許可された全ケースのrename退避が対象volume内であることを確認した。server型検査成功。source pin・旧checkpoint・公開記録の10件と、Native11件は成功済み記録のhash照合による再利用を含めて確認した。

Native試験はすべてD上の合成データで、volume比較値だけを差し替えた。実際のWindows handle、反映・削除・rename・代替stream・検証用Job・署名を使い、既存state別volumeと新Git別volumeの両方で反映・取消と、元host終了後のapply/undo復旧を確認した。追加/削除objectのIDとADS、通常の取消による更新時刻復元、競合配置・legacy拒否、補助プロセス終了の拒否も含む。実際のD/Eに対する書込み成功とは区別する。

実D/EのNative directory handleを4本開いたreadonly probeでは、対象とstateが同volume、Gitと共通管理領域が別の同volumeであること、新条件でstate退避を選び、旧tupleは拒否することを確認した。対象変更0・Git lock作成0・モデル要求0。

最初のNative試験は、試験用差替えprefixの構文誤りで8件失敗した。修正時に上記のパイプエラーを修正した。2回目はNative10件成功、既知の失敗時rollbackにも元更新時刻を要求した新assert1件が失敗。baseline・現行はともに、modify rollbackの更新時刻変化を明示的に許容しており、今回の回帰ではないと独立監査でも確認した。試験を元bytes・inode・ADS・追加削除の復元へ合わせて1件だけ再確認した。通常のOwnerによる取消の更新時刻復元は引き続き試験した。既知rollbackが全metadataを完全復元するとは扱わない。失敗2世代は保持する。

- 最終検証: `D:/NegiTeamsBuild/task3-sampling-windows-20261105/generated/task3-git-volume-test/6de3831c9ac17117f640ae4e73585b045288e1ecc9dd88c1be20b9710d27b860/payload/result.json`
- 成功済み10件・互換性・matrixの元記録: 同用途 `4d48def08d963761cb59dbea5da9a61f8d158afc79d2d65f227f918e3dd1a3fc/payload`
- 実D/E readonly: `generated/task3-git-volume-probe/468603e0576cb9b096dfb6ce37b679b17f0d2623c505ec045c6c24c8632614ac/payload`

上の`generated`は同じ `D:/NegiTeamsBuild/task3-sampling-windows-20261105` 以下。独立監査の範囲では未解決P1/P2なし。

## 実用Coreへ反映済み

compiled 3モジュールとPython helper 3ファイルを反映。436ファイル・282,481,916B、今回2,154B増。manifestは `9c204e775e472aa9487f01d30ce50a369057eae63f7add7b0afe187a5542d9ed`。通常起動スクリプトで再起動し、既存ChatGPT接続・8モデル・設定version4・pendingなし・同じreview/verificationと未受入を確認した。実D/Eのvolume判定は、反映済みモジュールを読み込んで保留なしとなった。

- stage: `generated/task3-git-volume-stage/1a1f49bdadf186e890aff80d46beda2bddd339ff42d1ecdd31abd4e059840c02/payload`
- 反映と旧6ファイル・manifest/runtime参照の退避: `generated/task3-git-volume-adopt/6e657c7739e9cae623c5840118234f6af9bfd35f037df487524174796921cfb9/payload`
- 再起動後: `generated/task3-git-volume-check/78befabde81daee0e7ff5f5ea1f30b3a62053326a707f5b9c6668fa847490e69/payload`

Native PE・SDK/compiler・依存の追加コピーやDocker追加は0件。元ソースや既存project/Gitを複製・移設していない。認証・起動JSON・selection・旧Task2件の不合格履歴を保持する。常用受入は16/28項目（57%）で、人による受入・実反映はまだ数えていない。

切戻しはidle Coreで退避した6ファイルとmanifest/runtime参照を照合して戻す。ユーザーの成果・署名履歴は巻き戻さない。ただし、新source tupleで反映・復旧記録ができた後は旧Coreだけへ戻すと新記録の復旧が保留されるため、現行の対応readerを保持する。単に旧policyへ戻して制限を消す操作は行わない。

最終の分類済みpool計測はNative9,923,696割当B/721entries、Core44,211,104割当B/5,399entries、両方complete。retentionはdry-runのみで削除・圧縮・移動0件。既存のbyte/世代上限と空き予約を維持。全D容量や保護領域の総量ではない。要約は `D:/NegiTeamsBuild/task3-git-volume-20261108/final-evidence.json`。

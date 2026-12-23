# 開発コードの検索と実行方法の比較試験

[設計決定05](ARCHITECTURE.md) ／ [T3.5](T3.5.md) ／ [開発計画](ROADMAP.md)

両者の採用判断を分ける。SpannerCGは「どこを調べるか」を絞り、Harness²は「どの実行方法を次に試すか」を提案する。どちらにもT3の承認やT4の採否を決めさせない。Negi本体のパッケージ依存、常駐プロセス、MCP設定は増やさない。

## 試験条件

Cloud Linux x86_64で公式リポジトリを一時ディレクトリに取得。SpannerCGは合成TypeScript、上流の試験用コード、後述する追跡済み7ファイル、Harness²は付属の架空の会計課題だけを使用した。開発リポジトリの索引公開、個人DBの参照、モデル呼び出し、Google Cloudのリソース作成は行わない。構築時には公式配布物の取得が必要。試験用のHOMEと作業場所は個人設定から分ける。

| 対象 | 固定した版 | 検証すること |
|---|---|---|
| [SpannerCG 0.1.19](https://github.com/cloudspannerecosystem/spannercg/tree/e647ecc3732369f3ac5bdcbfcb592a780374b997) | e647ecc3732369f3ac5bdcbfcb592a780374b997 | 定義・呼出元の取得、変更の反映時点、共有DBでの再接続 |
| [Harness² 0.1.0](https://github.com/google-research/harness2/tree/6868817518876de8fd170c6a8354daca273b6191) | 6868817518876de8fd170c6a8354daca273b6191 | 試行数、再開、入力・成果変更時の再利用条件 |

## SpannerCG

[上流の利用仕様](https://github.com/cloudspannerecosystem/spannercg/blob/e647ecc3732369f3ac5bdcbfcb592a780374b997/using-spannercg.md)では、共有グラフの鮮度は最後に索引を作った版で決まる。TypeScriptにはSCIPによる補強もある。今回の小規模試験ではSCIPは使っていない。

### 関数を改名した場合

付属ライブラリのローカルSQLite索引に2ファイルを読み込んだ。checkStepの呼出元を関数に限定した結果は以下の通り。APIはファイル単位の候補も返すため、呼出関数とファイルを区別する。

| 照会 | 作業コピーの呼出元 | 索引の回答 |
|---|---|---|
| 初回 | firstWorker | firstWorker |
| ファイルを書き換えた直後 | replacementWorker | firstWorker |
| sync後 | replacementWorker | replacementWorker |

この試験はライブラリ内部の更新処理を調べたもの。共有サービスに未コミットの差分を同期する運用は採用しない。T3の通常実行ではネットワークを禁止している。検索は承認済みの調査・計画段階に置く。作業者へ渡す候補にはリポジトリID、対象の完全なコミット、索引版、対象ファイルの出典を添える。作業コピーが変更済みなら古い呼出元が候補から抜ける可能性もある。影響範囲を確定する前にローカル検索とテストを併用する。単に古い候補を捨てるだけでは不足する。

### 再現方法

Node 24。以下の変数は確認済みの一時コピーを指す。Teamsは開発中の作業コピーで実行できる。外部コードは別のHOMEと資格情報のない環境で実行する。

```sh
(cd "$CG" && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
node scripts/research/graph-trial.mjs "$CG"
```

### Spanner Omniと独立した読取クライアント

公式のSpanner Omni 2026.r4-lts.1（イメージSHA-256 `22ece4b77a8de04b47d9506b9c09e675d909a184e1cf98a20cc41bf2259aef48`）を一時コンテナで起動した。ネットワークを完全に外すと自分のIPアドレスの取得に失敗した。Dockerの内部専用ネットワークに接続し、Node 24の試験コンテナから同じネットワーク名前空間の127.0.0.1を使用した。外部へのポート公開なし。メタデータ探索の警告が出たため、閉域でも外部接続の試行が一切ないとはみなさない。

公式の結合試験は11件すべて合格。試験用のDBを作成・削除するため、空の専用環境に限定する。ビルド済みSpannerCGとGitのあるクライアントから実行する。

```sh
cd "$CG"
SPANNERCG_OMNI_REQUIRED=1 SPANNERCG_OMNI_ENDPOINT=127.0.0.1:15000 \
  node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=1 \
  __tests__/full-journey-omni.test.ts __tests__/stored-source-omni.test.ts
```

- 6件で初期化、公開、参照、稼働中の更新、プロキシ切断と復帰、削除後の再構築を確認した。
- 5件で全文保存の境界を確認した。既定では本文の保存は無効。明示的に保存すると、作業コピーのない読取クライアントからも本文を取得できる。リポジトリへの権限失効だけに依存せず、索引側の権限取消も必要。

### シリーズ内の会議回答の経路

[既存の評価課題](CODE-GRAPH.md)から、Teams 10878e9の参加者store、meetings、protocol、participants.testと、Navi fcc7125のparticipant、team-meeting、participant-e2eの計7ファイルだけをGitから切り出した。外部通信のないコンテナで両リポジトリを別のローカルSQLite索引に読み込み、Omniやクラウドには公開しなかった。CodeGraph.init → indexAll → getNodesByNameでmethodを選択 → getCallersで次を確認した。

| 対象 | ファイル数 | ノード / 辺 | メソッド → 呼出元 |
|---|---:|---:|---|
| Teams | 4 | 151 / 587 | meetings.tsのquestion → store.tsのhandle |
| Navi | 3 | 226 / 687 | participant.tsのconsultation → cycle、view |

この範囲ではそれぞれの呼出元を正しく特定できた。HTTPをまたぐownerQuestionとmeetingOwnerReplyの因果関係は別途、通信仕様・ソースと連携試験で照合する。リポジトリ全体の網羅率やトークン削減率はこの値から推定しない。

### 権限の取消と同期後の内容照合

[再現試験](../../scripts/research/graph-access-trial.mjs)は上記の固定版をビルドし、Linuxの一般ユーザーで `node scripts/research/graph-access-trial.mjs /path/to/spannercg` を実行。合成したTypeScriptとローカルSQLiteを使い、作成者と検索者は別の接続にした。検索側は公開APIの照会だけを使用した。ローカルの[open実装](https://github.com/cloudspannerecosystem/spannercg/blob/e647ecc3732369f3ac5bdcbfcb592a780374b997/src/index.ts#L395-L423)では readOnly オプションをDB接続に渡していない。実運用では保存先の権限で書込を制限する。

| 条件 | 観測と試験用の対策 |
|---|---|
| 索引作成後に元ファイルの読取権限を取り消す | 直接読取はEACCES。既存の索引では関数名が見つかる。検索前後に読取可否を照合し、失敗時は回答を保留 |
| 利用者、リポジトリ、ブランチ、基準コミットの違い | 試験用の登録値と一致しない要求を拒否 |
| 検索中の許可世代更新 | 結果を破棄。旧世代の再利用も拒否し、新世代で再照会 |
| 同じサイズ・同じ更新時刻で noticeOne を noticeTwo に変更 | 2回とも差分同期で新名が見つからず、内容のSHA-256不一致を検出。全件再索引で新名に更新 |
| ファイル追加・削除 | 同期前は一覧不一致。削除後にも索引に関数名が残る。同期後の照合に合格 |

[上流の差分判定](https://github.com/cloudspannerecosystem/spannercg/blob/e647ecc3732369f3ac5bdcbfcb592a780374b997/src/extraction/index.ts#L2784-L2802)はサイズとミリ秒単位の更新時刻が同じファイルを読み飛ばす。T3.5では、転送先で復元した作業コピーの対象一覧・内容と索引の版を照合できるまで検索結果を計画の根拠にしない。索引更新に失敗しても、本人に許可された範囲のソース確認は続けられる。

権限世代は試験用の模擬台帳。全件照合は直下の.tsファイルに限定し、照合後の同時更新を完全には防げない。本番接続前に、変更不能な版に固定した索引の公開、実際の権限失効、キャッシュや引用の再配信停止を検証する。Cloud Spanner IAM、Teamsの実ユーザー権限、Omniでの失効は未検証。

### 採用条件

T3.5の実機確認後、読取専用の接続で試す。権限外のリポジトリ、古い版、別ブランチ、未コミット変更、停止・復帰を試験に含める。索引へのアクセスは登録済みの対象と許可済みの利用者だけに限定する。初期値はソース全文保存なし。シンボル、パス、コメント等も外部共有対象として審査する。Omniは単一マシンでの試験用。共有Cloud Spannerの費用、PiのARM環境、Windows上の運用、サブスクの使用量削減は未測定。

同一の架空の変更依頼を通常検索と索引併用で比較する。正しい定義・関連テストの発見率、見逃し、誤った版の採用、入力トークン、所要時間、索引作成・同期時間、常駐メモリと運用費を記録する。誤った版や権限外の参照を採用した場合は接続を保留する。利用不能時は許可されたローカル検索で業務を続行する。

## Harness²

[公式の実験手順](https://github.com/google-research/harness2/blob/6868817518876de8fd170c6a8354daca273b6191/docs/EXPERIMENTS.md)にある並列・逐次の両方式を、モデル不要のデモで実行。各条件の出力先を分け、最後に同じ出力先で再実行した。Python 3.12の専用venvを使用。

| 条件 | 完了 | デモの実行数 | 編集処理の呼出数 |
|---|---:|---:|---:|
| k=1、両方式合計 | 2/2 | 14 | 16 |
| k=2、両方式合計 | 2/2 | 28 | 32 |
| k=2、同一条件で再開 | 2件スキップ | 0 | 0 |

これは決定的な編集処理と実際のPython処理の回数。料金、API要求数、開発品質の改善率へ換算できない。課題数だけで予算を決めると候補の試行・統合・評価を過小計上し得る。次は同じ総予算で、通常の1回実行、単純な複数回実行、改善案の比較の3条件を分ける。

上流の入力同一性14件、再開モード1件、ワークフロー7件が合格。入力ファイル、指示、採用した成果の変更や欠落を試すケースがある。[実装](https://github.com/google-research/harness2/blob/6868817518876de8fd170c6a8354daca273b6191/harness2/core/schedule.py)は入力の取得に失敗すると同一性のチェックを省ける。Teamsの正式な再承認では必要な証跡がなければ停止する。

```sh
uv venv --python 3.12 "$ENV"
(cd "$H2" && uv pip install --python "$ENV/bin/python" -e '.[render]')
python3 scripts/research/harness-trial.py "$ENV/bin/harness2-demo"
for name in task_input_identity requested_mode_resume workflow; do
  (cd "$H2" && "$ENV/bin/python" -m unittest discover -s tests -p "test_${name}.py")
done
```

### T4への引き渡し

各試行に課題版・入力資料のハッシュ・基準SHA・作業コピーの確認値・指示版・モデルと実行設定・使用ツール・試行番号・実測時間・費用区分・根拠を残す。失敗、候補の破棄、判定不能も含める。サブスク枠と従量課金は分離し、測れない金額をゼロ扱いしない。固定検証と独立レビューを先に用意し、未使用の課題で改善が再現できた案だけ人が採用する。適用は次の依頼から。旧設定を保持して戻せるようにする。

[公式設定](https://github.com/google-research/harness2/blob/6868817518876de8fd170c6a8354daca273b6191/docs/SETUP.md)のCodex実行はResponses API接続を使い、サンドボックス無効の構成。既存のサブスク接続・隔離条件と同等とは見なさない。本体の安全制約や個別AIの人格・記憶を自動編集しない。実モデルを用いた比較は別の隔離環境で費用・送信範囲・停止条件を設定して行う。

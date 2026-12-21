# NegiシリーズとRaspberry Pi移行の引き継ぎ

**目標は、個人の相棒と開発チームが別々に動きながら、本人がスマホから一つの案件を追えること。** 普段はPiで相談と記録を続け、重い作業の時だけPCを使う。Naviが休んでもチームの作業を止めず、Teamsの再起動中も個人の会話を保つ。

[Negi-Navi ソース](https://github.com/Negi000/Negi-Teams/tree/negi-navi) ｜ [Naviの接続設定](https://github.com/Negi000/Negi-Teams/blob/negi-navi/PARTICIPANT.md) ｜ [通信仕様](T1.md) ｜ [責務](ARCHITECTURE.md) ｜ [Teamsの計画](ROADMAP.md) ｜ [Naviの計画](https://github.com/Negi000/Negi-Teams/blob/negi-navi/ROADMAP.md)

## どこを変更するか

| 担当 | 決めること・保存先 |
|---|---|
| 本人 | 目標、共有範囲、重要操作の承認、試作品の採否 |
| Negi-Navi | 個人の会話・記憶・関心、本人の意向と自身の意見、参加と休息、通知の判断。個人DBはNaviだけが読む |
| Dots | 上位PMとして優先順位と期限を決め、実装者とは独立してレビューする |
| Negi-Teams Core | 共同作業の唯一のスケジューラ。案件権限、配送、会議、予算、Task、実行証拠と承認履歴を管理する |
| Muse | 調査、創作案、独立した仮説検証。許可された資料だけを受け取る |
| Codex・実行担当 | 許可された環境で実装・試験し、差分と検証結果を返す。自分で最終受入を確定しない |

この分担は [Teams v3の責任分界](https://github.com/Negi000/Negi-Teams/blob/b2097509617b429ac0c7d180a2bd9bce4448eb7e/docs/negi-teams-v3/01_MASTER_AMENDMENT_v3.ja.md) に合わせたもの。Naviは本人と相談できる一参加者であり、第二のPMやスケジューラを持たない。モデルや接続先を役割と分ける。未接続のAIの意見を代筆しない。

## 現在の接続と次の開発

- **動作確認済み**　T1とNavi v0.29は招待、辞退、離席、復帰、意見の送受信と失効に対応。相手はテスト参加者。T1は有効化した場合だけ起動する。v0.28のチャット形式の開発依頼は別経路で維持する。
- **既存の開発資産**　[開発版の進捗](https://github.com/Negi000/Negi-Teams/blob/b2097509617b429ac0c7d180a2bd9bce4448eb7e/docs/negi-teams-progress-20261215.md)ではTask3、File Bridge、Windows Core、スマホでの作業再開が進行中。Museでの資料読取試験と、Muse自身のT1参加は別の検証。これらの実装範囲はブランチごとに異なる。
- **次**　Teams T2で会議と共同予算を扱い、Navi v0.30は共有用の議題を用意する。T3・T4では開発版のTask3、承認、検証、File Bridgeを優先して再利用する。重複する台帳を新設せず、参加者の要求IDと既存のTask IDの対応を記録する。
- **その先**　Naviは日常の着想や日報、端末をまたぐアバター・音声、将来のスマート機器へ広げる。共有の実行権限や会議は引き続きTeamsが持つ。

### 一つの案件の流れ

本人の「歩数で相棒の表情を変えたい」から、Naviは実データを外した案を作る。T1の意見投稿までは試せる。その後の目標は、Museが案を比較し、Dotsが範囲を絞り、Coreが承認を照合し、Codexが架空の歩数で試作すること。Coreはテスト・独立レビュー・本人の受入を別々に記録する。Naviは結果と未確認点を本人へ伝える。意見、受信確認、合意はいずれも実行許可を兼ねない。

## Pi移行で維持する境界

| 場所 | 運用目標 | 移行時の確認 |
|---|---|---|
| Raspberry Pi 4・8GB・USB SSD 250GB | Teamsの共有状態とNaviの個人DBを別サービス・別権限で常駐 | Linux arm64、Node 24.14以降、node-pty等を端末ごとに導入。Windowsの起動処理・資格情報・作業ディレクトリの依存を分離 |
| 開発PC・GPU | 必要なCLI、Codex、ComfyUIやH3等の実行候補 | PC停止中は保留。起動・再試行・停止は許可範囲内。未確認の仕事を再実行しない |
| スマホ | 認証済みの本人用画面で相談・結果確認 | 管理用API、招待鍵、DBを外部へ公開しない |

**通信の注意**　既定のローカル構成はTeams管理8787、参加者8790、Navi管理4791、スマホ用4792。T1の接続先はループバック限定で、別ホストの直接参加は未対応。既存の管理APIは同一ホストを信頼するため、OSユーザーの分離に加え、参加者から管理ポートへの接続も制限する。v0.28の直接送信を残す場合は必要な操作だけ通す境界を別途設計する。

**Piでの受入条件**　PCを止めて個人会話とTeamsの配送が続くか、個別再起動後に未読が一度だけ反映されるか、失効後に送信が止まるかを確認する。SSDでバックアップ復元を試し、単独・同居それぞれの常駐メモリ、CPU、書込量、温度、復帰時間を記録する。Naviの `NAVI_BENCH_DIR=/mnt/ssd npm run bench:pi` は既存のSSDディレクトリで実行する。今回の試験はLinux x64。Pi同居、遠隔起動、実モデルでの無人開発は未検証。

## 相互接続を再現する

両方のソースを独立したディレクトリに置く。Naviの単独ブランチをTeams本体へマージしない。

```sh
git clone --single-branch -b feat/negi-series-t1 https://github.com/Negi000/Negi-Teams.git Negi-Teams
git clone --single-branch -b negi-navi https://github.com/Negi000/Negi-Teams.git Negi-Navi
cd Negi-Teams
npm ci
npm run test:series -- ../Negi-Navi
```

手元で内容を確認したソースだけを指定する。T1の権限試験、Naviの在席・復帰、旧経路での通常送信と応答欠落を一時環境で試す。外部APIキーや本番DBは不要。Navi単体の全テストはNaviディレクトリで `npm test`。基準は [Navi v0.29.0の公開時点](https://github.com/Negi000/Negi-Teams/tree/dac348b9dbd49aaac523f836dad87e3e1ae94c01)。

## 次の変更を渡すとき

1. Teamsの通信仕様を先に更新し、互換性、サンプル、失効・切断時の挙動を記載する。非互換なら新しい版を設ける。
2. Navi側は対応する版、接続設定、受信位置と個人情報の境界を確認する。自動的に他の経路へ切り替えない。
3. 両方のPR・作業記録に相手のコミット、実行コマンド、結果、未検証点を記す。経路や権限を変えたら両側で再試験する。公開するのは合成例だけとする。

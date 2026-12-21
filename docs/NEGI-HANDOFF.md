# Negiシリーズの開発引き継ぎ

2026-12-21 時点。新しいCodex Cloud環境で作業を再開する人とエージェント向け。最初に **Cloudから開発PCへ安全に接続できるか** を確認する。Teamsの起動や改修は接続の前提にしない。

## 新しいタスクの最初の依頼文

> Negi-Teams の main にある docs/NEGI-HANDOFF.md を読み、TeamsとNaviの最新ブランチ、開いているPR、作業ツリーの状態を照合してください。まず保存済み環境でTailscaleが有効かを確認し、接続先と権限が設定済みなら下記の読み取り試験まで行ってください。秘密やPCの実パスは表示しないでください。未設定の場合は不足点を特定し、推測で接続先を探さず、独立して進められる統合準備を整理してください。接続確認と製品開発の進捗を分けて報告してください。

## 1　環境を用意する

- [現行の環境作成ガイド](https://learn.chatgpt.com/docs/environments/cloud-environments#create-and-publish-an-environment) に沿い、新規タスクで「Work in → Cloud → Select environment → Create environment」、または「Settings → Codex Cloud → Environments → Create environment」。個人用の環境名は Negi-Development を推奨。Negi000/Negi-Teams と [Negi000/Negi-Navi](https://github.com/Negi000/Negi-Navi) を別ディレクトリで選択する。まずTeamsの main から本書を読む。非公開の接続用クライアントは必要なときだけ本人の許可範囲で扱う。
- 前環境は実行中チャットの設定画面にVPN項目がなく、管理側もTailscale未設定・無効。既知の接続先への認証なしの試験はプロキシの CONNECT 403 で停止した。PC側への到達・認証・実機操作は未確認。Cloud内の模擬試験では疎通、一覧、日本語読取、許可範囲外と未認証の拒否を確認済み。
- [公式VPN手順](https://learn.chatgpt.com/docs/environments/cloud-environments#private-networking-vpn) は再利用可能な環境の構成画面で **Tailscale 横の鉛筆** を選ぶ。リポジトリ選択だけで項目が現れるか、Pro 200で利用可能かは未確認。[料金表](https://learn.chatgpt.com/docs/pricing)ではVPN単独のプラン条件を確認できなかった。項目がなければ鍵は発行せず、現行の環境作成画面であることを確かめ、提供条件を公式サポートに照会する。プラグイン導入やインターネット許可だけではVPNには参加しない。
- 項目があれば専用のTailscale認証キーを **Reusable と Ephemeral の両方を有効** にして作成し、VPN専用欄で登録する。専用タグとアクセスルールで許可したPCのHTTPSだけに絞る。既存の広い許可も点検する。MagicDNSと経路を確認し、保存・PublishまたはRepublish後、対象環境を選んで新規タスクを開始する。実行中の環境には変更が自動反映されない。環境を他者と共有するとVPNの接続権限も共有され得る。

## 2　既存のPC接続を活かす

Museからの引き継ぎによると、Museは基盤側のVPNと認証情報の代理値を使い、Tailscale Serve経由のHTTPSでWindows側の既存ブリッジに接続している。Codexでも同じPC側の入口を再利用したい。Muse固有のプロキシ設定は移植しない。既存のServeやMuseの設定は維持し、PCを一般公開しない。TeamsのFile Bridgeは選択した資料の受け渡し、Task3は開発作業の管理を担う。今回の接続は両者から独立した開発環境の設定。

1. 新環境でVPNの登録と経路を確認する。本人が指定したServeの完全修飾ホスト名のみを使い、通常のHTTPSプロキシ経由で証明書を検証する。最初は認証情報を付けずに GET /health を試す。プロキシ拒否と接続先からの応答を区別する。401だけでは認証成功としない。
2. PC側にCodex専用の読み取り権限を設けてから認証試験へ進む。現行の共用資格情報では操作申請と承認を分離できない。共用トークンは流用しない。最初の許可は疎通と専用テストフォルダの一覧・読取に限定。書込、実行、承認、画面操作は対象外。
3. VPN参加用の鍵とPCサービス用のトークンは別管理。[HTTPシークレット](https://learn.chatgpt.com/docs/environments/cloud-environments#configure-environment-variables-and-network-secrets) に後者を登録し、許可ドメインを指定ホストだけにする。HTTPS 443で代理値を使う。鍵やトークンの実値をチャット、Git、コマンド履歴、ログに残さない。
4. 認証済みの疎通と、本人が用意した日本語テストファイルの読取を確認する。再作成した環境でも再現できるか確認する。公開記録には成否と検証範囲のみを残す。ホスト名、個人のパス、応答本文、非公開コード、個人DBは含めない。実機の編集やテスト実行は権限、対象、承認方法を別途決める。

## 3　コードの現在地

main だけでは開発中の機能が揃わない。表は引き継ぎ時点の記録。着手時に両リポジトリの最新リモート参照、差分、各ブランチの AGENTS.md とロードマップを確認する。未プッシュのWindows側変更はGitHubからは分からない。

| 作業先 | 確認した版 | 内容 |
|---|---|---|
| Teams main | c48d004（本書追加前） | 既定の入口。下記開発ブランチは未統合 |
| negi-teams-foundation | b209750 | [PR #1](https://github.com/Negi000/Negi-Teams/pull/1) のWindows Core・Task3・File Bridge基盤 |
| feat/task3-portable-execution | 27b8f22 | [Task3移植P0](https://github.com/Negi000/Negi-Teams/blob/27b8f22f82d0a120e588b8b37ce8f56c286edae9/docs/ops/task3-portable-execution-p0.ja.md)。Linux ARM64の起動前検証まで。隔離の証明がなければ認証前に停止。Windows限定条件を維持 |
| feat/negi-pi-t1 | add7d8d | [PR #2](https://github.com/Negi000/Negi-Teams/pull/2)。foundation向けT1。こちらがPi統合候補。[全体構想](https://github.com/Negi000/Negi-Teams/blob/feat/negi-pi-t1/docs/negi/SERIES.md)・[T1仕様](https://github.com/Negi000/Negi-Teams/blob/feat/negi-pi-t1/docs/negi/T1.md)・[Teams計画](https://github.com/Negi000/Negi-Teams/blob/feat/negi-pi-t1/docs/negi/ROADMAP.md) |
| feat/negi-series-t1 | aad5a5f | [PR #3](https://github.com/Negi000/Negi-Teams/pull/3)。main向けの別案。#2と二重に取り込まない |
| Negi-Navi main | a816cb5 | [Naviロードマップ](https://github.com/Negi000/Negi-Navi/blob/main/ROADMAP.md)。旧Teams内の一時ブランチは使用しない |

## 4　次の開発順序

目標はPi 4（8GB、USB SSD 250GB）で日常の相談と共同開発を続け、必要なときだけPCで重い処理を行うこと。本人が最終判断し、Naviは個人の相棒、Dotsは上位PM・独立レビュー、Museは調査・創作、Codexは実装・試験を担当。Teams Coreが共有作業を一元管理する。Naviが離席しても協議を続け、Teamsが停止しても個人会話を保つ。

1. 移植とT1を別作業ツリーで照合し、統合候補で回帰試験。下記の一時統合試験でT1と旧チャットの接続を確認。Task3の固定検証には環境依存の失敗が残る。実際のマージは別判断。移植側はLinuxのファイル・通信制限、専用ホストの隔離・停止証明、Pi実機への配布と端末間引き渡しが残る。
2. Teams T2で会議・共同予算を管理し、Navi v0.30の確認済み議題を提出、照会、取消まで接続する。T1の意見投稿を代用しない。下書きの確認だけで自動送信しない。
3. Teams T3は正式依頼の受付・実行管理。既存Task3を再利用する。T4は版付き成果と独立検証・訂正を管理する。Navi v0.31の希望と報告の照合、v0.32の本人用振り返りは単体実装済み。正式な結果受信、差戻し・採否返信、訂正・撤回の反映は残る。
4. 架空の歩数で相棒の表情を変える試作で、提案から協議、承認、実装、独立レビュー、本人の採否まで通す。実サービスと模擬参加者の結果を分ける。Pi単独・Teams待機・開発中の応答、子プロセス込みメモリ、CPU、SSD書込を比較する。以降は日常連携、アバター・音声、常時運用、実世界連携へ。具体的な不具合がない限り、完了した人格調整の繰り返しに戻らない。

## 5　回帰試験と引き継ぎの更新

Node.js 24.14以降。信頼済みのTeamsのT1作業コピーとNaviを兄弟ディレクトリに置く。次はその親ディレクトリからの例。既定のTeams mainには test:series がない。

```sh
(cd Negi-Navi && npm ci && npm run check && npm test)
(cd Negi-Teams && npm ci && npm run test:series -- ../Negi-Navi)
```

前回はNavi実装 00f5df5 で269件成功。Teams add7d8d とT1参加、旧チャット依頼の通常・応答消失試験が成功。Pi実機・実モデル・現行移植版との結合は未確認。検証済みの変更は各リポジトリに分けてプッシュし、リモートのSHAを照合する。次の担当が迷わないよう、両側の版・確認結果・残件を更新する。

## 6　Codex Cloud での一時統合試験

Linux x64、Node.js 24.22.3。共通基点 b209750 の T1 と Task3 移植版から一時ツリー e43147550e6fbacd40d35d1b5d48ab26190f73a7 を生成。main 独自のモデル設定などは含まない。下記は信頼済みの両リポジトリを横に置き、Teams で対象の参照を取得した後、Teams ルートで行う。Navi は a816cb53ab7f5731e78ffb88a61f216089e44910 を使用した。

```bash
set -eo pipefail
navi=$(realpath ../Negi-Navi)
tree=$(git merge-tree --write-tree add7d8dadd500e5e85a82ff22e299660f599077d 27b8f22f82d0a120e588b8b37ce8f56c286edae9)
dir=$(mktemp -d)
git archive "$tree" | tar -xf - -C "$dir"
cd "$dir"
npm ci --no-audit --no-fund
npm run test:series -- "$navi"
node --import tsx --test test/{linuxVerification,task3PortableVerification,task3RuntimeFiles,task3StandaloneGit}.test.ts
```

- T1 単体5件、試験参加者3者、Navi の離席・再起動・失効、旧チャットの通常送信・受付応答消失が成功。旧チャットの受け手は試験用 CLI。Muse・Dots の実参加は未確認。
- Task3 関連は24件成功、2件失敗。linuxVerification の片側停止と task3PortableVerification の固定検証で、終了確認が成立しなかった。単独で補助スクリプトを起動しても、起動前に /proc/thread-self/children の読取が FileNotFoundError で停止した。終了証明の要件を維持し、対応する Linux で再試験する。Pi 実機と Windows の試験は未実施。
- PC 接続は別途検証する。VPN 設定だけでは到達や読取権限を確認できない。次の製品連携は T2 の議題提出・照会・取消。T1 の意見に実行権限を付けない。

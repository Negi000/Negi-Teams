# Negi-Teams の共同開発機能を変更するとき

- シリーズ横断の変更は [Pi移行と相互接続](docs/negi/SERIES.md) を参照し、信頼済みのNaviソースで npm run test:series -- ../Negi-Navi を実行する。両方のSHAと未確認点を残す。
- [共同開発の計画](docs/negi/ROADMAP.md) と [Negiシリーズの設計](docs/negi/ARCHITECTURE.md) を確認する。利用可能な機能と設計目標を分ける。
- 共有通信、会議、権限、費用上限、タスク、検証記録の整合性はTeamsが担う。Navi停止時にも他の参加者が活動できることを試す。
- 個人記憶、人格、参加意思、本人への声かけは各参加者に委ねる。共有仕様を変えるときは互換性と移行方法を記録する。
- 外部参加者の変更は [T1通信仕様](docs/negi/T1.md) を参照する。Node 24 で npm run test:participants を実行し、管理用経路との分離と既存互換性を保つ。

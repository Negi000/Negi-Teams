# 合成Markdown/JSONの実Drive転送試験

> 公開用に端末内の証跡へのリンクを省き、個別の接続先や識別子は必要に応じて例に置き換えています。

2026-11-14 JST。利用者が指定した転送・SHA-256一致・重複防止までで停止。Muse操作、自動継続の再開、Coreの変更は行っていない。

## 宛先と範囲

所有者限定の `File-Bridge-Example`（ID `非公開`）に、既存sampleの専用サブフォルダを作成した。Drive APIの実メタデータが返した MUSE-PROBE-001 を内蔵ブラウザでも確認した。

既存 `museProbeSample`、`TransferService`、`previewDriveTransfer`、`checkApprovedDrivePlan`、`publishApprovedDrivePlan` を使用。入力2件に加え、既存転送形式に必要な照合用instructions/manifestを含めた4ファイル・1,611バイトの計画を先に保存・提示した。実README、私用資料、認証情報は送っていない。

保存済みDesktopクライアントを再利用し、同じアカウントに特定ファイルのみの権限が付与済みであることを画面で確認して再認証した。権限の拡張、新しい認証情報の発行、追加の本人操作は不要だった。トークンは今回もプロセス内だけで使用。

## SHA-256の実読戻し結果

| Drive内のパス | バイト | 元データと読戻しのSHA-256（完全一致） |
| --- | ---: | --- |
| inputs/sample.md | 107 | `4475947bb61fcc02815704296ab830f63135fa0dae50050cd0832cc40e5652d4` |
| inputs/sample.json | 96 | `ec84cbaa74429bac8cbc6c2066cbc6e1748bc94bf1fd8d994ba96f72e87d1507` |
| instructions.md | 295 | `3c7bbdd8f8c3cfef3854685b67ec2eaedda7a745b2d84554342b1aabe343d8b5` |
| manifest.json | 1,113 | `394de15f4ccb5ffe8c9ba9701c3b6f1e500dd731d9e7999d7cfd7036f84890b5` |

本体のDrive検証に加え、実Driveから `alt=media` で4件を上限付きで読み戻し、バイト数・SHAを送信計画と照合した。Mockの一致を実転送の証拠にしていない。

## 重複防止と観測上の不合格

同じ計画hashで転送処理を計2回実行し、両方が `DRIVE_VERIFIED` を返した。初回は6フォルダ作成と4ファイル転送、再実行はGET 69件・リモート書込み0件。前後で4ファイル・6フォルダ（計10アイテム）のID・個数、ファイル名・親・サイズ・SHA等が一致し、同じファイルIDのreceiptを返した。追加ファイルは0件。

最初の観測スクリプトは、内容照合に不要なGoogleの `version` まで完全一致を要求していた。`sample.md` のversionだけが2から3へ変わり、観測処理はexit 1になった。版番号の変化原因は未確定であり、Googleの内部処理と断定しない。再実行からのPOST/PUT等は0件、ID・件数・内容メタデータ・SHAは一致していた。

原記録と失敗理由を保持し、転送や認証を再実行せず、保存された実応答を別の `verify-saved-results.mjs` で検査した。要求された条件の検査はexit 0、`TRANSFER_SHA256_IDEMPOTENCY_VERIFIED`。観測スクリプト全体が正常終了したという報告ではない。

## 証拠と終了

- 送信計画：宛先・全パス・バイト数・SHA・承認範囲hash。
- 元の観測結果と失敗：実転送2回、前後メタデータ、読戻しSHA、HTTP方式別の件数。秘密のheaders・URL query・tokenは保存していない。
- 最終検査結果：原記録のSHA、観測条件の訂正、同一ID・件数・内容と重複0件を明記。

実Driveの転送先

アプリケーションソースの修正・依存導入・ビルド・Docker追加は0件。小さい合成資料、既存のLocal/Mock保存、実Driveの予約/receiptと診断記録をDへ保存した。実転送処理と認証待受は終了しており、新たな常駐処理はない。最小実用化計画2は完了。3のMuse実読取・回答取り込みには進んでいない。

# ShopLite

## 起動と動作確認

1. VS Code でこのフォルダーを開き、DevContainer で再度開きます。初回作成時は依存パッケージのインストールが終わるまで待ちます。
2. コンテナ内のターミナルで `npm run dev` を実行します。
3. VS Code で転送された 3000 番ポートをブラウザーで開き、商品一覧を確認します。ログイン欄に表示されるデモ用パスワードでログインできます。
4. 型検査とテストを実行するには、別のターミナルで `npm run check` を実行します。

データベースは `var/shoplite.sqlite` に保存されます。サーバーはターミナルで Ctrl+C を押して停止します。

## バッチの手動実行

期限切れの仮押さえを解放するには `npm run batch:reservations`、前日の日次売上を集計するには `npm run batch:sales` を実行します。日付を指定する場合は `npm run batch:sales -- 2026-11-16` のように実行します。日付は日本時間で扱います。

## 模擬決済の切り替え

サーバーを停止してから、次のいずれかのコマンドで起動します。データベースを削除する必要はありません。

```bash
PAYMENT_MODE=success npm run dev
PAYMENT_MODE=failure npm run dev
PAYMENT_MODE=timeout npm run dev
```

切り替え後は再ログインし、カートと配送先を確認して注文を確定してから、注文履歴で状態を確認します。指定を省略すると `success` になります。確認後はサーバーを停止し、`PAYMENT_MODE=success npm run dev` で戻します。

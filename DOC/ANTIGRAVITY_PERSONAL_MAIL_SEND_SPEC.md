# Antigravity 向けバックエンド構築指示書：個人メール送信機能（SMTP中継・添付10MB・自動BCC・POP同一認証）

- **作成日時**: 2026-12-09 16:47 (JST)
- **対応フロントエンドバージョン**: `v2026.12.09 #9 (JST)`
- **対象ファイル**: `routes/personalMail.js`（Express + `nodemailer` + `multer` + MS SQL Server `mssql`）

---

## 1. 設計方針（厳守事項）
1. **サーバー無保存ポリシーの徹底**
   - メール件名・本文・添付ファイルの実体は **NAS の DB およびディスクへ一切保存しない**。
   - 添付ファイルは必ず **`multer.memoryStorage()`（メモリ上のみ）** で受け取り、そのまま `nodemailer` 経由で SMTP サーバーへ送信して破棄すること。
2. **SMTP 認証方式**
   - 送信先の `smtpHost` / `smtpPort` / `smtpSecure` は既存の `dbo.MailServerProfiles` の登録値を使用。
   - SMTP-AUTH の認証情報は、各メンバーの **`dbo.UserMailAccounts` に登録済みの `mailUser` と復号済みパスワード（POP3と同一）** を使用する。
3. **差出人固定・アクセス分離**
   - `From` アドレスはクライアント入力を一切信用せず、認証済みセッション **`req.authUser.id`** に紐づく有効アカウントの `displayEmail || mailUser` に強制固定する。
   - すべての宛先・件名・`In-Reply-To` / `References` から改行コード（`\r`, `\n`）を除去し、メールヘッダインジェクションを完全に防止する。
   - `smtpHost` に対しても `receiveHost` と同じ接続先ホスト安全検証（プライベートIP拒否／`PERSONAL_MAIL_ALLOWED_INTERNAL_HOSTS` 許可）を適用する。

---

## 2. REST API 契約（フロントエンドと完全一致）

すべて既存 Bearer 認証配下・JST (`+09:00`) 準拠。

### ① `GET /api/personal-mail/me/status` の拡張（既存互換）
既存の `account` オブジェクトに以下フィールドを追加返却する：
```json
{
  "assigned": true,
  "isEnabled": true,
  "account": {
    "accountId": "...",
    "serverId": "...",
    "serverName": "...",
    "protocol": "pop3",
    "mailUser": "yamada@example.co.jp",
    "displayEmail": "yamada@example.co.jp",
    "isEnabled": true,
    "smtpConfigured": true,
    "smtpHost": "smtp.example.co.jp",
    "smtpPort": 587
  }
}
```
- `smtpConfigured`: `Boolean(server.smtpHost && String(server.smtpHost).trim())`

### ② `POST /api/personal-mail/me/send`（新規）
- **Content-Type**: `multipart/form-data`
- **Multer 設定**:
  - `multer({ storage: multer.memoryStorage(), limits: { files: 10, fileSize: 10 * 1024 * 1024 } }).array('attachments', 10)`
  - 受信後、全添付ファイルの合計バイト数 `sum(f.size)` が **`10 * 1024 * 1024`（10MB）を超過する場合は `400 Bad Request`** を返す。
  - ※ 日本語ファイル名が文字化けしないよう、必要に応じて `Buffer.from(file.originalname, 'latin1').toString('utf8')` 補正（または UTF-8 妥当性チェック）を行うこと。
- **フォームフィールド**:
  - `to`: JSON配列文字列（例: `'["a@example.com"]'`）またはカンマ区切り文字列（必須・有効アドレス1件以上）
  - `cc`: JSON配列文字列またはカンマ区切り文字列（任意）
  - `bcc`: JSON配列文字列またはカンマ区切り文字列（任意）
  - `autoBccSelf`: `'true'` | `'false'`（任意・`'true'` 時は本人の `displayEmail || mailUser` を `bcc` 配列へ重複なく自動追加）
  - `subject`: 件名文字列（必須・CR/LF除去・最大500文字）
  - `text`: プレーンテキスト本文（任意・最大200,000文字）
  - `inReplyTo`: 返信元 Message-ID（任意・CR/LF除去）
  - `references`: 参照 Message-ID 列（任意・CR/LF除去）
  - `attachments`: 添付ファイル配列（最大10件・合計10MB以内）
- **バリデーション・レート制限**:
  - `to` / `cc` / `bcc` 合計宛先数は最大 `50` 件（超過時は `400`）。
  - サーバー設定に `smtpHost` が未登録の場合は `400`（`SMTPサーバーが設定されていません`）。
  - ユーザー単位レート制限（例：1分あたり10通、1時間あたり60通まで／超過時は `429`）。
- **SMTP 送信（Nodemailer）**:
  ```js
  const transporter = nodemailer.createTransport({
    host: server.smtpHost,
    port: Number(server.smtpPort) || (server.smtpSecure ? 465 : 587),
    secure: Boolean(server.smtpSecure), // true: SMTPS 465, false: STARTTLS 587
    auth: {
      user: account.mailUser,
      pass: decryptedMailPass, // POP3と同一パスワード
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
  ```
  - `from`: `{ name: cleanDisplayName, address: selfEmail }`（`selfEmail = account.displayEmail || account.mailUser`）
  - `attachments`: `files.map((f) => ({ filename: safeFilename(f), content: f.buffer, contentType: f.mimetype || 'application/octet-stream' }))`
- **レスポンス (`200 OK`)**:
  ```json
  {
    "success": true,
    "messageId": "<xxxx@example.co.jp>",
    "sentAt": "2026-12-09T16:47:00+09:00",
    "accepted": ["a@example.com"],
    "rejected": []
  }
  ```

### ③ 管理画面 接続テストへの SMTP 検証追加（既存API拡張）
1. **`POST /api/personal-mail/admin/servers/test` および `/servers/:id/test`**
   - リクエスト（またはDBレコード）に `smtpHost` が含まれる場合、受信サーバー疎通テストに加えて SMTP ポートへの TCP/TLS 接続テストも実施し、両方の結果を `message` に含めて返却する。
2. **`POST /api/personal-mail/admin/accounts/:userId/test`**
   - 割り当て先サーバーに `smtpHost` が設定されている場合、POP3/IMAP ログインテストに加えて `transporter.verify()` で **POP3同一ID/PW による SMTP 認証テスト**も実施し、結果（例：`POP3認証OK（871件） / SMTP認証OK`）を `message` へ反映する。

---

## 3. 送信監査ログ（任意・推奨／本文・件名は一切保存しない）

トラブル追跡・誤送信監査用にメタ件数のみ記録する場合は、以下のように **件名・宛先・本文・添付を一切含まない** 軽量テーブルとする：

```sql
IF OBJECT_ID('dbo.UserMailSendLogs', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.UserMailSendLogs (
    id                   BIGINT IDENTITY(1,1) PRIMARY KEY,
    userId               NVARCHAR(64)   NOT NULL,
    accountId            NVARCHAR(64)   NOT NULL,
    recipientCount       INT            NOT NULL,
    attachmentCount      INT            NOT NULL DEFAULT 0,
    totalAttachmentBytes INT            NOT NULL DEFAULT 0,
    autoBccSelf          BIT            NOT NULL DEFAULT 1,
    status               NVARCHAR(16)   NOT NULL, -- 'success' | 'error'
    errorMessage         NVARCHAR(500)  NULL,
    sentAt               DATETIMEOFFSET NOT NULL DEFAULT SYSDATETIMEOFFSET()
  );
  CREATE INDEX IX_UserMailSendLogs_User_SentAt
    ON dbo.UserMailSendLogs (userId, sentAt DESC);
END;
```

---

## 4. 検証チェックリスト
- [ ] `GET /api/personal-mail/me/status` が `account.smtpConfigured` を返すこと
- [ ] 管理画面「個人メール連携」のログインテストで POP3 と SMTP（同一ID/PW）の両方の認証成功が確認できること
- [ ] `POST /api/personal-mail/me/send` で新規送信・返信（`In-Reply-To` 付与）・転送が正常送信されること
- [ ] `autoBccSelf=true` 時に自分自身へ BCC 控えが届くこと
- [ ] 添付ファイル（日本語ファイル名含む）が合計 10MB 以内で正常送信され、10MB 超過時は `400` で拒否されること
- [ ] NAS ディスクおよび DB にメール本文・件名・添付バイナリが一切保存されていないこと
- [ ] クライアントから偽装した `from` や改行入りヘッダを送っても拒否・無視されること

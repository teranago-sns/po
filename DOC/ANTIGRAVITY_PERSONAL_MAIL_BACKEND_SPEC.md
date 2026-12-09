# Antigravity 向けバックエンド構築指示書：個人メール閲覧中継 API（Phase 1）＋ スケジュール (`GET /api/events`) 障害耐性改修

- **作成日時**: 2026-12-09 14:20 (JST)
- **対応フロントエンドバージョン**: `v2026.12.09 #3 (JST)`
- **対象リポジトリ／環境**: Synology NAS 本番 API サーバー（Express / Node.js + MS SQL Server `mssql`）
- **同梱内容**:
  1. **【新規】個人メール閲覧機能（Phase 1: POP3 読み取り専用・サーバー無保存中継 API ＆ 管理者設定 API）**
  2. **【併合改修】スケジュール (`GET /api/events`) 障害耐性・遅延対策（`ANTIGRAVITY_EVENTS_RESILIENCE_MEMO.md` 統合分）**

---

# 第1部：個人メール閲覧機能（Phase 1: 受信・閲覧・ローカル保存方式）

## 1. アーキテクチャ方針（厳守事項）
1. **メール内容のサーバー無保存（ステートレス中継）**:
   - メールヘッダー・本文・添付ファイルは **SQL Server・NAS ディスク・サーバーログのいずれにも一切保存しないこと**。
   - 端末ブラウザの `IndexedDB` にのみ保存し、NAS API は認証・メールサーバー通信・MIME パース（`mailparser`）の中継のみを行う。
2. **POP3 読み取り専用（`DELE` コマンド絶対禁止）**:
   - 会社メールサーバーは容量制約から PC 側で POP3 運用されているため、本 API から **`DELE` コマンドは絶対に送信しないこと**（IMAP を選択した場合も `EXAMINE` 読み取り専用＋`BODY.PEEK[]` を使用し既読フラグ変更・削除を行わない）。
3. **管理者による事前割り当て＆未割り当てメンバー自動非表示**:
   - 管理者が許可メールサーバー（複数可）および各メンバーのメールログインID・パスワードを登録する。
   - パスワードは **AES-256-GCM で暗号化して DB 保存**し、API レスポンス（管理画面含む）へ平文パスワードを返すことは一切禁止する（`hasPassword: true/false` のみ返却）。
4. **既存機能の保持**:
   - 既存の `routes/email.js`（SMTP 通知送信・掲示板取込 POP3）には一切悪影響を与えないよう、別ルーターファイル `routes/personalMail.js` として新設し、`app.use('/api/personal-mail', personalMailRouter)` および耐障害マウントで組み込むこと。

---

## 2. MS SQL Server テーブル定義（DDL）

```sql
-- 1. 許可メールサーバー設定テーブル（複数サーバー対応）
IF OBJECT_ID('dbo.MailServerProfiles', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.MailServerProfiles (
    id              NVARCHAR(64)   NOT NULL PRIMARY KEY,
    name            NVARCHAR(120)  NOT NULL,
    protocol        NVARCHAR(16)   NOT NULL DEFAULT 'pop3', -- 'pop3' | 'imap'
    receiveHost     NVARCHAR(255)  NOT NULL,
    receivePort     INT            NOT NULL DEFAULT 995,
    receiveSecure   BIT            NOT NULL DEFAULT 1,
    smtpHost        NVARCHAR(255)  NULL,                    -- Phase 2 将来拡張用
    smtpPort        INT            NULL,
    smtpSecure      BIT            NULL,
    isDefault       BIT            NOT NULL DEFAULT 0,
    isActive        BIT            NOT NULL DEFAULT 1,
    notes           NVARCHAR(500)  NULL,
    createdAt       DATETIMEOFFSET NOT NULL DEFAULT SYSDATETIMEOFFSET(),
    updatedAt       DATETIMEOFFSET NOT NULL DEFAULT SYSDATETIMEOFFSET()
  );
END;

-- 2. メンバー別個人メールアカウント割り当てテーブル
IF OBJECT_ID('dbo.UserMailAccounts', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.UserMailAccounts (
    id                NVARCHAR(64)   NOT NULL PRIMARY KEY,
    userId            NVARCHAR(64)   NOT NULL UNIQUE,       -- dbo.Users.id（1ユーザー1アカウント）
    serverId          NVARCHAR(64)   NOT NULL,              -- dbo.MailServerProfiles.id
    mailUser          NVARCHAR(255)  NOT NULL,              -- メールログインID
    displayEmail      NVARCHAR(255)  NULL,                  -- 表示用メールアドレス
    encryptedPass     NVARCHAR(MAX)  NOT NULL,              -- AES-256-GCM 暗号化文字列 (v1:iv:tag:ciphertext)
    passwordUpdatedAt DATETIMEOFFSET NULL,
    isEnabled         BIT            NOT NULL DEFAULT 1,
    lastTestedAt      DATETIMEOFFSET NULL,
    lastTestStatus    NVARCHAR(16)   NULL,                  -- 'success' | 'error'
    lastTestMessage   NVARCHAR(500)  NULL,
    createdAt         DATETIMEOFFSET NOT NULL DEFAULT SYSDATETIMEOFFSET(),
    updatedAt         DATETIMEOFFSET NOT NULL DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT FK_UserMailAccounts_Server FOREIGN KEY (serverId) REFERENCES dbo.MailServerProfiles(id)
  );
  CREATE INDEX IX_UserMailAccounts_ServerId ON dbo.UserMailAccounts(serverId);
END;
```

- **二重永続化（ローカル JSON フォールバック）**:
  - 既存の他テーブルと同様、SQL 一時障害時に備え `MailServerProfiles` と `UserMailAccounts`（**`encryptedPass` は必ず暗号化済みのまま**）のみローカル JSON へバックアップしてもよいが、メール本文・ヘッダー・添付は絶対にローカルファイルへ書き出さないこと。

---

## 3. パスワード暗号化仕様（AES-256-GCM）

- 環境変数 `PERSONAL_MAIL_ENC_KEY`（32バイト鍵 / 64文字 hex または任意文字列から `crypto.scryptSync` / `sha256` で32バイト導出）を使用すること。未設定時は既存の NAS 暗号化鍵環境変数へフォールバックし、鍵未設定のまま平文保存することは厳禁。
- 暗号化フォーマット例: `v1:<12byte-iv-base64>:<16byte-authTag-base64>:<ciphertext-base64>`
- 毎回 `crypto.randomBytes(12)` で新しい IV を生成すること。
- ログ（`console.log`, `console.error`, アクセスログ等）に `mailPass` や復号済みパスワードを絶対に出力しないこと。

---

## 4. REST API 契約（フロントエンドと完全一致）

すべてのエンドポイントは既存の Bearer トークン認証ミドルウェア配下に配置すること。
日時はすべて **JST (`+09:00`)** を基準に ISO 8601 形式で返却すること。

### 4-1. 管理者向け API（要：管理者権限チェック `req.authUser.isAdmin === true || req.authUser.role === 'admin'`）

| メソッド | パス | 機能・レスポンス契約 |
| :--- | :--- | :--- |
| `GET` | `/api/personal-mail/admin/servers` | 登録済みサーバー一覧を返す -> `{ servers: MailServerProfile[] }`（各要素に `readOnly: true` を付与） |
| `POST` | `/api/personal-mail/admin/servers` | サーバー新規登録。`isDefault: true` の場合は他レコードの `isDefault` を `0` に更新 -> `{ server }` |
| `PUT` | `/api/personal-mail/admin/servers/:id` | サーバー更新 -> `{ server }` |
| `DELETE` | `/api/personal-mail/admin/servers/:id` | サーバー削除。割り当て中メンバーがいる場合は `409 Conflict` でエラーメッセージ返却 -> `{ success: true }` |
| `POST` | `/api/personal-mail/admin/servers/test` | 保存前ドラフト `{ protocol, receiveHost, receivePort, receiveSecure }` の TCP/TLS 接続＋挨拶応答 (`+OK` / `* OK`) 疎通確認 -> `{ success, message, latencyMs }` |
| `POST` | `/api/personal-mail/admin/servers/:id/test` | 登録済みサーバーの疎通確認 -> `{ success, message, latencyMs }` |
| `GET` | `/api/personal-mail/admin/accounts` | 全メンバーの割り当て一覧を返す -> `{ accounts: AdminMemberMailAccount[] }`（※`encryptedPass` は絶対に返さず、`hasPassword: Boolean(row.encryptedPass)` のみ返却） |
| `PUT` | `/api/personal-mail/admin/accounts/:userId` | メンバーアカウントの新規登録／更新（UPSERT）。Body: `{ serverId, mailUser, displayEmail?, mailPass?, isEnabled }`。<br>・新規作成時は `mailPass` 必須。<br>・更新時に `mailPass` が空文字／未指定の場合は既存の `encryptedPass` を維持すること。 -> `{ account }` |
| `DELETE` | `/api/personal-mail/admin/accounts/:userId` | メンバーアカウント割り当て解除 -> `{ success: true }` |
| `POST` | `/api/personal-mail/admin/accounts/:userId/test` | 登録済みID/暗号化PWを復号して POP3 (`USER`/`PASS`/`STAT`/`QUIT`) または IMAP (`LOGIN`/`STATUS INBOX`/`LOGOUT`) でログイン確認。結果で `lastTestedAt`, `lastTestStatus`, `lastTestMessage` を更新 -> `{ success, message, messageCount, protocol }` |

### 4-2. メンバー本人向け API（要：ログイン認証・**`req.authUser.id` 固定で IDOR 完全防止**）

> **重要**: リクエストボディ・クエリから `userId` や `host` を受け取ってはならない。必ず認証済みセッションの `req.authUser.id` から `dbo.UserMailAccounts` と `dbo.MailServerProfiles` を結合参照すること。

#### ① `GET /api/personal-mail/me/status`
- 自分の割り当て有無を確認（サイドバー「メール」表示制御用）。
- 未登録または `isEnabled = 0` または紐づくサーバーが `isActive = 0` の場合:
  ```json
  { "assigned": false, "isEnabled": false, "account": null }
  ```
- 有効な場合:
  ```json
  {
    "assigned": true,
    "isEnabled": true,
    "account": {
      "accountId": "...",
      "serverId": "...",
      "serverName": "会社メール（POP3）",
      "protocol": "pop3",
      "mailUser": "yamada@example.co.jp",
      "displayEmail": "yamada@example.co.jp",
      "isEnabled": true
    }
  }
  ```

#### ② `POST /api/personal-mail/me/sync-headers`
- Request Body: `{ knownUidls?: string[], limit?: number }`（`limit` 既定 `80`、上限 `150`）
- **POP3 動作手順（`DELE` 絶対禁止）**:
  1. `USER` / `PASS` でログイン
  2. `UIDL` を実行し、サーバー上の全 `(msgNum, uidl)` 一覧を取得（`activeServerUidls` = 全 UIDL 配列、`serverTotalCount` = 件数）
  3. 任意で `LIST` を実行してバイトサイズマップを取得
  4. 新しいメール優先（`msgNum` 降順）で、`knownUidls` に含まれない未取得 UIDL を最大 `limit` 件抽出
  5. 各対象に対して **`TOP <msgNum> 0`**（ヘッダーのみ取得・本文未取得）を実行し、`simpleParser` で `subject`, `from`, `to`, `cc`, `date`, `messageId`, `Content-Type`（`multipart/mixed` 等から `hasAttachments` 推定）を抽出
     - ※ 万一サーバーが `TOP` 非対応で `-ERR` を返した場合のみ `RETR` へフォールバックしてヘッダーだけ抽出（本文は返さず破棄）
  6. `QUIT` で安全に切断
- **Response**:
  ```json
  {
    "headers": [
      {
        "uidl": "00001234abcd",
        "messageId": "<...>",
        "subject": "件名",
        "from": [{ "name": "差出人名", "address": "sender@example.com" }],
        "fromText": "差出人名 <sender@example.com>",
        "to": [{ "name": "", "address": "yamada@example.co.jp" }],
        "toText": "yamada@example.co.jp",
        "cc": [],
        "ccText": "",
        "date": "2026-12-09T14:15:00+09:00",
        "size": 12480,
        "hasAttachments": true
      }
    ],
    "activeServerUidls": ["00001234abcd", "..."],
    "serverTotalCount": 42,
    "syncedAt": "2026-12-09T14:20:00+09:00",
    "protocol": "pop3"
  }
  ```

#### ③ `POST /api/personal-mail/me/message`
- Request Body: `{ uidl: string }`
- **POP3 動作手順（`DELE` 絶対禁止）**:
  1. `USER` / `PASS` → `UIDL` で現在の `uidl -> msgNum` を解決
  2. 該当 `uidl` がサーバーに存在しない場合（PC の POP3 等で削除済み）:
     - `HTTP 404` で `{ found: false, unavailableOnServer: true, error: 'サーバー上に該当メールが存在しません' }` を返却
  3. 存在する場合: `RETR <msgNum>` で生 MIME を取得し、`mailparser` (`simpleParser`) でパース
  4. `QUIT` で安全に切断
  5. パース結果から `textBody`, `htmlBody`, `attachments`（メタ情報のみ：`index`, `filename`, `contentType`, `size`, `contentId`, `isInline` ※バイナリ本体は含めない）を返却
     - ※ インライン画像（`cid:...`）で小容量（例: 512KB 以下・PNG/JPEG/GIF/WEBP）のものは `htmlBody` 内の `cid:...` を `data:image/...;base64,...` へ置換しておくと HTML メールが綺麗に表示される（SVG は置換しない）
- **Response (`200 OK`)**:
  ```json
  {
    "found": true,
    "message": {
      "uidl": "00001234abcd",
      "messageId": "<...>",
      "subject": "件名",
      "from": [{ "name": "差出人", "address": "sender@example.com" }],
      "fromText": "差出人 <sender@example.com>",
      "to": [{ "name": "", "address": "yamada@example.co.jp" }],
      "toText": "yamada@example.co.jp",
      "cc": [],
      "ccText": "",
      "replyTo": [],
      "date": "2026-12-09T14:15:00+09:00",
      "textBody": "テキスト本文...",
      "htmlBody": "<p>HTML本文...</p>",
      "attachments": [
        {
          "index": 0,
          "filename": "見積書.pdf",
          "contentType": "application/pdf",
          "size": 245120,
          "isInline": false
        }
      ]
    }
  }
  ```

#### ④ `POST /api/personal-mail/me/attachment`
- Request Body: `{ uidl: string, attachmentIndex: number }`
- **動作手順**:
  1. `UIDL` で `msgNum` を解決（無ければ `404` + `{ unavailableOnServer: true }`）
  2. `RETR <msgNum>` → `simpleParser` → `parsed.attachments[attachmentIndex]` を取得（範囲外なら `404`）
  3. `QUIT` で切断
  4. レスポンスヘッダーを設定してバイナリをそのままストリーム返却（NAS ディスクへ一時保存しないこと）:
     - `Content-Type`: 添付の MIME タイプ（ただし `text/html` / `image/svg+xml` 等の危険 MIME は `application/octet-stream` へ強制置換）
     - `X-Content-Type-Options: nosniff`
     - `Content-Disposition: attachment; filename*=UTF-8''<encodedFilename>`
     - `Cache-Control: no-store`

---

## 5. セキュリティ＆安定性要件（必須）
1. **SSRF 対策**: サーバー登録・接続テスト時に `receiveHost` / `smtpHost` を DNS 解決または文字列検証し、ループバック・リンクローカル・クラウドメタデータ・プライベートアドレス（`127.0.0.0/8`, `localhost`, `::1`, `169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`）への接続を拒否すること（社内プライベート IP のメールサーバーを例外許可する必要がある場合のみ環境変数 `PERSONAL_MAIL_ALLOWED_INTERNAL_HOSTS` でホワイトリスト明示許可）。
2. **タイムアウト＆同時実行制御**:
   - POP3/IMAP ソケット接続には明示的なタイムアウト（接続 10 秒・コマンド全体 25 秒）を設定し、異常時は必ずソケット破棄すること。
   - 同一ユーザーからの多重同期を防止するインメモリロック（例: `Map<userId, Promise>`）を入れ、POP3 メールボックスロック競合（`-ERR maildrop already locked`）を回避すること。
3. **文字コード対応**: 日本語メールの `ISO-2022-JP` / `Shift_JIS` / `UTF-8` や RFC 2047 ヘッダーエンコードは既存の `mailparser`（`simpleParser`）を活用して文字化けなくデコードすること。
4. **パラメータ化クエリ**: SQL Server へのアクセスはすべて `request.input(...)` によるパラメータバインドを使用すること。

---

# 第2部：スケジュール (`GET /api/events`) 障害耐性・遅延対策（併合改修分）

> フロントエンド側は `v2026.12.09 #1 (JST)` で先行対応済み（15秒タイムアウト・形式異常検知・突然の0件返却時の1回再確認ガード・初回読み込み表示）。今回あわせてバックエンド `routes/events.js` 側も以下3点を改修してください。

### 1. SQL 取得失敗かつバックアップ空のときに `200 OK []` を返さない（最優先）
- **現状の問題**: `GET /api/events` で SQL Server (`dbo.Events`) クエリが失敗し `events.json` へフォールバックした際、`events.json` が未存在または空 (`[]`) だと **`HTTP 200 OK` + `[]`** を返してしまい、フロント側が正常な「予定0件」と誤認して既存予定を消去＆異常インジケーター未点灯になる。
- **改修要件**:
  - SQL 取得に成功して本当に0件だった場合のみ `200 OK []` を返す。
  - SQL 取得に失敗し、かつフォールバックファイルにも有効なデータが無い場合は **`503 Service Unavailable`**（`{ error: 'イベントデータの取得に一時的に失敗しました' }`）を返すこと。
  - フォールバックファイルから返却した場合はサーバーログへ警告を出力し、任意で `X-Data-Source: file-fallback` ヘッダーを付与すること。

### 2. `events.json` フォールバックキャッシュの空配列固定化の防止
- **現状の問題**: `loadEventsFromFile()` が一度空配列 `[]` をキャッシュすると、以降ファイルが復旧しても再読込されにくい。
- **改修要件**:
  - キャッシュが空、またはファイルの `mtimeMs` が変化している場合は必ずディスクから再読込すること。
  - SQL 正常取得時の定期バックアップ同期を維持し、既存の二重永続化を絶対に損なわないこと。

### 3. `dbo.Events` 読み取り時のロック待ち・タイムアウト対策およびログ強化
- **改修要件**:
  - 点検スケジューラーの一括更新・バックアップ処理と重なっても `GET /api/events` が長時間ブロックされないよう、読み取りクエリでのロック待ち軽減（`WITH (NOLOCK)` または DB 側 `READ COMMITTED SNAPSHOT` 方針）および明示的なクエリタイムアウトを適用すること。
  - クエリ実行時間が 3 秒以上かかった場合や SQL エラー発生時に、**JST タイムスタンプ・経過時間（ms）・原因**をログ出力すること。

---

# 第3部：反映後の検証チェックリスト

### 個人メール連携
- [ ] `dbo.MailServerProfiles` と `dbo.UserMailAccounts` が正常に作成されること
- [ ] 管理者メニュー「個人メール連携」から POP3 サーバー登録・疎通テストができること
- [ ] メンバーへメールID・パスワードを割り当て、`GET /api/personal-mail/admin/accounts` のレスポンスに平文パスワードが一切含まれないこと
- [ ] 未割り当てメンバーで `GET /api/personal-mail/me/status` が `{ assigned: false }` を返し、サイドバーに「メール」が表示されないこと
- [ ] 割り当て済みメンバーでログインテスト・`sync-headers`・`message`・`attachment` が動作し、**メールサーバー上から1件もメールが削除されていないこと（POP3 `DELE` 未使用の確認）**
- [ ] NAS ディスク・DB・サーバーログにメール本文や添付ファイルが一切保存・出力されていないこと
- [ ] 一般ユーザーから `/api/personal-mail/admin/*` へアクセスすると `403 Forbidden` になること

### スケジュール (`GET /api/events`) 障害耐性
- [ ] 通常時に `GET /api/events?from=YYYY-MM-DD` が従来通り配列 JSON (`200 OK`) を返すこと
- [ ] `dbo.Events` が本当に0件のときは `200 OK []` を返すこと
- [ ] SQL クエリ失敗かつフォールバック空の状態で `503 Service Unavailable` が返り、フロント側の TERAPO ロゴに黄色丸が表示されること
- [ ] 既存の予定 CRUD およびローカル JSON 二重永続化フォールバックがすべて正常動作すること

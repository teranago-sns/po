# Antigravity 向けバックエンド構築・再起動指示書：TERAPO 資格管理機能

作成日: 2026-12-01 (JST)  
対象環境: Synology NAS 本番 API サーバー（Express / MS SQL Server `teranago_sns` ＋ `data/` JSON フォールバック）  
フロントエンド同期状況: **実装完了（`v2026.12.01 #7 (JST)`）**

---

## 0. 依頼スコープと絶対厳守事項

フロントエンド（`src/components/Qualifications.tsx`・`Sidebar`・`AdminPanel`・`BulkMenuVisibilityAdmin`・`App.tsx`）は以下の API 契約で実装済みです。  
バックエンド側（DB DDL 反映・`routes/qualifications.js` 新設・`routes/users.js` / `routes/authSession.js` / `server.ts`（または本番サーバー本体）更新・サーバー再起動・疎通確認）を構築してください。

### 厳守ルール
1. **新規 npm パッケージの追加禁止**（既存の `express`, `mssql`, `multer`, `crypto`, `fs`, `path` のみ使用）。
2. **既存のフォールバック処理・例外処理・二重永続化ロジックを一切削除・簡略化しないこと**。
3. **写しファイルは専用非公開フォルダ（`private_storage/qualifications/`）へ保存すること**：
   - 現在の `uploads/` 配下は `express.static` で全ログインユーザーに配信されるため、**絶対に `uploads/` 配下に保存しないこと**。
   - `private_storage/` は **`express.static` に一切マウントしないこと**。
   - 写しの取得は必ず `GET /api/qualifications/:id/files/:fileId/download` 経由のみとし、毎回サーバー側で権限検証を行うこと。
4. **写しの削除・差し替え時は厳密物理削除**：
   - 写し削除・差し替え時は、`qualification_files` の DB レコード削除（または更新）と同時に、ディスク上の旧実体ファイルを **`fs.unlink` で即座に物理削除**すること。
   - 台帳レコードの削除（`DELETE /api/qualifications/:id`）は監査用の論理削除（`is_deleted = 1`）とし、同時に**紐づく写しファイル（DB 行およびディスク実体）をすべて即座に物理削除**すること。
5. **日時・有効期限判定はすべて日本標準時（JST / UTC+9）基準**で行うこと（UTC の 9 時間ズレ防止）。
6. **定期バッチ・Push・メール送信は不要**（画面内アラートのみ）。
7. **本番 DB に DDL を適用する前に、必ずフルバックアップを取得すること**。

---

## 1. DB 設計（MS SQL Server DDL / `ssms-db-setup.sql` 追記）

以下の冪等 SQL を `ssms-db-setup.sql` に追記し、本番 DB（`teranago_sns`）へ適用してください。あわせて `routes/qualifications.js` 内でも初回アクセス時に `ensureQualificationsSchema(pool)` を実行し、テーブル／カラムの存在を自動保証してください。

```sql
-- 1. Users テーブルへ資格管理者権限フラグを追加
IF OBJECT_ID('dbo.Users', 'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.Users', 'can_manage_qualifications') IS NULL
  BEGIN
    ALTER TABLE dbo.Users
      ADD can_manage_qualifications BIT NOT NULL CONSTRAINT DF_Users_CanManageQualifications DEFAULT 0;
  END
END
GO

-- 2. 資格マスタ (qualification_masters)
IF OBJECT_ID('dbo.qualification_masters', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.qualification_masters (
    id            NVARCHAR(50)   NOT NULL PRIMARY KEY,
    name          NVARCHAR(200)  NOT NULL,
    category      NVARCHAR(100)  NULL,
    issuer        NVARCHAR(200)  NULL,
    has_expiry    BIT            NOT NULL DEFAULT 0,
    renewal_note  NVARCHAR(500)  NULL,
    sort_order    INT            NOT NULL DEFAULT 0,
    is_active     BIT            NOT NULL DEFAULT 1,
    created_at    DATETIME2      NOT NULL DEFAULT SYSDATETIME(),
    updated_at    DATETIME2      NOT NULL DEFAULT SYSDATETIME()
  );
END
GO

-- 3. 保有資格台帳 (user_qualifications)
IF OBJECT_ID('dbo.user_qualifications', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.user_qualifications (
    id                 NVARCHAR(50)   NOT NULL PRIMARY KEY,
    user_id            NVARCHAR(50)   NOT NULL,
    qualification_id   NVARCHAR(50)   NOT NULL REFERENCES dbo.qualification_masters(id),
    certificate_number NVARCHAR(100)  NULL,
    acquired_date      DATE           NULL,
    expiry_date        DATE           NULL,
    status             NVARCHAR(20)   NOT NULL DEFAULT 'valid', -- valid / expired / suspended
    storage_location   NVARCHAR(200)  NULL,
    notes              NVARCHAR(1000) NULL,
    is_deleted         BIT            NOT NULL DEFAULT 0,
    deleted_at         DATETIME2      NULL,
    deleted_by         NVARCHAR(50)   NULL,
    created_by         NVARCHAR(50)   NULL,
    created_at         DATETIME2      NOT NULL DEFAULT SYSDATETIME(),
    updated_at         DATETIME2      NOT NULL DEFAULT SYSDATETIME()
  );

  CREATE NONCLUSTERED INDEX IX_UserQualifications_UserId
    ON dbo.user_qualifications (user_id ASC, is_deleted ASC);

  CREATE NONCLUSTERED INDEX IX_UserQualifications_QualificationId
    ON dbo.user_qualifications (qualification_id ASC, is_deleted ASC);

  CREATE NONCLUSTERED INDEX IX_UserQualifications_ExpiryDate
    ON dbo.user_qualifications (expiry_date ASC)
    WHERE is_deleted = 0;
END
GO

-- 4. 資格証の写し (qualification_files)
-- 実体ファイルは <app_root>/private_storage/qualifications/<storage_filename> に保存（express.static 非公開）
IF OBJECT_ID('dbo.qualification_files', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.qualification_files (
    id                    NVARCHAR(50)  NOT NULL PRIMARY KEY,
    user_qualification_id NVARCHAR(50)  NOT NULL REFERENCES dbo.user_qualifications(id),
    storage_filename      NVARCHAR(255) NOT NULL, -- サーバー内部のUUIDファイル名（クライアントへ返却禁止）
    file_name             NVARCHAR(255) NOT NULL, -- 元のUTF-8表示ファイル名
    mime_type             NVARCHAR(120) NULL,
    file_size             BIGINT        NULL,
    uploaded_by           NVARCHAR(50)  NULL,
    uploaded_at           DATETIME2     NOT NULL DEFAULT SYSDATETIME()
  );

  CREATE NONCLUSTERED INDEX IX_QualificationFiles_RecordId
    ON dbo.qualification_files (user_qualification_id ASC);
END
GO
```

### JSON フォールバック構造（`data/qualifications.json`）
SQL Server 接続不可時は `data/qualifications.json` に同一構造を保持すること：
```json
{
  "masters": [],
  "records": [],
  "files": []
}
```

---

## 2. 権限設計と `routes/authSession.js`・`routes/users.js` の改修

### 2-1. 資格管理者の定義
- `isAdmin === true`（または `role === 'admin'`） **OR** `can_manage_qualifications === 1 / true`
- **重要**: `routes/qualifications.js` 側では、権限剥奪が即座に反映されるよう、可能であれば毎回最新ユーザー情報（SQL Server の `dbo.Users` または `data/users.json`）から `isAdmin` と `can_manage_qualifications` を確認し、取得できない場合のみ `req.authUser` をフォールバック参照してください。

### 2-2. `routes/authSession.js` の変更点
1. `issueSessionToken(user)` および `updateSessionsForUser(user)` のセッションレコードに以下を追加：
   ```js
   canManageQualifications: Boolean(user.canManageQualifications || user.can_manage_qualifications),
   ```
2. `requireApiAuth` の `req.authUser` 生成時に `canManageQualifications: Boolean(session.canManageQualifications)` を含める。
3. **自己権限昇格防止（必須）**：`requireApiAuth` の非管理者 `PUT /users/:id`・`POST /users` ガード（`delete req.body.isAdmin; delete req.body.role;` の直後）に以下を追加：
   ```js
   delete req.body.canManageQualifications;
   delete req.body.can_manage_qualifications;
   ```

### 2-3. `routes/users.js` の変更点
1. `GET /api/users`・`GET /api/users/:id`・ログインレスポンスのユーザーオブジェクトへ `canManageQualifications: Boolean(row.can_manage_qualifications)` を含めて返す（`COL_LENGTH` / 実際のカラム存在確認パターンを踏襲すること）。
2. `POST /api/users`・`PUT /api/users/:id` で管理者からのリクエスト時のみ `can_manage_qualifications`（フロントからは `canManageQualifications` と `can_manage_qualifications` の両方を送信）を SQL Server と `data/users.json` へ保存し、`updateSessionsForUser` を呼んでセッションへ即時反映する。
3. 非管理者からの更新リクエスト時は `req.body.canManageQualifications` / `req.body.can_manage_qualifications` を強制除去する。

---

## 3. 新設モジュール：`routes/qualifications.js` API 契約

マウント耐障害性のため、`app.use('/api', qualificationsRouter)` と `app.use('/api/qualifications', qualificationsRouter)` の両方で動くパス定義（または `app.use('/api', qualificationsRouter)` として `/qualifications*` と `/qualification-masters*` を定義）にしてください。  
**全エンドポイントで `requireApiAuth`（未認証 401）を必須とします。**

### 権限マトリクス（サーバー側強制検証）
| エンドポイント | 一般ユーザー | 資格管理者（管理者＋フラグ保持者） |
|---|---|---|
| `GET /api/qualification-masters` | ○（有効マスタのみ） | ○（`includeInactive=true` で無効含む） |
| `POST / PUT / DELETE /api/qualification-masters*` | × (403) | ○ |
| `GET /api/qualifications` | ○（**自分の未削除レコードのみ**。他人指定は無視し空配列または自分のみ返し、他人の件数も一切返さない） | ○（全社員の未削除レコード・各種フィルタ可） |
| `GET /api/qualifications/expiring` | ○（**自分の期限切れ・90日以内のみ**） | ○（全社員の期限切れ・90日以内） |
| `GET /api/qualifications/:id` | ○（**本人所有レコードのみ**。他人は 403） | ○ |
| `POST / PUT / DELETE /api/qualifications*` | × (403) | ○ |
| `POST / PUT / DELETE /api/qualifications/:id/files*` | × (403) | ○ |
| `GET /api/qualifications/:id/files/:fileId/download` | ○（**本人所有かつ未削除レコードの写しのみ**。他人は 403） | ○（未削除レコードの写し） |

### 3-1. 資格マスタ CRUD
- `GET /api/qualification-masters`（クエリ: `includeInactive=true` ※資格管理者のみ有効）
  - 返却: `QualificationMaster[]`（`sortOrder ASC, name ASC`）
    ```json
    [
      {
        "id": "qm_...",
        "name": "第二種電気工事士",
        "category": "電気・設備",
        "issuer": "一般財団法人電気技術者試験センター",
        "hasExpiry": false,
        "renewalNote": "",
        "sortOrder": 10,
        "isActive": true,
        "createdAt": "2026-12-01T00:00:00.000Z",
        "updatedAt": "2026-12-01T00:00:00.000Z"
      }
    ]
    ```
- `POST /api/qualification-masters`（資格管理者のみ）
  - Body: `{ name, category, issuer, hasExpiry, renewalNote, sortOrder, isActive }`
  - 必須チェック: `name` が空なら 400。
  - 返却: `201` + 作成された `QualificationMaster`
- `PUT /api/qualification-masters/:id`（資格管理者のみ）
  - 返却: `200` + 更新された `QualificationMaster`
- `DELETE /api/qualification-masters/:id`（資格管理者のみ）
  - 物理削除せず `is_active = 0` で無効化。返却: `200 { "success": true, "id": "..." }`

### 3-2. 保有資格台帳 CRUD ＆ 期限間近一覧
- **共通レスポンス形式 (`UserQualification`)**：
  ```json
  {
    "id": "uq_...",
    "userId": "u1",
    "qualificationId": "qm_...",
    "qualificationName": "第二種電気工事士",
    "qualificationCategory": "電気・設備",
    "qualificationIssuer": "...",
    "hasExpiry": true,
    "renewalNote": "5年ごと更新講習",
    "certificateNumber": "第12345号",
    "acquiredDate": "2022-04-01",
    "expiryDate": "2027-03-31",
    "status": "valid",
    "storageLocation": "本社総務キャビネットA-2",
    "notes": "",
    "createdBy": "u1",
    "createdAt": "2026-12-01T00:00:00.000Z",
    "updatedAt": "2026-12-01T00:00:00.000Z",
    "expiryAlertLevel": "within_90",
    "daysUntilExpiry": 42,
    "files": [
      {
        "id": "qf_...",
        "userQualificationId": "uq_...",
        "fileName": "certificate.pdf",
        "mimeType": "application/pdf",
        "fileSize": 245120,
        "uploadedBy": "u1",
        "uploadedAt": "2026-12-01T00:00:00.000Z"
      }
    ]
  }
  ```
  - **セキュリティ注意**: `storage_filename` やディスクフルパスは絶対にレスポンスへ含めないこと。
  - **JST 期限算出ロジック**：
    - JST 今日（`YYYY-MM-DDT00:00:00+09:00`）と `expiryDate`（`YYYY-MM-DDT00:00:00+09:00`）の日数差 `daysUntilExpiry` を計算。
    - `status === 'suspended'` → `expiryAlertLevel = 'none'`
    - `daysUntilExpiry < 0 || status === 'expired'` → `'expired'`
    - `0 <= daysUntilExpiry <= 30` → `'within_30'`
    - `31 <= daysUntilExpiry <= 90` → `'within_90'`
    - それ以外 → `'valid'`

- `GET /api/qualifications`
  - クエリ: `userId`, `qualificationId`, `q`, `expiringDays`, `status`
  - **一般ユーザーの場合**: `req.authUser.id` 以外のレコードは絶対に含めない（`userId` クエリで他人IDを指定された場合は 403 または空配列 `[]` を返す）。
  - 返却: `UserQualification[]`
- `GET /api/qualifications/expiring`（**必ず `/:id` より前にルート定義すること**）
  - クエリ: `days`（デフォルト `90`）
  - 対象: `is_deleted = 0` かつ `status !== 'suspended'` かつ (`expiryAlertLevel === 'expired'` または `daysUntilExpiry <= days`)
  - **一般ユーザーは本人のみ、資格管理者は全員分**を集計し、有効期限昇順で返却：
    ```json
    {
      "items": [ /* UserQualification[] */ ],
      "counts": {
        "expired": 1,
        "within30": 2,
        "within90": 3,
        "total": 6
      }
    }
    ```
- `GET /api/qualifications/:id`
  - `is_deleted = 1` なら 404。
  - 一般ユーザーで `record.userId !== req.authUser.id` なら **403**。
- `POST /api/qualifications`（資格管理者のみ）
  - Body: `{ userId, qualificationId, certificateNumber, acquiredDate, expiryDate, status, storageLocation, notes }`
  - `created_by` には必ず `req.authUser.id` を設定。
  - 返却: `201` + 作成された `UserQualification`
- `PUT /api/qualifications/:id`（資格管理者のみ）
  - `is_deleted = 1` なら 404。
  - 返却: `200` + 更新された `UserQualification`
- `DELETE /api/qualifications/:id`（資格管理者のみ）
  - `user_qualifications` を論理削除（`is_deleted = 1`, `deleted_at = SYSDATETIME()`, `deleted_by = req.authUser.id`）。
  - **同時に紐づく `qualification_files` 全件について、DB レコード削除＆`private_storage/qualifications/` 上の実体ファイルを `fs.unlink` で厳密物理削除する**。
  - 返却: `200 { "success": true, "id": "...", "deletedFilesCount": 2 }`

### 3-3. 資格証の写し（アップロード・差し替え・厳密削除・権限検証配信）
- 保存ディレクトリ: `path.join(process.cwd(), 'private_storage', 'qualifications')`（存在しなければ `mkdirSync(..., { recursive: true })`）。
- 許可拡張子・MIME: `.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`（1 ファイル最大 20MB）。許可外は 400 で拒否し、一時保存ファイルがあれば即削除。
- ディスク保存ファイル名: `${crypto.randomUUID()}${ext}`（推測不可能なランダム名）。元の日本語ファイル名は `Buffer.from(file.originalname, 'latin1').toString('utf8')` で文字化け補正して DB の `file_name` へ保存。
- `POST /api/qualifications/:id/files`（資格管理者のみ）
  - `multipart/form-data`（フィールド名 `files` 複数可・または単一 `file` 両対応）。
  - 対象台帳レコードが存在しない／論理削除済みならアップロード済みファイルを即削除して 404。
  - 返却: `201 { "files": [ /* QualificationFile[] */ ] }`
- `PUT /api/qualifications/:id/files/:fileId`（資格管理者のみ・差し替え）
  - `multipart/form-data`（フィールド名 `file` 単一）。
  - 新ファイル保存・DB レコード更新成功後、**旧 `storage_filename` の実体ファイルを `fs.unlink` で即座に物理削除**する。
  - エラー時は新しくアップロードした一時ファイルをクリーンアップする。
  - 返却: `200 { "file": { /* QualificationFile */ } }`
- `DELETE /api/qualifications/:id/files/:fileId`（資格管理者のみ・厳密削除）
  - DB の `qualification_files` レコード削除 ＋ **`private_storage/qualifications/` の実体ファイルを `fs.unlink` で即座に物理削除**。
  - 返却: `200 { "success": true, "id": fileId }`
- `GET /api/qualifications/:id/files/:fileId/download`（本人または資格管理者のみ）
  - **毎回実行する検証**：
    1. `user_qualifications` を取得し、`is_deleted === 0` であることを確認（なければ 404）。
    2. `isQualificationManager || String(record.user_id) === String(req.authUser.id)` を検証（不一致は **403**）。
    3. `qualification_files` が指定 `:id` に紐づくことを確認（なければ 404）。
    4. `resolveSafeChildPath(privateQualificationsDir, fileRow.storage_filename)` でパストラバーサルを検証し、実ファイル存在確認（なければ 404）。
  - レスポンスヘッダー：
    - `Cache-Control: private, no-store, no-cache, must-revalidate`
    - `Pragma: no-cache`
    - `X-Content-Type-Options: nosniff`
    - `Content-Type`: 適切な MIME（PDF / image/*）
    - `Content-Disposition`: `req.query.inline === '1'` なら `inline; filename*=UTF-8''...`、それ以外は `attachment; filename*=UTF-8''...`
  - `res.sendFile(safeFilePath)` で配信。

---

## 4. サーバー本体（`server.ts` / 本番 `server.js`）組込み・再起動・バックアップ注意

1. `routes/qualifications.js` をインポートし、`requireApiAuth` 適用後の `/api` ルートとしてマウントする：
   ```js
   import qualificationsRouter from './routes/qualifications.js';
   // ...
   app.use('/api', qualificationsRouter);
   ```
2. **確認事項**：
   - `private_storage` ディレクトリを `express.static` に登録していないこと。
   - `nodemon` / `tsx` / ウォッチツール使用時は `private_storage/*` を監視除外（`ignore`）に追加し、写しアップロードでサーバー再起動ループが起きないようにすること。
   - `.gitignore` に `private_storage/` を追記し、個人情報の写し実体ファイルが Git リポジトリに絶対コミットされないようにすること。
3. サーバーコード更新後は `src/components/RecommendServerCode.ts` にも同期し（最終更新日時を明記）、本番 API サーバーを再起動してください。

---

## 5. 再起動後の疎通・セキュリティ確認チェックリスト

1. **認証チェック**: トークンなしで `GET /api/qualifications` → `401 Unauthorized`
2. **一般ユーザーの隔離確認（最重要）**:
   - 一般ユーザーで `GET /api/qualifications` → 自分のレコードのみ返る（他人の件数・データゼロ）
   - 一般ユーザーで `GET /api/qualifications?userId=<他人ID>` → 他人のデータが返らない（空配列または 403）
   - 一般ユーザーで `GET /api/qualifications/<他人レコードID>/files/<fileId>/download` → `403 Forbidden`
   - 一般ユーザーで `POST /api/qualifications` / `POST /api/qualification-masters` → `403 Forbidden`
   - 一般ユーザーで `PUT /api/users/<自分ID>` に `{ canManageQualifications: true }` を送っても権限昇格できないこと
3. **非公開ストレージ検証**:
   - `/uploads/qualifications/...` や `/private_storage/qualifications/...` へ直接アクセスしても `404` になること
4. **写しの差し替え・厳密削除検証**:
   - `PUT /api/qualifications/:id/files/:fileId` 実行後、旧ファイルがディスク上から消えていること
   - `DELETE /api/qualifications/:id/files/:fileId` 実行後、対象ファイルがディスク上から消えていること
   - `DELETE /api/qualifications/:id` 実行後、DB レコードは `is_deleted = 1` で残り、紐づく写しファイルがディスク上からすべて消えていること
5. **期限アラート（JST）検証**:
   - `GET /api/qualifications/expiring?days=90` が一般ユーザーには自分の分だけ、資格管理者には全員分を正しい `counts` 付きで返すこと

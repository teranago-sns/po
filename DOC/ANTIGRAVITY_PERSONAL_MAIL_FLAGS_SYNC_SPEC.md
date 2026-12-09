# Antigravity 向けバックエンド構築指示書：個人メール操作状態フラグ（既読・スター・除外）の軽量同期（パターンA）

- **作成日時**: 2026-12-09 16:03 (JST)
- **対応フロントエンドバージョン**: `v2026.12.09 #8 (JST)`
- **対象ファイル**: `routes/personalMail.js`（MS SQL Server `mssql`）

---

## 1. 目的・設計方針（厳守事項）
- PC の TERAPO とスマホの TERAPO 間、およびログアウト後の再ログイン時でも **「既読・スター・除外」の整理状態を引き継げるようにする**。
- **サーバー無保存ポリシーを厳守**: DB へ保存するのは **`userId`・`accountId`・`uidl`・`isRead`・`isStarred`・`isExcluded`・日時のみ**とし、メール件名・差出人・本文・添付ファイルは一切保存しないこと。
- **IDOR 完全防止**: すべての `/me/flags` エンドポイントは必ず認証済みセッションの **`req.authUser.id` 固定**で対象アカウントを解決すること（クライアントから `userId` / `accountId` を受け取らない）。

---

## 2. MS SQL Server テーブル定義（DDL）

```sql
IF OBJECT_ID('dbo.UserMailFlags', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.UserMailFlags (
    userId             NVARCHAR(64)   NOT NULL,
    accountId          NVARCHAR(64)   NOT NULL,
    uidl               NVARCHAR(255)  NOT NULL,
    isRead             BIT            NOT NULL DEFAULT 0,
    isStarred          BIT            NOT NULL DEFAULT 0,
    isExcluded         BIT            NOT NULL DEFAULT 0,
    updatedAt          DATETIMEOFFSET NOT NULL DEFAULT SYSDATETIMEOFFSET(),
    lastSeenOnServerAt DATETIMEOFFSET NULL,
    CONSTRAINT PK_UserMailFlags PRIMARY KEY (userId, accountId, uidl)
  );
  CREATE INDEX IX_UserMailFlags_UserAccount_Updated
    ON dbo.UserMailFlags (userId, accountId, updatedAt DESC);
END;
```

---

## 3. REST API 契約（フロントエンドと完全一致）

すべて既存 Bearer 認証配下・JST (`+09:00`) 準拠・パラメータ化クエリ必須。

### ① `GET /api/personal-mail/me/flags`
- 認証済み `req.authUser.id` に紐づく有効な `dbo.UserMailAccounts` の `id`（`accountId`）を解決。
- 未割り当て／無効の場合は `200 OK` で `{ flags: [], syncedAt }` を返却（または `403/404` ではなく安全に空配列返却推奨）。
- 該当 `(userId, accountId)` の `dbo.UserMailFlags` を全件取得して返却：
  ```json
  {
    "flags": [
      {
        "uidl": "00001234abcd",
        "isRead": true,
        "isStarred": false,
        "isExcluded": true,
        "updatedAt": "2026-12-09T16:00:00+09:00"
      }
    ],
    "syncedAt": "2026-12-09T16:03:00+09:00"
  }
  ```

### ② `PUT /api/personal-mail/me/flags`
- Request Body:
  ```json
  {
    "items": [
      {
        "uidl": "00001234abcd",
        "isRead": true,
        "isStarred": false,
        "isExcluded": true
      }
    ]
  }
  ```
- バリデーション:
  - `items` は配列必須、1リクエスト最大 `500` 件まで（超過時は `400`）。
  - 各要素の `uidl` は空でない文字列（最大255文字）。
- DB 反映ロジック（1件ずつまたはトランザクション内で処理）:
  - `isRead === false && isStarred === false && isExcluded === false` の場合：
    - **該当行を `DELETE`**（不要なデフォルト行を溜めない省容量最適化）。
  - それ以外（1つでも `true` がある）場合：
    - **`MERGE` または `UPDATE` → 0行なら `INSERT`** で `(userId, accountId, uidl)` を UPSERT し、`updatedAt = SYSDATETIMEOFFSET()`, `lastSeenOnServerAt = SYSDATETIMEOFFSET()` を設定。
- Response (`200 OK`):
  ```json
  {
    "success": true,
    "updatedCount": 1,
    "syncedAt": "2026-12-09T16:03:00+09:00"
  }
  ```

---

## 4. 自動お掃除（長期運用メンテナンス・任意だが推奨）
1. **`POST /api/personal-mail/me/sync-headers` 実行時**:
   - `activeServerUidls` が正常取得できたタイミングで、バックグラウンド（レスポンスを遅延させない非同期処理）にて：
     - サーバー上に残っている UIDL の `lastSeenOnServerAt` を更新（または90日以上更新がなく、かつ `activeServerUidls` に含まれない古い UIDL のフラグ行のみ削除）する。
   - ※ `activeServerUidls` が0件／取得失敗時は安全のため絶対に削除しないこと。
2. **`DELETE /api/personal-mail/admin/accounts/:userId` 実行時**:
   - メンバーのメールアカウント割り当てを解除する際、該当 `userId` の `dbo.UserMailFlags` も併せて削除し、孤立データを残さないこと。

---

## 5. 検証チェックリスト
- [ ] `dbo.UserMailFlags` が正常作成され、件名・差出人・本文カラムが一切存在しないこと
- [ ] `PUT /api/personal-mail/me/flags` で既読・スター・除外を保存し、`GET /api/personal-mail/me/flags` でそのまま取得できること
- [ ] 3フラグすべて `false` で `PUT` すると対象行が `DELETE` されること
- [ ] PC で「除外」「スター」を付けたメールが、別端末（スマホ等）やログアウト→再ログイン後にも同じ状態で復元されること
- [ ] 他ユーザーの UIDL／フラグへアクセス・書き換えできないこと（`req.authUser.id` 固定）

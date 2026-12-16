# Antigravity 向けバックエンド構築指示書：品名マスター3軸拡張（分類・カテゴリ・メーカー）＆ CSV/Excel 一括登録 API

- **作成日 (JST)**: 2026年12月16日
- **対応フロントエンドバージョン**: `v2026.12.16 #3 (JST)`
- **対象環境**: Synology NAS 本番 API サーバー（Express + MS SQL Server `mssql` + ローカル JSON フォールバック）
- **前提**: フロントエンド側は実装完了済みです。未反映の間でも `404` 時の安全なフォールバック（ローカルキャッシュ／逐次 `POST`/`PUT`）が動作するよう実装済みですが、全端末同期・DB永続化・トランザクション一括登録を有効にするため、本指示書に沿ってバックエンドを構築してください。

---

## 1. 実装要件サマリー

1. **サブマスター3種の新設（DBテーブル + CRUD API + ローカルJSONフォールバック）**
   - **分類マスター (`dbo.ItemClassifications`)**: 初期データ `補充` (`CLS_REPLENISH`), `発注` (`CLS_ORDER`)
   - **カテゴリマスター (`dbo.ItemCategories`)**: 初期データ `部品` (`CAT_PARTS`), `EG` (`CAT_EG`), `センサー` (`CAT_SENSOR`)
   - **メーカーマスター (`dbo.ItemMakers`)**: 初期データなし（管理画面から随時登録）
2. **既存 `dbo.ItemMasters` テーブルの拡張（後方互換維持）**
   - 従来の `Category` カラムは後方互換のため残しつつ、`ClassificationId/Code/Name`, `ItemCategoryId/Code/Name`, `MakerId/Code/Name`, `Unit`, `Description` を追加・保存・返却する。
3. **一括登録 API (`POST /api/masters/item-masters/bulk-import`) の実装**
   - `duplicateMode`: `'skip'`（重複スキップ）または `'overwrite'`（重複上書き更新）に対応。
   - **厳格チェック（エラー停止・ロールバック）**: 1行でも未登録の分類・カテゴリ・メーカー、または必須欠落・不正単価が含まれる場合は、**1件もコミットせず HTTP 400 と行別エラー詳細を返すこと**（SQL Server トランザクション必須）。

---

## 2. MS SQL Server DDL（冪等スクリプト）

既存データを壊さない冪等なマイグレーション SQL です。本番適用前にバックアップを取得のうえ実行してください。

```sql
-- =====================================================================
-- 1. 分類マスター (dbo.ItemClassifications)
-- =====================================================================
IF OBJECT_ID('dbo.ItemClassifications', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.ItemClassifications (
    Id NVARCHAR(100) NOT NULL PRIMARY KEY,
    Code NVARCHAR(100) NOT NULL,
    Name NVARCHAR(100) NOT NULL,
    DisplayOrder INT NOT NULL DEFAULT 1,
    Description NVARCHAR(500) NULL,
    CreatedAt DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, 9, SYSUTCDATETIME()),
    UpdatedAt DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, 9, SYSUTCDATETIME())
  );
  CREATE UNIQUE INDEX UX_ItemClassifications_Name ON dbo.ItemClassifications (Name);
END;

IF NOT EXISTS (SELECT 1 FROM dbo.ItemClassifications WHERE Code = N'CLS_REPLENISH' OR Name = N'補充')
BEGIN
  INSERT INTO dbo.ItemClassifications (Id, Code, Name, DisplayOrder, Description)
  VALUES (N'cls_replenish', N'CLS_REPLENISH', N'補充', 1, N'補充申請および発注申請で選択可能');
END;

IF NOT EXISTS (SELECT 1 FROM dbo.ItemClassifications WHERE Code = N'CLS_ORDER' OR Name = N'発注')
BEGIN
  INSERT INTO dbo.ItemClassifications (Id, Code, Name, DisplayOrder, Description)
  VALUES (N'cls_order', N'CLS_ORDER', N'発注', 2, N'発注申請で選択可能（補充申請では「すべて」切替時に表示）');
END;

-- =====================================================================
-- 2. カテゴリマスター (dbo.ItemCategories)
-- =====================================================================
IF OBJECT_ID('dbo.ItemCategories', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.ItemCategories (
    Id NVARCHAR(100) NOT NULL PRIMARY KEY,
    Code NVARCHAR(100) NOT NULL,
    Name NVARCHAR(100) NOT NULL,
    DisplayOrder INT NOT NULL DEFAULT 1,
    Description NVARCHAR(500) NULL,
    CreatedAt DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, 9, SYSUTCDATETIME()),
    UpdatedAt DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, 9, SYSUTCDATETIME())
  );
  CREATE UNIQUE INDEX UX_ItemCategories_Name ON dbo.ItemCategories (Name);
END;

IF NOT EXISTS (SELECT 1 FROM dbo.ItemCategories WHERE Code = N'CAT_PARTS' OR Name = N'部品')
  INSERT INTO dbo.ItemCategories (Id, Code, Name, DisplayOrder) VALUES (N'cat_parts', N'CAT_PARTS', N'部品', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.ItemCategories WHERE Code = N'CAT_EG' OR Name = N'EG')
  INSERT INTO dbo.ItemCategories (Id, Code, Name, DisplayOrder) VALUES (N'cat_eg', N'CAT_EG', N'EG', 2);
IF NOT EXISTS (SELECT 1 FROM dbo.ItemCategories WHERE Code = N'CAT_SENSOR' OR Name = N'センサー')
  INSERT INTO dbo.ItemCategories (Id, Code, Name, DisplayOrder) VALUES (N'cat_sensor', N'CAT_SENSOR', N'センサー', 3);

-- =====================================================================
-- 3. メーカーマスター (dbo.ItemMakers)
-- =====================================================================
IF OBJECT_ID('dbo.ItemMakers', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.ItemMakers (
    Id NVARCHAR(100) NOT NULL PRIMARY KEY,
    Code NVARCHAR(100) NOT NULL,
    Name NVARCHAR(150) NOT NULL,
    DisplayOrder INT NOT NULL DEFAULT 1,
    Description NVARCHAR(500) NULL,
    CreatedAt DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, 9, SYSUTCDATETIME()),
    UpdatedAt DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, 9, SYSUTCDATETIME())
  );
  CREATE UNIQUE INDEX UX_ItemMakers_Name ON dbo.ItemMakers (Name);
END;

-- =====================================================================
-- 4. dbo.ItemMasters へのカラム拡張（冪等）
-- =====================================================================
IF COL_LENGTH('dbo.ItemMasters', 'ClassificationId') IS NULL
  ALTER TABLE dbo.ItemMasters ADD ClassificationId NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'ClassificationCode') IS NULL
  ALTER TABLE dbo.ItemMasters ADD ClassificationCode NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'ClassificationName') IS NULL
  ALTER TABLE dbo.ItemMasters ADD ClassificationName NVARCHAR(100) NULL;

IF COL_LENGTH('dbo.ItemMasters', 'ItemCategoryId') IS NULL
  ALTER TABLE dbo.ItemMasters ADD ItemCategoryId NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'ItemCategoryCode') IS NULL
  ALTER TABLE dbo.ItemMasters ADD ItemCategoryCode NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'ItemCategoryName') IS NULL
  ALTER TABLE dbo.ItemMasters ADD ItemCategoryName NVARCHAR(100) NULL;

IF COL_LENGTH('dbo.ItemMasters', 'MakerId') IS NULL
  ALTER TABLE dbo.ItemMasters ADD MakerId NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'MakerCode') IS NULL
  ALTER TABLE dbo.ItemMasters ADD MakerCode NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'MakerName') IS NULL
  ALTER TABLE dbo.ItemMasters ADD MakerName NVARCHAR(150) NULL;

IF COL_LENGTH('dbo.ItemMasters', 'Unit') IS NULL
  ALTER TABLE dbo.ItemMasters ADD Unit NVARCHAR(50) NULL;
IF COL_LENGTH('dbo.ItemMasters', 'Description') IS NULL
  ALTER TABLE dbo.ItemMasters ADD Description NVARCHAR(1000) NULL;

-- =====================================================================
-- 5. 既存レコードの安全バックフィル（旧 Category -> 新 Classification*）
-- =====================================================================
UPDATE im
SET
  im.ClassificationId = ISNULL(c.Id, N'cls_replenish'),
  im.ClassificationCode = ISNULL(c.Code, N'CLS_REPLENISH'),
  im.ClassificationName = ISNULL(c.Name, N'補充')
FROM dbo.ItemMasters im
LEFT JOIN dbo.ItemClassifications c
  ON c.Name = im.Category OR c.Code = im.Category
WHERE im.ClassificationName IS NULL OR LTRIM(RTRIM(im.ClassificationName)) = N'';
```

---

## 3. API 契約（フロントエンド完全準拠）

### 3.1 共通ルール
- **認証・認可**:
  - `GET` 系: 認証済みユーザー（JWT 検証済み）すべて許可（ワークフロー申請画面で全社員が参照するため）。
  - `POST` / `PUT` / `DELETE` / `bulk-import`: **管理者権限 (`req.user.isAdmin === true`) 必須**。非管理者は `403 Forbidden` を返すこと。
- **SQLインジェクション対策**: すべてのクエリで `mssql` パラメータバインド (`request.input(...)`) を使用すること。
- **ローカル JSON フォールバック**: SQL Server 障害時でも既存設計（二重永続化）を維持し、`/data/item-classifications.json`, `/data/item-categories.json`, `/data/item-makers.json`, `/data/item-masters.json` へフォールバック読み書きできるようにすること。
- **ルーティング耐障害性**: マウント位置（`/api` or `/api/masters`）にかかわらずマッチするよう、配列パス定義または既存マスターモジュール構成に合わせること。

### 3.2 サブマスター CRUD エンドポイント

#### 分類マスター (`/api/masters/item-classifications`)
- `GET /api/masters/item-classifications` → `ItemClassificationMaster[]`（`order ASC, name ASC` 順）
- `POST /api/masters/item-classifications` → 新規追加（同名重複時は `409 Conflict`）
- `PUT /api/masters/item-classifications/:id` → 更新（名称・コード・表示順を変更。必要に応じ `dbo.ItemMasters` の `ClassificationName`/`ClassificationCode` も同期更新）
- `DELETE /api/masters/item-classifications/:id` → 削除（`Code = 'CLS_REPLENISH'` または `Name = '補充'` は既定分類のため `400 Bad Request` で保護）

#### カテゴリマスター (`/api/masters/item-categories`)
- `GET /api/masters/item-categories` → `ItemCategoryMaster[]`
- `POST /api/masters/item-categories` → 新規追加（同名重複時は `409 Conflict`）
- `PUT /api/masters/item-categories/:id` → 更新（必要に応じ `dbo.ItemMasters` の `ItemCategoryName`/`ItemCategoryCode` を同期更新）
- `DELETE /api/masters/item-categories/:id` → 削除

#### メーカーマスター (`/api/masters/item-makers`)
- `GET /api/masters/item-makers` → `ItemMakerMaster[]`
- `POST /api/masters/item-makers` → 新規追加（同名重複時は `409 Conflict`）
- `PUT /api/masters/item-makers/:id` → 更新（必要に応じ `dbo.ItemMasters` の `MakerName`/`MakerCode` を同期更新）
- `DELETE /api/masters/item-makers/:id` → 削除

**レスポンス JSON 形式（3種共通）**:
```json
{
  "id": "cat_parts",
  "code": "CAT_PARTS",
  "name": "部品",
  "order": 1,
  "description": ""
}
```

### 3.3 品名マスター CRUD の拡張 (`/api/masters/item-masters`)
`GET` / `POST` / `PUT` の各入出力に以下のフィールドを含めて保存・返却してください（従来の `category`, `defaultUnitPrice`, `unitPrice` も維持）。

```json
{
  "id": "item_1734321000000",
  "code": "16010140",
  "name": "光電センサー E3Z-T61",
  "classificationId": "cls_replenish",
  "classificationCode": "CLS_REPLENISH",
  "classificationName": "補充",
  "itemCategoryId": "cat_sensor",
  "itemCategoryCode": "CAT_SENSOR",
  "itemCategoryName": "センサー",
  "makerId": "mkr_omron",
  "makerCode": "MKR_OMRON",
  "makerName": "オムロン",
  "category": "補充",
  "defaultUnitPrice": 4800,
  "unitPrice": 4800,
  "unit": "個",
  "description": "標準在庫品"
}
```

### 3.4 品名一括登録 API (`POST /api/masters/item-masters/bulk-import`)

- **リクエストボディ**:
```json
{
  "duplicateMode": "skip",
  "items": [
    {
      "rowNumber": 2,
      "code": "16010140",
      "name": "サンプル部品A",
      "classificationId": "cls_replenish",
      "classificationCode": "CLS_REPLENISH",
      "classificationName": "補充",
      "itemCategoryId": "cat_parts",
      "itemCategoryCode": "CAT_PARTS",
      "itemCategoryName": "部品",
      "makerId": "mkr_001",
      "makerCode": "MKR_001",
      "makerName": "オムロン",
      "defaultUnitPrice": 2100,
      "unit": "個",
      "description": "補充用標準在庫品"
    }
  ]
}
```
- **サーバー側厳格バリデーション（フロントエンドと二重防衛）**:
  1. `duplicateMode` は `'skip'` または `'overwrite'` であること（不正値は `400`）。
  2. `items` が非空配列であること（上限例: 5,000件）。
  3. 各行について DB 上の最新 `ItemClassifications` / `ItemCategories` / `ItemMakers` と照合:
     - `name` 空欄 → エラー
     - `classificationId / Code / Name` が未登録 → エラー
     - `itemCategory*` が指定されているのに未登録 → エラー
     - `maker*` が指定されているのに未登録 → エラー
     - `defaultUnitPrice` が指定されているのに `NaN` または `< 0` → エラー
  4. **エラーが 1件でもあれば DB への書き込みを一切行わず `HTTP 400` を返す**:
     ```json
     {
       "error": "未登録のマスター値または入力エラーが含まれているため一括登録を中止しました。",
       "rowErrors": [
         { "rowNumber": 3, "messages": ["未登録のメーカー「○○」です。先にメーカーマスターへ登録してください。"] }
       ]
     }
     ```
- **重複判定ルール**:
  - `code`（品番）が非空の場合: 既存レコードの `LOWER(LTRIM(RTRIM(Code)))` 一致で重複判定。
  - `code` が空の場合: 既存レコードの `LOWER(LTRIM(RTRIM(Name)))` 一致で重複判定。
  - 一致あり + `duplicateMode === 'skip'` → スキップ（`skippedCount++`）。
  - 一致あり + `duplicateMode === 'overwrite'` → 既存レコードを上書き `UPDATE`（`updatedCount++`）。
  - 一致なし → 新規 `INSERT`（`insertedCount++`）。
- **トランザクション**: 全件を 1つの SQL Server `Transaction` 内で処理し、途中で失敗した場合は必ず `ROLLBACK` する。
- **成功レスポンス (`HTTP 200`)**:
```json
{
  "success": true,
  "insertedCount": 12,
  "updatedCount": 3,
  "skippedCount": 2
}
```

---

## 4. 検証チェックリスト（Antigravity 完了報告用）

- [ ] SQL Server に `dbo.ItemClassifications`, `dbo.ItemCategories`, `dbo.ItemMakers` が作成され、初期データ（補充・発注 / 部品・EG・センサー）が投入されている。
- [ ] `dbo.ItemMasters` に拡張カラムが追加され、既存品目の `ClassificationName` が適切にバックフィルされている。
- [ ] 一般ユーザー（非管理者）で `GET /api/masters/item-*` が `200` で取得でき、`POST`/`PUT`/`DELETE`/`bulk-import` が `403` で拒否される。
- [ ] 管理者で分類・カテゴリ・メーカーの追加・更新・削除および品名マスターの登録・更新ができる。
- [ ] `POST /api/masters/item-masters/bulk-import` で未登録メーカーを含むリクエストを送信すると `400` で全件ロールバックされる。
- [ ] `duplicateMode: "skip"` と `"overwrite"` の両方で期待通りの `insertedCount` / `updatedCount` / `skippedCount` が返り、DB内容も一致する。
- [ ] リロード後も管理画面・ワークフロー申請ピッカー（補充申請＝初期「補充」のみ＋「すべて」拡張／発注申請＝初期「すべて」）で全データが正しく同期表示される。

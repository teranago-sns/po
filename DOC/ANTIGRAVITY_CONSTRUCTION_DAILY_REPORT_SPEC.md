# Antigravity 向けバックエンド構築指示書：工務用日報・EG施工進捗管理＆現場管理ロック連携

作成日: 2026-12-11 (JST)  
対象フロントエンドバージョン: `v2026.12.11 #1 (JST)`  
対象環境: Synology NAS 本番 API サーバー (`routes/*.js` モジュール分割 / MS SQL Server + ローカルJSONハイブリッド永続化)

---

## 1. 背景・要件まとめ（データ肥大化防止・権限ロック）

フロントエンド側で以下を実装済みです。バックエンド側で正規化テーブル・API・現場管理側の書換禁止ロックを構築してください。

1. **カスタマイズ可能マスター（管理画面連動）**
   - EG施工工程ステップ（順序・コード・名称・短縮名・カラー・完了扱い・検査済扱い・有効フラグ）
   - 工務日報 入力項目マスター（`header` / `site` / `eg` の3区分、種別・必須・有効・順序・標準休憩時間）
2. **EG単位の進捗個別登録＆自動集約（複数人同日入場対応）**
   - 複数名が同日・同一現場・同一EGを施工しても、各自の日報（`reportId`）ごとに個別登録・個別履歴保持し、上書き衝突を起こさない。
   - 現場管理で参照する最新状態は **O(1) 読み取り用の最新状態テーブル（スナップショット）** に自動集約する（最上位の工程 `stepOrder` 優先、同順時は最新の `reportDate` / `updatedAt` 優先）。
3. **現場全体の施工ステータス（自動判定＋日報からの手動変更）**
   - 既定は全EGの最新工程から自動算出（全EG完了扱い到達→`completed`、1台以上着工→`in_progress` 等）。
   - 日報画面から `siteStatusMode = 'manual'` による手動指定も可能。
4. **下書き保存ごとに即時反映**
   - `draft` / `submitted` いずれの保存でも `POST /api/construction-reports/sync-progress` が呼ばれるため、下書き保存時点で最新進捗および現場ステータスを即時反映する。
   - 日報削除時は `DELETE /api/construction-reports/by-report/:reportId` で該当ログを消し、対象現場・EGの最新状態を再集計する。
5. **データ肥大化防止（正規化＆差分保存）**
   - `WorkReports.constructionData` には現場マスタや全EGスナップショットを複製せず、「当日施工した差分EGのみ（`siteId`, `partId`, `stepCode`, 短文メモ）」を保持。
   - 現場一覧／詳細からは軽量な最新状態テーブル（`dbo.SiteEgProgress`, `dbo.SiteConstructionStatus`）のみを参照し、過去数千件の日報を毎回フルスキャンしない設計とする。
6. **現場管理側からの変更禁止（サーバーサイドロック）**
   - `PUT /api/sites/:id`（および現場更新系エンドポイント）では、クライアントから送られてきた現場 `status` および各 `mainParts[].status` の施工系ステータス（`constructed` / `inspected`）・`constructionDate` の直接書き換えを無視・拒否し、**工務日報経由（`sync-progress`）のみを正（Single Source of Truth）** として保護する。

---

## 2. MS SQL Server DDL（テーブル定義・インデックス）

起動時の自動マイグレーション関数（`ensureConstructionReportTables`）または SSMS にて以下を作成してください。

```sql
-- 1. 工務日報・EG工程マスター設定（シングルトン）
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ConstructionReportConfig' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.ConstructionReportConfig (
    configKey NVARCHAR(64) NOT NULL PRIMARY KEY, -- 'default'
    egStepsJson NVARCHAR(MAX) NOT NULL,
    fieldsJson NVARCHAR(MAX) NOT NULL,
    defaultBreakMinutes INT NOT NULL DEFAULT 60,
    updatedBy NVARCHAR(100) NULL,
    updatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
END;

-- 2. 工務日報 EG施工ログ（作業者別・日報別の正規化明細テーブル：肥大化防止）
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ConstructionDailyReportEntries' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.ConstructionDailyReportEntries (
    id NVARCHAR(128) NOT NULL PRIMARY KEY, -- `${reportId}:${siteId}:${partId}`
    reportId NVARCHAR(128) NOT NULL,
    reportDate CHAR(10) NOT NULL,          -- YYYY-MM-DD (JST)
    reportStatus NVARCHAR(32) NOT NULL,    -- 'draft' | 'submitted' | 'reviewed'
    workerId NVARCHAR(128) NOT NULL,
    workerName NVARCHAR(128) NOT NULL,
    siteId NVARCHAR(128) NOT NULL,
    partId NVARCHAR(128) NOT NULL,
    fittingNo NVARCHAR(64) NULL,
    stepCode NVARCHAR(64) NOT NULL,
    stepLabel NVARCHAR(128) NOT NULL,
    stepOrder INT NOT NULL DEFAULT 0,
    hasRemainingWork BIT NOT NULL DEFAULT 0,
    remainingNote NVARCHAR(500) NULL,
    customFieldsJson NVARCHAR(MAX) NULL,
    updatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_CDRE_ReportId ON dbo.ConstructionDailyReportEntries (reportId);
  CREATE INDEX IX_CDRE_SitePartDate ON dbo.ConstructionDailyReportEntries (siteId, partId, reportDate DESC, updatedAt DESC);
END;

-- 3. 現場別 施工ステータス指定ログ（日報ごとの自動/手動ステータス履歴）
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ConstructionDailyReportSiteBlocks' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.ConstructionDailyReportSiteBlocks (
    id NVARCHAR(128) NOT NULL PRIMARY KEY, -- `${reportId}:${siteId}`
    reportId NVARCHAR(128) NOT NULL,
    reportDate CHAR(10) NOT NULL,
    reportStatus NVARCHAR(32) NOT NULL,
    workerId NVARCHAR(128) NOT NULL,
    workerName NVARCHAR(128) NOT NULL,
    siteId NVARCHAR(128) NOT NULL,
    siteStatusMode NVARCHAR(16) NOT NULL DEFAULT 'auto', -- 'auto' | 'manual'
    manualSiteStatus NVARCHAR(32) NULL,                  -- 'not_started' | 'scheduled' | 'in_progress' | 'completed' | 'on_hold'
    siteCustomFieldsJson NVARCHAR(MAX) NULL,
    updatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_CDRSB_ReportId ON dbo.ConstructionDailyReportSiteBlocks (reportId);
  CREATE INDEX IX_CDRSB_SiteDate ON dbo.ConstructionDailyReportSiteBlocks (siteId, reportDate DESC, updatedAt DESC);
END;

-- 4. EG最新施工進捗スナップショット（現場管理 O(1) 読み取り用）
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SiteEgProgress' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.SiteEgProgress (
    siteId NVARCHAR(128) NOT NULL,
    partId NVARCHAR(128) NOT NULL,
    currentStepCode NVARCHAR(64) NOT NULL,
    currentStepLabel NVARCHAR(128) NOT NULL,
    currentStepOrder INT NOT NULL DEFAULT 0,
    isCompleted BIT NOT NULL DEFAULT 0,
    isInspected BIT NOT NULL DEFAULT 0,
    hasRemainingWork BIT NOT NULL DEFAULT 0,
    remainingNote NVARCHAR(500) NULL,
    lastWorkDate CHAR(10) NULL,
    lastWorkerId NVARCHAR(128) NULL,
    lastWorkerName NVARCHAR(128) NULL,
    lastReportId NVARCHAR(128) NULL,
    updatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_SiteEgProgress PRIMARY KEY (siteId, partId)
  );
  CREATE INDEX IX_SiteEgProgress_SiteId ON dbo.SiteEgProgress (siteId);
END;

-- 5. 現場全体 施工ステータス最新スナップショット（現場管理一覧の O(1) バッチ取得用）
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SiteConstructionStatus' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.SiteConstructionStatus (
    siteId NVARCHAR(128) NOT NULL PRIMARY KEY,
    statusMode NVARCHAR(16) NOT NULL DEFAULT 'auto',      -- 'auto' | 'manual'
    manualSiteStatus NVARCHAR(32) NULL,
    derivedSiteStatus NVARCHAR(32) NOT NULL DEFAULT 'not_started',
    totalEgCount INT NOT NULL DEFAULT 0,
    completedEgCount INT NOT NULL DEFAULT 0,
    lastWorkDate CHAR(10) NULL,
    lastWorkerName NVARCHAR(128) NULL,
    lastReportId NVARCHAR(128) NULL,
    updatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
END;
```

---

## 3. 新規ルーター `routes/constructionReports.js` ＆ API 契約

マウント耐障害性のため、すべてのエンドポイントは複数パス配列（例: `['/construction-reports/config', '/api/construction-reports/config']`）で受け付けてください。`server.js` にて `app.use('/api', constructionReportsRouter)`（および必要に応じて `/api/construction-reports`）へマウントします。

### 3.1 マスター設定取得 `GET /api/construction-reports/config`
- **認証**: ログイン済みユーザー
- **レスポンス (200)**:
```json
{
  "egSteps": [
    {
      "id": "step-unstarted",
      "code": "unstarted",
      "label": "未着手",
      "shortLabel": "未着手",
      "order": 0,
      "color": "slate",
      "isCompletedStep": false,
      "isInspectedStep": false,
      "isActive": true
    }
  ],
  "fields": [
    {
      "id": "fld-weather",
      "key": "weather",
      "label": "現場天候",
      "section": "site",
      "fieldType": "select",
      "options": ["晴れ", "曇り", "雨", "雪", "屋内"],
      "required": false,
      "isActive": true,
      "isSystem": true,
      "order": 10
    }
  ],
  "defaultBreakHours": "1:00",
  "updatedAt": "2026-12-11T06:00:00.000Z",
  "updatedBy": "管理者"
}
```
- レコード未存在時はデフォルト設定を返却。

### 3.2 マスター設定保存 `PUT /api/construction-reports/config`
- **権限チェック**: 管理者（`role === 'admin'`）のみ許可（非管理者は `403 Forbidden`）。
- **バリデーション**:
  - `egSteps` は有効ステップ 2 件以上、コード重複不可、空文字不可。
  - `fields` はラベル空不可。
- **永続化**: `dbo.ConstructionReportConfig` へ UPSERT ＋ `data/construction-report-config.json` へ二重永続化。
- **レスポンス (200)**: `{ ok: true, config: { ... } }`

### 3.3 日報保存時の進捗即時同期 `POST /api/construction-reports/sync-progress`
- **呼び出しタイミング**: フロントエンドの **下書き保存（draft）および提出（submitted）の毎回**。
- **認証・IDOR 対策**:
  - リクエストの `workerId` は原則セッションユーザー ID と一致することを確認（管理者を除く）。
  - 既存の `reportId` が他人の日報である場合は `403 Forbidden`。
- **リクエスト Body**:
```json
{
  "reportId": "cr_1765432100000_ab12",
  "workDate": "2026-12-11",
  "reportStatus": "draft",
  "workerId": "u_001",
  "workerName": "山田 太郎",
  "siteBlocks": [
    {
      "siteId": "site_100",
      "calendarEventId": "ev_123",
      "constructionPhase": "new",
      "statusMode": "auto",
      "manualSiteStatus": null,
      "effectiveSiteStatus": "in_progress",
      "egEntries": [
        {
          "partId": "part_1",
          "fittingLabel": "AD-1",
          "stepCode": "completed",
          "stepOrder": 40,
          "hasRemainingWork": false,
          "remainingNote": "",
          "customValues": {}
        }
      ]
    }
  ]
}
```
- **サーバー処理（トランザクション推奨）**:
  1. 今回の `reportId` に以前紐付いていた `siteId` 一覧を取得（再集計対象に加えるため、現場を日報から外した場合も漏れなく再集計される）。
  2. `dbo.ConstructionDailyReportEntries` および `dbo.ConstructionDailyReportSiteBlocks` から `WHERE reportId = @reportId` を削除し、今回送信分を再 INSERT（同一日報の修正・チェック解除を冪等に反映）。
  3. 影響を受けた全 `siteId` に対して **再集計関数 `recalculateSiteConstructionProgress(siteId)`** を実行:
     - 当該現場の `dbo.Sites` から登録 `mainParts` 台数（`totalEgCount`）を取得。
     - `dbo.ConstructionDailyReportEntries`（`WHERE siteId = @siteId`）を `partId` ごとに集約：
       - `stepOrder` が最大（同順なら `reportDate DESC, updatedAt DESC`）の行を `SiteEgProgress` の最新状態に採用。
       - 同一 `partId` の最新作業日・最新担当者・`hasRemainingWork`（最新行の値）を `dbo.SiteEgProgress` へ UPSERT（エントリが無くなった `partId` は `SiteEgProgress` から DELETE）。
     - `completedEgCount` = `isCompleted = 1 AND hasRemainingWork = 0` の EG 台数。
     - 自動ステータス算出:
       - `totalEgCount > 0 && completedEgCount >= totalEgCount` → `'completed'`
       - いずれかの EG が `stepOrder > 0` または `hasRemainingWork = 1` → `'in_progress'`
       - それ以外 → `'not_started'`
     - `dbo.ConstructionDailyReportSiteBlocks` の最新行（`ORDER BY reportDate DESC, updatedAt DESC`）が `siteStatusMode = 'manual'` かつ `manualSiteStatus` 指定ありの場合は `derivedSiteStatus = manualSiteStatus`、そうでなければ自動算出ステータスを採用。
     - `dbo.SiteConstructionStatus` へ UPSERT。
     - **互換性維持のため `dbo.Sites.status` も `derivedSiteStatus` へ同期更新**（既存ガントチャート・カレンダー集計との整合性維持）。
  4. ローカル JSON（`data/construction-report-progress.json`）へもフォールバック保存。
- **レスポンス (200)**: `{ ok: true, updatedSites: { [siteId]: SiteConstructionProgressSummary } }`

### 3.4 日報削除時の進捗ロールバック `DELETE /api/construction-reports/by-report/:reportId`
- **認証・IDOR 対策**: 対象日報の作成者本人または管理者のみ許可。
- **処理**:
  1. `reportId` に紐付く `siteId` 一覧を取得。
  2. `ConstructionDailyReportEntries` / `ConstructionDailyReportSiteBlocks` から `reportId` を削除。
  3. 影響を受けた全 `siteId` で `recalculateSiteConstructionProgress(siteId)` を再実行し、現場管理の最新状態と `dbo.Sites.status` を正確に巻き戻す。
- **レスポンス (200)**: `{ ok: true, recalculatedSiteIds: [...] }`

### 3.5 単一現場の進捗詳細取得 `GET /api/construction-reports/sites/:siteId/progress`
- **レスポンス (200)**（フロントエンド `SiteConstructionProgressSummary` 型と完全一致）:
```json
{
  "siteId": "site_100",
  "derivedSiteStatus": "in_progress",
  "statusSource": "auto",
  "manualSiteStatus": null,
  "statusUpdatedAt": "2026-12-11T07:30:00.000Z",
  "statusUpdatedById": "u_001",
  "statusUpdatedByName": "山田 太郎",
  "statusReportId": "cr_...",
  "statusWorkDate": "2026-12-11",
  "completedEgCount": 2,
  "totalEgCount": 4,
  "egProgressMap": {
    "part_1": {
      "partId": "part_1",
      "fittingLabel": "AD-1",
      "latestStepCode": "completed",
      "latestStepOrder": 40,
      "hasRemainingWork": false,
      "remainingNote": "",
      "lastWorkDate": "2026-12-11",
      "lastWorkerId": "u_001",
      "lastWorkerName": "山田 太郎",
      "lastReportId": "cr_...",
      "updatedAt": "2026-12-11T07:30:00.000Z",
      "workerLogs": [
        {
          "workerId": "u_001",
          "workerName": "山田 太郎",
          "workDate": "2026-12-11",
          "stepCode": "completed",
          "hasRemainingWork": false,
          "remainingNote": "",
          "reportId": "cr_...",
          "updatedAt": "2026-12-11T07:30:00.000Z"
        }
      ]
    }
  }
}
```
- **肥大化防止ポイント**: `workerLogs` は各 `partId` あたり最新 20 件に `TOP 20` 制限して返却する。

### 3.6 全現場の進捗サマリー一括取得 `GET /api/construction-reports/sites-progress`
- 現場管理一覧（`SiteManagement.tsx`）起動時に 1 リクエストで全現場のステータス・完了EG台数を取得する軽量エンドポイント。
- `dbo.SiteConstructionStatus` と `dbo.SiteEgProgress`（`workerLogs` は空配列の軽量投影）から `{ progressBySiteId: { [siteId]: SiteConstructionProgressSummary } }` を返却。

---

## 4. 既存 `routes/sites.js` の改修（現場管理側からの変更禁止ロック）

`PUT /api/sites/:id`（および `PATCH /api/sites/:id`）にて以下を強制してください。

1. **現場全体 `status` の保護**:
   - `dbo.SiteConstructionStatus` にレコードが存在する現場、または既存の `status` が設定されている場合、クライアントから `req.body.status` が送られても **上書きを無視し、DB の現在値（工務日報由来の `derivedSiteStatus`）を維持** する。
2. **各 EG (`mainParts[]`) 施工ステータスの保護**:
   - `mainParts` 更新時、クライアントが `status: 'constructed'` や `status: 'inspected'` を直接送信しても書き換えを許可しない（在庫系 `waiting_stock` / `stock_in` / `stock_out` は入出庫日からの自動算出のみ許可）。
   - 建具番号（`fittingNo`）・入庫日（`inStockDate`）・出庫日（`outStockDate`）・付属部品同期など、現場管理本来の編集操作は従来通り維持すること。

---

## 5. JST・耐障害性・検証チェックリスト

- [ ] すべての日付判定・`reportDate` 既定値は JST（`UTC+9` / `+09:00`）基準で処理されているか。
- [ ] `GET/PUT /api/construction-reports/config`: 管理者のみ保存可能・一般ユーザーは `403`、読み取りは全ログインユーザー `200`。
- [ ] `POST /api/construction-reports/sync-progress`:
  - `reportStatus: 'draft'` で送信直後に `GET /api/construction-reports/sites/:siteId/progress` および `GET /api/construction-reports/sites-progress` へ即時反映されるか。
  - 作業者 A と作業者 B が同日に同一現場・同一 EG へ別々の日報を登録した際、互いのログが消えずに `workerLogs` に両方残り、最新ステップが上位優先で統合されるか。
  - `siteStatusMode: 'auto'` で全 EG 完了到達時に `derivedSiteStatus` が `'completed'` になり、`siteStatusMode: 'manual'` + `'on_hold'` で `'on_hold'` へ上書きされるか。
- [ ] `DELETE /api/construction-reports/by-report/:reportId`: 日報削除後に `SiteEgProgress` / `SiteConstructionStatus` が正しく再集計（ロールバック）されるか。
- [ ] `PUT /api/sites/:id`: リクエストに `status: 'completed'` を混ぜて送信しても無視され、工務日報由来のステータスが保護されるか。
- [ ] SQL Server 一時障害時もローカル JSON フォールバックで 500 にならず動作するか。
- [ ] コンテナ再ビルド・ヘルスチェック（`/api/health`）が正常完了しているか。

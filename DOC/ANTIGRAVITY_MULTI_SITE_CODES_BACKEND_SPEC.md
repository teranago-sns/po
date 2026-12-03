# Antigravity 向けバックエンド構築指示書：現場管理 複数現場コード対応（案A：代表コード＋追加コード一覧）

- **作成日**: 2026年12月3日 (JST)
- **対応フロントエンドバージョン**: `v2026.12.03 #2 (JST)`
- **対象環境**: Synology NAS 上の本番 API サーバー（`\\diskstation\docker\sns-api` / Express + `mssql` + Local JSON 二重永続化）
- **対象データベース**: MS SQL Server 本番 DB（`.env` 上の実データベース名: `CompanySNSDB`）
- **新規 npm パッケージ追加**: **なし**

---

## 1. 背景・仕様概要（案A）

1つの現場に対して複数の現場コード（例：`NHQ136A`・`NHQ137B`）が紐づくケースに対応するため、以下のハイブリッド構造を導入します。

1. **代表コード（1件目）＋全コード配列の併用**
   - 既存カラム `dbo.Sites.siteCode`（`NVARCHAR(100)`）は引き続き **1件目（代表現場コード）** を保持し、既存データ・自主検査書・CRM連携Excel・CSV・カレンダー予定との後方互換性を 100% 維持する。
   - 新規カラム `dbo.Sites.siteCodesJson`（`NVARCHAR(MAX) NULL`）を追加し、順序付きの全現場コード配列（例: `["NHQ136A","NHQ137B"]`、先頭＝代表コード）を JSON 文字列として永続化する。
   - API レスポンスは必ず `siteCode`（代表1件目、空時は `""`）と `siteCodes`（正規化済み配列 `string[]`）の双方を返却する。
2. **部品ごとの取り込み元コード保持 (`sourceSiteCode`)**
   - `mainParts[*].sourceSiteCode` および `subPartsCache[*].sourceSiteCode` を欠落させず保存・返却する。
   - 特に `routes/sites.js` の `expandMainParts` 関数内で `sourceSiteCode` が落ちないよう明示的に引き継ぐ。
3. **帳票出力（自主検査書・Excel／CSV）の現場コード**
   - 帳票出力はフロントエンド側で **1件目の代表コードのみ** を出力する仕様のため、`dbo.SiteSelfInspections` テーブルへの DDL 変更は**不要**。

---

## 2. 事前バックアップ＆冪等 DDL（MS SQL Server: `CompanySNSDB`）

### 2-1. DDL 適用前フルバックアップ（必須）
```sql
BACKUP DATABASE [CompanySNSDB]
TO DISK = N'/var/opt/mssql/data/CompanySNSDB_pre_multi_site_codes_20261203.bak'
WITH COPY_ONLY, CHECKSUM, INIT, STATS = 10;

RESTORE VERIFYONLY
FROM DISK = N'/var/opt/mssql/data/CompanySNSDB_pre_multi_site_codes_20261203.bak'
WITH CHECKSUM;
```

### 2-2. 冪等 DDL（`dbo.Sites.siteCodesJson` 追加）
```sql
IF COL_LENGTH('dbo.Sites', 'siteCodesJson') IS NULL
BEGIN
  ALTER TABLE dbo.Sites ADD siteCodesJson NVARCHAR(MAX) NULL;
END;
```

※ 既存レコードの `siteCodesJson` は `NULL` のままで問題ありません（読み取り時に `siteCode` から自動補完します）。希望する場合は以下で初回バックフィルも可能です：
```sql
UPDATE dbo.Sites
SET siteCodesJson = CONCAT('["', UPPER(LTRIM(RTRIM(siteCode))), '"]')
WHERE siteCodesJson IS NULL
  AND siteCode IS NOT NULL
  AND LTRIM(RTRIM(siteCode)) <> '';
```

---

## 3. `routes/sites.js` 改修要件（API 契約・二重永続化）

既存のエラーハンドリング・Local JSON フォールバック（`data/sites.json`）・自主検査書 API・施工図 PDF API・外部在庫 DB プロキシは**一切省略・削除せず**、以下の差分のみを確実に組み込んでください。

### 3-1. 冪等カラム検証ヘルパー追加 (`ensureSiteCodesColumn`)
`ensureSelfInspectionTables` と同様に、初回 DB アクセス時に `dbo.Sites.siteCodesJson` カラムの存在を確認し、未作成なら自動追加するヘルパーを用意し、`GET / POST / PUT` の SQL Server 分岐冒頭で呼び出してください。

```js
let siteCodesColumnEnsured = false;

async function ensureSiteCodesColumn(pool) {
  if (!pool || siteCodesColumnEnsured) return;
  try {
    await pool.request().query(`
      IF OBJECT_ID('dbo.Sites', 'U') IS NOT NULL
         AND COL_LENGTH('dbo.Sites', 'siteCodesJson') IS NULL
      BEGIN
        ALTER TABLE dbo.Sites ADD siteCodesJson NVARCHAR(MAX) NULL;
      END
    `);
    siteCodesColumnEnsured = true;
  } catch (err) {
    console.warn('[Sites] ensureSiteCodesColumn warning:', err.message);
  }
}
```

### 3-2. 現場コード配列正規化ヘルパー (`normalizeSiteCodes`)
```js
function normalizeSiteCodes(siteCodesInput, fallbackPrimaryCode) {
  const rawList = [];
  if (Array.isArray(siteCodesInput)) {
    rawList.push(...siteCodesInput);
  } else if (typeof siteCodesInput === 'string' && siteCodesInput.trim()) {
    const trimmed = siteCodesInput.trim();
    if (trimmed.startsWith('[')) {
      const parsed = safeParseJsonStr(trimmed, []);
      if (Array.isArray(parsed)) rawList.push(...parsed);
    } else {
      rawList.push(...trimmed.split(/[\s,、]+/));
    }
  }
  if (fallbackPrimaryCode && String(fallbackPrimaryCode).trim()) {
    const primaryNorm = String(fallbackPrimaryCode).trim().toUpperCase();
    if (rawList.length === 0) {
      rawList.push(primaryNorm);
    } else if (!rawList.some((c) => String(c || '').trim().toUpperCase() === primaryNorm)) {
      rawList.unshift(primaryNorm);
    }
  }
  const seen = new Set();
  const result = [];
  for (const item of rawList) {
    const code = String(item ?? '').trim().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    result.push(code);
  }
  return result;
}
```

### 3-3. `mapDbRowToSite(row)` の更新
- `row.siteCodesJson` を `safeParseJsonStr(row.siteCodesJson, [])` でパースし、`normalizeSiteCodes(parsedSiteCodes, row.siteCode)` で `siteCodes` を生成する。
- 返却オブジェクトに以下を設定する：
  - `siteCode: siteCodes[0] || String(row.siteCode || '').trim().toUpperCase()`
  - `siteCodes`（`string[]`、空の場合は `[]`）
- `mainParts` および `subPartsCache` 内の `sourceSiteCode` フィールドはそのまま保持する。

### 3-4. `expandMainParts(rawParts, fallbackTotalEgCount)` の更新
- 展開オブジェクト生成時に `sourceSiteCode: part.sourceSiteCode ? String(part.sourceSiteCode).trim().toUpperCase() : undefined` を必ず引き継ぐこと（既存実装では抜け落ちるため重要）。

### 3-5. `GET /api/sites`（一覧・検索）の更新
- **SQL Server 分岐**:
  - `SELECT` 句に `siteCodesJson` を追加する。
  - `?siteCode=` パラメータ指定時：代表コード完全一致 **または** `siteCodesJson` に該当コードが含まれるレコードを返す：
    ```sql
    AND (
      UPPER(LTRIM(RTRIM(ISNULL(siteCode, '')))) = UPPER(@siteCode)
      OR ISNULL(siteCodesJson, '') LIKE @siteCodeJsonExact
    )
    ```
    （`@siteCodeJsonExact` は `%"${String(siteCode).trim().toUpperCase()}"%` をバインドパラメータとして渡すこと。LIKE 文字列連結は厳禁。）
  - `?q=` キーワード検索時：`siteCodesJson LIKE @q` も検索条件に追加する：
    ```sql
    AND (
      siteCode LIKE @q
      OR ISNULL(siteCodesJson, '') LIKE @q
      OR siteName LIKE @q
      OR customerName LIKE @q
      OR orderNo LIKE @q
    )
    ```
- **Local JSON フォールバック分岐**:
  - 各現場のコード一覧を `normalizeSiteCodes(s.siteCodes, s.siteCode)` で解決し：
    - `?siteCode=` 指定時：いずれかのコードが大文字小文字無視で一致すればヒット。
    - `?q=` 指定時：いずれかのコードが部分一致すればヒット。
  - 返却前に各レコードへ `siteCode: codes[0] || ''`、`siteCodes: codes` を正規化付与して返す。

### 3-6. `GET /api/sites/:id` の更新
- SQL Server は `SELECT * FROM dbo.Sites WHERE id = @id` のため `ensureSiteCodesColumn(pool)` 呼び出し＋`mapDbRowToSite` で自動的に `siteCodes` を返却。
- Local JSON フォールバックも `siteCodes: normalizeSiteCodes(site.siteCodes, site.siteCode)` を補完して返却する。

### 3-7. `POST /api/sites`（新規登録）の更新
- リクエストボディから `siteCodes` と `siteCode` を受け取り：
  ```js
  const normalizedSiteCodes = normalizeSiteCodes(
    body.siteCodes,
    body.siteCode !== undefined ? String(body.siteCode).trim() : ''
  );
  const primarySiteCode = normalizedSiteCodes[0] || '';
  ```
- `newSite` に `siteCode: primarySiteCode` と `siteCodes: normalizedSiteCodes` を設定。
- SQL Server `INSERT INTO dbo.Sites (...)` に `siteCodesJson` カラムと `@siteCodesJson`（`sql.NVarChar(sql.MAX)`, `JSON.stringify(normalizedSiteCodes)`）を追加。
- Local JSON（`data/sites.json`）へも `siteCode` と `siteCodes` を二重永続化。
- レスポンス `{ success: true, site: newSite }` に両フィールドを含めて返却。

### 3-8. `PUT /api/sites/:id`（更新）の更新
- リクエストボディの指定パターンに応じて正確に解決する（コード全解除 `siteCodes: []` / `siteCode: ""` が旧コードで復活しないよう注意）：
  ```js
  let nextSiteCodes;
  if (Array.isArray(body.siteCodes)) {
    // siteCodes 配列が明示送信された場合はその配列を正とする（先頭に body.siteCode が別値で来ていれば同期）
    const baseCodes = normalizeSiteCodes(body.siteCodes, null);
    if (body.siteCode !== undefined) {
      const explicitPrimary = String(body.siteCode || '').trim().toUpperCase();
      if (!explicitPrimary && baseCodes.length === 0) {
        nextSiteCodes = [];
      } else if (explicitPrimary && !baseCodes.includes(explicitPrimary)) {
        nextSiteCodes = normalizeSiteCodes([explicitPrimary, ...baseCodes], null);
      } else {
        nextSiteCodes = baseCodes;
      }
    } else {
      nextSiteCodes = baseCodes;
    }
  } else if (body.siteCode !== undefined) {
    // 旧クライアント互換（siteCode のみ送信）: 先頭代表コードのみ差し替え、2件目以降を維持
    const explicitPrimary = String(body.siteCode || '').trim().toUpperCase();
    const prevCodes = normalizeSiteCodes(currentSite.siteCodes, currentSite.siteCode);
    const prevRest = prevCodes.slice(1).filter((c) => c !== explicitPrimary);
    nextSiteCodes = explicitPrimary ? normalizeSiteCodes([explicitPrimary, ...prevRest], null) : prevRest;
  } else {
    nextSiteCodes = normalizeSiteCodes(currentSite.siteCodes, currentSite.siteCode);
  }
  const nextPrimarySiteCode = nextSiteCodes[0] || '';
  ```
- `updatedSite` に `siteCode: nextPrimarySiteCode` と `siteCodes: nextSiteCodes` を設定。
- SQL Server `UPDATE dbo.Sites SET ...` に `siteCodesJson = @siteCodesJson`（`sql.NVarChar(sql.MAX)`, `JSON.stringify(nextSiteCodes)`）を追加。
- Local JSON（`data/sites.json`）へも二重永続化。
- レスポンス `{ success: true, site: updatedSite }` を返却。

---

## 4. セキュリティ・耐障害性要件

1. **SQL インジェクション防止**: すべての SQL クエリで `mssql` パラメータバインド（`request.input(...)`）を使用すること。
2. **認証境界維持**: 既存の `requireApiAuth` ミドルウェア配下でのマウントを維持すること。
3. **入力サニタイズ**: `siteCodes` 配列には文字列要素のみ受け付け、トリム・大文字化・重複除去を行うこと（配列長は安全上限として最大 20 件程度にクリップしても可）。
4. **二重永続化維持**: SQL Server 更新と `data/sites.json` 同期の両方を維持すること。
5. **日時・JST 準拠**: 新規の日時計算を追加する場合も JST (`Asia/Tokyo` / `UTC+9`) 基準を遵守すること。

---

## 5. デプロイ・E2E 検証チェックリスト（完了後に結果報告をお願いします）

1. `CompanySNSDB` フルバックアップ作成＋`RESTORE VERIFYONLY WITH CHECKSUM` → OK
2. `dbo.Sites.siteCodesJson` 冪等 DDL 適用 → カラム作成確認
3. `routes/sites.js` 更新後、`node --check` 構文チェック → OK
4. Docker コンテナ再ビルド・再起動＋ヘルスチェック → OK
5. エンドツーエンド疎通検証（検証用テストデータは終了後にクリーンアップ）：
   - **新規作成（複数コード）**: `POST /api/sites` に `siteCode: "NHQ136A"`, `siteCodes: ["NHQ136A", "NHQ137B"]`, `mainParts`（`sourceSiteCode` 付き）を送信 → `200 OK`、返却 `site.siteCode === "NHQ136A"` かつ `site.siteCodes` が `["NHQ136A", "NHQ137B"]`、`mainParts[*].sourceSiteCode` が保持されること
   - **詳細取得**: `GET /api/sites/:id` で `siteCode`・`siteCodes`・`sourceSiteCode` がそのまま復元されること
   - **2件目コードでの検索**:
     - `GET /api/sites?siteCode=NHQ137B` で該当現場がヒットすること
     - `GET /api/sites?q=NHQ137B` で該当現場がヒットすること
   - **代表コード昇格・変更**: `PUT /api/sites/:id` に `siteCode: "NHQ137B"`, `siteCodes: ["NHQ137B", "NHQ136A"]` を送信 → `siteCode === "NHQ137B"`、順序が永続化されること
   - **コード全解除**: `PUT /api/sites/:id` に `siteCode: ""`, `siteCodes: []` を送信 → `siteCode === ""`、`siteCodes` が `[]` になること（旧コードが復活しないこと）
   - **既存レガシーデータ互換**: `siteCodesJson IS NULL` の既存現場を `GET /api/sites` で取得した際、`siteCodes` が `[既存siteCode]`（空なら `[]`）として返却されること
   - **既存エンドポイント非破壊**: 自主検査書 API・施工図 PDF API・外部在庫DBプロキシが正常動作すること

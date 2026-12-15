# Antigravity 向けバックエンド構築指示書：個人メール自動除外ルール API（全社・拠点・個人 / 個人優先）

- **作成日**: 2026年12月15日 (JST)
- **対象フロントエンドバージョン**: `v2026.12.15 #1 (JST)`
- **対象サーバー構成**: Synology NAS 本番 API サーバー（Express Router モジュール分割構成・MS SQL Server `mssql` ＋ ローカル JSON 二重永続化・`AGENTS.md` 準拠）
- **対象ファイル（原則）**:
  - `routes/personalMail.js`（既存モジュールへエンドポイント追加。必要に応じて `routes/personalMailExcludeRules.js` に分離し `server.js` へマウントしても可）
  - `server.js`（ルートを新規ファイル分離した場合のみ `requireApiAuth` 配下へマウント）

---

## 1. 背景・基本ポリシー

1. **サーバー無保存ポリシーの維持**
   - サーバー（SQL Server / ローカル JSON）にはメール本文・件名・差出人等のメールデータ自体は一切保存しません。
   - サーバーに保存するのは **「自動除外ルールの定義」** と **「組織ルール（全社・拠点）に対するユーザー個別の OFF 上書き設定」** のみです。
2. **適用範囲（確定仕様）**
   - `global`: 全社共通ルール（管理者のみ作成・編集・削除可能）
   - `office`: 拠点別ルール（管理者のみ作成・編集・削除可能、**拠点マスター ID `officeId` 主軸**）
   - `user`: 個人ルール（本人のみ作成・編集・削除可能）
3. **個人優先の原則（確定仕様）**
   - 各ユーザーは、自分へ配信された全社・拠点ルールに対して **自分だけ OFF にする（オプトアウト）** ことができます。
   - 除外判定・未読維持（「未読のまま除外タブへ移動」）および既存メール一括適用はフロントエンドで実行し、除外された UIDL は既存の `PUT /api/personal-mail/me/flags` で他端末へ同期されます。
4. **耐障害性・JST 厳格準拠**
   - MS SQL Server とローカル JSON（`data/personal-mail-exclude-rules.json`）の二重永続化・SQL 障害時の自動フォールバックを必ず実装してください。
   - すべての日時は日本標準時（JST / `+09:00`）基準の ISO 文字列（または `SYSDATETIMEOFFSET() AT TIME ZONE 'Tokyo Standard Time'` 相当の JST ISO）で返却してください。

---

## 2. データベース設計（MS SQL Server 自動マイグレーション）

起動時／初回アクセス時に `ensurePersonalMailExcludeRuleTables(pool)` で以下 2 テーブルを自動作成してください（既存テーブルには影響しない `IF OBJECT_ID(...) IS NULL` 形式）。

### 2-1. `dbo.PersonalMailExcludeRules`（自動除外ルール定義）

```sql
IF OBJECT_ID(N'dbo.PersonalMailExcludeRules', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.PersonalMailExcludeRules (
    id              NVARCHAR(80)   NOT NULL PRIMARY KEY,
    scope           NVARCHAR(20)   NOT NULL,       -- 'global' | 'office' | 'user'
    officeId        NVARCHAR(80)   NULL,           -- scope='office' 時の拠点マスターID（主軸）
    officeCode      NVARCHAR(80)   NULL,           -- 表示・後方互換用
    officeName      NVARCHAR(120)  NULL,           -- 表示・後方互換用
    ownerUserId     NVARCHAR(80)   NULL,           -- scope='user' 時の所有者ユーザーID
    name            NVARCHAR(160)  NOT NULL,       -- ルール表示名
    conditionsJson  NVARCHAR(MAX)  NOT NULL,       -- JSON: { fromAddress, fromDomain, subjectContains, toOrCcContains }
    matchMode       NVARCHAR(10)   NOT NULL DEFAULT N'all', -- 'all' (AND) | 'any' (OR)
    isEnabled       BIT            NOT NULL DEFAULT 1,
    createdByUserId NVARCHAR(80)   NULL,
    createdByName   NVARCHAR(120)  NULL,
    createdAt       NVARCHAR(40)   NOT NULL,       -- JST ISO文字列 (例: 2026-12-15T09:00:00+09:00)
    updatedAt       NVARCHAR(40)   NOT NULL
  );

  CREATE INDEX IX_PMER_Scope_Owner ON dbo.PersonalMailExcludeRules (scope, ownerUserId);
  CREATE INDEX IX_PMER_Scope_Office ON dbo.PersonalMailExcludeRules (scope, officeId);
END;
```

### 2-2. `dbo.PersonalMailRuleOverrides`（組織ルールの個人別 OFF 設定）

```sql
IF OBJECT_ID(N'dbo.PersonalMailRuleOverrides', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.PersonalMailRuleOverrides (
    userId      NVARCHAR(80) NOT NULL,
    ruleId      NVARCHAR(80) NOT NULL,
    isDisabled  BIT          NOT NULL DEFAULT 1,
    updatedAt   NVARCHAR(40) NOT NULL,
    CONSTRAINT PK_PersonalMailRuleOverrides PRIMARY KEY (userId, ruleId)
  );

  CREATE INDEX IX_PMRO_RuleId ON dbo.PersonalMailRuleOverrides (ruleId);
END;
```

### 2-3. ローカル JSON 二重永続化（フォールバック用）

- パス: `data/personal-mail-exclude-rules.json`
- 原子的書き込み（一時ファイルへ書き出し後 `fs.renameSync` / 直列ロック付き）で保存。
- 構造:
  ```json
  {
    "rules": [ /* PersonalMailExcludeRule[] */ ],
    "overrides": {
      "<userId>": ["<disabledOrgRuleId1>", "<disabledOrgRuleId2>"]
    },
    "updatedAt": "2026-12-15T09:00:00+09:00"
  }
  ```

---

## 3. 共通データ型・バリデーション・セキュリティ要件

### 3-1. ルールオブジェクト JSON 形式（レスポンス共通）

```json
{
  "id": "pmer_1765756800000_ab12cd",
  "scope": "global",
  "officeId": null,
  "officeCode": null,
  "officeName": null,
  "ownerUserId": null,
  "name": "広告メルマガ除外",
  "conditions": {
    "fromAddress": "newsletter@",
    "fromDomain": "promo.example.com",
    "subjectContains": "【広告】, PR",
    "toOrCcContains": ""
  },
  "matchMode": "all",
  "isEnabled": true,
  "createdByUserId": "u-admin",
  "createdByName": "管理者 太郎",
  "createdAt": "2026-12-15T09:05:00+09:00",
  "updatedAt": "2026-12-15T09:05:00+09:00"
}
```

### 3-2. バリデーションルール（400 Bad Request）

- `name`: 必須・前後空白除去後に 1〜120 文字。
- `matchMode`: `'all'` または `'any'`（不正値は `'all'` へフォールバック）。
- `conditions`: オブジェクト必須。以下の 4 フィールドを文字列化・前後空白除去・各 500 文字上限にサニタイズし、**いずれか 1 つ以上が空でないこと**（全空は 400）。
  - `fromAddress`, `fromDomain`, `subjectContains`, `toOrCcContains`
- `scope === 'office'` の場合: `officeId` 必須（空は 400）。
- 上限保護: 1 ユーザーあたり個人ルールは最大 100 件、組織ルール全体は最大 300 件（超過時 400）。

### 3-3. 認証・権限・IDOR 対策（厳守）

- 全エンドポイントは既存の `requireApiAuth` 配下に配置し、未認証は `401 Unauthorized`。
- `/me/*` 系エンドポイント:
  - 対象ユーザー ID は必ずセッションの `req.authUser.id`（文字列）に固定。リクエストボディやクエリから `userId` / `ownerUserId` を受け取って上書きしてはならない。
  - 個人ルールの更新・削除（`PUT/DELETE /me/exclude-rules/:id`）では、`scope === 'user' && String(rule.ownerUserId) === String(req.authUser.id)` を必ず検証し、他人のルールや組織ルールへの操作は `403 Forbidden`（または `404 Not Found`）で拒否。
  - `PUT /me/exclude-rules/overrides/:ruleId` では、対象 `ruleId` が `scope IN ('global', 'office')` の存在ルールであることを検証（個人ルール・不存在ルールは `404`）。
- `/admin/*` 系エンドポイント:
  - 管理者権限（既存の `isAdminUser(req.authUser)` 等、`personalMail.js` の他 `/admin/*` エンドポイントと同一判定）を必須とし、非管理者は `403 Forbidden`。
  - `/admin/*` では `scope` は `'global'` または `'office'` のみ許可（`'user'` 指定時は `400`）。また既存ルール更新・削除対象が `'user'` スコープの場合は `403` または `404`。

### 3-4. 拠点マスターID照合（`AGENTS.md` ルール⑧準拠）

`GET /api/personal-mail/me/exclude-rules` でログインユーザーに適用される `orgRules` を抽出する際は、以下を必ず実施してください。

1. ログインユーザーの最新レコード（DB `dbo.Users` または `req.authUser`）から `officeId`・`officeCode`・`office`（旧名称）を取得。
2. `scope === 'global'` のルールは全員へ返却（`isEnabled === true` のみ、または管理者が一時停止中のものは `orgRules` から除外して `isEnabled === true` のみ返却することを推奨。フロント側も `isEnabled` を見るため `isEnabled === true` のみ返却が明快です）。
3. `scope === 'office'` のルールは **`isEnabled === true` かつ以下いずれかに一致**するものを返却:
   - 主軸: `user.officeId` が存在し、`String(rule.officeId) === String(user.officeId)`
   - 補助（コード一致）: `user.officeCode` と `rule.officeCode` が一致
   - 後方互換（表記ゆれ吸収）: `user.officeId` が未設定のレガシーユーザーに限り、`normalizeOfficeName(rule.officeName) === normalizeOfficeName(user.office)`（例: 「静岡」「静岡営業所」の吸収）

---

## 4. API エンドポイント仕様（全 9 本）

`AGENTS.md` ルール⑤（マウント耐障害性）に従い、各ルートは `/personal-mail/...` と `/...` の複数パス配列で定義してください。

### 4-1. 個人向けエンドポイント（ログインユーザー本人用）

| # | Method | パス配列（マウント耐障害） | 用途 | レスポンス |
|---|---|---|---|---|
| 1 | `GET` | `['/personal-mail/me/exclude-rules', '/me/exclude-rules']` | 自分の個人ルール＋自分に適用される有効な全社・拠点ルール＋自分の組織ルールOFF一覧を取得 | `200`: `{ personalRules, orgRules, disabledOrgRuleIds, syncedAt }` |
| 2 | `POST` | `['/personal-mail/me/exclude-rules', '/me/exclude-rules']` | 自分の個人ルールを新規作成（`scope: 'user'`, `ownerUserId: req.authUser.id` 強制） | `201` (or `200`): `{ rule }` |
| 3 | `PUT` | `['/personal-mail/me/exclude-rules/:id', '/me/exclude-rules/:id']` | 自分の個人ルールを更新（本人所有の `user` ルールのみ） | `200`: `{ rule }` |
| 4 | `DELETE` | `['/personal-mail/me/exclude-rules/:id', '/me/exclude-rules/:id']` | 自分の個人ルールを削除（本人所有の `user` ルールのみ） | `200`: `{ success: true, id }` |
| 5 | `PUT` | `['/personal-mail/me/exclude-rules/overrides/:ruleId', '/me/exclude-rules/overrides/:ruleId']` | 組織ルール（`global`/`office`）に対する個人 OFF 上書きを切替。Body: `{ isDisabled: boolean }` | `200`: `{ success: true, ruleId, isDisabled, disabledOrgRuleIds }` |

> **ルーティング順序注意**: `/me/exclude-rules/overrides/:ruleId` は `/me/exclude-rules/:id` より前に登録してパス衝突を防いでください。

### 4-2. 管理者向けエンドポイント（全社・拠点ルール管理用）

| # | Method | パス配列（マウント耐障害） | 用途 | レスポンス |
|---|---|---|---|---|
| 6 | `GET` | `['/personal-mail/admin/exclude-rules', '/admin/exclude-rules']` | すべての組織ルール（`scope IN ('global', 'office')`、ON/OFF 両方含む）を取得 | `200`: `{ rules }` |
| 7 | `POST` | `['/personal-mail/admin/exclude-rules', '/admin/exclude-rules']` | 全社共通または拠点別ルールを新規作成 | `201` (or `200`): `{ rule }` |
| 8 | `PUT` | `['/personal-mail/admin/exclude-rules/:id', '/admin/exclude-rules/:id']` | 既存の全社共通・拠点別ルールを更新（スコープ切替・ON/OFF切替含む） | `200`: `{ rule }` |
| 9 | `DELETE` | `['/personal-mail/admin/exclude-rules/:id', '/admin/exclude-rules/:id']` | 組織ルールを削除（同時に `dbo.PersonalMailRuleOverrides` から該当 `ruleId` のレコードも削除） | `200`: `{ success: true, id }` |

#### `POST/PUT /admin/exclude-rules` リクエストボディ例

```json
{
  "scope": "office",
  "officeId": "office-shizuoka",
  "officeCode": "SHIZUOKA",
  "officeName": "静岡営業所",
  "name": "静岡拠点向け自動通知除外",
  "conditions": {
    "fromAddress": "",
    "fromDomain": "auto-notify.example.jp",
    "subjectContains": "定期レポート",
    "toOrCcContains": ""
  },
  "matchMode": "all",
  "isEnabled": true
}
```

#### `PUT /me/exclude-rules/overrides/:ruleId` 動作詳細

- `isDisabled === true`: `dbo.PersonalMailRuleOverrides` へ `(userId, ruleId, isDisabled=1, updatedAt=nowJst)` を UPSERT（MERGE / UPDATE→INSERT）。
- `isDisabled === false`: `dbo.PersonalMailRuleOverrides` から `(userId, ruleId)` を DELETE。
- レスポンスの `disabledOrgRuleIds` は、更新後の当該ユーザーの OFF 中組織ルール ID 配列（`string[]`）を返却してください。

---

## 5. クリーンアップ連動（推奨）

- 組織ルール削除（`DELETE /admin/exclude-rules/:id`）時に、`dbo.PersonalMailRuleOverrides` の `ruleId = @id` を同時削除（ローカル JSON の `overrides` からも除去）してください。
- 既存の `DELETE /api/personal-mail/admin/accounts/:userId` でユーザーアカウント割り当てを削除しても、再割り当て時の利便性のため個人ルールは残す運用で問題ありません（必要時のみ管理者が調整）。

---

## 6. デプロイ・E2E 疎通検証チェックリスト

実装・リビルド後、以下を実環境で確認し、テストデータはすべてクリーンアップしてください。

1. **未認証保護**: 未認証で `/api/personal-mail/me/exclude-rules` および `/api/personal-mail/admin/exclude-rules` が `401`。
2. **管理者権限制御**: 一般ユーザーで `GET/POST/PUT/DELETE /api/personal-mail/admin/exclude-rules` が `403`。
3. **DB テーブル自動生成**: 初回アクセスで `dbo.PersonalMailExcludeRules`・`dbo.PersonalMailRuleOverrides` の 2 テーブルおよびインデックスが自動作成され、`data/personal-mail-exclude-rules.json` へ二重永続化されること。
4. **管理者 CRUD（全社＋拠点）**:
   - `scope: 'global'` と `scope: 'office'`（`officeId` 指定）を登録・更新・ON/OFF切替・取得できること。
   - 条件がすべて空、または `scope: 'office'` で `officeId` 未指定が `400` になること。
5. **拠点別フィルタリング**:
   - 拠点 A 所属ユーザーの `GET /me/exclude-rules` には「全社共通ルール」＋「拠点 A ルール」のみが `orgRules` に返り、拠点 B ルールは含まれないこと。
   - 管理者が停止（`isEnabled: false`）にした組織ルールは `orgRules` に含まれないこと。
6. **個人 CRUD & IDOR 防止**:
   - ユーザー A が個人ルールを作成・更新・削除できること。
   - ユーザー B がユーザー A の個人ルール ID や組織ルール ID に対して `PUT/DELETE /me/exclude-rules/:id` を送ると `403` または `404` で拒否されること。
7. **個人優先オプトアウト**:
   - ユーザー A が組織ルールに対して `PUT /me/exclude-rules/overrides/:ruleId` (`{ isDisabled: true }`) を送ると、`GET /me/exclude-rules` の `disabledOrgRuleIds` に含まれ、ユーザー B には影響しないこと。
   - `{ isDisabled: false }` で解除され、組織ルール削除時に関連 `overrides` も掃除されること。
8. **JST タイムスタンプ確認**: `createdAt` / `updatedAt` / `syncedAt` が `+09:00`（JST）で返却されること。

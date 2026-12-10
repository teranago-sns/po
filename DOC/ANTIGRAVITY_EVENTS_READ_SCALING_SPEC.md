# Antigravity 向け構築指示書: カレンダー予定読み込み高速化＆スケーリング基盤（ステップ2）

- **作成日**: 2026-12-10 (JST)
- **対応フロントエンドバージョン**: `v2026.12.10 #5 (JST)`
- **対象モジュール**:
  - 本番 NAS API サーバーの Express 共通設定（`compression` ミドルウェア / CORS 設定）
  - `/routes/events.js`（`GET /api/events`、`GET /api/events/:id`、書き込み時のバージョン更新）
- **目的**: 社員数・運用年数が増えてもカレンダー読み込みが重くならないよう、**① ETag / `304 Not Modified`（無変更時 0 バイト応答）、② `slim=1` スリム一覧＋`GET /api/events/:id` 単一詳細取得、③ Gzip 圧縮、④ 初期取得期間90日整合＆DBインデックス** を導入する。

---

## 1. フロントエンド側（`v2026.12.10 #5`）の実装済み契約

フロントエンドは以下をすでに実装済みです（バックエンド反映前も自動でフォールバック稼働します）。

1. **一覧取得**: `GET /api/events?from=YYYY-MM-DD&slim=1`（または `?all=true&slim=1`）を送信。
   - 初期表示の `from` は **90日前（JST）** に短縮済み（過去月移動時は従来通り自動で `from` を拡張）。
2. **ETag 条件付きリクエスト**:
   - サーバーが `ETag` レスポンスヘッダーを返却（CORS で `exposedHeaders` に公開）すると、フロントエンドはメモリ＋IndexedDB へ保存し、次回以降のリクエストへ `If-None-Match: <ETag>` を付与します。
   - サーバーが **`304 Not Modified`**（ボディ空）を返した場合、フロントは JSON パース・React 再描画をスキップして即座に同期完了扱いにします。
   - ※ サーバーが `ETag` を返さない間は `If-None-Match` を一切送らないため、反映前後で CORS エラーは発生しません。
3. **スリム一覧＋単一詳細オンデマンド取得**:
   - 一覧の予定要素に `isSlim: true` が付いている場合、詳細モーダル表示・編集モーダル起動・ドラッグ移動/リサイズ保存（`PUT`）の直前に自動で **`GET /api/events/:id`** を呼び出し、完全な `memo`・`attachments` を補完します（編集・D&D 時の本文・添付欠落を完全防止済み）。

---

## 2. バックエンド改修要件（4項目）

### ① Express の Gzip 圧縮（`compression`）＆ CORS ヘッダー拡張
1. **Gzip 圧縮の確認・導入**:
   - 既に `compression` ミドルウェア（または Nginx 側 `gzip on; gzip_types application/json;`）が有効か確認してください。
   - 未有効の場合は Express アプリ本体へ `compression`（閾値 1024 bytes）を導入してください。JSON レスポンス転送量が **約 1/5〜1/8** に削減されます（`text/event-stream` や大容量バイナリ配信を阻害しないよう既定の filter を維持）。
2. **CORS 設定へのヘッダー追加**:
   - `Access-Control-Allow-Headers`（`allowedHeaders`）に **`If-None-Match`** を追加してください。
   - `Access-Control-Expose-Headers`（`exposedHeaders`）に **`ETag`** を追加してください（これがないとブラウザの JS から `response.headers.get('ETag')` を読み取れず `304` が効きません）。

---

### ② `GET /api/events` の ETag 発行＆`304 Not Modified` 即時応答
- `GET /api/events`（`/events`, `/events/`, `/api/events`, `/api/events/`）の冒頭で、軽量な ETag を算出して `req.headers['if-none-match']` と照合してください。
- **ETag の算出方式（高速・確実・軽量クエリ）**:
  - プロセス内カウンタ（`eventsMutationEpoch`）または SQL 軽量集約クエリ（`SELECT COUNT(*) AS cnt, MAX(updatedAt) AS maxUpdatedAt FROM dbo.Events`）＋ リクエスト条件（`fetchAll`, `fromDateStr`, `toDateStr`, `isSlim`）から決定的な ETag を生成してください。
    - 例: `W/"ev-${cnt}-${maxUpdatedMs}-${isSlim ? 's1' : 's0'}-${fetchAll ? 'all' : fromDateStr}"`
  - **重要（複数プロセス／DB直接更新への耐性）**: プロセス内カウンタだけに頼ると外部更新や再起動に弱いため、SQL Server から `SELECT COUNT(*) AS cnt, MAX(updatedAt) AS maxUpdatedAt FROM dbo.Events`（インデックス利用で数ms）を取る方式を推奨します。
    - さらに `POST / PUT / DELETE` 実行時は `dbo.Events.updatedAt = SYSUTCDATETIME()` が確実に更新されることを確認してください（`INSERT` 時はデフォルト `SYSUTCDATETIME()`、`DELETE` 時は `COUNT(*)` が変化するため自動的に ETag が変わります）。
    - **削除＋同数追加が同ミリ秒に起きる極稀なケース対策**: `POST / PUT / DELETE` 成功時にプロセス内 `eventsWriteSeq++` も ETag に含めると完全です。
  - SQL 障害時のファイルフォールバック時は、メモリキャッシュ `cachedFileEvents.length` ＋ 最大 `updatedAt`（または `events.json` の `mtimeMs`）で ETag を生成してください。
- **応答ルール**:
  - `res.setHeader('ETag', etag);`
  - `res.setHeader('Cache-Control', 'no-cache');`（ブラウザに勝手なキャッシュをさせず毎回 `If-None-Match` で再検証させるため）
  - `if (req.headers['if-none-match'] && req.headers['if-none-match'] === etag) { return res.status(304).end(); }`

---

### ③ `GET /api/events?slim=1` のスリム投影（転送量 70〜90% 削減）
- `const isSlim = req.query.slim === '1' || req.query.slim === 'true';`
- **`isSlim === false` の場合**: 既存の完全なレスポンス形式を 100% 維持（後方互換性厳守）。
- **`isSlim === true` の場合**: 各イベント要素を以下の軽量形式に変換して返却してください。
  1. **巨大な `description` JSON 生文字列は返さない**（`description: ''` または省略）。
  2. **`memo` は一覧表示用の先頭 120 文字プレビューのみ**（元本文が 120 文字超なら先頭 120 文字で切る）、元の本文が存在するかどうかの **`hasMemo: Boolean(fullMemo && fullMemo.length > 0)`** を付与。
  3. **`attachments` は空配列 `[]` にし、件数のみ `attachmentCount: parsedAttachments.length` として返却**。
  4. **`attendees` はカレンダー描画に必要な最小スナップショット `{ id, name }` のみに圧縮**（フロントの `userByIdMap` が O(1) で `avatarUrl` や部署情報を自動補完します。`createdBy` も `{ id, name }` で十分です）。
  5. **`isSlim: true` フラグを明示付与**（本文が 120 文字以下かつ添付 0 件の軽量予定は `isSlim: false` にしても構いません。そうすると短い予定をクリックした時は追加通信すらゼロになります！）。
  6. **カレンダー描画・権限判定・現場連携に必須のフィールドはすべてそのまま維持**:
     - `id`, `title`, `startAt`, `endAt`, `start`, `end`, `isAllDay`, `isPrivate`, `category`, `type`, `location`, `office`, `division`, `recurrence`, `recurrenceParentId`, `recurrenceOriginalDate`, `recurrenceExceptions`, `siteId`, `siteCode`, `siteName`, `constructionPhase`, `createdBy`, `createdById`, `attendees`（軽量版）, `createdAt`, `updatedAt`, `status`, `targetYearMonth`, `draftSavedAt`
- **デフォルト取得期間の整合**:
  - `GET /api/events` の `from` 未指定時デフォルトも 180 日 → **90 日前** へ合わせてください（`?from=...` 指定時は従来通り指定日を尊重）。

---

### ④ 単一予定の完全詳細取得 `GET /api/events/:id` の追加
- ルート定義（耐障害性複数パス配列必須）:
  - `router.get(['/events/:id', '/events/:id/', '/api/events/:id', '/api/events/:id/'], ...)`
  - **注意**: `routes/events.js` 内に `/inspection/*` や他の固定パス GET ルートがある場合は、**必ず固定パスルートの後ろに `/events/:id` を定義**し、ルーティング競合を防いでください。
- 動作仕様:
  1. `id = req.params.id` で `SELECT TOP 1 * FROM dbo.Events WHERE id = @id` を検索。
  2. SQL にない場合または SQL エラー時は `loadEventsFromFile()` から `String(e.id) === String(id)` で検索（フォールバック維持）。
  3. 見つからない場合は `404 { error: '予定が見つかりません' }`。
  4. 見つかった場合は、`GET /api/events`（フルモード）と同一フォーマットで **完全な `description`・`memo`（全文）・`attachments`（全件）・`url`・`attendees`・`recurrence` 等** を返却（`isSlim: false`）。
  5. **セキュリティ（非公開予定の閲覧保護）**: 既存のイベント閲覧権限・認証ミドルウェア構成に準拠すること（`isPrivate` 予定は作成者・参加者・管理者以外のアクセス制御がある場合は同様に適用）。

---

### ⑤ DB インデックスの確認（`ensureEventsColumns` 内）
- ETag 集約クエリ（`MAX(updatedAt)`）を高速化するため、以下インデックスが存在しなければ作成してください。
  ```sql
  IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_Events_UpdatedAt' AND object_id = OBJECT_ID('dbo.Events'))
  BEGIN
    CREATE NONCLUSTERED INDEX IX_Events_UpdatedAt ON dbo.Events (updatedAt DESC);
  END
  ```

---

## 3. 検証チェックリスト（Antigravity 実施項目）

1. **CORS 確認**:
   - `OPTIONS /api/events` で `Access-Control-Allow-Headers` に `If-None-Match` が含まれること。
   - `GET /api/events?slim=1` のレスポンスヘッダーに `ETag` と `Access-Control-Expose-Headers: ... ETag` が含まれること。
   - `Content-Encoding: gzip`（または `br`）が有効になっていること。
2. **ETag / `304` 確認**:
   - 1回目 `GET /api/events?from=2026-09-10&slim=1` で `200` と `ETag` を取得。
   - 2回目 同じ `ETag` を `If-None-Match` に載せて送信し、**`304 Not Modified`（ボディ 0 バイト）**が数十ms以内で返ること。
   - テスト予定を 1 件 `POST`（または `PUT` / `DELETE`）した後、古い `ETag` で再取得すると **`200` と新しい `ETag`** が返ること。
3. **スリム一覧＆単一詳細確認**:
   - `GET /api/events?slim=1` のレスポンスサイズが非スリム版と比較して大幅に削減されていること（長文 `memo` や `attachments` 配列が省略され、`isSlim`, `hasMemo`, `attachmentCount` が正しく返ること）。
   - `GET /api/events/:id` で該当予定の全文 `memo` と `attachments` が完全に返ること。
   - 存在しない ID に対して `GET /api/events/nonexistent-id` が `404` を返すこと。
4. **既存機能・後方互換性確認**:
   - `GET /api/events`（`slim` パラメータ無し）が従来通りフル形式で動作すること。
   - 点検スケジューラー関連ルート（`/inspection/*` 等）が `/events/:id` と競合せず正常動作すること。
   - テスト用ダミー予定をクリーンアップ済みであること。

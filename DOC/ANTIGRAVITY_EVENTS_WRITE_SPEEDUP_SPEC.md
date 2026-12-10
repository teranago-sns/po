# Antigravity 向け構築指示書: カレンダー予定書き込みAPI（`routes/events.js`）高速化

- **作成日**: 2026-12-10 (JST)
- **対応フロントエンドバージョン**: `v2026.12.10 #3 (JST)`
- **対象モジュール**: 本番 NAS API サーバー `/routes/events.js`（`POST /api/events`、`PUT /api/events/:id`、`DELETE /api/events/:id`）
- **目的**: メール画面・現場画面・マイページ・カレンダーからの予定追加/更新/削除レスポンスを大幅に高速化する（10秒超 → 1秒未満を目標）。

---

## 1. 背景とボトルネック

現状の `routes/events.js` では、予定を 1 件追加・更新・削除するたびに **レスポンス返却前** に以下をすべて直列実行しています。

1. `await loadEventsFromFile()`（`events.json` 全件の読み込み・パース）
2. `await saveEventsToFile(fileEvents)`（`JSON.stringify(cachedFileEvents, null, 2)` の整形シリアライズ ＋ NAS ディスクへの `events.json` 全件書き戻し完了待ち）
3. `await pool.request()...query(...)`（MS SQL Server `dbo.Events` への INSERT / UPDATE / DELETE）
4. `res.status(201).json(...)` / `res.json(...)`

長文メール本文（最大 10,000 文字）が `description` に含まれると、`events.json` のサイズと全件書き戻し（pretty-print 含む）の NAS ディスク I/O 負荷が増大し、API レスポンス自体が遅延する原因になります。

※ フロントエンド側（`v2026.12.10 #3`）では、`POST /api/events` 成功直後に仮IDを実IDへ差し替えてモーダルを即閉じ、全件再同期（`refetchEvents`）はバックグラウンド実行へ切り替え済みです。本改修により、サーバー側の `POST` / `PUT` / `DELETE` 応答そのものも高速化されます。

---

## 2. 改修要件（耐障害性・二重永続化を維持した高速化）

### ① SQL Server 優先＋レスポンス即時返却（`POST` / `PUT` / `DELETE`）
- **書き込み順序の変更**:
  1. まず **MS SQL Server (`dbo.Events`) への INSERT / UPDATE / DELETE** を実行する。
  2. **SQL Server への書き込みが成功した場合**:
     - 冗長バックアップ用の `events.json` 更新は **レスポンスをブロックしないバックグラウンド非同期処理** に逃がし、SQL 完了時点で即座にクライアントへレスポンス（`201` / `200`）を返す。
  3. **SQL Server が接続不可・例外で失敗した場合（フォールバック維持・必須）**:
     - これまで通りローカルの `events.json` へ **同期的に（`await` して）書き込み完了させてから** レスポンスを返し、SQL 障害時のデータロストを防ぐ。

### ② `events.json` バックグラウンド書き出しの直列化・デバウンス・原子的書き込み
- 複数リクエストが短時間に連続した場合（点検スケジューラー一括登録など）に `events.json` の同時書き込みでファイルが破損しないよう、以下を実装する。
  - **メモリキャッシュ更新**: `cachedFileEvents` が既にロード済みなら即座にメモリ配列へ反映し、未ロード（プロセス起動直後など）の場合はバックグラウンドキュー内で `loadEventsFromFile()` してから差分適用する（未ロード時の差分を取りこぼさないよう、`upsert` / `delete` オペレーションをキューへ積むか、ロード後に適用すること）。
  - **デバウンス＋単一書き込み直列キュー**: バックグラウンド書き出しは 1000ms 程度のデバウンスでまとめ、同時に 1 つの書き込みしか走らない直列ロック（`isFlushing` + `needsAnotherFlush` フラグ等）で実行する。
  - **コンパクト JSON 化**: `JSON.stringify(cachedFileEvents, null, 2)` のインデント出力をやめ、`JSON.stringify(cachedFileEvents)` として CPU 負荷・ファイルサイズ・NAS I/O を削減する（既存 JSON 読み込みは完全互換）。
  - **原子的書き込み（Atomic Write）**: `events.json.tmp` へ `fs.promises.writeFile` したあと `fs.promises.rename(tmpPath, eventsFilePath)` で差し替えることで、書き出し途中の強制再起動等による JSON 破損を防止する。

### ③ `dbo.Events.description` カラム容量の確認（重要）
- フロントエンドはメールからの予定登録で最大 10,000 文字超（JSON ラップ込みで最大約 15,000〜20,000 文字）を `description` に送信します。
- 本番 SQL Server の `dbo.Events.description` が `NVARCHAR(MAX)` になっているか確認してください。
  - もし `NVARCHAR(4000)` 等の固定長だった場合、長文メールからの予定登録が SQL エラー（文字列切り捨てエラー）になり、毎回ファイルフォールバックへ落ちて遅延・DB未保存の原因になります。
  - 確認用クエリ:
    ```sql
    SELECT c.name, t.name AS data_type, c.max_length
    FROM sys.columns c
    JOIN sys.types t ON c.user_type_id = t.user_type_id
    WHERE c.object_id = OBJECT_ID('dbo.Events') AND c.name IN ('description', 'attachments', 'recurrence', 'recurrenceExceptions');
    ```
  - `max_length` が `-1`（`NVARCHAR(MAX)`）以外であれば、`ALTER TABLE dbo.Events ALTER COLUMN description NVARCHAR(MAX) NULL;` で拡張してください。

---

## 3. API 契約・維持すべき既存仕様（変更禁止）

| 項目 | 仕様 |
| :--- | :--- |
| ルーティング耐障害性 | `router.post(['/events', '/events/', '/api/events', '/api/events/'], ...)` 等、複数パス配列定義を維持 |
| `POST /api/events` レスポンス | ステータス `201`、`{ id, message: '予定登録完了', event: newFileEvent }` を維持 |
| `PUT /api/events/:id` レスポンス | ステータス `200`、`{ message: '予定更新完了', event: updatedFileEvent }` を維持 |
| `DELETE /api/events/:id` / `POST /api/events/:id/delete` レスポンス | ステータス `200`、`{ message: '予定削除完了', id, success: true }` を維持 |
| タイムゾーン（JST） | `parseEventDate()` の `+09:00`（JST）解釈ロジックをそのまま維持 |
| スキーマ検証・フォールバック | `ensureEventsColumns(pool)`（起動後1回のみ実行）および SQL 障害時の `events.json` 読み書きフォールバックは一切削除しない |
| `GET /api/events` | 既存の期間フィルタ（デフォルト過去180日＋繰り返し予定＋現場予定）および SQL 優先・ファイルフォールバック動作を維持 |
| 点検スケジューラー関連ルート | `routes/events.js` 内の後半（`inspection_drafts` 等）は一切変更・省略しない |

---

## 4. 実装イメージ（`events.json` バックグラウンド同期キュー）

```js
// 差分キュー＋直列デバウンス書き出し（例）
let pendingFileOps = []; // { type: 'upsert', event } | { type: 'delete', id }
let fileFlushTimer = null;
let isFlushingEventsFile = false;
let needsFollowUpFlush = false;

async function applyPendingOpsAndFlushToDisk() {
  if (isFlushingEventsFile) {
    needsFollowUpFlush = true;
    return;
  }
  isFlushingEventsFile = true;
  try {
    const ops = pendingFileOps;
    pendingFileOps = [];
    if (ops.length === 0 && cachedFileEvents === null) return;

    const current = [...(await loadEventsFromFile())];
    for (const op of ops) {
      if (op.type === 'upsert') {
        const idx = current.findIndex(e => String(e.id) === String(op.event.id));
        if (idx >= 0) current[idx] = { ...current[idx], ...op.event };
        else current.push(op.event);
      } else if (op.type === 'delete') {
        const idx = current.findIndex(e => String(e.id) === String(op.id));
        if (idx >= 0) current.splice(idx, 1);
      }
    }

    cachedFileEvents = current;
    const tmpPath = `${eventsFilePath}.tmp`;
    await fs.promises.writeFile(tmpPath, JSON.stringify(cachedFileEvents), 'utf8');
    await fs.promises.rename(tmpPath, eventsFilePath);
  } catch (e) {
    console.error('[routes/events] Background events.json flush failed:', e);
  } finally {
    isFlushingEventsFile = false;
    if (needsFollowUpFlush || pendingFileOps.length > 0) {
      needsFollowUpFlush = false;
      scheduleEventsFileFlush(200);
    }
  }
}

function scheduleEventsFileFlush(delayMs = 1000) {
  if (fileFlushTimer) clearTimeout(fileFlushTimer);
  fileFlushTimer = setTimeout(() => {
    fileFlushTimer = null;
    void applyPendingOpsAndFlushToDisk();
  }, delayMs);
}

function enqueueEventFileOp(op, immediate = false) {
  pendingFileOps.push(op);
  if (immediate) {
    if (fileFlushTimer) {
      clearTimeout(fileFlushTimer);
      fileFlushTimer = null;
    }
    return applyPendingOpsAndFlushToDisk();
  }
  scheduleEventsFileFlush(1000);
  return Promise.resolve();
}
```

- **SQL 成功時**: `void enqueueEventFileOp({ type: 'upsert', event: newFileEvent }, false)` を呼んですぐ `res.status(201).json(...)`。
- **SQL 失敗時（フォールバック）**: `await enqueueEventFileOp({ type: 'upsert', event: newFileEvent }, true)` でディスク永続化完了を確認してから `res.status(201).json(...)`。

---

## 5. 検証チェックリスト（Antigravity 実施項目）

1. `dbo.Events.description` が `NVARCHAR(MAX)` であることを確認（異なる場合は拡張）。
2. `POST /api/events` に通常予定および長文（10,000文字）`description` を送信し、レスポンス時間が 1 秒未満かつ `201` で `id` が返ること。
3. 登録直後に SQL Server (`dbo.Events`) へレコードが保存されており、約 1〜2 秒後に `events.json` バックアップファイルにも正常反映され JSON パースエラーがないこと。
4. `PUT /api/events/:id` および `DELETE /api/events/:id` も同様に高速応答し、SQL と `events.json` の双方へ反映されること。
5. テスト用ダミー予定をクリーンアップし、既存データに影響がないことを確認すること。

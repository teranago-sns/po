# Antigravity 向けバックエンド追加改修指示書：個人メール「さらに読み込む（過去80件）」対応

- **作成日時**: 2026-12-09 15:28 (JST)
- **対応フロントエンドバージョン**: `v2026.12.09 #5 (JST)`
- **対象エンドポイント**: `POST /api/personal-mail/me/sync-headers`（`routes/personalMail.js`）

---

## 背景・目的
- 現在の `POST /api/personal-mail/me/sync-headers` は「新着を確認」用途として最新の `limit`（80件）範囲を確認する動作になっており、端末へ保存済みの最古メールより過去のメール（81件目以降）を取得できない。
- 「新着を確認」ボタンの既存仕様はそのまま維持しつつ、一覧最下部に追加した **「さらに読み込む（次の80件）」ボタン** から過去のメールを80件ずつ遡って取得できるよう、リクエストパラメータ `mode` と `beforeUidl` に対応してください。

---

## 改修仕様（`POST /api/personal-mail/me/sync-headers`）

### 1. リクエストボディ拡張
```json
{
  "knownUidls": ["uidl_871", "uidl_870", "..."],
  "limit": 80,
  "mode": "new",
  "beforeUidl": "uidl_792"
}
```
- `mode`: `'new'`（省略時の既定値）または `'older'`
- `beforeUidl`: 任意文字列（`mode === 'older'` 時にクライアント側で保持している最古メールの UIDL）
- `limit`: 既定 `80`、上限 `150`（従来通り）

### 2. 抽出ロジック（POP3 / IMAP 共通・**`DELE` 絶対禁止を維持**）
サーバー上の全メール一覧を「新しい順（POP3 は `msgNum` 降順、IMAP は UID 降順）」に並べた配列を `descList` とする。

1. **`mode === 'new'`（または未指定）の場合 — 現状仕様を維持**:
   - 現行通り、最新の `limit` 件（または既知 UIDL に到達するまで）から `knownUidls` を除外した新着メールのみヘッダー取得する。
2. **`mode === 'older'` の場合 — 過去メールの追加読込**:
   - `knownSet = new Set(knownUidls)` を作成。
   - `beforeUidl` が指定されており、`descList` 内に該当位置 `idx` が見つかった場合：
     - `descList.slice(idx + 1)`（つまり **`beforeUidl` より確実に古いメール群**）を対象候補とする。
   - `beforeUidl` が未指定、または PC の POP3 等で既にサーバーから削除されていて `descList` に見つからない場合：
     - `descList` 全体を対象候補とする。
   - 対象候補から `!knownSet.has(item.uidl)` のものだけを新しい順に最大 `limit`（80）件抽出し、従来通り `TOP <msgNum> 0`（非対応時のみ `RETR` してヘッダー抽出・本文破棄）でヘッダーを取得して返却する。

### 3. レスポンス形式（従来と完全互換）
```json
{
  "headers": [ ... ],
  "activeServerUidls": [ ...全件のUIDL... ],
  "serverTotalCount": 871,
  "syncedAt": "2026-12-09T15:28:00+09:00",
  "protocol": "pop3"
}
```
- `headers` の各要素フォーマットは現行のまま変更しないこと（フロント側は文字列・配列どちらのアドレス形式にも対応済み）。
- 既存のセキュリティ要件（`req.authUser.id` 固定、メール無保存、`DELE` 絶対禁止、同時実行ロック、タイムアウト）はすべて維持すること。

---

## 検証チェックリスト
- [ ] `mode: 'new'`（または省略）で「新着を確認」を押した際、従来通り新着のみ確認され過去メールが勝手に増えないこと
- [ ] `mode: 'older'` + `beforeUidl` で「さらに読み込む」を押した際、81〜160件目、161〜240件目…と重複なく次の80件が順に返却されること
- [ ] 全件読み込み後、`mode: 'older'` を呼ぶと `headers: []` が安全に返却されること
- [ ] POP3 `DELE` コマンドが一切発行されていないこと

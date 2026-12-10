# Antigravity 向けバックエンド改修指示書：個人メール本文 MIME 解析強化（添付落ち本文・転送メール・会議招待・HTML本文対応）

- **作成日時**: 2026-12-10 08:50 (JST)
- **対応フロントエンドバージョン**: `v2026.12.10 #1 (JST)`
- **対象ファイル**: `routes/personalMail.js`

---

## 1. 背景・発生している現象
Outlook 等から転送（`FW:`）されたメールや会議招待・特定形式の HTML メールを開いた際、`textBody` と `htmlBody` が空になり、本文パート全体が名前なしの **`attachment_1`** として `attachments` 配列へ分類されてしまう現象が発生しています。
この状態だとメール本文が読めず、TERAPO の「タスク化」「予定に追加」「返信引用」にも本文が入らないため、`routes/personalMail.js` の MIME パース処理を共通ヘルパー化して強化してください。

---

## 2. 改修要件（`POST /api/personal-mail/me/message` および `/attachment` 共通）

`simpleParser(rawBuffer)` の結果をそのまま返すのではなく、共通の **`parsePersonalMailMime(rawBuffer, depth = 0)`** ヘルパーを経由させて、以下 ①〜⑤ を処理してください。

### ① `message/rfc822`（メール添付形式の転送 `FW:`）の再帰展開
- `attachments` 内に `contentType === 'message/rfc822'`（または拡張子 `.eml`）が含まれる場合、**最大再帰深度 `depth < 3`**（入れ子攻撃・無限再帰防止）で `parsePersonalMailMime(att.content, depth + 1)` を再帰実行する。
- 展開した元メールのヘッダー（差出人・日時・件名・宛先）と `textBody` / `htmlBody` を、親メールの本文の後ろへ区切り付きで結合する（例：`--- 転送されたメッセージ ---`）。
- 展開した元メール内の実添付ファイルも親の `attachments` 配列へ引き継ぐ（元の `message/rfc822` パート自体は、本文展開に成功した場合 `attachments` から除外する）。

### ② 添付パートへ落ちた `text/html` / `text/plain` の本文昇格
- 親の `textBody` / `htmlBody` が空（または空白のみ）の場合で、`attachments` 内に `contentType` が `text/html` または `text/plain` のパート（特にファイル名が空 / `attachment_1` 扱い、あるいは `contentDisposition` が不明・inline 等）があるとき：
  - パートの `Buffer` を文字コード考慮でデコードする（パートの `charset` パラメータ優先、未指定時は UTF-8 妥当性チェック → `ISO-2022-JP` / `Shift_JIS` 判定で `iconv-lite` 等を用いて文字化けなくデコード）。
  - `text/html` なら `htmlBody` へ、`text/plain` なら `textBody` へ昇格させ、該当パートは通常 `attachments` 配列から除外する。

### ③ `text/calendar`（会議招待 `.ics` / `VCALENDAR`）の本文展開
- `textBody` と `htmlBody` の両方が空で、`attachments`（または MIME パート）に `text/calendar` / `application/ics` が含まれる場合：
  - RFC 5545 の行折り返し（CRLF + 空白/タブ）を展開した上で、`SUMMARY`・`DTSTART`・`DTEND`・`LOCATION`・`DESCRIPTION`（`\n` や `\,` をアンエスケープ）を抽出し、読みやすいプレーンテキストとして `textBody` へ整形出力する（Zoom / Teams の接続 URL 等がそのまま本文に現れ、予定登録・タスク化に引き継げるようにする）。
  - `.ics` パート自体はダウンロード用に添付へ残してもよい（ファイル名が無い場合は `invite.ics` 等の分かりやすい名前を付与）。

### ④ `htmlBody` のみ存在して `textBody` が空の場合の自動補完
- 上記 ①〜③ の結果、`htmlBody` が存在し `textBody` が空の場合は、サーバー側でも `<script>` / `<style>` を除去した上でタグ除去・主要 HTML エンティティ（`&nbsp;`, `&amp;`, `&lt;`, `&gt;`, `&quot;`）をデコードし、`textBody` へ補完して返却する。
- インライン CID 画像（`cid:...`、小容量 PNG/JPEG/GIF/WEBP のみ、SVG 不可）の `data:image/...;base64,...` 埋め込み処理は従来通り維持すること。

### ⑤ `POST /api/personal-mail/me/attachment` とのインデックス完全一致
- `POST /api/personal-mail/me/attachment` でも必ず同じ `parsePersonalMailMime(rawBuffer)` を使用して最終的な `attachments` 配列を構築し、`message` で返した `attachmentIndex` と 100% 一致する添付バイナリを返却すること（本文へ昇格して除外されたパートによるインデックスズレを防止）。

---

## 3. 併せて改善：`POST /api/personal-mail/me/sync-headers` の `hasAttachments` 判定
- ヘッダー取得（`TOP <msgNum> 0`）時点の `Content-Type` による `hasAttachments` 推定において：
  - `multipart/alternative` や `multipart/related` のみ（純粋な HTML メール・本文内埋め込み画像のみ）の場合は **`hasAttachments: false`** とする。
  - `multipart/mixed` 等、実添付ファイルが想定される場合のみ `hasAttachments: true` とする（これにより本文を開く前に純粋な HTML メールへ 📎 が付く誤判定を防止）。

---

## 4. 検証チェックリスト
- [ ] `FW:` 転送メール（`message/rfc822` 内包）を開いた際、`textBody` / `htmlBody` に転送元本文が展開され、タスク化・予定に追加にも本文が入ること
- [ ] `text/html` / `text/plain` が添付パートに落ちていたメールが、名前なし `attachment_1` ではなく本文として正常表示されること
- [ ] 会議招待（`text/calendar`）のみのメールでも、日時・場所・接続URL・説明文が本文に表示されること
- [ ] `htmlBody` のみのメールでも `textBody` が空にならずプレーンテキストが返ること
- [ ] 再帰展開・本文昇格後のメールで、残った実添付ファイル（PDF/Excel等）の「表示」「ダウンロード」が正しい `attachmentIndex` で取得できること
- [ ] 再帰深度上限（3階層）を超えた悪意ある入れ子メールでもハング・クラッシュしないこと
- [ ] 従来通り、NAS DB・ディスクへ本文・添付が一切保存されないこと

/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.10.3',
  date: '2026-12-10',
  releaseNumber: 3,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.10 #3 (JST)',
  description: 'メール等からのカレンダー予定追加時に全件再取得を待たず即時完了させるよう高速化（裏側で非同期同期）'
} as const;

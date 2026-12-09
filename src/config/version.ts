/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.09.3',
  date: '2026-12-09',
  releaseNumber: 3,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.09 #3 (JST)',
  description: '個人メール閲覧機能（POP3読み取り専用・端末IndexedDB保存・管理画面でのサーバー/メンバー一括割り当て・タスク化/予定登録連携）を追加'
} as const;

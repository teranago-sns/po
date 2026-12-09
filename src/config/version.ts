/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.09.8',
  date: '2026-12-09',
  releaseNumber: 8,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.09 #8 (JST)',
  description: '個人メールの既読・スター・除外フラグ（本文・件名を含まないUIDL単位の状態のみ）をサーバー経由で端末間同期するパターンAに対応'
} as const;

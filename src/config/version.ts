/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.01.6',
  date: '2026-12-01',
  releaseNumber: 6,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.01 #6 (JST)',
  description: '現場詳細情報（青系）と起動センサー・CRM連携（緑系）の系統別カラー分けと未保存変更（橙系）の強調表示を追加'
} as const;

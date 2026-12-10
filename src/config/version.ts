/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.10.6',
  date: '2026-12-10',
  releaseNumber: 6,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.10 #6 (JST)',
  description: 'スリム予定取得時の参加者・作成者・閲覧許可ユーザー（viewers）の最新ユーザー情報・アバター補完を完全対応'
} as const;

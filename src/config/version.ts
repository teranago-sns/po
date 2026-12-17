/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.17.3',
  date: '2026-12-17',
  releaseNumber: 3,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.17 #3 (JST)',
  description: 'タブレット（Android Chrome / iPadOS）でのログイン・パスワード変更時にアカウント保存のユーザーIDが空白になる不具合を修正（標準フォーム属性付与・Credential Management API連携・初回強制変更モーダルへのID欄追加）'
} as const;

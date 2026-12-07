/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.07.3',
  date: '2026-12-07',
  releaseNumber: 3,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.07 #3 (JST)',
  description: '引用返信メッセージのチャット一覧・通知センター・Web Push・全体検索・マイページ表示を「↩ 返信本文」形式へ統一整形'
} as const;

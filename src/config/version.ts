/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.15.3',
  date: '2026-12-15',
  releaseNumber: 3,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.15 #3 (JST)',
  description: '点検予定の確定済み更新時（作業No差し替え・日付/時間/担当者変更）に生PUTがdescription(JSON)を空上書きして参加メンバー・メモが消失しカレンダーで迷子になる不具合を修正し、迷子予定の自動検知・一括修復機能を追加'
} as const;

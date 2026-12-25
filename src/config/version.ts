/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.25.2',
  date: '2026-12-25',
  releaseNumber: 2,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.25 #2 (JST)',
  description: 'PCデスクトップ通知（Web Push）の自動消去対応（通常通知はOS標準時間で自動で通知センターへ引っ込み、安否確認の緊急通知のみ手動で閉じるまで表示を維持）'
} as const;

/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.01.4',
  date: '2026-12-01',
  releaseNumber: 4,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.01 #4 (JST)',
  description: '現場詳細情報の「主担当施工者」を「入力担当者」扱いに変更し、施工担当一覧を廃止'
} as const;

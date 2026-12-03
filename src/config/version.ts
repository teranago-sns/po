/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.03.2',
  date: '2026-12-03',
  releaseNumber: 2,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.03 #2 (JST)',
  description: '現場管理の1現場・複数現場コード対応（代表コード＋追加コード一覧管理、複数コード横断の在庫自動同期・建具別付属部品分離、帳票・Excel/CSVの代表1件目出力）'
} as const;

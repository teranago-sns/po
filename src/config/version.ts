/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.03.1',
  date: '2026-12-03',
  releaseNumber: 1,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.03 #1 (JST)',
  description: 'PDFプレビューをpdfjs-distによるCanvas直接描画方式へ刷新し全4箇所（ファイルプレビュー・文書管理・ファイル管理・資格管理）を統一（WEB越し・モバイル・PWA環境での表示対応）'
} as const;

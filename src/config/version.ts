/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.17.1',
  date: '2026-12-17',
  releaseNumber: 1,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.17 #1 (JST)',
  description: 'タブレット版Chrome（Android/iPad）でPDFが表示されない不具合を修正（pdfjs-distのレガシー互換ビルド＆Worker切替、絶対URL解決、タッチ端末向けCanvasメモリ制限・低負荷自動再試行、エラーバウンダリ追加）'
} as const;

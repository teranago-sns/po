/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.10.4',
  date: '2026-12-10',
  releaseNumber: 4,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.10 #4 (JST)',
  description: 'カレンダー予定のIndexedDBローカルキャッシュ即時表示、起動時の優先度別ステージ取得、ポーリング間隔最適化および無変更時の再計算スキップによる表示高速化'
} as const;

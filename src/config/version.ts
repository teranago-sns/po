/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.01.7',
  date: '2026-12-01',
  releaseNumber: 7,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.01 #7 (JST)',
  description: '資格管理タブ（初期値OFF・主要メニュー一括ON/OFF対象・資格管理者権限・画面内期限アラート・専用非公開ストレージ配信対応）のフロントエンドおよびAntigravity向けバックエンド構築指示書を追加'
} as const;

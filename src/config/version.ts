/**
 * アプリケーションバージョン管理定数 (日本時間 JST / UTC+9 基準)
 * 機能追加・修正によるバージョンアップ時は、必ず日本標準時 (JST) の日付を基準に
 * その日の何番目のバージョンかを示すデイリー番号 (#1, #2, ...) を更新してください。
 */
export const APP_VERSION = {
  version: '2026.12.09.9',
  date: '2026-12-09',
  releaseNumber: 9,
  timeZone: 'Asia/Tokyo (JST)',
  display: 'v2026.12.09 #9 (JST)',
  description: '個人メール送信機能（新規作成・返信・全員返信・転送・添付合計10MB・自分宛て自動BCC初期ON・ローカル送信済み/下書き・署名設定・管理画面SMTP対応）を追加'
} as const;

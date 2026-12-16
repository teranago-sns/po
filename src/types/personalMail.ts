/**
 * 個人メール閲覧機能（Phase 1: 受信・閲覧・ローカルIndexedDB保存）型定義
 * すべてのメール本文・ヘッダー・添付ファイルはサーバーDB/ディスクへ一切保存せず、
 * 端末ブラウザの IndexedDB のみにユーザー単位で保存する設計。
 */

export type MailReceiveProtocol = 'pop3' | 'imap';

export interface MailServerProfile {
  id: string;
  name: string;
  protocol: MailReceiveProtocol;
  receiveHost: string;
  receivePort: number;
  receiveSecure: boolean; // true: SSL/TLS (POP3S 995 / IMAPS 993), false: STARTTLS/平文
  /** 将来の送信機能拡張（Phase 2）に向けたSMTP設定（任意） */
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  /** POP3サーバーからの削除はシステム仕様上常に禁止（読み取り専用） */
  readOnly: true;
  isDefault?: boolean;
  isActive: boolean;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MailServerProfileDraft {
  name: string;
  protocol: MailReceiveProtocol;
  receiveHost: string;
  receivePort: number;
  receiveSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  isDefault: boolean;
  isActive: boolean;
  notes: string;
}

export interface AdminMemberMailAccount {
  id: string;
  userId: string;
  serverId: string;
  serverName?: string;
  protocol?: MailReceiveProtocol;
  mailUser: string;
  displayEmail?: string;
  hasPassword: boolean;
  passwordUpdatedAt?: string | null;
  isEnabled: boolean;
  lastTestedAt?: string | null;
  lastTestStatus?: 'success' | 'error' | null;
  lastTestMessage?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PersonalMailMyAccount {
  accountId: string;
  serverId: string;
  serverName: string;
  protocol: MailReceiveProtocol;
  mailUser: string;
  displayEmail: string;
  isEnabled: boolean;
  /** サーバー設定にSMTP送信先が登録されているか（未返却時は未判定扱い） */
  smtpConfigured?: boolean;
  smtpHost?: string;
  smtpPort?: number;
}

export interface PersonalMailStatusResponse {
  assigned: boolean;
  isEnabled: boolean;
  account?: PersonalMailMyAccount | null;
  backendAvailable?: boolean;
}

export interface MailAddressItem {
  name?: string;
  address: string;
}

export interface MailAttachmentMeta {
  index: number;
  filename: string;
  contentType: string;
  size: number;
  contentId?: string;
  isInline?: boolean;
}

export type MailAddressInput = MailAddressItem[] | string | null | undefined;

/** サーバー中継API（sync-headers）から返却されるヘッダー情報 */
export interface PersonalMailHeaderPayload {
  uidl: string;
  messageId?: string;
  subject: string;
  from?: MailAddressInput;
  fromText?: string;
  to?: MailAddressInput;
  toText?: string;
  cc?: MailAddressInput;
  ccText?: string;
  date: string; // ISO 8601 (JST +09:00 推奨)
  size?: number;
  hasAttachments?: boolean;
}

/** サーバー中継API（message）から返却される本文情報 */
export interface PersonalMailBodyPayload {
  uidl: string;
  messageId?: string;
  subject: string;
  from?: MailAddressInput;
  fromText?: string;
  to?: MailAddressInput;
  toText?: string;
  cc?: MailAddressInput;
  ccText?: string;
  replyTo?: MailAddressInput;
  date: string;
  textBody: string;
  htmlBody?: string;
  attachments: MailAttachmentMeta[];
}

/** ブラウザ IndexedDB に保存されるローカルメールレコード */
export interface LocalPersonalMailRecord {
  /** IndexedDB主キー: `${userId}::${accountId}::${uidl}` */
  key: string;
  userId: string;
  accountId: string;
  uidl: string;
  messageId?: string;
  subject: string;
  from: MailAddressItem[];
  fromText: string;
  to: MailAddressItem[];
  toText: string;
  cc?: MailAddressItem[];
  ccText?: string;
  replyTo?: MailAddressItem[];
  date: string;
  timestamp: number;
  size?: number;
  hasAttachments: boolean;
  /** 本文取得済みフラグ */
  bodyFetched: boolean;
  textBody?: string;
  htmlBody?: string;
  attachments?: MailAttachmentMeta[];
  /** ローカル既読状態（この端末のみ） */
  isRead: boolean;
  /** ローカルスター（重要マーク） */
  isStarred: boolean;
  /** ローカル一覧からの非表示（サーバーからは一切削除しない） */
  isHiddenLocally: boolean;
  /** サーバー上に既に存在しない（PCのPOP3等で削除済み）フラグ */
  missingOnServer: boolean;
  syncedAt: string;
  bodyFetchedAt?: string;
}

export interface PersonalMailFlagItem {
  uidl: string;
  isRead: boolean;
  isStarred: boolean;
  isExcluded: boolean;
  updatedAt?: string;
}

export interface LocalPersonalMailMeta {
  /** `${userId}::${accountId}` */
  key: string;
  userId: string;
  accountId: string;
  lastSyncedAt?: string;
  lastServerTotalCount?: number;
  unloadedServerCount?: number;
}

/** 送信済みメールに記録する添付ファイルメタ情報（実体バイナリはローカルへ溜めない） */
export interface LocalSentMailAttachmentMeta {
  filename: string;
  contentType: string;
  size: number;
}

/** ブラウザ IndexedDB に保存されるローカル送信済みメール */
export interface LocalSentMailRecord {
  /** `${userId}::${accountId}::${id}` */
  key: string;
  id: string;
  userId: string;
  accountId: string;
  /** SMTP サーバーから返却された Message-ID（自動BCC受信時の重複排除に使用） */
  messageId?: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  autoBccSelf: boolean;
  subject: string;
  textBody: string;
  attachments: LocalSentMailAttachmentMeta[];
  inReplyTo?: string;
  references?: string;
  sentAt: string;
  timestamp: number;
}

export type MailComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

/** ブラウザ IndexedDB に保存されるローカル下書き */
export interface LocalMailDraftRecord {
  /** `${userId}::${accountId}::${id}` */
  key: string;
  id: string;
  userId: string;
  accountId: string;
  mode: MailComposeMode;
  to: string;
  cc: string;
  bcc: string;
  autoBccSelf: boolean;
  subject: string;
  textBody: string;
  inReplyTo?: string;
  references?: string;
  updatedAt: string;
  timestamp: number;
}

/** 作成モーダル起動時の初期値 */
export interface MailComposeSeed {
  draftId?: string;
  mode: MailComposeMode;
  to?: string;
  cc?: string;
  bcc?: string;
  autoBccSelf?: boolean;
  subject?: string;
  textBody?: string;
  inReplyTo?: string;
  references?: string;
}

/** 個人メールの送信設定（署名・自動BCC既定値） */
export interface PersonalMailSendPreferences {
  signature: string;
  autoBccSelfDefault: boolean;
}

/** 定期チェック間隔（0: OFF[初期値] / 5: 5分ごと） */
export type PersonalMailAutoCheckInterval = 0 | 5;

/** 個人メールの定期チェック・通知設定（端末ローカル保存） */
export interface PersonalMailAutoCheckPreferences {
  intervalMinutes: PersonalMailAutoCheckInterval;
  /** 新着メール到着時に画面右下へトースト通知を表示するか（初期値 false: OFF） */
  showToastOnNewMail: boolean;
  /** 自動重要ルールに一致した新着メール（★）のみ Web Push 通知を送るか（初期値 false: OFF・定期チェック連動） */
  pushOnImportantMail: boolean;
}

/** 除外メール手動クリーンアップの対象モード */
export type ExcludedMailCleanupMode =
  | 'older_than_30d'
  | 'older_than_7d'
  | 'missing_on_server'
  | 'all';

/** 除外メール自動クリーンアップの保持日数（0: OFF[手動のみ] / 7 / 30 / 90日） */
export type ExcludedMailAutoCleanupDays = 0 | 7 | 30 | 90;

/** 除外メールの自動クリーンアップ設定（端末ローカル保存） */
export interface PersonalMailExcludedCleanupPreferences {
  autoCleanupDays: ExcludedMailAutoCleanupDays;
}

/** 自動除外ルールの適用スコープ（全社 / 拠点 / 個人） */
export type MailExcludeRuleScope = 'global' | 'office' | 'user';

/** 複数条件の評価方法（all: すべて満たす[AND] / any: いずれか満たす[OR]） */
export type MailExcludeRuleMatchMode = 'all' | 'any';

/** 自動除外ルールのヘッダー判定条件 */
export interface MailExcludeRuleConditions {
  /** 差出人アドレス（部分一致または完全一致、カンマ/改行区切りで複数指定可） */
  fromAddress?: string;
  /** 差出人ドメイン（例: example.com / @example.com、カンマ/改行区切りで複数指定可） */
  fromDomain?: string;
  /** 件名キーワード（含む、カンマ/改行区切りで複数指定可） */
  subjectContains?: string;
  /** 宛先(To / CC)アドレス・キーワード（含む、カンマ/改行区切りで複数指定可） */
  toOrCcContains?: string;
}

/** 自動除外ルール（全社・拠点・個人共通モデル） */
export interface PersonalMailExcludeRule {
  id: string;
  scope: MailExcludeRuleScope;
  /** scope === 'office' 時のマスター拠点ID */
  officeId?: string | null;
  /** 補助用拠点コード */
  officeCode?: string | null;
  /** 表示・後方互換用の拠点名 */
  officeName?: string | null;
  /** scope === 'user' 時の所有ユーザーID */
  ownerUserId?: string | null;
  /** ルール表示名 */
  name: string;
  conditions: MailExcludeRuleConditions;
  matchMode: MailExcludeRuleMatchMode;
  isEnabled: boolean;
  createdByUserId?: string;
  createdByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** 自動除外ルール作成・編集用ドラフト */
export interface PersonalMailExcludeRuleDraft {
  scope?: MailExcludeRuleScope;
  officeId?: string;
  officeCode?: string;
  officeName?: string;
  name: string;
  conditions: MailExcludeRuleConditions;
  matchMode: MailExcludeRuleMatchMode;
  isEnabled: boolean;
}

/** 個人メール画面向け自動除外ルール一括取得レスポンス */
export interface PersonalMailMyExcludeRulesResponse {
  personalRules: PersonalMailExcludeRule[];
  orgRules: PersonalMailExcludeRule[];
  disabledOrgRuleIds: string[];
  syncedAt?: string;
  /** バックエンド未反映(404)時に端末ローカルフォールバック中か */
  isLocalFallback?: boolean;
}

/** 個人用の自動重要メールルール（自動除外より優先して★を付与） */
export interface PersonalMailImportantRule {
  id: string;
  name: string;
  conditions: MailExcludeRuleConditions;
  matchMode: MailExcludeRuleMatchMode;
  isEnabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** 個人用自動重要メールルールの作成・編集ドラフト */
export interface PersonalMailImportantRuleDraft {
  name: string;
  conditions: MailExcludeRuleConditions;
  matchMode: MailExcludeRuleMatchMode;
  isEnabled: boolean;
}




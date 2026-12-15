/**
 * 個人メール 自動重要ルール（★自動付与・個人専用）評価・保存・Web Push重複防止ユーティリティ
 *
 * 設計ポリシー:
 * - ルール定義は個人専用とし、User.preferences.personalMailImportantRules（全端末同期）と
 *   localStorage キャッシュの二重保持でバックエンド追加改修なしに安全動作する。
 * - 評価順序は「自動重要ルール ＞ 自動除外ルール」とし、重要ルールに一致した新着メールは
 *   自動除外されず受信箱に残り、スター（★）を付与してサーバーフラグ同期を行う。
 * - Web Push 通知は「定期チェック連動で新規到着した未読の重要メール」のみを対象とし、
 *   通知済み UIDL をローカル記録して同一メールへの重複送信を防ぐ。
 */

import {
  LocalPersonalMailRecord,
  MailExcludeRuleMatchMode,
  PersonalMailExcludeRule,
  PersonalMailHeaderPayload,
  PersonalMailImportantRule,
  PersonalMailImportantRuleDraft,
} from '../types/personalMail';
import { normalizeMailAddressList } from './personalMailDb';
import {
  matchesExcludeRule,
  sanitizeRuleConditions,
} from './personalMailExcludeRules';

const LOCAL_IMPORTANT_RULES_PREFIX = 'teranago_personal_mail_important_rules_v1_';
const PUSHED_IMPORTANT_UIDLS_PREFIX = 'teranago_personal_mail_important_pushed_v1_';
const MAX_PUSHED_UIDL_HISTORY = 300;

export function normalizeImportantRule(raw: any): PersonalMailImportantRule {
  return {
    id: String(raw?.id || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    name: String(raw?.name || '').trim() || '無題の重要ルール',
    conditions: sanitizeRuleConditions(raw?.conditions),
    matchMode: raw?.matchMode === 'any' ? 'any' : 'all',
    isEnabled: raw?.isEnabled !== false,
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : undefined,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

/** 単一の自動重要ルールが対象メールに一致するか判定（自動除外と共通のヘッダー判定エンジンを利用） */
export function matchesImportantRule(
  mail: Pick<
    LocalPersonalMailRecord | PersonalMailHeaderPayload,
    'subject' | 'from' | 'fromText' | 'to' | 'toText' | 'cc' | 'ccText'
  >,
  rule: PersonalMailImportantRule
): boolean {
  if (!rule || !rule.isEnabled) return false;
  const adapted: PersonalMailExcludeRule = {
    id: rule.id,
    scope: 'user',
    name: rule.name,
    conditions: rule.conditions,
    matchMode: rule.matchMode,
    isEnabled: rule.isEnabled,
  };
  return matchesExcludeRule(mail, adapted);
}

/** 有効な自動重要ルールのみ抽出 */
export function getEffectiveImportantRules(
  rules?: PersonalMailImportantRule[] | null
): PersonalMailImportantRule[] {
  if (!Array.isArray(rules)) return [];
  return rules.filter((r) => r && r.isEnabled);
}

/** メールがいずれかの有効な自動重要ルールに一致するか判定し、最初に一致したルールを返す */
export function findMatchingImportantRule(
  mail: Pick<
    LocalPersonalMailRecord | PersonalMailHeaderPayload,
    'subject' | 'from' | 'fromText' | 'to' | 'toText' | 'cc' | 'ccText'
  >,
  effectiveRules: PersonalMailImportantRule[]
): PersonalMailImportantRule | null {
  if (!effectiveRules || effectiveRules.length === 0) return null;
  for (const rule of effectiveRules) {
    if (matchesImportantRule(mail, rule)) {
      return rule;
    }
  }
  return null;
}

/** 選択中メールからワンクリック自動重要ルールの初期ドラフトを生成 */
export function buildImportantRuleDraftFromMail(
  mail: LocalPersonalMailRecord,
  preset: 'fromAddress' | 'fromDomain' | 'subject' = 'fromAddress'
): PersonalMailImportantRuleDraft {
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  const primaryAddr = fromList[0]?.address?.trim() || '';
  const atIdx = primaryAddr.lastIndexOf('@');
  const domain = atIdx >= 0 ? primaryAddr.slice(atIdx + 1) : '';
  const subject = (mail.subject || '').trim();

  if (preset === 'fromDomain' && domain) {
    return {
      name: `${domain} からのメールを重要にする`,
      conditions: { fromDomain: domain },
      matchMode: 'all',
      isEnabled: true,
    };
  }
  if (preset === 'subject' && subject) {
    const shortSubj = subject.slice(0, 40);
    return {
      name: `件名「${shortSubj}」を重要にする`,
      conditions: { subjectContains: shortSubj },
      matchMode: 'all',
      isEnabled: true,
    };
  }
  return {
    name: primaryAddr ? `${primaryAddr} を重要にする` : `${mail.fromText || '差出人'} を重要にする`,
    conditions: primaryAddr
      ? { fromAddress: primaryAddr }
      : { subjectContains: subject.slice(0, 40) },
    matchMode: 'all',
    isEnabled: true,
  };
}

/** メールの差出人表示名を抽出（Web Push・トースト向け） */
export function extractMailSenderDisplay(
  mail: Pick<PersonalMailHeaderPayload | LocalPersonalMailRecord, 'from' | 'fromText'>
): string {
  const list = normalizeMailAddressList(mail.from, mail.fromText);
  if (list.length > 0) {
    const first = list[0];
    if (first.name && first.name.trim()) return first.name.trim();
    if (first.address && first.address.trim()) return first.address.trim();
  }
  return String(mail.fromText || '').trim() || '差出人不明';
}

// ==========================================
// ローカルキャッシュ＆ User.preferences 同期
// ==========================================
export function loadLocalImportantRules(userId: string): PersonalMailImportantRule[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_IMPORTANT_RULES_PREFIX}${String(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeImportantRule) : [];
  } catch {
    return [];
  }
}

export function saveLocalImportantRules(
  userId: string,
  rules: PersonalMailImportantRule[],
  notify = true
): void {
  if (typeof window === 'undefined' || !userId) return;
  const normalized = (rules || []).map(normalizeImportantRule);
  try {
    window.localStorage.setItem(
      `${LOCAL_IMPORTANT_RULES_PREFIX}${String(userId)}`,
      JSON.stringify(normalized)
    );
    if (notify) {
      window.dispatchEvent(
        new CustomEvent('personal_mail_important_rules_updated', {
          detail: { userId: String(userId), rules: normalized },
        })
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

/**
 * User.preferences.personalMailImportantRules を正としつつ、未定義時はローカルキャッシュへフォールバック。
 * preferences に配列が存在する場合はローカルキャッシュも最新同期する。
 */
export function resolvePersonalImportantRules(
  userId: string,
  preferencesRules?: PersonalMailImportantRule[] | null
): PersonalMailImportantRule[] {
  if (Array.isArray(preferencesRules)) {
    const normalized = preferencesRules.map(normalizeImportantRule);
    saveLocalImportantRules(userId, normalized, false);
    return normalized;
  }
  return loadLocalImportantRules(userId);
}

export function createImportantRuleRecord(
  draft: PersonalMailImportantRuleDraft
): PersonalMailImportantRule {
  const nowIso = new Date().toISOString();
  const matchMode: MailExcludeRuleMatchMode = draft.matchMode === 'any' ? 'any' : 'all';
  return {
    id: `imp_rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: draft.name.trim() || '自動重要ルール',
    conditions: sanitizeRuleConditions(draft.conditions),
    matchMode,
    isEnabled: draft.isEnabled !== false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function updateImportantRuleRecord(
  existing: PersonalMailImportantRule,
  draft: PersonalMailImportantRuleDraft
): PersonalMailImportantRule {
  const matchMode: MailExcludeRuleMatchMode = draft.matchMode === 'any' ? 'any' : 'all';
  return {
    ...existing,
    name: draft.name.trim() || existing.name,
    conditions: sanitizeRuleConditions(draft.conditions),
    matchMode,
    isEnabled: Boolean(draft.isEnabled),
    updatedAt: new Date().toISOString(),
  };
}

// ==========================================
// 重要メール Web Push 重複送信防止（UIDL履歴管理）
// ==========================================
function getPushedUidlsKey(userId: string, accountId: string): string {
  return `${PUSHED_IMPORTANT_UIDLS_PREFIX}${String(userId)}_${String(accountId)}`;
}

function loadPushedImportantUidls(userId: string, accountId: string): string[] {
  if (typeof window === 'undefined' || !userId || !accountId) return [];
  try {
    const raw = window.localStorage.getItem(getPushedUidlsKey(userId, accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** まだ Web Push 送信していない重要メール UIDL のみに絞り込む */
export function filterUnpushedImportantItems<T extends { uidl: string }>(
  userId: string,
  accountId: string,
  items: T[]
): T[] {
  if (!items || items.length === 0) return [];
  const pushedSet = new Set(loadPushedImportantUidls(userId, accountId));
  return items.filter((item) => item.uidl && !pushedSet.has(String(item.uidl)));
}

/** Web Push 送信済み UIDL を記録（直近 300 件を保持） */
export function markImportantUidlsAsPushed(
  userId: string,
  accountId: string,
  uidls: string[]
): void {
  if (typeof window === 'undefined' || !userId || !accountId || uidls.length === 0) return;
  try {
    const existing = loadPushedImportantUidls(userId, accountId);
    const merged = Array.from(new Set([...uidls.map(String), ...existing])).slice(
      0,
      MAX_PUSHED_UIDL_HISTORY
    );
    window.localStorage.setItem(getPushedUidlsKey(userId, accountId), JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
}

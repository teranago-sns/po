/**
 * 個人メール自動除外ルール（全社・拠点・個人）評価・API同期・ローカルフォールバックユーティリティ
 *
 * 設計ポリシー:
 * - サーバー無保存ポリシーを厳守し、サーバーに保存するのは「ルール定義」と「個人側OFF設定」のみ。
 * - 組織ルール（全社・拠点）よりも個人側の設定を優先する（個人がOFFにした組織ルールは適用しない）。
 * - 自動除外時は未読状態（isRead）を変更せず、「除外」タブへ移動（isHiddenLocally = true / isExcluded = true）する。
 * - バックエンドAPI未反映（404等）でもクラッシュせず、個人ルール・上書き設定はローカルへ安全フォールバックする。
 */

import { API_BASE_URL } from '../config/api';
import {
  LocalPersonalMailRecord,
  MailExcludeRuleConditions,
  MailExcludeRuleMatchMode,
  PersonalMailExcludeRule,
  PersonalMailExcludeRuleDraft,
  PersonalMailHeaderPayload,
  PersonalMailMyExcludeRulesResponse,
} from '../types/personalMail';
import { normalizeMailAddressList } from './personalMailDb';

const LOCAL_PERSONAL_RULES_PREFIX = 'teranago_personal_mail_exclude_rules_v1_';
const LOCAL_ORG_OVERRIDES_PREFIX = 'teranago_personal_mail_exclude_overrides_v1_';

/** カンマ・読点・セミコロン・改行区切りの複数キーワードを配列へ正規化 */
export function splitRuleTokens(raw?: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(/[,、;\r\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** 条件オブジェクトを正規化（前後空白除去） */
export function sanitizeRuleConditions(
  raw?: Partial<MailExcludeRuleConditions> | null
): MailExcludeRuleConditions {
  return {
    fromAddress: typeof raw?.fromAddress === 'string' ? raw.fromAddress.trim() : '',
    fromDomain: typeof raw?.fromDomain === 'string' ? raw.fromDomain.trim() : '',
    subjectContains: typeof raw?.subjectContains === 'string' ? raw.subjectContains.trim() : '',
    toOrCcContains: typeof raw?.toOrCcContains === 'string' ? raw.toOrCcContains.trim() : '',
  };
}

/** 1つ以上の判定条件が入力されているかチェック */
export function hasAnyExcludeCondition(conditions?: MailExcludeRuleConditions | null): boolean {
  if (!conditions) return false;
  return (
    splitRuleTokens(conditions.fromAddress).length > 0 ||
    splitRuleTokens(conditions.fromDomain).length > 0 ||
    splitRuleTokens(conditions.subjectContains).length > 0 ||
    splitRuleTokens(conditions.toOrCcContains).length > 0
  );
}

/** ルール条件の人間向けサマリー文字列を生成 */
export function formatExcludeRuleConditionsSummary(rule: Pick<PersonalMailExcludeRule, 'conditions' | 'matchMode'>): string {
  const parts: string[] = [];
  if (rule.conditions?.fromAddress?.trim()) {
    parts.push(`差出人: ${rule.conditions.fromAddress.trim()}`);
  }
  if (rule.conditions?.fromDomain?.trim()) {
    parts.push(`ドメイン: ${rule.conditions.fromDomain.trim()}`);
  }
  if (rule.conditions?.subjectContains?.trim()) {
    parts.push(`件名: ${rule.conditions.subjectContains.trim()}`);
  }
  if (rule.conditions?.toOrCcContains?.trim()) {
    parts.push(`宛先/CC: ${rule.conditions.toOrCcContains.trim()}`);
  }
  if (parts.length === 0) return '条件未設定';
  const joiner = rule.matchMode === 'any' ? ' または ' : ' かつ ';
  return parts.join(joiner);
}

/** メール（ローカルレコードまたは同期ヘッダー）から判定用の正規化テキストを抽出 */
interface NormalizedMailTarget {
  fromAddresses: string[];
  fromDomains: string[];
  fromRawLower: string;
  subjectLower: string;
  toCcAddresses: string[];
  toCcRawLower: string;
}

function extractNormalizedMailTarget(
  mail: Pick<
    LocalPersonalMailRecord | PersonalMailHeaderPayload,
    'subject' | 'from' | 'fromText' | 'to' | 'toText' | 'cc' | 'ccText'
  >
): NormalizedMailTarget {
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  const toList = normalizeMailAddressList(mail.to, mail.toText);
  const ccList = normalizeMailAddressList(mail.cc, mail.ccText);

  const fromAddresses = fromList.map((a) => a.address.toLowerCase()).filter(Boolean);
  const fromDomains = fromAddresses
    .map((addr) => {
      const idx = addr.lastIndexOf('@');
      return idx >= 0 ? addr.slice(idx + 1) : '';
    })
    .filter(Boolean);

  const toCcAddresses = [...toList, ...ccList]
    .map((a) => a.address.toLowerCase())
    .filter(Boolean);

  const fromRawLower = [
    mail.fromText || '',
    typeof mail.from === 'string' ? mail.from : '',
    ...fromList.map((a) => `${a.name || ''} ${a.address}`),
  ]
    .join(' ')
    .toLowerCase();

  const toCcRawLower = [
    mail.toText || '',
    mail.ccText || '',
    typeof mail.to === 'string' ? mail.to : '',
    typeof mail.cc === 'string' ? mail.cc : '',
    ...toCcAddresses,
  ]
    .join(' ')
    .toLowerCase();

  return {
    fromAddresses,
    fromDomains,
    fromRawLower,
    subjectLower: String(mail.subject || '').toLowerCase(),
    toCcAddresses,
    toCcRawLower,
  };
}

/** 単一ルールが対象メールに一致するか判定 */
export function matchesExcludeRule(
  mail: Pick<
    LocalPersonalMailRecord | PersonalMailHeaderPayload,
    'subject' | 'from' | 'fromText' | 'to' | 'toText' | 'cc' | 'ccText'
  >,
  rule: PersonalMailExcludeRule
): boolean {
  if (!rule || !rule.isEnabled) return false;
  const cond = rule.conditions || {};

  const fromAddrTokens = splitRuleTokens(cond.fromAddress);
  const fromDomainTokens = splitRuleTokens(cond.fromDomain).map((d) => d.replace(/^@+/, ''));
  const subjectTokens = splitRuleTokens(cond.subjectContains);
  const toCcTokens = splitRuleTokens(cond.toOrCcContains);

  const checks: boolean[] = [];
  const target = extractNormalizedMailTarget(mail);

  if (fromAddrTokens.length > 0) {
    const hit = fromAddrTokens.some(
      (token) =>
        target.fromAddresses.some((addr) => addr === token || addr.includes(token)) ||
        target.fromRawLower.includes(token)
    );
    checks.push(hit);
  }

  if (fromDomainTokens.length > 0) {
    const hit = fromDomainTokens.some((domainToken) => {
      if (!domainToken) return false;
      return (
        target.fromDomains.some(
          (dom) => dom === domainToken || dom.endsWith(`.${domainToken}`)
        ) || target.fromRawLower.includes(`@${domainToken}`)
      );
    });
    checks.push(hit);
  }

  if (subjectTokens.length > 0) {
    const hit = subjectTokens.some((kw) => target.subjectLower.includes(kw));
    checks.push(hit);
  }

  if (toCcTokens.length > 0) {
    const hit = toCcTokens.some(
      (token) =>
        target.toCcAddresses.some((addr) => addr === token || addr.includes(token)) ||
        target.toCcRawLower.includes(token)
    );
    checks.push(hit);
  }

  if (checks.length === 0) return false;

  const mode: MailExcludeRuleMatchMode = rule.matchMode === 'any' ? 'any' : 'all';
  return mode === 'any' ? checks.some(Boolean) : checks.every(Boolean);
}

/**
 * 個人ルール＋組織ルール（個人OFF上書き除外済み）から現在有効なルール一覧を返す
 * 個人ルールを先頭に配置し、組織ルールで個人がOFFにしたものは確実に除外する（個人優先）
 */
export function getEffectiveExcludeRules(
  personalRules: PersonalMailExcludeRule[],
  orgRules: PersonalMailExcludeRule[],
  disabledOrgRuleIds: string[]
): PersonalMailExcludeRule[] {
  const disabledSet = new Set(disabledOrgRuleIds.map(String));
  const activePersonal = (personalRules || []).filter((r) => r && r.isEnabled);
  const activeOrg = (orgRules || []).filter(
    (r) => r && r.isEnabled && !disabledSet.has(String(r.id))
  );
  return [...activePersonal, ...activeOrg];
}

/** メールがいずれかの有効な自動除外ルールに一致するか判定し、最初に一致したルールを返す */
export function findMatchingExcludeRule(
  mail: Pick<
    LocalPersonalMailRecord | PersonalMailHeaderPayload,
    'subject' | 'from' | 'fromText' | 'to' | 'toText' | 'cc' | 'ccText'
  >,
  effectiveRules: PersonalMailExcludeRule[]
): PersonalMailExcludeRule | null {
  if (!effectiveRules || effectiveRules.length === 0) return null;
  for (const rule of effectiveRules) {
    if (matchesExcludeRule(mail, rule)) {
      return rule;
    }
  }
  return null;
}

/** 選択中メールからワンクリック自動除外ルールの初期ドラフトを生成 */
export function buildRuleDraftFromMail(
  mail: LocalPersonalMailRecord,
  preset: 'fromAddress' | 'fromDomain' | 'subject' = 'fromAddress'
): PersonalMailExcludeRuleDraft {
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  const primaryAddr = fromList[0]?.address?.trim() || '';
  const atIdx = primaryAddr.lastIndexOf('@');
  const domain = atIdx >= 0 ? primaryAddr.slice(atIdx + 1) : '';
  const subject = (mail.subject || '').trim();

  if (preset === 'fromDomain' && domain) {
    return {
      scope: 'user',
      name: `${domain} からのメールを除外`,
      conditions: { fromDomain: domain },
      matchMode: 'all',
      isEnabled: true,
    };
  }
  if (preset === 'subject' && subject) {
    const shortSubj = subject.slice(0, 40);
    return {
      scope: 'user',
      name: `件名「${shortSubj}」を除外`,
      conditions: { subjectContains: shortSubj },
      matchMode: 'all',
      isEnabled: true,
    };
  }
  return {
    scope: 'user',
    name: primaryAddr ? `${primaryAddr} を除外` : `${mail.fromText || '差出人'} を除外`,
    conditions: primaryAddr
      ? { fromAddress: primaryAddr }
      : { subjectContains: subject.slice(0, 40) },
    matchMode: 'all',
    isEnabled: true,
  };
}

// ==========================================
// ローカルフォールバック保存（バックエンド未反映時用）
// ==========================================
function loadLocalPersonalRules(userId: string): PersonalMailExcludeRule[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_PERSONAL_RULES_PREFIX}${String(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalPersonalRules(userId: string, rules: PersonalMailExcludeRule[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_PERSONAL_RULES_PREFIX}${String(userId)}`,
      JSON.stringify(rules)
    );
  } catch {
    // ignore storage quota errors
  }
}

function loadLocalDisabledOrgRuleIds(userId: string): string[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_ORG_OVERRIDES_PREFIX}${String(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function saveLocalDisabledOrgRuleIds(userId: string, ids: string[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_ORG_OVERRIDES_PREFIX}${String(userId)}`,
      JSON.stringify(Array.from(new Set(ids.map(String))))
    );
  } catch {
    // ignore
  }
}

function normalizeServerRule(raw: any): PersonalMailExcludeRule {
  return {
    id: String(raw?.id || ''),
    scope: raw?.scope === 'global' || raw?.scope === 'office' ? raw.scope : 'user',
    officeId: raw?.officeId ?? null,
    officeCode: raw?.officeCode ?? null,
    officeName: raw?.officeName ?? null,
    ownerUserId: raw?.ownerUserId ?? null,
    name: String(raw?.name || '').trim() || '無題の除外ルール',
    conditions: sanitizeRuleConditions(raw?.conditions),
    matchMode: raw?.matchMode === 'any' ? 'any' : 'all',
    isEnabled: raw?.isEnabled !== false,
    createdByUserId: raw?.createdByUserId,
    createdByName: raw?.createdByName,
    createdAt: raw?.createdAt,
    updatedAt: raw?.updatedAt,
  };
}

// ==========================================
// 個人向け API クライアント（/api/personal-mail/me/exclude-rules）
// ==========================================
export async function fetchMyMailExcludeRules(
  userId: string
): Promise<PersonalMailMyExcludeRulesResponse> {
  try {
    const res = await fetch(`${API_BASE_URL}/personal-mail/me/exclude-rules`, {
      headers: { Accept: 'application/json' },
    });
    if (res.status === 404) {
      return {
        personalRules: loadLocalPersonalRules(userId),
        orgRules: [],
        disabledOrgRuleIds: loadLocalDisabledOrgRuleIds(userId),
        isLocalFallback: true,
      };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json().catch(() => ({}));
    const personalRules = Array.isArray(data.personalRules)
      ? data.personalRules.map(normalizeServerRule)
      : [];
    const orgRules = Array.isArray(data.orgRules)
      ? data.orgRules.map(normalizeServerRule)
      : [];
    const disabledOrgRuleIds = Array.isArray(data.disabledOrgRuleIds)
      ? data.disabledOrgRuleIds.map(String)
      : [];

    saveLocalPersonalRules(userId, personalRules);
    saveLocalDisabledOrgRuleIds(userId, disabledOrgRuleIds);

    return {
      personalRules,
      orgRules,
      disabledOrgRuleIds,
      syncedAt: data.syncedAt,
      isLocalFallback: false,
    };
  } catch {
    return {
      personalRules: loadLocalPersonalRules(userId),
      orgRules: [],
      disabledOrgRuleIds: loadLocalDisabledOrgRuleIds(userId),
      isLocalFallback: true,
    };
  }
}

export async function createMyMailExcludeRule(
  userId: string,
  draft: PersonalMailExcludeRuleDraft,
  createdByName?: string
): Promise<{ rule: PersonalMailExcludeRule; isLocalFallback: boolean }> {
  const matchMode: MailExcludeRuleMatchMode = draft.matchMode === 'any' ? 'any' : 'all';
  const payload = {
    name: draft.name.trim(),
    conditions: sanitizeRuleConditions(draft.conditions),
    matchMode,
    isEnabled: Boolean(draft.isEnabled),
  };

  try {
    const res = await fetch(`${API_BASE_URL}/personal-mail/me/exclude-rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });

    if (res.status === 404) {
      const nowIso = new Date().toISOString();
      const localRule: PersonalMailExcludeRule = {
        id: `local_rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        scope: 'user',
        ownerUserId: String(userId),
        ...payload,
        createdByUserId: String(userId),
        createdByName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const next = [localRule, ...loadLocalPersonalRules(userId)];
      saveLocalPersonalRules(userId, next);
      return { rule: localRule, isLocalFallback: true };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `除外ルールの保存に失敗しました (${res.status})`);
    }
    const created = normalizeServerRule(data.rule || data);
    const next = [created, ...loadLocalPersonalRules(userId).filter((r) => r.id !== created.id)];
    saveLocalPersonalRules(userId, next);
    return { rule: created, isLocalFallback: false };
  } catch (err: any) {
    if (err instanceof TypeError) {
      // ネットワーク未接続時フォールバック
      const nowIso = new Date().toISOString();
      const localRule: PersonalMailExcludeRule = {
        id: `local_rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        scope: 'user',
        ownerUserId: String(userId),
        ...payload,
        createdByUserId: String(userId),
        createdByName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const next = [localRule, ...loadLocalPersonalRules(userId)];
      saveLocalPersonalRules(userId, next);
      return { rule: localRule, isLocalFallback: true };
    }
    throw err;
  }
}

export async function updateMyMailExcludeRule(
  userId: string,
  ruleId: string,
  draft: PersonalMailExcludeRuleDraft
): Promise<{ rule: PersonalMailExcludeRule; isLocalFallback: boolean }> {
  const matchMode: MailExcludeRuleMatchMode = draft.matchMode === 'any' ? 'any' : 'all';
  const payload = {
    name: draft.name.trim(),
    conditions: sanitizeRuleConditions(draft.conditions),
    matchMode,
    isEnabled: Boolean(draft.isEnabled),
  };

  try {
    const res = await fetch(
      `${API_BASE_URL}/personal-mail/me/exclude-rules/${encodeURIComponent(ruleId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      }
    );

    if (res.status === 404) {
      const nowIso = new Date().toISOString();
      const prevList = loadLocalPersonalRules(userId);
      const existing = prevList.find((r) => r.id === ruleId);
      const updated: PersonalMailExcludeRule = {
        ...(existing || {
          id: ruleId,
          scope: 'user' as const,
          ownerUserId: String(userId),
        }),
        ...payload,
        updatedAt: nowIso,
      };
      saveLocalPersonalRules(
        userId,
        prevList.map((r) => (r.id === ruleId ? updated : r))
      );
      return { rule: updated, isLocalFallback: true };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `除外ルールの更新に失敗しました (${res.status})`);
    }
    const updated = normalizeServerRule(data.rule || data);
    const prevList = loadLocalPersonalRules(userId);
    saveLocalPersonalRules(
      userId,
      prevList.map((r) => (r.id === updated.id ? updated : r))
    );
    return { rule: updated, isLocalFallback: false };
  } catch (err: any) {
    if (err instanceof TypeError) {
      const nowIso = new Date().toISOString();
      const prevList = loadLocalPersonalRules(userId);
      const existing = prevList.find((r) => r.id === ruleId);
      const updated: PersonalMailExcludeRule = {
        ...(existing || {
          id: ruleId,
          scope: 'user' as const,
          ownerUserId: String(userId),
        }),
        ...payload,
        updatedAt: nowIso,
      };
      saveLocalPersonalRules(
        userId,
        prevList.map((r) => (r.id === ruleId ? updated : r))
      );
      return { rule: updated, isLocalFallback: true };
    }
    throw err;
  }
}

export async function deleteMyMailExcludeRule(
  userId: string,
  ruleId: string
): Promise<{ isLocalFallback: boolean }> {
  try {
    const res = await fetch(
      `${API_BASE_URL}/personal-mail/me/exclude-rules/${encodeURIComponent(ruleId)}`,
      {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      }
    );

    if (res.status === 404) {
      saveLocalPersonalRules(
        userId,
        loadLocalPersonalRules(userId).filter((r) => r.id !== ruleId)
      );
      return { isLocalFallback: true };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `除外ルールの削除に失敗しました (${res.status})`);
    }
    saveLocalPersonalRules(
      userId,
      loadLocalPersonalRules(userId).filter((r) => r.id !== ruleId)
    );
    return { isLocalFallback: false };
  } catch (err: any) {
    if (err instanceof TypeError) {
      saveLocalPersonalRules(
        userId,
        loadLocalPersonalRules(userId).filter((r) => r.id !== ruleId)
      );
      return { isLocalFallback: true };
    }
    throw err;
  }
}

export async function setMyOrgRuleOverride(
  userId: string,
  ruleId: string,
  isDisabled: boolean
): Promise<{ disabledOrgRuleIds: string[]; isLocalFallback: boolean }> {
  const applyLocal = (): string[] => {
    const set = new Set(loadLocalDisabledOrgRuleIds(userId));
    if (isDisabled) set.add(ruleId);
    else set.delete(ruleId);
    const arr = Array.from(set);
    saveLocalDisabledOrgRuleIds(userId, arr);
    return arr;
  };

  try {
    const res = await fetch(
      `${API_BASE_URL}/personal-mail/me/exclude-rules/overrides/${encodeURIComponent(ruleId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ isDisabled }),
      }
    );
    if (res.status === 404) {
      return { disabledOrgRuleIds: applyLocal(), isLocalFallback: true };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `組織ルールの個人切替に失敗しました (${res.status})`);
    }
    const ids = Array.isArray(data.disabledOrgRuleIds)
      ? data.disabledOrgRuleIds.map(String)
      : applyLocal();
    saveLocalDisabledOrgRuleIds(userId, ids);
    return { disabledOrgRuleIds: ids, isLocalFallback: false };
  } catch (err: any) {
    if (err instanceof TypeError) {
      return { disabledOrgRuleIds: applyLocal(), isLocalFallback: true };
    }
    throw err;
  }
}

// ==========================================
// 管理者向け API クライアント（/api/personal-mail/admin/exclude-rules）
// ==========================================
export async function fetchAdminMailExcludeRules(): Promise<{
  rules: PersonalMailExcludeRule[];
  notReady: boolean;
}> {
  const res = await fetch(`${API_BASE_URL}/personal-mail/admin/exclude-rules`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) {
    return { rules: [], notReady: true };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `組織除外ルールの取得に失敗しました (${res.status})`);
  }
  const rules = Array.isArray(data.rules) ? data.rules.map(normalizeServerRule) : [];
  return { rules, notReady: false };
}

export async function saveAdminMailExcludeRule(
  draft: PersonalMailExcludeRuleDraft,
  editingRuleId?: string | null
): Promise<PersonalMailExcludeRule> {
  const scope = draft.scope === 'office' ? 'office' : 'global';
  const payload = {
    scope,
    officeId: scope === 'office' ? draft.officeId || null : null,
    officeCode: scope === 'office' ? draft.officeCode || null : null,
    officeName: scope === 'office' ? draft.officeName || null : null,
    name: draft.name.trim(),
    conditions: sanitizeRuleConditions(draft.conditions),
    matchMode: draft.matchMode === 'any' ? 'any' : 'all',
    isEnabled: Boolean(draft.isEnabled),
  };

  const url = editingRuleId
    ? `${API_BASE_URL}/personal-mail/admin/exclude-rules/${encodeURIComponent(editingRuleId)}`
    : `${API_BASE_URL}/personal-mail/admin/exclude-rules`;

  const res = await fetch(url, {
    method: editingRuleId ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `組織除外ルールの保存に失敗しました (${res.status})`);
  }
  return normalizeServerRule(data.rule || data);
}

export async function deleteAdminMailExcludeRule(ruleId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/personal-mail/admin/exclude-rules/${encodeURIComponent(ruleId)}`,
    {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `組織除外ルールの削除に失敗しました (${res.status})`);
  }
}

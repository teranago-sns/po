/**
 * 個人メール アプリ全体バックグラウンド定期チェック＆排他制御ユーティリティ
 *
 * 設計ポイント:
 * - POP3メールボックスの同時接続ロック競合（-ERR [IN-USE]）を防ぐため、
 *   1) タブ内メモリロック（手動同期・本文取得・過去読込と排他）
 *   2) 複数タブ間の localStorage ロック＆最終同期時刻共有
 *   の2段階排他制御を行う。
 * - 新着メールには有効な自動除外ルール（個人優先）を適用し、一致メールは
 *   未読のまま「除外」タブへ移動・フラグ同期（通知対象外）とする。
 * - サーバー無保存ポリシーを厳守し、取得ヘッダーは端末ブラウザ IndexedDB へのみ保存する。
 */

import { API_BASE_URL } from '../config/api';
import {
  LocalPersonalMailRecord,
  PersonalMailFlagItem,
  PersonalMailHeaderPayload,
  PersonalMailImportantRule,
} from '../types/personalMail';
import {
  cleanupExcludedLocalMails,
  loadExcludedCleanupPreferences,
  loadLocalMails,
  loadPurgedExcludedUidls,
  mergeSyncedHeaders,
  prunePurgedExcludedUidls,
} from './personalMailDb';
import {
  fetchMyMailExcludeRules,
  findMatchingExcludeRule,
  getEffectiveExcludeRules,
} from './personalMailExcludeRules';
import {
  extractMailSenderDisplay,
  findMatchingImportantRule,
  getEffectiveImportantRules,
  resolvePersonalImportantRules,
} from './personalMailImportantRules';

const CROSS_TAB_LOCK_PREFIX = 'teranago_mail_autocheck_lock_v1_';
const CROSS_TAB_LAST_SYNC_PREFIX = 'teranago_mail_autocheck_last_v1_';
const LOCK_STALE_MS = 90_000; // 90秒以上古いロックは異常終了とみなして回収
const SYNC_JITTER_BUFFER_MS = 10_000; // 10秒の揺らぎ吸収

// タブ固有ID（複数タブ識別用）
const TAB_INSTANCE_ID = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

// 同一タブ内のメール通信（手動同期・本文取得・過去取得・定期チェック）の排他カウンタ
let activeInTabOps = 0;

export function acquirePersonalMailSyncLock(): boolean {
  if (activeInTabOps > 0) return false;
  activeInTabOps += 1;
  return true;
}

export function enterPersonalMailBusySection(): void {
  activeInTabOps += 1;
}

export function releasePersonalMailSyncLock(): void {
  activeInTabOps = Math.max(0, activeInTabOps - 1);
}

export function isPersonalMailSyncBusy(): boolean {
  return activeInTabOps > 0;
}

export function getCrossTabLastSyncStorageKey(userId: string, accountId: string): string {
  return `${CROSS_TAB_LAST_SYNC_PREFIX}${String(userId)}_${String(accountId)}`;
}

function getCrossTabLockStorageKey(userId: string, accountId: string): string {
  return `${CROSS_TAB_LOCK_PREFIX}${String(userId)}_${String(accountId)}`;
}

/** 最終同期タイムスタンプ（UNIX ms）を取得 */
export function getLastPersonalMailSyncAt(userId: string, accountId: string): number {
  if (typeof window === 'undefined' || !userId || !accountId) return 0;
  try {
    const raw = window.localStorage.getItem(getCrossTabLastSyncStorageKey(userId, accountId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

/** 最終同期タイムスタンプを現在時刻で記録（手動同期・定期チェック共通） */
export function recordPersonalMailSyncedNow(userId: string, accountId: string): void {
  if (typeof window === 'undefined' || !userId || !accountId) return;
  try {
    window.localStorage.setItem(
      getCrossTabLastSyncStorageKey(userId, accountId),
      String(Date.now())
    );
  } catch {
    // ignore storage quota errors
  }
}

/** 指定インターバル内に別タブまたは手動操作で同期済みか判定 */
export function hasRecentPersonalMailSync(
  userId: string,
  accountId: string,
  intervalMs: number
): boolean {
  const lastAt = getLastPersonalMailSyncAt(userId, accountId);
  if (!lastAt) return false;
  return Date.now() - lastAt < Math.max(0, intervalMs - SYNC_JITTER_BUFFER_MS);
}

function tryAcquireCrossTabLock(userId: string, accountId: string): boolean {
  if (typeof window === 'undefined') return false;
  const key = getCrossTabLockStorageKey(userId, accountId);
  const now = Date.now();
  try {
    const existingRaw = window.localStorage.getItem(key);
    if (existingRaw) {
      const existing = JSON.parse(existingRaw);
      if (
        existing &&
        existing.owner !== TAB_INSTANCE_ID &&
        typeof existing.acquiredAt === 'number' &&
        now - existing.acquiredAt < LOCK_STALE_MS
      ) {
        return false;
      }
    }
    window.localStorage.setItem(
      key,
      JSON.stringify({ owner: TAB_INSTANCE_ID, acquiredAt: now })
    );
    return true;
  } catch {
    return true;
  }
}

function releaseCrossTabLock(userId: string, accountId: string): void {
  if (typeof window === 'undefined') return;
  const key = getCrossTabLockStorageKey(userId, accountId);
  try {
    const existingRaw = window.localStorage.getItem(key);
    if (!existingRaw) return;
    const existing = JSON.parse(existingRaw);
    if (existing?.owner === TAB_INSTANCE_ID) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

export interface ImportantNewMailSummary {
  uidl: string;
  from: string;
  subject: string;
  ruleName?: string;
}

export interface BackgroundMailCheckResult {
  status: 'ok' | 'skipped' | 'error';
  userId: string;
  accountId: string;
  totalNewCount: number;
  autoExcludedCount: number;
  autoImportantCount: number;
  importantNewMails: ImportantNewMailSummary[];
  notifiableNewCount: number;
  latestSubject?: string;
  latestFrom?: string;
  unreadCount: number;
  syncedAt?: string;
  serverTotalCount?: number;
  unloadedServerCount?: number;
  mergedMails?: LocalPersonalMailRecord[];
  errorMessage?: string;
}

/**
 * バックグラウンドで1回だけ新着メールヘッダーを確認し、
 * フラグ同期・自動重要ルール（優先）・自動除外ルール評価・IndexedDB更新・他コンポーネント通知を実行する。
 */
export async function runBackgroundPersonalMailCheck(params: {
  userId: string;
  accountId: string;
  intervalMs: number;
  importantRules?: PersonalMailImportantRule[] | null;
}): Promise<BackgroundMailCheckResult> {
  const { userId, accountId, intervalMs, importantRules } = params;
  const baseSkipped: BackgroundMailCheckResult = {
    status: 'skipped',
    userId,
    accountId,
    totalNewCount: 0,
    autoExcludedCount: 0,
    autoImportantCount: 0,
    importantNewMails: [],
    notifiableNewCount: 0,
    unreadCount: 0,
  };

  if (!userId || !accountId) return baseSkipped;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return baseSkipped;
  }
  if (hasRecentPersonalMailSync(userId, accountId, intervalMs)) {
    return baseSkipped;
  }
  if (!acquirePersonalMailSyncLock()) {
    return baseSkipped;
  }
  if (!tryAcquireCrossTabLock(userId, accountId)) {
    releasePersonalMailSyncLock();
    return baseSkipped;
  }

  try {
    const localMails = await loadLocalMails(userId, accountId);
    const purgedUidls = loadPurgedExcludedUidls(userId, accountId);
    const knownUidls = Array.from(new Set([...localMails.map((m) => m.uidl), ...purgedUidls]));
    const existingUidlSet = new Set(knownUidls);

    const syncRes = await fetch(`${API_BASE_URL}/personal-mail/me/sync-headers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        knownUidls,
        limit: 80,
        mode: 'new',
      }),
    });

    if (syncRes.status === 404) {
      return baseSkipped;
    }

    const syncData = await syncRes.json().catch(() => ({}));
    if (!syncRes.ok) {
      return {
        ...baseSkipped,
        status: 'error',
        errorMessage: syncData?.error || `HTTP ${syncRes.status}`,
      };
    }

    const newHeaders: PersonalMailHeaderPayload[] = Array.isArray(syncData.headers)
      ? syncData.headers
      : [];
    const activeServerUidls: string[] = Array.isArray(syncData.activeServerUidls)
      ? syncData.activeServerUidls
      : [];
    const syncedAt: string = syncData.syncedAt || new Date().toISOString();
    const serverTotalCount: number | undefined =
      typeof syncData.serverTotalCount === 'number' ? syncData.serverTotalCount : undefined;

    // サーバーフラグと自動除外ルールを並列取得
    const [flagsRes, excludeRes] = await Promise.all([
      fetch(`${API_BASE_URL}/personal-mail/me/flags`, {
        headers: { Accept: 'application/json' },
      }).catch(() => null),
      fetchMyMailExcludeRules(userId),
    ]);

    const serverFlagsMap = new Map<string, PersonalMailFlagItem>();
    let flagsApiAvailable = true;
    if (flagsRes && flagsRes.status === 404) {
      flagsApiAvailable = false;
    } else if (flagsRes && flagsRes.ok) {
      const fData = await flagsRes.json().catch(() => null);
      if (fData && Array.isArray(fData.flags)) {
        for (const raw of fData.flags) {
          const uidl = String(raw?.uidl || '').trim();
          if (!uidl) continue;
          const item: PersonalMailFlagItem = {
            uidl,
            isRead: Boolean(raw.isRead),
            isStarred: Boolean(raw.isStarred),
            isExcluded: Boolean(raw.isExcluded),
            updatedAt: raw.updatedAt,
          };
          if (item.isRead || item.isStarred || item.isExcluded) {
            serverFlagsMap.set(uidl, item);
          }
        }
      }
    }

    const effectiveRules = getEffectiveExcludeRules(
      excludeRes.personalRules,
      excludeRes.orgRules,
      excludeRes.disabledOrgRuleIds
    );
    const effectiveImportantRules = getEffectiveImportantRules(
      resolvePersonalImportantRules(userId, importantRules)
    );

    // 新着メールのみ評価（優先順位: 自動重要ルール★ ＞ 自動除外ルール）
    const autoExcludedFlags: PersonalMailFlagItem[] = [];
    const autoImportantFlags: PersonalMailFlagItem[] = [];
    const importantNewMails: ImportantNewMailSummary[] = [];
    const notifiableHeaders: PersonalMailHeaderPayload[] = [];

    for (const h of newHeaders) {
      const uidl = String(h.uidl || '');
      if (!uidl) continue;
      const isAlreadyKnown = existingUidlSet.has(uidl);
      const existingServerFlag = serverFlagsMap.get(uidl);

      if (!isAlreadyKnown && !existingServerFlag) {
        // 1. 自動重要ルール（★）を最優先で評価（自動除外より優先）
        const matchedImportant =
          effectiveImportantRules.length > 0
            ? findMatchingImportantRule(h, effectiveImportantRules)
            : null;
        if (matchedImportant) {
          const flagItem: PersonalMailFlagItem = {
            uidl,
            isRead: false,
            isStarred: true,
            isExcluded: false,
          };
          serverFlagsMap.set(uidl, flagItem);
          autoImportantFlags.push(flagItem);
          importantNewMails.push({
            uidl,
            from: extractMailSenderDisplay(h),
            subject: (h.subject || '').trim() || '(件名なし)',
            ruleName: matchedImportant.name,
          });
          notifiableHeaders.push(h);
          continue;
        }

        // 2. 自動重要に一致しなかった場合のみ自動除外ルールを評価（未読のまま除外タブへ移動）
        if (effectiveRules.length > 0 && findMatchingExcludeRule(h, effectiveRules)) {
          const flagItem: PersonalMailFlagItem = {
            uidl,
            isRead: false,
            isStarred: false,
            isExcluded: true,
          };
          serverFlagsMap.set(uidl, flagItem);
          autoExcludedFlags.push(flagItem);
          continue;
        }
      }

      if (!isAlreadyKnown && !existingServerFlag?.isExcluded && !existingServerFlag?.isRead) {
        notifiableHeaders.push(h);
        // 別端末で既に★付与済みだが未読の新着も重要通知対象にする場合はここには含めず、
        // ルール一致新着のみを importantNewMails に含める（誤爆・二重通知防止）
      }
    }

    const merged = await mergeSyncedHeaders(
      userId,
      accountId,
      newHeaders,
      activeServerUidls,
      syncedAt,
      serverTotalCount,
      serverFlagsMap
    );

    // 自動重要・自動除外されたフラグをサーバーへ同期（500件単位）
    const flagsToPush = [...autoImportantFlags, ...autoExcludedFlags];
    if (flagsApiAvailable && flagsToPush.length > 0) {
      try {
        for (let i = 0; i < flagsToPush.length; i += 500) {
          const chunk = flagsToPush.slice(i, i + 500);
          await fetch(`${API_BASE_URL}/personal-mail/me/flags`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: chunk }),
          });
        }
      } catch {
        // 通信エラー時は次回同期時に再整合
      }
    }

    let finalMails = merged;
    const cleanupPrefs = loadExcludedCleanupPreferences(userId);
    if (cleanupPrefs.autoCleanupDays > 0) {
      const cleanupRes = await cleanupExcludedLocalMails(
        userId,
        accountId,
        cleanupPrefs.autoCleanupDays
      );
      if (cleanupRes.removedCount > 0) {
        finalMails = cleanupRes.allMails;
      }
    }

    const remainingPurgedUidls = prunePurgedExcludedUidls(userId, accountId, activeServerUidls);
    const remainingPurgedSet = new Set(remainingPurgedUidls);

    const mergedUidls = new Set(finalMails.map((m) => m.uidl));
    const unloadedServerCount =
      activeServerUidls.length > 0
        ? activeServerUidls.filter((u) => {
            const su = String(u);
            return !mergedUidls.has(su) && !remainingPurgedSet.has(su);
          }).length
        : typeof serverTotalCount === 'number'
        ? Math.max(0, serverTotalCount - finalMails.length - remainingPurgedSet.size)
        : undefined;

    const unreadCount = finalMails.filter((m) => !m.isHiddenLocally && !m.isRead).length;
    const latestNotifiable = notifiableHeaders[0];

    recordPersonalMailSyncedNow(userId, accountId);

    const result: BackgroundMailCheckResult = {
      status: 'ok',
      userId,
      accountId,
      totalNewCount: newHeaders.length,
      autoExcludedCount: autoExcludedFlags.length,
      autoImportantCount: autoImportantFlags.length,
      importantNewMails,
      notifiableNewCount: notifiableHeaders.length,
      latestSubject: latestNotifiable?.subject || undefined,
      latestFrom: latestNotifiable ? extractMailSenderDisplay(latestNotifiable) : undefined,
      unreadCount,
      syncedAt,
      serverTotalCount,
      unloadedServerCount,
      mergedMails: finalMails,
    };

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('personal_mail_background_synced', { detail: result })
      );
    }

    return result;
  } catch (err: any) {
    return {
      ...baseSkipped,
      status: 'error',
      errorMessage: err?.message || 'network error',
    };
  } finally {
    releaseCrossTabLock(userId, accountId);
    releasePersonalMailSyncLock();
  }
}

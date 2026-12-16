/**
 * 個人メールのローカル永続化ストア（ブラウザ IndexedDB）
 *
 * 設計方針:
 * - メール本文・ヘッダー・既読状態はサーバーへ一切保存せず、端末の IndexedDB のみに保持する。
 * - すべてのレコードを userId 単位で分離し、ログアウト時や手動消去時に即座に完全消去できる。
 * - IndexedDB が利用できない環境（プライベートブラウジング制限等）でもクラッシュせず安全に動作する。
 */

import {
  ExcludedMailAutoCleanupDays,
  ExcludedMailCleanupMode,
  LocalMailDraftRecord,
  LocalPersonalMailMeta,
  LocalPersonalMailRecord,
  LocalSentMailRecord,
  MailAddressInput,
  MailAddressItem,
  MailAttachmentMeta,
  PersonalMailAutoCheckPreferences,
  PersonalMailBodyPayload,
  PersonalMailExcludedCleanupPreferences,
  PersonalMailFlagItem,
  PersonalMailHeaderPayload,
  PersonalMailSendPreferences,
} from '../types/personalMail';
import { extractPlainTextFromHtml } from './mailHtmlSanitizer';

/** HTML本文内埋め込み画像（cid付きインライン画像）を除いた実添付ファイルのみを抽出 */
export function getDisplayableAttachments(attachments?: MailAttachmentMeta[]): MailAttachmentMeta[] {
  if (!Array.isArray(attachments)) return [];
  return attachments.filter((att) => {
    const isInlineImage =
      Boolean(att.isInline) &&
      typeof att.contentType === 'string' &&
      att.contentType.toLowerCase().startsWith('image/') &&
      Boolean(att.contentId);
    return !isInlineImage;
  });
}

/** textBody が空のHTMLメールでもプレーンテキストを取得できる統一ヘルパー */
export function getMailPlainText(
  mail: Pick<LocalPersonalMailRecord, 'textBody' | 'htmlBody'> | null | undefined
): string {
  if (!mail) return '';
  const direct = (mail.textBody || '').trim();
  if (direct) return direct;
  if (mail.htmlBody && mail.htmlBody.trim()) {
    return extractPlainTextFromHtml(mail.htmlBody);
  }
  return '';
}

const DB_NAME = 'teranago_personal_mail_v1';
const DB_VERSION = 2;
const STORE_MESSAGES = 'messages';
const STORE_META = 'meta';
const STORE_SENT = 'sent_messages';
const STORE_DRAFTS = 'drafts';
const SEND_PREFS_STORAGE_PREFIX = 'teranago_personal_mail_send_prefs_v1_';
const AUTO_CHECK_PREFS_STORAGE_PREFIX = 'teranago_personal_mail_autocheck_prefs_v1_';
const EXCLUDED_CLEANUP_PREFS_STORAGE_PREFIX = 'teranago_personal_mail_excluded_cleanup_prefs_v1_';
const PURGED_EXCLUDED_UIDLS_STORAGE_PREFIX = 'teranago_personal_mail_purged_excluded_uidls_v1_';
const MAX_PURGED_UIDLS_PER_ACCOUNT = 5000;

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openMailDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbSupported()) {
      reject(new Error('このブラウザでは IndexedDB が利用できません。'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        const msgStore = db.createObjectStore(STORE_MESSAGES, { keyPath: 'key' });
        msgStore.createIndex('by_user', 'userId', { unique: false });
        msgStore.createIndex('by_user_account', ['userId', 'accountId'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        const metaStore = db.createObjectStore(STORE_META, { keyPath: 'key' });
        metaStore.createIndex('by_user', 'userId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_SENT)) {
        const sentStore = db.createObjectStore(STORE_SENT, { keyPath: 'key' });
        sentStore.createIndex('by_user', 'userId', { unique: false });
        sentStore.createIndex('by_user_account', ['userId', 'accountId'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        const draftStore = db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
        draftStore.createIndex('by_user', 'userId', { unique: false });
        draftStore.createIndex('by_user_account', ['userId', 'accountId'], { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB を開けませんでした。'));
  });
}

export function buildMailRecordKey(userId: string, accountId: string, uidl: string): string {
  return `${String(userId)}::${String(accountId)}::${String(uidl)}`;
}

export function buildMailMetaKey(userId: string, accountId: string): string {
  return `${String(userId)}::${String(accountId)}`;
}

function parseTimestamp(dateStr?: string): number {
  if (!dateStr) return 0;
  const ms = Date.parse(dateStr);
  return Number.isFinite(ms) ? ms : 0;
}

function parseSingleAddressEntry(entry: string): MailAddressItem | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  const angleMatch = trimmed.match(/^(.*?)<\s*([^\s<>@]+@[^\s<>@]+)\s*>$/);
  if (angleMatch) {
    const rawName = angleMatch[1].trim().replace(/^["']|["']$/g, '').trim();
    const address = angleMatch[2].trim();
    return rawName ? { name: rawName, address } : { address };
  }
  const emailMatch = trimmed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) {
    return { address: emailMatch[0] };
  }
  return null;
}

/**
 * サーバー応答の from / to / cc / replyTo（配列またはカンマ区切り文字列）を
 * MailAddressItem[] へ正規化する（fromText 等の表示名も可能な限り補完）
 */
export function normalizeMailAddressList(
  raw: MailAddressInput,
  displayText?: string
): MailAddressItem[] {
  const result: MailAddressItem[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const parsed = parseSingleAddressEntry(item);
        if (parsed) result.push(parsed);
      } else if (item && typeof item === 'object' && typeof (item as any).address === 'string') {
        const address = (item as any).address.trim();
        if (address) {
          const name = typeof (item as any).name === 'string' ? (item as any).name.trim() : '';
          result.push(name ? { name, address } : { address });
        }
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    // カンマ区切りメールアドレス文字列をパース（引用符内カンマを考慮した簡易分割）
    const parts = raw.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    for (const part of parts) {
      const parsed = parseSingleAddressEntry(part);
      if (parsed) result.push(parsed);
    }
  }

  // 表示名付きテキスト（例: "山田 太郎 <yamada@example.com>"）から名前を補完
  if (typeof displayText === 'string' && displayText.trim()) {
    const textParts = displayText.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    const parsedFromText = textParts
      .map(parseSingleAddressEntry)
      .filter((x): x is MailAddressItem => x !== null);

    if (result.length === 0 && parsedFromText.length > 0) {
      return parsedFromText;
    }
    if (parsedFromText.length > 0) {
      const nameByAddr = new Map<string, string>();
      for (const item of parsedFromText) {
        if (item.name && item.address) {
          nameByAddr.set(item.address.toLowerCase(), item.name);
        }
      }
      for (const item of result) {
        if (!item.name) {
          const foundName = nameByAddr.get(item.address.toLowerCase());
          if (foundName) item.name = foundName;
        }
      }
    }
  }

  return result;
}

/** 指定ユーザー＆アカウントのローカル保存メール一覧を取得（新しい順） */
export async function loadLocalMails(
  userId: string,
  accountId: string
): Promise<LocalPersonalMailRecord[]> {
  if (!isIndexedDbSupported() || !userId || !accountId) return [];

  try {
    const db = await openMailDb();
    return await new Promise<LocalPersonalMailRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const store = tx.objectStore(STORE_MESSAGES);
      const index = store.index('by_user_account');
      const req = index.getAll(IDBKeyRange.only([String(userId), String(accountId)]));

      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as LocalPersonalMailRecord[]) : [];
        items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    });
  } catch (err) {
    console.warn('[PersonalMailDB] loadLocalMails failed:', err);
    return [];
  }
}

/** ローカルメタ情報（最終同期時刻等）を取得 */
export async function loadLocalMailMeta(
  userId: string,
  accountId: string
): Promise<LocalPersonalMailMeta | null> {
  if (!isIndexedDbSupported() || !userId || !accountId) return null;

  try {
    const db = await openMailDb();
    return await new Promise<LocalPersonalMailMeta | null>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const store = tx.objectStore(STORE_META);
      const req = store.get(buildMailMetaKey(userId, accountId));
      req.onsuccess = () => resolve((req.result as LocalPersonalMailMeta) || null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    });
  } catch (err) {
    console.warn('[PersonalMailDB] loadLocalMailMeta failed:', err);
    return null;
  }
}

/** 新着ヘッダーをローカルDBへマージし、サーバー上から消えたUIDLに missingOnServer フラグを付与 */
export async function mergeSyncedHeaders(
  userId: string,
  accountId: string,
  newHeaders: PersonalMailHeaderPayload[],
  activeServerUidls: string[],
  syncedAt: string,
  serverTotalCount?: number,
  serverFlagsMap?: Map<string, PersonalMailFlagItem>
): Promise<LocalPersonalMailRecord[]> {
  const uid = String(userId);
  const accId = String(accountId);
  const existing = await loadLocalMails(uid, accId);
  const existingMap = new Map<string, LocalPersonalMailRecord>();
  for (const rec of existing) {
    existingMap.set(rec.uidl, rec);
  }

  const activeSet = new Set(activeServerUidls.map(String));
  const updatedRecords: LocalPersonalMailRecord[] = [];

  // 既存レコードの missingOnServer 状態を更新
  for (const rec of existing) {
    const nowMissing = activeServerUidls.length > 0 ? !activeSet.has(rec.uidl) : rec.missingOnServer;
    if (nowMissing !== rec.missingOnServer) {
      const next: LocalPersonalMailRecord = { ...rec, missingOnServer: nowMissing };
      existingMap.set(rec.uidl, next);
      updatedRecords.push(next);
    }
  }

  // 新着ヘッダーを追加（既存UIDLは既読・本文・スターを維持しつつメタだけ補完）
  for (const h of newHeaders) {
    const uidl = String(h.uidl || '').trim();
    if (!uidl) continue;
    const prev = existingMap.get(uidl);
    const normFrom = normalizeMailAddressList(h.from, h.fromText);
    const normTo = normalizeMailAddressList(h.to, h.toText);
    const normCc = normalizeMailAddressList(h.cc, h.ccText);
    const fallbackFromText =
      h.fromText || (typeof h.from === 'string' ? h.from : '') || prev?.fromText || '(差出人不明)';
    const fallbackToText =
      h.toText || (typeof h.to === 'string' ? h.to : '') || prev?.toText || '';
    const fallbackCcText =
      h.ccText ?? (typeof h.cc === 'string' ? h.cc : undefined) ?? prev?.ccText ?? '';

    if (prev) {
      const merged: LocalPersonalMailRecord = {
        ...prev,
        subject: h.subject || prev.subject,
        from: normFrom.length > 0 ? normFrom : prev.from,
        fromText: fallbackFromText,
        to: normTo.length > 0 ? normTo : prev.to,
        toText: fallbackToText,
        cc: normCc.length > 0 ? normCc : prev.cc,
        ccText: fallbackCcText,
        date: h.date || prev.date,
        timestamp: parseTimestamp(h.date) || prev.timestamp,
        size: h.size ?? prev.size,
        hasAttachments: prev.bodyFetched ? prev.hasAttachments : Boolean(h.hasAttachments || prev.hasAttachments),
        missingOnServer: false,
        syncedAt,
      };
      existingMap.set(uidl, merged);
      updatedRecords.push(merged);
    } else {
      const serverFlag = serverFlagsMap?.get(uidl);
      const created: LocalPersonalMailRecord = {
        key: buildMailRecordKey(uid, accId, uidl),
        userId: uid,
        accountId: accId,
        uidl,
        messageId: h.messageId,
        subject: h.subject || '(件名なし)',
        from: normFrom,
        fromText: fallbackFromText,
        to: normTo,
        toText: fallbackToText,
        cc: normCc,
        ccText: fallbackCcText,
        date: h.date || syncedAt,
        timestamp: parseTimestamp(h.date) || parseTimestamp(syncedAt),
        size: h.size,
        hasAttachments: Boolean(h.hasAttachments),
        bodyFetched: false,
        isRead: Boolean(serverFlag?.isRead),
        isStarred: Boolean(serverFlag?.isStarred),
        isHiddenLocally: Boolean(serverFlag?.isExcluded),
        missingOnServer: false,
        syncedAt,
      };
      existingMap.set(uidl, created);
      updatedRecords.push(created);
    }
  }

  if (isIndexedDbSupported()) {
    try {
      const db = await openMailDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_MESSAGES, STORE_META], 'readwrite');
        const msgStore = tx.objectStore(STORE_MESSAGES);
        for (const rec of updatedRecords) {
          msgStore.put(rec);
        }
        const metaStore = tx.objectStore(STORE_META);
        const purgedSet = new Set(loadPurgedExcludedUidls(uid, accId));
        const unloadedServerCount =
          activeServerUidls.length > 0
            ? activeServerUidls.filter((u) => {
                const su = String(u);
                return !existingMap.has(su) && !purgedSet.has(su);
              }).length
            : typeof serverTotalCount === 'number'
            ? Math.max(0, serverTotalCount - existingMap.size - purgedSet.size)
            : undefined;
        const meta: LocalPersonalMailMeta = {
          key: buildMailMetaKey(uid, accId),
          userId: uid,
          accountId: accId,
          lastSyncedAt: syncedAt,
          lastServerTotalCount: serverTotalCount,
          unloadedServerCount,
        };
        metaStore.put(meta);

        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error || new Error('IndexedDB transaction aborted'));
        };
      });
    } catch (err) {
      console.warn('[PersonalMailDB] mergeSyncedHeaders save failed:', err);
    }
  }

  const all = Array.from(existingMap.values());
  all.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return all;
}

/** 取得した本文・添付一覧をローカルDBへ保存し既読にする */
export async function saveFetchedMailBody(
  userId: string,
  accountId: string,
  payload: PersonalMailBodyPayload,
  fetchedAt: string
): Promise<LocalPersonalMailRecord | null> {
  const uid = String(userId);
  const accId = String(accountId);
  const key = buildMailRecordKey(uid, accId, payload.uidl);

  if (!isIndexedDbSupported()) return null;

  try {
    const db = await openMailDb();
    return await new Promise<LocalPersonalMailRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readwrite');
      const store = tx.objectStore(STORE_MESSAGES);
      const getReq = store.get(key);

      getReq.onsuccess = () => {
        const prev = getReq.result as LocalPersonalMailRecord | undefined;
        const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
        const displayableAttachments = getDisplayableAttachments(attachments);
        const normFrom = normalizeMailAddressList(payload.from, payload.fromText);
        const normTo = normalizeMailAddressList(payload.to, payload.toText);
        const normCc = normalizeMailAddressList(payload.cc, payload.ccText);
        const normReplyTo = normalizeMailAddressList(payload.replyTo);
        const rawTextBody = (payload.textBody || '').trim();
        const rawHtmlBody = payload.htmlBody || '';
        const resolvedTextBody =
          rawTextBody || (rawHtmlBody ? extractPlainTextFromHtml(rawHtmlBody) : '');
        const next: LocalPersonalMailRecord = {
          key,
          userId: uid,
          accountId: accId,
          uidl: payload.uidl,
          messageId: payload.messageId || prev?.messageId,
          subject: payload.subject || prev?.subject || '(件名なし)',
          from: normFrom.length > 0 ? normFrom : prev?.from || [],
          fromText:
            payload.fromText ||
            (typeof payload.from === 'string' ? payload.from : '') ||
            prev?.fromText ||
            '(差出人不明)',
          to: normTo.length > 0 ? normTo : prev?.to || [],
          toText:
            payload.toText ||
            (typeof payload.to === 'string' ? payload.to : '') ||
            prev?.toText ||
            '',
          cc: normCc.length > 0 ? normCc : prev?.cc ?? [],
          ccText:
            payload.ccText ??
            (typeof payload.cc === 'string' ? payload.cc : undefined) ??
            prev?.ccText ??
            '',
          replyTo: normReplyTo.length > 0 ? normReplyTo : prev?.replyTo,
          date: payload.date || prev?.date || fetchedAt,
          timestamp: parseTimestamp(payload.date) || prev?.timestamp || parseTimestamp(fetchedAt),
          size: prev?.size,
          hasAttachments: displayableAttachments.length > 0,
          bodyFetched: true,
          textBody: resolvedTextBody,
          htmlBody: rawHtmlBody,
          attachments,
          isRead: true,
          isStarred: prev?.isStarred ?? false,
          isHiddenLocally: prev?.isHiddenLocally ?? false,
          missingOnServer: false,
          syncedAt: prev?.syncedAt || fetchedAt,
          bodyFetchedAt: fetchedAt,
        };
        store.put(next);
        tx.oncomplete = () => {
          db.close();
          resolve(next);
        };
      };

      getReq.onerror = () => reject(getReq.error);
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] saveFetchedMailBody failed:', err);
    return null;
  }
}

/** 既存レコードの部分更新（既読/未読、スター、ローカル非表示、サーバー削除済みマーク） */
export async function patchLocalMailRecord(
  userId: string,
  accountId: string,
  uidl: string,
  patch: Partial<Pick<LocalPersonalMailRecord, 'isRead' | 'isStarred' | 'isHiddenLocally' | 'missingOnServer'>>
): Promise<LocalPersonalMailRecord | null> {
  if (!isIndexedDbSupported()) return null;
  const key = buildMailRecordKey(userId, accountId, uidl);

  try {
    const db = await openMailDb();
    return await new Promise<LocalPersonalMailRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readwrite');
      const store = tx.objectStore(STORE_MESSAGES);
      const getReq = store.get(key);

      getReq.onsuccess = () => {
        const prev = getReq.result as LocalPersonalMailRecord | undefined;
        if (!prev) {
          resolve(null);
          return;
        }
        const next: LocalPersonalMailRecord = { ...prev, ...patch };
        store.put(next);
        tx.oncomplete = () => {
          db.close();
          resolve(next);
        };
      };
      getReq.onerror = () => reject(getReq.error);
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] patchLocalMailRecord failed:', err);
    return null;
  }
}

/**
 * 複数UIDLのメールを一括で「除外（isHiddenLocally = true）」へ移動する
 * ※ 未読状態（isRead）・スター（isStarred）は一切変更しない（未読のまま除外タブへ移動）
 */
export async function bulkExcludeLocalMails(
  userId: string,
  accountId: string,
  targetUidls: string[]
): Promise<{ updatedRecords: LocalPersonalMailRecord[]; allMails: LocalPersonalMailRecord[] }> {
  const uid = String(userId);
  const accId = String(accountId);
  const existing = await loadLocalMails(uid, accId);
  if (existing.length === 0 || targetUidls.length === 0) {
    return { updatedRecords: [], allMails: existing };
  }

  const targetSet = new Set(targetUidls.map(String));
  const updatedRecords: LocalPersonalMailRecord[] = [];
  const nextList = existing.map((rec) => {
    if (targetSet.has(rec.uidl) && !rec.isHiddenLocally) {
      const next: LocalPersonalMailRecord = {
        ...rec,
        isHiddenLocally: true,
      };
      updatedRecords.push(next);
      return next;
    }
    return rec;
  });

  if (updatedRecords.length > 0 && isIndexedDbSupported()) {
    try {
      const db = await openMailDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        for (const rec of updatedRecords) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      });
    } catch (err) {
      console.warn('[PersonalMailDB] bulkExcludeLocalMails failed:', err);
    }
  }

  return { updatedRecords, allMails: nextList };
}

/**
 * 複数UIDLのメールを一括で「除外解除（isHiddenLocally = false）」へ戻す
 * ※ 既読状態（isRead）・スター（isStarred）は変更しない
 */
export async function bulkRestoreLocalMails(
  userId: string,
  accountId: string,
  targetUidls: string[]
): Promise<{ updatedRecords: LocalPersonalMailRecord[]; allMails: LocalPersonalMailRecord[] }> {
  const uid = String(userId);
  const accId = String(accountId);
  const existing = await loadLocalMails(uid, accId);
  if (existing.length === 0 || targetUidls.length === 0) {
    return { updatedRecords: [], allMails: existing };
  }

  const targetSet = new Set(targetUidls.map(String));
  const updatedRecords: LocalPersonalMailRecord[] = [];
  const nextList = existing.map((rec) => {
    if (targetSet.has(rec.uidl) && rec.isHiddenLocally) {
      const next: LocalPersonalMailRecord = {
        ...rec,
        isHiddenLocally: false,
      };
      updatedRecords.push(next);
      return next;
    }
    return rec;
  });

  if (updatedRecords.length > 0 && isIndexedDbSupported()) {
    try {
      const db = await openMailDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        for (const rec of updatedRecords) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      });
    } catch (err) {
      console.warn('[PersonalMailDB] bulkRestoreLocalMails failed:', err);
    }
  }

  return { updatedRecords, allMails: nextList };
}

/**
 * 複数UIDLのメールを一括で「重要（isStarred = true）」に設定する
 * ※ 自動重要は除外より優先するため isHiddenLocally も false へ戻す（既読状態 isRead は維持）
 */
export async function bulkStarLocalMails(
  userId: string,
  accountId: string,
  targetUidls: string[]
): Promise<{ updatedRecords: LocalPersonalMailRecord[]; allMails: LocalPersonalMailRecord[] }> {
  const uid = String(userId);
  const accId = String(accountId);
  const existing = await loadLocalMails(uid, accId);
  if (existing.length === 0 || targetUidls.length === 0) {
    return { updatedRecords: [], allMails: existing };
  }

  const targetSet = new Set(targetUidls.map(String));
  const updatedRecords: LocalPersonalMailRecord[] = [];
  const nextList = existing.map((rec) => {
    if (targetSet.has(rec.uidl) && (!rec.isStarred || rec.isHiddenLocally)) {
      const next: LocalPersonalMailRecord = {
        ...rec,
        isStarred: true,
        isHiddenLocally: false,
      };
      updatedRecords.push(next);
      return next;
    }
    return rec;
  });

  if (updatedRecords.length > 0 && isIndexedDbSupported()) {
    try {
      const db = await openMailDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        for (const rec of updatedRecords) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      });
    } catch (err) {
      console.warn('[PersonalMailDB] bulkStarLocalMails failed:', err);
    }
  }

  return { updatedRecords, allMails: nextList };
}

/** サーバーから取得した既読・スター・除外フラグをローカル保存メールへ一括反映 */
export async function applyServerMailFlags(
  userId: string,
  accountId: string,
  serverFlagsMap: Map<string, PersonalMailFlagItem>
): Promise<LocalPersonalMailRecord[]> {
  const uid = String(userId);
  const accId = String(accountId);
  const existing = await loadLocalMails(uid, accId);
  if (existing.length === 0) return [];

  const changedRecords: LocalPersonalMailRecord[] = [];
  const nextList = existing.map((rec) => {
    const flag = serverFlagsMap.get(rec.uidl);
    const nextRead = Boolean(flag?.isRead);
    const nextStarred = Boolean(flag?.isStarred);
    const nextHidden = Boolean(flag?.isExcluded);
    if (
      rec.isRead !== nextRead ||
      rec.isStarred !== nextStarred ||
      rec.isHiddenLocally !== nextHidden
    ) {
      const next: LocalPersonalMailRecord = {
        ...rec,
        isRead: nextRead,
        isStarred: nextStarred,
        isHiddenLocally: nextHidden,
      };
      changedRecords.push(next);
      return next;
    }
    return rec;
  });

  if (changedRecords.length > 0 && isIndexedDbSupported()) {
    try {
      const db = await openMailDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        for (const rec of changedRecords) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      });
    } catch (err) {
      console.warn('[PersonalMailDB] applyServerMailFlags failed:', err);
    }
  }

  return nextList;
}

/** 送信済み・下書きレコードの主キー生成 */
export function buildLocalSubRecordKey(userId: string, accountId: string, id: string): string {
  return `${String(userId)}::${String(accountId)}::${String(id)}`;
}

/** 指定ユーザー＆アカウントのローカル送信済み一覧を取得（新しい順） */
export async function loadLocalSentMails(
  userId: string,
  accountId: string
): Promise<LocalSentMailRecord[]> {
  if (!isIndexedDbSupported() || !userId || !accountId) return [];
  try {
    const db = await openMailDb();
    return await new Promise<LocalSentMailRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SENT, 'readonly');
      const store = tx.objectStore(STORE_SENT);
      const index = store.index('by_user_account');
      const req = index.getAll(IDBKeyRange.only([String(userId), String(accountId)]));
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as LocalSentMailRecord[]) : [];
        items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    });
  } catch (err) {
    console.warn('[PersonalMailDB] loadLocalSentMails failed:', err);
    return [];
  }
}

/** ローカル送信済みメールを1件保存 */
export async function saveLocalSentMail(record: LocalSentMailRecord): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SENT, 'readwrite');
      tx.objectStore(STORE_SENT).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] saveLocalSentMail failed:', err);
  }
}

/** ローカル送信済みメールを1件削除 */
export async function deleteLocalSentMail(
  userId: string,
  accountId: string,
  id: string
): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SENT, 'readwrite');
      tx.objectStore(STORE_SENT).delete(buildLocalSubRecordKey(userId, accountId, id));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] deleteLocalSentMail failed:', err);
  }
}

/** 指定ユーザー＆アカウントのローカル下書き一覧を取得（更新日時降順） */
export async function loadLocalDrafts(
  userId: string,
  accountId: string
): Promise<LocalMailDraftRecord[]> {
  if (!isIndexedDbSupported() || !userId || !accountId) return [];
  try {
    const db = await openMailDb();
    return await new Promise<LocalMailDraftRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readonly');
      const store = tx.objectStore(STORE_DRAFTS);
      const index = store.index('by_user_account');
      const req = index.getAll(IDBKeyRange.only([String(userId), String(accountId)]));
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as LocalMailDraftRecord[]) : [];
        items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    });
  } catch (err) {
    console.warn('[PersonalMailDB] loadLocalDrafts failed:', err);
    return [];
  }
}

/** ローカル下書きを1件保存 */
export async function saveLocalDraft(record: LocalMailDraftRecord): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] saveLocalDraft failed:', err);
  }
}

/** ローカル下書きを1件削除 */
export async function deleteLocalDraft(
  userId: string,
  accountId: string,
  id: string
): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).delete(buildLocalSubRecordKey(userId, accountId, id));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] deleteLocalDraft failed:', err);
  }
}

/** 送信設定（署名・自動BCC既定値）をローカルストレージから取得（自動BCC初期値 ON） */
export function loadMailSendPreferences(userId: string): PersonalMailSendPreferences {
  const defaults: PersonalMailSendPreferences = {
    signature: '',
    autoBccSelfDefault: true,
  };
  if (typeof window === 'undefined' || !userId) return defaults;
  try {
    const raw = window.localStorage.getItem(`${SEND_PREFS_STORAGE_PREFIX}${String(userId)}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      signature: typeof parsed?.signature === 'string' ? parsed.signature : '',
      autoBccSelfDefault:
        typeof parsed?.autoBccSelfDefault === 'boolean' ? parsed.autoBccSelfDefault : true,
    };
  } catch {
    return defaults;
  }
}

/** 送信設定（署名・自動BCC既定値）をローカルストレージへ保存 */
export function saveMailSendPreferences(
  userId: string,
  prefs: PersonalMailSendPreferences
): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      `${SEND_PREFS_STORAGE_PREFIX}${String(userId)}`,
      JSON.stringify({
        signature: prefs.signature || '',
        autoBccSelfDefault: Boolean(prefs.autoBccSelfDefault),
      })
    );
  } catch {
    // quota / privacy mode ignore
  }
}

/** 定期チェック・新着トースト・重要メールWeb Push設定をローカルストレージから取得（初期値: すべて OFF） */
export function loadMailAutoCheckPreferences(userId: string): PersonalMailAutoCheckPreferences {
  const defaults: PersonalMailAutoCheckPreferences = {
    intervalMinutes: 0,
    showToastOnNewMail: false,
    pushOnImportantMail: false,
  };
  if (typeof window === 'undefined' || !userId) return defaults;
  try {
    const raw = window.localStorage.getItem(`${AUTO_CHECK_PREFS_STORAGE_PREFIX}${String(userId)}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      intervalMinutes: parsed?.intervalMinutes === 5 ? 5 : 0,
      showToastOnNewMail: Boolean(parsed?.showToastOnNewMail),
      pushOnImportantMail: Boolean(parsed?.pushOnImportantMail),
    };
  } catch {
    return defaults;
  }
}

/** 定期チェック・新着トースト・重要メールWeb Push設定をローカルストレージへ保存し全画面へ通知 */
export function saveMailAutoCheckPreferences(
  userId: string,
  prefs: PersonalMailAutoCheckPreferences
): void {
  if (typeof window === 'undefined' || !userId) return;
  const normalized: PersonalMailAutoCheckPreferences = {
    intervalMinutes: prefs.intervalMinutes === 5 ? 5 : 0,
    showToastOnNewMail: Boolean(prefs.showToastOnNewMail),
    pushOnImportantMail: Boolean(prefs.pushOnImportantMail),
  };
  try {
    window.localStorage.setItem(
      `${AUTO_CHECK_PREFS_STORAGE_PREFIX}${String(userId)}`,
      JSON.stringify(normalized)
    );
    window.dispatchEvent(
      new CustomEvent('personal_mail_autocheck_prefs_updated', {
        detail: { userId: String(userId), prefs: normalized },
      })
    );
  } catch {
    // quota / privacy mode ignore
  }
}

/** 除外メールの自動クリーンアップ設定をローカルストレージから取得（初期値: OFF） */
export function loadExcludedCleanupPreferences(
  userId: string
): PersonalMailExcludedCleanupPreferences {
  const defaults: PersonalMailExcludedCleanupPreferences = {
    autoCleanupDays: 0,
  };
  if (typeof window === 'undefined' || !userId) return defaults;
  try {
    const raw = window.localStorage.getItem(
      `${EXCLUDED_CLEANUP_PREFS_STORAGE_PREFIX}${String(userId)}`
    );
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const days = parsed?.autoCleanupDays;
    const normalizedDays: ExcludedMailAutoCleanupDays =
      days === 7 || days === 30 || days === 90 ? days : 0;
    return { autoCleanupDays: normalizedDays };
  } catch {
    return defaults;
  }
}

/** 除外メールの自動クリーンアップ設定をローカルストレージへ保存 */
export function saveExcludedCleanupPreferences(
  userId: string,
  prefs: PersonalMailExcludedCleanupPreferences
): void {
  if (typeof window === 'undefined' || !userId) return;
  const normalizedDays: ExcludedMailAutoCleanupDays =
    prefs.autoCleanupDays === 7 ||
    prefs.autoCleanupDays === 30 ||
    prefs.autoCleanupDays === 90
      ? prefs.autoCleanupDays
      : 0;
  try {
    window.localStorage.setItem(
      `${EXCLUDED_CLEANUP_PREFS_STORAGE_PREFIX}${String(userId)}`,
      JSON.stringify({ autoCleanupDays: normalizedDays })
    );
  } catch {
    // quota / privacy mode ignore
  }
}

function getPurgedExcludedUidlsStorageKey(userId: string, accountId: string): string {
  return `${PURGED_EXCLUDED_UIDLS_STORAGE_PREFIX}${String(userId)}_${String(accountId)}`;
}

/** クリーンアップ済みの除外メールUIDL一覧を取得（次回同期での再取得防止用） */
export function loadPurgedExcludedUidls(userId: string, accountId: string): string[] {
  if (typeof window === 'undefined' || !userId || !accountId) return [];
  try {
    const raw = window.localStorage.getItem(getPurgedExcludedUidlsStorageKey(userId, accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => String(v || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** クリーンアップ済みの除外メールUIDLを追記保存 */
export function addPurgedExcludedUidls(
  userId: string,
  accountId: string,
  uidls: string[]
): string[] {
  if (typeof window === 'undefined' || !userId || !accountId) return [];
  const current = loadPurgedExcludedUidls(userId, accountId);
  if (uidls.length === 0) return current;
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...current, ...uidls]) {
    const u = String(raw || '').trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    merged.push(u);
  }
  const trimmed =
    merged.length > MAX_PURGED_UIDLS_PER_ACCOUNT
      ? merged.slice(merged.length - MAX_PURGED_UIDLS_PER_ACCOUNT)
      : merged;
  try {
    window.localStorage.setItem(
      getPurgedExcludedUidlsStorageKey(userId, accountId),
      JSON.stringify(trimmed)
    );
  } catch {
    // quota / privacy mode ignore
  }
  return trimmed;
}

/** サーバー上からも消えたUIDLをクリーンアップ済み一覧から整理（肥大化防止） */
export function prunePurgedExcludedUidls(
  userId: string,
  accountId: string,
  activeServerUidls: string[]
): string[] {
  if (typeof window === 'undefined' || !userId || !accountId) return [];
  const current = loadPurgedExcludedUidls(userId, accountId);
  if (current.length === 0 || !Array.isArray(activeServerUidls) || activeServerUidls.length === 0) {
    return current;
  }
  const activeSet = new Set(activeServerUidls.map((u) => String(u)));
  const remaining = current.filter((u) => activeSet.has(u));
  if (remaining.length !== current.length) {
    try {
      if (remaining.length === 0) {
        window.localStorage.removeItem(getPurgedExcludedUidlsStorageKey(userId, accountId));
      } else {
        window.localStorage.setItem(
          getPurgedExcludedUidlsStorageKey(userId, accountId),
          JSON.stringify(remaining)
        );
      }
    } catch {
      // ignore
    }
  }
  return remaining;
}

/** 指定ユーザーのクリーンアップ済みUIDL記録を消去（端末データ消去時に同期リセット） */
export function clearPurgedExcludedUidlsForUser(userId: string): void {
  if (typeof window === 'undefined' || !userId) return;
  const prefix = `${PURGED_EXCLUDED_UIDLS_STORAGE_PREFIX}${String(userId)}_`;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix)) keysToRemove.push(k);
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

/** 指定条件に合致する「除外済みメール」のみを抽出（受信箱メールは絶対に対象外） */
export function filterExcludedMailsForCleanup(
  mails: LocalPersonalMailRecord[],
  modeOrDays: ExcludedMailCleanupMode | number,
  nowMs: number = Date.now()
): LocalPersonalMailRecord[] {
  const excludedOnly = (mails || []).filter((m) => Boolean(m && m.isHiddenLocally));
  if (excludedOnly.length === 0) return [];

  if (modeOrDays === 'all') {
    return excludedOnly;
  }
  if (modeOrDays === 'missing_on_server') {
    return excludedOnly.filter((m) => Boolean(m.missingOnServer));
  }

  let thresholdDays = 0;
  if (modeOrDays === 'older_than_7d') thresholdDays = 7;
  else if (modeOrDays === 'older_than_30d') thresholdDays = 30;
  else if (typeof modeOrDays === 'number' && modeOrDays > 0) thresholdDays = modeOrDays;

  if (thresholdDays <= 0) return [];
  const cutoffMs = nowMs - thresholdDays * 24 * 60 * 60 * 1000;
  return excludedOnly.filter((m) => {
    const ts =
      typeof m.timestamp === 'number' && m.timestamp > 0
        ? m.timestamp
        : Date.parse(m.date || m.syncedAt || '');
    return Number.isFinite(ts) && ts > 0 && ts <= cutoffMs;
  });
}

/**
 * 端末（IndexedDB）に保存されている「除外メール」を条件に応じてクリーンアップする
 * - メールサーバー上からは一切削除しない
 * - 受信箱メールには一切触れない
 * - サーバーに残存中のUIDLは purgedExcludedUidls に記録し、次回同期での再表示を防止する
 */
export async function cleanupExcludedLocalMails(
  userId: string,
  accountId: string,
  modeOrDays: ExcludedMailCleanupMode | number
): Promise<{
  removedCount: number;
  removedUidls: string[];
  allMails: LocalPersonalMailRecord[];
}> {
  const uid = String(userId);
  const accId = String(accountId);
  const existing = await loadLocalMails(uid, accId);
  const targets = filterExcludedMailsForCleanup(existing, modeOrDays);
  if (targets.length === 0) {
    return { removedCount: 0, removedUidls: [], allMails: existing };
  }

  const removeKeySet = new Set(targets.map((m) => m.key));
  const removedUidls = targets.map((m) => m.uidl);
  const stillOnServerUidls = targets.filter((m) => !m.missingOnServer).map((m) => m.uidl);

  if (isIndexedDbSupported()) {
    try {
      const db = await openMailDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        for (const key of removeKeySet) {
          store.delete(key);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      });
    } catch (err) {
      console.warn('[PersonalMailDB] cleanupExcludedLocalMails failed:', err);
    }
  }

  if (stillOnServerUidls.length > 0) {
    addPurgedExcludedUidls(uid, accId, stillOnServerUidls);
  }

  const remaining = existing.filter((m) => !removeKeySet.has(m.key));
  return {
    removedCount: targets.length,
    removedUidls,
    allMails: remaining,
  };
}

/** 指定ユーザーのローカル保存メール・送信済み・下書き・メタ情報をすべて完全消去 */
export async function clearLocalMailCacheForUser(userId: string): Promise<void> {
  if (!userId) return;
  const uid = String(userId);
  clearPurgedExcludedUidlsForUser(uid);
  if (!isIndexedDbSupported()) return;

  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const storeNames = [STORE_MESSAGES, STORE_META, STORE_SENT, STORE_DRAFTS].filter((name) =>
        db.objectStoreNames.contains(name)
      );
      const tx = db.transaction(storeNames, 'readwrite');

      for (const storeName of storeNames) {
        const store = tx.objectStore(storeName);
        if (store.indexNames.contains('by_user')) {
          const idx = store.index('by_user');
          const cursorReq = idx.openKeyCursor(IDBKeyRange.only(uid));
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
              store.delete(cursor.primaryKey);
              cursor.continue();
            }
          };
        }
      }

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] clearLocalMailCacheForUser failed:', err);
  }
}

/** 端末内の全個人メールキャッシュ（受信・送信済み・下書き）を完全消去（ログアウト時用） */
export async function clearAllLocalMailCache(): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(PURGED_EXCLUDED_UIDLS_STORAGE_PREFIX)) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // ignore
    }
  }
  if (!isIndexedDbSupported()) return;

  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const storeNames = [STORE_MESSAGES, STORE_META, STORE_SENT, STORE_DRAFTS].filter((name) =>
        db.objectStoreNames.contains(name)
      );
      const tx = db.transaction(storeNames, 'readwrite');
      for (const storeName of storeNames) {
        tx.objectStore(storeName).clear();
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[PersonalMailDB] clearAllLocalMailCache failed:', err);
  }
}

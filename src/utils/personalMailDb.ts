/**
 * 個人メールのローカル永続化ストア（ブラウザ IndexedDB）
 *
 * 設計方針:
 * - メール本文・ヘッダー・既読状態はサーバーへ一切保存せず、端末の IndexedDB のみに保持する。
 * - すべてのレコードを userId 単位で分離し、ログアウト時や手動消去時に即座に完全消去できる。
 * - IndexedDB が利用できない環境（プライベートブラウジング制限等）でもクラッシュせず安全に動作する。
 */

import {
  LocalPersonalMailMeta,
  LocalPersonalMailRecord,
  MailAddressInput,
  MailAddressItem,
  PersonalMailBodyPayload,
  PersonalMailFlagItem,
  PersonalMailHeaderPayload,
} from '../types/personalMail';

const DB_NAME = 'teranago_personal_mail_v1';
const DB_VERSION = 1;
const STORE_MESSAGES = 'messages';
const STORE_META = 'meta';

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
        const unloadedServerCount =
          activeServerUidls.length > 0
            ? activeServerUidls.filter((u) => !existingMap.has(String(u))).length
            : typeof serverTotalCount === 'number'
            ? Math.max(0, serverTotalCount - existingMap.size)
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
        const normFrom = normalizeMailAddressList(payload.from, payload.fromText);
        const normTo = normalizeMailAddressList(payload.to, payload.toText);
        const normCc = normalizeMailAddressList(payload.cc, payload.ccText);
        const normReplyTo = normalizeMailAddressList(payload.replyTo);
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
          hasAttachments: attachments.length > 0,
          bodyFetched: true,
          textBody: payload.textBody || '',
          htmlBody: payload.htmlBody || '',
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

/** 指定ユーザーのローカル保存メール・メタ情報をすべて完全消去 */
export async function clearLocalMailCacheForUser(userId: string): Promise<void> {
  if (!isIndexedDbSupported() || !userId) return;
  const uid = String(userId);

  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MESSAGES, STORE_META], 'readwrite');

      const msgStore = tx.objectStore(STORE_MESSAGES);
      const msgIndex = msgStore.index('by_user');
      const msgCursorReq = msgIndex.openKeyCursor(IDBKeyRange.only(uid));
      msgCursorReq.onsuccess = () => {
        const cursor = msgCursorReq.result;
        if (cursor) {
          msgStore.delete(cursor.primaryKey);
          cursor.continue();
        }
      };

      const metaStore = tx.objectStore(STORE_META);
      const metaIndex = metaStore.index('by_user');
      const metaCursorReq = metaIndex.openKeyCursor(IDBKeyRange.only(uid));
      metaCursorReq.onsuccess = () => {
        const cursor = metaCursorReq.result;
        if (cursor) {
          metaStore.delete(cursor.primaryKey);
          cursor.continue();
        }
      };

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

/** 端末内の全個人メールキャッシュを完全消去（ログアウト時用） */
export async function clearAllLocalMailCache(): Promise<void> {
  if (!isIndexedDbSupported()) return;

  try {
    const db = await openMailDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MESSAGES, STORE_META], 'readwrite');
      tx.objectStore(STORE_MESSAGES).clear();
      tx.objectStore(STORE_META).clear();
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

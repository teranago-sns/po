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
  PersonalMailBodyPayload,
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
  serverTotalCount?: number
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
    if (prev) {
      const merged: LocalPersonalMailRecord = {
        ...prev,
        subject: h.subject || prev.subject,
        from: Array.isArray(h.from) && h.from.length > 0 ? h.from : prev.from,
        fromText: h.fromText || prev.fromText,
        to: Array.isArray(h.to) && h.to.length > 0 ? h.to : prev.to,
        toText: h.toText || prev.toText,
        cc: h.cc ?? prev.cc,
        ccText: h.ccText ?? prev.ccText,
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
      const created: LocalPersonalMailRecord = {
        key: buildMailRecordKey(uid, accId, uidl),
        userId: uid,
        accountId: accId,
        uidl,
        messageId: h.messageId,
        subject: h.subject || '(件名なし)',
        from: Array.isArray(h.from) ? h.from : [],
        fromText: h.fromText || '(差出人不明)',
        to: Array.isArray(h.to) ? h.to : [],
        toText: h.toText || '',
        cc: h.cc || [],
        ccText: h.ccText || '',
        date: h.date || syncedAt,
        timestamp: parseTimestamp(h.date) || parseTimestamp(syncedAt),
        size: h.size,
        hasAttachments: Boolean(h.hasAttachments),
        bodyFetched: false,
        isRead: false,
        isStarred: false,
        isHiddenLocally: false,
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
        const meta: LocalPersonalMailMeta = {
          key: buildMailMetaKey(uid, accId),
          userId: uid,
          accountId: accId,
          lastSyncedAt: syncedAt,
          lastServerTotalCount: serverTotalCount,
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
        const next: LocalPersonalMailRecord = {
          key,
          userId: uid,
          accountId: accId,
          uidl: payload.uidl,
          messageId: payload.messageId || prev?.messageId,
          subject: payload.subject || prev?.subject || '(件名なし)',
          from: Array.isArray(payload.from) && payload.from.length > 0 ? payload.from : prev?.from || [],
          fromText: payload.fromText || prev?.fromText || '(差出人不明)',
          to: Array.isArray(payload.to) && payload.to.length > 0 ? payload.to : prev?.to || [],
          toText: payload.toText || prev?.toText || '',
          cc: payload.cc ?? prev?.cc ?? [],
          ccText: payload.ccText ?? prev?.ccText ?? '',
          replyTo: payload.replyTo ?? prev?.replyTo,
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

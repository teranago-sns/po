import { CalendarEvent } from '../types';

const DB_NAME = 'teranago_calendar_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'events_snapshot';
const SNAPSHOT_KEY = 'latest';
const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7日

export interface CachedCalendarEventsSnapshot {
  key: string;
  userId: string;
  savedAt: number;
  fromDate: string;
  loadedAll: boolean;
  fingerprint: string;
  etag?: string;
  events: CalendarEvent[];
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function fnv1aUpdate(hash: number, str: string): number {
  let h = hash >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * 予定配列の軽量な構造フィンガープリントを生成（FNV-1a 32bit x 2）
 * ポーリング時に予定内容に一切変化がなければ setEvents / Calendar 再計算をスキップするために使用。
 */
export function computeEventsFingerprint(events: CalendarEvent[]): string {
  let h1 = 2166136261;
  let h2 = 33554467;

  h1 = fnv1aUpdate(h1, String(events.length));
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const attSig = Array.isArray(ev.attendees)
      ? ev.attendees
          .map((a) => `${a?.id ?? ''}:${a?.name ?? ''}:${a?.avatarUrl ? '1' : '0'}`)
          .join(',')
      : '';
    const recSig = ev.recurrence
      ? `${ev.recurrence.frequency ?? ''}:${ev.recurrence.interval ?? ''}:${ev.recurrence.endDate ?? ''}:${(ev.recurrence.daysOfWeek || []).join('.')}`
      : '';
    const excSig = Array.isArray(ev.recurrenceExceptions) ? ev.recurrenceExceptions.join(',') : '';
    const attFilesSig = Array.isArray(ev.attachments)
      ? ev.attachments.map((f: any) => `${f?.id ?? f?.url ?? f?.name ?? ''}`).join(',')
      : '';

    const core = [
      ev.id,
      ev.title || '',
      ev.start || '',
      ev.end || '',
      ev.isAllDay ? '1' : '0',
      ev.isPrivate ? '1' : '0',
      ev.type || '',
      ev.office || '',
      ev.division || '',
      ev.location || '',
      ev.updatedAt || '',
      ev.status || '',
      ev.siteId || '',
      ev.siteCode || '',
      ev.siteName || '',
      ev.constructionPhase || '',
      ev.recurrenceParentId || '',
      ev.recurrenceOriginalDate || '',
      ev.createdById || ev.createdBy?.id || '',
      ev.createdBy?.name || '',
      recSig,
      excSig,
      attSig,
      attFilesSig,
    ].join('\u001f');

    h1 = fnv1aUpdate(h1, core);
    h2 = fnv1aUpdate(h2, ev.memo || '');
    h2 = fnv1aUpdate(h2, '\u001e');
  }

  return `${events.length}:${h1.toString(16)}:${h2.toString(16)}`;
}

/**
 * 現在のログインユーザーに紐づくキャッシュ済みカレンダー予定を読み込む
 * （別ユーザーのデータが誤表示されないよう userId を厳密照合）
 */
export async function loadCachedCalendarEvents(
  userId: string
): Promise<CachedCalendarEventsSnapshot | null> {
  if (!userId) return null;
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        const record = req.result as CachedCalendarEventsSnapshot | undefined;
        db.close();
        if (
          !record ||
          String(record.userId) !== String(userId) ||
          !Array.isArray(record.events) ||
          Date.now() - record.savedAt > MAX_CACHE_AGE_MS
        ) {
          resolve(null);
          return;
        }
        resolve(record);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        /* noop */
      }
      resolve(null);
    }
  });
}

/**
 * 最新のカレンダー予定スナップショットを IndexedDB へ非同期保存（失敗時は無害にスキップ）
 */
export async function saveCachedCalendarEvents(
  userId: string,
  events: CalendarEvent[],
  meta: { fromDate: string; loadedAll: boolean; fingerprint: string; etag?: string }
): Promise<void> {
  if (!userId || !Array.isArray(events)) return;
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: CachedCalendarEventsSnapshot = {
        key: SNAPSHOT_KEY,
        userId: String(userId),
        savedAt: Date.now(),
        fromDate: meta.fromDate,
        loadedAll: meta.loadedAll,
        fingerprint: meta.fingerprint,
        etag: meta.etag,
        events,
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        /* noop */
      }
      resolve();
    }
  });
}

/**
 * ログアウト時等にカレンダーキャッシュを完全消去
 */
export async function clearCachedCalendarEvents(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        /* noop */
      }
      resolve();
    }
  });
}

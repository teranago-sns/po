import { API_BASE_URL } from '../config/api';
import { AttachmentFile, CalendarEvent } from '../types';
import { extractParentIdFromInstanceId, isExpandedRecurrenceId } from './recurrenceUtils';

export interface HydratedEventDetail {
  memo: string;
  attachments: AttachmentFile[];
  url?: string;
}

const DETAIL_CACHE_TTL_MS = 60 * 1000;
const detailCache = new Map<string, { fetchedAt: number; detail: HydratedEventDetail }>();
const inFlightRequests = new Map<string, Promise<HydratedEventDetail | null>>();

function resolveRealEventId(eventId?: string): string | null {
  if (!eventId) return null;
  const raw = String(eventId).trim();
  if (
    !raw ||
    raw.startsWith('e-temp-') ||
    raw.startsWith('e-recur-split-') ||
    raw.startsWith('poll_') ||
    raw.startsWith('asset_insp_') ||
    raw.startsWith('ical_')
  ) {
    return null;
  }
  return isExpandedRecurrenceId(raw) ? extractParentIdFromInstanceId(raw) : raw;
}

function parseAttachmentsField(raw: unknown): AttachmentFile[] {
  if (Array.isArray(raw)) return raw as AttachmentFile[];
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AttachmentFile[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * スリム一覧で省略された予定の本文（memo）・添付ファイル（attachments）を
 * GET /api/events/:id からオンデマンドで取得する（60秒メモリキャッシュ付き）。
 * バックエンド未対応（404 等）の場合も安全に null を返して既存データで継続する。
 */
export async function fetchFullEventDetail(
  eventId: string,
  fallbackEvent?: CalendarEvent | null
): Promise<HydratedEventDetail | null> {
  const realId = resolveRealEventId(eventId);
  if (!realId) return null;

  const cached = detailCache.get(realId);
  if (cached && Date.now() - cached.fetchedAt < DETAIL_CACHE_TTL_MS) {
    return cached.detail;
  }

  const existingInFlight = inFlightRequests.get(realId);
  if (existingInFlight) {
    return existingInFlight;
  }

  const promise = (async (): Promise<HydratedEventDetail | null> => {
    try {
      const response = await fetch(`${API_BASE_URL}/events/${encodeURIComponent(realId)}`, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        return null;
      }
      const data = await response.json();
      if (!data || typeof data !== 'object') {
        return null;
      }

      let detailsObj: Record<string, any> = {};
      if (typeof data.description === 'string' && data.description.trim().startsWith('{')) {
        try {
          detailsObj = JSON.parse(data.description);
        } catch {
          detailsObj = {};
        }
      } else if (data.description && typeof data.description === 'object') {
        detailsObj = data.description;
      }

      const memo =
        typeof data.memo === 'string'
          ? data.memo
          : typeof detailsObj.memo === 'string'
          ? detailsObj.memo
          : typeof data.description === 'string' && !data.description.trim().startsWith('{')
          ? data.description
          : fallbackEvent?.memo || '';

      const rawAttachments =
        data.attachments !== undefined
          ? data.attachments
          : data.attachmentsJson !== undefined
          ? data.attachmentsJson
          : detailsObj.attachments;

      const attachments = parseAttachmentsField(rawAttachments);
      const url = data.url || detailsObj.url || fallbackEvent?.url;

      const detail: HydratedEventDetail = { memo, attachments, url };
      detailCache.set(realId, { fetchedAt: Date.now(), detail });
      return detail;
    } catch {
      return null;
    } finally {
      inFlightRequests.delete(realId);
    }
  })();

  inFlightRequests.set(realId, promise);
  return promise;
}

/**
 * 予定更新・削除時に詳細キャッシュを破棄（編集後の古い詳細表示を防止）
 */
export function invalidateEventDetailCache(eventId?: string): void {
  if (!eventId) {
    detailCache.clear();
    return;
  }
  const realId = resolveRealEventId(eventId);
  if (realId) {
    detailCache.delete(realId);
  }
  detailCache.delete(String(eventId));
}

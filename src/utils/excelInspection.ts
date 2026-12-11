import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { User, CalendarEvent } from '../types';
import { API_BASE_URL } from '../config/api';

export type InspectionFaxStatus = 'none' | 'required' | 'sent' | 'confirmed';
export type InspectionMailStatus = 'none' | 'required' | 'sent' | 'confirmed';
export type InspectionTelStatus = 'none' | 'required' | 'confirmed';
export type InspectionPosterType = 'none' | 'direct' | 'mail' | 'fax' | 'post' | 'postal';
export type InspectionWorkNoticeType = 'none' | 'mail' | 'fax';
export type InspectionWebEntryType = 'none' | 'required';
export type InspectionTimeSlotType = 'custom' | 'undecided' | 'am' | 'pm';

export interface InspectionMetaA {
  remarks?: string;                         // 備考
  faxStatus?: InspectionFaxStatus;          // Fax (なし/必要/送付済/確定済)
  mailStatus?: InspectionMailStatus;        // Mail (なし/必要/送付済/確定済)
  telStatus?: InspectionTelStatus;          // Tel (なし/必要/確認済)
  posterType?: InspectionPosterType;        // 貼紙 (なし/直接/Mail/Fax/郵送)
  posterDone?: boolean;                     // 貼紙 済フラグ (false: 未済/赤, true: 済/濃い緑)
  workNoticeType?: InspectionWorkNoticeType;// 作業届 (なし/Mail/Fax)
  workNoticeDone?: boolean;                 // 作業届 済フラグ (false: 未済/赤, true: 済/濃い緑)
  webEntryType?: InspectionWebEntryType;    // WEB入力 (なし/必要)
  webEntryDone?: boolean;                   // WEB入力 済フラグ (false: 未済/赤, true: 済/濃い緑)
  timeSlotType?: InspectionTimeSlotType;    // 時間帯区分 (時間指定/未定/AM/PM)
}

/** アイテムの時間帯区分を取得（未設定の既存データは 'custom' 扱い） */
export function getInspectionTimeSlotType(item?: {
  timeSlotType?: InspectionTimeSlotType;
  metaA?: InspectionMetaA;
}): InspectionTimeSlotType {
  return item?.timeSlotType || item?.metaA?.timeSlotType || 'custom';
}

/**
 * カレンダー登録用の開始・終了時刻を解決する
 * - 未定: 09:00〜10:00
 * - AM: 09:00〜10:00
 * - PM: 13:00〜14:00
 * - 時間指定: assignedStartTime〜assignedEndTime
 */
export function resolveCalendarTimesForItem(item: {
  timeSlotType?: InspectionTimeSlotType;
  metaA?: InspectionMetaA;
  assignedStartTime?: string;
  assignedEndTime?: string;
}): { startTime: string; endTime: string } {
  const slot = getInspectionTimeSlotType(item);
  if (slot === 'undecided' || slot === 'am') {
    return { startTime: '09:00', endTime: '10:00' };
  }
  if (slot === 'pm') {
    return { startTime: '13:00', endTime: '14:00' };
  }
  return {
    startTime: item.assignedStartTime || '09:00',
    endTime: item.assignedEndTime || '10:00',
  };
}

/** カード・一覧・詳細表示用の時間帯ラベルを生成する */
export function formatInspectionTimeLabel(
  item: {
    timeSlotType?: InspectionTimeSlotType;
    metaA?: InspectionMetaA;
    assignedStartTime?: string;
    assignedEndTime?: string;
  },
  compact = false
): string {
  const slot = getInspectionTimeSlotType(item);
  if (slot === 'undecided') return '未定';
  if (slot === 'am') return 'AM';
  if (slot === 'pm') return 'PM';
  const start = item.assignedStartTime || '09:00';
  const end = item.assignedEndTime || '10:00';
  return compact ? start : `${start} - ${end}`;
}

export interface SiteInspectionMasterEntry {
  siteCode?: string;            // 主軸キー: 現場コード
  jobNo: string;                // 最終参照の作業No（後方互換・補助）
  siteName?: string;
  metaA?: InspectionMetaA;
  lastPlacedStartTime?: string; // 例: '09:00'
  lastPlacedEndTime?: string;   // 例: '10:00'
  updatedBy?: string;
  updatedAt: string;
}

const MASTER_STORAGE_KEY = 'inspection_site_master_cache';

/** 現場コード・キー文字列の正規化（前後空白除去・全角英数→半角化） */
export function normalizeSiteCode(raw?: string | number | null): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim();
}

/** 先頭ゼロ揺れ吸収用（例: '015150' と '15150' を同一現場コードとして照合可能にする） */
function stripLeadingZeros(code: string): string {
  const stripped = code.replace(/^0+/, '');
  return stripped || code;
}

/** 保存キー決定: 現場コードを最優先し、未設定時のみ作業Noへフォールバック */
export function resolveSiteMasterKey(siteCode?: string, jobNo?: string): string {
  const normSiteCode = normalizeSiteCode(siteCode);
  if (normSiteCode) return normSiteCode;
  return normalizeSiteCode(jobNo);
}

/** 全現場の最新メタデータ＆仮配置時間マスターキャッシュを取得 */
export function getAllSiteMasters(): Record<string, SiteInspectionMasterEntry> {
  try {
    const raw = localStorage.getItem(MASTER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Failed to load site master cache:', err);
  }
  return {};
}

/** ローカルキャッシュへマスターマップを保存 */
function writeLocalSiteMasters(masters: Record<string, SiteInspectionMasterEntry>) {
  try {
    localStorage.setItem(MASTER_STORAGE_KEY, JSON.stringify(masters));
  } catch (err) {
    console.warn('Failed to write site master cache:', err);
  }
}

/**
 * 現場コード主軸でマスターを検索（先頭ゼロ揺れ・旧作業Noキーにも後方互換対応）
 */
export function findSiteMasterEntry(
  masters: Record<string, SiteInspectionMasterEntry>,
  target: { siteCode?: string; jobNo?: string }
): SiteInspectionMasterEntry | undefined {
  const normSiteCode = normalizeSiteCode(target.siteCode);
  const normJobNo = normalizeSiteCode(target.jobNo);

  // 1. 現場コード完全一致（最優先）
  if (normSiteCode && masters[normSiteCode]) {
    return masters[normSiteCode];
  }

  // 2. 現場コードの数値先頭ゼロ揺れ一致 / 旧データ（jobNoキー配下のsiteCode）からの一致
  if (normSiteCode) {
    const strippedTarget = stripLeadingZeros(normSiteCode);
    for (const [key, entry] of Object.entries(masters)) {
      if (!entry) continue;
      const entrySiteCode = normalizeSiteCode(entry.siteCode);
      if (entrySiteCode && (entrySiteCode === normSiteCode || stripLeadingZeros(entrySiteCode) === strippedTarget)) {
        return entry;
      }
      const normKey = normalizeSiteCode(key);
      if (normKey && stripLeadingZeros(normKey) === strippedTarget) {
        return entry;
      }
    }
  }

  // 3. 後方互換: 現場コードがない行や旧データ向けの作業No一致
  if (normJobNo && masters[normJobNo]) {
    return masters[normJobNo];
  }

  return undefined;
}

/**
 * サーバーから全現場マスター（現場コード主軸）を取得してローカルキャッシュへ同期する。
 * ローカルに旧ブラウザ保存分のデータが残っている場合は、現場コードキーへ正規化してサーバーへ自動移行する。
 */
export async function fetchSiteMastersFromServer(
  updatedBy?: string
): Promise<Record<string, SiteInspectionMasterEntry>> {
  const localMasters = getAllSiteMasters();

  // ローカルキャッシュを現場コード主軸に正規化（旧jobNoキーで保存されていた分もsiteCodeキーへ統合）
  const normalizedLocal: Record<string, SiteInspectionMasterEntry> = {};
  for (const [rawKey, entry] of Object.entries(localMasters)) {
    if (!entry || typeof entry !== 'object') continue;
    const key = resolveSiteMasterKey(entry.siteCode, entry.jobNo || rawKey);
    if (!key) continue;
    const prev = normalizedLocal[key];
    const prevTs = prev?.updatedAt ? Date.parse(prev.updatedAt) : 0;
    const curTs = entry.updatedAt ? Date.parse(entry.updatedAt) : 0;
    if (!prev || curTs >= prevTs) {
      normalizedLocal[key] = {
        ...entry,
        siteCode: normalizeSiteCode(entry.siteCode) || key,
        jobNo: normalizeSiteCode(entry.jobNo) || key,
      };
    }
  }

  try {
    const res = await fetch(`${API_BASE_URL}/inspection/site-masters`, {
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      writeLocalSiteMasters(normalizedLocal);
      return normalizedLocal;
    }

    const data = await res.json();
    const serverMastersRaw =
      data && data.masters && typeof data.masters === 'object' && !Array.isArray(data.masters)
        ? (data.masters as Record<string, SiteInspectionMasterEntry>)
        : {};

    const merged: Record<string, SiteInspectionMasterEntry> = {};

    // サーバー側のレコードをベースに構築
    for (const [rawKey, entry] of Object.entries(serverMastersRaw)) {
      if (!entry || typeof entry !== 'object') continue;
      const key = resolveSiteMasterKey(entry.siteCode, entry.jobNo || rawKey);
      if (!key) continue;
      merged[key] = {
        ...entry,
        siteCode: normalizeSiteCode(entry.siteCode) || key,
        jobNo: normalizeSiteCode(entry.jobNo) || key,
      };
    }

    // ローカルにのみ存在するレコード、またはローカルの方が新しいレコードを検出してサーバーへ移行
    const toMigrate: SiteInspectionMasterEntry[] = [];
    for (const [key, localEntry] of Object.entries(normalizedLocal)) {
      const serverEntry = merged[key];
      const serverTs = serverEntry?.updatedAt ? Date.parse(serverEntry.updatedAt) : 0;
      const localTs = localEntry.updatedAt ? Date.parse(localEntry.updatedAt) : 0;

      if (!serverEntry || localTs > serverTs) {
        const entryToPush: SiteInspectionMasterEntry = {
          ...localEntry,
          siteCode: normalizeSiteCode(localEntry.siteCode) || key,
          updatedBy: localEntry.updatedBy || updatedBy,
        };
        merged[key] = entryToPush;
        toMigrate.push(entryToPush);
      }
    }

    writeLocalSiteMasters(merged);

    if (toMigrate.length > 0) {
      fetch(`${API_BASE_URL}/inspection/site-masters/bulk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          entries: toMigrate,
          onlyIfNewer: true,
        }),
      }).catch((err) => {
        console.warn('Failed to migrate local site masters to server:', err);
      });
    }

    return merged;
  } catch (err) {
    console.warn('Failed to fetch site masters from server, using local cache:', err);
    writeLocalSiteMasters(normalizedLocal);
    return normalizedLocal;
  }
}

/**
 * 現場ごとの最新メタデータ＆仮配置時間マスターを保存・更新する
 * - 現場コード（siteCode）を主軸キーとして保存（現場コード未設定時のみ jobNo をキーに使用）
 * - ローカルキャッシュへ即時反映しつつ、サーバー（SQL Server & JSON）へ非同期永続化
 */
export function saveSiteMasterEntry(
  primaryKeyOrJobNo: string,
  data: {
    siteCode?: string;
    jobNo?: string;
    siteName?: string;
    metaA?: InspectionMetaA;
    lastPlacedStartTime?: string;
    lastPlacedEndTime?: string;
    updatedBy?: string;
  }
) {
  const normSiteCode = normalizeSiteCode(data.siteCode);
  const normJobNo = normalizeSiteCode(data.jobNo || (normSiteCode ? '' : primaryKeyOrJobNo));
  const masterKey = resolveSiteMasterKey(normSiteCode, normJobNo || primaryKeyOrJobNo);
  if (!masterKey) return;

  try {
    const masters = getAllSiteMasters();
    const existing =
      masters[masterKey] ||
      findSiteMasterEntry(masters, { siteCode: normSiteCode, jobNo: normJobNo || primaryKeyOrJobNo }) || {
        siteCode: normSiteCode || masterKey,
        jobNo: normJobNo || masterKey,
        updatedAt: new Date().toISOString(),
      };

    const mergedMetaA = data.metaA ? { ...(existing.metaA || {}), ...data.metaA } : existing.metaA;
    const nowIso = new Date().toISOString();

    const nextEntry: SiteInspectionMasterEntry = {
      ...existing,
      siteCode: normSiteCode || existing.siteCode || masterKey,
      jobNo: normJobNo || existing.jobNo || masterKey,
      siteName: data.siteName || existing.siteName,
      metaA: mergedMetaA,
      lastPlacedStartTime: data.lastPlacedStartTime !== undefined ? data.lastPlacedStartTime : existing.lastPlacedStartTime,
      lastPlacedEndTime: data.lastPlacedEndTime !== undefined ? data.lastPlacedEndTime : existing.lastPlacedEndTime,
      updatedBy: data.updatedBy || existing.updatedBy,
      updatedAt: nowIso,
    };

    masters[masterKey] = nextEntry;
    writeLocalSiteMasters(masters);

    // サーバー（SQL Server & JSON）へ永続同期
    fetch(`${API_BASE_URL}/inspection/site-masters`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(nextEntry),
    }).catch((err) => {
      console.warn('Failed to sync site master entry to server:', err);
    });
  } catch (err) {
    console.warn('Failed to save site master entry:', err);
  }
}

/**
 * 過去マスターから新月度アイテムへメタデータ（A）と仮配置時間を引き継ぐ
 * 【重要ルール】
 * - 現場コード（siteCode）を主軸に同一現場を判定する（未設定時のみ作業Noへフォールバック）
 * - 「済」のステータスはコピー時に元に戻り（未済・必要に戻る）、済のままコピーされるケースは絶対にない。
 * - 備考・貼紙区分・作業届区分・WEB入力区分・仮配置時間はそのまま引き継ぐ。
 */
export function applyMasterToItem(item: InspectionItem, master?: SiteInspectionMasterEntry): InspectionItem {
  const masterEntry = master || findSiteMasterEntry(getAllSiteMasters(), item);
  if (!masterEntry) return item;

  const mMeta = masterEntry.metaA;
  let newMetaA: InspectionMetaA = { ...(item.metaA || {}) };

  if (mMeta) {
    // 備考はそのまま引き継ぐ
    if (mMeta.remarks !== undefined && !newMetaA.remarks) {
      newMetaA.remarks = mMeta.remarks;
    }

    // Fax: 'sent' or 'confirmed' -> 'required' (赤), 'none' -> 'none'
    if (mMeta.faxStatus && mMeta.faxStatus !== 'none') {
      newMetaA.faxStatus = 'required';
    } else if (mMeta.faxStatus === 'none') {
      newMetaA.faxStatus = 'none';
    }

    // Mail: 'sent' or 'confirmed' -> 'required' (赤), 'none' -> 'none'
    if (mMeta.mailStatus && mMeta.mailStatus !== 'none') {
      newMetaA.mailStatus = 'required';
    } else if (mMeta.mailStatus === 'none') {
      newMetaA.mailStatus = 'none';
    }

    // Tel: 'confirmed' -> 'required' (赤), 'none' -> 'none'
    if (mMeta.telStatus && mMeta.telStatus !== 'none') {
      newMetaA.telStatus = 'required';
    } else if (mMeta.telStatus === 'none') {
      newMetaA.telStatus = 'none';
    }

    // 貼紙区分: 区分はそのまま引き継ぐが、済フラグは常に未済 (false / 赤) に戻す
    if (mMeta.posterType) {
      newMetaA.posterType = mMeta.posterType;
      newMetaA.posterDone = false;
    }

    // 作業届区分: 区分はそのまま引き継ぐが、済フラグは常に未済 (false / 赤) に戻す
    if (mMeta.workNoticeType) {
      newMetaA.workNoticeType = mMeta.workNoticeType;
      newMetaA.workNoticeDone = false;
    }

    // WEB入力: 区分はそのまま引き継ぐが、済フラグは常に未済 (false / 赤) に戻す
    if (mMeta.webEntryType) {
      newMetaA.webEntryType = mMeta.webEntryType;
      newMetaA.webEntryDone = false;
    }

    // 時間帯区分（未定/AM/PM/時間指定）を引き継ぐ
    if (mMeta.timeSlotType && !newMetaA.timeSlotType) {
      newMetaA.timeSlotType = mMeta.timeSlotType;
    }
  }

  const inheritedTimeSlotType = item.timeSlotType || newMetaA.timeSlotType;
  let assignedStartTime = item.assignedStartTime || masterEntry.lastPlacedStartTime;
  let assignedEndTime = item.assignedEndTime || masterEntry.lastPlacedEndTime;

  if (inheritedTimeSlotType === 'undecided' || inheritedTimeSlotType === 'am') {
    assignedStartTime = '09:00';
    assignedEndTime = '10:00';
  } else if (inheritedTimeSlotType === 'pm') {
    assignedStartTime = '13:00';
    assignedEndTime = '14:00';
  }

  return {
    ...item,
    metaA: newMetaA,
    timeSlotType: inheritedTimeSlotType,
    assignedStartTime,
    assignedEndTime,
  };
}

/** アイテム配列全体にマスターを適用する */
export function batchApplyMasterToItems(
  items: InspectionItem[],
  mastersOverride?: Record<string, SiteInspectionMasterEntry>
): InspectionItem[] {
  const masters = mastersOverride || getAllSiteMasters();
  return items.map((item) => applyMasterToItem(item, findSiteMasterEntry(masters, item)));
}

/**
 * 現場アイテムを複製（コピー）するヘルパー
 * - 単一アイテムの別日への複製、または他月への複製に対応
 * - 「済」フラグは全て未済（赤）にリセット
 * - Fax/Mail/Telは 'none' でなければ 'required' (赤) にリセット
 * - 変更済み時間（マスター登録時間）があればその時間を引き継ぎ、未変更（デフォルト9:00）ならデフォルト時間
 */
export function duplicateInspectionItem(
  sourceItem: InspectionItem,
  options?: {
    targetYearMonth?: string;
    newDate?: string;
    status?: 'pending' | 'placed';
  }
): InspectionItem {
  const ym = options?.targetYearMonth || sourceItem.targetYearMonth;
  const masters = getAllSiteMasters();
  const masterEntry = findSiteMasterEntry(masters, sourceItem);

  // メタデータ構築
  const srcMeta = sourceItem.metaA || {};
  const masterMeta = masterEntry?.metaA || {};

  const remarks = srcMeta.remarks !== undefined ? srcMeta.remarks : masterMeta.remarks;
  const posterType = srcMeta.posterType || masterMeta.posterType || 'none';
  const workNoticeType = srcMeta.workNoticeType || masterMeta.workNoticeType || 'none';
  const webEntryType = srcMeta.webEntryType || masterMeta.webEntryType || 'none';

  let faxStatus: InspectionFaxStatus = 'none';
  const rawFax = srcMeta.faxStatus || masterMeta.faxStatus;
  if (rawFax && rawFax !== 'none') faxStatus = 'required';

  let mailStatus: InspectionMailStatus = 'none';
  const rawMail = srcMeta.mailStatus || masterMeta.mailStatus;
  if (rawMail && rawMail !== 'none') mailStatus = 'required';

  let telStatus: InspectionTelStatus = 'none';
  const rawTel = srcMeta.telStatus || masterMeta.telStatus;
  if (rawTel && rawTel !== 'none') telStatus = 'required';

  const newMetaA: InspectionMetaA = {
    remarks,
    faxStatus,
    mailStatus,
    telStatus,
    posterType,
    posterDone: false, // 済フラグは常に未済にリセット
    workNoticeType,
    workNoticeDone: false,
    webEntryType,
    webEntryDone: false,
  };

  const inheritedTimeSlotType = sourceItem.timeSlotType || srcMeta.timeSlotType || masterMeta.timeSlotType;
  if (inheritedTimeSlotType) {
    newMetaA.timeSlotType = inheritedTimeSlotType;
  }

  // 時間引き継ぎ:
  // 時間帯区分（未定/AM/PM）があれば規定時刻を適用し、それ以外はカスタム時間を引き継ぐ
  const resolvedTimes = inheritedTimeSlotType && inheritedTimeSlotType !== 'custom'
    ? resolveCalendarTimesForItem({ timeSlotType: inheritedTimeSlotType })
    : {
        startTime: masterEntry?.lastPlacedStartTime || (sourceItem.assignedStartTime && sourceItem.assignedStartTime !== '09:00' ? sourceItem.assignedStartTime : undefined) || '09:00',
        endTime: masterEntry?.lastPlacedEndTime || (sourceItem.assignedEndTime && sourceItem.assignedEndTime !== '10:00' ? sourceItem.assignedEndTime : undefined) || '10:00',
      };

  const newStatus = options?.status !== undefined ? options.status : (options?.newDate ? 'placed' : sourceItem.status);

  return {
    ...sourceItem,
    id: `insp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    targetYearMonth: ym,
    assignedDate: options?.newDate !== undefined ? options.newDate : (options?.targetYearMonth ? undefined : sourceItem.assignedDate),
    timeSlotType: inheritedTimeSlotType,
    assignedStartTime: resolvedTimes.startTime,
    assignedEndTime: resolvedTimes.endTime,
    status: newStatus,
    metaA: newMetaA,
    isConfirmed: false,
    eventId: undefined,
  };
}

/**
 * 過去月・他月の全点検データを新月へ一括コピーする
 * @param sourceItems コピー元の点検アイテムリスト
 * @param targetYearMonth コピー先の年月 (例: '2026-09')
 * @param mode 'unassigned' (全て未配置リストとしてコピー) | 'same_day' (同日付けで仮配置してコピー)
 */
export function copyMonthInspectionSchedule(
  sourceItems: InspectionItem[],
  targetYearMonth: string,
  mode: 'unassigned' | 'same_day' = 'unassigned'
): InspectionItem[] {
  const [targetYear, targetMonth] = targetYearMonth.split('-').map(Number);
  const daysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();

  return sourceItems
    .filter(item => item.status !== 'hidden')
    .map(item => {
      let targetDate: string | undefined = undefined;

      if (mode === 'same_day' && item.assignedDate) {
        // 同じ「日」をコピー先年月にマップ (例: 2026-07-15 -> 2026-08-15)
        const dayPart = parseInt(item.assignedDate.split('-')[2], 10) || 1;
        const clampedDay = Math.min(dayPart, daysInTargetMonth);
        targetDate = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
      }

      return duplicateInspectionItem(item, {
        targetYearMonth,
        newDate: targetDate,
        status: targetDate ? 'placed' : 'pending',
      });
    });
}

export interface InspectionItem {
  id: string;
  targetYearMonth: string; // YYYY-MM (e.g., '2026-08')

  // 基本情報 (Step 2 マッピング項目)
  jobNo: string;           // 作業No
  siteName: string;        // 現場名 -> スケジュールタイトル
  address: string;         // 住所 -> 場所
  quantity: string | number; // 台数
  customerRules: string;   // 客先規則

  // 実エクセル詳細項目
  initialDate?: string;    // エクセル内の「点検日」 (YYYY-MM-DD)
  workCategory?: string;   // 作業区分 (1, 2など)
  workName?: string;       // 作業名 (自動ドア、スポットなど)
  contractNo?: string;     // 契約No
  siteCode?: string;       // 現場コード
  area?: string;           // 地区 (岐阜県岐阜市など)
  department?: string;     // 部門 (名古屋支店など)
  office?: string;         // 担当拠点
  officeId?: string;       // 担当拠点マスターID
  excelPersonName?: string; // エクセル内の「担当者名」 (鶴見茂樹など)
  conditions?: string;     // 指定条件・警告内容など

  // 専用データ (A)
  metaA?: InspectionMetaA;

  status: 'pending' | 'placed' | 'carried_over' | 'hidden' | 'registered';
  carriedOverFrom?: string; // 繰越元年月 (例: '2026-07')
  draftSavedAt?: string;    // 下書き保存日時 (ISO string)

  // 日付・時刻配置 (Step 3 & 4)
  assignedDate?: string;      // YYYY-MM-DD
  timeSlotType?: InspectionTimeSlotType; // 'custom' | 'undecided' | 'am' | 'pm'
  assignedStartTime?: string; // HH:mm
  assignedEndTime?: string;   // HH:mm

  // 担当メンバー割り当て (Step 5)
  assignedUsers?: User[];
  isConfirmed?: boolean;
  eventId?: string;
}

export interface ExcelParseDiagnostics {
  sheetName: string;
  headerRowIndex: number;        // 0-based row index in rawData
  headerRowNumber: number;       // 1-based Excel row number
  jobNoColIndex: number;         // -1 if not detected
  jobNoHeaderLabel: string;      // detected header label (original text)
  fallbackJobNoCount: number;    // count of items that fell back to W-xxxx
  sampleJobNos: string[];        // first 5 parsed jobNos
  detectedHeaders: string[];     // non-empty headers on detected header row
}

/** 仮採番の作業No（W-1005 など）かどうかを判定 */
export function isDummyJobNo(jobNo?: string | null): boolean {
  return /^W-\d+$/i.test(String(jobNo || '').trim());
}

/** ヘッダー比較用の正規化（全角→半角NFKC・空白/改行除去・末尾記号除去・小文字化） */
function normalizeHeaderLabel(raw: any): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .normalize('NFKC')
    .replace(/[\s\u3000\r\n\t]+/g, '')
    .replace(/[.．。:：]+$/g, '')
    .toLowerCase();
}

/** セルから文字列・日付・数値を欠落なく取得（表示値 w のゼロ埋め・未キャッシュ値も救済） */
function extractCellValue(cell: XLSX.CellObject | undefined): any {
  if (!cell) return '';
  if (cell.t === 'd' && cell.v instanceof Date) {
    return cell.v;
  }
  const formatted = typeof cell.w === 'string' ? cell.w.trim() : '';
  if (cell.t === 'n') {
    // ゼロ埋め数値書式（例: 01311445）は表示文字列 w を優先して先頭ゼロを保持
    if (formatted && /^0\d+$/.test(formatted)) {
      return formatted;
    }
    return cell.v !== undefined && cell.v !== null ? cell.v : formatted;
  }
  if (cell.t === 's') {
    if (cell.v !== undefined && cell.v !== null && String(cell.v).trim() !== '') {
      return String(cell.v);
    }
    return formatted;
  }
  if (cell.v !== undefined && cell.v !== null && String(cell.v).trim() !== '') {
    return cell.v;
  }
  return formatted;
}

/**
 * シートデータを全行配列に変換する堅牢リーダー
 * - cell.v だけでなく cell.w（ゼロ埋め表示値・数式表示値）も安全に救済
 * - ヘッダー帯（先頭20行）の結合セル（縦結合 A4:A5 等）を展開して取りこぼしを防止
 * - sheet['!ref'] 欠損時は従来の sheet_to_json へフォールバック
 */
function readSheetRowsRobust(sheet: XLSX.WorkSheet): { rows: any[][]; startRowOffset: number } {
  const ref = sheet['!ref'];
  if (!ref) {
    return {
      rows: XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' }),
      startRowOffset: 0,
    };
  }

  try {
    const range = XLSX.utils.decode_range(ref);
    const rowCount = range.e.r - range.s.r + 1;
    const colCount = range.e.c - range.s.c + 1;
    const rows: any[][] = Array.from({ length: rowCount }, () => Array(colCount).fill(''));

    for (let r = range.s.r; r <= range.e.r; r++) {
      const rowArr = rows[r - range.s.r];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr] as XLSX.CellObject | undefined;
        if (cell) {
          rowArr[c - range.s.c] = extractCellValue(cell);
        }
      }
    }

    // ヘッダー帯（先頭20行にかかる結合セル）を展開し、2行縦結合ヘッダー等の空セル化を防止
    const merges = sheet['!merges'] as XLSX.Range[] | undefined;
    if (Array.isArray(merges) && merges.length > 0) {
      for (const m of merges) {
        if (m.s.r > range.s.r + 20) continue;
        const srcRowIdx = m.s.r - range.s.r;
        const srcColIdx = m.s.c - range.s.c;
        if (srcRowIdx < 0 || srcRowIdx >= rowCount || srcColIdx < 0 || srcColIdx >= colCount) continue;
        const masterVal = rows[srcRowIdx][srcColIdx];
        if (masterVal === '' || masterVal === null || masterVal === undefined) continue;

        const maxR = Math.min(m.e.r, range.s.r + 20, range.e.r);
        const maxC = Math.min(m.e.c, range.e.c);
        for (let r = m.s.r; r <= maxR; r++) {
          for (let c = m.s.c; c <= maxC; c++) {
            const ri = r - range.s.r;
            const ci = c - range.s.c;
            if (ri >= 0 && ri < rowCount && ci >= 0 && ci < colCount && rows[ri][ci] === '') {
              rows[ri][ci] = masterVal;
            }
          }
        }
      }
    }

    return { rows, startRowOffset: range.s.r };
  } catch (err) {
    console.warn('readSheetRowsRobust fallback to sheet_to_json:', err);
    return {
      rows: XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' }),
      startRowOffset: 0,
    };
  }
}

/** C1 セルまたは任意のセルから「YYYY-MM」形式の対象年月を推測する (例: 2026/08 -> 2026-08) */
export function extractTargetYearMonth(sheet: XLSX.WorkSheet): string {
  try {
    const candidateCells = ['C1', 'B1', 'A1', 'D1', 'C2', 'B2'];
    for (const cellKey of candidateCells) {
      const cell = sheet[cellKey] as XLSX.CellObject | undefined;
      if (!cell) continue;

      if (cell.v instanceof Date && !isNaN(cell.v.getTime())) {
        // SheetJS の cellDates: true で生成された Date はローカル/UTCズレを防ぐため JST (+9h) 補正を含めず年月日を取得
        const y = cell.v.getFullYear();
        const m = cell.v.getMonth() + 1;
        if (y >= 2000 && y <= 2100) {
          return `${y}-${String(m).padStart(2, '0')}`;
        }
      }

      const candidates = [cell.w, cell.v].filter((v) => v !== undefined && v !== null);
      for (const val of candidates) {
        if (typeof val === 'number') {
          // Excel日付シリアル値の場合
          const dateObj = XLSX.SSF.parse_date_code(val);
          if (dateObj && dateObj.y && dateObj.m) {
            return `${dateObj.y}-${String(dateObj.m).padStart(2, '0')}`;
          }
        }
        const strVal = String(val).normalize('NFKC');
        // '2026/08' や '2026-08' や '2026年8月' を正規表現で抽出
        const match = strVal.match(/(\d{4})[年/.-]\s*(\d{1,2})/);
        if (match) {
          const year = match[1];
          const month = String(parseInt(match[2], 10)).padStart(2, '0');
          return `${year}-${month}`;
        }
      }
    }
  } catch (err) {
    console.warn('Failed to parse C1 date:', err);
  }

  // デフォルトは JST 基準の当月
  const nowJst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const year = nowJst.getUTCFullYear();
  const month = String(nowJst.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/** Excel日付シリアル値・Dateオブジェクト・文字列を YYYY-MM-DD 形式に変換するヘルパー */
function formatExcelDate(cellVal: any): string | undefined {
  if (!cellVal) return undefined;
  if (cellVal instanceof Date && !isNaN(cellVal.getTime())) {
    const y = cellVal.getFullYear();
    const m = String(cellVal.getMonth() + 1).padStart(2, '0');
    const d = String(cellVal.getDate()).padStart(2, '0');
    if (y >= 2000 && y <= 2100) {
      return `${y}-${m}-${d}`;
    }
  }
  if (typeof cellVal === 'number') {
    const dateObj = XLSX.SSF.parse_date_code(cellVal);
    if (dateObj && dateObj.y && dateObj.m && dateObj.d) {
      return `${dateObj.y}-${String(dateObj.m).padStart(2, '0')}-${String(dateObj.d).padStart(2, '0')}`;
    }
  }
  const str = String(cellVal).normalize('NFKC').trim();
  const match = str.match(/(\d{4})[年/.-]\s*(\d{1,2})[月/.-]\s*(\d{1,2})/);
  if (match) {
    return `${match[1]}-${String(parseInt(match[2], 10)).padStart(2, '0')}-${String(parseInt(match[3], 10)).padStart(2, '0')}`;
  }
  return undefined;
}

/** 作業区分に基づいて作業名を確定する（1: 点検, 2: スポット, 3: 修理） */
export function resolveWorkName(workCategory?: string | number, rawWorkName?: string): string {
  const cat = String(workCategory ?? '').trim();
  if (cat === '1' || cat.startsWith('1')) return '点検';
  if (cat === '2' || cat.startsWith('2')) return 'スポット';
  if (cat === '3' || cat.startsWith('3')) return '修理';

  if (rawWorkName) {
    const raw = rawWorkName.trim();
    if (raw === '1' || raw.startsWith('1') || raw === '点検' || raw.includes('点検') || raw === '自動ドア') return '点検';
    if (raw === '2' || raw.startsWith('2') || raw === 'スポット' || raw.includes('スポット')) return 'スポット';
    if (raw === '3' || raw.startsWith('3') || raw === '修理' || raw.includes('修理')) return '修理';
    return raw;
  }
  return '点検';
}

/** Excelファイルを読み込んで InspectionItem 配列を生成する */
export function parseInspectionExcel(
  fileBuffer: ArrayBuffer,
  allUsers: User[] = []
): {
  targetYearMonth: string;
  items: InspectionItem[];
  error?: string;
  diagnostics?: ExcelParseDiagnostics;
} {
  try {
    const workbook = XLSX.read(fileBuffer, { type: 'array', cellDates: true, cellStyles: true });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return { targetYearMonth: '', items: [], error: 'Excelファイル内にシートが見つかりません。' };
    }

    const sheet = workbook.Sheets[firstSheetName];
    const targetYearMonth = extractTargetYearMonth(sheet);

    // シートデータを全行配列に変換（結合ヘッダー展開・表示値 w 救済対応）
    const { rows: rawData, startRowOffset } = readSheetRowsRobust(sheet);
    if (!rawData || rawData.length === 0) {
      return { targetYearMonth, items: [], error: 'シートにデータが存在しません。' };
    }

    // ヘッダー行を探す（複数キーワードの一致数スコアリングで誤検出を防止）
    const headerScoreKeywords = [
      '作業no', '作業番号', '作業コード', '作業№',
      '現場名', '現場名称', '物件名',
      '現場コード', '現場cd',
      '点検日', '作業区分', '契約no', '台数', '住所', '地区',
    ];
    let headerRowIndex = -1;
    let bestScore = 0;
    let firstSingleMatchIdx = -1;

    for (let i = 0; i < Math.min(20, rawData.length); i++) {
      const row = rawData[i];
      if (!Array.isArray(row)) continue;
      let score = 0;
      let hasPrimary = false;
      for (const cell of row) {
        const norm = normalizeHeaderLabel(cell);
        if (!norm) continue;
        if (headerScoreKeywords.some((kw) => norm === kw)) {
          score += 1;
        }
        if (norm === '現場名' || norm === '作業no' || norm === '作業番号' || norm === '作業№' || norm === '現場コード') {
          hasPrimary = true;
        }
      }
      if (hasPrimary && firstSingleMatchIdx === -1) {
        firstSingleMatchIdx = i;
      }
      if (score >= 2 && score > bestScore) {
        bestScore = score;
        headerRowIndex = i;
      }
    }

    if (headerRowIndex === -1) {
      headerRowIndex = firstSingleMatchIdx !== -1 ? firstSingleMatchIdx : (rawData.length > 4 ? 4 : 0);
    }

    const rawHeaders = (rawData[headerRowIndex] as any[]).map((h) => String(h || '').trim());
    const normalizedHeaders = rawHeaders.map((h) => normalizeHeaderLabel(h));

    // 各項目の列インデックスを特定 (正規化完全一致優先、次に正規化部分一致)
    const findCol = (exactKeywords: string[], includeKeywords: string[] = []): number => {
      const normExact = exactKeywords.map((kw) => normalizeHeaderLabel(kw));
      const exactIndex = normalizedHeaders.findIndex((h) => h && normExact.some((kw) => h === kw));
      if (exactIndex !== -1) return exactIndex;
      if (includeKeywords.length > 0) {
        const normInclude = includeKeywords.map((kw) => normalizeHeaderLabel(kw));
        return normalizedHeaders.findIndex((h) => h && normInclude.some((kw) => h.includes(kw)));
      }
      return -1;
    };

    let jobNoCol = findCol(
      ['作業No', '作業番号', '作業NO', '作業№', '作業コード', '受付No', '受付番号'],
      ['作業No', '作業番号', '作業NO', '作業№', '作業コード', '受付No', '受付番号']
    );
    const dateCol = findCol(['点検日', '作業日', '予定日', '実施日'], ['点検日']);
    const workCatCol = findCol(['作業区分', '区分'], ['作業区分']);
    const workNameCol = findCol(['作業名', '作業種別', '作業内容'], ['作業名']);
    const contractNoCol = findCol(['契約No', '契約番号', '契約NO', '契約CD', '契約№'], ['契約No', '契約番号', '契約№']);
    const siteCodeCol = findCol(['現場コード', '現場CD', '現場番号'], ['現場コード', '現場CD']);
    const siteCol = findCol(['現場名', '現場名称', '物件名', '現場名/物件名'], ['現場名', '現場名称', '物件名']); // '現場' 単体での部分一致は現場コードと誤認するため除外
    const areaCol = findCol(['地区', 'エリア', '地域'], ['地区']);
    const addrCol = findCol(['住所', '所在地', '現場住所'], ['住所', '所在地']);
    const qtyCol = findCol(['台数', '数量', '台数等'], ['台数', '数量']);
    const rulesCol = findCol(['客先規則', '規則', '注意事項'], ['客先規則', '規則']);
    const cond1Col = findCol(['指定条件1', '条件1'], ['指定条件1']);
    const cond2Col = findCol(['指定条件2', '条件2'], ['指定条件2']);
    const warnCol = findCol(['警告内容', '警告'], ['警告内容']);
    const deptCol = findCol(['部門', '部門名', '部署'], ['部門名', '部門']);
    const personCol = findCol(['担当者名', '担当者'], ['担当者名', '担当者']);

    // 作業Noヘッダーの表記ゆれ・欠落時のセーフティ救済:
    // 他列と重複せず、先頭列(A列)のデータ行が 6〜10 桁の数字コード（例: 01311445）で構成されている場合はA列を作業No列として救済
    if (jobNoCol === -1) {
      const usedCols = new Set([dateCol, workCatCol, workNameCol, contractNoCol, siteCodeCol, siteCol, areaCol, addrCol, qtyCol, rulesCol, deptCol, personCol]);
      if (!usedCols.has(0)) {
        const col0Header = normalizedHeaders[0] || '';
        const isPlausibleHeader = col0Header === '' || col0Header === 'no' || col0Header === '番号' || col0Header.includes('作業') || col0Header.includes('管理no');
        if (isPlausibleHeader) {
          let numericCodeHits = 0;
          let sampled = 0;
          for (let r = headerRowIndex + 1; r < Math.min(rawData.length, headerRowIndex + 25); r++) {
            const val = normalizeSiteCode(rawData[r]?.[0]);
            if (!val) continue;
            sampled += 1;
            if (/^\d{6,10}$/.test(val)) numericCodeHits += 1;
          }
          if (sampled >= 1 && numericCodeHits / sampled >= 0.7) {
            jobNoCol = 0;
          }
        }
      }
    }

    const items: InspectionItem[] = [];
    let fallbackJobNoCount = 0;

    // データ行を順次パース
    for (let r = headerRowIndex + 1; r < rawData.length; r++) {
      const row = rawData[r] as any[];
      if (!row || row.length === 0) continue;

      const rawJobNo = jobNoCol !== -1 && row[jobNoCol] !== undefined ? normalizeSiteCode(row[jobNoCol]) : '';
      const rawSiteName = siteCol !== -1 && row[siteCol] !== undefined ? String(row[siteCol]).trim() : '';
      const rawSiteCode = siteCodeCol !== -1 && row[siteCodeCol] !== undefined ? normalizeSiteCode(row[siteCodeCol]) : '';
      const address = addrCol !== -1 && row[addrCol] !== undefined ? String(row[addrCol]).trim() : '';
      const quantity = qtyCol !== -1 && row[qtyCol] !== undefined ? String(row[qtyCol]).trim() : '1';
      const customerRules = rulesCol !== -1 && row[rulesCol] !== undefined ? String(row[rulesCol]).trim() : '';

      // 空行スキップ（現場名も作業Noもない行）
      if (!rawSiteName && !rawSiteCode && !rawJobNo) continue;

      const initialDate = dateCol !== -1 ? formatExcelDate(row[dateCol]) : undefined;
      const workCategory = workCatCol !== -1 && row[workCatCol] !== undefined ? String(row[workCatCol]).trim() : undefined;
      const rawWorkName = workNameCol !== -1 && row[workNameCol] !== undefined ? String(row[workNameCol]).trim() : undefined;
      const workName = resolveWorkName(workCategory, rawWorkName);

      const contractNo = contractNoCol !== -1 && row[contractNoCol] !== undefined ? normalizeSiteCode(row[contractNoCol]) || undefined : undefined;
      const siteCode = rawSiteCode || undefined;
      const siteName = rawSiteName || (rawSiteCode ? `現場(${rawSiteCode})` : `現場 ${r}`);
      const area = areaCol !== -1 && row[areaCol] !== undefined ? String(row[areaCol]).trim() : undefined;
      const department = deptCol !== -1 && row[deptCol] !== undefined ? String(row[deptCol]).trim() : undefined;
      const excelPersonName = personCol !== -1 && row[personCol] !== undefined ? String(row[personCol]).trim() : undefined;

      const condList = [
        cond1Col !== -1 && row[cond1Col] ? `指定1:${row[cond1Col]}` : '',
        cond2Col !== -1 && row[cond2Col] ? `指定2:${row[cond2Col]}` : '',
        warnCol !== -1 && row[warnCol] ? `警告:${row[warnCol]}` : '',
      ].filter(Boolean).join(' / ');

      // エクセル内の担当者名（例: 鶴見茂樹）とユーザーリストを自動マッチング
      let assignedUsers: User[] | undefined = undefined;
      if (excelPersonName && excelPersonName !== '.' && allUsers.length > 0) {
        const cleanName = excelPersonName.replace(/\s+/g, '');
        const matched = allUsers.filter((u) => {
          const uClean = u.name.replace(/\s+/g, '');
          return uClean === cleanName || uClean.includes(cleanName) || cleanName.includes(uClean);
        });
        if (matched.length > 0) {
          assignedUsers = matched;
        }
      }

      const resolvedJobNo = rawJobNo || `W-${1000 + r}`;
      if (!rawJobNo) {
        fallbackJobNoCount += 1;
      }

      items.push({
        id: `insp_${Date.now()}_${r}_${Math.random().toString(36).substring(2, 7)}`,
        targetYearMonth,
        siteName,
        address: address || '住所未設定',
        jobNo: resolvedJobNo,
        quantity: quantity || 1,
        customerRules: customerRules || 'なし',
        workCategory,
        workName,
        contractNo,
        siteCode,
        area,
        department,
        excelPersonName: excelPersonName !== '.' ? excelPersonName : undefined,
        conditions: condList || undefined,
        initialDate,
        assignedUsers,
        status: 'pending',
      });
    }

    // 過去同一現場コードからの最新メタデータ（A）および仮配置時間の自動引き継ぎ適用
    const finalItems = batchApplyMasterToItems(items);

    const diagnostics: ExcelParseDiagnostics = {
      sheetName: firstSheetName,
      headerRowIndex,
      headerRowNumber: headerRowIndex + startRowOffset + 1,
      jobNoColIndex: jobNoCol,
      jobNoHeaderLabel: jobNoCol !== -1 ? (rawHeaders[jobNoCol] || `(列${jobNoCol + 1})`) : '',
      fallbackJobNoCount,
      sampleJobNos: finalItems.slice(0, 5).map((it) => it.jobNo),
      detectedHeaders: rawHeaders.filter(Boolean).slice(0, 12),
    };

    return { targetYearMonth, items: finalItems, diagnostics };
  } catch (err: any) {
    console.error('Failed to parse Excel file:', err);
    return { targetYearMonth: '', items: [], error: 'Excelファイルの読み込みに失敗しました: ' + (err.message || '') };
  }
}

export type JobNoMatchReason =
  | 'exactJobNo'
  | 'siteCode+contractNo+workCat+qty'
  | 'siteCode+contractNo+workCat'
  | 'siteCode+workName+qty'
  | 'siteCode+siteName'
  | 'siteName+workName+qty'
  | 'siteName';

export interface JobNoReplacementMatch {
  existingItemId: string;
  siteName: string;
  siteCode?: string;
  workName?: string;
  quantity?: string | number;
  assignedDate?: string;
  status: InspectionItem['status'];
  oldJobNo: string;
  newJobNo: string;
  matchedBy: JobNoMatchReason;
  changed: boolean;
  eventId?: string;
}

export interface JobNoReplacementPlan {
  updatedItems: InspectionItem[];
  matches: JobNoReplacementMatch[];
  replacedCount: number;
  unchangedMatchedCount: number;
  unmatchedExisting: InspectionItem[];
  unmatchedExcel: InspectionItem[];
  calendarEventUpdates: Array<{
    itemId: string;
    eventId?: string;
    siteName: string;
    oldJobNo: string;
    newJobNo: string;
  }>;
}

function normCodeForMatch(raw?: string | number | null): string {
  const norm = normalizeSiteCode(raw);
  if (!norm) return '';
  return stripLeadingZeros(norm);
}

function normTextForMatch(raw?: string | number | null): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .toLowerCase();
}

function normQtyForMatch(raw?: string | number | null): string {
  if (raw === null || raw === undefined) return '';
  return String(raw).normalize('NFKC').trim();
}

/**
 * 既存の点検データ（仮配置・担当者・備考・確定状態）を完全に保持したまま、
 * Excelから読み込んだ正しい作業No（非ダミー）を1対1照合で安全に差し替えるプランを構築する
 */
export function buildJobNoReplacementPlan(
  existingItems: InspectionItem[],
  excelItems: InspectionItem[]
): JobNoReplacementPlan {
  // 仮採番（W-xxxx）ではない有効な作業Noを持つExcel行のみを差し替え候補にする
  const validExcelCandidates = excelItems
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => Boolean(item.jobNo && item.jobNo.trim() && !isDummyJobNo(item.jobNo)));

  const usedExcelIdx = new Set<number>();
  const matchedMap = new Map<string, { excelItem: InspectionItem; reason: JobNoMatchReason }>();

  const runPass = (
    reason: JobNoMatchReason,
    predicate: (ex: InspectionItem, xl: InspectionItem) => boolean,
    onlyExistingPredicate?: (ex: InspectionItem) => boolean
  ) => {
    for (const ex of existingItems) {
      if (matchedMap.has(ex.id)) continue;
      if (onlyExistingPredicate && !onlyExistingPredicate(ex)) continue;

      // 複数候補がある場合は現場名・点検日・地区が一致するものを優先
      const candidates = validExcelCandidates.filter(
        ({ idx, item }) => !usedExcelIdx.has(idx) && predicate(ex, item)
      );
      if (candidates.length === 0) continue;

      let chosen = candidates[0];
      if (candidates.length > 1) {
        const exName = normTextForMatch(ex.siteName);
        const exArea = normTextForMatch(ex.area);
        const exInitDate = ex.initialDate || '';
        chosen = candidates
          .map((c) => {
            let bonus = 0;
            if (exName && normTextForMatch(c.item.siteName) === exName) bonus += 4;
            if (exInitDate && c.item.initialDate === exInitDate) bonus += 2;
            if (exArea && normTextForMatch(c.item.area) === exArea) bonus += 1;
            return { c, bonus };
          })
          .sort((a, b) => b.bonus - a.bonus)[0].c;
      }

      usedExcelIdx.add(chosen.idx);
      matchedMap.set(ex.id, { excelItem: chosen.item, reason });
    }
  };

  // Pass 0: すでに正しい作業Noが入っている行は同じ作業Noと最優先でペアリング（枠の取り合い防止）
  runPass(
    'exactJobNo',
    (ex, xl) => {
      const a = normCodeForMatch(ex.jobNo);
      const b = normCodeForMatch(xl.jobNo);
      return Boolean(a && b && a === b);
    },
    (ex) => Boolean(ex.jobNo && !isDummyJobNo(ex.jobNo))
  );

  // Pass 1: 現場コード + 契約No + 作業区分 + 台数
  runPass('siteCode+contractNo+workCat+qty', (ex, xl) => {
    const scA = normCodeForMatch(ex.siteCode);
    const scB = normCodeForMatch(xl.siteCode);
    const cnA = normCodeForMatch(ex.contractNo);
    const cnB = normCodeForMatch(xl.contractNo);
    const wcA = normTextForMatch(ex.workCategory || ex.workName);
    const wcB = normTextForMatch(xl.workCategory || xl.workName);
    const qA = normQtyForMatch(ex.quantity);
    const qB = normQtyForMatch(xl.quantity);
    return Boolean(scA && scA === scB && cnA && cnA === cnB && wcA && wcA === wcB && qA && qA === qB);
  });

  // Pass 2: 現場コード + 契約No + 作業区分/作業名
  runPass('siteCode+contractNo+workCat', (ex, xl) => {
    const scA = normCodeForMatch(ex.siteCode);
    const scB = normCodeForMatch(xl.siteCode);
    const cnA = normCodeForMatch(ex.contractNo);
    const cnB = normCodeForMatch(xl.contractNo);
    const wnA = normTextForMatch(ex.workName);
    const wnB = normTextForMatch(xl.workName);
    return Boolean(scA && scA === scB && cnA && cnA === cnB && (!wnA || !wnB || wnA === wnB));
  });

  // Pass 3: 現場コード + 作業名 + 台数
  runPass('siteCode+workName+qty', (ex, xl) => {
    const scA = normCodeForMatch(ex.siteCode);
    const scB = normCodeForMatch(xl.siteCode);
    const wnA = normTextForMatch(ex.workName);
    const wnB = normTextForMatch(xl.workName);
    const qA = normQtyForMatch(ex.quantity);
    const qB = normQtyForMatch(xl.quantity);
    return Boolean(scA && scA === scB && wnA && wnA === wnB && qA && qA === qB);
  });

  // Pass 4: 現場コード + 現場名
  runPass('siteCode+siteName', (ex, xl) => {
    const scA = normCodeForMatch(ex.siteCode);
    const scB = normCodeForMatch(xl.siteCode);
    const snA = normTextForMatch(ex.siteName);
    const snB = normTextForMatch(xl.siteName);
    return Boolean(scA && scA === scB && (!snA || !snB || snA === snB));
  });

  // Pass 5: 現場名 + 作業名 + 台数（現場コード欠落時のフォールバック）
  runPass('siteName+workName+qty', (ex, xl) => {
    const snA = normTextForMatch(ex.siteName);
    const snB = normTextForMatch(xl.siteName);
    const wnA = normTextForMatch(ex.workName);
    const wnB = normTextForMatch(xl.workName);
    const qA = normQtyForMatch(ex.quantity);
    const qB = normQtyForMatch(xl.quantity);
    return Boolean(snA && snA === snB && wnA && wnA === wnB && qA && qA === qB);
  });

  // Pass 6: 現場名のみ（最終フォールバック）
  runPass('siteName', (ex, xl) => {
    const snA = normTextForMatch(ex.siteName);
    const snB = normTextForMatch(xl.siteName);
    return Boolean(snA && snA === snB);
  });

  const matches: JobNoReplacementMatch[] = [];
  const unmatchedExisting: InspectionItem[] = [];
  const calendarEventUpdates: JobNoReplacementPlan['calendarEventUpdates'] = [];
  let replacedCount = 0;
  let unchangedMatchedCount = 0;

  const updatedItems = existingItems.map((ex) => {
    const hit = matchedMap.get(ex.id);
    if (!hit) {
      unmatchedExisting.push(ex);
      return ex;
    }

    const oldJobNo = String(ex.jobNo || '').trim();
    const newJobNo = String(hit.excelItem.jobNo || '').trim();
    const changed = oldJobNo !== newJobNo;

    if (changed) {
      replacedCount += 1;
      if (ex.status === 'registered' || ex.eventId) {
        calendarEventUpdates.push({
          itemId: ex.id,
          eventId: ex.eventId,
          siteName: ex.siteName,
          oldJobNo,
          newJobNo,
        });
      }
    } else {
      unchangedMatchedCount += 1;
    }

    matches.push({
      existingItemId: ex.id,
      siteName: ex.siteName,
      siteCode: ex.siteCode || hit.excelItem.siteCode,
      workName: ex.workName,
      quantity: ex.quantity,
      assignedDate: ex.assignedDate,
      status: ex.status,
      oldJobNo,
      newJobNo,
      matchedBy: hit.reason,
      changed,
      eventId: ex.eventId,
    });

    return {
      ...ex,
      jobNo: newJobNo,
      siteCode: ex.siteCode || hit.excelItem.siteCode,
      contractNo: ex.contractNo || hit.excelItem.contractNo,
      draftSavedAt: new Date().toISOString(),
    };
  });

  const unmatchedExcel = excelItems.filter((_, idx) => !usedExcelIdx.has(idx));

  return {
    updatedItems,
    matches,
    replacedCount,
    unchangedMatchedCount,
    unmatchedExisting,
    unmatchedExcel,
    calendarEventUpdates,
  };
}


/** 実データと同じ26列フォーマットのサンプルExcelファイルを生成・ダウンロードする */
export function generateSampleInspectionExcel(targetYearMonth: string = '2026-08') {
  const [yearStr, monthStr] = targetYearMonth.split('-');
  const displayYearMonth = `${yearStr}/${monthStr.padStart(2, '0')}`;

  const headers = [
    '作業No', '点検日', '開始時間', '終了時間', '作業区分', '作業名', '契約No', '現場コード', '現場名',
    '地区', '住所', '台数', '客先規則', '指定条件1', '指定条件2', '警告内容', '調整内容',
    '確定', '複数人現場', '部門コード', '部門', '協力会社コード', '協力会社', '担当者コード', '担当者名', 'その他担当者'
  ];

  const wsData: any[][] = [
    ['', '点検月', displayYearMonth], // Row 1: B1: 点検月, C1: 2026/08
    [],
    [],
    [],
    headers, // Row 5: 26列ヘッダー
    ['01287504', '2026/08/01', '', '', '2', 'スポット', '00001505', '015150', '●ボヌール六条南', '岐阜県岐阜市', '岐阜県岐阜市六条南1丁目8-11', '1', 'スポット 点検先(いつも21,000円)', '', '', '', '', '確定', '', 'T0701', '名古屋支店', '', '', '00308', '.', ''],
    ['01287504', '', '', '', '1', '自動ドア', '00001505', '015150', '●ボヌール六条南', '岐阜県岐阜市', '岐阜県岐阜市六条南1丁目8-11', '1', 'スポット 点検先(いつも21,000円)', '', '', '', '', '', '', 'T0701', '名古屋支店', '', '', '00246', '鶴見茂樹', ''],
    ['01287505', '2026/08/01', '', '', '1', '自動ドア', '00000971', '013925', 'サンプレミアム', '岐阜県岐阜市', '岐阜県岐阜市吉野町4丁目21番地', '1', 'かんぜん委託(今月行って下さい)', '', '', '', '', '確定', '', 'T0701', '名古屋支店', '', '', '00246', '鶴見茂樹', ''],
    ['01287508', '2026/08/01', '', '', '1', '自動ドア', '00001262', '112211', '岐阜スカイウイング３７', '岐阜県岐阜市', '岐阜県岐阜市吉野町6丁目31', '3', '作業届2か所に送る(現地・ハイ)', '', '', '', '', '確定', '', 'T0701', '名古屋支店', '', '', '00308', '.', ''],
    ['01287506', '2026/08/01', '', '', '1', '自動ドア', '00001174', '112211', '岐阜スカイウイング３７', '岐阜県岐阜市', '岐阜県岐阜市吉野町6丁目31', '4', '貼紙FAX', '', '', '', '', '確定', '', 'T0701', '名古屋支店', '', '', '00246', '鶴見茂樹', ''],
    ['01287510', '2026/08/02', '', '', '1', '自動ドア', '00001880', '016520', '名駅セントラルタワー', '愛知県名古屋市', '愛知県名古屋市中村区名駅1-1-4', '12', 'ヘルメット着用、17時撤収厳守', '', '', '', '', '確定', '', 'T0701', '名古屋支店', '', '', '00101', '山田太郎', ''],
    ['01287512', '2026/08/03', '', '', '1', '自動ドア', '00002100', '017830', '栄スクエアモール', '愛知県名古屋市', '愛知県名古屋市中区栄3-5-1', '8', '入館時防災センターにて手続き', '', '', '', '', '確定', '', 'T0701', '名古屋支店', '', '', '00102', '鈴木一郎', ''],
    ['01287515', '2026/08/04', '', '', '2', 'スポット', '00002340', '018900', '伏見ファーストプラザ', '愛知県名古屋市', '愛知県名古屋市中区錦2-12-8', '5', 'エレベーター使用時養生必須', '', '', '', '', '', '', 'T0701', '名古屋支店', '', '', '00246', '鶴見茂樹', ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(wsData);

  ws['!cols'] = [
    { wch: 12 }, // 作業No
    { wch: 12 }, // 点検日
    { wch: 10 }, // 開始時間
    { wch: 10 }, // 終了時間
    { wch: 10 }, // 作業区分
    { wch: 12 }, // 作業名
    { wch: 12 }, // 契約No
    { wch: 12 }, // 現場コード
    { wch: 26 }, // 現場名
    { wch: 16 }, // 地区
    { wch: 36 }, // 住所
    { wch: 6 },  // 台数
    { wch: 34 }, // 客先規則
    { wch: 12 }, // 指定条件1
    { wch: 12 }, // 指定条件2
    { wch: 12 }, // 警告内容
    { wch: 12 }, // 調整内容
    { wch: 8 },  // 確定
    { wch: 12 }, // 複数人現場
    { wch: 10 }, // 部門コード
    { wch: 14 }, // 部門
    { wch: 14 }, // 協力会社コード
    { wch: 14 }, // 協力会社
    { wch: 12 }, // 担当者コード
    { wch: 14 }, // 担当者名
    { wch: 14 }, // その他担当者
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '点検予定リスト');
  XLSX.writeFile(wb, `点検月_${targetYearMonth.replace('-', '_')}.xlsx`);
}

/** 実画像通りのデモデータを生成する */
export function generateDemoInspectionItems(targetYearMonth: string = '2026-08', allUsers: User[] = []): InspectionItem[] {
  const sampleRows = [
    { jobNo: '01287504', siteName: '●ボヌール六条南', siteCode: '015150', contractNo: '00001505', workCategory: '2', workName: 'スポット', area: '岐阜県岐阜市', address: '岐阜県岐阜市六条南1丁目8-11', quantity: '1', customerRules: 'スポット 点検先(いつも21,000円)', department: '名古屋支店', excelPersonName: '鶴見茂樹' },
    { jobNo: '01287505', siteName: 'サンプレミアム', siteCode: '013925', contractNo: '00000971', workCategory: '1', workName: '点検', area: '岐阜県岐阜市', address: '岐阜県岐阜市吉野町4丁目21番地', quantity: '1', customerRules: 'かんぜん委託(今月行って下さい)', department: '名古屋支店', excelPersonName: '鶴見茂樹' },
    { jobNo: '01287508', siteName: '岐阜スカイウイング３７', siteCode: '112211', contractNo: '00001262', workCategory: '1', workName: '点検', area: '岐阜県岐阜市', address: '岐阜県岐阜市吉野町6丁目31', quantity: '3', customerRules: '作業届2か所に送る(現地・ハイ)', department: '名古屋支店', excelPersonName: '鶴見茂樹' },
    { jobNo: '01287506', siteName: '岐阜スカイウイング３７', siteCode: '112211', contractNo: '00001174', workCategory: '1', workName: '点検', area: '岐阜県岐阜市', address: '岐阜県岐阜市吉野町6丁目31', quantity: '4', customerRules: '貼紙FAX', department: '名古屋支店', excelPersonName: '鶴見茂樹' },
    { jobNo: '01287510', siteName: '名駅セントラルタワー', siteCode: '016520', contractNo: '00001880', workCategory: '1', workName: '点検', area: '愛知県名古屋市', address: '愛知県名古屋市中村区名駅1-1-4', quantity: '12', customerRules: 'ヘルメット着用、17時撤収厳守', department: '名古屋支店', excelPersonName: '山田太郎' },
    { jobNo: '01287512', siteName: '栄スクエアモール', siteCode: '017830', contractNo: '00002100', workCategory: '1', workName: '点検', area: '愛知県名古屋市', address: '愛知県名古屋市中区栄3-5-1', quantity: '8', customerRules: '入館時防災センターにて手続き必要', department: '名古屋支店', excelPersonName: '鈴木一郎' },
    { jobNo: '01287515', siteName: '伏見ファーストプラザ', siteCode: '018900', contractNo: '00002340', workCategory: '2', workName: 'スポット', area: '愛知県名古屋市', address: '愛知県名古屋市中区錦2-12-8', quantity: '5', customerRules: 'エレベーター使用時養生必須', department: '名古屋支店', excelPersonName: '鶴見茂樹' },
    { jobNo: '01287518', siteName: '千種ガーデンハイツ', siteCode: '019440', contractNo: '00002560', workCategory: '3', workName: '修理', area: '愛知県名古屋市', address: '愛知県名古屋市千種区葵3-15-22', quantity: '16', customerRules: '住人に事前チラシ配布済み', department: '名古屋支店', excelPersonName: '山田太郎' },
  ];

  return sampleRows.map((item, idx) => {
    let assignedUsers: User[] | undefined = undefined;
    if (item.excelPersonName && allUsers.length > 0) {
      const matched = allUsers.filter((u) => u.name.includes(item.excelPersonName));
      if (matched.length > 0) assignedUsers = matched;
    }

    // デモ用サンプルメタデータ (A)
    let sampleMeta: InspectionMetaA | undefined = undefined;
    if (idx === 0) {
      sampleMeta = {
        remarks: '管理人室で鍵受取。作業完了後にサイン必須。',
        faxStatus: 'sent',
        posterType: 'direct',
      };
    } else if (idx === 1) {
      sampleMeta = {
        remarks: '今月中に必ず点検実施のこと。',
        telStatus: 'required',
        workNoticeType: 'mail',
      };
    } else if (idx === 2) {
      sampleMeta = {
        remarks: '作業届2箇所へ送付（現地・ハイ）。',
        mailStatus: 'required',
        workNoticeType: 'fax',
        webEntryType: 'required',
      };
    } else if (idx === 3) {
      sampleMeta = {
        remarks: '貼紙FAX送付済み。',
        faxStatus: 'confirmed',
        posterType: 'fax',
      };
    }

    return {
      id: `demo_${Date.now()}_${idx}`,
      targetYearMonth,
      siteName: item.siteName,
      address: item.address,
      jobNo: item.jobNo,
      quantity: item.quantity,
      customerRules: item.customerRules,
      workCategory: item.workCategory,
      workName: item.workName,
      contractNo: item.contractNo,
      siteCode: item.siteCode,
      area: item.area,
      department: item.department,
      excelPersonName: item.excelPersonName,
      metaA: sampleMeta,
      assignedUsers,
      status: 'pending',
    };
  });
}

/**
 * 添付画像（点検予定表）と全く同じ書式・レイアウトのExcel（マトリクスカレンダー形式）を出力する
 */
export async function exportInspectionCalendarMatrixToExcel(
  items: InspectionItem[],
  targetYearMonth: string // 例: '2026-10'
): Promise<void> {
  const [yearStr, monthStr] = targetYearMonth.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10); // 1-12

  // 対象月の日数を取得
  const daysInMonth = new Date(year, month, 0).getDate();

  const workbook = new ExcelJS.Workbook();
  workbook.creator = '寺岡オートドアSNS';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet('点検予定表', {
    views: [{ showGridLines: true, state: 'frozen', xSplit: 2, ySplit: 1 }]
  });

  // 列定義 (A: 日付, B: 曜日, C〜: 各案件)
  worksheet.columns = [
    { header: '日付', key: 'date', width: 14 },
    { header: '曜日', key: 'dayOfWeek', width: 6 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
    { width: 34 }
  ];

  // ヘッダー行のスタイリング (Row 1)
  const headerRow = worksheet.getRow(1);
  headerRow.height = 24;
  headerRow.font = { name: 'Meiryo', size: 10, bold: true, color: { argb: 'FF000000' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
  
  headerRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  headerRow.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  
  for (let c = 1; c <= 20; c++) {
    const cell = headerRow.getCell(c);
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF000000' } },
      bottom: { style: 'double', color: { argb: 'FF000000' } },
      left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      right: { style: 'thin', color: { argb: 'FFD9D9D9' } }
    };
  }

  const DAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'];

  // 日付ごとの行を生成 (1日〜末日)
  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(year, month - 1, d);
    const dayOfWeekIdx = dateObj.getDay();
    const dayOfWeekStr = DAY_NAMES[dayOfWeekIdx];

    const dayPad = String(d).padStart(2, '0');
    const monthPad = String(month).padStart(2, '0');
    const ymd = `${year}-${monthPad}-${dayPad}`;
    const dateDisplay = `${year}/${month}/${d}`;

    const row = worksheet.addRow([]);
    row.height = 70; // 案件が改行で入るため十分な高さを確保

    const cellDate = row.getCell(1);
    const cellDay = row.getCell(2);

    cellDate.value = dateDisplay;
    cellDate.font = { name: 'Meiryo', size: 9, bold: true };
    cellDate.alignment = { vertical: 'middle', horizontal: 'center' };

    cellDay.value = dayOfWeekStr;
    cellDay.font = { name: 'Meiryo', size: 9, bold: true };
    cellDay.alignment = { vertical: 'middle', horizontal: 'center' };

    // 土日祝日の背景色・フォント色
    if (dayOfWeekIdx === 6) {
      // 土曜日（薄い青/水色）
      cellDate.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      cellDay.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FA' } };
      cellDay.font = { name: 'Meiryo', size: 9, bold: true, color: { argb: 'FF002060' } };
    } else if (dayOfWeekIdx === 0) {
      // 日曜日（薄いピンク）
      cellDate.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };
      cellDay.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };
      cellDay.font = { name: 'Meiryo', size: 9, bold: true, color: { argb: 'FFC00000' } };
    } else {
      // 平日
      cellDate.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      cellDay.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    }

    cellDate.border = {
      top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      left: { style: 'medium', color: { argb: 'FF002060' } },
      right: { style: 'thin', color: { argb: 'FFBFBFBF' } }
    };
    cellDay.border = {
      top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      right: { style: 'medium', color: { argb: 'FF002060' } }
    };

    // この日の点検案件を抽出・ソート (assignedDate または initialDate が一致するもの)
    const dayItems = items.filter(it => {
      const dVal = it.assignedDate || it.initialDate;
      return dVal === ymd || dVal === `${year}/${monthPad}/${dayPad}` || dVal === `${year}/${month}/${d}`;
    });
    dayItems.sort((a, b) => (a.assignedStartTime || '99:99').localeCompare(b.assignedStartTime || '99:99'));

    // 各案件をセルに書き込む
    dayItems.forEach((item, idx) => {
      const colIdx = 3 + idx;
      const cell = row.getCell(colIdx);

      // テキスト行の構築
      const lines: string[] = [];

      // 1行目: 物件名 + 時間帯（未定/AM/PM/時刻） + 台数 + 地区
      const slotType = getInspectionTimeSlotType(item);
      const timeStr = slotType === 'undecided'
        ? '未定'
        : slotType === 'am'
        ? 'AM'
        : slotType === 'pm'
        ? 'PM'
        : (item.assignedStartTime ? (item.assignedEndTime ? `${item.assignedStartTime}〜${item.assignedEndTime}` : item.assignedStartTime) : '');
      const qtyStr = item.quantity ? `${item.quantity}台` : '';
      const areaStr = item.area ? `${item.area}` : '';
      const line1 = [item.siteName, timeStr, qtyStr, areaStr].filter(Boolean).join(' ');
      lines.push(line1);

      // 2行目: 貼紙ステータス
      if (item.metaA?.posterType && item.metaA.posterType !== 'none') {
        const typeLabel = item.metaA.posterType === 'direct' ? '行く' :
                          item.metaA.posterType === 'mail' ? '郵送' :
                          item.metaA.posterType === 'fax' ? 'FAX' :
                          item.metaA.posterType === 'postal' || item.metaA.posterType === 'post' ? '郵送' : item.metaA.posterType;
        const doneLabel = item.metaA.posterDone ? '済' : '(未)';
        lines.push(`貼紙${typeLabel}${doneLabel}`);
      }

      // 3行目: 作業届・WEB入力・連絡
      const subNotes: string[] = [];
      if (item.metaA?.webEntryType && item.metaA.webEntryType !== 'none') {
        subNotes.push(`WEB入力${item.metaA.webEntryDone ? '済' : '(未)'}`);
      }
      if (item.metaA?.workNoticeType && item.metaA.workNoticeType !== 'none') {
        const wnLabel = item.metaA.workNoticeType === 'mail' ? 'メール' : 'FAX';
        subNotes.push(`作業届${wnLabel}${item.metaA.workNoticeDone ? '済' : '(未)'}`);
      }
      if (item.metaA?.mailStatus && item.metaA.mailStatus !== 'none') {
        subNotes.push(`日程メール${item.metaA.mailStatus === 'sent' || item.metaA.mailStatus === 'confirmed' ? '済' : ''}`);
      }
      if (item.metaA?.faxStatus && item.metaA.faxStatus !== 'none') {
        subNotes.push(`日程FAX${item.metaA.faxStatus === 'sent' || item.metaA.faxStatus === 'confirmed' ? '済' : ''}`);
      }
      if (subNotes.length > 0) {
        lines.push(subNotes.join(' '));
      }

      // 4行目: 備考・客先規則・特記事項
      if (item.metaA?.remarks) {
        lines.push(item.metaA.remarks);
      } else if (item.customerRules) {
        lines.push(item.customerRules);
      }

      cell.value = lines.join('\n');
      cell.font = { name: 'Meiryo', size: 9 };
      cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };

      // 背景色の判定
      // 「土曜希望」「要確認」「注意」など、特記事項がある案件はオレンジ・黄色背景
      const isHighlighted = (item.customerRules && (item.customerRules.includes('土曜') || item.customerRules.includes('希望') || item.customerRules.includes('確認'))) ||
                            (item.metaA?.remarks && (item.metaA.remarks.includes('土曜') || item.metaA.remarks.includes('希望') || item.metaA.remarks.includes('注意') || item.metaA.remarks.includes('確認')));

      if (isHighlighted) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC000' } }; // 明るいオレンジ/黄色
        cell.font = { name: 'Meiryo', size: 9, bold: true, color: { argb: 'FF000000' } };
      } else {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }

      cell.border = {
        top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        right: { style: 'thin', color: { argb: 'FFBFBFBF' } }
      };
    });
  }

  // ファイル生成・ダウンロード
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `点検予定表_${targetYearMonth.replace('-', '_')}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}

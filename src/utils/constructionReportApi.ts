import { API_BASE_URL } from '../config/api';
import { CalendarEvent } from '../types';
import { Site, SiteMainPart, SiteStatus } from '../types/site';
import {
  ConstructionDailyReportData,
  ConstructionEgProgressEntry,
  ConstructionEgStepMaster,
  ConstructionReportFieldMaster,
  ConstructionReportMasterConfig,
  ConstructionStepColor,
  SiteConstructionProgressSummary,
  SiteEgAggregatedProgress,
} from '../types/constructionReport';

const CONFIG_STORAGE_KEY = 'teranago_construction_report_master_config_v1';
const LOCAL_REPORTS_PROGRESS_KEY = 'teranago_construction_report_progress_records_v1';

export const CONSTRUCTION_PROGRESS_UPDATED_EVENT = 'construction_progress_updated';

/**
 * デフォルトEG工程ステップ（管理画面から自由に追加・並び替え・名称変更可能）
 */
export function createDefaultEgSteps(): ConstructionEgStepMaster[] {
  return [
    {
      id: 'step-unstarted',
      code: 'unstarted',
      label: '未着手',
      shortLabel: '未着手',
      order: 0,
      color: 'slate',
      isCompletedStep: false,
      isInspectedStep: false,
      isActive: true,
    },
    {
      id: 'step-primary',
      code: 'primary',
      label: '一次工事（枠・本体）',
      shortLabel: '一次',
      order: 10,
      color: 'amber',
      isCompletedStep: false,
      isInspectedStep: false,
      isActive: true,
    },
    {
      id: 'step-wiring',
      code: 'wiring',
      label: '配線・センサー',
      shortLabel: '配線',
      order: 20,
      color: 'sky',
      isCompletedStep: false,
      isInspectedStep: false,
      isActive: true,
    },
    {
      id: 'step-hanging',
      code: 'hanging_adjust',
      label: '建具吊込・調整',
      shortLabel: '吊込・調整',
      order: 30,
      color: 'indigo',
      isCompletedStep: false,
      isInspectedStep: false,
      isActive: true,
    },
    {
      id: 'step-completed',
      code: 'completed',
      label: '施工完了',
      shortLabel: '施工完了',
      order: 40,
      color: 'emerald',
      isCompletedStep: true,
      isInspectedStep: false,
      isActive: true,
    },
    {
      id: 'step-inspected',
      code: 'inspected',
      label: '自主検査済',
      shortLabel: '検査済',
      order: 50,
      color: 'teal',
      isCompletedStep: true,
      isInspectedStep: true,
      isActive: true,
    },
  ];
}

/**
 * デフォルト工務日報 入力項目マスター（管理画面から自由に追加・ON/OFF・並び替え可能）
 */
export function createDefaultReportFields(): ConstructionReportFieldMaster[] {
  return [
    {
      id: 'fld-direct-go-return',
      key: 'directGoReturn',
      label: '直行・直帰',
      section: 'header',
      fieldType: 'checkbox',
      required: false,
      isActive: true,
      isSystem: true,
      order: 10,
    },
    {
      id: 'fld-mileage',
      key: 'mileageKm',
      label: '走行距離',
      section: 'header',
      fieldType: 'number',
      unit: 'km',
      placeholder: '例: 45',
      required: false,
      isActive: true,
      isSystem: true,
      order: 20,
    },
    {
      id: 'fld-safety-check',
      key: 'safetyCheck',
      label: 'KY・安全確認実施',
      section: 'header',
      fieldType: 'checkbox',
      required: false,
      isActive: true,
      isSystem: true,
      order: 30,
    },
    {
      id: 'fld-weather',
      key: 'weather',
      label: '現場天候',
      section: 'site',
      fieldType: 'select',
      options: ['晴れ', '曇り', '雨', '雪', '屋内'],
      required: false,
      isActive: true,
      isSystem: true,
      order: 10,
    },
    {
      id: 'fld-material-note',
      key: 'materialNote',
      label: '持出資材・不足部材メモ',
      section: 'site',
      fieldType: 'text',
      placeholder: '使用部材・不足部材など',
      required: false,
      isActive: true,
      isSystem: true,
      order: 20,
    },
    {
      id: 'fld-handover-note',
      key: 'handoverNote',
      label: '次回入場者への申し送り',
      section: 'site',
      fieldType: 'textarea',
      placeholder: '現場鍵・駐車位置・残作業の注意点など',
      required: false,
      isActive: true,
      isSystem: true,
      order: 30,
    },
    {
      id: 'fld-eg-remaining-note',
      key: 'remainingNote',
      label: 'EG作業メモ・残作業内容',
      section: 'eg',
      fieldType: 'text',
      placeholder: '例: センサー位置微調整のみ残',
      required: false,
      isActive: true,
      isSystem: true,
      order: 10,
    },
  ];
}

export function createDefaultConstructionMasterConfig(): ConstructionReportMasterConfig {
  return {
    egSteps: createDefaultEgSteps(),
    fields: createDefaultReportFields(),
    defaultBreakHours: '1:00',
  };
}

export function getStepBadgeClasses(color?: ConstructionStepColor): string {
  switch (color) {
    case 'amber':
      return 'bg-amber-50 text-amber-800 border-amber-300';
    case 'sky':
      return 'bg-sky-50 text-sky-800 border-sky-300';
    case 'indigo':
      return 'bg-indigo-50 text-indigo-800 border-indigo-300';
    case 'emerald':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300';
    case 'teal':
      return 'bg-teal-50 text-teal-800 border-teal-300';
    case 'rose':
      return 'bg-rose-50 text-rose-800 border-rose-300';
    case 'violet':
      return 'bg-violet-50 text-violet-800 border-violet-300';
    case 'slate':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-300';
  }
}

export function normalizeMasterConfig(raw?: Partial<ConstructionReportMasterConfig> | null): ConstructionReportMasterConfig {
  const defaults = createDefaultConstructionMasterConfig();
  if (!raw || typeof raw !== 'object') return defaults;

  const egSteps =
    Array.isArray(raw.egSteps) && raw.egSteps.length > 0
      ? [...raw.egSteps].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : defaults.egSteps;

  const fields =
    Array.isArray(raw.fields) && raw.fields.length > 0
      ? [...raw.fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : defaults.fields;

  return {
    egSteps,
    fields,
    defaultBreakHours: raw.defaultBreakHours || defaults.defaultBreakHours,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

/**
 * 工務日報マスター設定を取得（API優先・未実装/404時はlocalStorageキャッシュへ安全フォールバック）
 */
export async function fetchConstructionReportMasterConfig(): Promise<ConstructionReportMasterConfig> {
  try {
    const res = await fetch(`${API_BASE_URL}/construction-reports/config`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      const normalized = normalizeMasterConfig(data?.config || data);
      try {
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        /* noop */
      }
      return normalized;
    }
  } catch {
    /* fallback to local */
  }

  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      return normalizeMasterConfig(JSON.parse(raw));
    }
  } catch {
    /* noop */
  }
  return createDefaultConstructionMasterConfig();
}

/**
 * 工務日報マスター設定を保存（API保存＋localStorage同期）
 */
export async function saveConstructionReportMasterConfig(
  config: ConstructionReportMasterConfig
): Promise<{ ok: boolean; syncedToServer: boolean; config: ConstructionReportMasterConfig }> {
  const normalized = normalizeMasterConfig({
    ...config,
    updatedAt: new Date().toISOString(),
  });
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    /* noop */
  }

  try {
    const res = await fetch(`${API_BASE_URL}/construction-reports/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(normalized),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const saved = normalizeMasterConfig(data?.config || normalized);
      try {
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(saved));
      } catch {
        /* noop */
      }
      return { ok: true, syncedToServer: true, config: saved };
    }
  } catch {
    /* fallback */
  }

  return { ok: true, syncedToServer: false, config: normalized };
}

/**
 * 全EGの進捗とステップマスターから現場全体の施工ステータスを自動計算する
 */
export function computeAutoSiteStatusFromEgProgress(
  mainParts: SiteMainPart[],
  egProgressMap: Record<string, { latestStepCode: string; hasRemainingWork?: boolean }>,
  egSteps: ConstructionEgStepMaster[],
  hasScheduledEvents = false
): { status: SiteStatus; completedCount: number; totalCount: number } {
  const stepByCode = new Map(egSteps.map((s) => [s.code, s]));
  const totalCount = mainParts.length;
  if (totalCount === 0) {
    const entries = Object.values(egProgressMap);
    if (entries.length === 0) {
      return { status: hasScheduledEvents ? 'scheduled' : 'not_started', completedCount: 0, totalCount: 0 };
    }
    const allDone = entries.every((e) => {
      const st = stepByCode.get(e.latestStepCode);
      return Boolean(st?.isCompletedStep) && !e.hasRemainingWork;
    });
    const anyStarted = entries.some((e) => {
      const st = stepByCode.get(e.latestStepCode);
      return (st?.order ?? 0) > 0;
    });
    return {
      status: allDone ? 'completed' : anyStarted ? 'in_progress' : hasScheduledEvents ? 'scheduled' : 'not_started',
      completedCount: entries.filter((e) => Boolean(stepByCode.get(e.latestStepCode)?.isCompletedStep) && !e.hasRemainingWork).length,
      totalCount: entries.length,
    };
  }

  let completedCount = 0;
  let startedCount = 0;

  for (const part of mainParts) {
    const agg = egProgressMap[part.id];
    if (agg) {
      const step = stepByCode.get(agg.latestStepCode);
      const order = step?.order ?? 0;
      if (step?.isCompletedStep && !agg.hasRemainingWork) {
        completedCount += 1;
        startedCount += 1;
      } else if (order > 0 || agg.hasRemainingWork) {
        startedCount += 1;
      }
    } else if (part.status === 'constructed' || part.status === 'inspected') {
      // 既存現場データとの後方互換
      completedCount += 1;
      startedCount += 1;
    }
  }

  if (completedCount >= totalCount) {
    return { status: 'completed', completedCount, totalCount };
  }
  if (startedCount > 0) {
    return { status: 'in_progress', completedCount, totalCount };
  }
  return { status: hasScheduledEvents ? 'scheduled' : 'not_started', completedCount: 0, totalCount };
}

// ============================================================
// ローカルフォールバック集約ストア（バックエンド未デプロイ時も下書き保存→現場管理即時反映を成立させる）
// ============================================================
interface StoredReportProgressSnapshot {
  reportId: string;
  workDate: string;
  workerId: string;
  workerName: string;
  updatedAt: string;
  siteBlocks: Array<{
    siteId: string;
    statusMode: 'auto' | 'manual';
    manualSiteStatus?: SiteStatus;
    effectiveSiteStatus: SiteStatus;
    egEntries: ConstructionEgProgressEntry[];
  }>;
}

function loadLocalProgressRecords(): Record<string, StoredReportProgressSnapshot> {
  try {
    const raw = localStorage.getItem(LOCAL_REPORTS_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalProgressRecords(records: Record<string, StoredReportProgressSnapshot>): void {
  try {
    localStorage.setItem(LOCAL_REPORTS_PROGRESS_KEY, JSON.stringify(records));
  } catch {
    /* noop */
  }
}

function aggregateLocalSiteProgress(
  siteId: string,
  config: ConstructionReportMasterConfig,
  site?: Site | null
): SiteConstructionProgressSummary | null {
  const allRecords = Object.values(loadLocalProgressRecords());
  const stepByCode = new Map(config.egSteps.map((s) => [s.code, s]));

  const matchingBlocks: Array<{
    rec: StoredReportProgressSnapshot;
    block: StoredReportProgressSnapshot['siteBlocks'][number];
  }> = [];

  for (const rec of allRecords) {
    for (const block of rec.siteBlocks || []) {
      if (String(block.siteId) === String(siteId)) {
        matchingBlocks.push({ rec, block });
      }
    }
  }

  if (matchingBlocks.length === 0) return null;

  // EG単位で全作業者の個別登録を集約（最高工程順、同順位なら最新更新日時を採用）
  const egProgressMap: Record<string, SiteEgAggregatedProgress> = {};
  let latestManualBlock: { rec: StoredReportProgressSnapshot; block: StoredReportProgressSnapshot['siteBlocks'][number] } | null = null;
  let latestAnyBlock: { rec: StoredReportProgressSnapshot; block: StoredReportProgressSnapshot['siteBlocks'][number] } | null = null;

  for (const item of matchingBlocks) {
    const { rec, block } = item;
    if (!latestAnyBlock || rec.updatedAt > latestAnyBlock.rec.updatedAt) {
      latestAnyBlock = item;
    }
    if (block.statusMode === 'manual' && block.manualSiteStatus) {
      if (!latestManualBlock || rec.updatedAt > latestManualBlock.rec.updatedAt) {
        latestManualBlock = item;
      }
    }

    for (const entry of block.egEntries || []) {
      const step = stepByCode.get(entry.stepCode);
      const stepOrder = step?.order ?? entry.stepOrder ?? 0;
      const existing = egProgressMap[entry.partId];

      const workerLog = {
        workerId: entry.workerId || rec.workerId,
        workerName: entry.workerName || rec.workerName,
        workDate: entry.workDate || rec.workDate,
        stepCode: entry.stepCode,
        hasRemainingWork: Boolean(entry.hasRemainingWork),
        remainingNote: entry.remainingNote || '',
        reportId: rec.reportId,
        updatedAt: entry.updatedAt || rec.updatedAt,
      };

      if (!existing) {
        egProgressMap[entry.partId] = {
          partId: entry.partId,
          fittingLabel: entry.fittingLabel,
          latestStepCode: entry.stepCode,
          latestStepOrder: stepOrder,
          hasRemainingWork: Boolean(entry.hasRemainingWork),
          remainingNote: entry.remainingNote || '',
          lastWorkDate: workerLog.workDate,
          lastWorkerId: workerLog.workerId,
          lastWorkerName: workerLog.workerName,
          lastReportId: rec.reportId,
          updatedAt: workerLog.updatedAt,
          workerLogs: [workerLog],
        };
      } else {
        existing.workerLogs.push(workerLog);
        const shouldReplaceLatest =
          stepOrder > existing.latestStepOrder ||
          (stepOrder === existing.latestStepOrder && (workerLog.updatedAt || '') >= (existing.updatedAt || ''));

        if (shouldReplaceLatest) {
          existing.latestStepCode = entry.stepCode;
          existing.latestStepOrder = stepOrder;
          existing.hasRemainingWork = Boolean(entry.hasRemainingWork);
          existing.remainingNote = entry.remainingNote || '';
          existing.lastWorkDate = workerLog.workDate;
          existing.lastWorkerId = workerLog.workerId;
          existing.lastWorkerName = workerLog.workerName;
          existing.lastReportId = rec.reportId;
          existing.updatedAt = workerLog.updatedAt;
        }
      }
    }
  }

  for (const agg of Object.values(egProgressMap)) {
    agg.workerLogs.sort((a, b) => (b.workDate || '').localeCompare(a.workDate || '') || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  const autoCalc = computeAutoSiteStatusFromEgProgress(
    site?.mainParts || [],
    egProgressMap,
    config.egSteps,
    false
  );

  // 最新の手動指定が最新更新以降なら手動優先、そうでなければ自動判定
  const useManual = Boolean(
    latestManualBlock &&
      latestAnyBlock &&
      latestManualBlock.rec.updatedAt >= latestAnyBlock.rec.updatedAt
  );

  const sourceItem = useManual ? latestManualBlock : latestAnyBlock;

  return {
    siteId: String(siteId),
    derivedSiteStatus: useManual && latestManualBlock?.block.manualSiteStatus
      ? latestManualBlock.block.manualSiteStatus
      : autoCalc.status,
    statusSource: useManual ? 'manual' : 'auto',
    manualSiteStatus: useManual ? latestManualBlock?.block.manualSiteStatus : undefined,
    statusUpdatedAt: sourceItem?.rec.updatedAt,
    statusUpdatedById: sourceItem?.rec.workerId,
    statusUpdatedByName: sourceItem?.rec.workerName,
    statusReportId: sourceItem?.rec.reportId,
    statusWorkDate: sourceItem?.rec.workDate,
    completedEgCount: autoCalc.completedCount,
    totalEgCount: autoCalc.totalCount,
    egProgressMap,
  };
}

/**
 * 工務日報の保存（下書き保存・提出）ごとに現場管理のEG進捗・施工ステータスへ即時同期する
 */
export async function syncConstructionReportProgress(params: {
  reportId: string;
  workerId: string;
  workerName: string;
  reportStatus: 'draft' | 'submitted' | 'reviewed';
  constructionData: ConstructionDailyReportData;
}): Promise<{ ok: boolean; syncedToServer: boolean; updatedSites?: Record<string, SiteConstructionProgressSummary> }> {
  const nowIso = new Date().toISOString();

  // 1. ローカルフォールバックキャッシュへ即時記録（バックエンド反映前でも画面間で即連動）
  const records = loadLocalProgressRecords();
  records[params.reportId] = {
    reportId: params.reportId,
    workDate: params.constructionData.date,
    workerId: params.workerId,
    workerName: params.workerName,
    updatedAt: nowIso,
    siteBlocks: (params.constructionData.siteBlocks || []).map((b) => ({
      siteId: b.siteId,
      statusMode: b.statusMode,
      manualSiteStatus: b.manualSiteStatus,
      effectiveSiteStatus: b.effectiveSiteStatus,
      egEntries: (b.egEntries || []).map((e) => ({
        ...e,
        reportId: params.reportId,
        workDate: params.constructionData.date,
        workerId: params.workerId,
        workerName: params.workerName,
        siteId: b.siteId,
        updatedAt: nowIso,
      })),
    })),
  };
  saveLocalProgressRecords(records);

  // 2. バックエンド正規化テーブルへ同期（POST /api/construction-reports/sync-progress）
  let syncedToServer = false;
  let updatedSites: Record<string, SiteConstructionProgressSummary> | undefined;

  try {
    const res = await fetch(`${API_BASE_URL}/construction-reports/sync-progress`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        reportId: params.reportId,
        workDate: params.constructionData.date,
        workerId: params.workerId,
        workerName: params.workerName,
        reportStatus: params.reportStatus,
        siteBlocks: (params.constructionData.siteBlocks || []).map((b) => ({
          siteId: b.siteId,
          calendarEventId: b.calendarEventId || null,
          constructionPhase: b.constructionPhase || null,
          statusMode: b.statusMode,
          manualSiteStatus: b.statusMode === 'manual' ? b.manualSiteStatus || null : null,
          effectiveSiteStatus: b.effectiveSiteStatus,
          egEntries: (b.egEntries || []).map((e) => ({
            partId: e.partId,
            fittingLabel: e.fittingLabel || '',
            stepCode: e.stepCode,
            stepOrder: e.stepOrder ?? 0,
            hasRemainingWork: Boolean(e.hasRemainingWork),
            remainingNote: e.remainingNote || '',
            customValues: e.customValues || {},
          })),
        })),
      }),
    });
    if (res.ok) {
      syncedToServer = true;
      const data = await res.json().catch(() => null);
      if (data?.updatedSites && typeof data.updatedSites === 'object') {
        updatedSites = data.updatedSites;
      }
    }
  } catch {
    /* 404/未実装時はローカルフォールバックで継続 */
  }

  window.dispatchEvent(
    new CustomEvent(CONSTRUCTION_PROGRESS_UPDATED_EVENT, {
      detail: {
        reportId: params.reportId,
        siteIds: (params.constructionData.siteBlocks || []).map((b) => b.siteId),
      },
    })
  );

  return { ok: true, syncedToServer, updatedSites };
}

/**
 * 工務日報削除時に紐づく明細を削除・現場進捗を再計算
 */
export async function deleteConstructionReportProgress(reportId: string): Promise<void> {
  const records = loadLocalProgressRecords();
  const siteIds = (records[reportId]?.siteBlocks || []).map((b) => b.siteId);
  delete records[reportId];
  saveLocalProgressRecords(records);

  try {
    await fetch(`${API_BASE_URL}/construction-reports/by-report/${encodeURIComponent(reportId)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    });
  } catch {
    /* ignore 404 */
  }

  window.dispatchEvent(
    new CustomEvent(CONSTRUCTION_PROGRESS_UPDATED_EVENT, {
      detail: { reportId, siteIds },
    })
  );
}

/**
 * 単一現場の最新施工進捗（EG単位＋全体ステータス）を取得
 */
export async function fetchSiteConstructionProgress(
  siteId: string,
  options?: { site?: Site | null; config?: ConstructionReportMasterConfig }
): Promise<SiteConstructionProgressSummary | null> {
  if (!siteId) return null;
  try {
    const res = await fetch(
      `${API_BASE_URL}/construction-reports/sites/${encodeURIComponent(siteId)}/progress`,
      { headers: { Accept: 'application/json' } }
    );
    if (res.ok) {
      const data = await res.json();
      if (data && data.siteId) {
        return data as SiteConstructionProgressSummary;
      }
      if (data?.progress && data.progress.siteId) {
        return data.progress as SiteConstructionProgressSummary;
      }
    }
  } catch {
    /* fallback */
  }

  const config = options?.config || (await fetchConstructionReportMasterConfig());
  return aggregateLocalSiteProgress(siteId, config, options?.site);
}

/**
 * 全現場の軽量施工進捗サマリーを一括取得（現場管理一覧用）
 */
export async function fetchAllSitesConstructionProgress(
  sites: Site[] = [],
  configOverride?: ConstructionReportMasterConfig
): Promise<Record<string, SiteConstructionProgressSummary>> {
  try {
    const res = await fetch(`${API_BASE_URL}/construction-reports/sites-progress`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.progressBySiteId && typeof data.progressBySiteId === 'object') {
        return data.progressBySiteId;
      }
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        return data as Record<string, SiteConstructionProgressSummary>;
      }
    }
  } catch {
    /* fallback */
  }

  const config = configOverride || (await fetchConstructionReportMasterConfig());
  const localRecords = loadLocalProgressRecords();
  const siteIdSet = new Set<string>();
  for (const rec of Object.values(localRecords)) {
    for (const block of rec.siteBlocks || []) {
      if (block.siteId) siteIdSet.add(String(block.siteId));
    }
  }

  const siteMap = new Map(sites.map((s) => [String(s.id), s]));
  const result: Record<string, SiteConstructionProgressSummary> = {};
  for (const sid of siteIdSet) {
    const agg = aggregateLocalSiteProgress(sid, config, siteMap.get(sid));
    if (agg) {
      result[sid] = agg;
    }
  }
  return result;
}

/**
 * 当日の工事カレンダー予定から入場現場を自動抽出するヘルパー（JST基準）
 */
export function matchConstructionEventsForDate(
  events: CalendarEvent[],
  dateStrJst: string,
  userId: string,
  userName?: string
): CalendarEvent[] {
  if (!dateStrJst) return [];
  const normUid = String(userId);
  const normName = (userName || '').replace(/[\s　]+/g, '');

  return events.filter((ev) => {
    // 工事種別または現場紐付きの予定のみ対象
    const isConstruction =
      ev.type === 'construction' || Boolean(ev.siteId || ev.siteCode || ev.constructionPhase);
    if (!isConstruction) return false;

    // JST 日付範囲判定
    const startRaw = ev.start ? String(ev.start) : '';
    const endRaw = ev.end ? String(ev.end) : startRaw;
    const toJstYmd = (iso: string) => {
      if (!iso) return '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
      if (iso.includes('T') && !iso.includes('Z') && !iso.includes('+')) return iso.slice(0, 10);
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso.slice(0, 10);
      const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
      return `${jst.getUTCFullYear()}-${String(jst.getUTCMonth() + 1).padStart(2, '0')}-${String(jst.getUTCDate()).padStart(2, '0')}`;
    };
    const startDate = toJstYmd(startRaw);
    const endDate = toJstYmd(endRaw) || startDate;
    if (!startDate || dateStrJst < startDate || dateStrJst > endDate) {
      return false;
    }

    // ログインユーザーが参加者または作成者に含まれていること
    const attendees = ev.attendees || [];
    const inAttendees = attendees.some(
      (a) =>
        a &&
        (String(a.id) === normUid ||
          (normName && a.name && a.name.replace(/[\s　]+/g, '') === normName))
    );
    const isCreator =
      String(ev.createdById || ev.createdBy?.id || '') === normUid;

    return inAttendees || isCreator;
  });
}

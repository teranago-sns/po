import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  HardHat,
  Calendar,
  Save,
  Send,
  RefreshCw,
  Plus,
  Trash2,
  Building2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Layers,
  Users,
  Sparkles,
  Lock,
  ChevronDown,
  ChevronUp,
  Search,
  Check,
  MessageSquare,
  RotateCcw,
} from 'lucide-react';
import {
  CalendarEvent,
  DailyReport,
  DivisionMaster,
  OfficeMaster,
  PositionMaster,
  User,
} from '../types';
import { Site, SiteMainPart, SiteStatus } from '../types/site';
import {
  ConstructionDailyReportData,
  ConstructionEgProgressEntry,
  ConstructionEgStepMaster,
  ConstructionReportFieldMaster,
  ConstructionReportMasterConfig,
  ConstructionSiteWorkBlock,
  SiteConstructionProgressSummary,
} from '../types/constructionReport';
import { API_BASE_URL } from '../config/api';
import { getLocalDateStr } from '../utils/dateUtils';
import {
  createDefaultConstructionMasterConfig,
  computeAutoSiteStatusFromEgProgress,
  fetchConstructionReportMasterConfig,
  fetchSiteConstructionProgress,
  getStepBadgeClasses,
  matchConstructionEventsForDate,
  syncConstructionReportProgress,
} from '../utils/constructionReportApi';

const SITE_STATUS_LABELS: Record<SiteStatus, string> = {
  not_started: '未着手',
  scheduled: '予定済',
  in_progress: '施工中',
  completed: '全施工完了',
  on_hold: '保留',
};

const SITE_STATUS_BADGE: Record<SiteStatus, string> = {
  not_started: 'bg-slate-100 text-slate-700 border-slate-300',
  scheduled: 'bg-amber-50 text-amber-800 border-amber-300',
  in_progress: 'bg-blue-50 text-blue-800 border-blue-300',
  completed: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  on_hold: 'bg-rose-50 text-rose-800 border-rose-300',
};

const PHASE_LABELS: Record<string, string> = {
  new: '新規工事',
  remaining: '残工事',
  shukko: '出向・応援',
};

function getFittingDisplay(part: SiteMainPart, idx: number): string {
  const f = (part.fittingNo || '').trim();
  if (f) return f;
  if (part.partName) return `EG-${idx + 1} (${part.partName})`;
  return `EG-${idx + 1}`;
}

function getSiteCodeLabel(site: Site): string {
  if (Array.isArray(site.siteCodes) && site.siteCodes.length > 0) {
    return site.siteCodes[0];
  }
  return site.siteCode || site.orderNo || '';
}

function findMatchingSite(sites: Site[], event: CalendarEvent): Site | undefined {
  if (event.siteId) {
    const byId = sites.find((s) => String(s.id) === String(event.siteId));
    if (byId) return byId;
  }
  const evSiteName = (event.siteName || event.title || '').trim().toLowerCase();
  const evCode = (event.siteCode || '').trim().toLowerCase();
  if (evCode) {
    const byCode = sites.find(
      (s) =>
        (s.orderNo || '').trim().toLowerCase() === evCode ||
        (s.siteCode || '').trim().toLowerCase() === evCode ||
        (Array.isArray(s.siteCodes) && s.siteCodes.some((c) => c.trim().toLowerCase() === evCode))
    );
    if (byCode) return byCode;
  }
  if (evSiteName) {
    const exact = sites.find((s) => s.siteName.trim().toLowerCase() === evSiteName);
    if (exact) return exact;
    const partial = sites.find((s) => {
      const sn = s.siteName.trim().toLowerCase();
      return sn.length >= 2 && (evSiteName.includes(sn) || sn.includes(evSiteName));
    });
    if (partial) return partial;
  }
  return undefined;
}

function extractTimeHHMM(isoOrStr?: string): string {
  if (!isoOrStr) return '';
  const m = String(isoOrStr).match(/(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

interface DynamicFieldInputProps {
  field: ConstructionReportFieldMaster;
  value: string | number | boolean | undefined;
  disabled?: boolean;
  onChange: (val: string | number | boolean) => void;
  compact?: boolean;
}

function DynamicFieldInput({
  field,
  value,
  disabled,
  onChange,
  compact = false,
}: DynamicFieldInputProps) {
  if (field.fieldType === 'checkbox') {
    return (
      <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer pt-1">
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
        />
        <span>
          {field.label}
          {field.required && <span className="text-rose-500 ml-0.5">*</span>}
        </span>
      </label>
    );
  }

  return (
    <div className={compact ? 'min-w-[140px]' : ''}>
      <label className="block text-[11px] font-bold text-slate-600 mb-1">
        {field.label}
        {field.required && <span className="text-rose-500 ml-0.5">*</span>}
      </label>
      {field.fieldType === 'textarea' ? (
        <textarea
          rows={compact ? 1 : 2}
          value={String(value ?? '')}
          disabled={disabled}
          placeholder={field.placeholder || ''}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
        />
      ) : field.fieldType === 'select' ? (
        <select
          value={String(value ?? '')}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
        >
          <option value="">選択してください</option>
          {(field.options || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      ) : field.fieldType === 'number' ? (
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            value={value === undefined || value === '' ? '' : Number(value)}
            disabled={disabled}
            placeholder={field.placeholder || ''}
            onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
          />
          {field.unit && <span className="text-xs text-slate-500 shrink-0">{field.unit}</span>}
        </div>
      ) : field.fieldType === 'time' ? (
        <input
          type="time"
          value={String(value ?? '')}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
        />
      ) : (
        <input
          type="text"
          value={String(value ?? '')}
          disabled={disabled}
          placeholder={field.placeholder || ''}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
        />
      )}
    </div>
  );
}

export interface ConstructionDailyReportViewProps {
  report: DailyReport | null;
  currentUser: User;
  allUsers: User[];
  calendarEvents: CalendarEvent[];
  offices?: OfficeMaster[];
  divisions?: DivisionMaster[];
  positions?: PositionMaster[];
  onSaveReport: (
    reportData: any,
    options?: { keepOpen?: boolean }
  ) => Promise<void> | void;
  onReviewReport?: (id: string, feedbackComment?: string) => Promise<void> | void;
  onRemandReport?: (id: string, feedbackComment?: string) => Promise<void> | void;
  onBack: () => void;
}

export function ConstructionDailyReportView({
  report,
  currentUser,
  allUsers,
  calendarEvents,
  onSaveReport,
  onReviewReport,
  onRemandReport,
  onBack,
}: ConstructionDailyReportViewProps) {
  const existingData = (report?.constructionData || null) as ConstructionDailyReportData | null;

  const [reportId] = useState<string>(
    () => report?.id || `cr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  );
  const [hasSavedOnce, setHasSavedOnce] = useState<boolean>(Boolean(report?.id));

  const authorId = report?.author?.id || (report as any)?.authorId || currentUser.id;
  const authorName = report?.author?.name || currentUser.name;
  const isAuthor = String(authorId) === String(currentUser.id);
  const isReadOnly = Boolean(
    report && (!isAuthor || report.status === 'submitted' || report.status === 'reviewed')
  );
  const canReview = Boolean(
    report &&
      !isAuthor &&
      report.status === 'submitted' &&
      (currentUser.role === 'admin' ||
        String(report.supervisorId || report.supervisor?.id || '') === String(currentUser.id) ||
        ['課長', '部長', '所長', 'リーダー'].some((p) => (currentUser.position || '').includes(p)))
  );

  // マスター設定 & 現場一覧
  const [masterConfig, setMasterConfig] = useState<ConstructionReportMasterConfig>(() =>
    createDefaultConstructionMasterConfig()
  );
  const [sites, setSites] = useState<Site[]>([]);
  const [isLoadingInitial, setIsLoadingInitial] = useState(true);

  // 日報基本フォーム
  const [reportDate, setReportDate] = useState<string>(
    existingData?.date || report?.date || getLocalDateStr(new Date())
  );
  const [workStartTime, setWorkStartTime] = useState<string>(existingData?.workStartTime || '08:00');
  const [workEndTime, setWorkEndTime] = useState<string>(existingData?.workEndTime || '17:30');
  const [breakHours, setBreakHours] = useState<string>(existingData?.breakHours || '1:00');
  const [supervisorId, setSupervisorId] = useState<string>(
    report?.supervisorId || report?.supervisor?.id || currentUser.supervisorId || ''
  );
  const [headerCustomValues, setHeaderCustomValues] = useState<Record<string, string | number | boolean>>(
    existingData?.customValues || {}
  );
  const [generalNote, setGeneralNote] = useState<string>(
    existingData?.generalNote || report?.issues || ''
  );
  const [tomorrowPlan, setTomorrowPlan] = useState<string>(report?.tomorrowPlan || '');
  const [siteBlocks, setSiteBlocks] = useState<ConstructionSiteWorkBlock[]>(
    Array.isArray(existingData?.siteBlocks) ? existingData!.siteBlocks : []
  );

  // 現場ごとの最新集計（他担当者の進捗含む）
  const [siteProgressMap, setSiteProgressMap] = useState<
    Record<string, SiteConstructionProgressSummary>
  >({});
  const [collapsedSites, setCollapsedSites] = useState<Record<string, boolean>>({});
  const [didAutoPopulate, setDidAutoPopulate] = useState<boolean>(Boolean(report?.id));

  // 手動現場追加UI
  const [showAddSitePicker, setShowAddSitePicker] = useState(false);
  const [siteSearchQuery, setSiteSearchQuery] = useState('');

  // 保存・レビュー状態
  const [isSaving, setIsSaving] = useState(false);
  const [reviewComment, setReviewComment] = useState(report?.feedbackComment || '');
  const [toast, setToast] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);

  const showToast = useCallback((type: 'success' | 'warning' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  }, []);

  // マスター設定と現場一覧の読み込み
  useEffect(() => {
    let mounted = true;
    setIsLoadingInitial(true);
    Promise.all([
      fetchConstructionReportMasterConfig(),
      fetch(`${API_BASE_URL}/sites`)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ])
      .then(([cfg, sitesData]) => {
        if (!mounted) return;
        setMasterConfig(cfg);
        if (!existingData && cfg.defaultBreakHours) {
          setBreakHours(cfg.defaultBreakHours);
        }
        const list = Array.isArray(sitesData)
          ? sitesData
          : Array.isArray(sitesData?.sites)
          ? sitesData.sites
          : [];
        setSites(list);
      })
      .finally(() => {
        if (mounted) setIsLoadingInitial(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const siteByIdMap = useMemo(() => {
    const m = new Map<string, Site>();
    for (const s of sites) m.set(String(s.id), s);
    return m;
  }, [sites]);

  const userNameByIdMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of allUsers) m.set(String(u.id), u.name);
    return m;
  }, [allUsers]);

  const activeSteps = useMemo(
    () => [...masterConfig.egSteps].filter((s) => s.isActive).sort((a, b) => a.order - b.order),
    [masterConfig.egSteps]
  );

  const stepByCodeMap = useMemo(
    () => new Map(masterConfig.egSteps.map((s) => [s.code, s])),
    [masterConfig.egSteps]
  );

  const headerFields = useMemo(
    () =>
      masterConfig.fields
        .filter((f) => f.section === 'header' && f.isActive)
        .sort((a, b) => a.order - b.order),
    [masterConfig.fields]
  );
  const siteFields = useMemo(
    () =>
      masterConfig.fields
        .filter((f) => f.section === 'site' && f.isActive)
        .sort((a, b) => a.order - b.order),
    [masterConfig.fields]
  );
  const egFields = useMemo(
    () =>
      masterConfig.fields
        .filter((f) => f.section === 'eg' && f.isActive && f.key !== 'remainingNote')
        .sort((a, b) => a.order - b.order),
    [masterConfig.fields]
  );

  // スケジュール（工事）から当日現場を自動抽出
  const populateFromSchedule = useCallback(
    (targetDate: string, mode: 'initial' | 'merge') => {
      const matchedEvents = matchConstructionEventsForDate(
        calendarEvents,
        targetDate,
        currentUser.id,
        currentUser.name
      );
      if (matchedEvents.length === 0) {
        if (mode === 'merge') {
          showToast('warning', `${targetDate} に自分が配置された工事スケジュールは見つかりませんでした。`);
        }
        return;
      }

      setSiteBlocks((prev) => {
        const existingSiteIds = new Set(prev.map((b) => String(b.siteId)));
        const added: ConstructionSiteWorkBlock[] = [];

        for (const ev of matchedEvents) {
          const matchedSite = findMatchingSite(sites, ev);
          const resolvedSiteId = matchedSite ? String(matchedSite.id) : String(ev.siteId || `ev_${ev.id}`);
          if (existingSiteIds.has(resolvedSiteId)) continue;
          existingSiteIds.add(resolvedSiteId);

          const coworkerIds = (ev.attendees || [])
            .filter((a) => a && String(a.id) !== String(currentUser.id))
            .map((a) => String(a.id));

          const initialStatus: SiteStatus = matchedSite?.status || 'in_progress';
          const nextBlock: ConstructionSiteWorkBlock = {
            id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            calendarEventId: ev.id,
            siteId: resolvedSiteId,
            siteName: matchedSite?.siteName || ev.siteName || ev.title,
            siteCode: matchedSite ? getSiteCodeLabel(matchedSite) : ev.siteCode || '',
            constructionPhase: ev.constructionPhase,
            startTime: extractTimeHHMM(ev.start) || '08:30',
            endTime: extractTimeHHMM(ev.end) || '17:00',
            coworkerIds,
            statusMode: 'auto',
            autoSiteStatus: initialStatus,
            manualSiteStatus: undefined,
            effectiveSiteStatus: initialStatus,
            customValues: {},
            egEntries: [],
          };
          added.push(nextBlock);
        }

        if (mode === 'merge') {
          if (added.length > 0) {
            showToast('success', `当日スケジュールから ${added.length} 件の現場を取り込みました。`);
          } else {
            showToast('warning', '当日スケジュールの現場はすべて取り込み済みです。');
          }
        }
        return [...prev, ...added];
      });
    },
    [calendarEvents, currentUser, sites, showToast]
  );

  // 新規作成時のみ初期自動配置を実行
  useEffect(() => {
    if (!isLoadingInitial && !didAutoPopulate && !report?.id) {
      setDidAutoPopulate(true);
      populateFromSchedule(reportDate, 'initial');
    }
  }, [isLoadingInitial, didAutoPopulate, report?.id, reportDate, populateFromSchedule]);

  // 表示中の各現場について最新のEG進捗サマリー（他担当者含む）を取得
  useEffect(() => {
    const ids = siteBlocks
      .map((b) => String(b.siteId))
      .filter((id) => !id.startsWith('ev_') && !siteProgressMap[id]);
    if (ids.length === 0) return;

    let cancelled = false;
    Promise.all(
      ids.map(async (sid) => {
        const summary = await fetchSiteConstructionProgress(sid, {
          site: siteByIdMap.get(sid),
          config: masterConfig,
        });
        return [sid, summary] as const;
      })
    ).then((results) => {
      if (cancelled) return;
      setSiteProgressMap((prev) => {
        const next = { ...prev };
        for (const [sid, sum] of results) {
          if (sum) next[sid] = sum;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [siteBlocks, siteByIdMap, masterConfig]);

  // 現場ごとの自動施工ステータスをリアルタイム計算（他担当者の既存進捗 + 今回の自分の入力）
  const computeBlockAutoStatus = useCallback(
    (block: ConstructionSiteWorkBlock) => {
      const site = siteByIdMap.get(String(block.siteId));
      const existingSummary = siteProgressMap[String(block.siteId)];
      const mainParts = site?.mainParts || [];

      const mergedMap: Record<string, { latestStepCode: string; hasRemainingWork?: boolean }> = {};
      if (existingSummary?.egProgressMap) {
        for (const [pid, prog] of Object.entries(existingSummary.egProgressMap)) {
          mergedMap[pid] = {
            latestStepCode: prog.latestStepCode,
            hasRemainingWork: prog.hasRemainingWork,
          };
        }
      }

      for (const entry of block.egEntries) {
        const prev = mergedMap[entry.partId];
        const prevOrder = prev ? stepByCodeMap.get(prev.latestStepCode)?.order ?? -1 : -1;
        const currOrder = stepByCodeMap.get(entry.stepCode)?.order ?? 0;
        if (!prev || currOrder >= prevOrder) {
          mergedMap[entry.partId] = {
            latestStepCode: entry.stepCode,
            hasRemainingWork: entry.hasRemainingWork,
          };
        }
      }

      return computeAutoSiteStatusFromEgProgress(mainParts, mergedMap, masterConfig.egSteps, true);
    },
    [siteByIdMap, siteProgressMap, masterConfig.egSteps, stepByCodeMap]
  );

  // 手動で現場ブロック追加
  const handleAddSiteManually = (site: Site) => {
    if (siteBlocks.some((b) => String(b.siteId) === String(site.id))) {
      showToast('warning', `「${site.siteName}」はすでに追加されています。`);
      return;
    }
    const initStatus: SiteStatus = site.status || 'in_progress';
    const newBlock: ConstructionSiteWorkBlock = {
      id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      siteId: String(site.id),
      siteName: site.siteName,
      siteCode: getSiteCodeLabel(site),
      startTime: '08:30',
      endTime: '17:00',
      coworkerIds: [],
      statusMode: 'auto',
      autoSiteStatus: initStatus,
      effectiveSiteStatus: initStatus,
      customValues: {},
      egEntries: [],
    };
    setSiteBlocks((prev) => [...prev, newBlock]);
    setShowAddSitePicker(false);
    setSiteSearchQuery('');
  };

  const handleRemoveSiteBlock = (blockId: string) => {
    setSiteBlocks((prev) => prev.filter((b) => b.id !== blockId));
  };

  const updateSiteBlock = (
    blockId: string,
    updater: (b: ConstructionSiteWorkBlock) => ConstructionSiteWorkBlock
  ) => {
    setSiteBlocks((prev) => prev.map((b) => (b.id === blockId ? updater(b) : b)));
  };

  // EG行のチェックON/OFF
  const handleToggleEgEntry = (blockId: string, part: SiteMainPart, idx: number, checked: boolean) => {
    updateSiteBlock(blockId, (block) => {
      const pid = String(part.id);
      if (!checked) {
        return {
          ...block,
          egEntries: block.egEntries.filter((e) => String(e.partId) !== pid),
        };
      }
      if (block.egEntries.some((e) => String(e.partId) === pid)) return block;
      const existingEg = siteProgressMap[String(block.siteId)]?.egProgressMap?.[pid];
      const defaultStep =
        (existingEg && activeSteps.find((s) => s.code === existingEg.latestStepCode)) ||
        activeSteps.find((s) => s.code !== 'unstarted') ||
        activeSteps[0];

      const newEntry: ConstructionEgProgressEntry = {
        workDate: reportDate,
        workerId: currentUser.id,
        workerName: currentUser.name,
        siteId: String(block.siteId),
        partId: pid,
        fittingLabel: getFittingDisplay(part, idx),
        stepCode: defaultStep?.code || 'primary',
        stepOrder: defaultStep?.order ?? 10,
        hasRemainingWork: false,
        remainingNote: '',
        customValues: {},
      };
      return {
        ...block,
        egEntries: [...block.egEntries, newEntry],
      };
    });
  };

  // EGステップ選択（未チェックなら自動で本日施工ON）
  const handleSelectEgStep = (
    blockId: string,
    part: SiteMainPart,
    idx: number,
    step: ConstructionEgStepMaster
  ) => {
    updateSiteBlock(blockId, (block) => {
      const pid = String(part.id);
      const exists = block.egEntries.find((e) => String(e.partId) === pid);
      if (exists) {
        return {
          ...block,
          egEntries: block.egEntries.map((e) =>
            String(e.partId) === pid
              ? { ...e, stepCode: step.code, stepOrder: step.order }
              : e
          ),
        };
      }
      const newEntry: ConstructionEgProgressEntry = {
        workDate: reportDate,
        workerId: currentUser.id,
        workerName: currentUser.name,
        siteId: String(block.siteId),
        partId: pid,
        fittingLabel: getFittingDisplay(part, idx),
        stepCode: step.code,
        stepOrder: step.order,
        hasRemainingWork: false,
        remainingNote: '',
        customValues: {},
      };
      return {
        ...block,
        egEntries: [...block.egEntries, newEntry],
      };
    });
  };

  const handleUpdateEgEntry = (
    blockId: string,
    partId: string,
    patch: Partial<ConstructionEgProgressEntry>
  ) => {
    updateSiteBlock(blockId, (block) => ({
      ...block,
      egEntries: block.egEntries.map((e) =>
        String(e.partId) === String(partId) ? { ...e, ...patch } : e
      ),
    }));
  };

  // 全EG一括ステップ適用
  const handleBulkSetAllEgs = (blockId: string, site: Site, stepCode: string) => {
    const step = activeSteps.find((s) => s.code === stepCode);
    if (!step) return;
    updateSiteBlock(blockId, (block) => {
      const existingByPart = new Map(block.egEntries.map((e) => [String(e.partId), e]));
      const nextEntries: ConstructionEgProgressEntry[] = site.mainParts.map((part, idx) => {
        const prev = existingByPart.get(String(part.id));
        return {
          workDate: reportDate,
          workerId: currentUser.id,
          workerName: currentUser.name,
          siteId: String(block.siteId),
          partId: String(part.id),
          fittingLabel: getFittingDisplay(part, idx),
          stepCode: step.code,
          stepOrder: step.order,
          hasRemainingWork: prev?.hasRemainingWork || false,
          remainingNote: prev?.remainingNote || '',
          customValues: prev?.customValues || {},
        };
      });
      return { ...block, egEntries: nextEntries };
    });
  };

  // 保存・提出（下書き保存ごとに現場管理へ即時反映）
  const handleSave = async (targetStatus: 'draft' | 'submitted') => {
    if (!reportDate) {
      showToast('error', '対象日付を選択してください。');
      return;
    }

    if (targetStatus === 'submitted') {
      for (const f of headerFields) {
        if (f.required) {
          const val = headerCustomValues[f.key];
          if (val === undefined || val === null || val === '' || val === false) {
            showToast('error', `必須項目「${f.label}」を入力してください。`);
            return;
          }
        }
      }
      for (const b of siteBlocks) {
        for (const f of siteFields) {
          if (f.required) {
            const val = b.customValues?.[f.key];
            if (val === undefined || val === null || val === '' || val === false) {
              showToast('error', `現場「${b.siteName}」の必須項目「${f.label}」を入力してください。`);
              return;
            }
          }
        }
        for (const e of b.egEntries) {
          for (const f of egFields) {
            if (f.required) {
              const val = e.customValues?.[f.key];
              if (val === undefined || val === null || val === '' || val === false) {
                showToast(
                  'error',
                  `現場「${b.siteName}」(${e.fittingLabel || e.partId}) の必須項目「${f.label}」を入力してください。`
                );
                return;
              }
            }
          }
        }
      }
    }

    setIsSaving(true);
    try {
      const finalizedBlocks: ConstructionSiteWorkBlock[] = siteBlocks.map((b) => {
        const calc = computeBlockAutoStatus(b);
        const eff: SiteStatus =
          b.statusMode === 'manual' && b.manualSiteStatus ? b.manualSiteStatus : calc.status;
        return {
          ...b,
          autoSiteStatus: calc.status,
          effectiveSiteStatus: eff,
          egEntries: b.egEntries.map((e) => ({
            ...e,
            workDate: reportDate,
            workerId: currentUser.id,
            workerName: currentUser.name,
            siteId: String(b.siteId),
            stepOrder: stepByCodeMap.get(e.stepCode)?.order ?? e.stepOrder ?? 0,
          })),
        };
      });

      const constructionData: ConstructionDailyReportData = {
        date: reportDate,
        workStartTime,
        workEndTime,
        breakHours,
        customValues: headerCustomValues,
        siteBlocks: finalizedBlocks,
        generalNote,
        submittedAt: targetStatus === 'submitted' ? new Date().toISOString() : undefined,
      };

      const totalEgsTouched = finalizedBlocks.reduce((acc, b) => acc + b.egEntries.length, 0);
      const tasksSummary =
        finalizedBlocks.length > 0
          ? finalizedBlocks
              .map(
                (b) =>
                  `【${b.siteName}】EG ${b.egEntries.length}台施工 (${SITE_STATUS_LABELS[b.effectiveSiteStatus]})`
              )
              .join(' / ')
          : '現場記録なし';

      const resultsSummary = finalizedBlocks
        .flatMap((b) =>
          b.egEntries.map((e) => {
            const st = stepByCodeMap.get(e.stepCode);
            return `${b.siteName} ${e.fittingLabel || e.partId}: ${st?.label || e.stepCode}${
              e.hasRemainingWork ? '（残作業あり）' : ''
            }`;
          })
        )
        .join('\n');

      const reportPayload = {
        id: reportId,
        isUpdate: hasSavedOnce,
        reportType: 'construction_daily' as const,
        date: reportDate,
        department: currentUser.division || currentUser.department || '工務',
        officeId: currentUser.officeId,
        divisionId: currentUser.divisionId,
        supervisorId: supervisorId || undefined,
        status: targetStatus,
        tasks: tasksSummary,
        results: resultsSummary || `入場現場 ${finalizedBlocks.length}件 / 施工EG ${totalEgsTouched}台`,
        issues: generalNote,
        tomorrowPlan,
        constructionData,
      };

      // 1. 日報本体を保存
      await onSaveReport(reportPayload, { keepOpen: targetStatus === 'draft' });
      setHasSavedOnce(true);

      // 2. 下書き・提出いずれの場合も現場管理側へ即時反映
      const syncResult = await syncConstructionReportProgress({
        reportId,
        workerId: currentUser.id,
        workerName: currentUser.name,
        reportStatus: targetStatus,
        constructionData,
      });

      // ローカル集計表示もリフレッシュ
      const refreshedEntries: Record<string, SiteConstructionProgressSummary> = {};
      for (const b of finalizedBlocks) {
        if (!String(b.siteId).startsWith('ev_')) {
          const sum = await fetchSiteConstructionProgress(String(b.siteId), {
            site: siteByIdMap.get(String(b.siteId)),
            config: masterConfig,
          });
          if (sum) refreshedEntries[String(b.siteId)] = sum;
        }
      }
      if (Object.keys(refreshedEntries).length > 0) {
        setSiteProgressMap((prev) => ({ ...prev, ...refreshedEntries }));
      }

      if (targetStatus === 'draft') {
        showToast(
          syncResult.syncedToServer ? 'success' : 'warning',
          syncResult.syncedToServer
            ? `下書きを保存し、${finalizedBlocks.length}現場の施工進捗を現場管理へ即時反映しました。`
            : `下書きを保存し、現場管理へローカル反映しました（バックエンドAPI適用後にサーバーへ自動同期されます）。`
        );
      }
    } catch (err: any) {
      showToast('error', `保存中にエラーが発生しました: ${err?.message || '不明なエラー'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const filteredSiteCandidates = useMemo(() => {
    const q = siteSearchQuery.trim().toLowerCase();
    const addedIds = new Set(siteBlocks.map((b) => String(b.siteId)));
    return sites
      .filter((s) => !addedIds.has(String(s.id)))
      .filter((s) => {
        if (!q) return true;
        return (
          s.siteName.toLowerCase().includes(q) ||
          (s.customerName || '').toLowerCase().includes(q) ||
          (s.orderNo || '').toLowerCase().includes(q) ||
          getSiteCodeLabel(s).toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [sites, siteBlocks, siteSearchQuery]);

  const supervisorCandidates = useMemo(
    () => allUsers.filter((u) => String(u.id) !== String(currentUser.id)),
    [allUsers, currentUser.id]
  );

  return (
    <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-[calc(100dvh-8rem)]">
      {/* ヘッダーバー */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-xl transition-colors cursor-pointer"
            title="一覧に戻る"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center shadow-xs shrink-0">
            <HardHat className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-slate-900">
                工務日報 {report ? `(${reportDate})` : '（新規作成）'}
              </h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 whitespace-nowrap">
                下書き保存ごとに現場管理へ即時反映
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              担当者: <strong className="text-slate-700">{authorName}</strong> ／ 当日工事スケジュール連動・EG単位個別登録
            </p>
          </div>
        </div>

        {/* アクションボタン */}
        <div className="flex items-center gap-2 shrink-0">
          {!isReadOnly && (
            <>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSave('draft')}
                className="px-3.5 py-2 bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                下書き保存して現場反映
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSave('submitted')}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                提出して現場反映
              </button>
            </>
          )}
        </div>
      </div>

      {/* トースト */}
      {toast && (
        <div
          className={`mx-4 sm:mx-6 mt-3 px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 shrink-0 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : toast.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* 本体スクロール領域 */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50/50">
        {isLoadingInitial ? (
          <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-amber-600" />
            <span className="text-xs font-medium">現場データ・工程マスターを読み込み中...</span>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-5">
            {/* 1. 基本情報・ヘッダー項目 */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-amber-600" />
                  基本情報・勤怠
                </h3>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => populateFromSchedule(reportDate, 'merge')}
                    className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    当日スケジュール（工事）から現場を再取込
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">作業日 (JST)</label>
                  <input
                    type="date"
                    value={reportDate}
                    disabled={isReadOnly}
                    onChange={(e) => setReportDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">始業時刻</label>
                  <input
                    type="time"
                    value={workStartTime}
                    disabled={isReadOnly}
                    onChange={(e) => setWorkStartTime(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">終業時刻</label>
                  <input
                    type="time"
                    value={workEndTime}
                    disabled={isReadOnly}
                    onChange={(e) => setWorkEndTime(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">休憩時間</label>
                  <input
                    type="text"
                    value={breakHours}
                    disabled={isReadOnly}
                    placeholder="1:00"
                    onChange={(e) => setBreakHours(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">報告先（上長）</label>
                  <select
                    value={supervisorId}
                    disabled={isReadOnly}
                    onChange={(e) => setSupervisorId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="">自動（部署管理者）</option>
                    {supervisorCandidates.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} {u.position ? `(${u.position})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* マスター管理のヘッダーカスタム項目 */}
              {headerFields.length > 0 && (
                <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {headerFields.map((field) => (
                    <DynamicFieldInput
                      key={field.id || field.key}
                      field={field}
                      value={headerCustomValues[field.key]}
                      disabled={isReadOnly}
                      onChange={(val) =>
                        setHeaderCustomValues((prev) => ({ ...prev, [field.key]: val }))
                      }
                    />
                  ))}
                </div>
              )}
            </div>

            {/* 2. 入場現場ごとの施工実績・EG進捗 */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-amber-600" />
                    入場現場・EG単位 施工進捗（{siteBlocks.length}現場）
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    自分が当日施工したEGだけを選択して工程を記録します（複数人が同日入場しても各自の記録が独立保持・自動統合されます）
                  </p>
                </div>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => setShowAddSitePicker((v) => !v)}
                    className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-600" />
                    現場を手動追加
                  </button>
                )}
              </div>

              {/* 手動現場追加ピッカー */}
              {showAddSitePicker && !isReadOnly && (
                <div className="bg-white rounded-2xl border-2 border-amber-300 p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-900">
                      現場管理マスタから入場現場を選択
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAddSitePicker(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      閉じる
                    </button>
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={siteSearchQuery}
                      onChange={(e) => setSiteSearchQuery(e.target.value)}
                      placeholder="現場名・元請名・現場コード・図面番号で検索..."
                      className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {filteredSiteCandidates.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        該当する現場が見つかりません
                      </div>
                    ) : (
                      filteredSiteCandidates.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => handleAddSiteManually(s)}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-amber-50/70 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {s.siteName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {getSiteCodeLabel(s) ? `[${getSiteCodeLabel(s)}] ` : ''}
                              {s.customerName || '元請未設定'} ／ EG {s.mainParts?.length || s.egCount || 0}台
                            </div>
                          </div>
                          <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg shrink-0 whitespace-nowrap">
                            追加
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* 現場ブロック一覧 */}
              {siteBlocks.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                    <Building2 className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-bold text-slate-700">
                    入場現場がまだ追加されていません
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    当日の工事スケジュール（カレンダー）に自分の予定が入っていれば自動で取り込まれます。未登録の現場へ急遽入場した場合は「現場を手動追加」から選択してください。
                  </p>
                </div>
              ) : (
                siteBlocks.map((block) => {
                  const site = siteByIdMap.get(String(block.siteId));
                  const existingSummary = siteProgressMap[String(block.siteId)];
                  const autoCalc = computeBlockAutoStatus(block);
                  const effectiveStatus: SiteStatus =
                    block.statusMode === 'manual' && block.manualSiteStatus
                      ? block.manualSiteStatus
                      : autoCalc.status;
                  const isCollapsed = Boolean(collapsedSites[block.id]);
                  const entryByPartId = new Map(
                    block.egEntries.map((e) => [String(e.partId), e])
                  );
                  const coworkerNames = (block.coworkerIds || [])
                    .map((cid) => userNameByIdMap.get(String(cid)))
                    .filter(Boolean) as string[];

                  return (
                    <div
                      key={block.id}
                      className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden"
                    >
                      {/* 現場ブロックヘッダー */}
                      <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedSites((prev) => ({
                                ...prev,
                                [block.id]: !prev[block.id],
                              }))
                            }
                            className="p-1 text-slate-500 hover:bg-slate-200 rounded-lg cursor-pointer"
                          >
                            {isCollapsed ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronUp className="w-4 h-4" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-slate-900">
                                {block.siteName}
                              </span>
                              {block.siteCode && (
                                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  {block.siteCode}
                                </span>
                              )}
                              {block.constructionPhase && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 whitespace-nowrap">
                                  {PHASE_LABELS[block.constructionPhase] || block.constructionPhase}
                                </span>
                              )}
                              <span className="text-[11px] font-bold text-slate-600 bg-slate-200/70 px-2 py-0.5 rounded-full whitespace-nowrap">
                                本日記録: {block.egEntries.length} / {site?.mainParts?.length || 0}台
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 mt-1">
                              {site?.customerName && <span>元請: {site.customerName}</span>}
                              {coworkerNames.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-indigo-700 font-medium">
                                  <Users className="w-3 h-3" />
                                  同日同行者: {coworkerNames.join('・')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap ${SITE_STATUS_BADGE[effectiveStatus]}`}
                          >
                            現場ステータス: {SITE_STATUS_LABELS[effectiveStatus]}
                          </span>
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSiteBlock(block.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              title="この現場を日報から外す"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {!isCollapsed && (
                        <div className="p-5 space-y-5">
                          {/* 施工ステータス反映コントロール（自動判定 ＋ 手動上書き） */}
                          <div className="bg-indigo-50/60 border border-indigo-200/80 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                                  現場管理への施工ステータス反映
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white text-indigo-700 border border-indigo-200 flex items-center gap-1 whitespace-nowrap">
                                  <Lock className="w-2.5 h-2.5" />
                                  現場管理側は変更不可（日報からのみ更新）
                                </span>
                              </div>
                              <p className="text-[11px] text-indigo-900/80">
                                全EG完了状況（{autoCalc.completedCount}/{autoCalc.totalCount}台完了）からの自動判定:{' '}
                                <strong className="font-bold">{SITE_STATUS_LABELS[autoCalc.status]}</strong>
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <div className="inline-flex rounded-lg bg-white border border-indigo-200 p-0.5">
                                <button
                                  type="button"
                                  disabled={isReadOnly}
                                  onClick={() =>
                                    updateSiteBlock(block.id, (b) => ({
                                      ...b,
                                      statusMode: 'auto',
                                      manualSiteStatus: undefined,
                                    }))
                                  }
                                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                    block.statusMode === 'auto'
                                      ? 'bg-indigo-600 text-white'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  自動反映
                                </button>
                                <button
                                  type="button"
                                  disabled={isReadOnly}
                                  onClick={() =>
                                    updateSiteBlock(block.id, (b) => ({
                                      ...b,
                                      statusMode: 'manual',
                                      manualSiteStatus: b.manualSiteStatus || autoCalc.status,
                                    }))
                                  }
                                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                    block.statusMode === 'manual'
                                      ? 'bg-amber-600 text-white'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  手動変更
                                </button>
                              </div>

                              {block.statusMode === 'manual' && (
                                <select
                                  value={block.manualSiteStatus || autoCalc.status}
                                  disabled={isReadOnly}
                                  onChange={(e) =>
                                    updateSiteBlock(block.id, (b) => ({
                                      ...b,
                                      manualSiteStatus: e.target.value as SiteStatus,
                                    }))
                                  }
                                  className="px-2.5 py-1.5 text-xs font-bold border border-amber-400 rounded-lg bg-white text-slate-900 focus:ring-1 focus:ring-amber-500"
                                >
                                  <option value="not_started">未着手</option>
                                  <option value="scheduled">予定済</option>
                                  <option value="in_progress">施工中</option>
                                  <option value="completed">全施工完了</option>
                                  <option value="on_hold">保留</option>
                                </select>
                              )}
                            </div>
                          </div>

                          {/* 滞在時刻 & 現場別マスター項目 */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <div>
                              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                入場時刻
                              </label>
                              <input
                                type="time"
                                value={block.startTime || ''}
                                disabled={isReadOnly}
                                onChange={(e) =>
                                  updateSiteBlock(block.id, (b) => ({
                                    ...b,
                                    startTime: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                退場時刻
                              </label>
                              <input
                                type="time"
                                value={block.endTime || ''}
                                disabled={isReadOnly}
                                onChange={(e) =>
                                  updateSiteBlock(block.id, (b) => ({
                                    ...b,
                                    endTime: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                              />
                            </div>
                            {siteFields.map((field) => (
                              <DynamicFieldInput
                                key={field.id || field.key}
                                field={field}
                                value={block.customValues?.[field.key]}
                                disabled={isReadOnly}
                                onChange={(val) =>
                                  updateSiteBlock(block.id, (b) => ({
                                    ...b,
                                    customValues: {
                                      ...(b.customValues || {}),
                                      [field.key]: val,
                                    },
                                  }))
                                }
                              />
                            ))}
                          </div>

                          {/* EG単位の進捗登録テーブル */}
                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                <Layers className="w-3.5 h-3.5 text-amber-600" />
                                EG単位 施工進捗登録（本日作業したEGを選択・工程をタップ）
                              </h4>
                              {!isReadOnly && site && site.mainParts.length > 1 && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] text-slate-500 font-medium">
                                    全EG一括設定:
                                  </span>
                                  <select
                                    defaultValue=""
                                    onChange={(e) => {
                                      if (!e.target.value) return;
                                      handleBulkSetAllEgs(block.id, site, e.target.value);
                                      e.target.value = '';
                                    }}
                                    className="px-2 py-1 text-[11px] font-bold border border-slate-300 rounded-lg bg-white text-slate-700 cursor-pointer"
                                  >
                                    <option value="">工程を選択...</option>
                                    {activeSteps.map((st) => (
                                      <option key={st.code} value={st.code}>
                                        すべて「{st.label}」にする
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>

                            {!site || !site.mainParts || site.mainParts.length === 0 ? (
                              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                                この現場には主要部品（EG）が未登録です。現場管理からEG（主要部品）を登録するとここに一覧表示されます。
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {site.mainParts.map((part, idx) => {
                                  const pid = String(part.id);
                                  const entry = entryByPartId.get(pid);
                                  const isChecked = Boolean(entry);
                                  const currentAgg = existingSummary?.egProgressMap?.[pid];
                                  const currentAggStep = currentAgg
                                    ? stepByCodeMap.get(currentAgg.latestStepCode)
                                    : undefined;

                                  return (
                                    <div
                                      key={pid}
                                      className={`rounded-xl border p-3 transition-all ${
                                        isChecked
                                          ? 'bg-amber-50/40 border-amber-300 shadow-2xs'
                                          : 'bg-white border-slate-200 hover:border-slate-300'
                                      }`}
                                    >
                                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                        {/* 左: チェック + 建具名 + 既存現場進捗 */}
                                        <div className="flex items-start gap-2.5 min-w-0">
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            disabled={isReadOnly}
                                            onChange={(e) =>
                                              handleToggleEgEntry(block.id, part, idx, e.target.checked)
                                            }
                                            className="mt-1 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                          />
                                          <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span className="text-xs font-extrabold text-slate-900">
                                                {getFittingDisplay(part, idx)}
                                              </span>
                                              {part.partName && (
                                                <span className="text-[11px] text-slate-500 truncate max-w-[220px]">
                                                  {part.partName}
                                                </span>
                                              )}
                                              {currentAggStep && currentAggStep.code !== 'unstarted' && (
                                                <span
                                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${getStepBadgeClasses(
                                                    currentAggStep.color
                                                  )}`}
                                                  title="これまでの現場最新進捗（他担当者分を含む）"
                                                >
                                                  現在: {currentAggStep.shortLabel || currentAggStep.label}
                                                  {currentAgg?.lastWorkerName
                                                    ? ` (${currentAgg.lastWorkerName} ${currentAgg.lastWorkDate || ''})`
                                                    : ''}
                                                </span>
                                              )}
                                            </div>
                                            {part.partSpec && (
                                              <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                                                {part.partSpec}
                                              </div>
                                            )}
                                          </div>
                                        </div>

                                        {/* 右: EGステップ選択ボタン群 */}
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {activeSteps.map((step) => {
                                            const isSelected = entry?.stepCode === step.code;
                                            return (
                                              <button
                                                key={step.id || step.code}
                                                type="button"
                                                disabled={isReadOnly}
                                                onClick={() =>
                                                  handleSelectEgStep(block.id, part, idx, step)
                                                }
                                                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-all whitespace-nowrap cursor-pointer disabled:cursor-default ${
                                                  isSelected
                                                    ? `${getStepBadgeClasses(step.color)} ring-2 ring-amber-500/70 shadow-2xs`
                                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                                                }`}
                                              >
                                                {isSelected && (
                                                  <Check className="w-3 h-3 inline-block mr-1 -mt-0.5" />
                                                )}
                                                {step.shortLabel || step.label}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>

                                      {/* 本日施工チェック時のみ詳細欄を展開 */}
                                      {isChecked && entry && (
                                        <div className="mt-3 pt-3 border-t border-amber-200/70 flex flex-wrap items-start gap-3">
                                          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap mt-4">
                                            <input
                                              type="checkbox"
                                              checked={Boolean(entry.hasRemainingWork)}
                                              disabled={isReadOnly}
                                              onChange={(e) =>
                                                handleUpdateEgEntry(block.id, pid, {
                                                  hasRemainingWork: e.target.checked,
                                                })
                                              }
                                              className="rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                                            />
                                            残作業あり
                                          </label>

                                          <div className="flex-1 min-w-[200px]">
                                            <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                              施工メモ / 残作業内容
                                            </label>
                                            <input
                                              type="text"
                                              value={entry.remainingNote || ''}
                                              disabled={isReadOnly}
                                              placeholder="例: センサー配線済、ガラス入替後に最終調整予定"
                                              onChange={(e) =>
                                                handleUpdateEgEntry(block.id, pid, {
                                                  remainingNote: e.target.value,
                                                })
                                              }
                                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                                            />
                                          </div>

                                          {egFields.map((field) => (
                                            <DynamicFieldInput
                                              key={field.id || field.key}
                                              field={field}
                                              value={entry.customValues?.[field.key]}
                                              disabled={isReadOnly}
                                              compact
                                              onChange={(val) =>
                                                handleUpdateEgEntry(block.id, pid, {
                                                  customValues: {
                                                    ...(entry.customValues || {}),
                                                    [field.key]: val,
                                                  },
                                                })
                                              }
                                            />
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* 3. 総括メモ・明日の予定 */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  所感・課題・安全連絡事項
                </label>
                <textarea
                  rows={3}
                  value={generalNote}
                  disabled={isReadOnly}
                  onChange={(e) => setGeneralNote(e.target.value)}
                  placeholder="本日のヒヤリハット、資材不足、元請からの要望など..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  明日の予定・引き継ぎ
                </label>
                <textarea
                  rows={3}
                  value={tomorrowPlan}
                  disabled={isReadOnly}
                  onChange={(e) => setTomorrowPlan(e.target.value)}
                  placeholder="翌日の入場予定や持ち込み資材のメモなど..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white disabled:bg-slate-100 focus:ring-1 focus:ring-amber-500"
                />
              </div>
            </div>

            {/* 4. 上長確認・承認パネル（提出済み日報の閲覧時） */}
            {canReview && report && (
              <div className="bg-emerald-50/70 rounded-2xl border border-emerald-200 p-5 space-y-3">
                <h3 className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-emerald-600" />
                  上長確認・フィードバック
                </h3>
                <textarea
                  rows={2}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="確認コメントや差し戻し理由を入力..."
                  className="w-full px-3 py-2 text-xs border border-emerald-300 rounded-xl bg-white"
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {onRemandReport && (
                    <button
                      type="button"
                      onClick={() => onRemandReport(report.id, reviewComment)}
                      className="px-4 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      差し戻す
                    </button>
                  )}
                  {onReviewReport && (
                    <button
                      type="button"
                      onClick={() => onReviewReport(report.id, reviewComment)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      確認済にする
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Calendar as CalendarIcon,
  Users,
  CheckCircle2,
  AlertCircle,
  Clock,
  MapPin,
  FileText,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  EyeOff,
  CornerDownRight,
  Check,
  Plus,
  Trash2,
  FileCheck,
  ClipboardList,
  Sparkles,
  ExternalLink,
  Layers,
  Tag,
  Building,
  UserCheck,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  CalendarDays,
  Filter,
  Search,
  Loader2,
  Save,
  RotateCcw,
  CloudCheck,
  History,
  Server,
  HardDrive,
  AlertTriangle,
  Info,
  Wifi,
  WifiOff,
  HelpCircle,
  Lock,
  StickyNote,
  Mail,
  Printer,
  Phone,
  Globe,
  FileCheck2,
  Send,
  Edit3,
  Copy
} from 'lucide-react';
import { User, CalendarEvent, OfficeMaster, DivisionMaster } from '../types';
import { ConfirmModal, ConfirmModalState } from './ConfirmModal';
import { MemberSelector } from './MemberSelector';
import { triggerOpenUserModal } from '../utils/userModal';
import {
  resolveOffice,
  resolveOfficeName,
  isSameOffice,
  doesUserMatchOffice,
  resolveDivisionName,
  doesUserMatchDivision,
  isUserInMaintenanceDivision,
} from '../utils/masterResolver';
import { sortUsersByDivision } from '../utils/userSort';
import {
  InspectionItem,
  InspectionMetaA,
  InspectionFaxStatus,
  InspectionMailStatus,
  InspectionTelStatus,
  InspectionPosterType,
  InspectionWorkNoticeType,
  InspectionWebEntryType,
  InspectionTimeSlotType,
  getInspectionTimeSlotType,
  resolveCalendarTimesForItem,
  formatInspectionTimeLabel,
  parseInspectionExcel,
  ExcelParseDiagnostics,
  isDummyJobNo,
  buildJobNoReplacementPlan,
  generateSampleInspectionExcel,
  generateDemoInspectionItems,
  saveSiteMasterEntry,
  fetchSiteMastersFromServer,
  applyMasterToItem,
  batchApplyMasterToItems,
  duplicateInspectionItem,
  copyMonthInspectionSchedule,
  exportInspectionCalendarMatrixToExcel
} from '../utils/excelInspection';
import { getAvatarUrl } from '../utils/avatar';
import { markEventAsRead } from '../utils/notifications';
import { API_BASE_URL } from '../config/api';
import {
  getAllInspectionReports,
  fetchInspectionReportsApi,
  getAllCrmInspectionData,
  fetchCrmInspectionDataApi,
  saveCrmInspectionDataList,
} from '../utils/inspectionReportStorage';
import { InspectionReportRecord, CrmInspectionData } from '../types/inspectionReport';
import {
  parseMultipleCrmInspectionPdfs,
  normalizeJobNo,
  isSameJobNo,
} from '../utils/crmInspectionPdfParser';
import { ensureJstIsoString, getLocalDateStr } from '../utils/dateUtils';
import { fetchFullEventDetail } from '../utils/eventDetailHydrator';

interface InspectionSchedulerProps {
  allUsers: User[];
  currentUser: User;
  offices?: OfficeMaster[];
  divisions?: DivisionMaster[];
  events?: CalendarEvent[];
  onAddEvents: (events: CalendarEvent[]) => void;
  onUpdateEvent?: (event: CalendarEvent) => void | Promise<boolean | void>;
  onDeleteEvent?: (eventId: string) => void;
  onNavigateToCalendar?: () => void;
}

type StepType = 'import' | 'assign_date' | 'assign_member' | 'completed' | 'overview';

export function InspectionScheduler({
  allUsers,
  currentUser,
  offices = [],
  divisions = [],
  events = [],
  onAddEvents,
  onUpdateEvent,
  onDeleteEvent,
  onNavigateToCalendar
}: InspectionSchedulerProps) {
  const [currentStep, setCurrentStep] = useState<StepType>('import');
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({ isOpen: false, title: '', message: '' });

  // Excel / アイテム状態 (前回記憶 または 当月 YYYY-MM を初期値とする)
  const [targetYearMonth, setTargetYearMonth] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('inspection_scheduler_target_ym');
      if (saved && /^\d{4}-\d{2}$/.test(saved)) {
        return saved;
      }
    } catch (_) {}
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  });

  // 対象年月が切り替わったら localStorage に記憶保存
  useEffect(() => {
    if (targetYearMonth && /^\d{4}-\d{2}$/.test(targetYearMonth)) {
      try {
        localStorage.setItem('inspection_scheduler_target_ym', targetYearMonth);
      } catch (_) {}
    }
  }, [targetYearMonth]);
  const [items, setItems] = useState<InspectionItem[]>([]);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);

  // 点検報告書データ（サイン受領済みの現場を自動ロックして再配置制限）
  const [inspectionReports, setInspectionReports] = useState<InspectionReportRecord[]>(() => getAllInspectionReports());

  // 報告書一覧の最新化（マウント時および定期）
  const refreshInspectionReports = useCallback(async () => {
    try {
      const serverReports = await fetchInspectionReportsApi();
      if (serverReports && Array.isArray(serverReports)) {
        setInspectionReports(serverReports);
      } else {
        setInspectionReports(getAllInspectionReports());
      }
    } catch (_) {
      setInspectionReports(getAllInspectionReports());
    }
  }, []);

  useEffect(() => {
    refreshInspectionReports();
    const interval = setInterval(refreshInspectionReports, 30000); // 30秒ごとに報告書状態を最新同期
    return () => clearInterval(interval);
  }, [refreshInspectionReports]);

  // 点検報告書が提出完了（お客様サイン受領済）しているかどうかのロック判定
  const isItemReportLocked = useCallback((item: InspectionItem | null | undefined): boolean => {
    if (!item) return false;
    if (inspectionReports.length === 0) return false;

    // 1. 作業No (jobNo) での照合（ゼロ埋め有無を自動吸収）
    if (item.jobNo && item.jobNo.trim()) {
      const targetJob = item.jobNo.trim();
      const match = inspectionReports.find((r) => 
        isSameJobNo(r.jobNo, targetJob) && (r.status === 'signed' || Boolean(r.customerSignature))
      );
      if (match) return true;
    }

    // 2. カレンダーイベントID (eventId) での照合
    if (item.eventId) {
      const match = inspectionReports.find((r) => 
        r.scheduleEventId === item.eventId && (r.status === 'signed' || Boolean(r.customerSignature))
      );
      if (match) return true;
    }

    // 3. 現場名 + 点検日での照合
    if (item.siteName && item.assignedDate) {
      const targetName = item.siteName.trim();
      const targetDate = item.assignedDate.trim();
      const match = inspectionReports.find((r) => 
        r.customerName?.trim() === targetName && 
        r.inspectionDate === targetDate && 
        (r.status === 'signed' || Boolean(r.customerSignature))
      );
      if (match) return true;
    }

    return false;
  }, [inspectionReports]);

  // 自動保存・下書き状態管理
  type SyncDestination = 'server' | 'local_only';
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [syncDestination, setSyncDestination] = useState<SyncDestination>('server');
  const [syncDetailNote, setSyncDetailNote] = useState<string>('');
  const [showSyncInfoModal, setShowSyncInfoModal] = useState<boolean>(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [isLoadingDraft, setIsLoadingDraft] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [carriedOverBanner, setCarriedOverBanner] = useState<{ prevMonth: string; count: number } | null>(null);
  const [migratedBanner, setMigratedBanner] = useState<{ sourceYm: string; count: number; officeName: string } | null>(null);
  const isInitialMountRef = useRef<boolean>(true);
  const isImportingRef = useRef<boolean>(false);
  const lastSavedJsonRef = useRef<string>('');
  const autoSaveTimerRef = useRef<any>(null);

  // 検索・フィルター
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'placed' | 'registered' | 'hidden' | 'carried_over'>('pending');

  // 拠点自動フィルタリング (デフォルト: ログインユーザーの自拠点・マスター解決優先)
  const resolvedUserOfficeMaster = useMemo(
    () => resolveOffice(currentUser.officeId || currentUser.office || (currentUser.department ? currentUser.department.split(/\s+/)[0] : ''), offices),
    [currentUser.officeId, currentUser.office, currentUser.department, offices]
  );
  const userOffice = resolvedUserOfficeMaster?.name || currentUser.office || (currentUser.department ? currentUser.department.split(/\s+/)[0] : '') || '';

  const [selectedOfficeFilter, setSelectedOfficeFilter] = useState<string>(() => {
    return userOffice || '本社';
  });

  const getDraftKey = useCallback((ym: string, officeFilter: string) => {
    const off = (!officeFilter || officeFilter === 'all') ? (userOffice || '本社') : officeFilter;
    return `${ym}_${off}`;
  }, [userOffice]);

  const activeDraftKey = useMemo(() => {
    return getDraftKey(targetYearMonth, selectedOfficeFilter);
  }, [targetYearMonth, selectedOfficeFilter, getDraftKey]);

  const availableOffices = useMemo(() => {
    const list: string[] = [];
    const addUniqueOffice = (nameOrId?: string) => {
      if (!nameOrId) return;
      const resolved = resolveOffice(nameOrId, offices);
      const canonicalName = resolved?.name || nameOrId;
      if (!list.some((existing) => isSameOffice(existing, canonicalName, offices))) {
        list.push(canonicalName);
      }
    };

    // 1. 管理者メニューの拠点マスターからアクティブな拠点を追加
    if (offices && offices.length > 0) {
      offices.filter((o) => (o as any).isActive !== false).forEach((o) => addUniqueOffice(o.name));
    } else {
      // マスター未登録・ロード前のフォールバック
      if (userOffice) addUniqueOffice(userOffice);
      allUsers.forEach((u) => {
        if (u.officeId || u.office) addUniqueOffice(u.officeId || u.office);
      });
    }

    // ログインユーザーの自拠点も選択肢に確実に含める
    if (userOffice) addUniqueOffice(userOffice);

    return list.filter(Boolean);
  }, [offices, allUsers, userOffice]);

  const isItemInOffice = useCallback((item: InspectionItem, filter: string) => {
    if (!filter || filter === 'all') return true;

    // 1. マスターID / コード / 正規化拠点名による厳密照合
    if (item.officeId && isSameOffice(item.officeId, filter, offices)) {
      return true;
    }
    if ((item as any).office && isSameOffice((item as any).office, filter, offices)) {
      return true;
    }
    if (item.department && isSameOffice(item.department, filter, offices)) {
      return true;
    }

    const resolvedFilter = resolveOffice(filter, offices);
    const f = (resolvedFilter?.name || filter).trim().toLowerCase();
    const fCore = f.replace(/(支店|営業所|本社|事業所|拠点)$/, '');

    if ((item as any).office) {
      const io = String((item as any).office).toLowerCase();
      const ioCore = io.replace(/(支店|営業所|本社|事業所|拠点)$/, '');
      if (io.includes(f) || f.includes(io) || (fCore && ioCore && (io.includes(fCore) || fCore.includes(ioCore)))) {
        return true;
      }
    }

    if (item.department) {
      const dep = item.department.toLowerCase();
      const depCore = dep.replace(/(支店|営業所|本社|事業所|拠点)$/, '');
      if (dep.includes(f) || f.includes(dep) || (fCore && depCore && (dep.includes(fCore) || fCore.includes(depCore)))) {
        return true;
      }
    }

    if (item.area && (item.area.toLowerCase().includes(f) || (fCore && item.area.toLowerCase().includes(fCore)))) {
      return true;
    }

    if (item.address && (item.address.toLowerCase().includes(f) || (fCore && item.address.toLowerCase().includes(fCore)))) {
      return true;
    }

    // 拠点情報が存在しないデータの場合は隠さず表示する
    if (!item.department && !(item as any).office && !item.officeId && !item.area) {
      return true;
    }

    return false;
  }, [offices]);

  const officeFilteredItems = useMemo(() => {
    if (selectedOfficeFilter === 'all') return items;
    return items.filter((item) => isItemInOffice(item, selectedOfficeFilter));
  }, [items, selectedOfficeFilter, isItemInOffice]);

  // 仮配置ゾーンでの確定済みスケジュール表示切替（チェックマークで非表示化可能）
  const [showRegisteredInCalendar, setShowRegisteredInCalendar] = useState<boolean>(true);

  // 左側サイドバー（点検予定リスト）の開閉状態
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  // 時間変更ポップアップ表示中のアイテムID
  const [editingTimeItemId, setEditingTimeItemId] = useState<string | null>(null);

  // 備考・メタデータ(A)詳細編集モーダル用状態
  const [metaModalItem, setMetaModalItem] = useState<InspectionItem | null>(null);
  const [metaDraft, setMetaDraft] = useState<InspectionMetaA>({
    remarks: '',
    faxStatus: 'none',
    mailStatus: 'none',
    telStatus: 'none',
    posterType: 'none',
    workNoticeType: 'none',
    webEntryType: 'none',
    timeSlotType: 'custom',
  });

  // メンバー登録時の拠点・部署フィルター（一括担当者指定の拠点・部署選択と連動 / デフォルト: 所属拠点 × 保守）
  const [memberOfficeFilter, setMemberOfficeFilter] = useState<string | null>(null);
  const [memberDivisionFilter, setMemberDivisionFilter] = useState<string | null>(null);

  // メンバー登録画面での表示フィルター ('all' | 'placed' | 'registered')
  const [memberStepFilter, setMemberStepFilter] = useState<'all' | 'placed' | 'registered'>('all');

  // 4. 一覧・保守画面（overview）用ステート
  const [editingMemberItemId, setEditingMemberItemId] = useState<string | null>(null);
  const [detailModalItem, setDetailModalItem] = useState<InspectionItem | null>(null);
  const [overviewStatusFilter, setOverviewStatusFilter] = useState<'all' | 'placed' | 'registered'>('all');
  const [overviewMemberFilter, setOverviewMemberFilter] = useState<string>('all');
  const [overviewOnlyHasItems, setOverviewOnlyHasItems] = useState<boolean>(true); // 一覧性向上のため、初期値は予定のある日のみ（トグルで全日表示可能）
  const [overviewSearchQuery, setOverviewSearchQuery] = useState<string>('');

  // 日時指定手動モーダル
  const [manualModalItem, setManualModalItem] = useState<InspectionItem | null>(null);
  const [manualDate, setManualDate] = useState<string>('');
  const [manualTime, setManualTime] = useState<string>('09:00');

  // 一括担当者指定用
  const [batchUserIds, setBatchUserIds] = useState<string[]>([]);
  const [completedCount, setCompletedCount] = useState<number>(0);
  const [step1Search, setStep1Search] = useState<string>('');

  // 他月からの点検データコピーモーダル用状態
  const [showCopyMonthModal, setShowCopyMonthModal] = useState<boolean>(false);
  const [copySourceMonth, setCopySourceMonth] = useState<string>('2026-07');
  const [copyMode, setCopyMode] = useState<'unassigned' | 'same_day'>('unassigned');
  const [copyStrategy, setCopyStrategy] = useState<'replace' | 'append'>('replace');
  const [copySourceLoading, setCopySourceLoading] = useState<boolean>(false);
  const [copySourceItems, setCopySourceItems] = useState<InspectionItem[]>([]);
  const [copySuccessToast, setCopySuccessToast] = useState<string | null>(null);

  // Excel取り込み時の確認・不一致・上書き/追加/作業No差し替え確認モーダル用状態
  const [pendingExcelImport, setPendingExcelImport] = useState<{
    fileYearMonth: string;
    items: InspectionItem[];
    fileName: string;
    isMismatch: boolean;
    diagnostics?: ExcelParseDiagnostics;
  } | null>(null);
  const [excelImportTargetMonthChoice, setExcelImportTargetMonthChoice] = useState<'excel_month' | 'current_selected'>('excel_month');
  const [excelImportStrategyChoice, setExcelImportStrategyChoice] = useState<'replace' | 'append' | 'replace_job_no'>('replace');
  const [targetMonthExistingItems, setTargetMonthExistingItems] = useState<InspectionItem[]>([]);
  const [isLoadingTargetExisting, setIsLoadingTargetExisting] = useState<boolean>(false);

  // モーダル表示中・取り込み先年月変更時に、対象年月の既存データを読み込んで「作業No差し替え」プレビューを算出
  useEffect(() => {
    if (!pendingExcelImport) {
      setTargetMonthExistingItems([]);
      setIsLoadingTargetExisting(false);
      return;
    }

    const chosenYm = excelImportTargetMonthChoice === 'excel_month'
      ? pendingExcelImport.fileYearMonth
      : targetYearMonth;

    let cancelled = false;

    const applyExistingAndAutoSelect = (existingList: InspectionItem[]) => {
      if (cancelled) return;
      setTargetMonthExistingItems(existingList);

      const hasDummyExisting = existingList.some((it) => isDummyJobNo(it.jobNo));
      const hasValidExcelJobNo = pendingExcelImport.items.some((it) => Boolean(it.jobNo && !isDummyJobNo(it.jobNo)));
      if (existingList.length > 0 && hasDummyExisting && hasValidExcelJobNo) {
        setExcelImportStrategyChoice('replace_job_no');
      } else if (existingList.length === 0) {
        setExcelImportStrategyChoice((prev) => (prev === 'replace_job_no' ? 'replace' : prev));
      }
    };

    if (chosenYm === targetYearMonth) {
      setIsLoadingTargetExisting(false);
      applyExistingAndAutoSelect(items);
      return;
    }

    const loadTargetMonthDraft = async () => {
      setIsLoadingTargetExisting(true);
      const draftKey = getDraftKey(chosenYm, selectedOfficeFilter);
      let loaded: InspectionItem[] = [];
      try {
        const res = await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(draftKey)}`, {
          headers: { Accept: 'application/json' },
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.items) && data.items.length > 0) {
            loaded = data.items;
          }
        }
      } catch (_) {}

      if (loaded.length === 0) {
        try {
          const localByKey = localStorage.getItem(`inspection_draft_${draftKey}`);
          if (localByKey) {
            const parsed = JSON.parse(localByKey);
            if (Array.isArray(parsed) && parsed.length > 0) loaded = parsed;
          }
        } catch (_) {}
      }

      if (loaded.length === 0 && draftKey !== chosenYm) {
        try {
          const localOld = localStorage.getItem(`inspection_draft_${chosenYm}`);
          if (localOld) {
            const parsed = JSON.parse(localOld);
            if (Array.isArray(parsed) && parsed.length > 0) loaded = parsed;
          }
        } catch (_) {}
      }

      if (!cancelled) {
        setIsLoadingTargetExisting(false);
        applyExistingAndAutoSelect(loaded);
      }
    };

    loadTargetMonthDraft();
    return () => {
      cancelled = true;
    };
  }, [pendingExcelImport, excelImportTargetMonthChoice, targetYearMonth, selectedOfficeFilter, items, getDraftKey]);

  const jobNoReplacementPlan = useMemo(() => {
    if (!pendingExcelImport || targetMonthExistingItems.length === 0) return null;
    return buildJobNoReplacementPlan(targetMonthExistingItems, pendingExcelImport.items);
  }, [pendingExcelImport, targetMonthExistingItems]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // CRM点検報告書PDF（物件No・設置場所・型式マッピング）取込状態
  const crmPdfInputRef = useRef<HTMLInputElement>(null);
  const [crmDataList, setCrmDataList] = useState<CrmInspectionData[]>(() => getAllCrmInspectionData());
  const [isDraggingCrmPdf, setIsDraggingCrmPdf] = useState<boolean>(false);
  const [isParsingCrmPdf, setIsParsingCrmPdf] = useState<boolean>(false);
  const [isSavingCrmPdf, setIsSavingCrmPdf] = useState<boolean>(false);
  const [crmPdfError, setCrmPdfError] = useState<string | null>(null);
  const [pendingCrmPdfImport, setPendingCrmPdfImport] = useState<{
    fileNames: string[];
    items: CrmInspectionData[];
    totalPages: number;
    skippedPages: number[];
    detectedYearMonths: string[];
    totalDoors: number;
  } | null>(null);

  useEffect(() => {
    fetchCrmInspectionDataApi().then((list) => {
      if (Array.isArray(list)) {
        setCrmDataList(list);
      }
    });
    // サーバー保存の現場コード主軸マスターを最新取得（旧ローカルキャッシュも自動移行）
    fetchSiteMastersFromServer(currentUser?.name).catch(() => {});
  }, [currentUser?.name]);

  const crmByJobNoMap = useMemo(() => {
    const map = new Map<string, CrmInspectionData>();
    for (const crm of crmDataList) {
      const key = normalizeJobNo(crm.jobNo);
      if (key) map.set(key, crm);
    }
    return map;
  }, [crmDataList]);

  const schedulerJobNoSet = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      const key = normalizeJobNo(it.jobNo);
      if (key) set.add(key);
    }
    return set;
  }, [items]);

  const matchedSchedulerCrmCount = useMemo(() => {
    if (items.length === 0 || crmByJobNoMap.size === 0) return 0;
    return items.filter((it) => {
      const key = normalizeJobNo(it.jobNo);
      return Boolean(key && crmByJobNoMap.has(key));
    }).length;
  }, [items, crmByJobNoMap]);

  // ==========================================
  // 前月 / 翌月 計算ヘルパー
  // ==========================================
  const getPrevMonth = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return '';
    const d = new Date(y, m - 2, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const getNextMonth = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return '';
    const d = new Date(y, m, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  // ==========================================
  // 下書きロード & 前月繰越自動引き継ぎ処理 (拠点×年月キー対応)
  // ==========================================
  const loadDraftAndCarryOver = useCallback(async (ym: string, officeFilter: string, isManualSync = false) => {
    if (isImportingRef.current) return;
    if (isManualSync) setIsSyncing(true);
    else setIsLoadingDraft(true);

    const draftKey = getDraftKey(ym, officeFilter);

    try {
      // 1. APIから下書きを取得
      let loadedItems: InspectionItem[] = [];
      let loadedTime: string | null = null;
      let fromServer = false;
      let storageType = 'file';

      try {
        const resDraft = await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(draftKey)}`, {
          headers: {
            'Accept': 'application/json',
          }
        });
        if (resDraft.ok) {
          const draftData = await resDraft.json();
          if (Array.isArray(draftData.items) && draftData.items.length > 0) {
            loadedItems = draftData.items;
            fromServer = true;
            storageType = draftData.storage || 'server';
            if (draftData.lastSavedAt) {
              loadedTime = new Date(draftData.lastSavedAt).toLocaleTimeString('ja-JP', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
            }
          }
        }
      } catch (netErr) {
        console.warn('Draft server fetch failed:', netErr);
      }

      // 2. サーバーにない場合、ローカルストレージを確認
      if (loadedItems.length === 0) {
        try {
          const localSaved = localStorage.getItem(`inspection_draft_${draftKey}`);
          if (localSaved) {
            const parsed = JSON.parse(localSaved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              loadedItems = parsed;
              fromServer = false;
            }
          }
        } catch (_) {}
      }

      // 2.5 拠点キー（draftKey）にデータがない場合、全拠点共通キー（ym）の旧データを検索して引き継ぎ
      if (loadedItems.length === 0 && draftKey !== ym) {
        let isMigrated = false;
        try {
          const resOld = await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(ym)}`, {
            headers: {
              'Accept': 'application/json',
            }
          });
          if (resOld.ok) {
            const oldData = await resOld.json();
            if (Array.isArray(oldData.items) && oldData.items.length > 0) {
              loadedItems = oldData.items;
              fromServer = true;
              isMigrated = true;
            }
          }
        } catch (_) {}

        if (loadedItems.length === 0) {
          try {
            const localOld = localStorage.getItem(`inspection_draft_${ym}`);
            if (localOld) {
              const parsedOld = JSON.parse(localOld);
              if (Array.isArray(parsedOld) && parsedOld.length > 0) {
                loadedItems = parsedOld;
                fromServer = false;
                isMigrated = true;
              }
            }
          } catch (_) {}
        }

        // 旧データを取得できた場合、即座に該当拠点のドラフトキー（draftKey）へ直接保存（自動マイグレーション）
        if (isMigrated && loadedItems.length > 0) {
          saveDraftDirect(draftKey, loadedItems, 'assign_date');
          setMigratedBanner({
            sourceYm: ym,
            count: loadedItems.length,
            officeName: officeFilter
          });
        } else {
          setMigratedBanner(null);
        }
      } else {
        setMigratedBanner(null);
      }

      // 3. 前月からの「翌月繰越」アイテムを確認
      try {
        const resCarry = await fetch(`${API_BASE_URL}/inspection/carry-overs?targetYearMonth=${encodeURIComponent(draftKey)}`, {
          headers: {
            'Accept': 'application/json',
          }
        });
        if (resCarry.ok) {
          const carryData = await resCarry.json();
          if (carryData.carriedOverCount > 0 && Array.isArray(carryData.carriedOverItems)) {
            // 既存のリストに未登録の繰越案件があればマージ
            const existingJobNos = new Set(loadedItems.map(i => i.jobNo));
            const newCarried = carryData.carriedOverItems.filter((i: any) => !existingJobNos.has(i.jobNo));

            if (newCarried.length > 0) {
              loadedItems = [...loadedItems, ...newCarried];
              setCarriedOverBanner({
                prevMonth: carryData.prevMonth,
                count: newCarried.length,
              });
            }
          } else {
            setCarriedOverBanner(null);
          }
        }
      } catch (_) {}

      // もしインポート中フラグが立っていたら上書きをスキップ
      if (isImportingRef.current) return;

      setItems(loadedItems);
      lastSavedJsonRef.current = JSON.stringify(loadedItems);
      if (loadedItems.length > 0) {
        setSaveStatus('saved');
        setSyncDestination(fromServer ? 'server' : 'local_only');
        setSyncDetailNote(
          fromServer
            ? (storageType === 'sql' ? 'SQL Serverデータベースから下書きを読み込みました' : 'サーバー（API/NAS）から下書きを読み込みました')
            : 'このブラウザのローカル一時保存から復元しました（サーバー未接続）'
        );
        setLastSavedTime(loadedTime || new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        if (isInitialMountRef.current) {
          setCurrentStep('assign_date');
        }
      } else {
        setSaveStatus('idle');
        setSyncDestination('server');
        setSyncDetailNote('');
      }
    } catch (err) {
      console.warn('Failed to load inspection draft:', err);
      setSaveStatus('error');
      setSyncDestination('local_only');
    } finally {
      setIsLoadingDraft(false);
      setIsSyncing(false);
      isInitialMountRef.current = false;
    }
  }, [getDraftKey]);

  // 即座にサーバーへ直接永続保存する関数
  const saveDraftDirect = async (draftKey: string, itemsToSave: InspectionItem[], step?: StepType) => {
    setSaveStatus('saving');
    const jsonStr = JSON.stringify(itemsToSave);
    try {
      localStorage.setItem(`inspection_draft_${draftKey}`, jsonStr);
    } catch (_) {}

    try {
      const res = await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(draftKey)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          targetYearMonth: draftKey,
          items: itemsToSave,
          currentStep: step || currentStep,
          savedByUserId: currentUser.id,
          savedByUserName: currentUser.name,
        }),
      });

      const nowFormatted = new Date().toLocaleTimeString('ja-JP', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      if (res.ok) {
        const data = await res.json();
        lastSavedJsonRef.current = jsonStr;
        setSaveStatus('saved');
        setSyncDestination('server');
        setSyncDetailNote(data.storage === 'sql' ? 'SQL Serverデータベースに正常に保存・同期されました' : 'サーバー（API/NAS）に正常に保存・同期されました');
        setLastSavedTime(
          data.lastSavedAt
            ? new Date(data.lastSavedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
            : nowFormatted
        );
      } else {
        lastSavedJsonRef.current = jsonStr;
        setSaveStatus('saved');
        setSyncDestination('local_only');
        setSyncDetailNote(`サーバー未応答 (HTTP ${res.status}): ローカル一時保存`);
        setLastSavedTime(nowFormatted);
      }
    } catch (e: any) {
      lastSavedJsonRef.current = jsonStr;
      setSaveStatus('saved');
      setSyncDestination('local_only');
      setSyncDetailNote('サーバーAPI未接続: ローカル一時保存');
      setLastSavedTime(new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    }
  };

  // 月変更・拠点変更時に自動ロード
  useEffect(() => {
    loadDraftAndCarryOver(targetYearMonth, selectedOfficeFilter);
  }, [targetYearMonth, selectedOfficeFilter, loadDraftAndCarryOver]);

  // ==========================================
  // デバウンス自動保存 (Auto-Save)
  // D&D移動や連続での時間変更時のサーバー通信トラフィックを削減するため、
  // ローカル(localStorage)は即時書き込み、サーバー同期は2.5秒(2500ms)静止後に遅延実行します。
  // ==========================================
  useEffect(() => {
    if (isInitialMountRef.current || isLoadingDraft) return;

    const currentJson = JSON.stringify(items);
    if (currentJson === lastSavedJsonRef.current) return;

    const draftKey = getDraftKey(targetYearMonth, selectedOfficeFilter);

    // 1. ローカルストレージ(ブラウザ)へは即座に書き込み（画面描画のレスポンス爆速化＆ブラウザ閉じ対策）
    try {
      localStorage.setItem(`inspection_draft_${draftKey}`, currentJson);
    } catch (_) {}

    // 操作待機中ステータスに更新
    setSaveStatus('saving');
    setSyncDetailNote('編集中... 2.5秒後にサーバーと同期します');

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    // 2. サーバーAPIへの同期送信は、D&D・操作が静止した 2500ms (2.5秒) 後に1回だけ一括送信
    autoSaveTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(draftKey)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          body: JSON.stringify({
            targetYearMonth: draftKey,
            items,
            savedByUserId: currentUser.id,
            savedByUserName: currentUser.name,
            currentStep,
          }),
        });

        const nowFormatted = new Date().toLocaleTimeString('ja-JP', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        if (res.ok) {
          const data = await res.json();
          lastSavedJsonRef.current = currentJson;
          setSaveStatus('saved');
          setSyncDestination('server');
          setSyncDetailNote(data.storage === 'sql' ? 'SQL Serverデータベースに正常に自動保存・同期されました' : 'サーバー（API/NAS）に正常に自動保存・同期されました');
          setLastSavedTime(
            data.lastSavedAt
              ? new Date(data.lastSavedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
              : nowFormatted
          );
        } else {
          lastSavedJsonRef.current = currentJson;
          setSaveStatus('saved');
          setSyncDestination('local_only');
          setSyncDetailNote(`サーバー未応答 (HTTP ${res.status}): このブラウザ内のみ保存中`);
          setLastSavedTime(nowFormatted);
        }
      } catch (e: any) {
        console.warn('Auto-save server error, saved to local cache:', e);
        lastSavedJsonRef.current = currentJson;
        setSaveStatus('saved');
        setSyncDestination('local_only');
        setSyncDetailNote('サーバーAPI未接続: このブラウザ内のみ保存中');
        setLastSavedTime(new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }
    }, 2500);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [items, targetYearMonth, selectedOfficeFilter, isLoadingDraft, currentUser, currentStep, getDraftKey]);

  // 下書きクリア（リセット）
  const handleClearDraft = async () => {
    if (items.length === 0) return;
    const draftKey = getDraftKey(targetYearMonth, selectedOfficeFilter);
    const officeLabel = selectedOfficeFilter !== 'all' ? ` [${selectedOfficeFilter}]` : '';

    setConfirmModal({
      isOpen: true,
      title: '下書き作業データの初期化',
      message: `${targetYearMonth}${officeLabel} の下書き作業データを初期化しますか？\n（配置・未配置・繰越状態がクリアされます）`,
      confirmText: '初期化する',
      cancelText: 'キャンセル',
      type: 'danger',
      onConfirm: async () => {
        try {
          await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(draftKey)}`, {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ targetYearMonth: draftKey })
          });
          localStorage.removeItem(`inspection_draft_${draftKey}`);
          setItems([]);
          lastSavedJsonRef.current = JSON.stringify([]);
          setSaveStatus('idle');
          setLastSavedTime(null);
          setCarriedOverBanner(null);
        } catch (e) {
          console.error('Failed to clear draft:', e);
        }
      }
    });
  };

  // ローカル保存データ（localStorage）の完全消去・クリア
  const handleClearLocalData = (clearAll = false) => {
    const draftKey = getDraftKey(targetYearMonth, selectedOfficeFilter);
    const officeLabel = selectedOfficeFilter !== 'all' ? ` [${selectedOfficeFilter}]` : '';

    const message = clearAll
      ? 'このブラウザ（PC）内に保存されている【すべての年月・拠点】の点検下書きローカルデータを全削除（クリア）しますか？\n\n※サーバー上のデータには影響しませんが、ブラウザに一時保存されていた未同期のデータは消去されます。'
      : `${targetYearMonth}${officeLabel} のブラウザ内（ローカル）保存データを削除してリセットしますか？\n\n※サーバーデータとの不整合を解消したい場合や、ブラウザのキャッシュを初期化したい場合に実行してください。`;

    setConfirmModal({
      isOpen: true,
      title: 'ローカルデータの削除・リセット',
      message,
      confirmText: '削除・リセット',
      cancelText: 'キャンセル',
      type: 'warning',
      onConfirm: () => {
        if (clearAll) {
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && (key.startsWith('inspection_draft_') || key === 'inspection_drafts')) {
              keysToRemove.push(key);
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
        } else {
          localStorage.removeItem(`inspection_draft_${draftKey}`);
          localStorage.removeItem(`inspection_draft_${targetYearMonth}`);
        }

        setItems([]);
        lastSavedJsonRef.current = JSON.stringify([]);
        setSaveStatus('idle');
        setLastSavedTime(null);
        setCarriedOverBanner(null);
        setMigratedBanner(null);

        // サーバーからの再取得を試行
        loadDraftAndCarryOver(targetYearMonth, selectedOfficeFilter, true);
      }
    });
  };

  // 手動同期
  const handleManualSync = () => {
    loadDraftAndCarryOver(targetYearMonth, selectedOfficeFilter, true);
  };

  // ==========================================
  // メンバー登録画面で表示するユーザー一覧（一括担当者指定の拠点・部署選択と連動 / 初期値: 所属拠点 × 保守）
  // ==========================================
  const defaultMemberOfficeKey = useMemo(
    () => resolvedUserOfficeMaster?.id || currentUser.officeId || userOffice || 'all',
    [resolvedUserOfficeMaster, currentUser.officeId, userOffice]
  );

  const selectableUsers = useMemo(() => {
    const effectiveOffice = memberOfficeFilter ?? defaultMemberOfficeKey;
    const effectiveDivision = memberDivisionFilter;

    const list = allUsers.filter((u) => {
      if (effectiveOffice && effectiveOffice !== 'all') {
        if (!doesUserMatchOffice(u, effectiveOffice, offices)) return false;
      }
      if (effectiveDivision === null) {
        if (!isUserInMaintenanceDivision(u, divisions)) return false;
      } else if (effectiveDivision !== 'all') {
        if (!doesUserMatchDivision(u, effectiveDivision, divisions)) return false;
      }
      return true;
    });

    return sortUsersByDivision(list, divisions);
  }, [allUsers, offices, divisions, memberOfficeFilter, memberDivisionFilter, defaultMemberOfficeKey]);

  const activeMemberFilterLabel = useMemo(() => {
    const effectiveOffice = memberOfficeFilter ?? defaultMemberOfficeKey;
    const officeLabel =
      !effectiveOffice || effectiveOffice === 'all'
        ? '全拠点'
        : resolveOfficeName(effectiveOffice, offices) || effectiveOffice;
    const divisionLabel =
      memberDivisionFilter === null
        ? '保守'
        : memberDivisionFilter === 'all'
        ? '全部署'
        : resolveDivisionName(memberDivisionFilter, divisions) || memberDivisionFilter;
    return `${officeLabel} / ${divisionLabel}`;
  }, [memberOfficeFilter, memberDivisionFilter, defaultMemberOfficeKey, offices, divisions]);

  // ==========================================
  // カレンダーの日付リスト生成 (対象年月の1日〜末日)
  // ==========================================
  const getDaysInMonthList = (yearMonthStr: string) => {
    const [year, month] = yearMonthStr.split('-').map(Number);
    if (!year || !month) return [];

    const daysCount = new Date(year, month, 0).getDate();
    const days = [];

    for (let d = 1; d <= daysCount; d++) {
      const dayStr = String(d).padStart(2, '0');
      const monthStr = String(month).padStart(2, '0');
      const dateKey = `${year}-${monthStr}-${dayStr}`;
      
      const dateObj = new Date(year, month - 1, d);
      const dayOfWeekNum = dateObj.getDay();
      const dayOfWeekMap = ['日', '月', '火', '水', '木', '金', '土'];
      const dayOfWeekStr = dayOfWeekMap[dayOfWeekNum];

      days.push({
        dateKey,
        dayNumber: d,
        monthNumber: month,
        dayOfWeekStr,
        dayOfWeekNum,
        isWeekend: dayOfWeekNum === 0 || dayOfWeekNum === 6,
        isSunday: dayOfWeekNum === 0,
        isSaturday: dayOfWeekNum === 6,
      });
    }

    return days;
  };

  const monthDays = getDaysInMonthList(targetYearMonth);

  // 30分刻みの時間候補リスト
  const TIME_OPTIONS_30MIN = [
    '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30',
    '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30',
    '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30',
    '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'
  ];

  // ------------------------------------------
  // 指定日の配置アイテムの時間ヘルパー（全件9:00スタート、個別設定時間を維持）
  // ------------------------------------------
  const recalculateTimesForDateList = (
    currentItems: InspectionItem[],
    dateKey: string,
    orderedSameDayItems?: InspectionItem[]
  ): InspectionItem[] => {
    const sameDay = orderedSameDayItems || currentItems.filter((i) => i.status === 'placed' && i.assignedDate === dateKey);
    const otherItems = currentItems.filter((i) => !(i.status === 'placed' && i.assignedDate === dateKey));

    const updatedSameDay = sameDay.map((item) => {
      const slotType = getInspectionTimeSlotType(item);
      let startStr: string;
      let endStr: string;
      if (slotType === 'undecided' || slotType === 'am') {
        startStr = '09:00';
        endStr = '10:00';
      } else if (slotType === 'pm') {
        startStr = '13:00';
        endStr = '14:00';
      } else {
        // 既存の時間が設定されていれば維持、なければすべて9:00〜10:00を初期値とする
        startStr = item.assignedStartTime || '09:00';
        endStr = item.assignedEndTime || '';
        if (!endStr) {
          const [h, m] = startStr.split(':').map(Number);
          const endH = Math.min(23, h + 1);
          endStr = `${String(endH).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
        }
      }
      return {
        ...item,
        status: 'placed' as const,
        assignedDate: dateKey,
        assignedStartTime: startStr,
        assignedEndTime: endStr,
        timeSlotType: slotType,
      };
    });

    return [...otherItems, ...updatedSameDay];
  };

  // ------------------------------------------
  // 点検予定アイテムに対応するカレンダー予定を安全に特定（日付・作業No優先で誤一致を防止）
  // ------------------------------------------
  const buildInspectionEventMemo = useCallback((item: InspectionItem): string => {
    const slotType = getInspectionTimeSlotType(item);
    return [
      `【作業No】${item.jobNo || '未設定'}`,
      item.siteCode ? `【現場コード】${item.siteCode}` : '',
      slotType !== 'custom' ? `【時間帯】${slotType === 'undecided' ? '未定' : slotType.toUpperCase()}` : '',
      `【台数】${item.quantity}台`,
      item.workName ? `【作業名】${item.workName}${item.workCategory ? ` (区分: ${item.workCategory})` : ''}` : '',
      item.contractNo ? `【契約No】${item.contractNo}` : '',
      item.area ? `【地区】${item.area}` : '',
      `【客先規則】${item.customerRules || 'なし'}`,
      item.department ? `【部門】${item.department}` : '',
      item.conditions ? `【条件/警告】${item.conditions}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }, []);

  const findMatchingCalendarEvent = useCallback(
    (
      item: Pick<InspectionItem, 'eventId' | 'jobNo' | 'siteName' | 'assignedDate'>,
      excludeEventIds?: Set<string>
    ): CalendarEvent | undefined => {
      if (!events || events.length === 0) return undefined;
      const isAvailable = (ev: CalendarEvent) => !excludeEventIds || !excludeEventIds.has(ev.id);
      const rawDate = (item.assignedDate || '').trim();
      const itemDatePart = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;

      // 1. eventId 完全一致
      if (item.eventId) {
        const byId = events.find((ev) => isAvailable(ev) && ev.id === item.eventId);
        if (byId) return byId;
      }

      // 2. 作業No 一致（同日優先 → 全体）
      if (item.jobNo) {
        const jobTag = `【作業No】${item.jobNo}`;
        if (itemDatePart) {
          const byJobAndDate = events.find(
            (ev) =>
              isAvailable(ev) &&
              ev.memo &&
              ev.memo.includes(jobTag) &&
              getLocalDateStr(ev.start) === itemDatePart
          );
          if (byJobAndDate) return byJobAndDate;
        }
        const byJob = events.find((ev) => isAvailable(ev) && ev.memo && ev.memo.includes(jobTag));
        if (byJob) return byJob;
      }

      // 3. 点検種別 + 同日(JST) + 現場名一致（description欠損で迷子になった予定も確実に特定）
      if (itemDatePart) {
        const byDateAndTitle = events.find(
          (ev) =>
            isAvailable(ev) &&
            ev.type === 'inspection' &&
            getLocalDateStr(ev.start) === itemDatePart &&
            ev.title === item.siteName
        );
        if (byDateAndTitle) return byDateAndTitle;
      }

      // 4. 対象年月内の点検種別 + 現場名一致（参加メンバー欠損の迷子予定を優先）
      const byMonthOrphan = events.find(
        (ev) =>
          isAvailable(ev) &&
          ev.type === 'inspection' &&
          getLocalDateStr(ev.start).startsWith(targetYearMonth) &&
          ev.title === item.siteName &&
          (!ev.attendees || ev.attendees.length === 0)
      );
      if (byMonthOrphan) return byMonthOrphan;

      return undefined;
    },
    [events, targetYearMonth]
  );

  // ------------------------------------------
  // 確定済み点検予定の再配置・時間変更に伴うカレンダー予定の自動同期
  // ※ description(JSON)欠落によるattendees・memo消失を防ぐため必ず onUpdateEvent 経由で更新する
  // ------------------------------------------
  const syncCalendarEventForMovedItem = useCallback((
    updatedItem: InspectionItem,
    newDateKey: string,
    newStartTime?: string,
    newEndTime?: string
  ) => {
    if (!events || events.length === 0) return;

    const matchedEvent = findMatchingCalendarEvent(updatedItem);
    if (!matchedEvent) return;

    const resolvedTimes = resolveCalendarTimesForItem(updatedItem);
    const startH = newStartTime || resolvedTimes.startTime;
    const endH = newEndTime || resolvedTimes.endTime;

    const safeStartIso = ensureJstIsoString(`${newDateKey}T${startH}:00`);
    const safeEndIso = ensureJstIsoString(`${newDateKey}T${endH}:00`);

    const resolvedAttendees =
      matchedEvent.attendees && matchedEvent.attendees.length > 0
        ? matchedEvent.attendees
        : updatedItem.assignedUsers && updatedItem.assignedUsers.length > 0
        ? updatedItem.assignedUsers
        : [currentUser];

    const updatedEvent: CalendarEvent = {
      ...matchedEvent,
      start: safeStartIso,
      end: safeEndIso,
      attendees: resolvedAttendees,
      updatedAt: new Date().toISOString(),
    };

    if (onUpdateEvent) {
      void onUpdateEvent(updatedEvent);
    }
  }, [events, findMatchingCalendarEvent, onUpdateEvent, currentUser]);

  // ------------------------------------------
  // 時間帯区分（時間指定 / 未定 / AM / PM）＆ 30分刻み時間更新ハンドラー
  // 未定: 09:00〜10:00 / AM: 09:00〜10:00 / PM: 13:00〜14:00 でカレンダー登録・同期
  // ------------------------------------------
  const handleUpdateItemTimeSlot = (
    itemId: string,
    slotType: InspectionTimeSlotType,
    newStart?: string,
    newEnd?: string
  ) => {
    const targetItem = items.find((i) => i.id === itemId);
    if (targetItem && targetItem.status === 'registered') {
      if (isItemReportLocked(targetItem)) {
        alert('🔒 点検報告書が提出済みのため、作業時間を変更することはできません。');
        return;
      }
    }

    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;

        let resolvedStart: string;
        let resolvedEnd: string;

        if (slotType === 'undecided' || slotType === 'am') {
          resolvedStart = '09:00';
          resolvedEnd = '10:00';
        } else if (slotType === 'pm') {
          resolvedStart = '13:00';
          resolvedEnd = '14:00';
        } else {
          resolvedStart = newStart || item.assignedStartTime || '09:00';
          if (newEnd) {
            resolvedEnd = newEnd;
          } else if (newStart) {
            const [h, m] = resolvedStart.split(':').map(Number);
            const endH = Math.min(23, h + 1);
            resolvedEnd = `${String(endH).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
          } else {
            resolvedEnd = item.assignedEndTime || '10:00';
          }
        }

        const nextMetaA: InspectionMetaA = {
          ...item.metaA,
          timeSlotType: slotType,
        };

        if (item.siteCode || item.jobNo) {
          saveSiteMasterEntry(item.siteCode || item.jobNo, {
            siteCode: item.siteCode,
            jobNo: item.jobNo,
            siteName: item.siteName,
            metaA: nextMetaA,
            lastPlacedStartTime: resolvedStart,
            lastPlacedEndTime: resolvedEnd,
            updatedBy: currentUser?.name,
          });
        }

        const updatedItem: InspectionItem = {
          ...item,
          timeSlotType: slotType,
          metaA: nextMetaA,
          assignedStartTime: resolvedStart,
          assignedEndTime: resolvedEnd,
        };

        // 確定済みアイテムならカレンダーイベント本体も即座に同期更新
        if (item.status === 'registered' && item.assignedDate) {
          syncCalendarEventForMovedItem(updatedItem, item.assignedDate, resolvedStart, resolvedEnd);
        }

        return updatedItem;
      })
    );
  };

  // 時間の30分刻み直接更新ハンドラー（時間指定モードとして更新）
  const handleUpdateItemTime = (itemId: string, newStart: string, newEnd?: string) => {
    handleUpdateItemTimeSlot(itemId, 'custom', newStart, newEnd);
  };

  // ------------------------------------------
  // メタデータ (A) のクイック循環・トグル更新ハンドラー
  // ------------------------------------------
  // Faxステータス: 必要(赤) -> 送付済(黄) -> 確定済(緑) -> 必要(赤)...
  const handleCycleFaxStatus = (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          const current = item.metaA?.faxStatus || 'none';
          let next: InspectionFaxStatus = 'required';
          if (current === 'required') next = 'sent';
          else if (current === 'sent') next = 'confirmed';
          else if (current === 'confirmed') next = 'required';
          const newMetaA = {
            ...item.metaA,
            faxStatus: next,
          };
          if (item.siteCode || item.jobNo) {
            saveSiteMasterEntry(item.siteCode || item.jobNo, {
              siteCode: item.siteCode,
              jobNo: item.jobNo,
              siteName: item.siteName,
              metaA: newMetaA,
              updatedBy: currentUser?.name,
            });
          }
          return {
            ...item,
            metaA: newMetaA,
          };
        }
        return item;
      })
    );
  };

  // Mailステータス: 必要(赤) -> 送付済(黄) -> 確定済(緑) -> 必要(赤)...
  const handleCycleMailStatus = (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          const current = item.metaA?.mailStatus || 'none';
          let next: InspectionMailStatus = 'required';
          if (current === 'required') next = 'sent';
          else if (current === 'sent') next = 'confirmed';
          else if (current === 'confirmed') next = 'required';
          const newMetaA = {
            ...item.metaA,
            mailStatus: next,
          };
          if (item.siteCode || item.jobNo) {
            saveSiteMasterEntry(item.siteCode || item.jobNo, {
              siteCode: item.siteCode,
              jobNo: item.jobNo,
              siteName: item.siteName,
              metaA: newMetaA,
              updatedBy: currentUser?.name,
            });
          }
          return {
            ...item,
            metaA: newMetaA,
          };
        }
        return item;
      })
    );
  };

  // Telステータス: 必要(赤) -> 確認済(緑) -> 必要(赤)...
  const handleCycleTelStatus = (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          const current = item.metaA?.telStatus || 'none';
          let next: InspectionTelStatus = 'required';
          if (current === 'required') next = 'confirmed';
          else if (current === 'confirmed') next = 'required';
          const newMetaA = {
            ...item.metaA,
            telStatus: next,
          };
          if (item.siteCode || item.jobNo) {
            saveSiteMasterEntry(item.siteCode || item.jobNo, {
              siteCode: item.siteCode,
              jobNo: item.jobNo,
              siteName: item.siteName,
              metaA: newMetaA,
              updatedBy: currentUser?.name,
            });
          }
          return {
            ...item,
            metaA: newMetaA,
          };
        }
        return item;
      })
    );
  };

  // 貼紙 済トグル (未済:赤 ⇄ 済:濃い緑)
  const handleTogglePosterDone = (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          const nextDone = !item.metaA?.posterDone;
          const newMetaA = {
            ...item.metaA,
            posterDone: nextDone,
          };
          if (item.siteCode || item.jobNo) {
            saveSiteMasterEntry(item.siteCode || item.jobNo, {
              siteCode: item.siteCode,
              jobNo: item.jobNo,
              siteName: item.siteName,
              metaA: newMetaA,
              updatedBy: currentUser?.name,
            });
          }
          return {
            ...item,
            metaA: newMetaA,
          };
        }
        return item;
      })
    );
  };

  // 作業届 済トグル (未済:赤 ⇄ 済:濃い緑)
  const handleToggleWorkNoticeDone = (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          const nextDone = !item.metaA?.workNoticeDone;
          const newMetaA = {
            ...item.metaA,
            workNoticeDone: nextDone,
          };
          if (item.siteCode || item.jobNo) {
            saveSiteMasterEntry(item.siteCode || item.jobNo, {
              siteCode: item.siteCode,
              jobNo: item.jobNo,
              siteName: item.siteName,
              metaA: newMetaA,
              updatedBy: currentUser?.name,
            });
          }
          return {
            ...item,
            metaA: newMetaA,
          };
        }
        return item;
      })
    );
  };

  // WEB入力 済トグル (未済:赤 ⇄ 済:濃い緑)
  const handleToggleWebEntryDone = (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          const nextDone = !item.metaA?.webEntryDone;
          const newMetaA = {
            ...item.metaA,
            webEntryDone: nextDone,
          };
          if (item.siteCode || item.jobNo) {
            saveSiteMasterEntry(item.siteCode || item.jobNo, {
              siteCode: item.siteCode,
              jobNo: item.jobNo,
              siteName: item.siteName,
              metaA: newMetaA,
              updatedBy: currentUser?.name,
            });
          }
          return {
            ...item,
            metaA: newMetaA,
          };
        }
        return item;
      })
    );
  };

  // 備考・メタデータ詳細モーダルを開く
  const handleOpenMetaModal = (item: InspectionItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setMetaModalItem(item);
    setMetaDraft({
      remarks: item.metaA?.remarks || '',
      faxStatus: item.metaA?.faxStatus || 'none',
      mailStatus: item.metaA?.mailStatus || 'none',
      telStatus: item.metaA?.telStatus || 'none',
      posterType: item.metaA?.posterType || 'none',
      posterDone: item.metaA?.posterDone || false,
      workNoticeType: item.metaA?.workNoticeType || 'none',
      workNoticeDone: item.metaA?.workNoticeDone || false,
      webEntryType: item.metaA?.webEntryType || 'none',
      webEntryDone: item.metaA?.webEntryDone || false,
      timeSlotType: getInspectionTimeSlotType(item),
    });
  };

  // 備考・メタデータ詳細モーダルを保存
  const handleSaveMetaModal = () => {
    if (!metaModalItem) return;
    const isLockedRegistered = metaModalItem.status === 'registered' && isItemReportLocked(metaModalItem);
    const prevSlot = getInspectionTimeSlotType(metaModalItem);
    const nextSlot: InspectionTimeSlotType = isLockedRegistered
      ? prevSlot
      : (metaDraft.timeSlotType || 'custom');

    const newMetaA: InspectionMetaA = {
      ...metaModalItem.metaA,
      ...metaDraft,
      timeSlotType: nextSlot,
    };

    const resolvedTimes = resolveCalendarTimesForItem({
      timeSlotType: nextSlot,
      assignedStartTime: metaModalItem.assignedStartTime,
      assignedEndTime: metaModalItem.assignedEndTime,
    });

    if (metaModalItem.siteCode || metaModalItem.jobNo) {
      saveSiteMasterEntry(metaModalItem.siteCode || metaModalItem.jobNo, {
        siteCode: metaModalItem.siteCode,
        jobNo: metaModalItem.jobNo,
        siteName: metaModalItem.siteName,
        metaA: newMetaA,
        lastPlacedStartTime: resolvedTimes.startTime,
        lastPlacedEndTime: resolvedTimes.endTime,
        updatedBy: currentUser?.name,
      });
    }

    const updatedTarget: InspectionItem = {
      ...metaModalItem,
      metaA: newMetaA,
      timeSlotType: nextSlot,
      ...(metaModalItem.assignedDate || metaModalItem.status === 'placed' || metaModalItem.status === 'registered'
        ? {
            assignedStartTime: resolvedTimes.startTime,
            assignedEndTime: resolvedTimes.endTime,
          }
        : {}),
    };

    if (
      metaModalItem.status === 'registered' &&
      metaModalItem.assignedDate &&
      !isLockedRegistered &&
      prevSlot !== nextSlot
    ) {
      syncCalendarEventForMovedItem(
        updatedTarget,
        metaModalItem.assignedDate,
        resolvedTimes.startTime,
        resolvedTimes.endTime
      );
    }

    setItems((prev) =>
      prev.map((item) => (item.id === metaModalItem.id ? updatedTarget : item))
    );
    setMetaModalItem(null);
  };

  // ------------------------------------------
  // Excel ファイル読込処理
  // ------------------------------------------
  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const buffer = e.target?.result as ArrayBuffer;
      if (!buffer) return;

      // 読込直前にサーバー最新の現場コードマスターを同期してからExcelを解析
      await fetchSiteMastersFromServer(currentUser?.name).catch(() => {});

      const result = parseInspectionExcel(buffer, allUsers);
      if (result.error) {
        alert(result.error);
        return;
      }

      const fileYm = result.targetYearMonth || targetYearMonth;
      const isMismatch = Boolean(result.targetYearMonth && result.targetYearMonth !== targetYearMonth);

      // モーダルを開いて、年月不一致の確認や既存データとの上書き・追加・作業No差し替えを選択させる
      setPendingExcelImport({
        fileYearMonth: fileYm,
        items: result.items,
        fileName: file.name,
        isMismatch,
        diagnostics: result.diagnostics,
      });
      setExcelImportTargetMonthChoice(isMismatch ? 'excel_month' : 'current_selected');
      setExcelImportStrategyChoice('replace');
    };
    reader.readAsArrayBuffer(file);
  };

  // Excel取り込み確認モーダルで「取り込みを実行」をクリックした時の処理
  const handleConfirmExcelImport = async () => {
    if (!pendingExcelImport) return;

    const chosenYm = excelImportTargetMonthChoice === 'excel_month'
      ? pendingExcelImport.fileYearMonth
      : targetYearMonth;

    const targetOffice = selectedOfficeFilter && selectedOfficeFilter !== 'all'
      ? selectedOfficeFilter
      : (userOffice || '本社');
    const resolvedTargetOffice = resolveOffice(targetOffice, offices);

    const draftKey = getDraftKey(chosenYm, selectedOfficeFilter);

    // ------------------------------------------
    // モードA: 既存配置を保持したまま作業Noだけを照合差し替え
    // ------------------------------------------
    if (excelImportStrategyChoice === 'replace_job_no') {
      const existingBase = targetMonthExistingItems.length > 0
        ? targetMonthExistingItems
        : (chosenYm === targetYearMonth ? items : []);

      if (existingBase.length === 0) {
        alert('差し替え対象となる既存データが見つかりません。');
        return;
      }

      const plan = buildJobNoReplacementPlan(existingBase, pendingExcelImport.items);
      if (plan.replacedCount === 0 && plan.unchangedMatchedCount === 0) {
        alert('既存データと照合できる行が見つかりませんでした。ファイルや選択中の拠点・年月をご確認ください。');
        return;
      }

      isImportingRef.current = true;
      if (chosenYm !== targetYearMonth) {
        setTargetYearMonth(chosenYm);
      }
      setItems(plan.updatedItems);
      setCurrentStep('assign_date');
      setPendingExcelImport(null);

      // 既にカレンダーへ確定登録済みの予定があれば、メモ内の【作業No】も新しい番号へ安全に同期更新
      // ※ description(JSON)欠落を防ぐため生PUTは使わず、スリム予定は完全詳細を取得した上で onUpdateEvent へ一本化
      let syncedCalendarCount = 0;
      if (plan.calendarEventUpdates.length > 0 && events && events.length > 0 && onUpdateEvent) {
        const usedIds = new Set<string>();
        for (const upd of plan.calendarEventUpdates) {
          const itemAfterReplace = plan.updatedItems.find(
            (it) => it.jobNo === upd.newJobNo && it.siteName === upd.siteName
          );
          const matchedEvent = events.find(
            (ev) =>
              !usedIds.has(ev.id) &&
              ((upd.eventId && ev.id === upd.eventId) ||
                (upd.oldJobNo && ev.memo && ev.memo.includes(`【作業No】${upd.oldJobNo}`) && ev.title === upd.siteName) ||
                (upd.oldJobNo && ev.memo && ev.memo.includes(`【作業No】${upd.oldJobNo}`)) ||
                (itemAfterReplace?.assignedDate &&
                  ev.type === 'inspection' &&
                  getLocalDateStr(ev.start) === itemAfterReplace.assignedDate.split('T')[0] &&
                  ev.title === upd.siteName))
          );
          if (!matchedEvent) continue;
          usedIds.add(matchedEvent.id);

          // スリム一覧から取得された予定は完全なメモ・添付ファイルを復元してから作業Noを置換
          let baseMemo = matchedEvent.memo || '';
          let baseAttachments = matchedEvent.attachments || [];
          let baseUrl = matchedEvent.url;
          if (matchedEvent.isSlim) {
            const fullDetail = await fetchFullEventDetail(matchedEvent.id, matchedEvent);
            if (fullDetail) {
              baseMemo = fullDetail.memo;
              baseAttachments = fullDetail.attachments;
              baseUrl = fullDetail.url ?? matchedEvent.url;
            }
          }

          let nextMemo: string;
          if (!baseMemo.trim() && itemAfterReplace) {
            nextMemo = buildInspectionEventMemo(itemAfterReplace);
          } else if (baseMemo.includes(`【作業No】${upd.oldJobNo}`)) {
            nextMemo = baseMemo.replace(`【作業No】${upd.oldJobNo}`, `【作業No】${upd.newJobNo}`);
          } else if (baseMemo.includes(`【作業No】${upd.newJobNo}`)) {
            nextMemo = baseMemo;
          } else {
            nextMemo = `【作業No】${upd.newJobNo}\n${baseMemo}`;
          }

          const resolvedAttendees =
            matchedEvent.attendees && matchedEvent.attendees.length > 0
              ? matchedEvent.attendees
              : itemAfterReplace?.assignedUsers && itemAfterReplace.assignedUsers.length > 0
              ? itemAfterReplace.assignedUsers
              : [currentUser];

          const needsUpdate =
            nextMemo !== baseMemo ||
            !matchedEvent.attendees ||
            matchedEvent.attendees.length === 0;

          if (needsUpdate) {
            const updatedEvent: CalendarEvent = {
              ...matchedEvent,
              memo: nextMemo,
              attachments: baseAttachments,
              url: baseUrl,
              attendees: resolvedAttendees,
              createdBy: matchedEvent.createdBy || { ...currentUser, name: '点検登録' },
              isSlim: false,
              updatedAt: new Date().toISOString(),
            };
            await onUpdateEvent(updatedEvent);
            syncedCalendarCount += 1;
          }
        }
      }

      setCopySuccessToast(
        `「${pendingExcelImport.fileName}」から ${plan.replacedCount} 件の作業Noを差し替えました（配置・担当者・備考は保持${
          syncedCalendarCount > 0 ? `／確定済カレンダー ${syncedCalendarCount} 件も同期更新` : ''
        }）`
      );
      setTimeout(() => setCopySuccessToast(null), 5000);

      await saveDraftDirect(draftKey, plan.updatedItems, 'assign_date');
      setTimeout(() => {
        isImportingRef.current = false;
      }, 1200);
      return;
    }

    // ------------------------------------------
    // モードB: 通常の上書き（全置換）または末尾追加
    // ------------------------------------------
    const importedItems = pendingExcelImport.items.map(item => {
      const resolvedItemOffice = resolveOffice(item.officeId || item.office || item.department || targetOffice, offices) || resolvedTargetOffice;
      return {
        ...item,
        targetYearMonth: chosenYm,
        officeId: item.officeId || resolvedItemOffice?.id,
        office: item.office || resolvedItemOffice?.name || targetOffice,
      };
    });

    let nextItems: InspectionItem[] = [];

    // もし選択中の画面と取り込み先年月が一致していて、かつ「追加」の場合はマージ
    if (chosenYm === targetYearMonth && excelImportStrategyChoice === 'append' && items.length > 0) {
      nextItems = [...items, ...importedItems];
    } else if (chosenYm !== targetYearMonth) {
      // 別年月へ取り込む場合、その年月の既存データを一旦チェック
      let existingTargetMonthItems: InspectionItem[] = targetMonthExistingItems;
      if (existingTargetMonthItems.length === 0) {
        try {
          const local = localStorage.getItem(`inspection_draft_${draftKey}`) || localStorage.getItem(`inspection_draft_${chosenYm}`);
          if (local) {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed)) existingTargetMonthItems = parsed;
          }
        } catch (_) {}
      }

      if (excelImportStrategyChoice === 'append' && existingTargetMonthItems.length > 0) {
        nextItems = [...existingTargetMonthItems, ...importedItems];
      } else {
        nextItems = importedItems;
      }
    } else {
      nextItems = importedItems;
    }

    isImportingRef.current = true;
    if (chosenYm !== targetYearMonth) {
      setTargetYearMonth(chosenYm);
    }
    setItems(nextItems);
    setCurrentStep('assign_date');
    setPendingExcelImport(null);

    setCopySuccessToast(`「${pendingExcelImport.fileName}」から ${importedItems.length} 件の点検予定を ${chosenYm} に取り込みました`);
    setTimeout(() => setCopySuccessToast(null), 4000);

    // 即座にサーバー（SQL/ファイル）に直接永続保存
    await saveDraftDirect(draftKey, nextItems, 'assign_date');
    setTimeout(() => {
      isImportingRef.current = false;
    }, 1200);
  };

  const handleDropFile = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  // ------------------------------------------
  // CRM点検報告書 PDF 読込・マッピング処理（5台以下帳票）
  // ------------------------------------------
  const handleCrmPdfFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (files.length === 0) {
      setCrmPdfError('PDFファイル（.pdf）を選択またはドラッグ＆ドロップしてください。');
      return;
    }

    setCrmPdfError(null);
    setIsParsingCrmPdf(true);
    try {
      const result = await parseMultipleCrmInspectionPdfs(files);
      if (result.items.length === 0) {
        setCrmPdfError(
          'CRM点検報告書（5台以下様式）の作業No・物件情報を抽出できませんでした。ファイル形式をご確認ください。'
        );
        return;
      }
      setPendingCrmPdfImport({
        fileNames: files.map((f) => f.name),
        items: result.items,
        totalPages: result.totalPages,
        skippedPages: result.skippedPages,
        detectedYearMonths: result.detectedYearMonths,
        totalDoors: result.totalDoors,
      });
    } catch (err: any) {
      console.error('[InspectionScheduler] CRM PDF parse error:', err);
      setCrmPdfError(`PDFの解析に失敗しました: ${err?.message || '不明なエラー'}`);
    } finally {
      setIsParsingCrmPdf(false);
      if (crmPdfInputRef.current) {
        crmPdfInputRef.current.value = '';
      }
    }
  };

  const handleDropCrmPdf = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingCrmPdf(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleCrmPdfFiles(e.dataTransfer.files);
    }
  };

  const handleConfirmCrmPdfImport = async () => {
    if (!pendingCrmPdfImport || isSavingCrmPdf) return;
    setIsSavingCrmPdf(true);
    try {
      const saveResult = await saveCrmInspectionDataList(
        pendingCrmPdfImport.items,
        currentUser.name,
        { merge: true }
      );
      setCrmDataList(saveResult.mergedList);

      const matchedNow = pendingCrmPdfImport.items.filter((c) =>
        schedulerJobNoSet.has(normalizeJobNo(c.jobNo))
      ).length;
      const syncNote = saveResult.savedToServer ? '' : '（ローカル保存・サーバー未同期）';
      const matchNote = items.length > 0 ? `／当月予定と ${matchedNow}件 一致` : '';

      setCopySuccessToast(
        `CRM点検報告書PDFから ${pendingCrmPdfImport.items.length}件（計${pendingCrmPdfImport.totalDoors}台）を取り込みました${matchNote}${syncNote}`
      );
      setTimeout(() => setCopySuccessToast(null), 5000);
      setPendingCrmPdfImport(null);
    } catch (err: any) {
      setCrmPdfError(`CRMデータの保存に失敗しました: ${err?.message || '不明なエラー'}`);
    } finally {
      setIsSavingCrmPdf(false);
    }
  };

  // デモデータ読み込み (実データ形式)
  const handleLoadDemoData = async () => {
    const demoItems = generateDemoInspectionItems(targetYearMonth, allUsers);
    isImportingRef.current = true;
    setItems(demoItems);
    setCurrentStep('assign_date');
    await saveDraftDirect(activeDraftKey, demoItems, 'assign_date');
    setTimeout(() => {
      isImportingRef.current = false;
    }, 1200);
  };

  // ------------------------------------------
  // 他月からの点検データコピー処理
  // ------------------------------------------
  const fetchCopySourceDraft = useCallback(async (sourceYm: string) => {
    setCopySourceLoading(true);
    let loaded: InspectionItem[] = [];
    try {
      const res = await fetch(`${API_BASE_URL}/inspection/drafts?targetYearMonth=${encodeURIComponent(sourceYm)}`, {
        headers: { 'Accept': 'application/json', 'X-Target-Year-Month': encodeURIComponent(sourceYm) }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.items) && data.items.length > 0) {
          loaded = data.items;
        }
      }
    } catch (_) {}

    if (loaded.length === 0) {
      try {
        const local = localStorage.getItem(`inspection_draft_${sourceYm}`);
        if (local) {
          const parsed = JSON.parse(local);
          if (Array.isArray(parsed) && parsed.length > 0) {
            loaded = parsed;
          }
        }
      } catch (_) {}
    }

    // デモ用などで過去月データがない場合のフォールバック（デモデータを仮想ソースとする）
    if (loaded.length === 0 && (sourceYm === '2026-07' || sourceYm === getPrevMonth(targetYearMonth))) {
      loaded = generateDemoInspectionItems(sourceYm, allUsers);
    }

    setCopySourceItems(loaded);
    setCopySourceLoading(false);
  }, [targetYearMonth, allUsers]);

  // モーダル表示時に自動ロード
  useEffect(() => {
    if (showCopyMonthModal) {
      fetchCopySourceDraft(copySourceMonth);
    }
  }, [showCopyMonthModal, copySourceMonth, fetchCopySourceDraft]);

  const handleOpenCopyMonthModal = (defaultSourceYm?: string) => {
    const srcYm = defaultSourceYm || getPrevMonth(targetYearMonth) || '2026-07';
    setCopySourceMonth(srcYm);
    setShowCopyMonthModal(true);
  };

  const handleExecuteCopyMonth = async () => {
    if (copySourceItems.length === 0) {
      alert(`${copySourceMonth} にコピー可能な点検データが存在しません。`);
      return;
    }

    const copied = copyMonthInspectionSchedule(copySourceItems, targetYearMonth, copyMode);

    let nextItems: InspectionItem[] = [];
    if (copyStrategy === 'replace') {
      nextItems = copied;
    } else {
      nextItems = [...items, ...copied];
    }

    isImportingRef.current = true;
    setItems(nextItems);
    setCurrentStep('assign_date');
    setShowCopyMonthModal(false);
    setCopySuccessToast(`${copySourceMonth} から ${copied.length} 件の点検予定をマスター情報付きでコピーしました`);
    setTimeout(() => setCopySuccessToast(null), 4000);

    // サーバーへ直接保存
    await saveDraftDirect(activeDraftKey, nextItems, 'assign_date');
    setTimeout(() => {
      isImportingRef.current = false;
    }, 1200);
  };

  // 単一カードの複製ハンドラー
  const handleDuplicateItem = (sourceItem: InspectionItem) => {
    const duplicated = duplicateInspectionItem(sourceItem, {
      targetYearMonth,
      newDate: sourceItem.assignedDate,
      status: sourceItem.status === 'placed' ? 'placed' : 'pending',
    });

    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === sourceItem.id);
      if (idx !== -1) {
        const next = [...prev];
        next.splice(idx + 1, 0, duplicated);
        return next;
      }
      return [...prev, duplicated];
    });

    setCopySuccessToast(`「${sourceItem.siteName}」を複製しました`);
    setTimeout(() => setCopySuccessToast(null), 3000);
  };

  // ------------------------------------------
  // ステータス・カウント集計
  // ------------------------------------------
  const pendingItems = officeFilteredItems.filter((i) => i.status === 'pending');
  const placedItems = officeFilteredItems.filter((i) => i.status === 'placed');
  const registeredItems = officeFilteredItems.filter((i) => i.status === 'registered');
  const hiddenItems = officeFilteredItems.filter((i) => i.status === 'hidden');
  const carriedOverItems = officeFilteredItems.filter((i) => i.status === 'carried_over');

  // 表示フィルタリングアイテム
  const filteredListItems = officeFilteredItems.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchSite = item.siteName.toLowerCase().includes(q);
      const matchArea = item.area ? item.area.toLowerCase().includes(q) : false;
      const matchAddr = item.address.toLowerCase().includes(q);
      const matchJob = item.jobNo.toLowerCase().includes(q);
      const matchRules = item.customerRules.toLowerCase().includes(q);
      const matchSiteCode = item.siteCode ? item.siteCode.toLowerCase().includes(q) : false;
      const matchPerson = item.excelPersonName ? item.excelPersonName.toLowerCase().includes(q) : false;
      return matchSite || matchArea || matchAddr || matchJob || matchRules || matchSiteCode || matchPerson;
    }
    return true;
  });

  // ------------------------------------------
  // 確定済みアイテムを「仮配置（未確定）」に戻す（日程再調整用）
  // ------------------------------------------
  const handleRevertToPlaced = (itemId: string) => {
    const targetItem = items.find((i) => i.id === itemId);
    if (!targetItem) return;

    if (isItemReportLocked(targetItem)) {
      alert('🔒 この現場はすでに「点検報告書（お客様サイン受領済）」が提出されているため、安全のため仮配置に戻すことはできません。');
      return;
    }

    setConfirmModal({
      isOpen: true,
      title: '確定予定の仮配置戻し',
      message: `「${targetItem.siteName}」の確定を取り消し、仮配置（日程・メンバー再調整可能）に戻しますか？\n\n※カレンダーの確定予定は取り消され、再度メンバー登録や日程調整が行えるようになります。`,
      confirmText: '仮配置に戻す',
      cancelText: 'キャンセル',
      type: 'warning',
      onConfirm: () => {
        // カレンダーイベントの連動削除（正規の onDeleteEvent 経由で一元削除）
        const matched = findMatchingCalendarEvent(targetItem);
        const deleteTargetId = matched?.id || targetItem.eventId;
        if (deleteTargetId && onDeleteEvent) {
          onDeleteEvent(deleteTargetId);
        }

        setItems((prev) =>
          prev.map((i) => {
            if (i.id === itemId) {
              return {
                ...i,
                status: 'placed' as const,
                isConfirmed: false,
                eventId: undefined,
              };
            }
            return i;
          })
        );
      }
    });

    setCopySuccessToast(`「${targetItem.siteName}」を仮配置に戻しました。日程やメンバーを再調整できます。`);
    setTimeout(() => setCopySuccessToast(null), 3500);
  };

  // ------------------------------------------
  // D&D 日付配置 & 再配置（別日付への移動）
  // ------------------------------------------
  const handleAssignItemToDate = (itemId: string, newDateKey: string) => {
    const targetItem = items.find((i) => i.id === itemId);
    if (!targetItem) return;

    // 確定済みアイテムの再配置処理
    if (targetItem.status === 'registered') {
      if (isItemReportLocked(targetItem)) {
        alert('🔒 この現場はすでに「点検報告書（お客様サイン受領済）」が提出されているため、日付を変更・再配置することはできません。');
        return;
      }

      const { startTime: startH, endTime: endH } = resolveCalendarTimesForItem(targetItem);

      setItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, assignedDate: newDateKey, assignedStartTime: startH, assignedEndTime: endH } : i))
      );

      // カレンダーイベント本体を即座に連動更新
      syncCalendarEventForMovedItem(targetItem, newDateKey, startH, endH);

      setCopySuccessToast(`【再配置】「${targetItem.siteName}」を ${newDateKey.slice(5)} へ再配置しました（カレンダー予定も連動更新）`);
      setTimeout(() => setCopySuccessToast(null), 3500);
      return;
    }

    const oldDateKey = targetItem.status === 'placed' ? targetItem.assignedDate : undefined;

    setItems((prev) => {
      // 既存の targetItem を更新
      const itemToMove = {
        ...targetItem,
        status: 'placed' as const,
        assignedDate: newDateKey,
      };

      let updatedList = prev.filter((i) => i.id !== itemId);
      const targetDayItems = updatedList.filter((i) => i.status === 'placed' && i.assignedDate === newDateKey);
      
      // 末尾に追加
      const newTargetDayItems = [...targetDayItems, itemToMove];

      // 新しい日付の時間を再計算
      updatedList = recalculateTimesForDateList(updatedList, newDateKey, newTargetDayItems);

      // 古い日付があれば古い日付の時間も繰り上げ再計算
      if (oldDateKey && oldDateKey !== newDateKey) {
        updatedList = recalculateTimesForDateList(updatedList, oldDateKey);
      }

      return updatedList;
    });
  };

  // ------------------------------------------
  // 同一日内での順序入れ替え (上へ / 下へ)
  // ------------------------------------------
  const handleMoveItemOrder = (itemId: string, direction: 'up' | 'down') => {
    const targetItem = items.find((i) => i.id === itemId);
    if (!targetItem || !targetItem.assignedDate) return;

    const dateKey = targetItem.assignedDate;
    const sameDayItems = items.filter((i) => i.status === 'placed' && i.assignedDate === dateKey);
    const currentIndex = sameDayItems.findIndex((i) => i.id === itemId);
    if (currentIndex === -1) return;

    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= sameDayItems.length) return;

    // スワップ
    const reorderedSameDay = [...sameDayItems];
    const temp = reorderedSameDay[currentIndex];
    reorderedSameDay[currentIndex] = reorderedSameDay[targetIndex];
    reorderedSameDay[targetIndex] = temp;

    // 時間再計算
    setItems((prev) => recalculateTimesForDateList(prev, dateKey, reorderedSameDay));
  };

  // ------------------------------------------
  // ドラッグ＆ドロップによる特定アイテムの前への割り込み配置
  // ------------------------------------------
  const handleDropOnItem = (droppedItemId: string, targetItemId: string) => {
    if (droppedItemId === targetItemId) return;
    const droppedItem = items.find((i) => i.id === droppedItemId);
    const targetItem = items.find((i) => i.id === targetItemId);
    if (!droppedItem || !targetItem || !targetItem.assignedDate) return;

    // 確定済みアイテムの割り込み再配置
    if (droppedItem.status === 'registered') {
      if (isItemReportLocked(droppedItem)) {
        alert('🔒 この現場はすでに「点検報告書（お客様サイン受領済）」が提出されているため、日付を変更・再配置することはできません。');
        return;
      }
      const newDateKey = targetItem.assignedDate;
      const { startTime: startH, endTime: endH } = resolveCalendarTimesForItem(droppedItem);

      setItems((prev) =>
        prev.map((i) => (i.id === droppedItemId ? { ...i, assignedDate: newDateKey, assignedStartTime: startH, assignedEndTime: endH } : i))
      );

      syncCalendarEventForMovedItem(droppedItem, newDateKey, startH, endH);
      setCopySuccessToast(`【再配置】「${droppedItem.siteName}」を ${newDateKey.slice(5)} へ再配置しました（カレンダー予定も連動更新）`);
      setTimeout(() => setCopySuccessToast(null), 3500);
      return;
    }

    const newDateKey = targetItem.assignedDate;
    const oldDateKey = droppedItem.status === 'placed' ? droppedItem.assignedDate : undefined;

    setItems((prev) => {
      const remaining = prev.filter((i) => i.id !== droppedItemId);
      const sameDayItems = remaining.filter((i) => i.status === 'placed' && i.assignedDate === newDateKey);

      const targetIdx = sameDayItems.findIndex((i) => i.id === targetItemId);
      const insertIdx = targetIdx !== -1 ? targetIdx : sameDayItems.length;

      const itemToInsert: InspectionItem = {
        ...droppedItem,
        status: 'placed',
        assignedDate: newDateKey,
      };

      const newSameDay = [...sameDayItems];
      newSameDay.splice(insertIdx, 0, itemToInsert);

      let updated = recalculateTimesForDateList(remaining, newDateKey, newSameDay);

      if (oldDateKey && oldDateKey !== newDateKey) {
        updated = recalculateTimesForDateList(updated, oldDateKey);
      }

      return updated;
    });
  };

  // エクセル内の点検日情報を使って一括仮配置する便利機能
  const handleAutoPlaceFromExcelDates = () => {
    const itemsWithDate = items.filter((i) => i.status === 'pending' && i.initialDate);
    if (itemsWithDate.length === 0) {
      alert('エクセル内に点検日が記載された未配置アイテムがありません。');
      return;
    }

    setItems((prev) => {
      let updated = [...prev];
      const dateCounters: Record<string, number> = {};
      
      updated.filter((i) => i.status === 'placed' && i.assignedDate).forEach((i) => {
        dateCounters[i.assignedDate!] = (dateCounters[i.assignedDate!] || 0) + 1;
      });

      const datesToRecalculate = new Set<string>();

      updated = updated.map((item) => {
        if (item.status === 'pending' && item.initialDate) {
          const dKey = item.initialDate;
          datesToRecalculate.add(dKey);
          return {
            ...item,
            status: 'placed' as const,
            assignedDate: dKey,
          };
        }
        return item;
      });

      datesToRecalculate.forEach((dKey) => {
        updated = recalculateTimesForDateList(updated, dKey);
      });

      return updated;
    });
  };

  // カレンダーから削除（未配置に戻す）
  const handleRemoveFromCalendar = (itemId: string) => {
    const targetItem = items.find((i) => i.id === itemId);
    const oldDateKey = targetItem?.assignedDate;

    setItems((prev) => {
      let updated = prev.map((i) => {
        if (i.id === itemId) {
          return {
            ...i,
            status: 'pending' as const,
            assignedDate: undefined,
            assignedStartTime: undefined,
            assignedEndTime: undefined,
          };
        }
        return i;
      });

      if (oldDateKey) {
        updated = recalculateTimesForDateList(updated, oldDateKey);
      }
      return updated;
    });
  };

  // 翌月繰り越し
  const handleCarryOverItem = (itemId: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, status: 'carried_over' } : i))
    );
  };

  // 一時削除（非表示リスト）
  const handleHideItem = (itemId: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, status: 'hidden' } : i))
    );
  };

  // 未配置に戻す
  const handleRestoreToPending = (itemId: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, status: 'pending' } : i))
    );
  };

  // 一括翌月繰り越し
  const handleBatchCarryOver = () => {
    if (!pendingItems.length) return;
    setConfirmModal({
      isOpen: true,
      title: '一括翌月繰り越し',
      message: `未配置の ${pendingItems.length} 件をすべて「翌月繰り越し」に移動しますか？`,
      confirmText: '繰り越す',
      cancelText: 'キャンセル',
      type: 'info',
      onConfirm: () => {
        setItems((prev) =>
          prev.map((i) => (i.status === 'pending' ? { ...i, status: 'carried_over' } : i))
        );
      }
    });
  };

  // 一括一時削除
  const handleBatchHide = () => {
    if (!pendingItems.length) return;
    setConfirmModal({
      isOpen: true,
      title: '一括一時削除（非表示）',
      message: `未配置の ${pendingItems.length} 件をすべて「一時削除（非表示）」に移動しますか？`,
      confirmText: '非表示にする',
      cancelText: 'キャンセル',
      type: 'warning',
      onConfirm: () => {
        setItems((prev) =>
          prev.map((i) => (i.status === 'pending' ? { ...i, status: 'hidden' } : i))
        );
      }
    });
  };

  // ------------------------------------------
  // メンバー割り当て & 確定登録
  // ------------------------------------------
  const handleToggleUserAssignment = (itemId: string, userId: string) => {
    const targetUser = allUsers.find((u) => u.id === userId);
    if (!targetUser) return;

    const targetItem = items.find((i) => i.id === itemId);
    if (targetItem && targetItem.status === 'registered' && isItemReportLocked(targetItem)) {
      alert('🔒 点検報告書が提出済みのため、担当メンバーを変更することはできません。');
      return;
    }

    setItems((prev) =>
      prev.map((i) => {
        if (i.id === itemId) {
          const currentUsers = i.assignedUsers || [];
          const exists = currentUsers.some((u) => u.id === userId);
          const nextUsers = exists
            ? currentUsers.filter((u) => u.id !== userId)
            : [...currentUsers, targetUser];

          // 確定済みアイテムならカレンダーイベントの参加メンバーも即座に同期更新（onUpdateEvent へ一本化）
          if (i.status === 'registered' && events && events.length > 0 && onUpdateEvent) {
            const matchedEvent = findMatchingCalendarEvent(i);
            if (matchedEvent) {
              const updatedEv: CalendarEvent = {
                ...matchedEvent,
                attendees: nextUsers.length > 0 ? nextUsers : [currentUser],
                updatedAt: new Date().toISOString(),
              };
              void onUpdateEvent(updatedEv);
            }
          }

          return { ...i, assignedUsers: nextUsers };
        }
        return i;
      })
    );
  };

  // 全アイテムに共通担当者を一括設定（未確定または未ロックの確定済みに適用）
  const handleApplyBatchUsers = () => {
    if (batchUserIds.length === 0) return;
    const selectedUsers = allUsers.filter((u) => batchUserIds.includes(u.id));

    const eventsToUpdate: CalendarEvent[] = [];
    const usedIds = new Set<string>();

    setItems((prev) =>
      prev.map((i) => {
        if (i.status === 'placed' || (i.status === 'registered' && !isItemReportLocked(i))) {
          if (i.status === 'registered' && events && events.length > 0) {
            const matchedEvent = findMatchingCalendarEvent(i, usedIds);
            if (matchedEvent) {
              usedIds.add(matchedEvent.id);
              eventsToUpdate.push({
                ...matchedEvent,
                attendees: selectedUsers,
                updatedAt: new Date().toISOString(),
              });
            }
          }
          return { ...i, assignedUsers: selectedUsers };
        }
        return i;
      })
    );

    if (eventsToUpdate.length > 0 && onUpdateEvent) {
      void (async () => {
        for (const updatedEv of eventsToUpdate) {
          await onUpdateEvent(updatedEv);
        }
      })();
    }
  };

  // 確定登録（CalendarEventへ変換・反映し、該当アイテムをregisteredとして下書き保存）
  const handleFinalConfirmRegistration = () => {
    const itemsToRegister = officeFilteredItems.filter((i) => i.status === 'placed' && i.assignedDate);
    if (itemsToRegister.length === 0) {
      alert('カレンダーに仮配置された未確定の点検予定がありません。');
      return;
    }

    const createdEvents: CalendarEvent[] = itemsToRegister.map((item) => {
      const rawDate = (item.assignedDate || '').trim();
      const datePart = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;

      const slotType = getInspectionTimeSlotType(item);
      const resolvedTimes = resolveCalendarTimesForItem(item);

      const rawStart = (resolvedTimes.startTime || '09:00').trim();
      const [sh, sm] = rawStart.includes(':') ? rawStart.split(':') : ['09', '00'];
      const startTime = `${String(Number(sh) || 9).padStart(2, '0')}:${String(Number(sm) || 0).padStart(2, '0')}`;

      const rawEnd = (resolvedTimes.endTime || '10:00').trim();
      const [eh, em] = rawEnd.includes(':') ? rawEnd.split(':') : ['10', '00'];
      const endTime = `${String(Number(eh) || 10).padStart(2, '0')}:${String(Number(em) || 0).padStart(2, '0')}`;

      // 日本標準時（JST +09:00）を明示してパースし、UTC ISO文字列に変換（9時間ズレの完全防止）
      const startDateObj = new Date(`${datePart}T${startTime}:00+09:00`);
      const endDateObj = new Date(`${datePart}T${endTime}:00+09:00`);
      const startIso = !isNaN(startDateObj.getTime()) ? startDateObj.toISOString() : `${datePart}T${startTime}:00+09:00`;
      const endIso = !isNaN(endDateObj.getTime()) ? endDateObj.toISOString() : `${datePart}T${endTime}:00+09:00`;

      // 内容に実エクセルの各項目を整理して格納
      const memoLines = [
        `【作業No】${item.jobNo || '未設定'}`,
        item.siteCode ? `【現場コード】${item.siteCode}` : '',
        slotType !== 'custom' ? `【時間帯】${slotType === 'undecided' ? '未定' : slotType.toUpperCase()}` : '',
        `【台数】${item.quantity}台`,
        item.workName ? `【作業名】${item.workName}${item.workCategory ? ` (区分: ${item.workCategory})` : ''}` : '',
        item.contractNo ? `【契約No】${item.contractNo}` : '',
        item.area ? `【地区】${item.area}` : '',
        `【客先規則】${item.customerRules || 'なし'}`,
        item.department ? `【部門】${item.department}` : '',
        item.conditions ? `【条件/警告】${item.conditions}` : '',
      ].filter(Boolean);

      const eventId = `evt_insp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const newEvent: CalendarEvent = {
        id: eventId,
        title: item.siteName,
        start: startIso,
        end: endIso,
        type: 'inspection',
        location: item.address,
        memo: memoLines.join('\n'),
        attendees: item.assignedUsers && item.assignedUsers.length > 0 ? item.assignedUsers : [currentUser],
        createdBy: {
          ...currentUser,
          name: '点検登録',
        },
        createdViaInspection: true,
        isGoogleSynced: false,
        status: 'published',
        targetYearMonth: targetYearMonth,
        draftSavedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };

      // 参加者に対して既読処理
      if (item.assignedUsers && item.assignedUsers.length > 0) {
        item.assignedUsers.forEach((u) => markEventAsRead(u.id, newEvent.id));
      } else {
        markEventAsRead(currentUser.id, newEvent.id);
      }

      return newEvent;
    });

    onAddEvents(createdEvents);

    // 確定されたアイテムのステータスを 'registered' に変更し、生成された eventId を紐づけ
    const itemEventMap = new Map<string, string>();
    itemsToRegister.forEach((item, idx) => {
      itemEventMap.set(item.id, createdEvents[idx].id);
    });

    const updatedItems = items.map((i) => {
      if (itemEventMap.has(i.id)) {
        const slotType = getInspectionTimeSlotType(i);
        const resolvedTimes = resolveCalendarTimesForItem(i);
        return {
          ...i,
          status: 'registered' as const,
          isConfirmed: true,
          eventId: itemEventMap.get(i.id),
          timeSlotType: slotType,
          assignedStartTime: resolvedTimes.startTime,
          assignedEndTime: resolvedTimes.endTime,
          draftSavedAt: new Date().toISOString(),
        };
      }
      return i;
    });

    setItems(updatedItems);
    saveDraftDirect(activeDraftKey, updatedItems, 'assign_date');
    setCompletedCount(createdEvents.length);
    setCurrentStep('completed');
  };

  // ------------------------------------------
  // 確定済み点検予定 ↔ カレンダー整合チェック＆迷子予定（参加メンバー・メモ欠損）の一括修復
  // ------------------------------------------
  const [isRepairModalOpen, setIsRepairModalOpen] = useState(false);
  const [isRepairingCalendar, setIsRepairingCalendar] = useState(false);
  const [repairProgress, setRepairProgress] = useState<{ done: number; total: number } | null>(null);

  type CalendarRepairReason = 'missing_attendees' | 'missing_memo' | 'missing_event';
  interface CalendarRepairCandidate {
    item: InspectionItem;
    matchedEvent?: CalendarEvent;
    reason: CalendarRepairReason;
    resolvedAttendees: User[];
    usedFallbackCurrentUser: boolean;
  }

  const calendarRepairCandidates = useMemo<CalendarRepairCandidate[]>(() => {
    const registeredItems = officeFilteredItems.filter(
      (i) => i.status === 'registered' && Boolean(i.assignedDate)
    );
    if (registeredItems.length === 0) return [];

    const usedEventIds = new Set<string>();
    const results: CalendarRepairCandidate[] = [];

    const resolveLatestUsers = (assigned?: User[]): { users: User[]; usedFallback: boolean } => {
      if (assigned && assigned.length > 0) {
        const mapped = assigned.map((au) => allUsers.find((u) => u.id === au.id) || au);
        return { users: mapped, usedFallback: false };
      }
      return { users: [currentUser], usedFallback: true };
    };

    for (const item of registeredItems) {
      const matchedEvent = findMatchingCalendarEvent(item, usedEventIds);
      if (matchedEvent) {
        usedEventIds.add(matchedEvent.id);
      }

      const { users: resolvedAttendees, usedFallback } = resolveLatestUsers(item.assignedUsers);

      if (!matchedEvent) {
        results.push({
          item,
          reason: 'missing_event',
          resolvedAttendees,
          usedFallbackCurrentUser: usedFallback,
        });
        continue;
      }

      const hasAttendees = Array.isArray(matchedEvent.attendees) && matchedEvent.attendees.length > 0;
      if (!hasAttendees) {
        results.push({
          item,
          matchedEvent,
          reason: 'missing_attendees',
          resolvedAttendees,
          usedFallbackCurrentUser: usedFallback,
        });
        continue;
      }

      const memoText = (matchedEvent.memo || '').trim();
      const isMemoEmpty = !memoText && (!matchedEvent.isSlim || !matchedEvent.hasMemo);
      const isJobNoMissing =
        Boolean(item.jobNo) &&
        !isDummyJobNo(item.jobNo) &&
        !memoText.includes(item.jobNo) &&
        (!matchedEvent.isSlim || memoText.length < 110);

      if (isMemoEmpty || isJobNoMissing) {
        results.push({
          item,
          matchedEvent,
          reason: 'missing_memo',
          resolvedAttendees,
          usedFallbackCurrentUser: usedFallback,
        });
      }
    }

    return results.sort((a, b) =>
      (a.item.assignedDate || '').localeCompare(b.item.assignedDate || '')
    );
  }, [officeFilteredItems, findMatchingCalendarEvent, allUsers, currentUser]);

  const repairSummaryCounts = useMemo(() => {
    let missingAttendees = 0;
    let missingMemo = 0;
    let missingEvent = 0;
    for (const c of calendarRepairCandidates) {
      if (c.reason === 'missing_attendees') missingAttendees += 1;
      else if (c.reason === 'missing_memo') missingMemo += 1;
      else missingEvent += 1;
    }
    return { missingAttendees, missingMemo, missingEvent };
  }, [calendarRepairCandidates]);

  const handleRunCalendarRepair = async () => {
    if (isRepairingCalendar || calendarRepairCandidates.length === 0) return;
    setIsRepairingCalendar(true);
    const snapshot = [...calendarRepairCandidates];
    setRepairProgress({ done: 0, total: snapshot.length });

    let repairedExistingCount = 0;
    const eventsToRecreate: CalendarEvent[] = [];
    const repairedEventIdByItemId = new Map<string, string>();

    try {
      for (let idx = 0; idx < snapshot.length; idx += 1) {
        const cand = snapshot[idx];
        const { item, matchedEvent, resolvedAttendees } = cand;

        if (matchedEvent && onUpdateEvent) {
          let baseMemo = matchedEvent.memo || '';
          let baseAttachments = matchedEvent.attachments || [];
          let baseUrl = matchedEvent.url;

          if (matchedEvent.isSlim && matchedEvent.hasMemo) {
            const fullDetail = await fetchFullEventDetail(matchedEvent.id, matchedEvent);
            if (fullDetail) {
              baseMemo = fullDetail.memo;
              baseAttachments = fullDetail.attachments;
              baseUrl = fullDetail.url ?? matchedEvent.url;
            }
          }

          let nextMemo: string;
          if (!baseMemo.trim() || !baseMemo.includes('【作業No】')) {
            nextMemo = buildInspectionEventMemo(item);
          } else if (item.jobNo && !baseMemo.includes(`【作業No】${item.jobNo}`)) {
            nextMemo = baseMemo.replace(/【作業No】[^\r\n]*/, `【作業No】${item.jobNo}`);
          } else {
            nextMemo = baseMemo;
          }

          const finalAttendees =
            matchedEvent.attendees && matchedEvent.attendees.length > 0
              ? matchedEvent.attendees
              : resolvedAttendees;

          const repairedEvent: CalendarEvent = {
            ...matchedEvent,
            title: matchedEvent.title || item.siteName,
            type: 'inspection',
            location: matchedEvent.location || item.address || '',
            memo: nextMemo,
            attachments: baseAttachments,
            url: baseUrl,
            attendees: finalAttendees,
            createdBy: matchedEvent.createdBy || { ...currentUser, name: '点検登録' },
            createdViaInspection: true,
            isSlim: false,
            updatedAt: new Date().toISOString(),
          };

          await onUpdateEvent(repairedEvent);
          repairedEventIdByItemId.set(item.id, matchedEvent.id);
          repairedExistingCount += 1;
        } else {
          // カレンダー上に予定自体が存在しない場合は確定登録と同形式で再作成
          const rawDate = (item.assignedDate || '').trim();
          const datePart = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
          const resolvedTimes = resolveCalendarTimesForItem(item);
          const rawStart = (resolvedTimes.startTime || '09:00').trim();
          const [sh, sm] = rawStart.includes(':') ? rawStart.split(':') : ['09', '00'];
          const startTime = `${String(Number(sh) || 9).padStart(2, '0')}:${String(Number(sm) || 0).padStart(2, '0')}`;
          const rawEnd = (resolvedTimes.endTime || '10:00').trim();
          const [eh, em] = rawEnd.includes(':') ? rawEnd.split(':') : ['10', '00'];
          const endTime = `${String(Number(eh) || 10).padStart(2, '0')}:${String(Number(em) || 0).padStart(2, '0')}`;

          const startDateObj = new Date(`${datePart}T${startTime}:00+09:00`);
          const endDateObj = new Date(`${datePart}T${endTime}:00+09:00`);
          const startIso = !isNaN(startDateObj.getTime())
            ? startDateObj.toISOString()
            : `${datePart}T${startTime}:00+09:00`;
          const endIso = !isNaN(endDateObj.getTime())
            ? endDateObj.toISOString()
            : `${datePart}T${endTime}:00+09:00`;

          const eventId = `evt_insp_repair_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          eventsToRecreate.push({
            id: eventId,
            title: item.siteName,
            start: startIso,
            end: endIso,
            type: 'inspection',
            location: item.address,
            memo: buildInspectionEventMemo(item),
            attendees: resolvedAttendees,
            createdBy: {
              ...currentUser,
              name: '点検登録',
            },
            createdViaInspection: true,
            isGoogleSynced: false,
            status: 'published',
            targetYearMonth,
            draftSavedAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          });
        }

        setRepairProgress({ done: idx + 1, total: snapshot.length });
      }

      if (eventsToRecreate.length > 0) {
        onAddEvents(eventsToRecreate);
      }

      if (repairedEventIdByItemId.size > 0) {
        const nextItems = items.map((it) => {
          const realEvId = repairedEventIdByItemId.get(it.id);
          return realEvId && it.eventId !== realEvId ? { ...it, eventId: realEvId } : it;
        });
        setItems(nextItems);
        await saveDraftDirect(activeDraftKey, nextItems, 'assign_date');
      }

      setIsRepairModalOpen(false);
      const parts: string[] = [];
      if (repairedExistingCount > 0) parts.push(`既存予定の復元 ${repairedExistingCount}件`);
      if (eventsToRecreate.length > 0) parts.push(`未存在予定の再登録 ${eventsToRecreate.length}件`);
      setCopySuccessToast(`カレンダー予定を修復しました（${parts.join('／')}）。カレンダー画面へ反映されます。`);
      setTimeout(() => setCopySuccessToast(null), 6000);
    } catch (err) {
      console.error('[InspectionScheduler] Calendar repair failed:', err);
      alert('カレンダー修復中にエラーが発生しました。通信状況をご確認のうえ再度お試しください。');
    } finally {
      setIsRepairingCalendar(false);
      setRepairProgress(null);
    }
  };

  // ------------------------------------------
  // 共通UIヘルパー: 時間帯区分＆時間変更ポップオーバー（時間指定 / 未定 / AM / PM）
  // カード上の入力欄を増やさず、既存の左上時間ボタンから直接切替可能
  // ------------------------------------------
  const renderTimePickerPopover = (item: InspectionItem, titleLabel = '時間帯・時間変更') => {
    const slotType = getInspectionTimeSlotType(item);
    const slotOptions: { id: InspectionTimeSlotType; label: string; activeCls: string }[] = [
      { id: 'custom', label: '時間指定', activeCls: 'bg-indigo-600 text-white border-indigo-600' },
      { id: 'undecided', label: '未定', activeCls: 'bg-slate-700 text-white border-slate-700' },
      { id: 'am', label: 'AM', activeCls: 'bg-sky-600 text-white border-sky-600' },
      { id: 'pm', label: 'PM', activeCls: 'bg-amber-600 text-white border-amber-600' },
    ];
    const slotCalendarHint =
      slotType === 'undecided'
        ? 'カレンダー登録: 09:00〜10:00（未定）'
        : slotType === 'am'
        ? 'カレンダー登録: 09:00〜10:00（AM）'
        : slotType === 'pm'
        ? 'カレンダー登録: 13:00〜14:00（PM）'
        : null;

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute left-0 top-full mt-1.5 z-30 bg-white rounded-xl border border-slate-200 shadow-xl p-3 w-64 space-y-2 ring-1 ring-slate-900/10 text-xs animate-in fade-in zoom-in-95 duration-100"
      >
        <div className="flex items-center justify-between pb-1 border-b border-slate-100">
          <span className="font-bold text-slate-800 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-indigo-600" />
            {titleLabel}
          </span>
          <button
            type="button"
            onClick={() => setEditingTimeItemId(null)}
            className="text-slate-400 hover:text-slate-600 text-xs font-bold px-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* 時間帯区分クイック切替（時間指定 / 未定 / AM / PM） */}
        <div className="grid grid-cols-4 gap-1">
          {slotOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                if (opt.id === 'custom') {
                  handleUpdateItemTimeSlot(
                    item.id,
                    'custom',
                    item.assignedStartTime || '09:00',
                    item.assignedEndTime || '10:00'
                  );
                } else {
                  handleUpdateItemTimeSlot(item.id, opt.id);
                  setEditingTimeItemId(null);
                }
              }}
              className={`px-1 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                slotType === opt.id
                  ? `${opt.activeCls} shadow-2xs`
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {slotCalendarHint && (
          <div className="px-2 py-1 bg-slate-50 border border-slate-200/80 rounded-lg text-[10px] font-semibold text-slate-600">
            {slotCalendarHint}
          </div>
        )}

        {/* 時間指定（30分刻み） */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] font-bold text-slate-500 block mb-1">
              開始時刻
            </label>
            <select
              value={item.assignedStartTime || '09:00'}
              onChange={(e) => handleUpdateItemTime(item.id, e.target.value)}
              className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-bold focus:ring-2 focus:ring-indigo-500"
            >
              {TIME_OPTIONS_30MIN.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold text-slate-500 block mb-1">
              終了時刻
            </label>
            <select
              value={item.assignedEndTime || '10:00'}
              onChange={(e) => handleUpdateItemTime(item.id, item.assignedStartTime || '09:00', e.target.value)}
              className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-bold focus:ring-2 focus:ring-indigo-500"
            >
              {TIME_OPTIONS_30MIN.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* クイックプリセットボタン */}
        <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-1 flex-wrap">
          {['09:00', '10:30', '13:00', '14:30', '16:00'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                handleUpdateItemTime(item.id, preset);
                setEditingTimeItemId(null);
              }}
              className="px-1.5 py-0.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 font-mono text-[10px] font-bold rounded text-slate-600 transition-colors cursor-pointer"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>
    );
  };

  // 時間帯区分に応じたボタン配色クラス
  const getTimeBadgeColorClass = (
    item: InspectionItem,
    defaultCls: string
  ): string => {
    const slotType = getInspectionTimeSlotType(item);
    if (slotType === 'undecided') {
      return 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300';
    }
    if (slotType === 'am') {
      return 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-300';
    }
    if (slotType === 'pm') {
      return 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300';
    }
    return defaultCls;
  };

  // ------------------------------------------
  // 共通UIヘルパー: ステータスボタン群（Fax/Mail/Tel/貼紙/作業届/WEB入力）
  // 未配置・仮配置・確定済（報告書受領済含む）のいずれでもクリック編集可能
  // ------------------------------------------
  const renderMetaStatusButtons = (item: InspectionItem, wrapperClassName = 'flex items-center gap-1 flex-wrap') => {
    const hasAnyStatus =
      (item.metaA?.faxStatus && item.metaA.faxStatus !== 'none') ||
      (item.metaA?.mailStatus && item.metaA.mailStatus !== 'none') ||
      (item.metaA?.telStatus && item.metaA.telStatus !== 'none') ||
      (item.metaA?.posterType && item.metaA.posterType !== 'none') ||
      (item.metaA?.workNoticeType && item.metaA.workNoticeType !== 'none') ||
      (item.metaA?.webEntryType && item.metaA.webEntryType !== 'none');

    if (!hasAnyStatus) return null;

    return (
      <div className={wrapperClassName} onMouseDown={(e) => e.stopPropagation()}>
        {/* Faxボタン (必要:赤 -> 送付済:黄 -> 確定済:緑) */}
        {item.metaA?.faxStatus && item.metaA.faxStatus !== 'none' && (
          <button
            type="button"
            onClick={(e) => handleCycleFaxStatus(item.id, e)}
            className={`px-1.5 py-0.5 rounded text-[9px] font-black tracking-tighter cursor-pointer transition-all shadow-2xs whitespace-nowrap shrink-0 ${
              item.metaA.faxStatus === 'required'
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : item.metaA.faxStatus === 'sent'
                ? 'bg-amber-400 text-slate-950 font-black hover:bg-amber-500'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
            title={`Fax: ${
              item.metaA.faxStatus === 'required'
                ? '必要(赤)'
                : item.metaA.faxStatus === 'sent'
                ? '送付済(黄)'
                : '確定済(緑)'
            } (クリックで切替)`}
          >
            Fax
          </button>
        )}

        {/* Mailボタン (必要:赤 -> 送付済:黄 -> 確定済:緑) */}
        {item.metaA?.mailStatus && item.metaA.mailStatus !== 'none' && (
          <button
            type="button"
            onClick={(e) => handleCycleMailStatus(item.id, e)}
            className={`px-1.5 py-0.5 rounded text-[9px] font-black tracking-tighter cursor-pointer transition-all shadow-2xs whitespace-nowrap shrink-0 ${
              item.metaA.mailStatus === 'required'
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : item.metaA.mailStatus === 'sent'
                ? 'bg-amber-400 text-slate-950 font-black hover:bg-amber-500'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
            title={`Mail: ${
              item.metaA.mailStatus === 'required'
                ? '必要(赤)'
                : item.metaA.mailStatus === 'sent'
                ? '送付済(黄)'
                : '確定済(緑)'
            } (クリックで切替)`}
          >
            Mail
          </button>
        )}

        {/* Telボタン (必要:赤 -> 確認済:緑) */}
        {item.metaA?.telStatus && item.metaA.telStatus !== 'none' && (
          <button
            type="button"
            onClick={(e) => handleCycleTelStatus(item.id, e)}
            className={`px-1.5 py-0.5 rounded text-[9px] font-black tracking-tighter cursor-pointer transition-all shadow-2xs whitespace-nowrap shrink-0 ${
              item.metaA.telStatus === 'required'
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
            title={`Tel: ${item.metaA.telStatus === 'required' ? '必要(赤)' : '確認済(緑)'} (クリックで切替)`}
          >
            Tel
          </button>
        )}

        {/* 貼紙ボタン (貼紙＋区分、クリックで未済:赤 ⇄ 済:濃い緑) */}
        {item.metaA?.posterType && item.metaA.posterType !== 'none' && (() => {
          const pType = item.metaA.posterType;
          const label = pType === 'direct' ? '直接' : pType === 'mail' ? 'Mail' : pType === 'fax' ? 'Fax' : '郵送';
          const isDone = Boolean(item.metaA.posterDone);
          return (
            <button
              type="button"
              onClick={(e) => handleTogglePosterDone(item.id, e)}
              className="inline-flex items-center rounded text-[9px] overflow-hidden border border-sky-300 shadow-2xs cursor-pointer select-none hover:opacity-90 transition-all whitespace-nowrap shrink-0"
              title={`貼紙${label}: ${isDone ? '済(濃緑)' : '未済(赤)'} (クリックで済/未済を切替)`}
            >
              <span className="px-1 py-0.5 bg-sky-100 text-sky-900 font-bold border-r border-sky-300 whitespace-nowrap">
                貼紙
              </span>
              <span
                className={`px-1.5 py-0.5 font-black transition-colors whitespace-nowrap ${
                  isDone ? 'bg-emerald-700 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })()}

        {/* 作業届ボタン (作業届＋区分、クリックで未済:赤 ⇄ 済:濃い緑) */}
        {item.metaA?.workNoticeType && item.metaA.workNoticeType !== 'none' && (() => {
          const label = item.metaA.workNoticeType === 'mail' ? 'Mail' : 'Fax';
          const isDone = Boolean(item.metaA.workNoticeDone);
          return (
            <button
              type="button"
              onClick={(e) => handleToggleWorkNoticeDone(item.id, e)}
              className="inline-flex items-center rounded text-[9px] overflow-hidden border border-indigo-300 shadow-2xs cursor-pointer select-none hover:opacity-90 transition-all whitespace-nowrap shrink-0"
              title={`作業届${label}: ${isDone ? '済(濃緑)' : '未済(赤)'} (クリックで済/未済を切替)`}
            >
              <span className="px-1 py-0.5 bg-indigo-100 text-indigo-900 font-bold border-r border-indigo-300 whitespace-nowrap">
                作業届
              </span>
              <span
                className={`px-1.5 py-0.5 font-black transition-colors whitespace-nowrap ${
                  isDone ? 'bg-emerald-700 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })()}

        {/* WEB入力ボタン (WEB＋入力、クリックで未済:赤 ⇄ 済:濃い緑) */}
        {item.metaA?.webEntryType && item.metaA.webEntryType !== 'none' && (() => {
          const isDone = Boolean(item.metaA.webEntryDone);
          return (
            <button
              type="button"
              onClick={(e) => handleToggleWebEntryDone(item.id, e)}
              className="inline-flex items-center rounded text-[9px] overflow-hidden border border-purple-300 shadow-2xs cursor-pointer select-none hover:opacity-90 transition-all whitespace-nowrap shrink-0"
              title={`WEB入力: ${isDone ? '済(濃緑)' : '未済(赤)'} (クリックで済/未済を切替)`}
            >
              <span className="px-1 py-0.5 bg-purple-100 text-purple-900 font-bold border-r border-purple-300 whitespace-nowrap">
                WEB
              </span>
              <span
                className={`px-1.5 py-0.5 font-black transition-colors whitespace-nowrap ${
                  isDone ? 'bg-emerald-700 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                入力
              </span>
            </button>
          );
        })()}
      </div>
    );
  };

  // 共通UIヘルパー: 付箋風の備考欄（備考あり＝全幅付箋表示、未記入＝コンパクトな「アイコン＋」ボタン）
  const renderRemarksStickyNote = (item: InspectionItem, compact = false) => {
    const trimmedRemarks = item.metaA?.remarks?.trim() || '';
    const hasRemarks = trimmedRemarks.length > 0;

    if (!hasRemarks) {
      return (
        <div className={compact ? 'mt-1.5 flex justify-end' : 'mt-1 flex justify-end'}>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => handleOpenMetaModal(item, e)}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-50/90 hover:bg-amber-50 text-slate-400 hover:text-amber-700 border border-dashed border-slate-300 hover:border-amber-300 transition-colors cursor-pointer text-[10px] font-bold leading-none whitespace-nowrap"
            title="クリックして備考・全ステータス（Fax/Mail/Tel/貼紙/作業届/WEB入力）を設定"
          >
            <StickyNote className="w-3 h-3 shrink-0" />
            <span>＋</span>
          </button>
        </div>
      );
    }

    return (
      <div className={compact ? 'mt-1.5 flex justify-end' : 'mt-1 flex justify-end'}>
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => handleOpenMetaModal(item, e)}
          className="relative group/note w-full bg-amber-100 hover:bg-amber-200 text-amber-950 px-2 py-1 rounded-md border border-amber-300 shadow-2xs transform rotate-0.5 hover:rotate-0 transition-all cursor-pointer"
          title={`備考: ${trimmedRemarks} (クリックで備考・ステータスを編集)`}
        >
          <div className="flex items-center gap-1.5 text-[10px] font-bold text-amber-900 leading-tight">
            <StickyNote className="w-3 h-3 text-amber-700 shrink-0" />
            <span className="truncate">{trimmedRemarks}</span>
          </div>

          <div className="hidden group-hover/note:block absolute bottom-full right-0 mb-1.5 z-30 w-64 max-w-xs p-2.5 bg-amber-950 text-amber-50 text-[11px] font-normal rounded-lg shadow-xl whitespace-normal break-words pointer-events-none animate-in fade-in zoom-in-95 duration-100">
            <div className="font-bold text-amber-300 text-[10px] mb-1 flex items-center gap-1 border-b border-amber-800/80 pb-0.5">
              <StickyNote className="w-3 h-3 text-amber-400 shrink-0" />
              <span>備考メモ（全文）</span>
            </div>
            <div className="leading-relaxed whitespace-pre-wrap">{trimmedRemarks}</div>
            <div className="absolute top-full right-6 -mt-1 border-4 border-transparent border-t-amber-950" />
          </div>
        </div>
      </div>
    );
  };

  // 詳細モーダル表示中の最新アイテム参照（ステータス・備考更新を即座に反映するため）
  const activeDetailItem = detailModalItem
    ? items.find((i) => i.id === detailModalItem.id) || detailModalItem
    : null;

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6 pb-12">
      {/* 画面ヘッダー */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm ring-1 ring-slate-900/5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-indigo-600 text-white rounded-2xl flex items-center justify-center shadow-md shadow-indigo-100">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black text-slate-900">点検予定一括登録・管理</h1>
                <span className="px-2.5 py-0.5 bg-indigo-50 text-indigo-700 text-xs font-bold rounded-full border border-indigo-200">
                  月間点検スケジューラー
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                月間300〜600件の点検エクセルを取り込み、D&Dで日付配置・順序調整・メンバー割り当てを行いカレンダーに一括反映します。
              </p>
            </div>
          </div>

          {/* ステップナビゲーター */}
          <div className="flex items-center gap-1.5 sm:gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-200 self-start md:self-auto overflow-x-auto text-xs font-bold">
            <button
              onClick={() => setCurrentStep('import')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                currentStep === 'import'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <span>1. 取込・確認</span>
            </button>

            <span className="text-slate-300">→</span>

            <button
              disabled={items.length === 0}
              onClick={() => setCurrentStep('assign_date')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                currentStep === 'assign_date'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <span>2. 日付仮配置・再配置 (D&D)</span>
            </button>

            <span className="text-slate-300">→</span>

            <button
              disabled={placedItems.length === 0 && registeredItems.length === 0}
              onClick={() => setCurrentStep('assign_member')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                currentStep === 'assign_member'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <span>3. メンバー登録・確定 (保守)</span>
            </button>

            <span className="text-slate-300">→</span>

            <button
              disabled={placedItems.length === 0 && registeredItems.length === 0}
              onClick={() => setCurrentStep('overview')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                currentStep === 'overview'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <span>4. 一覧・保守 (スケジュール一覧)</span>
            </button>
          </div>
        </div>

        {/* サブツールバー: 対象年月切替・自動保存状態・同期・リセット */}
        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          {/* 年月セレクター */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center bg-slate-100/80 p-1 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setTargetYearMonth(getPrevMonth(targetYearMonth))}
                className="p-1 text-slate-600 hover:text-slate-900 hover:bg-white rounded-lg transition-colors cursor-pointer"
                title={`前月 (${getPrevMonth(targetYearMonth)}) へ`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-1.5 px-2.5 py-0.5">
                <CalendarDays className="w-4 h-4 text-indigo-600" />
                <span className="font-bold text-slate-700">点検対象年月:</span>
                <input
                  type="month"
                  value={targetYearMonth}
                  onChange={(e) => setTargetYearMonth(e.target.value)}
                  className="font-black text-indigo-900 bg-transparent border-none focus:outline-none cursor-pointer text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => setTargetYearMonth(getNextMonth(targetYearMonth))}
                className="p-1 text-slate-600 hover:text-slate-900 hover:bg-white rounded-lg transition-colors cursor-pointer"
                title={`翌月 (${getNextMonth(targetYearMonth)}) へ`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* 担当拠点フィルター（デフォルト: ログインユーザーの自拠点） */}
            <div className="flex items-center bg-indigo-50/80 p-1 rounded-xl border border-indigo-200/80">
              <div className="flex items-center gap-1.5 px-2.5 py-0.5">
                <Building className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="font-bold text-slate-700">担当拠点:</span>
                <select
                  value={selectedOfficeFilter}
                  onChange={(e) => setSelectedOfficeFilter(e.target.value)}
                  className="font-black text-indigo-900 bg-transparent border-none focus:outline-none cursor-pointer text-xs"
                >
                  {userOffice && (
                    <option value={userOffice}>
                      📍 自拠点 ({userOffice})
                    </option>
                  )}
                  {availableOffices
                    .filter((o) => !isSameOffice(o, userOffice, offices))
                    .map((off) => (
                      <option key={off} value={off}>
                        {off}
                      </option>
                    ))}
                </select>
              </div>
              {selectedOfficeFilter !== 'all' && userOffice && isSameOffice(selectedOfficeFilter, currentUser.officeId || userOffice, offices) && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 mr-1 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 shrink-0">
                  自拠点フィルター適用中
                </span>
              )}
            </div>

            {/* 自動保存・同期ステータスバッジ（クリックで詳細表示） */}
            <button
              type="button"
              onClick={() => setShowSyncInfoModal(true)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border font-medium text-[11px] transition-all cursor-pointer shadow-2xs ${
                saveStatus === 'saving'
                  ? 'bg-amber-50 text-amber-800 border-amber-300 ring-1 ring-amber-400/30'
                  : syncDestination === 'server'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100/80 ring-1 ring-emerald-400/20'
                  : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 ring-1 ring-amber-400/40'
              }`}
              title="クリックして保存・同期の詳細を確認"
            >
              {saveStatus === 'saving' && (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin" />
                  <span className="font-bold">自動保存中...</span>
                </>
              )}
              {saveStatus === 'saved' && syncDestination === 'server' && (
                <>
                  <Server className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="font-bold text-emerald-900">サーバー同期済 🟢</span>
                  <span className="text-emerald-700 font-normal hidden sm:inline">
                    {lastSavedTime && `(${lastSavedTime})`}
                  </span>
                </>
              )}
              {saveStatus === 'saved' && syncDestination === 'local_only' && (
                <>
                  <HardDrive className="w-3.5 h-3.5 text-amber-600" />
                  <span className="font-bold text-amber-900">ローカル保存中（サーバー未接続） 🟠</span>
                  <span className="text-amber-800 font-normal hidden sm:inline">
                    {lastSavedTime && `(${lastSavedTime})`}
                  </span>
                  <span className="px-1.5 py-0.5 bg-amber-200 text-amber-900 text-[10px] font-bold rounded">
                    ブラウザ内のみ
                  </span>
                </>
              )}
              {saveStatus === 'idle' && (
                <>
                  <Save className="w-3.5 h-3.5 text-slate-400" />
                  <span className="text-slate-500">変更時に自動保存</span>
                </>
              )}
              {saveStatus === 'error' && (
                <>
                  <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
                  <span className="text-rose-600 font-bold">ローカルキャッシュのみ</span>
                </>
              )}
              <HelpCircle className="w-3.5 h-3.5 text-slate-400 ml-0.5" />
            </button>
          </div>

          {/* アクションボタン: 他月コピー & サーバー同期 & 下書きクリア */}
          <div className="flex items-center gap-2 flex-wrap">
            {items.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await exportInspectionCalendarMatrixToExcel(items, targetYearMonth);
                  } catch (err: any) {
                    alert('点検予定表Excelの出力中にエラーが発生しました: ' + err.message);
                  }
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all shadow-xs hover:shadow-sm cursor-pointer"
                title={`${targetYearMonth} の点検予定を現場カレンダー形式（日付×案件マトリクス）でExcel出力します`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-white" />
                <span>点検予定表Excel出力</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenCopyMonthModal()}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-xl transition-colors border border-indigo-200 cursor-pointer shadow-2xs"
              title="他月・前月の点検予定データをマスター情報（時間・メタデータ）付きで一括コピーします"
            >
              <Copy className="w-3.5 h-3.5 text-indigo-600" />
              <span>他月データからコピー</span>
            </button>
            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              title="サーバーの最新の下書き配置データを取得して同期します"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-indigo-600' : 'text-slate-500'}`} />
              <span>最新を同期</span>
            </button>
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleClearDraft}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-xl transition-colors border border-rose-200 cursor-pointer"
                title={`${targetYearMonth} の作業中データをリセットします`}
              >
                <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                <span>下書きクリア</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* コピー完了・各種トースト通知 */}
      {copySuccessToast && (
        <div className="bg-emerald-600 text-white px-4 py-2.5 rounded-xl text-xs font-bold shadow-lg flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-200 shrink-0" />
            <span>{copySuccessToast}</span>
          </div>
          <button
            onClick={() => setCopySuccessToast(null)}
            className="text-emerald-200 hover:text-white p-0.5"
          >
            ✕
          </button>
        </div>
      )}

      {/* 確定済カレンダー予定の迷子（参加メンバー欠損）・未反映 自動検知＆修復バナー */}
      {calendarRepairCandidates.length > 0 && (
        <div className="bg-rose-50 border border-rose-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center font-bold shrink-0 shadow-xs">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-rose-950 text-sm flex flex-wrap items-center gap-2">
                <span>
                  確定済の点検予定のうち {calendarRepairCandidates.length}件 がカレンダー上でメンバー欠損または未反映になっています
                </span>
              </div>
              <p className="text-rose-800 text-xs mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                {repairSummaryCounts.missingAttendees > 0 && (
                  <span>・参加メンバー欠損（迷子）: <strong>{repairSummaryCounts.missingAttendees}件</strong></span>
                )}
                {repairSummaryCounts.missingMemo > 0 && (
                  <span>・メモ/作業No欠損: <strong>{repairSummaryCounts.missingMemo}件</strong></span>
                )}
                {repairSummaryCounts.missingEvent > 0 && (
                  <span>・カレンダー未存在: <strong>{repairSummaryCounts.missingEvent}件</strong></span>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsRepairModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-xs transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>修復内容を確認・一括復元</span>
          </button>
        </div>
      )}

      {/* ローカル保存モード時の注意・案内バナー */}
      {syncDestination === 'local_only' && items.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs animate-in fade-in slide-in-from-top-2">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold shrink-0 shadow-xs">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-amber-950 text-sm flex items-center gap-2">
                <span>⚠️ 現在【このブラウザ内（ローカル）】にのみ下書きが保存されています</span>
                <span className="px-2 py-0.5 bg-amber-200 text-amber-900 rounded-full text-[10px] font-bold">
                  サーバー未同期
                </span>
              </div>
              <p className="text-amber-800 text-xs mt-0.5">
                自社サーバーのAPI（/api/inspection/drafts）が応答していないため、別PCやシークレットタブには共有されません。
                （ブラウザを閉じてもこのPCの同じブラウザでは作業継続可能です）
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-center shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => handleClearLocalData(false)}
              className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl font-bold transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
              title="このブラウザ内（localStorage）にのみ保存されているキャッシュデータを消去してリセットします"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
              <span>ローカルデータ削除</span>
            </button>
            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing}
              className="px-3 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl font-bold transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>サーバーへ再接続</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSyncInfoModal(true)}
              className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold transition-colors cursor-pointer shadow-xs"
            >
              詳細・同期設定
            </button>
          </div>
        </div>
      )}

      {/* 繰越案件引き継ぎ通知バナー */}
      {carriedOverBanner && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 flex items-center justify-between gap-4 text-xs shadow-2xs animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold shadow-xs">
              <History className="w-5 h-5" />
            </div>
            <div>
              <div className="font-black text-indigo-950 text-sm flex items-center gap-2">
                前月（{carriedOverBanner.prevMonth}度）からの繰越案件を自動引き継ぎしました
                <span className="px-2 py-0.5 bg-indigo-200 text-indigo-900 rounded-full text-[11px] font-bold">
                  {carriedOverBanner.count}件
                </span>
              </div>
              <p className="text-xs text-indigo-700 mt-0.5">
                前月の点検調整で「翌月へ繰越」に設定された案件が、今月の未配置リストへ自動的に引き継がれました。
              </p>
            </div>
          </div>
          <button
            onClick={() => setCarriedOverBanner(null)}
            className="px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 rounded-xl transition-colors cursor-pointer"
          >
            閉じる
          </button>
        </div>
      )}

      {/* 既存全拠点データの特定拠点への引き継ぎ通知バナー */}
      {migratedBanner && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-4 text-xs shadow-2xs animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="font-black text-emerald-950 text-sm flex items-center gap-2">
                取り込み済みデータ（{migratedBanner.sourceYm}）を【{migratedBanner.officeName}】の作業データとして自動引き継ぎしました
                <span className="px-2 py-0.5 bg-emerald-200 text-emerald-900 rounded-full text-[11px] font-bold">
                  {migratedBanner.count}件
                </span>
              </div>
              <p className="text-xs text-emerald-700 mt-0.5">
                全拠点表示で読み込まれていた既存のエクセル作業データを【{migratedBanner.officeName}】の専用データとして自動補正・引き継ぎ保存しました。
              </p>
            </div>
          </div>
          <button
            onClick={() => setMigratedBanner(null)}
            className="px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 rounded-xl transition-colors cursor-pointer"
          >
            閉じる
          </button>
        </div>
      )}

      {/* ==========================================
          STEP 1 & 2: EXCEL IMPORT & LIST VIEW
          ========================================== */}
      {currentStep === 'import' && (
        <div className="space-y-6">
          {items.length > 0 && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-2xs">
              <div className="flex items-center gap-3 text-left">
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold shrink-0 shadow-xs">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-emerald-950 text-sm">
                    {targetYearMonth} の作業中データ（{items.length}件）が読み込まれています
                  </h4>
                  <p className="text-xs text-emerald-700 mt-0.5">
                    配置中: {placedItems.length}件 / 未配置: {pendingItems.length}件 / 繰越: {carriedOverItems.length}件
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCurrentStep('assign_date')}
                className="w-full sm:w-auto px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-md shadow-emerald-200 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <span>日付配置画面を再開する</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* 取込カード */}
          <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm ring-1 ring-slate-900/5 flex flex-col items-center justify-center text-center space-y-4">
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={handleLoadDemoData}
                className="flex items-center gap-2 px-4 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-600" />
                実フォーマットのデモデータ読込
              </button>
              <button
                type="button"
                onClick={() => handleOpenCopyMonthModal()}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Copy className="w-4 h-4 text-indigo-600" />
                他月・前月データから一括コピー
              </button>
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await exportInspectionCalendarMatrixToExcel(items, targetYearMonth);
                    } catch (err: any) {
                      alert('点検予定表Excelの出力中にエラーが発生しました: ' + err.message);
                    }
                  }}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
                  title={`${targetYearMonth} の点検予定を現場カレンダー形式（日付×案件マトリクス）でExcel出力します`}
                >
                  <FileSpreadsheet className="w-4 h-4 text-white" />
                  点検予定表Excel(現場カレンダー)を出力
                </button>
              )}
              <button
                type="button"
                onClick={() => generateSampleInspectionExcel(targetYearMonth)}
                className="flex items-center gap-2 px-4 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                実フォーマットExcel(26列)をDL
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 w-full max-w-5xl">
              {/* 左: 点検予定エクセル D&D */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDropFile}
                onClick={() => fileInputRef.current?.click()}
                className="w-full border-2 border-dashed border-indigo-200 hover:border-indigo-500 bg-indigo-50/20 hover:bg-indigo-50/50 rounded-2xl p-6 flex flex-col items-center justify-center cursor-pointer transition-all group"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      handleFileUpload(e.target.files[0]);
                    }
                  }}
                />
                <div className="w-12 h-12 bg-indigo-100 text-indigo-600 rounded-2xl flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="text-sm font-bold text-slate-800">
                  点検予定エクセルをドラッグ＆ドロップ
                </p>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  またはクリックして選択 (.xlsx / .xls)
                  <br />
                  C1セル等から点検月を自動認識します
                </p>
              </div>

              {/* 右: CRM点検報告書PDF D&D（物件No・設置場所・型式マッピング） */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isDraggingCrmPdf) setIsDraggingCrmPdf(true);
                }}
                onDragLeave={() => setIsDraggingCrmPdf(false)}
                onDrop={handleDropCrmPdf}
                onClick={() => !isParsingCrmPdf && crmPdfInputRef.current?.click()}
                className={`w-full border-2 border-dashed rounded-2xl p-6 flex flex-col items-center justify-center cursor-pointer transition-all group ${
                  isDraggingCrmPdf
                    ? 'border-teal-500 bg-teal-50/80 ring-2 ring-teal-200'
                    : 'border-teal-200 hover:border-teal-500 bg-teal-50/20 hover:bg-teal-50/50'
                }`}
              >
                <input
                  ref={crmPdfInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      handleCrmPdfFiles(e.target.files);
                    }
                  }}
                />
                <div className="w-12 h-12 bg-teal-100 text-teal-700 rounded-2xl flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                  {isParsingCrmPdf ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : (
                    <FileText className="w-6 h-6" />
                  )}
                </div>
                <p className="text-sm font-bold text-slate-800">
                  {isParsingCrmPdf
                    ? 'CRM点検報告書PDFを解析中...'
                    : 'CRM点検報告書PDFをドラッグ＆ドロップ'}
                </p>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  作業Noで紐付け → <strong className="text-teal-800">物件No・設置場所・型式</strong>を自動マッピング
                  <br />
                  複数PDF同時ドロップ可（5台以下帳票対応・ゼロ埋め自動吸収）
                </p>
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-bold">
                  <span className="px-2.5 py-0.5 rounded-lg bg-white text-teal-800 border border-teal-200 whitespace-nowrap">
                    CRM取込済: {crmDataList.length}件
                  </span>
                  {items.length > 0 && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">
                      当月予定と一致: {matchedSchedulerCrmCount} / {items.length}件
                    </span>
                  )}
                </div>
              </div>
            </div>

            {crmPdfError && (
              <div className="w-full max-w-5xl bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-3 text-left">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{crmPdfError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCrmPdfError(null)}
                  className="text-rose-600 hover:text-rose-800 text-xs font-bold px-2 py-0.5 rounded hover:bg-rose-100 cursor-pointer shrink-0"
                >
                  閉じる
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold text-slate-600 pt-1">
              <span className="px-2.5 py-1 bg-slate-50 rounded-lg border border-slate-200">現場名 → 件名</span>
              <span className="px-2.5 py-1 bg-slate-50 rounded-lg border border-slate-200">住所 → 場所</span>
              <span className="px-2.5 py-1 bg-slate-50 rounded-lg border border-slate-200">作業No・台数・客先規則・現場コード・作業名 → 内容</span>
              <span className="px-2.5 py-1 bg-teal-50 text-teal-800 rounded-lg border border-teal-200">CRM PDF（物件No・設置場所・型式） → 点検報告書へ自動反映＆印刷</span>
            </div>
          </div>

          {/* 取り込み済みアイテム一覧プレビュー */}
          {items.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm ring-1 ring-slate-900/5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <FileCheck className="w-5 h-5 text-indigo-600" />
                    取り込み完了リスト ({items.length}件)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    「日付未定・メンバー未定・区分:点検」として読み込まれました。次へ進み日付を仮配置します。
                  </p>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="一覧内を検索..."
                      value={step1Search}
                      onChange={(e) => setStep1Search(e.target.value)}
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 w-48"
                    />
                  </div>

                  <div className="flex items-center gap-1 text-xs text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg">
                    <CalendarIcon className="w-3.5 h-3.5 text-slate-500" />
                    点検月:
                    <input
                      type="month"
                      value={targetYearMonth}
                      onChange={(e) => setTargetYearMonth(e.target.value)}
                      className="font-bold text-slate-900 bg-transparent border-none focus:outline-none cursor-pointer"
                    />
                  </div>
                  <button
                    onClick={() => setCurrentStep('assign_date')}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    日付登録画面へ進む (Step 3)
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* プレビューテーブル */}
              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[60vh] shadow-2xs">
                <table className="w-full min-w-[950px] text-left text-xs table-fixed">
                  <colgroup>
                    <col className="w-12" />
                    <col className="w-28" />
                    <col className="w-48" />
                    <col className="w-28" />
                    <col className="w-56" />
                    <col className="w-16" />
                    <col className="w-auto" />
                  </colgroup>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap text-center">#</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">作業No</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">現場名 / コード</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-center">作業名 (区分)</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">地区 / 住所</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-center">台数</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">客先規則 / 注意事項</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800 bg-white">
                    {items
                      .filter((item) => {
                        if (!step1Search.trim()) return true;
                        const q = step1Search.toLowerCase();
                        return (
                          item.siteName.toLowerCase().includes(q) ||
                          item.jobNo.toLowerCase().includes(q) ||
                          item.address.toLowerCase().includes(q) ||
                          item.customerRules.toLowerCase().includes(q) ||
                          (item.siteCode ? item.siteCode.toLowerCase().includes(q) : false) ||
                          (item.workName ? item.workName.toLowerCase().includes(q) : false)
                        );
                      })
                      .map((item, idx) => {
                        const matchedCrm = crmByJobNoMap.get(normalizeJobNo(item.jobNo));
                        return (
                      <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3 font-mono text-slate-400 text-center whitespace-nowrap">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-indigo-600 whitespace-nowrap">
                          <div>{item.jobNo}</div>
                          {matchedCrm && (
                            <span
                              className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-sans font-bold"
                              title={matchedCrm.doors
                                .map((d) => `${d.doorNumber || '-'} / ${d.location || '-'} / ${d.model || '-'}`)
                                .join('\n')}
                            >
                              CRM連携 {matchedCrm.doors.length}台
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 min-w-0">
                          <div className="font-bold text-slate-900 truncate" title={item.siteName}>{item.siteName}</div>
                          {item.siteCode && (
                            <span className="text-[10px] text-slate-400 font-mono block">コード: {item.siteCode}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded font-bold text-[11px] whitespace-nowrap inline-block ${
                            item.workName === '点検'
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : item.workName === 'スポット'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}>
                            {item.workName || '点検'}{item.workCategory ? ` (${item.workCategory})` : ''}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 min-w-0">
                          <div className="text-slate-800 font-medium truncate" title={item.address}>{item.address}</div>
                          {item.area && <div className="text-[10px] text-slate-400 truncate">{item.area}</div>}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold whitespace-nowrap">{item.quantity}</td>
                        <td className="py-2.5 px-3 min-w-0">
                          <div className="text-slate-600 truncate" title={item.customerRules}>{item.customerRules || '-'}</div>
                          {item.conditions && (
                            <div className="text-[10px] text-amber-700 truncate mt-0.5" title={item.conditions}>{item.conditions}</div>
                          )}
                        </td>
                      </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==========================================
          STEP 3 & 4: DATE ASSIGNMENT (SPLIT D&D VIEW)
          ========================================== */}
      {currentStep === 'assign_date' && (
        <div className="space-y-4">
          {/* コントロールツールバー */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm ring-1 ring-slate-900/5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-slate-500">集計状況:</span>
              <span className="px-2.5 py-1 bg-amber-100 text-amber-800 rounded-lg text-xs font-bold border border-amber-200">
                未配置: {pendingItems.length}件
              </span>
              <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-bold border border-emerald-200">
                仮配置済み: {placedItems.length}件
              </span>
              {registeredItems.length > 0 && (
                <span className="px-2.5 py-1 bg-teal-50 text-teal-800 rounded-lg text-xs font-bold border border-teal-200 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                  確定済: {registeredItems.length}件
                </span>
              )}
              {carriedOverItems.length > 0 && (
                <span className="px-2.5 py-1 bg-indigo-100 text-indigo-800 rounded-lg text-xs font-bold border border-indigo-200">
                  翌月繰越: {carriedOverItems.length}件
                </span>
              )}
              {hiddenItems.length > 0 && (
                <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg text-xs font-bold border border-slate-200">
                  一時削除: {hiddenItems.length}件
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await exportInspectionCalendarMatrixToExcel(items, targetYearMonth);
                  } catch (err: any) {
                    alert('点検予定表Excelの出力中にエラーが発生しました: ' + err.message);
                  }
                }}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-all shadow-xs hover:shadow-sm flex items-center gap-1.5 cursor-pointer"
                title={`${targetYearMonth} の点検予定を現場カレンダー形式（日付×案件マトリクス）でExcel出力します`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-white" />
                <span>点検予定表Excel出力</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenCopyMonthModal()}
                className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl transition-colors border border-indigo-200 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                title="他月・前月の点検データをマスター情報付きでコピー"
              >
                <Copy className="w-3.5 h-3.5 text-indigo-600" />
                他月データからコピー
              </button>
              {pendingItems.some((i) => i.initialDate) && (
                <button
                  onClick={handleAutoPlaceFromExcelDates}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl transition-colors border border-indigo-200 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="エクセルに記載された点検日に沿って仮配置します"
                >
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  エクセル記載日で一括仮配置
                </button>
              )}
              {pendingItems.length > 0 && (
                <>
                  <button
                    onClick={handleBatchCarryOver}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors border border-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    未配置を翌月へ繰越
                  </button>
                  <button
                    onClick={handleBatchHide}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors border border-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    未配置を一時削除
                  </button>
                </>
              )}
              <button
                disabled={placedItems.length === 0 && registeredItems.length === 0}
                onClick={() => setCurrentStep('assign_member')}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span>{placedItems.length > 0 ? `メンバー登録へ進む (${placedItems.length}件)` : `メンバー・日時再調整 (${registeredItems.length}件)`}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 2カラムレイアウト: 左=リスト (開閉可能) / 右=横並び日付順カレンダー */}
          <div className="flex flex-col lg:flex-row gap-5 items-start">
            
            {/* 左カラム: 点検予定リスト (開閉可能) */}
            {isSidebarOpen ? (
              <div className="w-full lg:w-96 lg:shrink-0 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm ring-1 ring-slate-900/5 space-y-4 sticky top-20 max-h-[82vh] flex flex-col transition-all">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-indigo-600" />
                    点検予定リスト
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                      {filteredListItems.length}件表示
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsSidebarOpen(false)}
                      className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer transition-colors"
                      title="リストを閉じてカレンダーを全幅表示"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 検索 & フィルタタブ */}
                <div className="space-y-2">
                  <input
                    type="text"
                    placeholder="現場名・作業No・地区・住所・規則等で検索..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />

                  <div className="flex items-center gap-1 overflow-x-auto text-[11px] font-bold pb-1">
                    <button
                      onClick={() => setStatusFilter('pending')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer whitespace-nowrap ${
                        statusFilter === 'pending' ? 'bg-amber-500 text-white border-amber-500 shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      未配置 ({pendingItems.length})
                    </button>
                    <button
                      onClick={() => setStatusFilter('placed')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer whitespace-nowrap ${
                        statusFilter === 'placed' ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      仮配置中 ({placedItems.length})
                    </button>
                    <button
                      onClick={() => setStatusFilter('registered')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                        statusFilter === 'registered' ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs' : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                      確定済 ({registeredItems.length})
                    </button>
                    <button
                      onClick={() => setStatusFilter('carried_over')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer whitespace-nowrap ${
                        statusFilter === 'carried_over' ? 'bg-purple-600 text-white border-purple-600 shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      繰越 ({carriedOverItems.length})
                    </button>
                    <button
                      onClick={() => setStatusFilter('hidden')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer whitespace-nowrap ${
                        statusFilter === 'hidden' ? 'bg-slate-600 text-white border-slate-600 shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      削除 ({hiddenItems.length})
                    </button>
                    <button
                      onClick={() => setStatusFilter('all')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer whitespace-nowrap ${
                        statusFilter === 'all' ? 'bg-slate-800 text-white border-slate-800 shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      すべて ({items.length})
                    </button>
                  </div>
                </div>

                {/* ドラッグ可能なカード一覧 */}
                <div className="overflow-y-auto space-y-3 flex-1 pr-1">
                  {filteredListItems.length === 0 ? (
                    <div className="text-center py-8 text-slate-400 text-xs">
                      該当する点検予定がありません
                    </div>
                  ) : (
                    filteredListItems.map((item) => {
                      const isSpot = item.workCategory === '2' || item.workName === 'スポット' || item.workName === 'スポット点検' || (item.workName ? item.workName.includes('スポット') : false);
                      const isReportLocked = isItemReportLocked(item);
                      const canDrag = item.status === 'pending' || item.status === 'placed' || (item.status === 'registered' && !isReportLocked);
                      return (
                      <div
                        key={item.id}
                        draggable={canDrag}
                        onDragStart={(e) => {
                          if (!canDrag) {
                            e.preventDefault();
                            return;
                          }
                          e.dataTransfer.setData('text/plain', item.id);
                          setDraggedItemId(item.id);
                        }}
                        onDragEnd={() => {
                          setDraggedItemId(null);
                          setDragOverDate(null);
                          setDragOverItemId(null);
                        }}
                        className={`p-3.5 rounded-xl border transition-all relative group ${
                          canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                        } ${
                          item.status === 'pending'
                            ? 'bg-white border-slate-200 hover:border-indigo-400 hover:shadow-sm'
                            : item.status === 'placed'
                            ? 'bg-emerald-50/40 border-emerald-300'
                            : item.status === 'registered'
                            ? isReportLocked
                              ? 'bg-slate-100 border-slate-300 opacity-70'
                              : 'bg-emerald-50/50 border-emerald-300 hover:border-emerald-500 hover:shadow-xs'
                            : item.status === 'carried_over'
                            ? 'bg-indigo-50/40 border-indigo-200 opacity-70'
                            : 'bg-slate-100 border-slate-200 opacity-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-full">
                            {/* 上段: 繰越バッジ ＆ 右上ステータスボタン/バッジ */}
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {item.carriedOverFrom && (
                                  <span className="font-bold text-[10px] px-1.5 py-0.5 bg-indigo-100 text-indigo-800 rounded border border-indigo-200 inline-flex items-center gap-1">
                                    <History className="w-2.5 h-2.5" />
                                    前月({item.carriedOverFrom})より繰越
                                  </span>
                                )}
                              </div>

                              {/* 右上: ステータスボタン群（折り返し防止・共通ヘルパー使用） */}
                              {renderMetaStatusButtons(item, 'flex items-center gap-1 flex-wrap justify-end')}
                            </div>

                            <h4 className="text-xs font-bold text-slate-900 group-hover:text-indigo-600 transition-colors">
                              {item.siteName}
                            </h4>
                            
                            {/* スポット点検（該当時のみ地区の左） ＆ 地区 ＆ 台数（右側） */}
                            <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap" title={`地区: ${item.area || '-'} / 住所: ${item.address || '-'}`}>
                              {isSpot && (
                                <span className="font-bold text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded shrink-0">
                                  スポット点検
                                </span>
                              )}
                              <span className="flex items-center gap-1 truncate font-medium text-slate-600">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="truncate">{item.area || item.address || '地区未定'}</span>
                              </span>
                              <span className="font-semibold text-[10px] px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded border border-indigo-100 shrink-0">
                                {item.quantity}台
                              </span>
                            </div>
                            {item.customerRules && (
                              <div
                                className="relative group/rule text-[10px] text-amber-800 bg-amber-50/90 border border-amber-200/80 px-1.5 py-0.5 rounded mt-1 truncate font-medium cursor-help"
                                title={`客先規則: ${item.customerRules}`}
                              >
                                <span className="font-bold text-amber-900">客先規則:</span> {item.customerRules}

                                {/* マウスホバーで全文表示する吹き出し */}
                                <div className="hidden group-hover/rule:block absolute bottom-full left-0 mb-1.5 z-30 w-64 max-w-xs p-2 bg-slate-900 text-white text-[11px] font-normal rounded-lg shadow-xl whitespace-normal break-words pointer-events-none animate-in fade-in zoom-in-95 duration-100">
                                  <div className="font-bold text-amber-300 text-[10px] mb-0.5 flex items-center gap-1">
                                    <span>客先規則（全文）</span>
                                  </div>
                                  {item.customerRules}
                                  <div className="absolute top-full left-4 -mt-1 border-4 border-transparent border-t-slate-900" />
                                </div>
                              </div>
                            )}

                            {/* 付箋風の備考欄 (備考あり＝全幅付箋、未記入＝コンパクトボタン) */}
                            {renderRemarksStickyNote(item)}
                          </div>
                        </div>

                        {/* アクションボタン */}
                        <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] font-bold">
                          {item.status === 'pending' && (
                            <>
                              <button
                                onClick={() => {
                                  setManualModalItem(item);
                                  setManualDate(item.initialDate || `${targetYearMonth}-01`);
                                }}
                                className="text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                日時指定配置
                              </button>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleDuplicateItem(item)}
                                  className="text-indigo-600 hover:text-indigo-800 cursor-pointer flex items-center gap-0.5"
                                  title="この現場を複製（コピー）"
                                >
                                  <Copy className="w-2.5 h-2.5" />
                                  複製
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCarryOverItem(item.id)}
                                  className="text-slate-500 hover:text-slate-800 cursor-pointer"
                                  title="翌月に繰り越す"
                                >
                                  翌月繰越
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleHideItem(item.id)}
                                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="一時削除する"
                                >
                                  削除
                                </button>
                              </div>
                            </>
                          )}

                          {item.status === 'placed' && (
                            <div className="w-full flex items-center justify-between gap-1 flex-wrap">
                              <span className="text-indigo-800 font-bold flex items-center gap-1 bg-indigo-50 px-2 py-0.5 rounded text-[11px] border border-indigo-100">
                                <CalendarIcon className="w-3 h-3 text-indigo-600" />
                                仮: {item.assignedDate?.slice(5)} ({formatInspectionTimeLabel(item, true)})
                              </span>
                              <button
                                onClick={() => handleRemoveFromCalendar(item.id)}
                                className="text-rose-600 hover:text-rose-800 cursor-pointer underline"
                              >
                                未配置に戻す
                              </button>
                            </div>
                          )}

                          {item.status === 'registered' && (
                            <div className="w-full flex items-center justify-between gap-1 flex-wrap">
                              {isReportLocked ? (
                                <span className="text-slate-700 font-bold flex items-center gap-1 bg-slate-200 px-2 py-0.5 rounded text-[11px] border border-slate-300" title="点検報告書が提出済のため変更不可">
                                  <Lock className="w-3 h-3 text-slate-500" />
                                  報告書受領済 ({item.assignedDate?.slice(5)})
                                </span>
                              ) : (
                                <span className="text-emerald-900 font-bold flex items-center gap-1 bg-emerald-100 px-2 py-0.5 rounded text-[11px] border border-emerald-300" title="確定済み（ドラッグしてカレンダーの別日へドロップ可能）">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                  確定済: {item.assignedDate?.slice(5)} ({formatInspectionTimeLabel(item, true)})
                                </span>
                              )}
                              {!isReportLocked && (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setManualModalItem(item);
                                      setManualDate(item.assignedDate || `${targetYearMonth}-01`);
                                    }}
                                    className="text-indigo-600 hover:text-indigo-800 cursor-pointer underline text-[10px]"
                                    title="日付を指定して移動"
                                  >
                                    日付変更
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRevertToPlaced(item.id)}
                                    className="text-rose-600 hover:text-rose-800 cursor-pointer underline text-[10px]"
                                    title="仮配置に戻して日程やメンバーを再調整する"
                                  >
                                    仮配置に戻す
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {(item.status === 'hidden' || item.status === 'carried_over') && (
                            <button
                              onClick={() => handleRestoreToPending(item.id)}
                              className="text-indigo-600 hover:text-indigo-800 cursor-pointer font-bold"
                            >
                              未配置リストに戻す
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                  )}
                </div>
              </div>
            ) : (
              /* 閉じている時の縦ストリップバー */
              <div className="w-12 shrink-0 bg-white rounded-2xl border border-slate-200 p-2 shadow-sm ring-1 ring-slate-900/5 flex flex-col items-center gap-4 sticky top-20 transition-all">
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(true)}
                  className="p-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl cursor-pointer transition-colors shadow-2xs"
                  title="点検予定リストを展開する"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
                <div
                  onClick={() => setIsSidebarOpen(true)}
                  className="cursor-pointer flex flex-col items-center gap-2 py-2 text-slate-600 hover:text-indigo-600 transition-colors"
                  title="クリックして点検予定リストを開く"
                >
                  <ClipboardList className="w-4 h-4 text-indigo-600" />
                  <span className="text-[11px] font-bold [writing-mode:vertical-rl] tracking-widest">
                    予定リスト ({pendingItems.length})
                  </span>
                </div>
                <span className="text-[10px] font-black text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-full">
                  {pendingItems.length}
                </span>
              </div>
            )}

            {/* 右カラム: カレンダー（日付は縦並び、予定は右側へ横並び追加） */}
            <div className="flex-1 min-w-0 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm ring-1 ring-slate-900/5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-3">
                <div className="flex items-center gap-3">
                  {!isSidebarOpen && (
                    <button
                      type="button"
                      onClick={() => setIsSidebarOpen(true)}
                      className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl flex items-center gap-1.5 border border-indigo-200 transition-colors cursor-pointer"
                      title="左側の点検予定リストを表示"
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      リスト表示 ({pendingItems.length}件)
                    </button>
                  )}
                  <div>
                    <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                      <CalendarIcon className="w-5 h-5 text-indigo-600" />
                      {targetYearMonth}度 日付順カレンダー (仮配置・再配置ゾーン)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      日付ごとに予定が右側へ横並びで配置されます。時間は<strong>すべて9:00スタート</strong>、時間バッジをクリックして<strong>30分刻みで直接変更</strong>できます。
                    </p>
                  </div>
                </div>

                {/* チェックマーク: 確定済みスケジュールの表示/非表示 */}
                <label
                  className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl cursor-pointer select-none transition-colors text-xs font-bold text-slate-700 shrink-0 shadow-2xs"
                  title="チェックを外すと、確定済みの点検予定を非表示にして未確定の仮配置のみに絞り込めます"
                >
                  <input
                    type="checkbox"
                    checked={showRegisteredInCalendar}
                    onChange={(e) => setShowRegisteredInCalendar(e.target.checked)}
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 cursor-pointer"
                  />
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    確定済み予定を表示 ({registeredItems.length}件)
                  </span>
                </label>
              </div>

              {/* 日付行リスト（日付は縦並び、予定は右側へ横並び追加） */}
              <div className="space-y-3 max-h-[75vh] overflow-y-auto pr-1">
                {monthDays.map((day) => {
                  const dayPlacedItems = officeFilteredItems.filter(
                    (i) => i.status === 'placed' && i.assignedDate === day.dateKey
                  );
                  const dayRegisteredItems = showRegisteredInCalendar
                    ? officeFilteredItems.filter(
                        (i) => i.status === 'registered' && i.assignedDate === day.dateKey
                      )
                    : [];

                  const isHovered = dragOverDate === day.dateKey;
                  const hasAnyItem = dayPlacedItems.length > 0 || dayRegisteredItems.length > 0;

                  return (
                    <div
                      key={day.dateKey}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverDate(day.dateKey);
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        if (dragOverDate === day.dateKey) {
                          setDragOverDate(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverDate(null);
                        setDragOverItemId(null);
                        const itemId = e.dataTransfer.getData('text/plain') || draggedItemId;
                        if (itemId) {
                          handleAssignItemToDate(itemId, day.dateKey);
                        }
                      }}
                      className={`p-3 rounded-2xl border transition-all flex flex-col md:flex-row items-stretch gap-3 ${
                        isHovered
                          ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-300'
                          : day.isSunday
                          ? 'bg-rose-50/20 border-rose-200/80'
                          : day.isSaturday
                          ? 'bg-blue-50/20 border-blue-200/80'
                          : 'bg-slate-50/40 border-slate-200'
                      }`}
                    >
                      {/* 左側: 日付固定カラム */}
                      <div className="w-full md:w-36 md:shrink-0 flex md:flex-col items-center md:items-start justify-between md:justify-center gap-1.5 p-2 bg-white/80 rounded-xl border border-slate-200/80 shadow-2xs">
                        <span
                          className={`px-2.5 py-1 rounded-lg font-black text-xs w-full text-center ${
                            day.isSunday
                              ? 'bg-rose-500 text-white'
                              : day.isSaturday
                              ? 'bg-blue-500 text-white'
                              : 'bg-slate-800 text-white'
                          }`}
                        >
                          {day.monthNumber}/{day.dayNumber} ({day.dayOfWeekStr})
                        </span>

                        <div className="flex items-center gap-1 flex-wrap">
                          {dayPlacedItems.length > 0 && (
                            <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded">
                              {dayPlacedItems.length}件 仮配置
                            </span>
                          )}
                          {dayRegisteredItems.length > 0 && (
                            <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200/80 rounded text-[10px] font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              {dayRegisteredItems.length}件 確定
                            </span>
                          )}
                          {!hasAnyItem && (
                            <span className="text-[10px] font-bold text-slate-400">
                              未配置
                            </span>
                          )}
                        </div>
                      </div>

                      {/* 右側: 予定カードの横並びゾーン (8/2 □ □ □ □ 折り返さず右に伸びてスクロール) */}
                      <div className="flex-1 min-w-0 flex items-stretch gap-2.5 min-h-[76px] p-2 bg-slate-50/60 rounded-xl border border-dashed border-slate-200/90 overflow-x-auto">
                        {!hasAnyItem ? (
                          <div className="w-full py-4 text-center text-xs text-slate-400 flex items-center justify-center gap-1.5 shrink-0">
                            <Plus className="w-3.5 h-3.5 text-slate-300" />
                            ドラッグしてここにドロップ (9:00〜仮配置)
                          </div>
                        ) : (
                          <>
                            {/* 1. 仮配置中の点検予定カード (横スクロール・横一列配置) */}
                            {dayPlacedItems.map((placed) => {
                              const isItemDragOver = dragOverItemId === placed.id;
                              const isEditingTime = editingTimeItemId === placed.id;
                              const isSpot = placed.workCategory === '2' || placed.workName === 'スポット' || placed.workName === 'スポット点検' || (placed.workName ? placed.workName.includes('スポット') : false);

                              return (
                                <div
                                  key={placed.id}
                                  draggable={true}
                                  onDragStart={(e) => {
                                    e.stopPropagation();
                                    e.dataTransfer.setData('text/plain', placed.id);
                                    setDraggedItemId(placed.id);
                                  }}
                                  onDragEnd={() => {
                                    setDraggedItemId(null);
                                    setDragOverDate(null);
                                    setDragOverItemId(null);
                                  }}
                                  onDragOver={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDragOverItemId(placed.id);
                                  }}
                                  onDragLeave={(e) => {
                                    e.preventDefault();
                                    if (dragOverItemId === placed.id) {
                                      setDragOverItemId(null);
                                    }
                                  }}
                                  onDrop={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDragOverDate(null);
                                    setDragOverItemId(null);
                                    const sourceItemId = e.dataTransfer.getData('text/plain') || draggedItemId;
                                    if (sourceItemId) {
                                      handleDropOnItem(sourceItemId, placed.id);
                                    }
                                  }}
                                  className={`w-72 shrink-0 p-3 bg-white rounded-xl border shadow-xs flex flex-col justify-between gap-2 transition-all cursor-grab active:cursor-grabbing group relative ${
                                    isItemDragOver
                                      ? 'border-indigo-500 ring-2 ring-indigo-200 bg-indigo-50/50'
                                      : 'border-emerald-200 hover:border-emerald-400 hover:shadow-sm'
                                  }`}
                                >
                                  {/* カード上部: 左上に時間変更ボタン ＆ 右上にステータスボタン群/解除ボタン */}
                                  <div>
                                    <div className="flex items-center justify-between gap-1 mb-1.5 relative">
                                      {/* 左上: 時間・時間帯区分（未定/AM/PM/時間指定）変更ボタン */}
                                      <div className="relative">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setEditingTimeItemId(isEditingTime ? null : placed.id);
                                          }}
                                          className={`px-2 py-0.5 text-xs font-mono font-bold rounded-lg border transition-colors cursor-pointer flex items-center gap-1 shadow-2xs whitespace-nowrap ${getTimeBadgeColorClass(
                                            placed,
                                            'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                                          )}`}
                                          title="クリックして時間帯（未定/AM/PM）や開始・終了時間を変更"
                                        >
                                          <Clock className="w-3 h-3 opacity-75" />
                                          <span>{formatInspectionTimeLabel(placed)}</span>
                                          <ChevronDown className="w-3 h-3 opacity-75" />
                                        </button>

                                        {/* 時間帯区分＆30分刻みの時間クイック選択ポップオーバー */}
                                        {isEditingTime && renderTimePickerPopover(placed, '時間帯・時間変更')}
                                      </div>

                                      <div className="flex items-center gap-0.5 shrink-0">
                                        {/* 現場カード複製ボタン */}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleDuplicateItem(placed);
                                          }}
                                          className="text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 p-1 rounded-md transition-colors cursor-pointer"
                                          title="この現場カードを複製（コピー）"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                        </button>

                                        {/* 未配置に戻すクイック解除ボタン */}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleRemoveFromCalendar(placed.id);
                                          }}
                                          className="text-slate-300 hover:text-rose-600 hover:bg-rose-50 p-1 rounded-md transition-colors cursor-pointer"
                                          title="未配置リストに戻す"
                                        >
                                          <RotateCcw className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>

                                    {/* 現場名 */}
                                    <h4 className="text-xs font-bold text-slate-900 group-hover:text-indigo-600 transition-colors line-clamp-1">
                                      {placed.siteName}
                                    </h4>

                                    {/* スポット点検（該当時のみ地区の左） ＆ 地区 ＆ 台数（右側） */}
                                    <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap" title={`地区: ${placed.area || '-'} / 住所: ${placed.address || '-'}`}>
                                      {isSpot && (
                                        <span className="font-bold text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded shrink-0">
                                          スポット点検
                                        </span>
                                      )}
                                      <span className="flex items-center gap-1 truncate font-medium text-slate-600">
                                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                        <span className="truncate">{placed.area || placed.address || '地区未定'}</span>
                                      </span>
                                      <span className="font-semibold text-[10px] px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded border border-indigo-100 shrink-0">
                                        {placed.quantity}台
                                      </span>
                                    </div>

                                    {/* ステータスボタン群（Fax/Mail/Tel/貼紙/作業届/WEB入力・横一列に崩れず配置） */}
                                    {renderMetaStatusButtons(placed, 'flex items-center gap-1 flex-wrap mt-1.5')}

                                    {/* 客先規則 */}
                                    {placed.customerRules && (
                                      <div
                                        className="relative group/rule text-[10px] text-amber-800 bg-amber-50/90 border border-amber-200/80 px-1.5 py-0.5 rounded mt-1 truncate font-medium cursor-help"
                                        title={`客先規則: ${placed.customerRules}`}
                                      >
                                        <span className="font-bold text-amber-900">客先規則:</span> {placed.customerRules}

                                        {/* マウスホバーで全文表示する吹き出し */}
                                        <div className="hidden group-hover/rule:block absolute bottom-full left-0 mb-1.5 z-30 w-64 max-w-xs p-2 bg-slate-900 text-white text-[11px] font-normal rounded-lg shadow-xl whitespace-normal break-words pointer-events-none animate-in fade-in zoom-in-95 duration-100">
                                          <div className="font-bold text-amber-300 text-[10px] mb-0.5 flex items-center gap-1">
                                            <span>客先規則（全文）</span>
                                          </div>
                                          {placed.customerRules}
                                          <div className="absolute top-full left-4 -mt-1 border-4 border-transparent border-t-slate-900" />
                                        </div>
                                      </div>
                                    )}

                                    {/* 付箋風の備考欄 (備考あり＝全幅付箋、未記入＝コンパクトボタン) */}
                                    {renderRemarksStickyNote(placed)}
                                  </div>
                                </div>
                              );
                            })}

                            {/* 2. 確定済みの点検予定 (報告書未受領ならドラッグ＆ドロップで再配置可能、受領済なら完全ロック) */}
                            {dayRegisteredItems.map((reg) => {
                              const isSpot = reg.workCategory === '2' || reg.workName === 'スポット' || reg.workName === 'スポット点検' || (reg.workName ? reg.workName.includes('スポット') : false);
                              const isReportLocked = isItemReportLocked(reg);
                              const isEditingTime = editingTimeItemId === reg.id;
                              const isItemDragOver = dragOverItemId === reg.id;

                              return (
                              <div
                                key={reg.id}
                                draggable={!isReportLocked}
                                onDragStart={(e) => {
                                  if (isReportLocked) {
                                    e.preventDefault();
                                    return;
                                  }
                                  e.stopPropagation();
                                  e.dataTransfer.setData('text/plain', reg.id);
                                  setDraggedItemId(reg.id);
                                }}
                                onDragEnd={() => {
                                  setDraggedItemId(null);
                                  setDragOverDate(null);
                                  setDragOverItemId(null);
                                }}
                                onDragOver={(e) => {
                                  if (!isReportLocked) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDragOverItemId(reg.id);
                                  }
                                }}
                                onDragLeave={(e) => {
                                  e.preventDefault();
                                  if (dragOverItemId === reg.id) {
                                    setDragOverItemId(null);
                                  }
                                }}
                                onDrop={(e) => {
                                  if (isReportLocked) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setDragOverDate(null);
                                  setDragOverItemId(null);
                                  const sourceItemId = e.dataTransfer.getData('text/plain') || draggedItemId;
                                  if (sourceItemId) {
                                    handleDropOnItem(sourceItemId, reg.id);
                                  }
                                }}
                                className={`w-72 shrink-0 p-3 rounded-xl border shadow-2xs flex flex-col justify-between gap-2 transition-all relative group ${
                                  isReportLocked
                                    ? 'bg-slate-100/90 border-slate-300 opacity-75 cursor-default select-none'
                                    : isItemDragOver
                                    ? 'border-indigo-500 ring-2 ring-indigo-200 bg-indigo-50/50 cursor-grab active:cursor-grabbing'
                                    : 'bg-emerald-50/50 border-emerald-300 hover:border-emerald-500 hover:shadow-xs cursor-grab active:cursor-grabbing'
                                }`}
                              >
                                <div>
                                  <div className="flex items-center justify-between gap-1 mb-1.5 relative">
                                    {/* 時間バッジ（未ロックなら時間帯区分・30分刻みで変更可能） */}
                                    <div className="relative">
                                      {isReportLocked ? (
                                        <span className="px-2 py-0.5 bg-slate-200 text-slate-700 font-mono font-bold rounded text-xs flex items-center gap-1 whitespace-nowrap" title="点検報告書が提出済のため時間変更不可">
                                          <Lock className="w-3 h-3 text-slate-500" />
                                          {formatInspectionTimeLabel(reg)}
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setEditingTimeItemId(isEditingTime ? null : reg.id);
                                          }}
                                          className={`px-2 py-0.5 text-xs font-mono font-bold rounded-lg border transition-colors cursor-pointer flex items-center gap-1 shadow-2xs whitespace-nowrap ${getTimeBadgeColorClass(
                                            reg,
                                            'bg-white hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                                          )}`}
                                          title="クリックして時間帯（未定/AM/PM）や開始・終了時間を変更"
                                        >
                                          <Clock className="w-3 h-3 opacity-75" />
                                          <span>{formatInspectionTimeLabel(reg)}</span>
                                          <ChevronDown className="w-3 h-3 opacity-75" />
                                        </button>
                                      )}

                                      {/* 時間クイック選択ポップオーバー */}
                                      {!isReportLocked && isEditingTime && renderTimePickerPopover(reg, '確定予定の時間帯・時間変更')}
                                    </div>

                                    {/* 右上ステータスバッジ */}
                                    <div className="flex items-center gap-1">
                                      {isReportLocked ? (
                                        <span
                                          className="px-1.5 py-0.5 bg-slate-200 text-slate-700 text-[10px] font-bold rounded flex items-center gap-1 border border-slate-300"
                                          title="点検報告書がサイン受領・提出済のためロックされています（移動・変更不可）"
                                        >
                                          <Lock className="w-3 h-3 text-slate-600" />
                                          報告書受領済
                                        </span>
                                      ) : (
                                        <span
                                          className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded flex items-center gap-1 border border-emerald-300 shadow-2xs"
                                          title="確定済みですが報告書未受領のため、ドラッグ＆ドロップで別日へ再配置可能です"
                                        >
                                          <GripVertical className="w-3 h-3 text-emerald-600" />
                                          確定済 (再配置可)
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <h4 className="text-xs font-semibold text-slate-800 line-clamp-1" title={reg.siteName}>
                                    {reg.siteName}
                                  </h4>
                                  <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap" title={`地区: ${reg.area || '-'} / 住所: ${reg.address || '-'}`}>
                                    {isSpot && (
                                      <span className="font-bold text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded shrink-0">
                                        スポット点検
                                      </span>
                                    )}
                                    <span className="flex items-center gap-1 truncate font-medium text-slate-600">
                                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                      <span className="truncate">{reg.area || reg.address || '地区未定'}</span>
                                    </span>
                                    <span className="font-semibold text-[10px] px-1.5 py-0.5 bg-slate-200 text-slate-700 rounded border border-slate-300 shrink-0">
                                      {reg.quantity}台
                                    </span>
                                  </div>

                                  {/* 確定済でもステータスボタン（Fax/Mail/Tel/貼紙/作業届/WEB入力）をクリック編集可能 */}
                                  {renderMetaStatusButtons(reg, 'flex items-center gap-1 flex-wrap mt-1.5')}

                                  {/* 客先規則 */}
                                  {reg.customerRules && (
                                    <div
                                      className="relative group/rule text-[10px] text-amber-800 bg-amber-50/90 border border-amber-200/80 px-1.5 py-0.5 rounded mt-1 truncate font-medium cursor-help"
                                      title={`客先規則: ${reg.customerRules}`}
                                    >
                                      <span className="font-bold text-amber-900">客先規則:</span> {reg.customerRules}

                                      <div className="hidden group-hover/rule:block absolute bottom-full left-0 mb-1.5 z-30 w-64 max-w-xs p-2 bg-slate-900 text-white text-[11px] font-normal rounded-lg shadow-xl whitespace-normal break-words pointer-events-none animate-in fade-in zoom-in-95 duration-100">
                                        <div className="font-bold text-amber-300 text-[10px] mb-0.5 flex items-center gap-1">
                                          <span>客先規則（全文）</span>
                                        </div>
                                        {reg.customerRules}
                                        <div className="absolute top-full left-4 -mt-1 border-4 border-transparent border-t-slate-900" />
                                      </div>
                                    </div>
                                  )}

                                  {/* 確定済でも付箋クリックで備考・全ステータスを編集可能 */}
                                  {renderRemarksStickyNote(reg)}
                                </div>

                                <div className="pt-2 border-t border-slate-200/60 flex items-center justify-between text-[10px] text-slate-600 gap-1 flex-wrap">
                                  <div className="truncate max-w-[140px] flex items-center gap-1 flex-wrap" title={reg.assignedUsers?.map((u) => u.name).join(', ')}>
                                    <span>担当:</span>
                                    {reg.assignedUsers && reg.assignedUsers.length > 0 ? (
                                      reg.assignedUsers.map((u, idx) => (
                                        <React.Fragment key={u.id || idx}>
                                          <span
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              triggerOpenUserModal(u);
                                            }}
                                            className="hover:text-indigo-600 hover:underline cursor-pointer transition-colors font-semibold"
                                            title="担当メンバーの社員詳細を表示"
                                          >
                                            {u.name}
                                          </span>
                                          {idx < reg.assignedUsers!.length - 1 && <span>,</span>}
                                        </React.Fragment>
                                      ))
                                    ) : (
                                      <span>未設定</span>
                                    )}
                                  </div>
                                  {!isReportLocked && (
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setManualModalItem(reg);
                                          setManualDate(reg.assignedDate || `${targetYearMonth}-01`);
                                        }}
                                        className="text-indigo-600 hover:text-indigo-800 font-bold cursor-pointer underline text-[10px]"
                                        title="日付を指定して移動"
                                      >
                                        日付変更
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRevertToPlaced(reg.id)}
                                        className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer underline text-[10px]"
                                        title="仮配置に戻して日程やメンバーを再調整する"
                                      >
                                        仮配置に戻す
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          STEP 3: MEMBER ASSIGNMENT & RESCHEDULING
          ========================================== */}
      {currentStep === 'assign_member' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm ring-1 ring-slate-900/5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-indigo-600" />
                  3. メンバー登録・確定＆再配置画面
                </h2>
                <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-xs font-bold flex items-center gap-1 whitespace-nowrap">
                  <UserCheck className="w-3.5 h-3.5" />
                  {activeMemberFilterLabel} メンバー割当
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                仮配置した未確定の予定だけでなく、<strong>確定済みの点検予定もこの画面上で直接「日付移動・再配置」「時間変更」「メンバー変更」が可能</strong>です。（※点検報告書提出済みの現場は自動ロックされます）
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => setCurrentStep('assign_date')}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
                title="D&Dによるカレンダー横スクロール配置画面へ戻る"
              >
                <ArrowLeft className="w-4 h-4" />
                2. 日付配置 (D&D) に戻る
              </button>

              {placedItems.length > 0 ? (
                <button
                  onClick={handleFinalConfirmRegistration}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md shadow-emerald-200 transition-all flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  未確定の仮配置をカレンダーに確定登録する ({placedItems.length}件)
                </button>
              ) : (
                <div className="px-4 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  全予定が確定登録済みです（日時・メンバーの再調整可能）
                </div>
              )}

              <button
                type="button"
                onClick={() => setCurrentStep('overview')}
                className="px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl border border-indigo-200 transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                title="一覧性と変更機能を兼ね備えたスケジュール一覧画面へ進みます"
              >
                <span>4. 一覧・保守画面へ</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 表示切替タブ & 部署フィルター & 一括担当者設定 */}
          <div className="space-y-3">
            {/* 状態切替タブ (すべて / 仮配置中 / 確定済) */}
            <div className="flex items-center justify-between gap-3 flex-wrap bg-slate-50 p-2 rounded-xl border border-slate-200">
              <div className="flex items-center gap-1.5 flex-wrap text-xs font-bold">
                <span className="text-slate-500 mr-1 text-[11px]">表示切替:</span>
                <button
                  type="button"
                  onClick={() => setMemberStepFilter('all')}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                    memberStepFilter === 'all'
                      ? 'bg-slate-800 text-white shadow-xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  すべて ({placedItems.length + registeredItems.length}件)
                </button>
                <button
                  type="button"
                  onClick={() => setMemberStepFilter('placed')}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                    memberStepFilter === 'placed'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  仮配置中・未確定 ({placedItems.length}件)
                </button>
                <button
                  type="button"
                  onClick={() => setMemberStepFilter('registered')}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                    memberStepFilter === 'registered'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  確定済・カレンダー反映済 ({registeredItems.length}件)
                </button>
              </div>

            </div>

            {/* 一括担当者設定ツールバー（拠点・部門初期設定方式：デフォルト＝所属拠点×保守 / テーブル内メンバー一覧にも連動） */}
            <MemberSelector
              allUsers={allUsers}
              selectedUserIds={batchUserIds}
              onChangeSelectedUserIds={setBatchUserIds}
              offices={offices}
              divisions={divisions}
              label="一括担当者指定 (選択中現場に適用)"
              defaultExpanded={true}
              defaultOfficeFilter={memberOfficeFilter ?? defaultMemberOfficeKey}
              defaultDivisionFilter={memberDivisionFilter ?? '保守'}
              onOfficeFilterChange={setMemberOfficeFilter}
              onDivisionFilterChange={setMemberDivisionFilter}
              className="bg-indigo-50/40 border-indigo-200/80"
              headerAction={
                <button
                  type="button"
                  onClick={handleApplyBatchUsers}
                  disabled={batchUserIds.length === 0}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-all shadow-2xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  表示中の全予定に適用
                </button>
              }
            />
          </div>

          {/* 点検予定ごとのメンバー個別指定 ＆ 日時直接再配置テーブル */}
          {(() => {
            let list: InspectionItem[] = [];
            if (memberStepFilter === 'placed') {
              list = placedItems;
            } else if (memberStepFilter === 'registered') {
              list = registeredItems;
            } else {
              list = [...placedItems, ...registeredItems];
            }

            const sortedList = [...list].sort((a, b) => {
              const dateDiff = (a.assignedDate || '').localeCompare(b.assignedDate || '');
              if (dateDiff !== 0) return dateDiff;
              return (a.assignedStartTime || '09:00').localeCompare(b.assignedStartTime || '09:00');
            });

            if (sortedList.length === 0) {
              return (
                <div className="p-12 text-center bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <CalendarDays className="w-10 h-10 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-700">
                    {memberStepFilter === 'placed'
                      ? '仮配置中の未確定予定はありません。'
                      : memberStepFilter === 'registered'
                      ? '確定済みの点検予定はありません。'
                      : '配置済みの点検予定がありません。'}
                  </p>
                  <p className="text-xs text-slate-500">
                    「2. 日付配置 (D&D)」画面で予定を日付に配置してください。
                  </p>
                  <button
                    onClick={() => setCurrentStep('assign_date')}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer mt-2"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    日付配置画面へ進む
                  </button>
                </div>
              );
            }

            return (
              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[62vh] shadow-2xs">
                <table className="w-full min-w-[1080px] text-left text-xs table-fixed">
                  <colgroup>
                    <col className="w-44" />
                    <col className="w-32" />
                    <col className="w-24" />
                    <col className="w-48" />
                    <col className="w-48" />
                    <col className="w-auto" />
                  </colgroup>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0 z-10 shadow-xs">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">日付・作業時間 (再配置)</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">状態 / 操作</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">作業No</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">現場名 (台数・作業名)</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">地区 / 客先規則</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">カレンダー参加メンバー ({activeMemberFilterLabel})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800 bg-white">
                    {sortedList.map((item) => {
                      const isReportLocked = isItemReportLocked(item);
                      const isRegistered = item.status === 'registered';
                      const isEditingTime = editingTimeItemId === item.id;

                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors ${
                            isRegistered
                              ? isReportLocked
                                ? 'bg-slate-50/70'
                                : 'bg-emerald-50/20 hover:bg-emerald-50/40'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* 日付・時間変更 (再配置) カラム */}
                          <td className="py-3 px-3 align-top min-w-0">
                            {isReportLocked ? (
                              <div className="space-y-1">
                                <div className="font-bold text-slate-800 text-xs flex items-center gap-1">
                                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                                  <span>{item.assignedDate}</span>
                                </div>
                                <div className="text-slate-500 font-mono text-[11px]">
                                  {formatInspectionTimeLabel(item)}
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                {/* 日付直接変更 (カレンダーピッカー) */}
                                <div className="flex items-center gap-1">
                                  <CalendarIcon className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  <input
                                    type="date"
                                    value={item.assignedDate || ''}
                                    onChange={(e) => {
                                      const newDate = e.target.value;
                                      if (newDate) {
                                        handleAssignItemToDate(item.id, newDate);
                                      }
                                    }}
                                    className="px-2 py-0.5 bg-slate-50 hover:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 cursor-pointer shadow-2xs"
                                    title="クリックして別の日付へ即座に移動・再配置"
                                  />
                                </div>

                                {/* 時間帯・時間変更ボタン ＆ ポップオーバー */}
                                <div className="relative">
                                  <button
                                    type="button"
                                    onClick={() => setEditingTimeItemId(isEditingTime ? null : item.id)}
                                    className={`px-2 py-0.5 font-mono text-[11px] font-bold rounded-lg border transition-colors cursor-pointer flex items-center gap-1 shadow-2xs whitespace-nowrap ${getTimeBadgeColorClass(
                                      item,
                                      'bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 border-slate-200'
                                    )}`}
                                    title="クリックして時間帯（未定/AM/PM）や開始・終了時間を変更"
                                  >
                                    <Clock className="w-3 h-3 opacity-75" />
                                    <span>{formatInspectionTimeLabel(item)}</span>
                                    <ChevronDown className="w-2.5 h-2.5 opacity-75" />
                                  </button>

                                  {isEditingTime && renderTimePickerPopover(item, '時間帯・時間変更')}
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 状態 / 操作 カラム */}
                          <td className="py-3 px-3 align-top whitespace-nowrap">
                            <div className="space-y-1.5">
                              {isRegistered ? (
                                isReportLocked ? (
                                  <span className="px-2 py-0.5 bg-slate-200 text-slate-700 text-[10px] font-bold rounded flex items-center gap-1 border border-slate-300 w-fit" title="点検報告書が提出済のため変更不可">
                                    <Lock className="w-3 h-3 text-slate-500" />
                                    報告書受領済
                                  </span>
                                ) : (
                                  <div className="space-y-1">
                                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded flex items-center gap-1 border border-emerald-300 w-fit">
                                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                      確定済 (再調整可)
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleRevertToPlaced(item.id)}
                                      className="text-rose-600 hover:text-rose-800 text-[10px] font-bold underline cursor-pointer block"
                                      title="確定を取り消して仮配置に戻す"
                                    >
                                      仮配置に戻す
                                    </button>
                                  </div>
                                )
                              ) : (
                                <div className="space-y-1">
                                  <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded flex items-center gap-1 border border-indigo-200 w-fit">
                                    <Clock className="w-3 h-3 text-indigo-500" />
                                    仮配置中 (未確定)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveFromCalendar(item.id)}
                                    className="text-slate-400 hover:text-rose-600 text-[10px] underline cursor-pointer block"
                                  >
                                    未配置に戻す
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 作業No */}
                          <td className="py-3 px-3 align-top font-mono font-bold text-slate-700 whitespace-nowrap">
                            {item.jobNo}
                          </td>

                          {/* 現場名 (台数・作業名) */}
                          <td className="py-3 px-3 align-top min-w-0">
                            <div className="font-bold text-slate-900 truncate" title={item.siteName}>{item.siteName}</div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="text-[10px] text-slate-500 font-semibold whitespace-nowrap">{item.quantity}台</span>
                              <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold whitespace-nowrap inline-block ${
                                item.workName === '点検'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : item.workName === 'スポット'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}>
                                {item.workName || '点検'}
                              </span>
                            </div>
                          </td>

                          {/* 地区 / 客先規則 / 備考・ステータス */}
                          <td className="py-3 px-3 align-top min-w-0">
                            <div className="text-slate-700 truncate font-medium" title={item.area ? `${item.area}${item.address ? ` (${item.address})` : ''}` : item.address}>
                              {item.area || item.address || '-'}
                            </div>
                            {item.customerRules && (
                              <div className="text-[10px] text-amber-800 bg-amber-50/80 px-1.5 py-0.5 rounded mt-0.5 truncate font-medium border border-amber-100" title={item.customerRules}>
                                規則: {item.customerRules}
                              </div>
                            )}
                            {renderMetaStatusButtons(item, 'flex items-center gap-1 flex-wrap mt-1')}
                            {renderRemarksStickyNote(item, true)}
                          </td>

                          {/* カレンダー参加メンバー (保守) */}
                          <td className="py-3 px-3 align-top min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const assignedExtras = (item.assignedUsers || []).filter(
                                  (au) => !selectableUsers.some((su) => su.id === au.id)
                                );
                                const rowUsers = [...selectableUsers, ...assignedExtras];
                                return rowUsers.map((u) => {
                                  const isAssigned = (item.assignedUsers || []).some((au) => au.id === u.id);
                                  return (
                                    <button
                                      key={u.id}
                                      type="button"
                                      disabled={isReportLocked}
                                      onClick={() => handleToggleUserAssignment(item.id, u.id)}
                                      className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                        isAssigned
                                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      <img
                                        src={getAvatarUrl(u.avatarUrl)}
                                        alt={u.name}
                                        className="w-3.5 h-3.5 rounded-full"
                                      />
                                      <span>{u.name}</span>
                                    </button>
                                  );
                                });
                              })()}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}

      {/* ==========================================
          STEP COMPLETED: SUCCESS SUMMARY
          ========================================== */}
      {currentStep === 'completed' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 shadow-sm ring-1 ring-slate-900/5 text-center space-y-6 max-w-xl mx-auto">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
            <CheckCircle2 className="w-10 h-10" />
          </div>

          <div className="space-y-2">
            <h2 className="text-xl font-black text-slate-900">
              点検予定の確定登録が完了しました！
            </h2>
            <p className="text-xs text-slate-500">
              合計 <strong>{completedCount}件</strong> の点検スケジュールがカレンダーに既読状態で登録されました。
            </p>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-left text-xs text-slate-600 space-y-1.5">
            <div className="flex items-center justify-between">
              <span>登録先年月:</span>
              <span className="font-bold text-slate-900">{targetYearMonth}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>今回確定登録分:</span>
              <span className="font-bold text-emerald-600">＋ {completedCount} 件</span>
            </div>
            <div className="flex items-center justify-between">
              <span>累計確定済件数:</span>
              <span className="font-bold text-slate-900">{registeredItems.length} 件</span>
            </div>
            <div className="flex items-center justify-between">
              <span>残りの未配置件数:</span>
              <span className="font-bold text-amber-600">{pendingItems.length} 件</span>
            </div>
            <div className="flex items-center justify-between">
              <span>翌月繰越件数:</span>
              <span className="font-bold text-slate-900">{carriedOverItems.length} 件</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {pendingItems.length > 0 && (
              <button
                onClick={() => setCurrentStep('assign_date')}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-md shadow-indigo-200 transition-all cursor-pointer flex items-center gap-2"
              >
                <CalendarIcon className="w-4 h-4" />
                残りの点検（未配置 {pendingItems.length}件）の配置を続ける
              </button>
            )}
            <button
              onClick={() => setCurrentStep('overview')}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-md shadow-indigo-200 transition-all cursor-pointer flex items-center gap-2"
            >
              <ClipboardList className="w-4 h-4" />
              4. スケジュール一覧・保守画面へ進む
            </button>
            <button
              onClick={() => setCurrentStep('assign_member')}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-md shadow-blue-200 transition-all cursor-pointer flex items-center gap-2"
            >
              <Users className="w-4 h-4" />
              メンバー登録・日程再調整画面へ（確定済の変更・再配置）
            </button>
            {onNavigateToCalendar && (
              <button
                onClick={onNavigateToCalendar}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-md shadow-emerald-200 transition-all cursor-pointer flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                カレンダー画面で確認する
              </button>
            )}
            <button
              onClick={() => {
                setItems([]);
                setCurrentStep('import');
              }}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
            >
              別のファイルを取り込む
            </button>
          </div>
        </div>
      )}

      {/* ==========================================
          STEP 4: SCHEDULE OVERVIEW & MAINTENANCE (4. 一覧・保守)
          ========================================== */}
      {currentStep === 'overview' && (
        <div className="space-y-4">
          {/* コントロールツールバー */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm ring-1 ring-slate-900/5 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <ClipboardList className="w-5 h-5 text-indigo-600" />
                  {targetYearMonth}度 点検スケジュール一覧・保守
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  全予定を一覧表示しながら、ドラッグでの日付移動、クリックでの時間・参加メンバーの即時変更が可能です。
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await exportInspectionCalendarMatrixToExcel(items, targetYearMonth);
                    } catch (err: any) {
                      alert('点検予定表Excelの出力中にエラーが発生しました: ' + err.message);
                    }
                  }}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                  title="点検予定表Excel(カレンダーマトリクス形式)を出力"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-white" />
                  <span>点検予定表Excel出力</span>
                </button>
                {onNavigateToCalendar && (
                  <button
                    type="button"
                    onClick={onNavigateToCalendar}
                    className="px-3.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl border border-indigo-200 transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <CalendarIcon className="w-3.5 h-3.5 text-indigo-600" />
                    <span>カレンダー画面で確認</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCurrentStep('assign_member')}
                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>3. メンバー登録画面へ</span>
                </button>
              </div>
            </div>

            {/* サブバー: フィルター & 一覧性スイッチ */}
            <div className="pt-2 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                {/* 状態フィルター */}
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setOverviewStatusFilter('all')}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-all ${
                      overviewStatusFilter === 'all'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    すべて ({placedItems.length + registeredItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverviewStatusFilter('registered')}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-all flex items-center gap-1 ${
                      overviewStatusFilter === 'registered'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    確定済 ({registeredItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverviewStatusFilter('placed')}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-all ${
                      overviewStatusFilter === 'placed'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    仮配置 ({placedItems.length})
                  </button>
                </div>

                {/* 担当メンバーフィルター */}
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-xl">
                  <Users className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="font-bold text-slate-600">担当:</span>
                  <select
                    value={overviewMemberFilter}
                    onChange={(e) => setOverviewMemberFilter(e.target.value)}
                    className="font-bold text-slate-800 bg-transparent border-none focus:outline-none cursor-pointer text-xs"
                  >
                    <option value="all">全員表示</option>
                    {allUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} {u.department ? `(${u.department})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 検索窓 */}
                <div className="relative min-w-[200px]">
                  <input
                    type="text"
                    value={overviewSearchQuery}
                    onChange={(e) => setOverviewSearchQuery(e.target.value)}
                    placeholder="現場名・住所・作業Noで検索..."
                    className="w-full pl-8 pr-3 py-1 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  />
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  {overviewSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setOverviewSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* 一覧性向上: 予定のある日のみ表示トグル */}
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 px-3 py-1 bg-indigo-50/70 border border-indigo-200 rounded-xl cursor-pointer select-none text-xs font-bold text-indigo-900">
                  <input
                    type="checkbox"
                    checked={overviewOnlyHasItems}
                    onChange={(e) => setOverviewOnlyHasItems(e.target.checked)}
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-indigo-300 cursor-pointer"
                  />
                  <span>予定のある日のみコンパクト表示（一覧性重視）</span>
                </label>
              </div>
            </div>
          </div>

          {/* カレンダー一覧ビュー: 左=カレンダー日付ブロック / 右=予定カードの横並び */}
          <div className="space-y-2.5 max-h-[75vh] overflow-y-auto pr-1">
            {monthDays
              .filter((day) => {
                if (!overviewOnlyHasItems) return true;
                const hasItem = officeFilteredItems.some((item) => {
                  if (item.assignedDate !== day.dateKey) return false;
                  if (overviewStatusFilter === 'placed' && item.status !== 'placed') return false;
                  if (overviewStatusFilter === 'registered' && item.status !== 'registered') return false;
                  if (overviewStatusFilter === 'all' && item.status !== 'placed' && item.status !== 'registered') return false;
                  if (overviewMemberFilter !== 'all') {
                    const hasMember = (item.assignedUsers || []).some((u) => u.id === overviewMemberFilter);
                    if (!hasMember) return false;
                  }
                  if (overviewSearchQuery.trim()) {
                    const q = overviewSearchQuery.toLowerCase();
                    const match =
                      item.siteName.toLowerCase().includes(q) ||
                      item.address.toLowerCase().includes(q) ||
                      item.jobNo.toLowerCase().includes(q);
                    if (!match) return false;
                  }
                  return true;
                });
                return hasItem;
              })
              .map((day) => {
                const dayItems = officeFilteredItems.filter((item) => {
                  if (item.assignedDate !== day.dateKey) return false;
                  if (overviewStatusFilter === 'placed' && item.status !== 'placed') return false;
                  if (overviewStatusFilter === 'registered' && item.status !== 'registered') return false;
                  if (overviewStatusFilter === 'all' && item.status !== 'placed' && item.status !== 'registered') return false;
                  if (overviewMemberFilter !== 'all') {
                    const hasMember = (item.assignedUsers || []).some((u) => u.id === overviewMemberFilter);
                    if (!hasMember) return false;
                  }
                  if (overviewSearchQuery.trim()) {
                    const q = overviewSearchQuery.toLowerCase();
                    const match =
                      item.siteName.toLowerCase().includes(q) ||
                      item.address.toLowerCase().includes(q) ||
                      item.jobNo.toLowerCase().includes(q);
                    if (!match) return false;
                  }
                  return true;
                });

                dayItems.sort((a, b) => {
                  return (a.assignedStartTime || '09:00').localeCompare(b.assignedStartTime || '09:00');
                });

                const totalUnits = dayItems.reduce((acc, i) => acc + (Number(i.quantity) || 0), 0);
                const isHovered = dragOverDate === day.dateKey;

                return (
                  <div
                    key={day.dateKey}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverDate(day.dateKey);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      if (dragOverDate === day.dateKey) {
                        setDragOverDate(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverDate(null);
                      setDragOverItemId(null);
                      const itemId = e.dataTransfer.getData('text/plain') || draggedItemId;
                      if (itemId) {
                        handleAssignItemToDate(itemId, day.dateKey);
                      }
                    }}
                    className={`p-2.5 rounded-2xl border transition-all flex flex-col md:flex-row items-stretch gap-3 ${
                      isHovered
                        ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-300'
                        : day.isSunday
                        ? 'bg-rose-50/20 border-rose-200/80'
                        : day.isSaturday
                        ? 'bg-blue-50/20 border-blue-200/80'
                        : 'bg-white border-slate-200 shadow-2xs'
                    }`}
                  >
                    {/* 左カラム: 日付カレンダー見出し */}
                    <div className="w-full md:w-36 md:shrink-0 flex md:flex-col items-center md:items-start justify-between md:justify-center gap-1 p-2 bg-slate-50/80 rounded-xl border border-slate-200/80 shadow-2xs">
                      <span
                        className={`px-2 py-0.5 rounded-md font-black text-xs w-full text-center ${
                          day.isSunday
                            ? 'bg-rose-500 text-white'
                            : day.isSaturday
                            ? 'bg-blue-500 text-white'
                            : 'bg-slate-800 text-white'
                        }`}
                      >
                        {day.monthNumber}/{day.dayNumber} ({day.dayOfWeekStr})
                      </span>

                      <div className="flex items-center justify-between w-full text-[11px] font-bold text-slate-600 px-0.5 mt-0.5">
                        <span>{dayItems.length}件</span>
                        {totalUnits > 0 && <span className="text-slate-500">({totalUnits}台)</span>}
                      </div>
                    </div>

                    {/* 右カラム: 予定カードの横並び配置 (横スクロール) */}
                    <div className="flex-1 min-w-0 flex items-stretch gap-2.5 overflow-x-auto p-1">
                      {dayItems.length === 0 ? (
                        <div className="w-full py-3 text-center text-xs text-slate-400 flex items-center justify-center gap-1.5 border border-dashed border-slate-200 rounded-xl">
                          <Plus className="w-3.5 h-3.5 text-slate-300" />
                          予定なし（ドラッグ＆ドロップでこの日へ移動）
                        </div>
                      ) : (
                        dayItems.map((item) => {
                          const isReportLocked = isItemReportLocked(item);
                          const isEditingTime = editingTimeItemId === item.id;
                          const isEditingMember = editingMemberItemId === item.id;
                          const isSpot =
                            item.workCategory === '2' ||
                            item.workName === 'スポット' ||
                            item.workName === 'スポット点検' ||
                            (item.workName ? item.workName.includes('スポット') : false);

                          return (
                            <div
                              key={item.id}
                              draggable={!isReportLocked}
                              onDragStart={(e) => {
                                if (isReportLocked) {
                                  e.preventDefault();
                                  return;
                                }
                                e.stopPropagation();
                                e.dataTransfer.setData('text/plain', item.id);
                                setDraggedItemId(item.id);
                              }}
                              onDragEnd={() => {
                                setDraggedItemId(null);
                                setDragOverDate(null);
                                setDragOverItemId(null);
                              }}
                              className={`w-72 shrink-0 p-2.5 rounded-xl border shadow-xs flex flex-col justify-between gap-2 transition-all relative ${
                                isReportLocked
                                  ? 'bg-slate-50/90 border-slate-300 cursor-not-allowed opacity-90'
                                  : item.status === 'registered'
                                  ? 'bg-white border-emerald-300 hover:border-emerald-500 hover:shadow-sm cursor-grab active:cursor-grabbing'
                                  : 'bg-white border-indigo-200 hover:border-indigo-400 hover:shadow-sm cursor-grab active:cursor-grabbing'
                              }`}
                            >
                              {/* 上段: 時間バッジ ＆ ステータス/ロック ＆ 詳細ボタン */}
                              <div className="flex items-center justify-between gap-1 relative">
                                {/* 時間変更ボタン (クリックで30分刻みポップオーバー) */}
                                <div className="relative">
                                  {isReportLocked ? (
                                    <span
                                      className="px-2 py-0.5 bg-slate-200 text-slate-700 text-[11px] font-mono font-bold rounded-lg border border-slate-300 flex items-center gap-1 whitespace-nowrap"
                                      title="点検報告書が提出済のため時間変更不可"
                                    >
                                      <Lock className="w-3 h-3 text-slate-500" />
                                      {formatInspectionTimeLabel(item)}
                                    </span>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditingTimeItemId(isEditingTime ? null : item.id);
                                        }}
                                        className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded-lg border transition-colors cursor-pointer flex items-center gap-1 shadow-2xs whitespace-nowrap ${getTimeBadgeColorClass(
                                          item,
                                          'bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-800 border-slate-200'
                                        )}`}
                                        title="クリックして時間帯（未定/AM/PM）や開始・終了時間を変更"
                                      >
                                        <Clock className="w-3 h-3 opacity-75" />
                                        <span>{formatInspectionTimeLabel(item)}</span>
                                        <ChevronDown className="w-2.5 h-2.5 opacity-75" />
                                      </button>

                                      {/* 時間ポップオーバー */}
                                      {isEditingTime && renderTimePickerPopover(item, '時間帯・時間変更')}
                                    </>
                                  )}
                                </div>

                                {/* 右上: ロック / ステータス ＆ 詳細ボタン */}
                                <div className="flex items-center gap-1.5">
                                  {isReportLocked ? (
                                    <span className="px-1.5 py-0.5 bg-slate-200 text-slate-700 text-[10px] font-bold rounded flex items-center gap-0.5 border border-slate-300">
                                      <Lock className="w-2.5 h-2.5 text-slate-500" />
                                      受領済
                                    </span>
                                  ) : item.status === 'registered' ? (
                                    <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded flex items-center gap-0.5 border border-emerald-200">
                                      <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
                                      確定
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded border border-indigo-200">
                                      仮配置
                                    </span>
                                  )}

                                  {/* 詳細ボタン (ポップアップ表示) */}
                                  <button
                                    type="button"
                                    onClick={() => setDetailModalItem(item)}
                                    className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 rounded-md text-[10px] font-bold transition-colors cursor-pointer flex items-center gap-0.5 shadow-2xs"
                                    title="現場の詳細情報をポップアップで確認"
                                  >
                                    <FileText className="w-3 h-3 text-slate-500" />
                                    <span>詳細</span>
                                  </button>
                                </div>
                              </div>

                              {/* 中段: 現場名 ＆ 区分・台数 ＆ ステータス・備考 */}
                              <div>
                                <h4
                                  className="text-xs font-bold text-slate-900 truncate"
                                  title={item.siteName}
                                >
                                  {item.siteName}
                                </h4>
                                <div className="flex items-center gap-1.5 text-[10px] text-slate-500 mt-0.5 flex-wrap">
                                  <span className={`px-1 py-0.2 rounded font-bold ${
                                    isSpot
                                      ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                      : 'bg-blue-50 text-blue-700 border border-blue-200'
                                  }`}>
                                    {item.workName || '点検'}
                                  </span>
                                  <span className="font-semibold text-slate-700">{item.quantity}台</span>
                                  {item.area && <span className="truncate max-w-[100px]">({item.area})</span>}
                                </div>
                                {renderMetaStatusButtons(item, 'flex items-center gap-1 flex-wrap mt-1.5')}
                                {item.customerRules && (
                                  <div
                                    className="relative group/rule text-[10px] text-amber-800 bg-amber-50/90 border border-amber-200/80 px-1.5 py-0.5 rounded mt-1 truncate font-medium cursor-help"
                                    title={`客先規則: ${item.customerRules}`}
                                  >
                                    <span className="font-bold text-amber-900">客先規則:</span> {item.customerRules}
                                    <div className="hidden group-hover/rule:block absolute bottom-full left-0 mb-1.5 z-30 w-64 max-w-xs p-2 bg-slate-900 text-white text-[11px] font-normal rounded-lg shadow-xl whitespace-normal break-words pointer-events-none animate-in fade-in zoom-in-95 duration-100">
                                      <div className="font-bold text-amber-300 text-[10px] mb-0.5 flex items-center gap-1">
                                        <span>客先規則（全文）</span>
                                      </div>
                                      {item.customerRules}
                                      <div className="absolute top-full left-4 -mt-1 border-4 border-transparent border-t-slate-900" />
                                    </div>
                                  </div>
                                )}
                                {renderRemarksStickyNote(item, true)}
                              </div>

                              {/* 下段: メンバー表示 ＆ クリックでメンバー増減ポップオーバー */}
                              <div className="pt-1.5 border-t border-slate-100 relative">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[10px] font-bold text-slate-500">担当:</span>

                                  {isReportLocked ? (
                                    <div className="flex items-center gap-1 truncate text-[11px] font-medium text-slate-700">
                                      {item.assignedUsers && item.assignedUsers.length > 0 ? (
                                        item.assignedUsers.map((u) => (
                                          <span
                                            key={u.id}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              triggerOpenUserModal(u);
                                            }}
                                            className="inline-flex items-center gap-1 bg-slate-200/80 hover:bg-indigo-100 hover:text-indigo-700 px-1.5 py-0.5 rounded text-[10px] cursor-pointer transition-colors"
                                            title="担当メンバーの社員詳細を表示"
                                          >
                                            <img src={getAvatarUrl(u.avatarUrl)} alt={u.name} className="w-3 h-3 rounded-full" />
                                            {u.name}
                                          </span>
                                        ))
                                      ) : (
                                        <span className="text-slate-400 text-[10px]">未割当</span>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="relative">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditingMemberItemId(isEditingMember ? null : item.id);
                                        }}
                                        className="flex items-center gap-1 px-2 py-0.5 bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 rounded-lg text-[10px] font-bold text-slate-700 transition-colors cursor-pointer shadow-2xs max-w-[200px] truncate"
                                        title="クリックして担当メンバーを変更・増減"
                                      >
                                        <Users className="w-3 h-3 text-indigo-600 shrink-0" />
                                        {item.assignedUsers && item.assignedUsers.length > 0 ? (
                                          <span className="truncate">
                                            {item.assignedUsers.map((u) => u.name).join(', ')}
                                          </span>
                                        ) : (
                                          <span className="text-indigo-600 font-bold">+ メンバー割当</span>
                                        )}
                                        <ChevronDown className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                      </button>

                                      {/* メンバー増減ポップオーバー */}
                                      {isEditingMember && (
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          className="absolute right-0 bottom-full mb-1 z-30 bg-white rounded-xl border border-slate-200 shadow-xl p-3 w-64 space-y-2 ring-1 ring-slate-900/10 text-xs animate-in fade-in zoom-in-95 duration-100"
                                        >
                                          <div className="flex items-center justify-between pb-1 border-b border-slate-100">
                                            <span className="font-bold text-slate-800">担当メンバーの変更・増減</span>
                                            <button
                                              type="button"
                                              onClick={() => setEditingMemberItemId(null)}
                                              className="text-slate-400 hover:text-slate-600 text-xs font-bold px-1"
                                            >
                                              ✕
                                            </button>
                                          </div>
                                          <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                                            {(() => {
                                              const assignedExtras = (item.assignedUsers || []).filter(
                                                (au) => !selectableUsers.some((su) => su.id === au.id)
                                              );
                                              const popoverUsers = [...selectableUsers, ...assignedExtras];
                                              return popoverUsers.map((u) => {
                                                const isAssigned = (item.assignedUsers || []).some((au) => au.id === u.id);
                                                return (
                                                  <button
                                                    key={u.id}
                                                    type="button"
                                                    onClick={() => handleToggleUserAssignment(item.id, u.id)}
                                                    className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg border text-xs font-medium transition-all cursor-pointer ${
                                                      isAssigned
                                                        ? 'bg-emerald-50 text-emerald-900 border-emerald-300 font-bold'
                                                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                                    }`}
                                                  >
                                                    <div className="flex items-center gap-1.5">
                                                      <img src={getAvatarUrl(u.avatarUrl)} alt={u.name} className="w-4 h-4 rounded-full" />
                                                      <span>{u.name}</span>
                                                    </div>
                                                    {isAssigned && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                                                  </button>
                                                );
                                              });
                                            })()}
                                          </div>
                                          <div className="pt-1 border-t border-slate-100 text-right">
                                            <button
                                              type="button"
                                              onClick={() => setEditingMemberItemId(null)}
                                              className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                                            >
                                              完了
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* 手動日時指定モーダル */}
      {manualModalItem && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <h3 className="text-sm font-bold text-slate-900">
              点検予定の日時指定配置
            </h3>
            <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg">
              <div className="font-bold text-slate-900">{manualModalItem.siteName}</div>
              <div className="text-[11px] text-slate-500">{manualModalItem.area || manualModalItem.address}</div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">配置日付</label>
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">開始時刻</label>
                <input
                  type="time"
                  value={manualTime}
                  onChange={(e) => setManualTime(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-800"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualModalItem(null)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => {
                  if (manualDate) {
                    handleAssignItemToDate(manualModalItem.id, manualDate);
                  }
                  setManualModalItem(null);
                }}
                className="px-4 py-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg cursor-pointer"
              >
                この日時で配置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 現場詳細ポップアップモーダル */}
      {activeDetailItem && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150 border border-slate-200 max-h-[90vh] overflow-y-auto">
            {/* ヘッダー */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-3 gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center font-bold shadow-xs shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 leading-snug">
                    {activeDetailItem.siteName}
                  </h3>
                  <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500 font-mono">
                    <span>作業No: {activeDetailItem.jobNo}</span>
                    {activeDetailItem.siteCode && <span>/ コード: {activeDetailItem.siteCode}</span>}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* ステータスバナー */}
            <div className="flex items-center justify-between p-3 rounded-2xl border text-xs bg-slate-50/70 border-slate-200">
              <div className="flex items-center gap-2">
                {isItemReportLocked(activeDetailItem) ? (
                  <span className="px-2.5 py-1 bg-slate-200 text-slate-800 font-bold rounded-lg flex items-center gap-1.5 border border-slate-300">
                    <Lock className="w-3.5 h-3.5 text-slate-600" />
                    🔒 点検報告書受領済（日程ロック・備考/ステータス編集可）
                  </span>
                ) : activeDetailItem.status === 'registered' ? (
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-900 font-bold rounded-lg flex items-center gap-1.5 border border-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    確定済 (再調整・移動可能)
                  </span>
                ) : (
                  <span className="px-2.5 py-1 bg-indigo-50 text-indigo-900 font-bold rounded-lg flex items-center gap-1.5 border border-indigo-200">
                    <Clock className="w-3.5 h-3.5 text-indigo-600" />
                    仮配置中 (未確定)
                  </span>
                )}
              </div>
              <span className="font-bold text-slate-700">{activeDetailItem.quantity}台</span>
            </div>

            {/* 基本情報グリッド */}
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200 space-y-2.5 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <span className="font-bold text-slate-500">点検予定日時:</span>
                <span className="col-span-2 font-black text-indigo-950 font-mono">
                  {activeDetailItem.assignedDate || '未配置'} {formatInspectionTimeLabel(activeDetailItem)}
                  {getInspectionTimeSlotType(activeDetailItem) !== 'custom' && (() => {
                    const resolved = resolveCalendarTimesForItem(activeDetailItem);
                    return (
                      <span className="ml-1.5 text-[11px] font-medium text-slate-500">
                        (カレンダー登録: {resolved.startTime} - {resolved.endTime})
                      </span>
                    );
                  })()}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <span className="font-bold text-slate-500">作業名 (区分):</span>
                <span className="col-span-2 font-bold text-slate-800">
                  {activeDetailItem.workName || '点検'}{activeDetailItem.workCategory ? ` (${activeDetailItem.workCategory})` : ''}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <span className="font-bold text-slate-500">地区 / 住所:</span>
                <span className="col-span-2 text-slate-800 leading-relaxed">
                  {activeDetailItem.area ? `[${activeDetailItem.area}] ` : ''}{activeDetailItem.address || '-'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <span className="font-bold text-slate-500">客先規則:</span>
                <span className="col-span-2 text-slate-800 leading-relaxed">
                  {activeDetailItem.customerRules || 'なし'}
                </span>
              </div>
              {activeDetailItem.conditions && (
                <div className="grid grid-cols-3 gap-2">
                  <span className="font-bold text-slate-500">注意事項:</span>
                  <span className="col-span-2 text-amber-900 font-medium leading-relaxed">
                    {activeDetailItem.conditions}
                  </span>
                </div>
              )}
            </div>

            {/* CRM物件マッピング情報（物件No・設置場所・型式） */}
            {(() => {
              const matchedCrm = crmByJobNoMap.get(normalizeJobNo(activeDetailItem.jobNo));
              if (!matchedCrm || !matchedCrm.doors || matchedCrm.doors.length === 0) return null;
              return (
                <div className="bg-teal-50/60 rounded-2xl p-3.5 border border-teal-200 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-teal-900 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-teal-700" />
                      CRMマッピング扉情報（{matchedCrm.doors.length}台）
                    </span>
                    <span className="text-[10px] font-mono text-teal-700">
                      作業No: {matchedCrm.jobNo}
                    </span>
                  </div>
                  <div className="overflow-x-auto bg-white rounded-xl border border-teal-200/80">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-teal-50/80 text-teal-900 border-b border-teal-200/80">
                        <tr>
                          <th className="py-1.5 px-2 font-bold whitespace-nowrap">#</th>
                          <th className="py-1.5 px-2 font-bold whitespace-nowrap">物件No</th>
                          <th className="py-1.5 px-2 font-bold whitespace-nowrap">設置場所</th>
                          <th className="py-1.5 px-2 font-bold whitespace-nowrap">型式</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-teal-100">
                        {matchedCrm.doors.map((d, dIdx) => (
                          <tr key={d.doorIndex || dIdx}>
                            <td className="py-1.5 px-2 font-mono text-slate-400">{dIdx + 1}</td>
                            <td className="py-1.5 px-2 font-mono font-bold text-slate-900 whitespace-nowrap">{d.doorNumber || '―'}</td>
                            <td className="py-1.5 px-2 text-slate-800">{d.location || '―'}</td>
                            <td className="py-1.5 px-2 font-mono font-bold text-indigo-700 whitespace-nowrap">{d.model || '―'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* 担当メンバー */}
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-slate-700 block">担当メンバー:</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeDetailItem.assignedUsers && activeDetailItem.assignedUsers.length > 0 ? (
                  activeDetailItem.assignedUsers.map((u) => (
                    <span
                      key={u.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerOpenUserModal(u);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 rounded-xl text-xs font-bold text-slate-800 hover:text-indigo-700 shadow-2xs cursor-pointer transition-colors"
                      title="担当メンバーの社員詳細を表示"
                    >
                      <img src={getAvatarUrl(u.avatarUrl)} alt={u.name} className="w-4 h-4 rounded-full" />
                      {u.name} {u.department ? `(${u.department})` : ''}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-400">未設定</span>
                )}
              </div>
            </div>

            {/* 備考・連絡/手配ステータス（確定済でも編集可能） */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-700 flex items-center gap-1.5">
                  <StickyNote className="w-3.5 h-3.5 text-amber-600" />
                  備考・連絡／手配ステータス
                </span>
                <button
                  type="button"
                  onClick={(e) => handleOpenMetaModal(activeDetailItem, e)}
                  className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 rounded-lg text-[11px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Edit3 className="w-3 h-3 text-amber-700" />
                  <span>備考・ステータスを編集</span>
                </button>
              </div>

              {/* クリックで備考モーダルを開く付箋欄 */}
              <div
                onClick={(e) => handleOpenMetaModal(activeDetailItem, e)}
                className="bg-amber-50 hover:bg-amber-100/80 border border-amber-200 rounded-xl p-3 cursor-pointer transition-colors"
                title="クリックして備考・全ステータスを編集"
              >
                <div className="text-[10px] font-bold text-amber-700 mb-1">備考メモ</div>
                {activeDetailItem.metaA?.remarks ? (
                  <div className="text-xs font-medium text-amber-950 whitespace-pre-wrap leading-relaxed">
                    {activeDetailItem.metaA.remarks}
                  </div>
                ) : (
                  <div className="text-xs text-amber-700/80 font-medium">
                    備考は未設定です（クリックして入力）
                  </div>
                )}
              </div>

              {/* クリックで即切替可能なステータスボタン群 */}
              {renderMetaStatusButtons(activeDetailItem, 'flex items-center gap-1.5 flex-wrap') || (
                <div className="text-[11px] text-slate-400">
                  連絡・手配ステータス（Fax / Mail / Tel / 貼紙 / 作業届 / WEB入力）は未設定です
                </div>
              )}
            </div>

            {/* 操作・閉じるボタン */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              <div>
                {!isItemReportLocked(activeDetailItem) && activeDetailItem.status === 'registered' && (
                  <button
                    type="button"
                    onClick={() => {
                      handleRevertToPlaced(activeDetailItem.id);
                      setDetailModalItem(null);
                    }}
                    className="px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer border border-rose-200"
                  >
                    ↺ 仮配置に戻す
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailModalItem(null)}
                className="px-5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-all cursor-pointer shadow-xs"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 同期ステータス・設定詳細モーダル */}
      {showSyncInfoModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150 border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className={`w-9 h-9 rounded-2xl flex items-center justify-center font-bold text-white shadow-xs ${
                  syncDestination === 'server' ? 'bg-emerald-600' : 'bg-amber-500'
                }`}>
                  {syncDestination === 'server' ? <Server className="w-5 h-5" /> : <HardDrive className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    下書きの保存・同期ステータス
                  </h3>
                  <p className="text-xs text-slate-500">
                    点検スケジューラーの自動保存先と同期状況
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSyncInfoModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* 現在の保存状態カード */}
            <div className={`p-4 rounded-2xl border ${
              syncDestination === 'server'
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}>
              <div className="flex items-center gap-2 font-bold text-sm">
                <span>現在の保存先:</span>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-black ${
                  syncDestination === 'server'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-amber-500 text-white shadow-xs'
                }`}>
                  {syncDestination === 'server' ? '🟢 サーバー同期中（正常）' : '🟠 ブラウザ内ローカル保存（サーバー未接続）'}
                </span>
              </div>
              <p className="text-xs mt-2 leading-relaxed">
                {syncDestination === 'server' ? (
                  '自社サーバー（NAS/SQL）とリアルタイムに同期されています。他の管理者のPCや別ブラウザ、シークレットタブでも即座に同じ下書き作業を再開・共有できます。'
                ) : (
                  '自社サーバーのAPI（/api/inspection/drafts）が応答していないため、現在の作業内容は【このブラウザ内（localStorage）】にのみ保存されています。ブラウザを閉じてもこのPCの同じブラウザであれば復元されますが、別PCやシークレットタブには共有されません。'
                )}
              </p>
            </div>

            {/* 詳細プロパティ一覧 */}
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2.5 text-xs text-slate-700">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">点検対象年月:</span>
                <span className="font-bold text-slate-900">{targetYearMonth}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">作業中案件数:</span>
                <span className="font-bold text-slate-900">
                  全 {items.length} 件（配置済: {placedItems.length}件 / 未配置: {pendingItems.length}件 / 繰越: {carriedOverItems.length}件）
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">最終保存時刻:</span>
                <span className="font-bold text-slate-900">{lastSavedTime || '未保存'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">最終操作ユーザー:</span>
                <span className="font-bold text-slate-900">{currentUser.name}</span>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                <span className="text-slate-500">APIエンドポイント:</span>
                <span className="font-mono text-[11px] text-slate-600 truncate max-w-[220px]">
                  {API_BASE_URL}/inspection/drafts
                </span>
              </div>
            </div>

            {/* ローカル保存データのクリアセクション */}
            <div className="bg-rose-50/80 border border-rose-200 rounded-2xl p-4 space-y-2 text-xs">
              <div className="font-bold text-rose-900 flex items-center gap-1.5">
                <Trash2 className="w-4 h-4 text-rose-600" />
                <span>ブラウザ内（ローカル）キャッシュの消去</span>
              </div>
              <p className="text-rose-700 text-[11px] leading-relaxed">
                サーバーのデータとブラウザ内の保存内容に不整合が生じた場合や、このPC上のローカルキャッシュを消去してサーバーのデータでやり直したい場合に実行してください。
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowSyncInfoModal(false);
                    handleClearLocalData(false);
                  }}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl transition-all shadow-xs cursor-pointer text-xs"
                >
                  【{targetYearMonth}】のローカルキャッシュを削除
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowSyncInfoModal(false);
                    handleClearLocalData(true);
                  }}
                  className="px-3 py-1.5 bg-rose-100 hover:bg-rose-200 text-rose-900 font-bold rounded-xl transition-all cursor-pointer text-xs border border-rose-300"
                >
                  全年月・拠点のローカル保存を完全クリア
                </button>
              </div>
            </div>

            {/* ローカル保存時の解決手順案内 */}
            {syncDestination === 'local_only' && (
              <div className="bg-slate-900 text-slate-100 p-4 rounded-2xl text-xs space-y-2">
                <div className="font-bold text-amber-400 flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  <span>サーバー同期を有効にする手順</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-300">
                  <li>メニューから <strong>「管理者パネル」</strong> ＞ <strong>「システム設定」</strong> を開く</li>
                  <li><strong>「server.js 推奨コード」</strong> タブで最新コードをコピー</li>
                  <li>サーバー（NAS / Windows Server）の <code>server.js</code> に貼り付けて Node.js を再起動</li>
                  <li>下の <strong>「サーバーへ再同期」</strong> ボタンを押す</li>
                </ol>
              </div>
            )}

            {/* アクションボタン */}
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowSyncInfoModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                閉じる
              </button>
              <button
                type="button"
                disabled={isSyncing || items.length === 0}
                onClick={async () => {
                  await loadDraftAndCarryOver(targetYearMonth, selectedOfficeFilter, true);
                }}
                className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition-all cursor-pointer shadow-md shadow-indigo-200 flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>今すぐサーバーへ再同期</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 備考・各種ステータス設定モーダル (付箋クリックで開く) */}
      {metaModalItem && metaDraft && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMetaModalItem(null);
            }
          }}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-[60] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150 border border-slate-200">
            {/* モーダルヘッダー */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold shadow-xs">
                  <StickyNote className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <span>現場備考・ステータス設定</span>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md">
                      {metaModalItem.jobNo}
                    </span>
                  </h3>
                  <p className="text-xs font-bold text-slate-600 truncate max-w-sm mt-0.5">
                    {metaModalItem.siteName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMetaModalItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* 設定フォーム */}
            <div className="space-y-4 text-xs max-h-[60vh] overflow-y-auto pr-1">
              {/* 1. 備考欄 (付箋に表示されるテキスト) */}
              <div>
                <label className="block font-bold text-slate-800 mb-1 flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5 text-amber-600" />
                  備考（カード右下の付箋に表示）
                </label>
                <textarea
                  rows={2}
                  value={metaDraft.remarks || ''}
                  onChange={(e) => setMetaDraft({ ...metaDraft, remarks: e.target.value })}
                  placeholder="備考を入力（例: 鍵預かり、管理人室へ、午前希望など）"
                  className="w-full px-3 py-2 bg-amber-50/40 border border-amber-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 font-medium"
                />
              </div>

              {/* 1.5 時間帯区分（未定 / AM / PM / 時間指定） */}
              {(() => {
                const isSlotLocked = metaModalItem.status === 'registered' && isItemReportLocked(metaModalItem);
                const currentSlot = metaDraft.timeSlotType || 'custom';
                return (
                  <div className="bg-slate-50 px-3.5 py-2.5 rounded-2xl border border-slate-200/80 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-indigo-600" />
                        時間帯区分
                      </span>
                      <div className="flex items-center gap-1">
                        {[
                          { id: 'custom', label: '時間指定', activeCls: 'bg-indigo-600 text-white' },
                          { id: 'undecided', label: '未定', activeCls: 'bg-slate-700 text-white' },
                          { id: 'am', label: 'AM', activeCls: 'bg-sky-600 text-white' },
                          { id: 'pm', label: 'PM', activeCls: 'bg-amber-600 text-white' },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isSlotLocked}
                            onClick={() => setMetaDraft({ ...metaDraft, timeSlotType: opt.id as InspectionTimeSlotType })}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                              isSlotLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                            } ${
                              currentSlot === opt.id
                                ? `${opt.activeCls} shadow-xs`
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 flex items-center justify-between">
                      <span>カレンダー登録時: 未定・AM＝9:00〜10:00 / PM＝13:00〜14:00</span>
                      {isSlotLocked && <span className="text-slate-600 font-bold">報告書受領済のため変更不可</span>}
                    </div>
                  </div>
                );
              })()}

              {/* 2. ステータスボタン系 (クリックで状態が変わる系) */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-3">
                <div className="font-bold text-slate-700 text-[11px] uppercase tracking-wider">
                  連絡・通知ステータス（右上ボタン表示）
                </div>

                {/* Faxステータス */}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Printer className="w-3.5 h-3.5 text-slate-500" />
                    Faxステータス
                  </span>
                  <div className="flex items-center gap-1">
                    {[
                      { id: 'none', label: 'なし', bg: 'bg-slate-100 text-slate-600' },
                      { id: 'required', label: '必要', bg: 'bg-rose-600 text-white' },
                      { id: 'sent', label: '送付済', bg: 'bg-amber-400 text-slate-900 font-bold' },
                      { id: 'confirmed', label: '確定済', bg: 'bg-emerald-600 text-white' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMetaDraft({ ...metaDraft, faxStatus: opt.id as any })}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          metaDraft.faxStatus === opt.id
                            ? `${opt.bg} ring-2 ring-indigo-500 shadow-xs`
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mailステータス */}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-500" />
                    Mailステータス
                  </span>
                  <div className="flex items-center gap-1">
                    {[
                      { id: 'none', label: 'なし', bg: 'bg-slate-100 text-slate-600' },
                      { id: 'required', label: '必要', bg: 'bg-rose-600 text-white' },
                      { id: 'sent', label: '送付済', bg: 'bg-amber-400 text-slate-900 font-bold' },
                      { id: 'confirmed', label: '確定済', bg: 'bg-emerald-600 text-white' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMetaDraft({ ...metaDraft, mailStatus: opt.id as any })}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          metaDraft.mailStatus === opt.id
                            ? `${opt.bg} ring-2 ring-indigo-500 shadow-xs`
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Telステータス */}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-500" />
                    Telステータス
                  </span>
                  <div className="flex items-center gap-1">
                    {[
                      { id: 'none', label: 'なし', bg: 'bg-slate-100 text-slate-600' },
                      { id: 'required', label: '必要', bg: 'bg-rose-600 text-white' },
                      { id: 'confirmed', label: '確認済', bg: 'bg-emerald-600 text-white' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMetaDraft({ ...metaDraft, telStatus: opt.id as any })}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          metaDraft.telStatus === opt.id
                            ? `${opt.bg} ring-2 ring-indigo-500 shadow-xs`
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3. 書類・手配バッジ系 (貼紙、作業届、WEB入力) */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-3">
                <div className="font-bold text-slate-700 text-[11px] uppercase tracking-wider">
                  書類・手配区分（右上ボタン表示・「済」切替可能）
                </div>

                {/* 貼紙 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                      <Send className="w-3.5 h-3.5 text-slate-500" />
                      貼紙手配
                    </span>
                    <div className="flex items-center gap-1 flex-wrap justify-end">
                      {[
                        { id: 'none', label: 'なし' },
                        { id: 'direct', label: '直接' },
                        { id: 'mail', label: 'Mail' },
                        { id: 'fax', label: 'Fax' },
                        { id: 'postal', label: '郵送' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMetaDraft({ ...metaDraft, posterType: opt.id as any })}
                          className={`px-2 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            metaDraft.posterType === opt.id
                              ? 'bg-sky-600 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {metaDraft.posterType !== 'none' && (
                    <div className="flex items-center justify-end gap-2 pr-1">
                      <span className="text-[11px] text-slate-500 font-bold">実行状態:</span>
                      <button
                        type="button"
                        onClick={() => setMetaDraft({ ...metaDraft, posterDone: !metaDraft.posterDone })}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-black cursor-pointer transition-all ${
                          metaDraft.posterDone
                            ? 'bg-emerald-700 text-white ring-1 ring-emerald-800'
                            : 'bg-rose-600 text-white ring-1 ring-rose-700'
                        }`}
                      >
                        {metaDraft.posterDone ? '✓ 済（完了）' : '未済（要対応）'}
                      </button>
                    </div>
                  )}
                </div>

                {/* 作業届 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                      <FileCheck2 className="w-3.5 h-3.5 text-slate-500" />
                      作業届
                    </span>
                    <div className="flex items-center gap-1">
                      {[
                        { id: 'none', label: 'なし' },
                        { id: 'mail', label: 'Mail' },
                        { id: 'fax', label: 'Fax' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMetaDraft({ ...metaDraft, workNoticeType: opt.id as any })}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            metaDraft.workNoticeType === opt.id
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {metaDraft.workNoticeType !== 'none' && (
                    <div className="flex items-center justify-end gap-2 pr-1">
                      <span className="text-[11px] text-slate-500 font-bold">実行状態:</span>
                      <button
                        type="button"
                        onClick={() => setMetaDraft({ ...metaDraft, workNoticeDone: !metaDraft.workNoticeDone })}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-black cursor-pointer transition-all ${
                          metaDraft.workNoticeDone
                            ? 'bg-emerald-700 text-white ring-1 ring-emerald-800'
                            : 'bg-rose-600 text-white ring-1 ring-rose-700'
                        }`}
                      >
                        {metaDraft.workNoticeDone ? '✓ 済（完了）' : '未済（要対応）'}
                      </button>
                    </div>
                  )}
                </div>

                {/* WEB入力 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-slate-500" />
                      WEB入力
                    </span>
                    <div className="flex items-center gap-1">
                      {[
                        { id: 'none', label: 'なし' },
                        { id: 'required', label: '必要' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMetaDraft({ ...metaDraft, webEntryType: opt.id as any })}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            metaDraft.webEntryType === opt.id
                              ? 'bg-purple-600 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {metaDraft.webEntryType !== 'none' && (
                    <div className="flex items-center justify-end gap-2 pr-1">
                      <span className="text-[11px] text-slate-500 font-bold">実行状態:</span>
                      <button
                        type="button"
                        onClick={() => setMetaDraft({ ...metaDraft, webEntryDone: !metaDraft.webEntryDone })}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-black cursor-pointer transition-all ${
                          metaDraft.webEntryDone
                            ? 'bg-emerald-700 text-white ring-1 ring-emerald-800'
                            : 'bg-rose-600 text-white ring-1 ring-rose-700'
                        }`}
                      >
                        {metaDraft.webEntryDone ? '✓ 済（完了）' : '未済（要対応）'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* モーダルフッター */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setMetaModalItem(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleSaveMetaModal}
                className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition-all cursor-pointer shadow-md shadow-indigo-200 flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>設定を保存</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          他月の点検データから一括コピーモーダル
          ========================================== */}
      {showCopyMonthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-5 border border-slate-200 max-h-[90vh] overflow-y-auto">
            {/* モーダルヘッダー */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold shrink-0">
                  <Copy className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    他月の点検データから一括コピー
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    過去月の点検予定・現場マスター（時間・書類手配区分）を引き継ぎ、{targetYearMonth} へ取り込みます
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCopyMonthModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* 1. コピー元年月の指定 */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">
                ① コピー元（過去・他月）の年月を選択
              </label>
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center bg-slate-100 p-1.5 rounded-xl border border-slate-200">
                  <CalendarDays className="w-4 h-4 text-indigo-600 ml-1.5 mr-1" />
                  <input
                    type="month"
                    value={copySourceMonth}
                    onChange={(e) => setCopySourceMonth(e.target.value)}
                    className="font-bold text-slate-800 bg-transparent border-none focus:outline-none cursor-pointer text-sm"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCopySourceMonth(getPrevMonth(targetYearMonth))}
                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg text-xs font-bold text-slate-600 transition-colors border border-slate-200"
                  >
                    前月 ({getPrevMonth(targetYearMonth)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCopySourceMonth('2026-07')}
                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg text-xs font-bold text-slate-600 transition-colors border border-slate-200"
                  >
                    2026-07 (デモ実績)
                  </button>
                </div>
              </div>

              {/* コピー元データ件数プレビュー */}
              <div className="pt-1">
                {copySourceLoading ? (
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center gap-2 text-xs text-slate-500 font-medium">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                    <span>{copySourceMonth} の点検データを検索中...</span>
                  </div>
                ) : copySourceItems.length > 0 ? (
                  <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 flex items-center justify-between text-xs text-emerald-900 font-bold">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{copySourceMonth} の点検データ: 合計 {copySourceItems.length} 件</span>
                    </div>
                    <div className="text-[11px] text-emerald-700 font-normal">
                      (仮配置済: {copySourceItems.filter((i) => i.status === 'placed').length}件 / 未配置: {copySourceItems.filter((i) => i.status === 'pending').length}件)
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 flex items-center gap-2 text-xs text-amber-900 font-bold">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{copySourceMonth} には保存済み点検データがありません。別の月を選択してください。</span>
                  </div>
                )}
              </div>
            </div>

            {/* 2. コピー後の配置方式 */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">
                ② コピー時の配置方法
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setCopyMode('unassigned')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    copyMode === 'unassigned'
                      ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                    <span>すべて未配置リストへ</span>
                    {copyMode === 'unassigned' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    全件を左側の「未配置リスト」に格納。今月の日程に合わせてD&Dで順次配置します。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCopyMode('same_day')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    copyMode === 'same_day'
                      ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                    <span>同日付けで仮配置</span>
                    {copyMode === 'same_day' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    元データで15日配置のものは当月15日へ自動仮配置（未配置のものは未配置のまま）。
                  </p>
                </button>
              </div>
            </div>

            {/* 3. 取り込み先（当月データ）の扱い */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">
                ③ 既存の {targetYearMonth} データとの統合方法
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setCopyStrategy('replace')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    copyStrategy === 'replace'
                      ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                    <span>当月データを上書き（クリア）</span>
                    {copyStrategy === 'replace' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    現在の {targetYearMonth} の下書きをリセットし、コピーしたデータで新規開始します（推奨）。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCopyStrategy('append')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    copyStrategy === 'append'
                      ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                    <span>現在のデータに追加</span>
                    {copyStrategy === 'append' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    既存の作業中データはそのまま残し、末尾にコピーした点検カードを追加します。
                  </p>
                </button>
              </div>
            </div>

            {/* 4. マスター引き継ぎルールの説明 */}
            <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-1.5 text-xs text-slate-600">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                <span>コピー時のマスター引き継ぎ・初期化ルール</span>
              </div>
              <ul className="list-disc list-inside space-y-1 pl-1 text-[11px] text-slate-600 leading-relaxed">
                <li>
                  <span className="font-bold text-slate-800">時間枠の引き継ぎ:</span> 初期値（09:00〜10:00）から変更された現場は、マスター記録のカスタム時間を引き継ぎます。デフォルトのままのデータは初期値で配置されます。
                </li>
                <li>
                  <span className="font-bold text-slate-800">書類・手配（貼紙・作業届・WEB入力・備考）:</span> 区分や種別はそのまま引き継がれますが、<span className="font-bold text-rose-700">「済フラグ」は全て未済（赤）にリセット</span>されます。
                </li>
                <li>
                  <span className="font-bold text-slate-800">Fax / Mail / Tel:</span> 過去に設定があった現場は「要対応（赤）」として引き継がれます。
                </li>
              </ul>
            </div>

            {/* モーダルフッター */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCopyMonthModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={copySourceItems.length === 0 || copySourceLoading}
                onClick={handleExecuteCopyMonth}
                className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl transition-all cursor-pointer shadow-md shadow-indigo-200 flex items-center gap-2"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {copySourceItems.length > 0
                    ? `${copySourceItems.length}件を ${targetYearMonth} へコピー`
                    : 'コピーを実行'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          Excel取込時の確認・不一致・上書き/作業No差し替え選択モーダル
          ========================================== */}
      {pendingExcelImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            {/* ヘッダー */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5 shrink-0">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center font-bold shrink-0 ${
                  pendingExcelImport.isMismatch || (pendingExcelImport.diagnostics?.fallbackJobNoCount || 0) > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-indigo-100 text-indigo-700'
                }`}>
                  {pendingExcelImport.isMismatch || (pendingExcelImport.diagnostics?.fallbackJobNoCount || 0) > 0 ? (
                    <AlertTriangle className="w-5 h-5 text-amber-600" />
                  ) : (
                    <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {pendingExcelImport.isMismatch ? '点検年月の確認・取り込み設定' : 'エクセル取り込みの確認'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    ファイル: <span className="font-semibold text-slate-700">{pendingExcelImport.fileName}</span>（{pendingExcelImport.items.length}件）
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingExcelImport(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* スクロール可能な本文 */}
            <div className="overflow-y-auto py-4 space-y-4 pr-1">
              {/* 読み取り診断・作業Noプレビュー */}
              {pendingExcelImport.diagnostics && (
                <div
                  className={`rounded-2xl p-3.5 border text-xs ${
                    pendingExcelImport.diagnostics.jobNoColIndex === -1 || pendingExcelImport.diagnostics.fallbackJobNoCount > 0
                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold flex items-center gap-1.5">
                      {pendingExcelImport.diagnostics.jobNoColIndex === -1 || pendingExcelImport.diagnostics.fallbackJobNoCount > 0 ? (
                        <>
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>
                            作業Noの仮採番（W-xxxx）が {pendingExcelImport.diagnostics.fallbackJobNoCount} 件発生しています
                          </span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            作業Noを正常に読み取りました（{pendingExcelImport.diagnostics.headerRowNumber}行目・列「{pendingExcelImport.diagnostics.jobNoHeaderLabel}」）
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {pendingExcelImport.diagnostics.sampleJobNos.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold opacity-75">先頭読取サンプル:</span>
                      {pendingExcelImport.diagnostics.sampleJobNos.map((no, idx) => (
                        <span
                          key={`${no}-${idx}`}
                          className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-bold border ${
                            isDummyJobNo(no)
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-white text-slate-800 border-slate-200'
                          }`}
                        >
                          {no}
                        </span>
                      ))}
                    </div>
                  )}

                  {(pendingExcelImport.diagnostics.jobNoColIndex === -1 || pendingExcelImport.diagnostics.fallbackJobNoCount > 0) && (
                    <div className="mt-2 text-[11px] leading-relaxed text-rose-800">
                      {pendingExcelImport.diagnostics.jobNoColIndex === -1
                        ? `ヘッダー行（${pendingExcelImport.diagnostics.headerRowNumber}行目）から「作業No」列を検出できませんでした。`
                        : '作業No列が空欄または未キャッシュ数式になっている行があります。'}
                      {pendingExcelImport.diagnostics.detectedHeaders.length > 0 && (
                        <div className="mt-1 text-[10px] text-rose-700 break-all">
                          検出ヘッダー: {pendingExcelImport.diagnostics.detectedHeaders.join(' / ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 不一致アラートバナー */}
              {pendingExcelImport.isMismatch && (
                <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 flex items-start gap-3 text-xs text-amber-900">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      選択中の年月とエクセルの年月が一致していません
                    </div>
                    <div className="text-[11px] leading-relaxed text-amber-800">
                      現在画面で選択中: <span className="font-bold bg-amber-200/70 px-1 py-0.5 rounded">{targetYearMonth}</span>
                      {' / '}
                      エクセル内記載の年月: <span className="font-bold bg-amber-200/70 px-1 py-0.5 rounded">{pendingExcelImport.fileYearMonth}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* 1. 取り込み先年月の選択（不一致時） */}
              {pendingExcelImport.isMismatch && (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-700 block">
                    ① どちらの年月に取り込みますか？
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setExcelImportTargetMonthChoice('excel_month')}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                        excelImportTargetMonthChoice === 'excel_month'
                          ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                        <span>エクセルの年月 ({pendingExcelImport.fileYearMonth})</span>
                        {excelImportTargetMonthChoice === 'excel_month' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {pendingExcelImport.fileYearMonth} へ切り替えて取り込みます（推奨）
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExcelImportTargetMonthChoice('current_selected')}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                        excelImportTargetMonthChoice === 'current_selected'
                          ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                        <span>現在選択中 ({targetYearMonth})</span>
                        {excelImportTargetMonthChoice === 'current_selected' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        エクセルの月に関わらず、{targetYearMonth} のデータとして取り込みます
                      </p>
                    </button>
                  </div>
                </div>
              )}

              {/* 2. 既存データとの統合方法（作業No差し替え / 全置換 / 追加） */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 block">
                    {pendingExcelImport.isMismatch ? '②' : '①'} 既存の点検データとの統合方法
                  </label>
                  {isLoadingTargetExisting && (
                    <span className="text-[11px] text-slate-500 flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      対象月の既存データを確認中...
                    </span>
                  )}
                </div>

                {/* 作業No差し替えモード（対象月に既存データがある場合） */}
                {targetMonthExistingItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setExcelImportStrategyChoice('replace_job_no')}
                    className={`w-full p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      excelImportStrategyChoice === 'replace_job_no'
                        ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-400/30'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <RefreshCw className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="font-bold text-xs text-slate-900">
                          既存配置を保持して作業Noを差し替え（照合更新）
                        </span>
                        {targetMonthExistingItems.some((it) => isDummyJobNo(it.jobNo)) && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold whitespace-nowrap">
                            推奨・仮採番(W-xxxx)検出
                          </span>
                        )}
                      </div>
                      {excelImportStrategyChoice === 'replace_job_no' && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1.5 leading-snug">
                      仮配置の日時・担当者・貼紙/FAX/備考・確定状態はすべてそのまま残し、現場コード・契約No・作業区分・台数・現場名で照合して「作業No」だけを正しい番号へ一括差し替えします（確定済カレンダーのメモ内【作業No】も自動同期）。
                    </p>
                  </button>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setExcelImportStrategyChoice('replace')}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      excelImportStrategyChoice === 'replace'
                        ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                      <span>既存データを上書き（全置換）</span>
                      {excelImportStrategyChoice === 'replace' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                      既存の下書きをクリアし、エクセルの{pendingExcelImport.items.length}件で新規開始します。
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExcelImportStrategyChoice('append')}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      excelImportStrategyChoice === 'append'
                        ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-400/30'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-xs text-slate-900 flex items-center justify-between">
                      <span>現在のデータに追加（マージ）</span>
                      {excelImportStrategyChoice === 'append' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                      既存の作業中データをそのまま残し、末尾にエクセルの{pendingExcelImport.items.length}件を追加します。
                    </p>
                  </button>
                </div>
              </div>

              {/* 作業No差し替えプレビューパネル */}
              {excelImportStrategyChoice === 'replace_job_no' && jobNoReplacementPlan && (
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <div className="text-[10px] font-bold text-slate-500">差し替え対象</div>
                      <div className="text-base font-extrabold text-emerald-700">{jobNoReplacementPlan.replacedCount}件</div>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-slate-200">
                      <div className="text-[10px] font-bold text-slate-500">変更なし(一致済)</div>
                      <div className="text-base font-extrabold text-slate-700">{jobNoReplacementPlan.unchangedMatchedCount}件</div>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-slate-200">
                      <div className="text-[10px] font-bold text-slate-500">未一致(既存保持)</div>
                      <div className={`text-base font-extrabold ${jobNoReplacementPlan.unmatchedExisting.length > 0 ? 'text-amber-600' : 'text-slate-500'}`}>
                        {jobNoReplacementPlan.unmatchedExisting.length}件
                      </div>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-slate-200">
                      <div className="text-[10px] font-bold text-slate-500">確定カレンダー同期</div>
                      <div className="text-base font-extrabold text-indigo-700">{jobNoReplacementPlan.calendarEventUpdates.length}件</div>
                    </div>
                  </div>

                  {jobNoReplacementPlan.replacedCount > 0 ? (
                    <div className="bg-white rounded-xl border border-emerald-200 overflow-hidden">
                      <div className="px-3 py-1.5 bg-emerald-100/70 text-[11px] font-bold text-emerald-900 flex items-center justify-between">
                        <span>差し替えプレビュー（先頭8件）</span>
                        <span className="font-normal text-emerald-800">日時・担当者・備考は変更されません</span>
                      </div>
                      <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 text-[11px]">
                        {jobNoReplacementPlan.matches
                          .filter((m) => m.changed)
                          .slice(0, 8)
                          .map((m) => (
                            <div key={m.existingItemId} className="px-3 py-1.5 flex items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-slate-800 truncate">{m.siteName}</div>
                                <div className="text-[10px] text-slate-500">
                                  {m.assignedDate ? `${m.assignedDate} ` : '未配置 '}
                                  {m.status === 'registered' ? '(確定済)' : m.status === 'placed' ? '(仮配置中)' : '(未配置)'}
                                  {m.quantity ? ` / ${m.quantity}台` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 font-mono">
                                <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 line-through">
                                  {m.oldJobNo}
                                </span>
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold">
                                  {m.newJobNo}
                                </span>
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2">
                      <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        差し替えが必要な行はありません（すべて一致済みか、Excel側で有効な作業Noを読み取れていません）。
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ボタン */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 shrink-0">
              <button
                type="button"
                onClick={() => setPendingExcelImport(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleConfirmExcelImport}
                disabled={
                  excelImportStrategyChoice === 'replace_job_no' &&
                  (!jobNoReplacementPlan || jobNoReplacementPlan.replacedCount === 0)
                }
                className={`px-5 py-2 text-xs font-bold text-white rounded-xl transition-all cursor-pointer shadow-md flex items-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed ${
                  excelImportStrategyChoice === 'replace_job_no'
                    ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200'
                    : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200'
                }`}
              >
                <Check className="w-4 h-4" />
                <span>
                  {excelImportStrategyChoice === 'replace_job_no'
                    ? `${excelImportTargetMonthChoice === 'excel_month' ? pendingExcelImport.fileYearMonth : targetYearMonth} の作業Noを差し替え実行（${jobNoReplacementPlan?.replacedCount || 0}件）`
                    : excelImportTargetMonthChoice === 'excel_month'
                    ? `${pendingExcelImport.fileYearMonth} へ取り込み実行`
                    : `${targetYearMonth} へ取り込み実行`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          CRM点検報告書PDF 取込確認・プレビューモーダル
          ========================================== */}
      {pendingCrmPdfImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl space-y-4 border border-slate-200 max-h-[90vh] flex flex-col">
            {/* ヘッダー */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-100 text-teal-700 flex items-center justify-center font-bold shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    CRM点検報告書PDF 取り込み確認（物件No・設置場所・型式）
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    ファイル: <span className="font-semibold text-slate-700">{pendingCrmPdfImport.fileNames.join(', ')}</span>
                    {' '}（全{pendingCrmPdfImport.totalPages}ページ → {pendingCrmPdfImport.items.length}現場・計{pendingCrmPdfImport.totalDoors}台を抽出）
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSavingCrmPdf && setPendingCrmPdfImport(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* サマリー指標 */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs shrink-0">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <div className="text-[11px] text-slate-500 font-semibold">抽出現場数</div>
                <div className="text-base font-black text-slate-900 font-mono mt-0.5">
                  {pendingCrmPdfImport.items.length} <span className="text-xs font-bold text-slate-500">件</span>
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <div className="text-[11px] text-slate-500 font-semibold">抽出扉台数</div>
                <div className="text-base font-black text-teal-800 font-mono mt-0.5">
                  {pendingCrmPdfImport.totalDoors} <span className="text-xs font-bold text-slate-500">台</span>
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <div className="text-[11px] text-slate-500 font-semibold">検出対象年月</div>
                <div className="text-sm font-black text-indigo-800 font-mono mt-1 truncate">
                  {pendingCrmPdfImport.detectedYearMonths.length > 0
                    ? pendingCrmPdfImport.detectedYearMonths
                        .map((ym) => (ym.length === 6 ? `${ym.slice(0, 4)}/${ym.slice(4)}` : ym))
                        .join(', ')
                    : '未記載'}
                </div>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                <div className="text-[11px] text-emerald-700 font-semibold">当月予定との一致</div>
                <div className="text-base font-black text-emerald-800 font-mono mt-0.5">
                  {pendingCrmPdfImport.items.filter((c) => schedulerJobNoSet.has(normalizeJobNo(c.jobNo))).length}
                  <span className="text-xs font-bold text-emerald-700"> / {pendingCrmPdfImport.items.length}件</span>
                </div>
              </div>
            </div>

            {pendingCrmPdfImport.skippedPages.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3.5 py-2 text-xs shrink-0">
                作業Noを検出できなかったページ（{pendingCrmPdfImport.skippedPages.length}ページ）はスキップされました。
              </div>
            )}

            {/* 抽出データ一覧テーブル */}
            <div className="flex-1 min-h-0 overflow-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3 whitespace-nowrap">作業No</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">お客様名</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-center">台数</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">物件No / 設置場所 / 型式</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-center">予定管理</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {pendingCrmPdfImport.items.map((crm) => {
                    const isMatched = schedulerJobNoSet.has(normalizeJobNo(crm.jobNo));
                    return (
                      <tr key={crm.jobNo} className="hover:bg-slate-50/70 align-top">
                        <td className="py-2.5 px-3 font-mono font-bold text-indigo-700 whitespace-nowrap">
                          {crm.jobNo}
                          {crm.contractType && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-sans">
                              {crm.contractType}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 min-w-[160px]">
                          <div className="font-bold text-slate-900">{crm.customerName}</div>
                          {crm.address && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{crm.address}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700 whitespace-nowrap">
                          {crm.totalDoorsCount}台
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="space-y-1">
                            {crm.doors.map((d, dIdx) => (
                              <div
                                key={d.doorIndex || dIdx}
                                className="flex flex-wrap items-center gap-1.5 text-[11px] bg-slate-50 px-2 py-1 rounded-lg border border-slate-200/80"
                              >
                                <span className="font-mono font-bold text-slate-900">
                                  {d.doorNumber || '―'}
                                </span>
                                <span className="text-slate-300">/</span>
                                <span className="font-semibold text-slate-800">
                                  {d.location || '―'}
                                </span>
                                <span className="text-slate-300">/</span>
                                <span className="font-mono font-bold text-indigo-700">
                                  {d.model || '―'}
                                </span>
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {isMatched ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                              <Check className="w-3 h-3" />
                              一致
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-semibold">
                              予定未一致
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* フッターボタン */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 shrink-0">
              <p className="text-[11px] text-slate-500">
                ※ 既存のCRMデータは保持され、同じ作業No（ゼロ埋め吸収）のみ最新内容で上書き更新されます。
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSavingCrmPdf}
                  onClick={() => setPendingCrmPdfImport(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isSavingCrmPdf}
                  onClick={handleConfirmCrmPdfImport}
                  className="px-5 py-2 text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white rounded-xl transition-all cursor-pointer shadow-md shadow-teal-200 flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
                >
                  {isSavingCrmPdf ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>{pendingCrmPdfImport.items.length}件を取り込んで保存</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 確定済カレンダー予定 一括修復プレビューモーダル */}
      {isRepairModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => !isRepairingCalendar && setIsRepairModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-rose-50 border-b border-rose-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-rose-950 text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  <span>確定済カレンダー予定の一括修復（{targetYearMonth}）</span>
                </h3>
                <p className="text-[11px] text-rose-800 mt-0.5">
                  点検予定管理に保持されている担当メンバー・作業No・現場情報をもとに、カレンダー上の迷子予定・未反映予定を復元します（既存予定は重複作成せず元の予定を上書き修復します）。
                </p>
              </div>
              <button
                type="button"
                disabled={isRepairingCalendar}
                onClick={() => setIsRepairModalOpen(false)}
                className="p-1.5 text-rose-400 hover:text-rose-700 rounded-lg cursor-pointer disabled:opacity-40"
              >
                ✕
              </button>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs shrink-0">
              <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-700">
                修復対象: {calendarRepairCandidates.length}件
              </span>
              {repairSummaryCounts.missingAttendees > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-bold">
                  参加メンバー欠損: {repairSummaryCounts.missingAttendees}件
                </span>
              )}
              {repairSummaryCounts.missingMemo > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-bold">
                  メモ/作業No欠損: {repairSummaryCounts.missingMemo}件
                </span>
              )}
              {repairSummaryCounts.missingEvent > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-800 font-bold">
                  カレンダー未存在（再登録）: {repairSummaryCounts.missingEvent}件
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                    <th className="py-2 px-2.5 whitespace-nowrap">点検日</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">状態</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">作業No</th>
                    <th className="py-2 px-2.5">現場名</th>
                    <th className="py-2 px-2.5">復元する参加メンバー</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {calendarRepairCandidates.map((c) => (
                    <tr key={c.item.id} className="hover:bg-slate-50">
                      <td className="py-2 px-2.5 whitespace-nowrap font-mono text-slate-700">
                        {(c.item.assignedDate || '').split('T')[0]}
                      </td>
                      <td className="py-2 px-2.5 whitespace-nowrap">
                        {c.reason === 'missing_attendees' ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800">
                            メンバー欠損
                          </span>
                        ) : c.reason === 'missing_memo' ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800">
                            メモ欠損
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-100 text-indigo-800">
                            未存在（再作成）
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 whitespace-nowrap font-mono text-slate-600">
                        {c.item.jobNo || '—'}
                      </td>
                      <td className="py-2 px-2.5 font-bold text-slate-800">
                        {c.item.siteName}
                      </td>
                      <td className="py-2 px-2.5 text-slate-700">
                        <div className="flex flex-wrap items-center gap-1">
                          {c.resolvedAttendees.map((u) => (
                            <span
                              key={u.id}
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-[11px] font-medium text-slate-700 whitespace-nowrap"
                            >
                              {u.name}
                            </span>
                          ))}
                          {c.usedFallbackCurrentUser && (
                            <span className="text-[10px] text-amber-700">
                              (担当未設定のため操作ユーザー適用)
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-[11px] text-slate-500">
                {repairProgress
                  ? `修復中... ${repairProgress.done} / ${repairProgress.total} 件を保存しています`
                  : '※ 修復完了後、カレンダー画面に対象メンバーの点検予定が再表示されます。'}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isRepairingCalendar}
                  onClick={() => setIsRepairModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isRepairingCalendar || calendarRepairCandidates.length === 0}
                  onClick={handleRunCalendarRepair}
                  className="px-5 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {isRepairingCalendar ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>
                    {isRepairingCalendar && repairProgress
                      ? `修復中 (${repairProgress.done}/${repairProgress.total})`
                      : `${calendarRepairCandidates.length}件を一括修復する`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        {...confirmModal}
        onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}

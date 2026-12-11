import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, Layers, Calendar, User as UserIcon, Building, MapPin, 
  ExternalLink, MessageSquare, Send, CheckCircle2, Clock, 
  FileText, Paperclip, Trash2, Edit3, Save, RefreshCw, AlertCircle, FileSpreadsheet, Download, Eye, HardHat,
  Camera, Upload, UploadCloud, Image as ImageIcon, Loader2, Database, Search, LayoutDashboard, Plus,
  ChevronDown, ChevronRight, Lock, History
} from 'lucide-react';
import { Site, SiteMainPart, SiteSubPart, SiteComment, SiteStatus, PartStatus, SiteAttachment, ExternalSiteLookupResult } from '../../types/site';
import { User, AttachmentFile, CalendarEvent, OfficeMaster, DivisionMaster } from '../../types';
import { getAvatarUrl, handleAvatarError } from '../../utils/avatar';
import { triggerOpenUserModal } from '../../utils/userModal';
import { API_BASE_URL, appendAuthTokenToUrl } from '../../config/api';
import { FilePreviewModal } from '../FilePreviewModal';
import { ConfirmModal, ConfirmModalState } from '../ConfirmModal';
import { EventModal } from '../EventModal';
import { RecurrenceActionScope } from '../RecurrenceActionModal';
import {
  getFittingLabel,
  cleanPartName,
  expandExternalSitePayload,
  mergeInventorySyncWithSite,
  deriveInventoryPartStatus,
  normalizeExternalDate,
  groupSubPartsByFitting,
  normalizeFittingKey,
  SubPartFittingGroup,
  SITE_CODE_PATTERN,
  extractMatchingExternalSitePayload,
  getSiteLinkedEvents,
  deriveSiteStatusFromSchedules,
  getSiteCodes,
  getPrimarySiteCode,
  normalizeSiteCodeList,
  removeSiteCodeFromSite,
  buildScopedFittingKey,
  hasMultipleSourceSiteCodes,
} from '../../utils/siteUtils';
import { uploadFile, resolveFileUrl } from '../../utils/fileUpload';
import { SiteDashboardTab } from './SiteDashboardTab';
import { SiteSelfInspectionTab } from './SiteSelfInspectionTab';
import { SiteInputTab } from './SiteInputTab';
import { useSiteSelfInspection } from './useSiteSelfInspection';
import {
  ConstructionReportMasterConfig,
  SiteConstructionProgressSummary,
} from '../../types/constructionReport';
import {
  CONSTRUCTION_PROGRESS_UPDATED_EVENT,
  createDefaultConstructionMasterConfig,
  fetchConstructionReportMasterConfig,
  fetchSiteConstructionProgress,
  getStepBadgeClasses,
} from '../../utils/constructionReportApi';

interface SiteDetailModalProps {
  site: Site | null;
  sites?: Site[];
  isOpen: boolean;
  onClose: () => void;
  onUpdateSite: (updatedSite: Site) => void;
  onDeleteSite: (siteId: string) => void;
  currentUser: User;
  allUsers: User[];
  offices?: OfficeMaster[];
  divisions?: DivisionMaster[];
  events?: CalendarEvent[];
  onNavigateToCalendar?: (eventId: string, date?: string, targetUser?: User) => void;
  onAddEvent?: (eventData: Omit<CalendarEvent, 'id'>) => Promise<void> | void;
  onUpdateEvent?: (updatedEvent: CalendarEvent, scope?: RecurrenceActionScope, originalInstanceDate?: string) => Promise<void> | void;
  onDeleteEvent?: (eventId: string, scope?: RecurrenceActionScope, instanceDate?: string) => Promise<void> | void;
}

const INVENTORY_LINKED_STORAGE_KEY = 'teranago_site_inventory_linked_codes_v1';

function getStoredLinkedCodes(siteId: string): string[] {
  try {
    const raw = localStorage.getItem(INVENTORY_LINKED_STORAGE_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw);
    const val = map?.[siteId];
    if (typeof val !== 'string' || !val.trim()) return [];
    return normalizeSiteCodeList(val.split(','));
  } catch {
    return [];
  }
}

function isCodeStoredAsLinked(siteId: string, code: string): boolean {
  const target = (code || '').trim().toLowerCase();
  if (!target) return false;
  return getStoredLinkedCodes(siteId).some((c) => c.toLowerCase() === target);
}

function setStoredLinkedCodes(siteId: string, codes: string[]) {
  try {
    const raw = localStorage.getItem(INVENTORY_LINKED_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    const normalized = normalizeSiteCodeList(codes);
    if (normalized.length > 0) {
      map[siteId] = normalized.join(',');
    } else {
      delete map[siteId];
    }
    localStorage.setItem(INVENTORY_LINKED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function addStoredLinkedCode(siteId: string, siteCode: string) {
  const trimmed = (siteCode || '').trim().toUpperCase();
  if (!trimmed) return;
  const existing = getStoredLinkedCodes(siteId);
  setStoredLinkedCodes(siteId, [...existing, trimmed]);
}

/**
 * Windows UNCパス (\volume1\Teraoka-Sekkei\share\02-施工図PDF\現場A\平面図.pdf 等) や Z:\share\02-施工図PDF\現場A\平面図.pdf
 * から 02-施工図PDF 内の相対パス (例: 現場A/平面図.pdf) を自動補正するヘルパー
 */
export function normalizeDrawingPath(rawPath?: string, siteName?: string): string {
  if (!rawPath) return '';
  let cleaned = rawPath.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/');
  
  cleaned = cleaned.replace(/^(?:\\\\|\/\/)[^\/]+\/(?:Teraoka-Sekkei\/)?(?:share\/)?02-施工図PDF\/?/i, '');
  cleaned = cleaned.replace(/^(?:\\\\|\/\/)[^\/]+\/[^\/]+\/02-施工図PDF\/?/i, '');
  cleaned = cleaned.replace(/^(?:\/|\\\\)volume1\/Teraoka-Sekkei\/share\/02-施工図PDF\/?/i, '');
  cleaned = cleaned.replace(/^[a-zA-Z]:\/(?:02-施工図PDF\/)?/i, '');
  cleaned = cleaned.replace(/^\/?02-施工図PDF\//i, '');
  cleaned = cleaned.replace(/^\/+/g, '');

  return cleaned;
}

/**
 * 施工図PDFファイル登録のフォーマット・所定フォルダバリデーション
 */
export async function validateAndResolveDrawingPath(rawInput: string): Promise<{
  valid: boolean;
  resolvedPath?: string;
  error?: string;
}> {
  if (!rawInput || !rawInput.trim()) {
    return { valid: false, error: 'ファイルパスが空です。' };
  }

  const trimmed = rawInput.trim().replace(/^["']|["']$/g, '');
  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const fileName = normalizedSlashes.split('/').pop() || trimmed;

  // ① 拡張子チェック (PDF以外は即座に拒否)
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext !== 'pdf') {
    return {
      valid: false,
      error: `【登録エラー】施工図はPDF形式（.pdf）のファイルのみ登録可能です。[対象: ${fileName}]`
    };
  }

  // ② 所定のフォルダ (02-施工図PDF) チェック
  const isWinAbsolutePath = /^(?:\\\\|\/\/|[a-zA-Z]:\/)/i.test(normalizedSlashes);
  if (isWinAbsolutePath && !/02-施工図PDF/i.test(normalizedSlashes)) {
    return {
      valid: false,
      error: `【登録エラー】所定のフォルダ（02-施工図PDF）以外のファイルは登録できません。[対象: ${fileName}]`
    };
  }

  // ③ サーバーでのパス検証 API 呼び出し
  try {
    const res = await fetch(`${API_BASE_URL}/sites/drawings/validate?path=${encodeURIComponent(trimmed)}`);
    const json = await res.json();
    if (res.ok && json.success && json.valid && json.resolvedPath) {
      return {
        valid: true,
        resolvedPath: json.resolvedPath
      };
    } else {
      return {
        valid: false,
        error: json.error || `【登録エラー】所定のフォルダ（02-施工図PDF）内に指定されたファイルが見つかりません。[対象: ${fileName}]`
      };
    }
  } catch (_) {
    const norm = normalizeDrawingPath(trimmed);
    if (!norm) {
      return {
        valid: false,
        error: `【登録エラー】有効な施工図パスを指定してください。[対象: ${fileName}]`
      };
    }
    return {
      valid: true,
      resolvedPath: norm
    };
  }
}

export function getSiteDrawingList(site?: Site | null): string[] {
  if (!site) return [];
  if (Array.isArray(site.drawings) && site.drawings.length > 0) {
    return site.drawings.map(d => normalizeDrawingPath(d)).filter(Boolean);
  }
  if (site.drawingUrl) {
    const raw = site.drawingUrl.trim();
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map((d: string) => normalizeDrawingPath(d)).filter(Boolean);
      } catch (_) {}
    }
    const norm = normalizeDrawingPath(raw);
    return norm ? [norm] : [];
  }
  return [];
}

export const SiteDetailModal: React.FC<SiteDetailModalProps> = ({
  site,
  sites = [],
  isOpen,
  onClose,
  onUpdateSite,
  onDeleteSite,
  currentUser,
  allUsers,
  offices = [],
  divisions = [],
  events,
  onNavigateToCalendar,
  onAddEvent,
  onUpdateEvent,
  onDeleteEvent,
}) => {
  const [activeTab, setActiveTab] = useState<'parts' | 'timeline' | 'schedule' | 'input' | 'info' | 'export'>('info');
  const [fetchedEvents, setFetchedEvents] = useState<CalendarEvent[]>([]);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [editingScheduleEvent, setEditingScheduleEvent] = useState<CalendarEvent | null>(null);

  // 親から events が渡されていない場合は自動取得
  useEffect(() => {
    if (events && events.length > 0) return;
    let isMounted = true;
    fetch(`${API_BASE_URL}/events?all=true`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!isMounted || !data) return;
        if (Array.isArray(data)) {
          setFetchedEvents(data);
        } else if (Array.isArray(data.events)) {
          setFetchedEvents(data.events);
        }
      })
      .catch(() => {});
    return () => { isMounted = false; };
  }, [events]);

  // 編集用ローカルステート
  const [currentSite, setCurrentSite] = useState<Site | null>(site);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({ isOpen: false, title: '', message: '' });

  // 工務日報由来のEG進捗・施工ステータス（読み取り専用・自動反映）
  const [constructionConfig, setConstructionConfig] = useState<ConstructionReportMasterConfig>(() =>
    createDefaultConstructionMasterConfig()
  );
  const [constructionProgress, setConstructionProgress] =
    useState<SiteConstructionProgressSummary | null>(null);
  const [expandedEgHistoryIds, setExpandedEgHistoryIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isOpen || !currentSite?.id) return;
    let cancelled = false;
    const loadProgress = async () => {
      const cfg = await fetchConstructionReportMasterConfig();
      if (cancelled) return;
      setConstructionConfig(cfg);
      const summary = await fetchSiteConstructionProgress(currentSite.id, {
        site: currentSite,
        config: cfg,
      });
      if (!cancelled) {
        setConstructionProgress(summary);
      }
    };
    loadProgress();
    const handleUpdated = () => {
      loadProgress();
    };
    window.addEventListener(CONSTRUCTION_PROGRESS_UPDATED_EVENT, handleUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(CONSTRUCTION_PROGRESS_UPDATED_EVENT, handleUpdated);
    };
  }, [isOpen, currentSite?.id, currentSite?.mainParts?.length]);

  // 該当現場に紐づく施工スケジュール・実績を抽出
  const siteEvents = useMemo(() => {
    const allEvts = (events && events.length > 0) ? events : fetchedEvents;
    if (!currentSite) return [];
    return getSiteLinkedEvents(currentSite, allEvts);
  }, [events, fetchedEvents, currentSite]);

  // 工務日報由来の施工ステータスを最優先し、未登録時はスケジュール判定へフォールバック
  const effectiveStatus: SiteStatus = useMemo(() => {
    if (!currentSite) return 'not_started';
    const hasReportDrivenProgress =
      constructionProgress &&
      (constructionProgress.statusSource === 'manual' ||
        Object.keys(constructionProgress.egProgressMap || {}).length > 0);
    if (hasReportDrivenProgress && constructionProgress?.derivedSiteStatus) {
      return constructionProgress.derivedSiteStatus;
    }
    return deriveSiteStatusFromSchedules(currentSite, siteEvents);
  }, [currentSite, siteEvents, constructionProgress]);

  const effectiveSite: Site | null = useMemo(() => {
    if (!currentSite) return null;
    return effectiveStatus === currentSite.status
      ? currentSite
      : { ...currentSite, status: effectiveStatus };
  }, [currentSite, effectiveStatus]);

  const siteCodes = useMemo(() => getSiteCodes(currentSite), [currentSite]);
  const primarySiteCode = siteCodes[0] || '';
  const hasMultiCodes = siteCodes.length > 1;

  const lastAutoSyncedStatusKeyRef = React.useRef<string>('');
  const [isEditingInfo, setIsEditingInfo] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [drawingErrorModal, setDrawingErrorModal] = useState<string | null>(null);

  // コメント入力
  const [commentInput, setCommentInput] = useState('');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  // ファイルプレビュー用ステート
  const [previewFile, setPreviewFile] = useState<AttachmentFile | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isDragOverDrawing, setIsDragOverDrawing] = useState(false);

  // 付属部品の外部在庫DBリアルタイム取得・入出庫ステータス監視
  const [subParts, setSubParts] = useState<SiteSubPart[]>(site?.subPartsCache || []);
  const [isLoadingSubParts, setIsLoadingSubParts] = useState(false);
  const [expandedSubPartGroups, setExpandedSubPartGroups] = useState<Record<string, boolean>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncedSiteCode, setSyncedSiteCode] = useState<string | null>(null);
  const [siteCodeAutoCheck, setSiteCodeAutoCheck] = useState<{
    status: 'idle' | 'checking' | 'found' | 'not_found';
    code: string;
    matchedSiteName?: string;
    mainPartsCount?: number;
    subPartsCount?: number;
  }>({ status: 'idle', code: '' });
  const prefetchedInventoryRef = React.useRef<{
    code: string;
    canonicalCode: string;
    detailData: any;
  } | null>(null);
  const [siteNameChoiceModal, setSiteNameChoiceModal] = useState<{
    isOpen: boolean;
    targetSite: Site;
    detailData: any;
    canonicalCode: string;
    nowTimeJst: string;
    currentSiteName: string;
    inventorySiteName: string;
    mainPartsCount: number;
    subPartsCount: number;
  } | null>(null);
  const [isApplyingSiteNameChoice, setIsApplyingSiteNameChoice] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{
    type: 'success' | 'info' | 'warning';
    message: string;
    timestamp: string;
  } | null>(null);

  const subPartGroups = useMemo(
    () => groupSubPartsByFitting(subParts, currentSite?.mainParts || []),
    [subParts, currentSite?.mainParts]
  );

  const matchedSubPartGroups = useMemo(
    () => subPartGroups.filter((g) => g.matchedMainPart),
    [subPartGroups]
  );

  const unmatchedSubPartGroups = useMemo(
    () => subPartGroups.filter((g) => !g.matchedMainPart),
    [subPartGroups]
  );

  const unmatchedSubPartsTotalCount = useMemo(
    () => unmatchedSubPartGroups.reduce((sum, g) => sum + g.counts.total, 0),
    [unmatchedSubPartGroups]
  );

  // 各主要部品インデックスに紐づく付属部品グループ（複数現場コード時はコード×建具符号で厳密一致）
  const mainPartSubGroupByIdx = useMemo(() => {
    const map = new Map<number, SubPartFittingGroup>();
    const mainPartsList = currentSite?.mainParts || [];
    const scopeByCode = hasMultipleSourceSiteCodes(mainPartsList, subParts);
    const byKey = new Map(matchedSubPartGroups.map((g) => [g.key, g]));
    const assignedKeys = new Set<string>();
    mainPartsList.forEach((mp, idx) => {
      const rawFit = String(mp.fittingNo || '').trim() || getFittingLabel(mp, idx, currentSite?.egCount || mainPartsList.length);
      const key = buildScopedFittingKey(normalizeFittingKey(rawFit), mp.sourceSiteCode, scopeByCode);
      if (key && byKey.has(key) && !assignedKeys.has(key)) {
        assignedKeys.add(key);
        map.set(idx, byKey.get(key)!);
      }
    });
    return map;
  }, [currentSite?.mainParts, currentSite?.egCount, matchedSubPartGroups, subParts]);

  const allMatchedSubGroupsExpanded =
    matchedSubPartGroups.length > 0 && matchedSubPartGroups.every((g) => Boolean(expandedSubPartGroups[g.key]));

  const allUnmatchedSubGroupsExpanded =
    unmatchedSubPartGroups.length > 0 && unmatchedSubPartGroups.every((g) => Boolean(expandedSubPartGroups[g.key]));

  const toggleSubPartGroup = (groupKey: string) => {
    setExpandedSubPartGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const handleToggleAllMatchedSubPartGroups = () => {
    setExpandedSubPartGroups((prev) => {
      const next = { ...prev };
      matchedSubPartGroups.forEach((g) => {
        next[g.key] = !allMatchedSubGroupsExpanded;
      });
      return next;
    });
  };

  const handleToggleAllUnmatchedSubPartGroups = () => {
    setExpandedSubPartGroups((prev) => {
      const next = { ...prev };
      unmatchedSubPartGroups.forEach((g) => {
        next[g.key] = !allUnmatchedSubGroupsExpanded;
      });
      return next;
    });
  };

  const renderSubPartCardGrid = (items: SiteSubPart[], keyPrefix: string) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
      {items.map((sub, i) => {
        const subStatus = deriveInventoryPartStatus(sub.inStockDate, sub.outStockDate);
        const specOrCode = (sub.partSpec || sub.partCode || '').trim();
        const showSpecOrCode = Boolean(specOrCode && specOrCode !== sub.partName);
        const showCategory = Boolean(sub.partCategory && sub.partCategory.trim());
        return (
          <div
            key={sub.id || `${keyPrefix}-${i}`}
            className="bg-white p-2 rounded-lg border border-slate-200 text-xs shadow-2xs space-y-1"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="font-bold text-slate-800 leading-snug break-words min-w-0">
                {sub.partName}
              </div>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap ${
                  subStatus === 'stock_out'
                    ? 'bg-blue-100 text-blue-800'
                    : subStatus === 'stock_in'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {subStatus === 'stock_out' ? '出庫済' : subStatus === 'stock_in' ? '入庫済' : '入庫待ち'}
              </span>
            </div>
            {(showCategory || showSpecOrCode) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {showCategory && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 whitespace-nowrap">
                    {sub.partCategory}
                  </span>
                )}
                {showSpecOrCode && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-600 break-all">
                    {specOrCode}
                  </span>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] text-slate-500 pt-0.5 border-t border-slate-100">
              <span className="font-semibold text-slate-700 whitespace-nowrap">
                数量: {sub.quantity}{sub.unit}
              </span>
              <span className="text-slate-400">
                入庫: {normalizeExternalDate(sub.inStockDate) || '未定'} / 出庫: {normalizeExternalDate(sub.outStockDate) || '未定'}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );

  // 後付け現場コード連携・在庫検索ステート
  const [showInventoryLinker, setShowInventoryLinker] = useState(false);
  const [inventoryCodeInput, setInventoryCodeInput] = useState(site?.siteCode || '');
  const [inventorySearchQuery, setInventorySearchQuery] = useState('');
  const [inventorySearchResults, setInventorySearchResults] = useState<ExternalSiteLookupResult[]>([]);
  const [isSearchingInventory, setIsSearchingInventory] = useState(false);
  const [inventoryLookupError, setInventoryLookupError] = useState<string | null>(null);

  // 添付ファイル・現場写真アップロード用
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [uploadAttachmentError, setUploadAttachmentError] = useState<string | null>(null);
  const [isDragOverAttachment, setIsDragOverAttachment] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const cameraInputRef = React.useRef<HTMLInputElement | null>(null);
  const lastOpenedSiteIdRef = React.useRef<string>('');

  const [infoForm, setInfoForm] = useState<Partial<Site>>({});

  useEffect(() => {
    if (!isOpen || !site) {
      lastOpenedSiteIdRef.current = '';
      return;
    }

    // モーダル新規オープンまたは別現場への切り替え時のみ初期化＆在庫ステータス自動監視を実行
    if (lastOpenedSiteIdRef.current !== site.id) {
      const initialCodes = getSiteCodes(site);
      lastOpenedSiteIdRef.current = site.id;
      setCurrentSite(site);
      setInfoForm({ ...site, siteCode: initialCodes[0] || '', siteCodes: initialCodes });
      setIsEditingInfo(false);
      setActiveTab('info');
      setSyncNotice(null);
      setLastSyncedAt(null);
      setSyncedSiteCode(null);
      setSiteCodeAutoCheck({ status: 'idle', code: '' });
      setSiteNameChoiceModal(null);
      prefetchedInventoryRef.current = null;
      setSubParts(site.subPartsCache || []);
      setExpandedSubPartGroups({});
      setInventoryCodeInput('');
      setInventorySearchQuery('');
      setInventorySearchResults([]);
      setInventoryLookupError(null);
      setShowInventoryLinker(initialCodes.length === 0 || (site.mainParts || []).length === 0);

      if (initialCodes.length === 1) {
        const isUnlinkedOnOpen =
          (site.mainParts || []).length === 0 &&
          (site.subPartsCache || []).length === 0 &&
          !isCodeStoredAsLinked(site.id, initialCodes[0]);
        syncInventoryStatus(site, {
          silentIfNoChange: true,
          detectFirstLinkOnOpen: isUnlinkedOnOpen,
        });
      } else if (initialCodes.length > 1) {
        syncAllSiteCodes(site, { silentIfNoChange: true });
      }
    } else if (!isEditingInfo) {
      setCurrentSite(prev => {
        if (!prev || prev.id !== site.id || prev.updatedAt !== site.updatedAt) {
          return site;
        }
        return prev;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, site]);

  // 施工スケジュールの有無・乗り込み日時(JST)により有効ステータスが変化した場合、DBへ自動同期
  useEffect(() => {
    if (!isOpen || !currentSite) return;
    if (currentSite.status === 'completed' || currentSite.status === 'on_hold') return;
    if (effectiveStatus === currentSite.status) return;
    if (siteEvents.length === 0 && currentSite.status !== 'scheduled') return;

    const syncKey = `${currentSite.id}:${currentSite.status}->${effectiveStatus}:${siteEvents.length}`;
    if (lastAutoSyncedStatusKeyRef.current === syncKey) return;
    lastAutoSyncedStatusKeyRef.current = syncKey;

    const nextSite: Site = { ...currentSite, status: effectiveStatus };
    setCurrentSite(nextSite);
    if (!isEditingInfo) {
      setInfoForm((prev) => ({ ...prev, status: effectiveStatus }));
    }
    saveSiteChanges(nextSite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, currentSite?.id, currentSite?.status, effectiveStatus, siteEvents.length]);

  // 現場詳細情報の編集中に新規・未同期の現場コードが正しい形式で入力された場合、在庫DBで同じコードを自動照合
  useEffect(() => {
    if (!isOpen || !isEditingInfo || !currentSite) {
      setSiteCodeAutoCheck({ status: 'idle', code: '' });
      return;
    }

    const rawCode = (infoForm.siteCode || '').trim();
    if (!rawCode || !SITE_CODE_PATTERN.test(rawCode)) {
      setSiteCodeAutoCheck({ status: 'idle', code: '' });
      return;
    }

    const upperCode = rawCode.toUpperCase();
    // すでにこの現場コードで在庫DB同期済みであれば再照合不要
    if (syncedSiteCode && syncedSiteCode.toLowerCase() === upperCode.toLowerCase()) {
      setSiteCodeAutoCheck({ status: 'idle', code: '' });
      return;
    }

    const controller = new AbortController();
    setSiteCodeAutoCheck({ status: 'checking', code: upperCode });

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/sites/lookup/external?code=${encodeURIComponent(upperCode)}`,
          { signal: controller.signal }
        );
        if (!res.ok) {
          setSiteCodeAutoCheck({ status: 'not_found', code: upperCode });
          return;
        }
        const json = await res.json();
        const matched = extractMatchingExternalSitePayload(json, upperCode, {
          defaultConstructionDate: currentSite.constructionDate || currentSite.startDate || '',
        });

        if (matched.found && matched.expanded) {
          prefetchedInventoryRef.current = {
            code: upperCode,
            canonicalCode: matched.canonicalCode,
            detailData: matched.detailData,
          };
          setSiteCodeAutoCheck({
            status: 'found',
            code: matched.canonicalCode,
            matchedSiteName: matched.expanded.siteName || '',
            mainPartsCount: matched.expanded.mainParts.length,
            subPartsCount: matched.expanded.subParts.length,
          });
        } else {
          if (prefetchedInventoryRef.current?.code === upperCode) {
            prefetchedInventoryRef.current = null;
          }
          setSiteCodeAutoCheck({ status: 'not_found', code: upperCode });
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setSiteCodeAutoCheck({ status: 'not_found', code: upperCode });
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, isEditingInfo, infoForm.siteCode, currentSite, syncedSiteCode]);

  const handleStartEditInfo = () => {
    if (currentSite) {
      const codes = getSiteCodes(currentSite);
      setInfoForm({ ...currentSite, siteCode: codes[0] || '', siteCodes: codes });
      setSiteCodeAutoCheck({ status: 'idle', code: '' });
      setIsEditingInfo(true);
    }
  };

  const handleSaveInfo = async () => {
    if (!currentSite) return;
    const prevCodes = getSiteCodes(currentSite);
    const prevCode = prevCodes[0] || '';
    const rawNextCode = (
      infoForm.siteCode !== undefined ? infoForm.siteCode : (currentSite.siteCode || '')
    ).trim();

    if (rawNextCode && !SITE_CODE_PATTERN.test(rawNextCode)) {
      setConfirmModal({
        isOpen: true,
        title: '現場コードの入力形式エラー',
        message: `入力された現場コード「${rawNextCode}」は入力規則に当てはまりません。\n\nアルファベット3文字＋数字3文字＋アルファベット1文字（例: NHQ136A）の形式で入力してください。`,
        type: 'warning',
        confirmText: '入力を修正する',
      });
      return;
    }

    const rawAdditionalCodes = normalizeSiteCodeList(
      infoForm.siteCodes !== undefined ? infoForm.siteCodes : prevCodes
    ).filter((c) => c.toLowerCase() !== rawNextCode.toLowerCase());

    const invalidAdditional = rawAdditionalCodes.find((c) => !SITE_CODE_PATTERN.test(c));
    if (invalidAdditional) {
      setConfirmModal({
        isOpen: true,
        title: '追加現場コードの入力形式エラー',
        message: `追加現場コード「${invalidAdditional}」は入力規則に当てはまりません。\n\nアルファベット3文字＋数字3文字＋アルファベット1文字（例: NHQ136A）の形式で入力してください。`,
        type: 'warning',
        confirmText: '入力を修正する',
      });
      return;
    }

    const prefetched =
      rawNextCode &&
      prefetchedInventoryRef.current &&
      prefetchedInventoryRef.current.code.toLowerCase() === rawNextCode.toLowerCase()
        ? prefetchedInventoryRef.current
        : null;
    const nextCode = prefetched?.canonicalCode || (rawNextCode ? rawNextCode.toUpperCase() : '');
    const nextSiteCodes = normalizeSiteCodeList([nextCode, ...rawAdditionalCodes]);

    // 編集画面で外された現場コードがあれば、再復元されないように該当部品の sourceSiteCode を外す（部品自体は保持）
    const removedCodes = prevCodes.filter(
      (pc) => !nextSiteCodes.some((nc) => nc.toLowerCase() === pc.toLowerCase())
    );
    let workingBaseSite: Site = currentSite;
    for (const rc of removedCodes) {
      workingBaseSite = removeSiteCodeFromSite(workingBaseSite, rc, { removeParts: false });
    }

    const updated: Site = {
      ...workingBaseSite,
      ...infoForm,
      siteCode: nextSiteCodes[0] || '',
      siteCodes: nextSiteCodes,
      siteName: (infoForm.siteName || currentSite.siteName || '').trim(),
      egCount: typeof infoForm.egCount === 'number' ? infoForm.egCount : currentSite.egCount,
    };
    setCurrentSite(updated);
    setInventoryCodeInput('');
    const savedSite = await saveSiteChanges(updated);
    setIsEditingInfo(false);
    setSiteCodeAutoCheck({ status: 'idle', code: '' });

    if (nextSiteCodes.length === 0) {
      setSyncedSiteCode(null);
      setStoredLinkedCodes(currentSite.id, []);
      setLastSyncedAt(null);
      setShowInventoryLinker(true);
      return;
    }

    let latestSite = savedSite || updated;
    const isNewlyEnteredPrimary = !prevCode && Boolean(nextSiteCodes[0]);
    const isChangedPrimary =
      Boolean(prevCode) &&
      Boolean(nextSiteCodes[0]) &&
      nextSiteCodes[0].toLowerCase() !== prevCode.toLowerCase();
    const isNotYetSyncedForPrimary =
      Boolean(nextSiteCodes[0]) &&
      (!syncedSiteCode || syncedSiteCode.toLowerCase() !== nextSiteCodes[0].toLowerCase());

    // 代表コードが新規入力/変更/未同期の場合（単一コードまたは既存コードの代表変更）
    const primaryWasAlreadyInPrevCodes = prevCodes.some(
      (pc) => pc.toLowerCase() === nextSiteCodes[0].toLowerCase()
    );
    if (
      (isNewlyEnteredPrimary || (isChangedPrimary && !primaryWasAlreadyInPrevCodes) || isNotYetSyncedForPrimary) &&
      nextSiteCodes.length === 1
    ) {
      await syncInventoryStatus(latestSite, {
        overrideSiteCode: nextSiteCodes[0],
        previousSiteCode: prevCode,
        manual: true,
        autoLinkIfUnsynced: isNewlyEnteredPrimary || !syncedSiteCode,
        prefetchedDetailData: prefetched?.detailData,
      });
      return;
    }

    // 新規追加されたコード（代表または2件目以降）があれば在庫DBから追加同期
    const newlyAddedCodes = nextSiteCodes.filter(
      (nc) => !prevCodes.some((pc) => pc.toLowerCase() === nc.toLowerCase())
    );
    if (newlyAddedCodes.length > 0) {
      for (const addedCode of newlyAddedCodes) {
        const resSite = await syncInventoryStatus(latestSite, {
          overrideSiteCode: addedCode,
          manual: true,
          appendCode: true,
          prefetchedDetailData:
            addedCode.toLowerCase() === nextCode.toLowerCase() ? prefetched?.detailData : undefined,
        });
        if (resSite) latestSite = resSite;
      }
    }
  };

  const handleCancelEditInfo = () => {
    if (currentSite) {
      const codes = getSiteCodes(currentSite);
      setInfoForm({ ...currentSite, siteCode: codes[0] || '', siteCodes: codes });
    }
    setIsEditingInfo(false);
  };

  // 取得済みの在庫データを用いて現場データをマージ/置換・保存する共通ヘルパー
  const applyInventorySyncResult = async (
    targetSite: Site,
    detailData: any,
    lookupCode: string,
    nowTimeJst: string,
    options?: {
      manual?: boolean;
      silentIfNoChange?: boolean;
      replaceExistingMainParts?: boolean;
      appendOrScopeByCode?: boolean;
      autoLinkIfUnsynced?: boolean;
      siteNameOverride?: string;
      chosenNameSource?: 'current' | 'inventory';
    }
  ): Promise<Site | null> => {
    const syncResult = mergeInventorySyncWithSite(targetSite, detailData, {
      siteCodeOverride: lookupCode,
      siteNameOverride: options?.siteNameOverride,
      replaceExistingMainParts: options?.replaceExistingMainParts,
      appendOrScopeByCode: options?.appendOrScopeByCode,
    });

    if (syncResult.isFallback) {
      if (options?.manual) {
        setSyncNotice({
          type: 'warning',
          message: `現場コード「${lookupCode}」の外部在庫DBへ接続できないか未登録のため、現在のデータを維持しました。`,
          timestamp: nowTimeJst,
        });
        setInventoryLookupError(`現場コード「${lookupCode}」の在庫情報が見つからないか、外部DBに接続できませんでした。`);
      }
      return null;
    }

    const linkedCode = (lookupCode || getPrimarySiteCode(syncResult.updatedSite)).trim().toUpperCase();
    const nextPrimary = getPrimarySiteCode(syncResult.updatedSite) || linkedCode;
    setSubParts(syncResult.subParts);
    setLastSyncedAt(nowTimeJst);
    setSyncedSiteCode(nextPrimary);
    addStoredLinkedCode(targetSite.id, linkedCode);
    setShowInventoryLinker(false);

    const chosenNameNote =
      options?.chosenNameSource === 'inventory'
        ? `在庫ツールの現場名「${syncResult.updatedSite.siteName}」を採用して連携しました`
        : options?.chosenNameSource === 'current'
          ? `現行の現場名「${syncResult.updatedSite.siteName}」を維持して連携しました`
          : '';

    const hasActualStatusChange =
      syncResult.changedMainStatusesCount > 0 || syncResult.changedSubStatusesCount > 0;
    const hasPartImportOrReplace =
      syncResult.importedMainPartsCount > 0 ||
      syncResult.addedMainPartsCount > 0 ||
      syncResult.replacedMainPartsCount > 0;

    if (syncResult.hasChanges) {
      setCurrentSite(syncResult.updatedSite);
      setInfoForm({
        ...syncResult.updatedSite,
        siteCodes: getSiteCodes(syncResult.updatedSite),
      });
      setInventoryCodeInput('');
      const saved = await saveSiteChanges(syncResult.updatedSite);
      // ステータス変更や部品新規取込/置換・初回自動連携・追加コード連携がある場合のみ通知バナーを表示
      if (
        hasActualStatusChange ||
        hasPartImportOrReplace ||
        Boolean(chosenNameNote) ||
        Boolean(options?.autoLinkIfUnsynced) ||
        Boolean(options?.appendOrScopeByCode && options?.manual)
      ) {
        setSyncNotice({
          type: 'success',
          message: chosenNameNote
            ? `在庫データで現場コード「${linkedCode}」を検出し、${chosenNameNote}（${syncResult.summaryMessage || `主要部品 ${syncResult.updatedSite.mainParts.length}台 / 付属部品 ${syncResult.subParts.length}件`}）。`
            : options?.autoLinkIfUnsynced
              ? `在庫データで同じ現場コード「${linkedCode}」を検出したため自動連携しました（${syncResult.summaryMessage || `主要部品 ${syncResult.updatedSite.mainParts.length}台 / 付属部品 ${syncResult.subParts.length}件`}）。`
              : options?.appendOrScopeByCode
                ? `現場コード「${linkedCode}」を取り込みました（${syncResult.summaryMessage || `主要部品 ${syncResult.updatedSite.mainParts.length}台 / 付属部品 ${syncResult.subParts.length}件`}）。`
                : (syncResult.summaryMessage || `現場コード「${linkedCode}」の入出庫ステータスを最新化しました。`),
          timestamp: nowTimeJst,
        });
      }
      return saved || syncResult.updatedSite;
    } else if (chosenNameNote) {
      setSyncNotice({
        type: 'success',
        message: `在庫データで現場コード「${linkedCode}」を検出し、${chosenNameNote}。`,
        timestamp: nowTimeJst,
      });
    } else if (options?.autoLinkIfUnsynced) {
      setSyncNotice({
        type: 'success',
        message: `在庫データで同じ現場コード「${linkedCode}」を検出し、自動連携しました。`,
        timestamp: nowTimeJst,
      });
    } else if (options?.manual && !options?.silentIfNoChange) {
      setSyncNotice({
        type: 'info',
        message: `在庫DBを確認しました（現場コード「${linkedCode}」の入庫日・出庫日・進捗は最新です）。`,
        timestamp: nowTimeJst,
      });
    }
    return syncResult.updatedSite;
  };

  // 複数現場コードを一括同期するヘルパー（全コードを順次マージし、変更があれば1回だけ保存）
  const syncAllSiteCodes = async (
    targetSite: Site,
    options?: {
      manual?: boolean;
      silentIfNoChange?: boolean;
    }
  ) => {
    const codes = getSiteCodes(targetSite);
    if (codes.length === 0) return;
    if (codes.length === 1) {
      await syncInventoryStatus(targetSite, {
        manual: options?.manual,
        silentIfNoChange: options?.silentIfNoChange,
      });
      return;
    }

    setIsLoadingSubParts(true);
    setInventoryLookupError(null);

    try {
      const expandOpts = {
        defaultConstructionDate: targetSite.constructionDate || targetSite.startDate || '',
      };
      let workingSite: Site = targetSite;
      let latestSubParts: SiteSubPart[] = targetSite.subPartsCache || [];
      let hasAnyChanges = false;
      let totalStatusChanges = 0;
      let totalPartImports = 0;
      const syncedCodes: string[] = [];
      const failedCodes: string[] = [];
      const summaries: string[] = [];

      for (const code of codes) {
        try {
          const res = await fetch(`${API_BASE_URL}/sites/lookup/external?code=${encodeURIComponent(code)}`);
          if (!res.ok) {
            failedCodes.push(code);
            continue;
          }
          const json = await res.json();
          const matched = extractMatchingExternalSitePayload(json, code, expandOpts);
          if (!matched.found || !matched.expanded) {
            failedCodes.push(code);
            continue;
          }

          const mergeRes = mergeInventorySyncWithSite(workingSite, matched.detailData, {
            siteCodeOverride: matched.canonicalCode,
            appendOrScopeByCode: true,
          });
          if (mergeRes.isFallback) {
            failedCodes.push(code);
            continue;
          }

          syncedCodes.push(matched.canonicalCode);
          addStoredLinkedCode(targetSite.id, matched.canonicalCode);
          latestSubParts = mergeRes.subParts;

          if (mergeRes.hasChanges) {
            workingSite = mergeRes.updatedSite;
            hasAnyChanges = true;
            totalStatusChanges += mergeRes.changedMainStatusesCount + mergeRes.changedSubStatusesCount;
            totalPartImports +=
              mergeRes.importedMainPartsCount + mergeRes.addedMainPartsCount + mergeRes.replacedMainPartsCount;
            if (mergeRes.summaryMessage) {
              summaries.push(`[${matched.canonicalCode}] ${mergeRes.summaryMessage}`);
            }
          }
        } catch {
          failedCodes.push(code);
        }
      }

      const nowTimeJst = new Date().toLocaleTimeString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      if (syncedCodes.length > 0) {
        setSubParts(latestSubParts);
        setLastSyncedAt(nowTimeJst);
        setSyncedSiteCode(getPrimarySiteCode(workingSite) || syncedCodes[0]);
      }

      if (hasAnyChanges) {
        setCurrentSite(workingSite);
        setInfoForm({ ...workingSite, siteCodes: getSiteCodes(workingSite) });
        await saveSiteChanges(workingSite);
      }

      if (totalStatusChanges > 0 || totalPartImports > 0) {
        setSyncNotice({
          type: 'success',
          message: summaries.join(' / ') || `全 ${syncedCodes.length}件の現場コードの在庫ステータスを最新化しました。`,
          timestamp: nowTimeJst,
        });
      } else if (options?.manual && failedCodes.length > 0 && syncedCodes.length === 0) {
        setSyncNotice({
          type: 'warning',
          message: `現場コード（${failedCodes.join(', ')}）の在庫データを取得できませんでした。`,
          timestamp: nowTimeJst,
        });
      } else if (options?.manual && !options?.silentIfNoChange) {
        setSyncNotice({
          type: failedCodes.length > 0 ? 'warning' : 'info',
          message:
            failedCodes.length > 0
              ? `${syncedCodes.join(', ')} を確認しました（最新）。未取得: ${failedCodes.join(', ')}`
              : `在庫DBを確認しました（全 ${syncedCodes.length}件の現場コードの入庫日・出庫日・進捗は最新です）。`,
          timestamp: nowTimeJst,
        });
      }
    } finally {
      setIsLoadingSubParts(false);
    }
  };

  // 代表現場コードの変更（2件目以降のコードを1件目へ昇格）
  const handleSetPrimarySiteCode = async (targetCode: string) => {
    if (!currentSite) return;
    const targetUpper = targetCode.trim().toUpperCase();
    const rest = getSiteCodes(currentSite).filter((c) => c.toLowerCase() !== targetUpper.toLowerCase());
    const nextCodes = normalizeSiteCodeList([targetUpper, ...rest]);
    const updated: Site = {
      ...currentSite,
      siteCode: nextCodes[0] || '',
      siteCodes: nextCodes,
    };
    setCurrentSite(updated);
    setInfoForm((prev) => ({ ...prev, siteCode: updated.siteCode, siteCodes: nextCodes }));
    await saveSiteChanges(updated);
  };

  // 連携中現場コードの解除確認モーダル
  const handleRequestRemoveSiteCode = (codeToRemove: string) => {
    if (!currentSite) return;
    const targetLower = codeToRemove.trim().toLowerCase();
    const prevCodes = getSiteCodes(currentSite);
    const isOnlyCode = prevCodes.length <= 1;
    const matchedMainCount = (currentSite.mainParts || []).filter((mp) => {
      const s = (mp.sourceSiteCode || '').trim().toLowerCase();
      return s ? s === targetLower : isOnlyCode;
    }).length;
    const matchedSubCount = (subParts || []).filter((sp) => {
      const s = (sp.sourceSiteCode || '').trim().toLowerCase();
      return s ? s === targetLower : isOnlyCode;
    }).length;

    setConfirmModal({
      isOpen: true,
      title: `現場コード「${codeToRemove}」の連携解除`,
      message:
        matchedMainCount > 0 || matchedSubCount > 0
          ? `現場コード「${codeToRemove}」をこの現場から解除します。\n\nこのコードから取り込まれた部品（主要部品 ${matchedMainCount}台 / 付属部品 ${matchedSubCount}件）もあわせて削除しますか？`
          : `現場コード「${codeToRemove}」の連携を解除してもよろしいですか？`,
      confirmText: matchedMainCount > 0 || matchedSubCount > 0 ? 'コードと部品を解除' : '解除する',
      cancelText: 'キャンセル',
      type: 'danger',
      onConfirm: async () => {
        const nextSite = removeSiteCodeFromSite(currentSite, codeToRemove, {
          removeParts: matchedMainCount > 0 || matchedSubCount > 0,
        });
        setCurrentSite(nextSite);
        setSubParts(nextSite.subPartsCache || []);
        setInfoForm((prev) => ({
          ...prev,
          siteCode: nextSite.siteCode,
          siteCodes: nextSite.siteCodes,
          egCount: nextSite.egCount,
        }));
        setStoredLinkedCodes(currentSite.id, getSiteCodes(nextSite));
        if (getSiteCodes(nextSite).length === 0) {
          setSyncedSiteCode(null);
          setLastSyncedAt(null);
          setShowInventoryLinker(true);
        }
        await saveSiteChanges(nextSite);
      },
    });
  };

  // 在庫DBから入庫日・出庫日・ステータス・未取込/追加部品・付属部品を監視＆同期
  const syncInventoryStatus = async (
    targetSite: Site,
    options?: {
      overrideSiteCode?: string;
      previousSiteCode?: string;
      manual?: boolean;
      silentIfNoChange?: boolean;
      replaceExistingMainParts?: boolean;
      appendCode?: boolean;
      autoLinkIfUnsynced?: boolean;
      detectFirstLinkOnOpen?: boolean;
      prefetchedDetailData?: any;
    }
  ): Promise<Site | null> => {
    const rawLookupCode = (options?.overrideSiteCode || getPrimarySiteCode(targetSite) || '').trim();
    if (!rawLookupCode) {
      if (options?.manual) {
        setInventoryLookupError('在庫を取り込む現場コードを入力または選択してください。');
      }
      return null;
    }
    const lookupCode = rawLookupCode.toUpperCase();

    setIsLoadingSubParts(true);
    setInventoryLookupError(null);

    try {
      const expandOpts = {
        defaultConstructionDate: targetSite.constructionDate || targetSite.startDate || '',
      };

      let matched = options?.prefetchedDetailData
        ? extractMatchingExternalSitePayload({ data: options.prefetchedDetailData }, lookupCode, expandOpts)
        : null;

      if (!matched || !matched.found) {
        const res = await fetch(`${API_BASE_URL}/sites/lookup/external?code=${encodeURIComponent(lookupCode)}`);
        if (!res.ok) {
          throw new Error(`在庫DB照会に失敗しました (${res.status})`);
        }
        const json = await res.json();
        matched = extractMatchingExternalSitePayload(json, lookupCode, expandOpts);
      }

      const nowTimeJst = new Date().toLocaleTimeString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      if (!matched.found || !matched.expanded) {
        if (options?.manual) {
          setSyncNotice({
            type: 'warning',
            message: matched.isFallback
              ? `現場コード「${lookupCode}」の外部在庫DBへ接続できないか未登録のため、現在のデータを維持しました。`
              : `在庫データに同じ現場コード「${lookupCode}」は見つかりませんでした（現場コードのみ保存済み・未連携）。`,
            timestamp: nowTimeJst,
          });
          setInventoryLookupError(
            matched.isFallback
              ? `現場コード「${lookupCode}」の在庫情報が見つからないか、外部DBに接続できませんでした。`
              : `在庫データに現場コード「${lookupCode}」が登録されていません。`
          );
        }
        return null;
      }

      const canonicalCode = matched.canonicalCode;
      const detailData = matched.detailData;
      const previewExpanded = matched.expanded;

      const existingCodes = getSiteCodes(targetSite);
      const isAppendingOrMulti =
        Boolean(options?.appendCode) ||
        (existingCodes.length > 1 && !options?.replaceExistingMainParts);

      // 追加コードとして取り込む場合は置換確認や現場名選択を行わず安全に追記マージ
      if (isAppendingOrMulti && !options?.replaceExistingMainParts) {
        return await applyInventorySyncResult(targetSite, detailData, canonicalCode, nowTimeJst, {
          manual: options?.manual,
          silentIfNoChange: options?.silentIfNoChange,
          appendOrScopeByCode: true,
        });
      }

      const prevCode = (
        options?.previousSiteCode !== undefined ? options.previousSiteCode : (getPrimarySiteCode(targetSite) || '')
      ).trim();
      const isCodeChanged = prevCode !== '' && prevCode.toLowerCase() !== canonicalCode.toLowerCase();
      const isFirstLinkWithExistingParts = prevCode === '' && (targetSite.mainParts?.length || 0) > 0;

      // 初めて在庫データ上でこの現場コードを検出した場合の判定
      const isFirstDetection =
        Boolean(options?.autoLinkIfUnsynced || options?.detectFirstLinkOnOpen) &&
        !isCodeStoredAsLinked(targetSite.id, canonicalCode);

      if (isFirstDetection) {
        const currentName = (targetSite.siteName || '').trim();
        const inventoryName = (previewExpanded.siteName || '').trim();
        const hasSiteNameDiff = Boolean(
          currentName && inventoryName && currentName !== inventoryName
        );

        if (hasSiteNameDiff) {
          // 現場名に違いがある場合は、検出通知とあわせて双方の現場名を表示し、現行か在庫ツールのどちらかを選択させる
          setSiteNameChoiceModal({
            isOpen: true,
            targetSite,
            detailData,
            canonicalCode,
            nowTimeJst,
            currentSiteName: currentName,
            inventorySiteName: inventoryName,
            mainPartsCount: previewExpanded.mainParts.length,
            subPartsCount: previewExpanded.subParts.length,
          });
          return null;
        }

        // 現場名が一致（または片方が未設定）の場合はそのまま自動連携し、初回検出・連携の通知ポップアップを表示
        const saved = await applyInventorySyncResult(targetSite, detailData, canonicalCode, nowTimeJst, {
          manual: true,
          autoLinkIfUnsynced: true,
          replaceExistingMainParts: options?.replaceExistingMainParts,
        });

        const resolvedName = currentName || inventoryName;
        setConfirmModal({
          isOpen: true,
          title: '在庫データで現場コードを検出しました',
          message: `在庫ツールで同じ現場コード「${canonicalCode}」${resolvedName ? `（${resolvedName}）` : ''}を初めて検出したため、自動で連携しました。\n\n・主要部品: ${previewExpanded.mainParts.length}台\n・付属部品: ${previewExpanded.subParts.length}件`,
          type: 'success',
          confirmText: 'OK',
        });
        return saved;
      }

      // 既に別コードで連携済みの現場コードを変更した場合（または主要部品タブから手動上書き連携した場合）は確認モーダルを表示
      if (
        !options?.autoLinkIfUnsynced &&
        options?.manual &&
        options?.replaceExistingMainParts === undefined &&
        (isCodeChanged || isFirstLinkWithExistingParts) &&
        (targetSite.mainParts?.length || 0) > 0 &&
        previewExpanded.mainParts.length > 0
      ) {
        setConfirmModal({
          isOpen: true,
          title: '在庫データによる主要部品の置き換え確認',
          message: `現場コードを「${prevCode || '未連携'}」→「${canonicalCode}」へ置き換えます。\n\n現在登録されている主要部品（${targetSite.mainParts.length}台）を、現場コード「${canonicalCode}」の在庫データ（主要部品 ${previewExpanded.mainParts.length}台 / 付属部品 ${previewExpanded.subParts.length}件）で置き換えますか？`,
          confirmText: `在庫データ（${previewExpanded.mainParts.length}台）で置き換える`,
          cancelText: '既存部品を維持する',
          type: 'info',
          onConfirm: () => {
            applyInventorySyncResult(targetSite, detailData, canonicalCode, nowTimeJst, {
              manual: true,
              replaceExistingMainParts: true,
            });
          },
          onCancel: () => {
            setSyncNotice({
              type: 'info',
              message: `既存の主要部品（${targetSite.mainParts.length}台）を維持しました。`,
              timestamp: nowTimeJst,
            });
          },
        });
        return null;
      }

      return await applyInventorySyncResult(targetSite, detailData, canonicalCode, nowTimeJst, {
        manual: options?.manual,
        silentIfNoChange: options?.silentIfNoChange,
        replaceExistingMainParts: options?.replaceExistingMainParts,
        autoLinkIfUnsynced: options?.autoLinkIfUnsynced,
      });
    } catch (e: any) {
      console.warn('Failed to sync inventory status:', e);
      if (options?.manual) {
        setInventoryLookupError(e.message || '在庫DBとの同期に失敗しました。');
      }
      return null;
    } finally {
      setIsLoadingSubParts(false);
    }
  };

  // 初回検出時の現場名選択（現行 vs 在庫ツール）確定ハンドラ
  const handleConfirmSiteNameChoice = async (choice: 'current' | 'inventory') => {
    if (!siteNameChoiceModal || isApplyingSiteNameChoice) return;
    setIsApplyingSiteNameChoice(true);
    try {
      const chosenName =
        choice === 'inventory'
          ? siteNameChoiceModal.inventorySiteName
          : siteNameChoiceModal.currentSiteName;
      await applyInventorySyncResult(
        siteNameChoiceModal.targetSite,
        siteNameChoiceModal.detailData,
        siteNameChoiceModal.canonicalCode,
        siteNameChoiceModal.nowTimeJst,
        {
          manual: true,
          autoLinkIfUnsynced: true,
          siteNameOverride: chosenName,
          chosenNameSource: choice,
        }
      );
      setSiteNameChoiceModal(null);
    } finally {
      setIsApplyingSiteNameChoice(false);
    }
  };

  // 後付け現場コード検索（詳細モーダル内）
  const handleSearchInventoryForSite = async () => {
    const q = inventorySearchQuery.trim();
    if (!q) return;
    setIsSearchingInventory(true);
    setInventoryLookupError(null);

    try {
      const res = await fetch(`${API_BASE_URL}/sites/lookup/external?q=${encodeURIComponent(q)}&limit=10`);
      if (!res.ok) {
        throw new Error(`検索に失敗しました (${res.status})`);
      }
      const json = await res.json();
      const rawResults = Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.sites)
          ? json.sites
          : Array.isArray(json)
            ? json
            : [];

      const normalized: ExternalSiteLookupResult[] = rawResults.map((item: any) => ({
        ...item,
        code: String(item.code || item.siteCode || '').trim(),
        siteCode: String(item.code || item.siteCode || '').trim(),
        name: String(item.name || item.siteName || '').trim(),
        siteName: String(item.name || item.siteName || '').trim(),
        orderNo: item.drawingNo || item.orderNo || '',
      }));

      setInventorySearchResults(normalized);
      if (normalized.length === 0) {
        setInventoryLookupError('該当する在庫データが見つかりませんでした。');
      }
    } catch (err: any) {
      console.warn('Detail external search error:', err);
      setInventoryLookupError('在庫DBの検索に失敗しました。');
    } finally {
      setIsSearchingInventory(false);
    }
  };

  // 全体ステータスの更新
  const handleUpdateStatus = async (newStatus: SiteStatus) => {
    if (!currentSite) return;
    const updated = { ...currentSite, status: newStatus };
    setCurrentSite(updated);
    await saveSiteChanges(updated);
  };

  // 主要部品のステータスまたは日付のクイック更新
  const handleUpdatePart = async (partId: string, updates: Partial<SiteMainPart>) => {
    if (!currentSite) return;
    const newMainParts = currentSite.mainParts.map(p => {
      if (p.id === partId) {
        const merged: SiteMainPart = { ...p, ...updates };
        if ((updates.inStockDate !== undefined || updates.outStockDate !== undefined) && updates.status === undefined) {
          if (p.status !== 'constructed' && p.status !== 'inspected') {
            merged.status = deriveInventoryPartStatus(merged.inStockDate, merged.outStockDate);
          }
        }
        return merged;
      }
      return p;
    });

    // 部品すべてが施工済なら全体ステータスを完了にする（入出庫だけでは未着手から施工中へ自動昇格させない）
    const allConstructed = newMainParts.length > 0 && newMainParts.every(p => p.status === 'constructed' || p.status === 'inspected');
    const newSiteStatus: SiteStatus = allConstructed
      ? 'completed'
      : currentSite.status;

    const updated = {
      ...currentSite,
      mainParts: newMainParts,
      status: newSiteStatus
    };
    setCurrentSite(updated);
    await saveSiteChanges(updated);
  };

  // サーバーへ変更を保存
  const saveSiteChanges = async (targetSite: Site): Promise<Site | null> => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/sites/${targetSite.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetSite)
      });
      if (!res.ok) {
        throw new Error(`更新に失敗しました (${res.status})`);
      }
      const json = await res.json();
      if (json.success && json.site) {
        onUpdateSite(json.site);
        setCurrentSite(json.site);
        return json.site;
      }
      return targetSite;
    } catch (err: any) {
      console.error('Save site error:', err);
      setSaveError(err.message || '更新に失敗しました。');
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  // コメント投稿
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentSite || !commentInput.trim()) return;

    setIsSubmittingComment(true);
    try {
      const res = await fetch(`${API_BASE_URL}/sites/${currentSite.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: commentInput.trim(),
          user: currentUser
        })
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.comment) {
          const updatedComments = [...(currentSite.comments || []), json.comment];
          const updatedSite = { ...currentSite, comments: updatedComments };
          setCurrentSite(updatedSite);
          onUpdateSite(updatedSite);
          setCommentInput('');
        }
      }
    } catch (err) {
      console.error('Failed to post comment:', err);
    } finally {
      setIsSubmittingComment(false);
    }
  };

  // 画像判定ヘルパー
  const isImageAttachment = (att: { url?: string; name?: string }) => {
    const target = `${att.url || ''} ${att.name || ''}`.toLowerCase();
    return /\.(jpe?g|png|gif|webp|svg|bmp)(\?.*)?$/i.test(target);
  };

  // ファイル・写真アップロード処理（端末ファイル・カメラ撮影・D&D複数一括対応）
  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!currentSite || !files || files.length === 0) return;
    setIsUploadingAttachment(true);
    setUploadAttachmentError(null);

    const fileList = Array.from(files);
    const newAttachments: SiteAttachment[] = [];
    const errors: string[] = [];

    for (const file of fileList) {
      try {
        const uploaded = await uploadFile(file);
        newAttachments.push({
          id: uploaded.id || `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: uploaded.name || file.name,
          url: uploaded.url,
          size: file.size,
          uploadedBy: currentUser.name || '担当者',
          uploadedAt: new Date().toISOString(),
        });
      } catch (err: any) {
        console.error('File upload error:', err);
        errors.push(`${file.name}: ${err.message || 'アップロード失敗'}`);
      }
    }

    if (errors.length > 0) {
      setUploadAttachmentError(errors.join('\n'));
    }

    if (newAttachments.length > 0) {
      const updated: Site = {
        ...currentSite,
        attachments: [...(currentSite.attachments || []), ...newAttachments]
      };
      setCurrentSite(updated);
      await saveSiteChanges(updated);
    }

    setIsUploadingAttachment(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  // 添付ファイル削除
  const handleRemoveAttachment = async (attachmentId: string) => {
    if (!currentSite) return;
    const targetAtt = (currentSite.attachments || []).find(a => a.id === attachmentId);
    const confirmName = targetAtt ? `「${targetAtt.name}」` : 'この添付ファイル';
    setConfirmModal({
      isOpen: true,
      title: '添付ファイルの削除',
      message: `${confirmName}を削除してもよろしいですか？`,
      confirmText: '削除する',
      cancelText: 'キャンセル',
      type: 'danger',
      onConfirm: async () => {
        const updatedAttachments = (currentSite.attachments || []).filter(a => a.id !== attachmentId);
        const updated: Site = {
          ...currentSite,
          attachments: updatedAttachments
        };
        setCurrentSite(updated);
        await saveSiteChanges(updated);
      }
    });
  };

  // 現場削除
  const handleDelete = () => {
    if (!currentSite) return;
    setConfirmModal({
      isOpen: true,
      title: '現場情報の完全削除',
      message: `現場「${currentSite.siteName}」を完全に削除してもよろしいですか？`,
      confirmText: '削除する',
      cancelText: 'キャンセル',
      type: 'danger',
      onConfirm: () => {
        onDeleteSite(currentSite.id);
        onClose();
      }
    });
  };

  // 簡易エクスポート（CRM用データプレビュー & CSV出力：現場コードは代表1件目のみ出力）
  const handleExportCsv = () => {
    if (!currentSite) return;
    const exportPrimaryCode = getPrimarySiteCode(currentSite);
    const rows = [
      ['現場コード', '図面番号', '現場名', 'EG台数', '号機/台数', '元請', '工期開始', '工期終了', '施工日', '入力担当', '部品型番', '品名', '入庫日', '出庫日', '部品施工日', '部品担当', '進捗状況'],
      ...currentSite.mainParts.map((p, idx) => {
        const total = p.originalQuantity && p.originalQuantity > 1 ? p.originalQuantity : (currentSite.egCount > 1 ? currentSite.egCount : (currentSite.mainParts.length > 1 ? currentSite.mainParts.length : 1));
        const uIdx = p.unitIndex || (idx + 1);
        const unitLabel = total > 1 ? `${uIdx}/${total}台目` : `${uIdx}台目`;
        return [
          exportPrimaryCode,
          currentSite.orderNo || '',
          currentSite.siteName,
          currentSite.egCount,
          unitLabel,
          currentSite.customerName || '',
          currentSite.startDate || '',
          currentSite.endDate || '',
          currentSite.constructionDate || '',
          currentSite.primaryWorkerName || '',
          p.partCode,
          p.partName,
          p.inStockDate || '',
          p.outStockDate || '',
          p.constructionDate || '',
          p.workerName || '',
          p.status
        ];
      })
    ];

    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + rows.map(e => e.map(cell => `"${cell}"`).join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    const fileKey = exportPrimaryCode || currentSite.orderNo || currentSite.siteName;
    link.setAttribute("download", `現場_${fileKey}_施工データ.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const selfInspectionController = useSiteSelfInspection({
    currentSite,
    currentUser,
    liveSubParts: subParts,
    enabled: Boolean(isOpen && currentSite && (activeTab === 'input' || activeTab === 'export')),
  });

  if (!isOpen || !site || !currentSite) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150">
        {/* モーダルヘッダー */}
        <div className="shrink-0 p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 rounded-t-2xl">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            {siteCodes.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {siteCodes.map((code, idx) => (
                  <a
                    key={code}
                    href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(code)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 font-mono font-extrabold rounded-lg shadow-2xs transition-all cursor-pointer group/code ${
                      idx === 0
                        ? 'text-sm text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/90 border border-indigo-200 hover:border-indigo-300 px-2.5 py-1'
                        : 'text-xs text-indigo-700 hover:text-indigo-900 bg-white hover:bg-indigo-50 border border-indigo-200 px-2 py-1'
                    }`}
                    title={`現場コード「${code}」${idx === 0 && hasMultiCodes ? '（代表コード）' : ''}の外部データを新規ウインドウで開く`}
                  >
                    {idx === 0 && hasMultiCodes && (
                      <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-indigo-600 text-white whitespace-nowrap">
                        代表
                      </span>
                    )}
                    <span>{code}</span>
                    <ExternalLink className="w-3 h-3 text-indigo-500 group-hover/code:text-indigo-800 transition-colors" />
                  </a>
                ))}
              </div>
            ) : (
              <span className="font-extrabold text-sm text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg shadow-2xs shrink-0">
                コード未連携
              </span>
            )}
            <div>
              <h3 className="font-bold text-lg text-slate-900 flex flex-wrap items-center gap-2">
                <span>{currentSite.siteName}</span>
                {currentSite.orderNo && (
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                    図面番号: {currentSite.orderNo}
                  </span>
                )}
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                  EG {currentSite.egCount}台
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                元請: {currentSite.customerName || '未設定'} / 施工場所: {currentSite.address || '未設定'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* 施工ステータス表示（工務日報からの自動・手動反映のみ・現場管理画面からは変更不可） */}
            <div
              className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border whitespace-nowrap ${
                effectiveStatus === 'completed' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' :
                effectiveStatus === 'in_progress' ? 'bg-blue-50 text-blue-700 border-blue-300' :
                effectiveStatus === 'scheduled' ? 'bg-amber-50 text-amber-800 border-amber-300' :
                effectiveStatus === 'on_hold' ? 'bg-rose-50 text-rose-700 border-rose-300' :
                'bg-slate-100 text-slate-700 border-slate-300'
              }`}
              title={
                constructionProgress?.statusSource === 'manual'
                  ? `工務日報から手動設定（${constructionProgress.statusUpdatedByName || ''} ${constructionProgress.statusWorkDate || ''}）・現場管理画面からは変更不可`
                  : '工務日報のEG施工進捗から自動反映（現場管理画面からは変更不可）'
              }
            >
              <Lock className="w-3.5 h-3.5 opacity-75 shrink-0" />
              <span>
                {effectiveStatus === 'completed' ? '全施工完了' :
                 effectiveStatus === 'in_progress' ? '施工中' :
                 effectiveStatus === 'scheduled' ? '予定済' :
                 effectiveStatus === 'on_hold' ? '保留' : '未着手'}
              </span>
              <span className="text-[10px] font-semibold opacity-75 border-l border-current/25 pl-1.5">
                {constructionProgress?.statusSource === 'manual' ? '日報手動' : '日報連動'}
              </span>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 hover:bg-slate-200/70 text-slate-400 hover:text-slate-600 rounded-xl transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* サブナビゲーションタブ */}
        <div className="shrink-0 flex border-b border-slate-200 bg-white px-5 text-xs font-bold text-slate-600 gap-6 overflow-x-auto overflow-y-hidden">
          {/* 1番目: ダッシュボード */}
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`py-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'info'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <LayoutDashboard className="w-4 h-4 text-indigo-600" />
            <span>ダッシュボード</span>
            {isEditingInfo && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                title="現場詳細情報に未保存の編集があります"
              />
            )}
          </button>

          {/* 2番目: 主要部品・施工進捗 */}
          <button
            type="button"
            onClick={() => setActiveTab('parts')}
            className={`py-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'parts'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <Layers className="w-4 h-4 text-indigo-600" />
            <span>主要部品・施工進捗 ({currentSite.mainParts.length}台)</span>
          </button>

          {/* 3番目: 施工図面・申し送り・添付ファイル */}
          <button
            type="button"
            onClick={() => setActiveTab('timeline')}
            className={`py-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'timeline'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-4 h-4 text-indigo-600" />
            <span>施工図面・申し送り・添付 ({currentSite.comments?.length || 0})</span>
          </button>

          {/* 4番目: 施工予定・実績 */}
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className={`py-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'schedule'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <Calendar className="w-4 h-4 text-amber-600" />
            <span className="flex items-center gap-1">
              <span>施工予定・実績</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                siteEvents.length > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
              }`}>
                {siteEvents.length}
              </span>
            </span>
          </button>

          {/* 5番目: 入力（現場詳細・起動センサー・CRM連携） */}
          <button
            type="button"
            onClick={() => setActiveTab('input')}
            className={`py-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'input'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <Edit3 className="w-4 h-4 text-indigo-600" />
            <span>入力</span>
            {(isEditingInfo || selfInspectionController.hasUnsavedChanges) && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                title="未保存の変更があります"
              />
            )}
          </button>

          {/* 6番目: 自主検査書・Excel */}
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className={`py-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'export'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>自主検査書・Excel</span>
            {selfInspectionController.hasUnsavedChanges && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                title="自主検査書・CRMデータに未保存の変更があります"
              />
            )}
          </button>
        </div>

        {/* コンテンツボディ */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-6">
          {saveError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          {/* 在庫DB入出庫監視・同期バナー */}
          {syncNotice && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                syncNotice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : syncNotice.type === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-800'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {syncNotice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : syncNotice.type === 'warning' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                ) : (
                  <Database className="w-4 h-4 shrink-0 text-indigo-600" />
                )}
                <span>{syncNotice.message}</span>
                <span className="text-[10px] font-mono opacity-75">({syncNotice.timestamp} JST確認)</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncNotice(null)}
                className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
                title="閉じる"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* TAB 2: 主要部品 & 付属部品 */}
          {activeTab === 'parts' && (
            <div className="space-y-6">
              {/* 現場コード連携・在庫データベース情報取り込み / 入出庫同期カード */}
              <div className="p-4 bg-indigo-50/50 rounded-xl border border-indigo-200/80 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Database className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h5 className="font-bold text-sm text-indigo-950">
                          現場コード同期・在庫情報取り込み
                        </h5>
                        {lastSyncedAt && (
                          <span className="text-[11px] font-mono tabular-nums text-indigo-700">
                            最終確認: {lastSyncedAt} JST
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-indigo-700/90 mt-0.5">
                        {siteCodes.length > 0
                          ? `全 ${siteCodes.length}件の現場コードと連携中です（画面を開くたびに入庫日・出庫日を監視して自動更新します）。`
                          : '現場コードが未連携のため自動監視は停止中です。現場コードを紐づけて在庫DBから部品・入出庫情報を一括取り込みできます。'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {siteCodes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => syncAllSiteCodes(currentSite, { manual: true })}
                        disabled={isLoadingSubParts}
                        className="px-3 py-1.5 bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSubParts ? 'animate-spin' : ''}`} />
                        <span>{hasMultiCodes ? `全 ${siteCodes.length}件を今すぐ同期` : '今すぐ入出庫を同期'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowInventoryLinker((prev) => !prev)}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {showInventoryLinker
                        ? '閉じる'
                        : siteCodes.length > 0
                          ? '現場コードを追加 / 取込'
                          : '現場コードを検索/連携'}
                    </button>
                  </div>
                </div>

                {/* 連携中現場コード一覧バッジ */}
                {siteCodes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {siteCodes.map((code, idx) => (
                      <div
                        key={code}
                        className="inline-flex items-center gap-1.5 px-2 py-1 bg-white border border-indigo-200 rounded-lg shadow-2xs"
                      >
                        {idx === 0 && hasMultiCodes && (
                          <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-indigo-600 text-white whitespace-nowrap">
                            代表
                          </span>
                        )}
                        <a
                          href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(code)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono font-bold text-xs text-indigo-800 hover:text-indigo-950 hover:underline"
                          title={`現場コード「${code}」の外部データを新規ウインドウで開く`}
                        >
                          <span>{code}</span>
                          <ExternalLink className="w-3 h-3 text-indigo-500" />
                        </a>
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => handleSetPrimarySiteCode(code)}
                            disabled={isSaving}
                            className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-amber-50 text-slate-600 hover:text-amber-800 text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                            title="このコードを代表現場コード（1件目・帳票出力対象）にする"
                          >
                            代表にする
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRequestRemoveSiteCode(code)}
                          disabled={isSaving}
                          className="p-0.5 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
                          title={`現場コード「${code}」の連携を解除`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {showInventoryLinker && (
                  <div className="pt-3 border-t border-indigo-200/80 space-y-3">
                    {/* 直接現場コード指定取込 */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-indigo-900">
                          {siteCodes.length > 0
                            ? '① 追加する現場コードを直接指定して在庫取込'
                            : '① 現場コードを直接指定して在庫取込'}
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          <input
                            type="text"
                            value={inventoryCodeInput}
                            onChange={(e) => setInventoryCodeInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                syncInventoryStatus(currentSite, {
                                  overrideSiteCode: inventoryCodeInput,
                                  manual: true,
                                  appendCode: siteCodes.length > 0,
                                });
                              }
                            }}
                            placeholder={siteCodes.length > 0 ? '追加コード例: NHQ137B' : '例: NHQ136A'}
                            className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              syncInventoryStatus(currentSite, {
                                overrideSiteCode: inventoryCodeInput,
                                manual: true,
                                appendCode: siteCodes.length > 0,
                              })
                            }
                            disabled={isLoadingSubParts || !inventoryCodeInput.trim()}
                            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-lg text-xs font-bold flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                          >
                            {isLoadingSubParts ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                            <span>{siteCodes.length > 0 ? '追加コードとして取込' : '取込実行'}</span>
                          </button>
                          {siteCodes.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                syncInventoryStatus(currentSite, {
                                  overrideSiteCode: inventoryCodeInput,
                                  manual: true,
                                  appendCode: false,
                                })
                              }
                              disabled={isLoadingSubParts || !inventoryCodeInput.trim()}
                              className="px-2.5 py-1.5 bg-white hover:bg-amber-50 disabled:opacity-50 text-amber-800 border border-amber-300 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer"
                              title="既存の現場コード・部品をこのコードで置き換えます"
                            >
                              置換
                            </button>
                          )}
                        </div>
                      </div>

                      {/* キーワード検索で現場コードを探索 */}
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-indigo-900">
                          ② 在庫DBから現場名・コードで検索して{siteCodes.length > 0 ? '追加連携' : '連携'}
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={inventorySearchQuery}
                            onChange={(e) => setInventorySearchQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSearchInventoryForSite();
                              }
                            }}
                            placeholder={currentSite.siteName || '現場名やコードを入力...'}
                            className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                          />
                          <button
                            type="button"
                            onClick={handleSearchInventoryForSite}
                            disabled={isSearchingInventory || !inventorySearchQuery.trim()}
                            className="px-3 py-1.5 bg-white hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 border border-indigo-300 rounded-lg text-xs font-bold flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                          >
                            {isSearchingInventory ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                            <span>検索</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {inventoryLookupError && (
                      <p className="text-xs text-rose-600 font-semibold">{inventoryLookupError}</p>
                    )}

                    {inventorySearchResults.length > 0 && (
                      <div className="bg-white border border-indigo-200 rounded-lg p-2 max-h-44 overflow-y-auto space-y-1">
                        <div className="text-[11px] font-bold text-slate-500 px-2 py-0.5">
                          在庫DB検索結果 ({inventorySearchResults.length}件) - クリックで{siteCodes.length > 0 ? '追加コードとして連携＆在庫取込' : '現場コード連携＆在庫取込'}:
                        </div>
                        {inventorySearchResults.map((res, i) => {
                          const codeVal = res.code || res.siteCode || '';
                          const nameVal = res.name || res.siteName || '（名称未設定）';
                          return (
                            <button
                              key={i}
                              type="button"
                              onClick={() => {
                                if (codeVal) {
                                  setInventoryCodeInput('');
                                  setInventorySearchResults([]);
                                  syncInventoryStatus(currentSite, {
                                    overrideSiteCode: codeVal,
                                    manual: true,
                                    appendCode: siteCodes.length > 0,
                                  });
                                }
                              }}
                              className="w-full text-left p-2 hover:bg-indigo-50 rounded-lg flex items-center justify-between gap-2 border border-slate-100 hover:border-indigo-200 transition-colors cursor-pointer"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                                  {codeVal || '(コードなし)'}
                                </span>
                                <span className="font-bold text-slate-800">{nameVal}</span>
                                {res.customerName && <span className="text-slate-500">({res.customerName})</span>}
                                {res.egCount !== undefined && res.egCount > 0 ? (
                                  <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">EG: {res.egCount}台</span>
                                ) : null}
                              </div>
                              <span className="text-indigo-600 font-bold shrink-0 whitespace-nowrap">
                                {siteCodes.length > 0 ? '追加取込 →' : '連携・取込 →'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 主要部品 (1台ずつ分割管理・建具ごとの付属部品トグル付) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm text-slate-800 flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-indigo-600" />
                      主要部品施工管理（1台ごと展開）
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      現場コード連携時はモーダルを開くたびに入庫日・出庫日・進捗を監視して自動更新します。
                    </p>
                  </div>
                  {matchedSubPartGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={handleToggleAllMatchedSubPartGroups}
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {allMatchedSubGroupsExpanded ? '付属部品をすべて閉じる' : '付属部品をすべて展開'}
                    </button>
                  )}
                </div>

                {currentSite.mainParts.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl space-y-2">
                    <p className="text-xs font-semibold text-slate-600">
                      主要部品はまだ登録されていません。
                    </p>
                    <p className="text-[11px] text-slate-400">
                      上の「現場コードを検索/連携」から現場コードを紐づけると、在庫データベースから主要部品・付属部品を自動取り込みできます。
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowInventoryLinker(true)}
                      className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5" />
                      <span>現場コードから在庫を取り込む</span>
                    </button>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 shadow-2xs">
                    {currentSite.mainParts.map((part, idx) => {
                      const attachedSubGroup = mainPartSubGroupByIdx.get(idx);
                      const isAttachedExpanded = attachedSubGroup
                        ? Boolean(expandedSubPartGroups[attachedSubGroup.key])
                        : false;

                      return (
                        <div key={part.id || idx} className="p-3 bg-white hover:bg-slate-50/40 transition-colors">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              {/* 建具番号 (tateguNo) バッジ & 真下の付属部品トグル */}
                              <div className="flex flex-col items-stretch gap-1 shrink-0 w-20">
                                <div className="relative group">
                                  <input
                                    type="text"
                                    value={part.fittingNo || ''}
                                    placeholder={getFittingLabel(part, idx, currentSite.egCount)}
                                    title="建具番号 (例: AD1, W-1) をクリックして変更・編集可能"
                                    onChange={(e) => handleUpdatePart(part.id, { fittingNo: e.target.value })}
                                    className="w-20 px-2 py-1 text-center font-bold text-xs text-indigo-700 bg-indigo-50/90 hover:bg-white focus:bg-white border border-indigo-200 focus:border-indigo-500 rounded-md shadow-2xs transition-all focus:ring-1 focus:ring-indigo-400 outline-none cursor-pointer"
                                  />
                                  <span className="text-[9px] font-bold text-indigo-500 absolute -top-2 left-1.5 px-0.5 bg-white scale-90 origin-left pointer-events-none">
                                    建具
                                  </span>
                                </div>
                                {attachedSubGroup && (
                                  <button
                                    type="button"
                                    onClick={() => toggleSubPartGroup(attachedSubGroup.key)}
                                    title={`建具 ${attachedSubGroup.label} の付属部品 (${attachedSubGroup.counts.total}点) を${isAttachedExpanded ? '閉じる' : '展開'}`}
                                    className={`w-full px-1 py-0.5 rounded border text-[10px] font-bold flex items-center justify-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                                      isAttachedExpanded
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border-slate-200 hover:border-indigo-300'
                                    }`}
                                  >
                                    {isAttachedExpanded ? (
                                      <ChevronDown className="w-3 h-3 shrink-0" />
                                    ) : (
                                      <ChevronRight className="w-3 h-3 shrink-0" />
                                    )}
                                    <span>付属 {attachedSubGroup.counts.total}</span>
                                  </button>
                                )}
                              </div>

                              <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                                <span className="text-sm font-bold text-slate-900">
                                  {cleanPartName(part.partName)}
                                </span>
                                {hasMultiCodes && part.sourceSiteCode && (
                                  <span
                                    className="text-[10px] font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded w-fit whitespace-nowrap"
                                    title={`取り込み元の現場コード: ${part.sourceSiteCode}`}
                                  >
                                    {part.sourceSiteCode}
                                  </span>
                                )}
                                {(part.partSpec || part.partCode) && (
                                  <span className="text-xs font-mono text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md w-fit font-medium">
                                    {part.partSpec || part.partCode}
                                  </span>
                                )}
                                {part.serialNo && (
                                  <span className="text-[10px] text-slate-400 font-mono">機番: {part.serialNo}</span>
                                )}
                              </div>
                            </div>

                            {/* 各部品の施工設定コントロール */}
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              {/* 入庫日 */}
                              <div className="flex items-center gap-1 bg-amber-50/60 border border-amber-200 px-2 py-1 rounded">
                                <span className="text-[10px] text-amber-700 font-semibold">入庫:</span>
                                <input
                                  type="date"
                                  value={normalizeExternalDate(part.inStockDate) || ''}
                                  onChange={(e) => handleUpdatePart(part.id, { inStockDate: e.target.value })}
                                  className="text-[11px] bg-transparent border-none p-0 focus:ring-0 cursor-pointer text-slate-700"
                                />
                              </div>

                              {/* 出庫日 */}
                              <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 px-2 py-1 rounded">
                                <span className="text-[10px] text-slate-500 font-semibold">出庫:</span>
                                <input
                                  type="date"
                                  value={normalizeExternalDate(part.outStockDate) || ''}
                                  onChange={(e) => handleUpdatePart(part.id, { outStockDate: e.target.value })}
                                  className="text-[11px] bg-transparent border-none p-0 focus:ring-0 cursor-pointer text-slate-700"
                                />
                              </div>

                              {/* 施工進捗表示（工務日報からの自動反映・現場管理からは変更不可） */}
                              {(() => {
                                const invStatus = deriveInventoryPartStatus(part.inStockDate, part.outStockDate);
                                const aggEg = constructionProgress?.egProgressMap?.[String(part.id)];
                                const matchedStep = aggEg
                                  ? constructionConfig.egSteps.find((s) => s.code === aggEg.latestStepCode)
                                  : undefined;
                                const fallbackStepLabel =
                                  part.status === 'inspected'
                                    ? '自主検査済'
                                    : part.status === 'constructed'
                                    ? '施工完了'
                                    : '未着手';
                                const stepLabel =
                                  matchedStep?.label || aggEg?.latestStepCode || fallbackStepLabel;
                                const stepColor = matchedStep
                                  ? getStepBadgeClasses(matchedStep.color)
                                  : part.status === 'inspected'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                  : part.status === 'constructed'
                                  ? 'bg-indigo-100 text-indigo-800 border-indigo-300'
                                  : 'bg-slate-100 text-slate-600 border-slate-200';
                                const lastDate = aggEg?.lastWorkDate || normalizeExternalDate(part.constructionDate) || '';
                                const lastWorker = aggEg?.lastWorkerName || part.workerName || '';
                                const logs = aggEg?.workerLogs || [];
                                const isHistoryOpen = Boolean(expandedEgHistoryIds[String(part.id)]);

                                return (
                                  <>
                                    {/* 資材入出庫ステータス（在庫DB由来） */}
                                    <span
                                      className={`text-[11px] font-bold px-2 py-1 rounded border whitespace-nowrap ${
                                        invStatus === 'stock_out'
                                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                                          : invStatus === 'stock_in'
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-slate-50 text-slate-500 border-slate-200'
                                      }`}
                                      title="入庫日・出庫日から自動判定される資材ステータス"
                                    >
                                      資材:{' '}
                                      {invStatus === 'stock_out'
                                        ? '出庫済'
                                        : invStatus === 'stock_in'
                                        ? '入庫済'
                                        : '入庫待ち'}
                                    </span>

                                    {/* 施工工程ステータス（工務日報から自動反映・変更不可） */}
                                    <span
                                      className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded border whitespace-nowrap ${stepColor}`}
                                      title="工務日報から自動反映される施工工程（現場管理画面からは変更不可）"
                                    >
                                      <Lock className="w-3 h-3 opacity-70 shrink-0" />
                                      <span>施工: {stepLabel}</span>
                                    </span>

                                    {aggEg?.hasRemainingWork && (
                                      <span
                                        className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 whitespace-nowrap"
                                        title={aggEg.remainingNote || '残作業あり'}
                                      >
                                        残作業あり
                                      </span>
                                    )}

                                    {(lastDate || lastWorker) && (
                                      <span className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 px-2 py-1 rounded whitespace-nowrap">
                                        最終: {lastDate || '-'} {lastWorker ? `(${lastWorker})` : ''}
                                      </span>
                                    )}

                                    {logs.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedEgHistoryIds((prev) => ({
                                            ...prev,
                                            [String(part.id)]: !prev[String(part.id)],
                                          }))
                                        }
                                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                                          isHistoryOpen
                                            ? 'bg-orange-600 text-white border-orange-600'
                                            : 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100'
                                        }`}
                                      >
                                        <History className="w-3 h-3" />
                                        施工履歴 ({logs.length})
                                      </button>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          </div>

                          {/* 工務日報によるEG別・担当者別施工履歴（展開時） */}
                          {expandedEgHistoryIds[String(part.id)] &&
                            (constructionProgress?.egProgressMap?.[String(part.id)]?.workerLogs?.length || 0) > 0 && (
                              <div className="mt-2 pt-2 border-t border-orange-100 bg-orange-50/40 rounded-lg px-3 py-2 space-y-1.5">
                                <div className="text-[11px] font-bold text-orange-900 flex items-center gap-1.5">
                                  <HardHat className="w-3.5 h-3.5 text-orange-600" />
                                  工務日報 施工履歴（担当者別・新しい順）
                                </div>
                                <div className="space-y-1">
                                  {constructionProgress!.egProgressMap[String(part.id)].workerLogs.map((log, lIdx) => {
                                    const logStep = constructionConfig.egSteps.find((s) => s.code === log.stepCode);
                                    return (
                                      <div
                                        key={`${log.reportId || 'log'}-${lIdx}`}
                                        className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded border border-orange-100 text-[11px]"
                                      >
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-mono font-bold text-slate-700">{log.workDate}</span>
                                          <span className="font-bold text-slate-900">{log.workerName}</span>
                                          <span
                                            className={`font-bold px-1.5 py-0.5 rounded border ${
                                              logStep
                                                ? getStepBadgeClasses(logStep.color)
                                                : 'bg-slate-100 text-slate-800 border-slate-200'
                                            }`}
                                          >
                                            {logStep?.label || log.stepCode}
                                          </span>
                                          {log.hasRemainingWork && (
                                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                              残作業あり
                                            </span>
                                          )}
                                        </div>
                                        {log.remainingNote && (
                                          <span className="text-slate-600">{log.remainingNote}</span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                          {/* 該当建具の付属部品（トグル展開時のみ真下に表示） */}
                          {attachedSubGroup && isAttachedExpanded && (
                            <div className="mt-2.5 pt-2.5 px-3 pb-3 -mx-3 -mb-3 border-t border-indigo-100 bg-slate-50/80 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-indigo-800">
                                  建具 {attachedSubGroup.label} の付属部品（{attachedSubGroup.counts.total}点）
                                </span>
                                <div className="flex items-center gap-1.5">
                                  {attachedSubGroup.counts.stockOut > 0 && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 whitespace-nowrap">
                                      出庫済 {attachedSubGroup.counts.stockOut}
                                    </span>
                                  )}
                                  {attachedSubGroup.counts.stockIn > 0 && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 whitespace-nowrap">
                                      入庫済 {attachedSubGroup.counts.stockIn}
                                    </span>
                                  )}
                                  {attachedSubGroup.counts.waiting > 0 && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 whitespace-nowrap">
                                      待ち {attachedSubGroup.counts.waiting}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {renderSubPartCardGrid(attachedSubGroup.items, `main-${attachedSubGroup.key}`)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* その他の付属部品一覧（建具符号なし・EG対象外） */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h5 className="font-bold text-xs text-slate-700">
                      その他の付属部品一覧（建具符号なし・EG対象外）
                    </h5>
                    {unmatchedSubPartsTotalCount > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 whitespace-nowrap">
                        計 {unmatchedSubPartsTotalCount}点
                      </span>
                    )}
                    {isLoadingSubParts && (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unmatchedSubPartGroups.length > 0 && (
                      <button
                        type="button"
                        onClick={handleToggleAllUnmatchedSubPartGroups}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {allUnmatchedSubGroupsExpanded ? 'すべて閉じる' : 'すべて展開'}
                      </button>
                    )}
                  </div>
                </div>

                {subParts.length === 0 ? (
                  <div className="text-xs text-slate-400 italic">
                    付属部品データはありません。
                  </div>
                ) : unmatchedSubPartGroups.length === 0 ? (
                  <div className="text-xs text-slate-500">
                    すべての付属部品（計 {subParts.length}点）は上の各建具の真下に紐づけて表示しています。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {unmatchedSubPartGroups.map((group) => {
                      const isExpanded = Boolean(expandedSubPartGroups[group.key]);
                      return (
                        <div
                          key={group.key}
                          className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-2xs"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSubPartGroup(group.key)}
                            className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <span
                                className={`text-xs font-bold px-2 py-0.5 rounded border shrink-0 whitespace-nowrap ${
                                  group.fittingNo
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {group.fittingNo ? `建具 ${group.label}（EGなし）` : group.label}
                              </span>
                              {hasMultiCodes && group.sourceSiteCode && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0 whitespace-nowrap">
                                  {group.sourceSiteCode}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded whitespace-nowrap">
                                {group.counts.total}点
                              </span>
                              {group.counts.stockOut > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 whitespace-nowrap">
                                  出庫済 {group.counts.stockOut}
                                </span>
                              )}
                              {group.counts.stockIn > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 whitespace-nowrap">
                                  入庫済 {group.counts.stockIn}
                                </span>
                              )}
                              {group.counts.waiting > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 whitespace-nowrap">
                                  待ち {group.counts.waiting}
                                </span>
                              )}
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="px-3 pb-3 pt-2 border-t border-slate-100 bg-slate-50/50">
                              {renderSubPartCardGrid(group.items, `other-${group.key}`)}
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

          {/* TAB 3: 施工図面・申し送り・添付ファイル */}
          {activeTab === 'timeline' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              {/* 左列: 添付ファイル・現場写真・指示書 (左上) + 図面 (NAS 02-施工図PDF) (左下) */}
              <div className="space-y-5">
                {/* 1. 添付ファイル・現場写真・指示書（左上） */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-1.5">
                      <Paperclip className="w-4 h-4 text-indigo-600" />
                      <h5 className="font-bold text-sm text-slate-800">添付ファイル・現場写真・指示書</h5>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                        {currentSite.attachments?.length || 0}件
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {/* スマホカメラ起動ボタン */}
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        disabled={isUploadingAttachment}
                        className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
                        title="現場写真をカメラで直接撮影"
                      >
                        <Camera className="w-3.5 h-3.5 text-indigo-600" />
                        <span>写真撮影</span>
                      </button>

                      {/* 端末ファイル選択ボタン */}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploadingAttachment}
                        className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
                        title="PCや端末から写真・ファイルを選択"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>アップロード</span>
                      </button>

                      {/* 隠し input 要素 */}
                      <input
                        type="file"
                        ref={cameraInputRef}
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleUploadFiles(e.target.files);
                          }
                        }}
                      />
                      <input
                        type="file"
                        ref={fileInputRef}
                        accept="*/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleUploadFiles(e.target.files);
                          }
                        }}
                      />
                    </div>
                  </div>

                  {/* ドラッグ＆ドロップ領域 */}
                  <div
                    onDragOver={(e) => { e.preventDefault(); setIsDragOverAttachment(true); }}
                    onDragLeave={() => setIsDragOverAttachment(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragOverAttachment(false);
                      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                        handleUploadFiles(e.dataTransfer.files);
                      }
                    }}
                    className={`p-3 rounded-xl border-2 border-dashed transition-all text-center ${
                      isDragOverAttachment
                        ? 'border-indigo-500 bg-indigo-50/80 ring-2 ring-indigo-500/20 shadow-md'
                        : 'border-slate-300 bg-white hover:border-slate-400'
                    }`}
                  >
                    <div className="py-0.5 space-y-0.5">
                      <div className="w-7 h-7 rounded-full bg-indigo-50 text-indigo-600 mx-auto flex items-center justify-center mb-0.5 shadow-2xs">
                        <UploadCloud className="w-3.5 h-3.5" />
                      </div>
                      <p className="text-xs font-bold text-slate-700">
                        写真・指示書ファイルをドラッグ＆ドロップ（複数一括対応）
                      </p>
                      <p className="text-[10px] text-slate-400">
                        画像・PDF・Officeファイルを直接アップロード
                      </p>
                    </div>
                  </div>

                  {/* アップロード進行中インジケーター */}
                  {isUploadingAttachment && (
                    <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-lg flex items-center justify-center gap-2 text-xs font-bold text-indigo-700 animate-pulse">
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                      <span>ファイルをアップロードして保存中...</span>
                    </div>
                  )}

                  {/* アップロードエラー表示 */}
                  {uploadAttachmentError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-start gap-1.5 whitespace-pre-wrap">
                      <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                      <div>{uploadAttachmentError}</div>
                    </div>
                  )}

                  {/* 添付ファイル・写真一覧 */}
                  {(!currentSite.attachments || currentSite.attachments.length === 0) ? (
                    <div className="text-xs text-slate-400 italic py-2 text-center bg-white rounded-lg border border-slate-200">
                      添付ファイル・現場写真はありません。上のボタンまたはドラッグ＆ドロップで追加してください。
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                      {currentSite.attachments.map((att) => {
                        const isImg = isImageAttachment(att);
                        const fileUrl = resolveFileUrl(att.url);
                        const formattedSize = typeof att.size === 'number'
                          ? att.size > 1024 * 1024
                            ? `${(att.size / (1024 * 1024)).toFixed(2)} MB`
                            : `${(att.size / 1024).toFixed(1)} KB`
                          : (att.size || '');

                        const formattedDate = att.uploadedAt
                          ? new Date(att.uploadedAt).toLocaleString('ja-JP', {
                              timeZone: 'Asia/Tokyo',
                              month: 'numeric',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '';

                        return (
                          <div
                            key={att.id}
                            className="flex items-center justify-between p-2.5 bg-white rounded-xl text-xs border border-slate-200 hover:border-indigo-300 shadow-2xs gap-2 transition-all"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              {/* サムネイル画像またはファイル種別アイコン */}
                              {isImg ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewFile({
                                      id: att.id,
                                      name: att.name,
                                      url: fileUrl,
                                      size: formattedSize,
                                      type: 'image',
                                    });
                                    setIsPreviewOpen(true);
                                  }}
                                  className="w-11 h-11 shrink-0 rounded-lg overflow-hidden border border-slate-200 hover:opacity-85 transition-opacity cursor-pointer shadow-2xs bg-slate-100 flex items-center justify-center"
                                  title="拡大プレビュー"
                                >
                                  <img
                                    src={fileUrl}
                                    alt={att.name}
                                    className="w-full h-full object-cover"
                                    onError={(e) => {
                                      // 画像ロード失敗時はフォールバック
                                      (e.target as HTMLElement).style.display = 'none';
                                    }}
                                  />
                                </button>
                              ) : (
                                <div className="w-11 h-11 shrink-0 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center border border-indigo-100 shadow-2xs">
                                  <FileText className="w-5 h-5" />
                                </div>
                              )}

                              <div className="min-w-0 flex-1">
                                <span className="font-bold text-slate-800 truncate block text-xs" title={att.name}>
                                  {att.name}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
                                  {formattedSize && <span>{formattedSize}</span>}
                                  {formattedSize && att.uploadedBy && <span>•</span>}
                                  {att.uploadedBy && (
                                    <button
                                      type="button"
                                      onClick={() => triggerOpenUserModal(att.uploadedBy)}
                                      className="hover:text-indigo-600 hover:underline font-medium transition-colors cursor-pointer"
                                      title="登録者の社員詳細を表示"
                                    >
                                      {att.uploadedBy}
                                    </button>
                                  )}
                                  {formattedDate && <span>•</span>}
                                  {formattedDate && <span>{formattedDate}</span>}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewFile({
                                    id: att.id,
                                    name: att.name,
                                    url: fileUrl,
                                    size: formattedSize,
                                    type: isImg ? 'image' : (att as any).type || '',
                                  });
                                  setIsPreviewOpen(true);
                                }}
                                className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
                                title="プレビュー閲覧"
                              >
                                <Eye className="w-3 h-3" />
                                <span>閲覧</span>
                              </button>

                              <a
                                href={fileUrl}
                                download={att.name}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg transition-colors border border-slate-200"
                                title="ダウンロード"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>

                              <button
                                type="button"
                                onClick={() => handleRemoveAttachment(att.id)}
                                className="p-1 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition-colors cursor-pointer"
                                title="添付ファイルを削除"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 2. NAS施工図PDF連携 (02-施工図PDF)（左下） */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <h5 className="font-bold text-sm text-slate-800 flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-indigo-600" />
                      <span>NAS施工図PDF連携 (02-施工図PDF)</span>
                    </h5>
                    <span className="text-[10px] bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded font-bold">
                      D&D / パス自動整形
                    </span>
                  </div>

                  {/* 多機能 複数NAS施工図PDFリスト & 一括D&Dエリア */}
                  {(() => {
                    const currentDrawings = getSiteDrawingList(currentSite);

                    const handleAddPaths = async (rawInput: string) => {
                      if (!rawInput.trim() || !currentSite) return;
                      const lines = rawInput.split(/[\r\n,;]+/).map(s => s.trim()).filter(Boolean);
                      const resolvedList: string[] = [];
                      const errors: string[] = [];

                      for (const item of lines) {
                        const check = await validateAndResolveDrawingPath(item);
                        if (check.valid && check.resolvedPath) {
                          resolvedList.push(check.resolvedPath);
                        } else if (check.error) {
                          errors.push(check.error);
                        }
                      }

                      if (errors.length > 0) {
                        setDrawingErrorModal(errors.join('\n\n'));
                      }

                      if (resolvedList.length > 0) {
                        const updatedList = Array.from(new Set([...currentDrawings, ...resolvedList]));
                        const primary = updatedList[0];
                        const updated = { ...currentSite, drawingUrl: primary, drawings: updatedList };
                        setCurrentSite(updated);
                        saveSiteChanges(updated);
                      }
                    };

                    const handleRemoveDrawing = (indexToRemove: number) => {
                      if (!currentSite) return;
                      const updatedList = currentDrawings.filter((_, idx) => idx !== indexToRemove);
                      const primary = updatedList.length > 0 ? updatedList[0] : undefined;
                      const updated = { ...currentSite, drawingUrl: primary, drawings: updatedList };
                      setCurrentSite(updated);
                      saveSiteChanges(updated);
                    };

                    return (
                      <div className="space-y-3">
                        {/* 登録済み図面一覧リスト */}
                        {currentDrawings.length > 0 && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                              <span>登録済み施工図面 ({currentDrawings.length}件)</span>
                              <span className="text-[10px] text-slate-400">クリックでPDFビューアー閲覧</span>
                            </div>
                            <div className="space-y-1.5 max-h-[200px] overflow-y-auto pr-1">
                              {currentDrawings.map((dwPath, idx) => {
                                const norm = normalizeDrawingPath(dwPath);
                                const dwFileName = norm.split('/').pop() || norm;
                                return (
                                  <div
                                    key={`dw-${idx}-${norm}`}
                                    className="p-2.5 bg-white border border-slate-200 hover:border-indigo-300 rounded-xl flex items-center justify-between gap-2 shadow-2xs transition-all"
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <span className="w-5 h-5 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-bold flex items-center justify-center shrink-0">
                                        {idx + 1}
                                      </span>
                                      <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                                      <span className="font-mono text-xs font-bold text-slate-800 truncate" title={norm}>
                                        {dwFileName}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPreviewFile({
                                            id: `drawing-${idx}-${Date.now()}`,
                                            name: dwFileName,
                                            url: appendAuthTokenToUrl(`${API_BASE_URL}/sites/drawings/serve?path=${encodeURIComponent(norm)}`),
                                            type: 'pdf',
                                            size: 'NAS施工図PDF',
                                          });
                                          setIsPreviewOpen(true);
                                        }}
                                        className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all active:scale-95 cursor-pointer shadow-2xs"
                                        title="PDFビューアーで閲覧"
                                      >
                                        <Eye className="w-3 h-3" />
                                        <span>閲覧</span>
                                      </button>
                                      <a
                                        href={appendAuthTokenToUrl(`${API_BASE_URL}/sites/drawings/serve?path=${encodeURIComponent(norm)}`)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-[11px] transition-colors border border-slate-200 cursor-pointer"
                                        title="ダウンロード / 別タブ表示"
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveDrawing(idx)}
                                        className="p-1 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition-colors cursor-pointer"
                                        title="この図面を削除"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* 複数一括 D&D エリア */}
                        <div
                          onDragOver={(e) => { e.preventDefault(); setIsDragOverDrawing(true); }}
                          onDragLeave={() => setIsDragOverDrawing(false)}
                          onDrop={async (e) => {
                            e.preventDefault();
                            setIsDragOverDrawing(false);
                            if (!currentSite) return;

                            const newPaths: string[] = [];
                            const errors: string[] = [];
                            const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
                            const droppedText = e.dataTransfer.getData('text/plain') || e.dataTransfer.getData('text') || e.dataTransfer.getData('text/uri-list');

                            if (files.length > 0) {
                              for (const file of files) {
                                const fileName = file.name;
                                if (!fileName) continue;
                                const check = await validateAndResolveDrawingPath(fileName);
                                if (check.valid && check.resolvedPath) {
                                  newPaths.push(check.resolvedPath);
                                } else if (check.error) {
                                  errors.push(check.error);
                                }
                              }
                            } else if (droppedText) {
                              const lines = droppedText.split(/[\r\n,;]+/).map(s => s.trim()).filter(Boolean);
                              for (const line of lines) {
                                const check = await validateAndResolveDrawingPath(line);
                                if (check.valid && check.resolvedPath) {
                                  newPaths.push(check.resolvedPath);
                                } else if (check.error) {
                                  errors.push(check.error);
                                }
                              }
                            }

                            if (errors.length > 0) {
                              setDrawingErrorModal(errors.join('\n\n'));
                            }

                            if (newPaths.length > 0) {
                              const merged = Array.from(new Set([...currentDrawings, ...newPaths]));
                              const primary = merged[0];
                              const updated = { ...currentSite, drawingUrl: primary, drawings: merged };
                              setCurrentSite(updated);
                              saveSiteChanges(updated);
                            }
                          }}
                          className={`p-3 rounded-xl border-2 border-dashed transition-all text-center ${
                            isDragOverDrawing
                              ? 'border-indigo-500 bg-indigo-50/80 ring-2 ring-indigo-500/20 shadow-md'
                              : 'border-slate-300 bg-white hover:border-slate-400'
                          }`}
                        >
                          <div className="py-0.5 space-y-0.5">
                            <div className="w-7 h-7 rounded-full bg-indigo-50 text-indigo-600 mx-auto flex items-center justify-center mb-0.5 shadow-2xs">
                              <FileText className="w-3.5 h-3.5" />
                            </div>
                            <p className="text-xs font-bold text-slate-700">
                              施工図PDFをドラッグ＆ドロップ（複数一括対応）
                            </p>
                            <p className="text-[10px] text-slate-400">
                              PDFファイルをドロップして登録
                            </p>
                          </div>
                        </div>

                        {/* パス手動入力 / 複数貼り付け */}
                        <div>
                          <label className="text-[10px] text-slate-500 font-bold block mb-0.5">
                            施工図パス追加（ファイル名またはパスを貼り付け）
                          </label>
                          <input
                            type="text"
                            placeholder="例: N-26-158S_いすゞ自動車.pdf (Enterで検索追加)"
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            onKeyDown={async (e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const val = (e.target as HTMLInputElement).value;
                                await handleAddPaths(val);
                                (e.target as HTMLInputElement).value = '';
                              }
                            }}
                            onBlur={async (e) => {
                              const val = e.target.value;
                              if (val.trim()) {
                                await handleAddPaths(val);
                                e.target.value = '';
                              }
                            }}
                          />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* 右列: 申し送り・現場コメント */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 flex flex-col h-full min-h-[420px]">
                <h5 className="font-bold text-sm text-slate-800 flex items-center gap-1.5 border-b border-slate-200 pb-2">
                  <MessageSquare className="w-4 h-4 text-indigo-600" />
                  <span>申し送り・現場コメント</span>
                </h5>

                <div className="space-y-3 flex-1 max-h-[400px] overflow-y-auto pr-1">
                  {(!currentSite.comments || currentSite.comments.length === 0) ? (
                    <div className="p-8 text-center text-xs text-slate-400 italic">
                      申し送り・コメントはまだありません。現場に関する連絡や特記事項を投稿してください。
                    </div>
                  ) : (
                    currentSite.comments.map(c => (
                      <div key={c.id} className="p-3 bg-white rounded-xl border border-slate-200 space-y-1 shadow-2xs">
                        <div className="flex items-center justify-between text-xs">
                          <button
                            type="button"
                            onClick={() => triggerOpenUserModal((c as any).user || c.userId || c.userName)}
                            className="font-bold text-slate-800 hover:text-indigo-600 hover:underline transition-colors cursor-pointer"
                            title="投稿者の社員詳細を表示"
                          >
                            {c.userName}
                          </button>
                          <span className="text-[10px] text-slate-400">
                            {new Date(c.createdAt).toLocaleString('ja-JP')}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 whitespace-pre-wrap">{c.content}</p>
                      </div>
                    ))
                  )}
                </div>

                {/* コメント投稿フォーム */}
                <form onSubmit={handleAddComment} className="flex gap-2 pt-2 border-t border-slate-200 mt-auto">
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    placeholder="現場への申し送り・連絡を入力..."
                    className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={isSubmittingComment || !commentInput.trim()}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    投稿
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* TAB 1: ダッシュボード（現場詳細・写真・図面・施工担当・直近コメント） */}
          {activeTab === 'info' && (
            <SiteDashboardTab
              currentSite={effectiveSite || currentSite}
              allUsers={allUsers}
              siteEvents={siteEvents}
              drawings={getSiteDrawingList(currentSite)}
              normalizeDrawingPath={normalizeDrawingPath}
              isImageAttachment={isImageAttachment}
              isEditingInfo={isEditingInfo}
              infoForm={infoForm}
              setInfoForm={setInfoForm}
              isSaving={isSaving}
              isInventorySynced={Boolean(
                syncedSiteCode &&
                primarySiteCode &&
                syncedSiteCode.toLowerCase() === primarySiteCode.toLowerCase()
              )}
              isSyncingInventory={isLoadingSubParts}
              siteCodeAutoCheck={siteCodeAutoCheck}
              onStartEditInfo={handleStartEditInfo}
              onSaveInfo={handleSaveInfo}
              onCancelEditInfo={handleCancelEditInfo}
              commentInput={commentInput}
              onCommentInputChange={setCommentInput}
              isSubmittingComment={isSubmittingComment}
              onAddComment={handleAddComment}
              onSwitchTab={(tab, options) => {
                setActiveTab(tab);
                if (options?.openInventoryLinker) {
                  setShowInventoryLinker(true);
                }
              }}
              onOpenPreview={(file) => {
                setPreviewFile(file);
                setIsPreviewOpen(true);
              }}
              onOpenCalendarEvent={(eventId, date, targetUser) => {
                if (onNavigateToCalendar) {
                  onClose();
                  onNavigateToCalendar(eventId, date, targetUser);
                }
              }}
              onDeleteSite={handleDelete}
            />
          )}

          {/* TAB 5: 入力（現場詳細・2.起動センサー・4.CRM連携） */}
          {activeTab === 'input' && (
            <SiteInputTab
              currentSite={effectiveSite || currentSite}
              allUsers={allUsers}
              isEditingInfo={isEditingInfo}
              infoForm={infoForm}
              setInfoForm={setInfoForm}
              isSavingInfo={isSaving}
              isInventorySynced={Boolean(
                syncedSiteCode &&
                primarySiteCode &&
                syncedSiteCode.toLowerCase() === primarySiteCode.toLowerCase()
              )}
              isSyncingInventory={isLoadingSubParts}
              siteCodeAutoCheck={siteCodeAutoCheck}
              onStartEditInfo={handleStartEditInfo}
              onSaveInfo={handleSaveInfo}
              onCancelEditInfo={handleCancelEditInfo}
              onSwitchTab={(tab, options) => {
                setActiveTab(tab);
                if (options?.openInventoryLinker) {
                  setShowInventoryLinker(true);
                }
              }}
              selfInspection={selfInspectionController}
            />
          )}

          {/* TAB 6: 自主検査書・Excel */}
          {activeTab === 'export' && (
            <SiteSelfInspectionTab
              currentSite={currentSite}
              currentUser={currentUser}
              offices={offices}
              liveSubParts={subParts}
              controller={selfInspectionController}
            />
          )}

          {/* TAB 5: 施工スケジュール・実績タイムライン */}
          {activeTab === 'schedule' && (
            <div className="space-y-4">
              {/* 竣工予定・カウントダウンサマリー */}
              <div className="p-4 bg-gradient-to-r from-indigo-50/80 via-purple-50/80 to-blue-50/80 rounded-2xl border border-indigo-200/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <div>
                      <h5 className="font-extrabold text-sm text-slate-900">竣工予定 & 工期管理</h5>
                      <p className="text-[11px] text-slate-500">現場の着工日・施工日・完工予定日とカウントダウン状況</p>
                    </div>
                  </div>

                  {/* カウントダウンバッジ */}
                  {(() => {
                    if (currentSite.status === 'completed') {
                      return (
                        <span className="px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-full text-xs font-black flex items-center gap-1 shadow-2xs">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          全施工完了
                        </span>
                      );
                    }
                    const targetDateStr = currentSite.endDate || currentSite.constructionDate;
                    if (!targetDateStr) {
                      return (
                        <span className="px-3 py-1 bg-slate-100 text-slate-600 border border-slate-200 rounded-full text-xs font-bold">
                          完工予定日未設定
                        </span>
                      );
                    }
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    const target = new Date(`${targetDateStr}T00:00:00+09:00`);
                    const diffTime = target.getTime() - today.getTime();
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                    if (diffDays > 0) {
                      return (
                        <span className="px-3.5 py-1 bg-indigo-600 text-white rounded-full text-xs font-black shadow-xs flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          完工予定まであと <span className="text-sm font-mono">{diffDays}</span> 日
                        </span>
                      );
                    } else if (diffDays === 0) {
                      return (
                        <span className="px-3.5 py-1 bg-amber-500 text-white rounded-full text-xs font-black shadow-xs animate-pulse flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          本日完工予定日
                        </span>
                      );
                    } else {
                      return (
                        <span className="px-3 py-1 bg-rose-100 text-rose-800 border border-rose-300 rounded-full text-xs font-black flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          完工予定から <span className="font-mono">{Math.abs(diffDays)}</span> 日経過
                        </span>
                      );
                    }
                  })()}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className="p-3 bg-white/90 backdrop-blur-xs rounded-xl border border-slate-200 text-xs shadow-2xs">
                    <div className="text-[10px] text-slate-400 font-bold mb-0.5">着工日</div>
                    <div className="font-bold font-mono text-slate-800">{currentSite.startDate || '未設定'}</div>
                  </div>
                  <div className="p-3 bg-white/90 backdrop-blur-xs rounded-xl border border-indigo-200 text-xs shadow-2xs">
                    <div className="text-[10px] text-indigo-600 font-bold mb-0.5">主な施工日</div>
                    <div className="font-extrabold font-mono text-indigo-900">{currentSite.constructionDate || '未設定'}</div>
                  </div>
                  <div className="p-3 bg-white/90 backdrop-blur-xs rounded-xl border border-slate-200 text-xs shadow-2xs">
                    <div className="text-[10px] text-slate-400 font-bold mb-0.5">完工予定日</div>
                    <div className="font-bold font-mono text-slate-800">{currentSite.endDate || '未設定'}</div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div>
                  <h4 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
                    <HardHat className="w-4 h-4 text-amber-600" />
                    <span>現場施工スケジュール・施工実績</span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-mono tabular-nums">
                      計 {siteEvents.length} 件
                    </span>
                  </h4>
                  <p className="text-xs text-slate-500 mt-1">
                    カレンダーの工事予定で本現場が紐付けられたスケジュールです。ここから工務メンバーを指定して直接スケジュール登録できます。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingScheduleEvent(null);
                    setIsScheduleModalOpen(true);
                  }}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>施工予定を登録</span>
                </button>
              </div>

              {siteEvents.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl space-y-3">
                  <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                    <Calendar className="w-6 h-6" />
                  </div>
                  <div>
                    <h5 className="font-bold text-sm text-slate-800">施工スケジュールはまだ登録されていません</h5>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                      下のボタンから「{currentSite.siteName}」の施工日時・担当メンバー（工務初期フィルタ済）を指定して直接登録できます。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingScheduleEvent(null);
                      setIsScheduleModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>施工予定を登録する</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {siteEvents.map((evt, idx) => {
                    const startDate = new Date(evt.start);
                    const endDate = evt.end ? new Date(evt.end) : null;
                    const isPast = startDate.getTime() < Date.now();
                    const phase = evt.constructionPhase || (
                      evt.title.includes('新規') ? 'new' :
                      evt.title.includes('出庫') ? 'shukko' :
                      evt.title.includes('残') ? 'remaining' : undefined
                    );

                    const attendees = (evt.attendees && evt.attendees.length > 0)
                      ? evt.attendees
                      : (evt.createdBy ? [evt.createdBy] : []);

                    const dateDisplay = startDate.toLocaleDateString('ja-JP', {
                      timeZone: 'Asia/Tokyo',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                      weekday: 'short'
                    });

                    const timeDisplay = evt.isAllDay
                      ? '終日'
                      : `${startDate.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })}${
                          endDate ? ` 〜 ${endDate.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })}` : ''
                        }`;

                    return (
                      <div
                        key={evt.id || idx}
                        className="p-4 bg-white border border-slate-200 hover:border-indigo-300 rounded-xl shadow-2xs hover:shadow-xs transition-all space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            {/* 乗り込み種別バッジ */}
                            {phase === 'new' && (
                              <span className="px-2.5 py-0.5 rounded-md text-xs font-black bg-emerald-600 text-white shadow-2xs">
                                【新規乗り込み】
                              </span>
                            )}
                            {phase === 'remaining' && (
                              <span className="px-2.5 py-0.5 rounded-md text-xs font-black bg-amber-500 text-white shadow-2xs">
                                【残工事】
                              </span>
                            )}
                            {phase === 'shukko' && (
                              <span className="px-2.5 py-0.5 rounded-md text-xs font-black bg-indigo-600 text-white shadow-2xs">
                                【出庫有】
                              </span>
                            )}
                            {!phase && (
                              <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                工事
                              </span>
                            )}

                            {/* 状態バッジ */}
                            {isPast ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                                施工済（実績）
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                施工予定
                              </span>
                            )}

                            <span className="font-extrabold text-sm text-slate-900">
                              {evt.title}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-slate-700 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200">
                            <Clock className="w-3.5 h-3.5 text-indigo-500" />
                            <span>{dateDisplay} {timeDisplay}</span>
                          </div>
                        </div>

                        {/* 施工担当者 */}
                        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-slate-400 font-semibold flex items-center gap-1">
                              <UserIcon className="w-3.5 h-3.5" />
                              <span>施工担当者:</span>
                            </span>
                            {attendees.length > 0 ? (
                              <div className="flex items-center gap-2 flex-wrap">
                                {attendees.map(u => (
                                  <button
                                    key={u.id}
                                    type="button"
                                    onClick={() => triggerOpenUserModal(u)}
                                    className="flex items-center gap-1.5 bg-slate-50 hover:bg-indigo-50 px-2 py-0.5 rounded-full border border-slate-200 hover:border-indigo-300 transition-colors cursor-pointer group/att"
                                    title={`${u.name} さんの社員詳細を表示`}
                                  >
                                    <img
                                      src={getAvatarUrl(u.avatarUrl)}
                                      onError={handleAvatarError}
                                      alt={u.name}
                                      className="w-4 h-4 rounded-full object-cover"
                                    />
                                    <span className="font-bold text-slate-800 group-hover/att:text-indigo-700">{u.name}</span>
                                    {u.department && (
                                      <span className="text-[10px] text-slate-400">({u.department})</span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400">未指定</span>
                            )}
                          </div>

                          {evt.location && (
                            <div className="flex items-center gap-1 text-slate-600 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                              <MapPin className="w-3 h-3 text-rose-500" />
                              <span>{evt.location}</span>
                            </div>
                          )}
                        </div>

                        {evt.memo && (
                          <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-200 whitespace-pre-wrap">
                            {evt.memo}
                          </div>
                        )}

                        {/* カレンダー遷移・編集アクション */}
                        <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100">
                          {!evt.isIcal && onUpdateEvent && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingScheduleEvent(evt);
                                setIsScheduleModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 rounded-lg border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                              title="この施工予定を編集"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                              <span>編集</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (onNavigateToCalendar) {
                                const firstAtt = attendees[0];
                                const evtUser =
                                  (firstAtt &&
                                    allUsers.find(
                                      u =>
                                        String(u.id) === String(firstAtt.id) ||
                                        (firstAtt.name && u.name === firstAtt.name)
                                    )) ||
                                  firstAtt ||
                                  allUsers.find(
                                    u =>
                                      (currentSite.primaryWorkerId && String(u.id) === String(currentSite.primaryWorkerId)) ||
                                      (currentSite.primaryWorkerName && u.name === currentSite.primaryWorkerName)
                                  );
                                onClose();
                                onNavigateToCalendar(evt.id, evt.start, evtUser);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 shadow-2xs hover:shadow-xs transition-all cursor-pointer whitespace-nowrap"
                            title="該当担当者のチーム予定表に移動してこの予定を表示"
                          >
                            <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                            <span>カレンダーで開く</span>
                            <ExternalLink className="w-3 h-3 text-indigo-600" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* フッター */}
        <div className="shrink-0 p-4 border-t border-slate-200 bg-slate-50/80 rounded-b-2xl flex items-center justify-between text-xs text-slate-500">
          <span>最終更新: {new Date(currentSite.updatedAt).toLocaleString('ja-JP')}</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg font-semibold transition-colors cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>

      {/* 施工図エラーモーダル */}
      {drawingErrorModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-rose-100 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-3 bg-rose-100 text-rose-600 rounded-xl shrink-0">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-800">施工図ファイル登録エラー</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed whitespace-pre-wrap font-mono">
                  {drawingErrorModal}
                </p>
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setDrawingErrorModal(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl cursor-pointer transition-all active:scale-95 shadow-md"
              >
                OK（確認）
              </button>
            </div>
          </div>
        </div>
      )}

      {previewFile && (
        <FilePreviewModal
          isOpen={isPreviewOpen}
          onClose={() => setIsPreviewOpen(false)}
          file={previewFile}
        />
      )}

      {/* 在庫ツール初回検出・現場名選択ポップアップ */}
      {siteNameChoiceModal?.isOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 bg-emerald-50/80 border-b border-emerald-100 flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-white border border-emerald-200 shrink-0">
                <Database className="w-5 h-5 text-emerald-600" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-slate-900">
                  在庫データで現場コードを検出しました
                </h3>
                <p className="text-xs text-emerald-800 mt-0.5 leading-relaxed">
                  現場コード「<span className="font-mono font-bold">{siteNameChoiceModal.canonicalCode}</span>」
                  （主要部品 {siteNameChoiceModal.mainPartsCount}台 / 付属部品 {siteNameChoiceModal.subPartsCount}件）を検出したため、在庫データと連携します。
                </p>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed">
                現行の現場詳細情報と在庫ツールで<span className="font-bold text-slate-900">現場名に違い</span>があります。連携後に使用する現場名を選択してください。
              </p>

              <div className="space-y-2.5">
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-700 whitespace-nowrap">
                      現行（現場詳細情報）
                    </span>
                  </div>
                  <p className="text-sm font-bold text-slate-900 break-words">
                    {siteNameChoiceModal.currentSiteName}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/60">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-600 text-white whitespace-nowrap">
                      在庫ツール
                    </span>
                  </div>
                  <p className="text-sm font-bold text-indigo-950 break-words">
                    {siteNameChoiceModal.inventorySiteName}
                  </p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isApplyingSiteNameChoice}
                onClick={() => handleConfirmSiteNameChoice('current')}
                className="px-4 py-2 text-xs font-bold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                現行の現場名で連携
              </button>
              <button
                type="button"
                disabled={isApplyingSiteNameChoice}
                onClick={() => handleConfirmSiteNameChoice('inventory')}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
              >
                {isApplyingSiteNameChoice && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>在庫ツールの現場名で連携</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        {...confirmModal}
        onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
      />

      {/* 施工スケジュール新規登録・編集モーダル（EventModal流用・工務メンバー初期フィルタ） */}
      <EventModal
        isOpen={isScheduleModalOpen}
        onClose={() => {
          setIsScheduleModalOpen(false);
          setEditingScheduleEvent(null);
        }}
        onSave={async (eventData, scope, originalInstanceDate) => {
          const isEditingExisting = Boolean('id' in eventData && eventData.id);
          if (isEditingExisting) {
            if (onUpdateEvent) {
              await onUpdateEvent(eventData as CalendarEvent, scope, originalInstanceDate);
            }
          } else if (onAddEvent) {
            await onAddEvent(eventData as Omit<CalendarEvent, 'id'>);
          } else {
            try {
              const payload = {
                ...eventData,
                category: eventData.type,
                startAt: eventData.start,
                endAt: eventData.end || eventData.start,
                isAllDay: eventData.isAllDay ? 1 : 0,
                createdBy: eventData.createdBy || currentUser,
                createdById: (eventData.createdBy || currentUser)?.id,
                userId: (eventData.createdBy || currentUser)?.id,
              };
              const res = await fetch(`${API_BASE_URL}/events`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              if (res.ok) {
                const json = await res.json();
                const savedEvent: CalendarEvent = json.event || {
                  ...(eventData as Omit<CalendarEvent, 'id'>),
                  id: String(json.id || `e-site-${Date.now()}`),
                  createdBy: eventData.createdBy || currentUser,
                };
                setFetchedEvents((prev) => [...prev, savedEvent]);
              }
            } catch (err) {
              console.error('Failed to save site schedule event:', err);
            }
          }
          setIsScheduleModalOpen(false);
          setEditingScheduleEvent(null);
        }}
        onDelete={onDeleteEvent}
        editingEvent={editingScheduleEvent}
        defaultType="construction"
        defaultSite={currentSite}
        defaultInitialDate={(() => {
          const cd = (currentSite.constructionDate || '').trim().slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(cd)) return undefined;
          const todayJst = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Tokyo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date());
          return cd >= todayJst ? cd : undefined;
        })()}
        defaultIsAllDay={false}
        defaultDivisionFilter="工務"
        defaultMemberSelectorExpanded={true}
        zIndexClass="z-[60]"
        offices={offices}
        divisions={divisions}
        allUsers={allUsers}
        currentUser={currentUser}
        sites={sites.length > 0 ? sites : [currentSite]}
        allEvents={(events && events.length > 0) ? events : fetchedEvents}
      />
    </div>
  );
};

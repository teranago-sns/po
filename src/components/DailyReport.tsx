import React, { useState, useMemo, useRef, useEffect } from 'react';
import { DailyReport, User, WorkReportStatus, CalendarEvent, OfficeMaster, DivisionMaster, PositionMaster, MaintenanceDailyReportData } from '../types';
import { 
  FileText, 
  Plus, 
  Calendar, 
  X, 
  Save, 
  Send, 
  CheckCircle2, 
  Clock, 
  UserCheck, 
  Building2, 
  Search, 
  Edit3, 
  Trash2, 
  AlertCircle,
  Lightbulb,
  ArrowRight,
  Bookmark,
  TrendingUp,
  Briefcase,
  ShieldCheck,
  Users,
  Info,
  Copy,
  Wrench,
  Sparkles,
  ChevronRight,
  ExternalLink,
  Eye,
  Undo2,
  RotateCcw,
  Car,
  HardHat
} from 'lucide-react';
import { getAvatarUrl, handleAvatarError } from '../utils/avatar';
import { triggerOpenUserModal } from '../utils/userModal';
import { MaintenanceDailyReportView } from './MaintenanceDailyReport';
import { ConstructionDailyReportView } from './ConstructionDailyReport';
import { DrivingLogReportView } from './DrivingLogReport';
import { markReportAsRead } from '../utils/notifications';
import { getLocalDateStr } from '../utils/dateUtils';
import { ConfirmModal, ConfirmModalState } from './ConfirmModal';
import { isUserInMaintenanceDivision, isUserInConstructionDivision, resolveDivision } from '../utils/masterResolver';
import { deleteConstructionReportProgress } from '../utils/constructionReportApi';
import { ConstructionDailyReportData } from '../types/constructionReport';
import { VoiceInputButton } from './common/VoiceInputButton';
import { API_BASE_URL } from '../config/api';
import { AssetItem, AssetCategory } from '../types/asset';

interface DailyReportProps {
  reports: DailyReport[];
  calendarEvents?: CalendarEvent[];
  onAddReport?: (reportData: any) => Promise<void> | void;
  onUpdateReport?: (id: string, reportData: Partial<DailyReport>) => Promise<void> | void;
  onReviewReport?: (id: string, feedbackComment?: string) => Promise<void> | void;
  onDeleteReport?: (id: string) => Promise<void> | void;
  currentUser: User;
  allUsers?: User[];
  divisions?: DivisionMaster[];
  offices?: OfficeMaster[];
  positions?: PositionMaster[];
  refetchReports?: () => Promise<void> | void;
  initialReportId?: string;
  applications?: any[];
  onAddApplication?: (app: any) => Promise<void> | void;
  onUpdateApplication?: (app: any) => Promise<void> | void;
  approvalFlows?: any[];
  itemMasters?: any[];
}

// ヘルパー: 指定日の週の月曜日（YYYY-MM-DD）を取得 (JST準拠)
function getMonday(d: Date | string): string {
  const ymd = getLocalDateStr(d);
  if (!ymd) return '';
  const jstDate = new Date(`${ymd}T12:00:00+09:00`);
  const day = jstDate.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const mondayDate = new Date(jstDate.getTime() + diff * 86400000);
  return getLocalDateStr(mondayDate);
}

// ヘルパー: 月曜日から「YYYY年M月D日週 (M/D〜M/D)」表記を生成 (JST準拠)
function formatWeekLabel(mondayStr: string): string {
  if (!mondayStr) return '';
  const [y, m, d] = mondayStr.split('-').map(Number);
  const monDate = new Date(`${mondayStr}T12:00:00+09:00`);
  const friDate = new Date(monDate.getTime() + 4 * 86400000);
  const [fy, fm, fd] = getLocalDateStr(friDate).split('-').map(Number);

  return `${y}年${m}月${d}日週 (${m}/${d}〜${fm}/${fd})`;
}

// 基準となる週のリスト（現在および過去・未来数週間）(JST準拠)
function generateRecentWeeks(baseDateStr: string = '2026-08-17'): { start: string; label: string }[] {
  const baseMonday = getMonday(baseDateStr);
  const baseMondayDate = new Date(`${baseMonday}T12:00:00+09:00`);
  const weeks = [];

  for (let i = -4; i <= 4; i++) {
    const w = new Date(baseMondayDate.getTime() + (i * 7 * 86400000));
    const mondayStr = getLocalDateStr(w);
    weeks.push({
      start: mondayStr,
      label: formatWeekLabel(mondayStr)
    });
  }
  return weeks;
}

export function DailyReportView({ 
  reports = [], 
  calendarEvents = [],
  onAddReport, 
  onUpdateReport, 
  onReviewReport, 
  onDeleteReport, 
  currentUser,
  allUsers = [],
  divisions = [],
  offices = [],
  positions = [],
  initialReportId,
  applications = [],
  onAddApplication,
  onUpdateApplication,
  approvalFlows = [],
  itemMasters = [],
}: DailyReportProps) {
  // モード切り替え: 'weekly' (週報) | 'maintenance' (保守日報) | 'construction' (工務日報) | 'driving_log' (運転記録簿)（マスターID/コード/名称対応）
  const [reportMode, setReportMode] = useState<'weekly' | 'maintenance' | 'construction' | 'driving_log'>(() => {
    if (isUserInMaintenanceDivision(currentUser, divisions)) return 'maintenance';
    if (isUserInConstructionDivision(currentUser, divisions)) return 'construction';
    return 'weekly';
  });

  // 車両資産データの取得（運転記録簿タブの車両使用者判定・自動連携用）
  const [vehicleAssets, setVehicleAssets] = useState<AssetItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    const fetchVehicleAssets = async () => {
      try {
        const [catRes, itemRes] = await Promise.all([
          fetch(`${API_BASE_URL}/assets/categories`),
          fetch(`${API_BASE_URL}/assets/items`),
        ]);
        if (!catRes.ok || !itemRes.ok) return;
        const [cats, items]: [AssetCategory[], AssetItem[]] = await Promise.all([
          catRes.json(),
          itemRes.json(),
        ]);
        if (cancelled) return;
        const vehicleCatIds = new Set(
          (Array.isArray(cats) ? cats : [])
            .filter((c) => c.id === 'cat-vehicle' || (c.name && c.name.includes('車両')))
            .map((c) => c.id)
        );
        const vehicles = (Array.isArray(items) ? items : []).filter(
          (it) => it.categoryId === 'cat-vehicle' || vehicleCatIds.has(it.categoryId)
        );
        setVehicleAssets(vehicles);
      } catch (_) {}
    };
    fetchVehicleAssets();
    return () => {
      cancelled = true;
    };
  }, []);

  // 自分が使用者に設定されている担当車両リスト
  const myAssignedVehicles = useMemo(() => {
    const norm = (s?: string) => (s || '').replace(/[\s　]+/g, '').trim();
    const myNorm = norm(currentUser.name);
    return vehicleAssets.filter(
      (v) =>
        v.status !== 'retired' &&
        (String(v.assigneeUserId || '') === String(currentUser.id) ||
          (v.assigneeUserName && norm(v.assigneeUserName) === myNorm))
    );
  }, [vehicleAssets, currentUser.id, currentUser.name]);

  // 保守日報編集・表示用ステート
  const [activeMaintenanceReport, setActiveMaintenanceReport] = useState<DailyReport | null>(null);
  const [isEditingMaintenance, setIsEditingMaintenance] = useState<boolean>(false);

  // 工務日報編集・表示用ステート
  const [activeConstructionReport, setActiveConstructionReport] = useState<DailyReport | null>(null);
  const [isEditingConstruction, setIsEditingConstruction] = useState<boolean>(false);

  // フィルタタブ: 'my' (自分の週報・デフォルト) | 'subordinates' (部下) | 'pending_review' (自分宛て未確認) | 'all' (全体)
  const [activeFilter, setActiveFilter] = useState<'my' | 'subordinates' | 'pending_review' | 'all'>('my');
  const [maintenanceFilter, setMaintenanceFilter] = useState<'my' | 'subordinates' | 'all'>('my');
  const [constructionFilter, setConstructionFilter] = useState<'my' | 'subordinates' | 'all'>('my');
  const [selectedWeek, setSelectedWeek] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [visibleReportCount, setVisibleReportCount] = useState<number>(20);

  useEffect(() => {
    setVisibleReportCount(20);
  }, [reportMode, activeFilter, maintenanceFilter, constructionFilter, selectedWeek, searchQuery]);
  
  // モーダル状態
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [viewingReport, setViewingReport] = useState<DailyReport | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({ isOpen: false, title: '', message: '' });

  // フォームステート (週報専用)
  const [formWeekStart, setFormWeekStart] = useState<string>('2026-08-17');
  const [formDepartment, setFormDepartment] = useState<string>(currentUser.department || currentUser.division || '総務');
  const [formSupervisorId, setFormSupervisorId] = useState<string>(currentUser.supervisorId || '');
  const [formTasks, setFormTasks] = useState<string>('');
  const [formResults, setFormResults] = useState<string>('');
  const [formIssues, setFormIssues] = useState<string>('');
  const [formOngoingProjects, setFormOngoingProjects] = useState<string>('');
  const [formTomorrowPlan, setFormTomorrowPlan] = useState<string>('');

  // 上長レビューモーダル
  const [reviewingReport, setReviewingReport] = useState<DailyReport | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<string>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);

  // 削除確認モーダル
  const [deletingReport, setDeletingReport] = useState<DailyReport | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // initialReportId の処理済み管理 Ref
  const processedInitialReportIdRef = useRef<string | null>(null);

  // 通知や外部リンクから initialReportId が渡された場合に該当レポートを自動展開
  useEffect(() => {
    if (initialReportId && processedInitialReportIdRef.current !== initialReportId) {
      const target = reports.find(r => r.id === initialReportId || String(r.id) === String(initialReportId));
      if (target) {
        processedInitialReportIdRef.current = initialReportId;
        if (currentUser?.id) {
          markReportAsRead(currentUser.id, target.id);
        }

        if (target.reportType === 'driving_log' || target.drivingLogData || target.constructionData?.__kind === 'driving_log') {
          setReportMode('driving_log');
        } else if (target.reportType === 'construction_daily' || target.constructionData?.__kind === 'construction_daily') {
          setReportMode('construction');
          setActiveConstructionReport(target);
          setIsEditingConstruction(true);
        } else if (target.reportType === 'maintenance_daily') {
          setReportMode('maintenance');
          setActiveMaintenanceReport(target);
          setIsEditingMaintenance(true);
        } else {
          setReportMode('weekly');
          const isAssignedSupervisor = (target.supervisorId || target.supervisor?.id) === currentUser?.id;
          if (isAssignedSupervisor && target.status === 'submitted') {
            setReviewingReport(target);
            setReviewFeedback(target.feedbackComment || '');
          } else {
            setViewingReport(target);
          }
        }
      }
    }
  }, [initialReportId, reports, currentUser?.id]);

  // 上長候補リスト (自分以外のユーザー)
  const supervisorCandidates = useMemo(() => {
    return allUsers.filter(u => u.id !== currentUser.id);
  }, [allUsers, currentUser.id]);

  // 週の選択肢
  const weekOptions = useMemo(() => {
    return generateRecentWeeks('2026-08-17');
  }, []);

  // 【厳格な可視性ルール】週報は基本的に「自分」と「自分の部下」のものしか見えない
  const accessibleWeeklyReports = useMemo(() => {
    return reports.filter(report => {
      if (
        report.reportType === 'maintenance_daily' ||
        report.reportType === 'construction_daily' ||
        report.reportType === 'driving_log' ||
        report.drivingLogData ||
        report.constructionData?.__kind === 'driving_log' ||
        report.constructionData?.__kind === 'construction_daily'
      ) {
        return false;
      }
      const authorId = report.author?.id || (report as any).authorId;
      const supervisorId = report.supervisorId || report.supervisor?.id || (report.author as any)?.supervisorId;
      
      const isMine = authorId === currentUser.id;
      const isMySubordinate = supervisorId === currentUser.id;

      // 自分以外（部下等）の週報で「下書き (draft)」のものは非開示（提出済み submitted / 確認済み reviewed のみ開示）
      if (!isMine && report.status === 'draft') {
        return false;
      }

      // 自分自身または自分が上長として指定されている部下の週報のみ
      return isMine || isMySubordinate;
    });
  }, [reports, currentUser.id]);

  // 保守日報リストの抽出
  const accessibleMaintenanceReports = useMemo(() => {
    return reports.filter(report => {
      if (report.reportType !== 'maintenance_daily') return false;
      const authorId = report.author?.id || (report as any).authorId;
      const supervisorId = report.supervisorId || report.supervisor?.id || (report.author as any)?.supervisorId;
      const isMine = authorId === currentUser.id;
      const isMySubordinate = supervisorId === currentUser.id;
      const isMaintenanceDept = isUserInMaintenanceDivision(currentUser, divisions);

      // 自分以外（部下等）の保守日報で「下書き (draft)」のものは非開示
      if (!isMine && report.status === 'draft') {
        return false;
      }

      return isMine || isMySubordinate || isMaintenanceDept;
    });
  }, [reports, currentUser, divisions]);

  // フィルタリング適用後の保守日報リスト
  const filteredMaintenanceReports = useMemo(() => {
    return accessibleMaintenanceReports.filter(report => {
      const authorId = report.author?.id || (report as any).authorId;
      const supervisorId = report.supervisorId || report.supervisor?.id;
      const isMine = authorId === currentUser.id;
      const isSubordinate = supervisorId === currentUser.id;

      if (maintenanceFilter === 'my' && !isMine) return false;
      if (maintenanceFilter === 'subordinates' && !isSubordinate) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const authorName = (report.author?.name || (report as any).authorName || '').toLowerCase();
        const tasks = (report.tasks || '').toLowerCase();
        const dateStr = (report.date || '').toLowerCase();
        const siteNames = (report.maintenanceData?.mainWorkRows || []).map(r => r.siteName).join(' ').toLowerCase();
        if (!authorName.includes(q) && !tasks.includes(q) && !dateStr.includes(q) && !siteNames.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [accessibleMaintenanceReports, maintenanceFilter, searchQuery, currentUser.id]);

  // 自分宛の承認待ち件数
  const pendingReviewCount = useMemo(() => {
    return accessibleWeeklyReports.filter(r => {
      const supervisorId = r.supervisorId || r.supervisor?.id;
      return supervisorId === currentUser.id && r.status === 'submitted';
    }).length;
  }, [accessibleWeeklyReports, currentUser.id]);

  // 自分の週報件数
  const myWeeklyReportsCount = useMemo(() => {
    return accessibleWeeklyReports.filter(r => (r.author?.id || (r as any).authorId) === currentUser.id).length;
  }, [accessibleWeeklyReports, currentUser.id]);

  // 自分の保守日報件数
  const myMaintenanceReportsCount = useMemo(() => {
    return accessibleMaintenanceReports.filter(r => (r.author?.id || (r as any).authorId) === currentUser.id).length;
  }, [accessibleMaintenanceReports, currentUser.id]);

  // 工務日報リストの抽出
  const accessibleConstructionReports = useMemo(() => {
    return reports.filter(report => {
      const isConstruction =
        report.reportType === 'construction_daily' ||
        report.constructionData?.__kind === 'construction_daily';
      if (!isConstruction) return false;
      const authorId = report.author?.id || (report as any).authorId;
      const supervisorId = report.supervisorId || report.supervisor?.id || (report.author as any)?.supervisorId;
      const isMine = authorId === currentUser.id;
      const isMySubordinate = supervisorId === currentUser.id;
      const isConstructionDept = isUserInConstructionDivision(currentUser, divisions);
      const isAdmin = currentUser.role === 'admin';

      // 他人の下書きは非開示
      if (!isMine && report.status === 'draft') {
        return false;
      }
      return isMine || isMySubordinate || isConstructionDept || isAdmin;
    });
  }, [reports, currentUser, divisions]);

  const filteredConstructionReports = useMemo(() => {
    return accessibleConstructionReports.filter(report => {
      const authorId = report.author?.id || (report as any).authorId;
      const supervisorId = report.supervisorId || report.supervisor?.id;
      const isMine = authorId === currentUser.id;
      const isSubordinate = supervisorId === currentUser.id;

      if (constructionFilter === 'my' && !isMine) return false;
      if (constructionFilter === 'subordinates' && !isSubordinate) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const authorName = (report.author?.name || (report as any).authorName || '').toLowerCase();
        const tasks = (report.tasks || '').toLowerCase();
        const dateStr = (report.date || '').toLowerCase();
        const cData = report.constructionData as ConstructionDailyReportData | undefined;
        const siteNames = (cData?.siteBlocks || []).map(b => b.siteName).join(' ').toLowerCase();
        if (!authorName.includes(q) && !tasks.includes(q) && !dateStr.includes(q) && !siteNames.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [accessibleConstructionReports, constructionFilter, searchQuery, currentUser.id]);

  const myConstructionReportsCount = useMemo(() => {
    return accessibleConstructionReports.filter(r => (r.author?.id || (r as any).authorId) === currentUser.id).length;
  }, [accessibleConstructionReports, currentUser.id]);

  // フィルタリング適用後の週報リスト
  const filteredReports = useMemo(() => {
    return accessibleWeeklyReports.filter(report => {
      const authorId = report.author?.id || (report as any).authorId;
      const supervisorId = report.supervisorId || report.supervisor?.id;
      const isMine = authorId === currentUser.id;
      const isSubordinate = supervisorId === currentUser.id;

      // 1. タブフィルタ
      if (activeFilter === 'my' && !isMine) return false;
      if (activeFilter === 'subordinates' && !isSubordinate) return false;
      if (activeFilter === 'pending_review' && (!isSubordinate || report.status !== 'submitted')) return false;

      // 2. 週フィルタ
      if (selectedWeek !== 'all') {
        const repWeek = report.weekStartDate || (report.weekLabel ? report.weekLabel : '');
        if (!repWeek.includes(selectedWeek)) return false;
      }

      // 3. 検索キーワード
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const authorName = (report.author?.name || (report as any).authorName || '').toLowerCase();
        const tasks = (report.tasks || '').toLowerCase();
        const results = (report.results || '').toLowerCase();
        const issues = (report.issues || '').toLowerCase();
        const ongoing = (report.ongoingProjects || '').toLowerCase();
        const week = (report.weekLabel || '').toLowerCase();
        const dept = (report.department || '').toLowerCase();
        if (
          !authorName.includes(q) &&
          !tasks.includes(q) &&
          !results.includes(q) &&
          !issues.includes(q) &&
          !ongoing.includes(q) &&
          !week.includes(q) &&
          !dept.includes(q)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [accessibleWeeklyReports, activeFilter, selectedWeek, searchQuery, currentUser.id]);

  // 新規週報作成モーダルオープン
  const handleOpenCreateModal = () => {
    setEditingReportId(null);
    setFormWeekStart(getMonday(new Date()));
    setFormDepartment(currentUser.department || currentUser.division || '総務');
    setFormSupervisorId(currentUser.supervisorId || (supervisorCandidates[0]?.id || ''));
    setFormTasks('');
    setFormResults('');
    setFormIssues('');
    setFormOngoingProjects('');
    setFormTomorrowPlan('');
    setIsModalOpen(true);
  };

  // 編集モーダルオープン
  const handleOpenEditModal = (report: DailyReport) => {
    setEditingReportId(report.id);
    setFormWeekStart(report.weekStartDate || getMonday(new Date()));
    setFormDepartment(report.department || report.author?.department || currentUser.department || '総務');
    setFormSupervisorId(report.supervisorId || report.supervisor?.id || '');
    setFormTasks(report.tasks || '');
    setFormResults(report.results || '');
    setFormIssues(report.issues || '');
    setFormOngoingProjects(report.ongoingProjects || '');
    setFormTomorrowPlan(report.tomorrowPlan || '');
    setIsModalOpen(true);
  };

  // 週報を元にコピーして新規作成
  const handleDuplicateReport = (report: DailyReport) => {
    setEditingReportId(null); // 新規作成として扱う
    setFormWeekStart(getMonday(new Date()));
    setFormDepartment(report.department || report.author?.department || currentUser.department || '総務');
    setFormSupervisorId(report.supervisorId || report.supervisor?.id || '');
    setFormTasks(report.tasks || '');
    setFormResults(report.results || '');
    setFormIssues(report.issues || '');
    setFormOngoingProjects(report.ongoingProjects || '');
    setFormTomorrowPlan(report.tomorrowPlan || '');
    setIsModalOpen(true);
  };

  // フォーム送信処理 (下書き上書き / コピーを保存 / 提出)
  const handleSaveReport = async (submitStatus: WorkReportStatus, asCopy: boolean = false) => {
    if (!formTasks.trim()) {
      alert('「今週の業務内容」は必須入力です。');
      return;
    }

    const matchedDiv = resolveDivision(formDepartment, divisions);
    const payload = {
      reportType: 'weekly' as const,
      weekStartDate: formWeekStart,
      weekLabel: formatWeekLabel(formWeekStart),
      officeId: currentUser.officeId,
      divisionId: matchedDiv?.id || currentUser.divisionId,
      department: formDepartment,
      tasks: formTasks,
      results: formResults,
      issues: formIssues,
      ongoingProjects: formOngoingProjects,
      tomorrowPlan: formTomorrowPlan,
      supervisorId: formSupervisorId || undefined,
      status: submitStatus,
    };

    if (editingReportId && !asCopy && onUpdateReport) {
      // 既存の週報を上書き保存
      await onUpdateReport(editingReportId, payload);
    } else if (onAddReport) {
      // 新規保存、または「コピーを保存」として新規作成
      await onAddReport(payload);
    }

    setIsModalOpen(false);
  };

  // 上長レビュー実行
  const handleExecuteReview = async () => {
    if (!reviewingReport || !onReviewReport) return;
    setIsSubmittingReview(true);
    try {
      await onReviewReport(reviewingReport.id, reviewFeedback);
      setReviewingReport(null);
      setReviewFeedback('');
    } catch (err) {
      console.error('Review error:', err);
    } finally {
      setIsSubmittingReview(false);
    }
  };

  // 週報の差し戻し実行
  const handleExecuteWeeklyRemand = async () => {
    if (!reviewingReport || !onUpdateReport) return;
    setConfirmModal({
      isOpen: true,
      title: '週報の差し戻し',
      message: `この週報を作成者（${reviewingReport.author?.name || '作成者'}さん）に差し戻しますか？`,
      confirmText: '差し戻す',
      cancelText: 'キャンセル',
      type: 'warning',
      onConfirm: async () => {
        setIsSubmittingReview(true);
        try {
          const nowIso = new Date().toISOString();
          const feedback = reviewFeedback.trim() 
            ? `[差し戻し: ${currentUser.name} (${currentUser.position || '上長'})] ${reviewFeedback.trim()}`
            : `[差し戻し: ${currentUser.name} (${currentUser.position || '上長'})] コメントなしで差し戻されました。内容を修正して再提出してください。`;
          await onUpdateReport(reviewingReport.id, {
            status: 'draft',
            feedbackComment: feedback,
            isRemanded: true,
            remandedAt: nowIso,
            remandedBy: `${currentUser.name} (${currentUser.position || '上長'})`,
            author: reviewingReport.author,
            authorId: reviewingReport.author?.id || (reviewingReport as any).authorId,
            author_id: reviewingReport.author?.id || (reviewingReport as any).authorId,
          });
          alert('週報を作成者に差し戻しました。');
          setReviewingReport(null);
          setReviewFeedback('');
        } catch (err) {
          console.error('Remand error:', err);
          alert('差し戻し処理に失敗しました。');
        } finally {
          setIsSubmittingReview(false);
        }
      }
    });
  };

  // 保守日報の編集画面表示ハンドラ
  if (reportMode === 'maintenance' && isEditingMaintenance) {
    return (
      <MaintenanceDailyReportView
        key={activeMaintenanceReport?.id || 'new_maintenance_report'}
        report={activeMaintenanceReport}
        currentUser={currentUser}
        allUsers={allUsers}
        allReports={reports}
        calendarEvents={calendarEvents}
        applications={applications}
        onAddApplication={onAddApplication}
        onUpdateApplication={onUpdateApplication}
        approvalFlows={approvalFlows}
        itemMasters={itemMasters}
        offices={offices}
        positions={positions}
        onSaveReport={async (reportData) => {
          const targetId = reportData.id || activeMaintenanceReport?.id;
          if (targetId && onUpdateReport) {
            await onUpdateReport(targetId, reportData);
          } else if (onAddReport) {
            await onAddReport(reportData);
          }
          setIsEditingMaintenance(false);
          setActiveMaintenanceReport(null);
        }}
        onReviewReport={async (id, comment) => {
          if (onReviewReport) {
            await onReviewReport(id, comment);
          }
          setIsEditingMaintenance(false);
          setActiveMaintenanceReport(null);
        }}
        onBack={() => {
          setIsEditingMaintenance(false);
          setActiveMaintenanceReport(null);
        }}
      />
    );
  }

  // 工務日報の編集・閲覧画面表示ハンドラ
  if (reportMode === 'construction' && isEditingConstruction) {
    return (
      <ConstructionDailyReportView
        key={activeConstructionReport?.id || 'new_construction_report'}
        report={activeConstructionReport}
        currentUser={currentUser}
        allUsers={allUsers}
        calendarEvents={calendarEvents}
        offices={offices}
        divisions={divisions}
        positions={positions}
        onSaveReport={async (reportData, options) => {
          const isUpdatingExisting = Boolean(
            activeConstructionReport?.id || reportData.isUpdate
          );
          const targetId = reportData.id || activeConstructionReport?.id;
          if (isUpdatingExisting && targetId && onUpdateReport) {
            await onUpdateReport(targetId, reportData);
          } else if (onAddReport) {
            await onAddReport(reportData);
          }
          if (!options?.keepOpen) {
            setIsEditingConstruction(false);
            setActiveConstructionReport(null);
          }
        }}
        onReviewReport={async (id, comment) => {
          if (onReviewReport) {
            await onReviewReport(id, comment);
          }
          setIsEditingConstruction(false);
          setActiveConstructionReport(null);
        }}
        onRemandReport={async (id, comment) => {
          if (onUpdateReport && activeConstructionReport) {
            const feedback = comment?.trim()
              ? `[差し戻し: ${currentUser.name} (${currentUser.position || '上長'})] ${comment.trim()}`
              : `[差し戻し: ${currentUser.name} (${currentUser.position || '上長'})] 内容を確認・修正して再提出してください。`;
            await onUpdateReport(id, {
              status: 'draft',
              reportType: 'construction_daily',
              feedbackComment: feedback,
              isRemanded: true,
              author: activeConstructionReport.author,
              authorId: activeConstructionReport.author?.id || (activeConstructionReport as any).authorId,
            });
          }
          setIsEditingConstruction(false);
          setActiveConstructionReport(null);
        }}
        onBack={() => {
          setIsEditingConstruction(false);
          setActiveConstructionReport(null);
        }}
      />
    );
  }

  return (
    <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-[calc(100dvh-8rem)]">
      {/* Header Bar */}
      <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50 shrink-0">
        {/* レポート種類切り替えタブ (週報 ↔ 保守日報 ↔ 運転記録簿) */}
        <div className="flex flex-wrap items-center gap-2 mb-3 bg-slate-200/80 p-1 rounded-xl w-fit">
          <button
            onClick={() => setReportMode('weekly')}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              reportMode === 'weekly'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-4 h-4 text-indigo-600" />
            週報 (全社・営業・総務)
          </button>
          <button
            onClick={() => setReportMode('maintenance')}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              reportMode === 'maintenance'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wrench className={`w-4 h-4 ${reportMode === 'maintenance' ? 'text-amber-100' : 'text-amber-600'}`} />
            保守日報 (保守部)
          </button>
          <button
            onClick={() => setReportMode('construction')}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              reportMode === 'construction'
                ? 'bg-orange-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <HardHat className={`w-4 h-4 ${reportMode === 'construction' ? 'text-orange-100' : 'text-orange-600'}`} />
            工務日報 (工務部・EG進捗)
          </button>
          <button
            onClick={() => setReportMode('driving_log')}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              reportMode === 'driving_log'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Car className={`w-4 h-4 ${reportMode === 'driving_log' ? 'text-emerald-100' : 'text-emerald-600'}`} />
            運転記録簿
            {myAssignedVehicles.length > 0 && (
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                  reportMode === 'driving_log'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                担当車両: {myAssignedVehicles[0].assetCode}
              </span>
            )}
          </button>
        </div>

        {reportMode === 'driving_log' ? (
          /* 運転記録簿 ヘッダー */
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center text-white shadow-sm shadow-emerald-200">
                  <Car className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    車両 運転記録簿（A4縦PDF出力対応）
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    資産台帳の担当車両および拠点別運転記録簿様式と自動連動し、日常点検・アルコール検知数値・走行距離・給油記録を管理してA4帳票に出力します
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : reportMode === 'maintenance' ? (
          /* 保守日報 一覧ヘッダー */
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500 flex items-center justify-center text-white shadow-sm shadow-amber-200">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    平日（月～金）保守日報
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                      保守部署専用
                    </span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    スケジュール連動・Excel再現デザインによる現場作業・点検・取替・点数自動集計
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => {
                  setActiveMaintenanceReport(null);
                  setIsEditingMaintenance(true);
                }}
                className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs sm:text-sm font-bold rounded-lg transition-colors shadow-sm shadow-amber-200 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                新規 保守日報を作成
              </button>
            </div>
          </div>
        ) : reportMode === 'construction' ? (
          /* 工務日報 一覧ヘッダー */
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-orange-600 flex items-center justify-center text-white shadow-sm shadow-orange-200">
                  <HardHat className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                    工務日報（EG施工進捗・現場管理連動）
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-200 whitespace-nowrap">
                      下書き保存ごとに現場反映
                    </span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    当日の工事スケジュールから入場現場を自動配置し、EG単位の施工工程・現場施工ステータスを個別登録して現場管理へ反映します
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => {
                  setActiveConstructionReport(null);
                  setIsEditingConstruction(true);
                }}
                className="flex items-center gap-1.5 px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-xs sm:text-sm font-bold rounded-lg transition-colors shadow-sm shadow-orange-200 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                新規 工務日報を作成
              </button>
            </div>
          </div>
        ) : (
          /* 週報 ヘッダー */
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-sm shadow-indigo-200">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    週報
                    <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/60 flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-indigo-600" />
                      自分・部下限定公開
                    </span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    今週の業務内容・成果・気づき・課題・継続案件をまとめ、上長へ報告・確認を行います
                  </p>
                </div>
              </div>
            </div>

            {/* Action Button */}
            <div className="flex items-center gap-2 shrink-0">
              <button 
                onClick={handleOpenCreateModal}
                className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors shadow-sm shadow-indigo-100 cursor-pointer"
                title="2026年8月17日週などの週報を作成します"
              >
                <Plus className="w-4 h-4" />
                週報を作成
              </button>
            </div>
          </div>
        )}

        {/* Filter Navigation Tabs (週報・保守日報のみ表示) */}
        {reportMode !== 'driving_log' && (
        <div className="mt-4 pt-4 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          {/* Main Category Tabs */}
          {reportMode === 'weekly' ? (
            <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl">
              <button
                onClick={() => setActiveFilter('my')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  activeFilter === 'my' 
                    ? 'bg-white text-indigo-700 shadow-xs' 
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                自分の週報 ({myWeeklyReportsCount})
              </button>
              <button
                onClick={() => setActiveFilter('subordinates')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeFilter === 'subordinates' 
                    ? 'bg-white text-indigo-700 shadow-xs' 
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                部下の週報
              </button>
              <button
                onClick={() => setActiveFilter('pending_review')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeFilter === 'pending_review' 
                    ? 'bg-amber-500 text-white shadow-xs' 
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                未確認
                {pendingReviewCount > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                    activeFilter === 'pending_review' ? 'bg-white text-amber-600' : 'bg-amber-500 text-white'
                  }`}>
                    {pendingReviewCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveFilter('all')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  activeFilter === 'all' 
                    ? 'bg-white text-indigo-700 shadow-xs' 
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                すべて ({accessibleWeeklyReports.length})
              </button>
            </div>
          ) : reportMode === 'maintenance' ? (
            <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl">
              <button
                onClick={() => setMaintenanceFilter('my')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  maintenanceFilter === 'my' 
                    ? 'bg-white text-amber-700 shadow-xs' 
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                自分の日報 ({myMaintenanceReportsCount})
              </button>
              <button
                onClick={() => setMaintenanceFilter('subordinates')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  maintenanceFilter === 'subordinates' 
                    ? 'bg-white text-amber-700 shadow-xs' 
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                部下の日報
              </button>
              <button
                onClick={() => setMaintenanceFilter('all')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  maintenanceFilter === 'all' 
                    ? 'bg-white text-amber-700 shadow-xs' 
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                すべて ({accessibleMaintenanceReports.length})
              </button>
            </div>
          ) : reportMode === 'construction' ? (
            <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl">
              <button
                onClick={() => setConstructionFilter('my')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  constructionFilter === 'my'
                    ? 'bg-white text-orange-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                自分の工務日報 ({myConstructionReportsCount})
              </button>
              <button
                onClick={() => setConstructionFilter('subordinates')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  constructionFilter === 'subordinates'
                    ? 'bg-white text-orange-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                部下の日報
              </button>
              <button
                onClick={() => setConstructionFilter('all')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  constructionFilter === 'all'
                    ? 'bg-white text-orange-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                すべて ({accessibleConstructionReports.length})
              </button>
            </div>
          ) : null}

          {/* Sub Controls (Week Selector & Search) */}
          <div className="flex items-center gap-2 flex-1 max-w-md justify-end">
            {reportMode === 'weekly' && (
              <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <select 
                  value={selectedWeek}
                  onChange={e => setSelectedWeek(e.target.value)}
                  className="bg-transparent font-medium text-slate-700 focus:outline-none cursor-pointer"
                >
                  <option value="all">すべての週</option>
                  {weekOptions.map(w => (
                    <option key={w.start} value={w.start}>{w.label}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="relative flex-1 min-w-[140px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={reportMode === 'weekly' ? '週報内容や氏名で検索...' : '日報内容・現場名・氏名で検索...'}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Reports List Feed */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50/50">
        <div className={reportMode === 'driving_log' ? 'max-w-6xl mx-auto' : 'max-w-4xl mx-auto space-y-6'}>
          {reportMode === 'driving_log' ? (
            <DrivingLogReportView
              currentUser={currentUser}
              reports={reports}
              vehicleAssets={vehicleAssets}
              offices={offices}
              divisions={divisions}
              calendarEvents={calendarEvents}
              onSaveReport={async (reportId, payload) => {
                if (reportId && onUpdateReport) {
                  await onUpdateReport(reportId, payload);
                } else if (onAddReport) {
                  await onAddReport(payload);
                }
              }}
            />
          ) : reportMode === 'maintenance' ? (
            /* ================= 保守日報リスト表示 ================= */
            filteredMaintenanceReports.length === 0 ? (
              <div className="text-center py-16 bg-white border border-amber-200/80 rounded-2xl p-8 shadow-xs">
                <div className="w-14 h-14 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-3 shadow-xs">
                  <Wrench className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold text-slate-800">表示できる保守日報がありません</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                  {maintenanceFilter === 'my' 
                    ? '作成した自分の保守日報がまだありません。右上のボタンから新規日報を作成できます。' 
                    : '該当する保守日報が見つかりませんでした。'}
                </p>
                <div className="flex items-center justify-center gap-3 mt-5">
                  <button
                    onClick={() => {
                      setActiveMaintenanceReport(null);
                      setIsEditingMaintenance(true);
                    }}
                    className="px-5 py-2.5 bg-amber-500 text-white text-xs font-bold rounded-xl hover:bg-amber-600 transition-all shadow-sm shadow-amber-200 cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    新規 保守日報を作成する
                  </button>
                </div>
              </div>
            ) : (
              <>
              {filteredMaintenanceReports.slice(0, visibleReportCount).map(mReport => {
                const mData = mReport.maintenanceData;
                const authorId = mReport.author?.id || mReport.authorId || (mReport as any).author_id;
                const authorName = mReport.author?.name || '作成者未設定';
                const isAuthor = Boolean(authorId && authorId === currentUser.id);

                const isRemanded = mReport.status === 'draft' && Boolean(
                  mReport.isRemanded ||
                  (mReport as any)?.remandedAt ||
                  mReport.feedbackComment?.includes('差し戻し') ||
                  mData?.approvalHistory?.some((r: any) => r.action === 'remanded')
                );

                const remandMatch = mReport.feedbackComment?.match(/\[差し戻し:\s*([^\]]+)\]/);
                const remandApprover = (mReport as any)?.remandedBy || (remandMatch ? remandMatch[1] : '上長');
                const rawRemandComment = mReport.feedbackComment
                  ? mReport.feedbackComment.replace(/^\[差し戻し:[^\]]*\]\s*/, '')
                  : '';
                const hasSpecificComment = rawRemandComment && !rawRemandComment.includes('コメントなし');

                return (
                  <div
                    key={mReport.id}
                    className="bg-white border border-slate-200 hover:border-amber-300 rounded-2xl overflow-hidden shadow-xs transition-all p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 font-bold flex items-center justify-center text-xs">
                          <Wrench className="w-5 h-5 text-amber-600" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1">
                              <Wrench className="w-3 h-3 text-amber-700" />
                              保守日報
                            </span>
                            <span className="text-sm font-bold text-slate-900">
                              {mReport.date || '日付未設定'}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                mReport.status === 'reviewed'
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : mReport.status === 'submitted'
                                  ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                  : isRemanded
                                  ? 'bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1 animate-pulse'
                                  : 'bg-slate-100 text-slate-700 border border-slate-200'
                              }`}
                            >
                              {mReport.status === 'reviewed' ? (
                                '確認済'
                              ) : mReport.status === 'submitted' ? (
                                isAuthor ? '提出中' : '提出済（確認待ち）'
                              ) : isRemanded ? (
                                <>
                                  <RotateCcw className="w-3 h-3 text-rose-600" />
                                  <span>差し戻し</span>
                                </>
                              ) : (
                                '下書き'
                              )}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            担当者:{' '}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                triggerOpenUserModal(mReport.author || authorId || authorName);
                              }}
                              className="text-slate-800 hover:text-indigo-600 hover:underline font-semibold transition-colors cursor-pointer"
                              title={`${authorName} さんの社員詳細を表示`}
                            >
                              {authorName}
                            </button>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {mReport.status === 'submitted' ? (
                          isAuthor ? (
                            <button
                              onClick={() => {
                                setConfirmModal({
                                  isOpen: true,
                                  title: '保守日報の提出取り下げ',
                                  message: `提出中の保守日報（${mReport.date || ''}）を取り下げて編集しますか？\n取り下げると承認印欄の押印は消去され、下書き状態に戻り再編集できるようになります。`,
                                  confirmText: '取り下げる',
                                  cancelText: 'キャンセル',
                                  type: 'warning',
                                  onConfirm: async () => {
                                    const updatedMData: MaintenanceDailyReportData | undefined = mReport.maintenanceData ? {
                                      ...mReport.maintenanceData,
                                      approvalHistory: [],
                                      submittedAt: undefined,
                                      isRemanded: false,
                                    } : undefined;
                                    if (onUpdateReport) {
                                      await onUpdateReport(mReport.id, {
                                        status: 'draft',
                                        reportType: 'maintenance_daily',
                                        author: mReport.author,
                                        authorId: authorId,
                                        author_id: authorId,
                                        isRemanded: false,
                                        maintenanceData: updatedMData,
                                      });
                                    }
                                    setActiveMaintenanceReport({ ...mReport, status: 'draft', isRemanded: false, maintenanceData: updatedMData });
                                    setIsEditingMaintenance(true);
                                  }
                                });
                              }}
                              className="px-3 py-1.5 bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                              title="提出を取り下げて編集します（承認印は消去されます）"
                            >
                              <Undo2 className="w-3.5 h-3.5 text-amber-600" />
                              取り下げ・編集
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                setActiveMaintenanceReport(mReport);
                                setIsEditingMaintenance(true);
                              }}
                              className="px-3 py-1.5 bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                              title="日報の内容を確認・承認します"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                              確認・承認
                            </button>
                          )
                        ) : mReport.status === 'reviewed' ? (
                          <button
                            onClick={() => {
                              setActiveMaintenanceReport(mReport);
                              setIsEditingMaintenance(true);
                            }}
                            className="px-3.5 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            確認・閲覧
                          </button>
                        ) : isRemanded ? (
                          <button
                            onClick={() => {
                              setActiveMaintenanceReport(mReport);
                              setIsEditingMaintenance(true);
                            }}
                            className="px-3.5 py-1.5 bg-rose-50 text-rose-900 border border-rose-300 hover:bg-rose-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                            title="差し戻された保守日報を修正して再提出します"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                            修正・再提出
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              setActiveMaintenanceReport(mReport);
                              setIsEditingMaintenance(true);
                            }}
                            className="px-3.5 py-1.5 bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            開く・編集
                          </button>
                        )}
                        {onDeleteReport && (
                          <button
                            onClick={() => onDeleteReport(mReport.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                            title="削除"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 差し戻し時の専用目立つコールアウト（コメント有無に関わらず明示） */}
                    {isRemanded && (
                      <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2.5">
                        <RotateCcw className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div className="text-xs flex-1">
                          <div className="font-bold text-rose-900 flex items-center gap-2">
                            <span>
                              上長（
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  triggerOpenUserModal(remandApprover);
                                }}
                                className="underline hover:text-indigo-700 cursor-pointer"
                                title={`${remandApprover} さんの社員詳細を表示`}
                              >
                                {remandApprover}
                              </button>
                              ）より差し戻されました
                            </span>
                          </div>
                          {hasSpecificComment ? (
                            <p className="text-rose-800 mt-1 font-medium bg-white/90 p-2.5 rounded-lg border border-rose-200 whitespace-pre-wrap">
                              <strong className="block text-[11px] text-rose-700 font-bold mb-0.5">指示コメント:</strong>
                              {rawRemandComment}
                            </p>
                          ) : (
                            <p className="text-rose-700/90 mt-1 italic bg-white/60 p-2 rounded border border-rose-100">
                              ※上長からの個別コメントはありません。内容を確認・修正のうえ「修正・再提出」を行ってください。
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 日報サマリー数値 */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-amber-50/50 p-3 rounded-xl border border-amber-100 text-xs">
                      <div>
                        <span className="text-slate-500 text-[11px] block">当日数値合計:</span>
                        <strong className="text-amber-800 text-sm font-extrabold">
                          {mData?.dailyTotalValue ? `${mData.dailyTotalValue} pt` : '未算出'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[11px] block">合計時間:</span>
                        <strong className="text-slate-800 text-sm font-bold">
                          {mData?.totalHours || '0:00'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[11px] block">対象現場数:</span>
                        <strong className="text-slate-800 text-sm font-bold">
                          {mData?.mainWorkRows?.filter(r => r.siteName).length || 0} 件
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[11px] block">当月累計:</span>
                        <strong className="text-amber-900 text-sm font-extrabold">
                          {mData?.monthlyTotalValue ? `${mData.monthlyTotalValue.toLocaleString()} pt` : '24,391 pt'}
                        </strong>
                      </div>
                    </div>

                    {/* 作業タスクの抜粋 */}
                    {mReport.tasks && (
                      <div className="text-xs text-slate-600 whitespace-pre-wrap bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                        {mReport.tasks}
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredMaintenanceReports.length > visibleReportCount && (
                <div className="pt-2 pb-4 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleReportCount(prev => prev + 20)}
                    className="px-6 py-2.5 bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer"
                  >
                    さらに表示する（残り {filteredMaintenanceReports.length - visibleReportCount} 件）
                  </button>
                </div>
              )}
              </>
            )
          ) : reportMode === 'construction' ? (
            /* ================= 工務日報リスト表示 ================= */
            filteredConstructionReports.length === 0 ? (
              <div className="text-center py-16 bg-white border border-orange-200/80 rounded-2xl p-8 shadow-xs">
                <div className="w-14 h-14 rounded-full bg-orange-50 text-orange-600 flex items-center justify-center mx-auto mb-3 shadow-xs">
                  <HardHat className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold text-slate-800">表示できる工務日報がありません</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                  {constructionFilter === 'my'
                    ? '作成した自分の工務日報がまだありません。右上のボタンから新規工務日報を作成できます。'
                    : '該当する工務日報が見つかりませんでした。'}
                </p>
                <div className="flex items-center justify-center gap-3 mt-5">
                  <button
                    onClick={() => {
                      setActiveConstructionReport(null);
                      setIsEditingConstruction(true);
                    }}
                    className="px-5 py-2.5 bg-orange-600 text-white text-xs font-bold rounded-xl hover:bg-orange-700 transition-all shadow-sm shadow-orange-200 cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    新規 工務日報を作成する
                  </button>
                </div>
              </div>
            ) : (
              <>
                {filteredConstructionReports.slice(0, visibleReportCount).map((cReport) => {
                  const cData = cReport.constructionData as ConstructionDailyReportData | undefined;
                  const authorId = cReport.author?.id || cReport.authorId || (cReport as any).author_id;
                  const authorName = cReport.author?.name || '作成者未設定';
                  const isAuthor = Boolean(authorId && String(authorId) === String(currentUser.id));
                  const blocks = cData?.siteBlocks || [];
                  const egCount = blocks.reduce((acc, b) => acc + (b.egEntries?.length || 0), 0);

                  return (
                    <div
                      key={cReport.id}
                      className="bg-white border border-slate-200 hover:border-orange-300 rounded-2xl overflow-hidden shadow-xs transition-all p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-700 font-bold flex items-center justify-center">
                            <HardHat className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-extrabold px-2 py-0.5 rounded-md bg-orange-100 text-orange-900 border border-orange-300 flex items-center gap-1 whitespace-nowrap">
                                <HardHat className="w-3 h-3 text-orange-700" />
                                工務日報
                              </span>
                              <span className="text-sm font-bold text-slate-900">
                                {cReport.date || cData?.date || '日付未設定'}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                                  cReport.status === 'reviewed'
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                    : cReport.status === 'submitted'
                                    ? 'bg-orange-100 text-orange-800 border border-orange-200'
                                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                                }`}
                              >
                                {cReport.status === 'reviewed'
                                  ? '確認済'
                                  : cReport.status === 'submitted'
                                  ? isAuthor
                                    ? '提出済'
                                    : '確認待ち'
                                  : '下書き（現場反映済）'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              担当者:{' '}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  triggerOpenUserModal(cReport.author || authorId || authorName);
                                }}
                                className="text-slate-800 hover:text-indigo-600 hover:underline font-semibold transition-colors cursor-pointer"
                              >
                                {authorName}
                              </button>
                              {cData?.workStartTime && cData?.workEndTime && (
                                <span className="ml-2 text-slate-400">
                                  ({cData.workStartTime}〜{cData.workEndTime})
                                </span>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {cReport.status === 'submitted' && isAuthor ? (
                            <button
                              onClick={() => {
                                setConfirmModal({
                                  isOpen: true,
                                  title: '工務日報の提出取り下げ',
                                  message: `提出中の工務日報（${cReport.date || ''}）を下書きに戻して再編集しますか？`,
                                  confirmText: '下書きに戻して編集',
                                  cancelText: 'キャンセル',
                                  type: 'warning',
                                  onConfirm: async () => {
                                    if (onUpdateReport) {
                                      await onUpdateReport(cReport.id, {
                                        status: 'draft',
                                        reportType: 'construction_daily',
                                        author: cReport.author,
                                        authorId: authorId,
                                        author_id: authorId,
                                      });
                                    }
                                    setActiveConstructionReport({ ...cReport, status: 'draft' });
                                    setIsEditingConstruction(true);
                                  },
                                });
                              }}
                              className="px-3 py-1.5 bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Undo2 className="w-3.5 h-3.5 text-amber-600" />
                              取り下げ・編集
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                setActiveConstructionReport(cReport);
                                setIsEditingConstruction(true);
                              }}
                              className="px-3.5 py-1.5 bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                            >
                              {isAuthor && cReport.status === 'draft' ? (
                                <>
                                  <Edit3 className="w-3.5 h-3.5" />
                                  開く・編集
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  詳細・確認
                                </>
                              )}
                            </button>
                          )}

                          {onDeleteReport && (isAuthor || currentUser.role === 'admin') && (
                            <button
                              onClick={() => {
                                setConfirmModal({
                                  isOpen: true,
                                  title: '工務日報の削除',
                                  message: `この工務日報（${cReport.date || ''}）を削除しますか？\n現場管理へ反映されているこの日報分のEG進捗も再集計されます。`,
                                  confirmText: '削除する',
                                  cancelText: 'キャンセル',
                                  type: 'danger',
                                  onConfirm: async () => {
                                    await onDeleteReport(cReport.id);
                                    await deleteConstructionReportProgress(cReport.id);
                                  },
                                });
                              }}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              title="削除"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* サマリー指標 */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-orange-50/50 p-3 rounded-xl border border-orange-100 text-xs">
                        <div>
                          <span className="text-slate-500 text-[11px] block">入場現場数:</span>
                          <strong className="text-orange-900 text-sm font-extrabold">
                            {blocks.length} 現場
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 text-[11px] block">記録EG台数:</span>
                          <strong className="text-slate-800 text-sm font-bold">
                            {egCount} 台
                          </strong>
                        </div>
                        <div className="col-span-2 sm:col-span-1">
                          <span className="text-slate-500 text-[11px] block">主な現場:</span>
                          <strong className="text-slate-800 text-xs font-bold line-clamp-1">
                            {blocks.map((b) => b.siteName).join('、') || '記録なし'}
                          </strong>
                        </div>
                      </div>

                      {cReport.tasks && (
                        <div className="text-xs text-slate-600 whitespace-pre-wrap bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                          {cReport.tasks}
                        </div>
                      )}
                    </div>
                  );
                })}
                {filteredConstructionReports.length > visibleReportCount && (
                  <div className="pt-2 pb-4 text-center">
                    <button
                      type="button"
                      onClick={() => setVisibleReportCount((prev) => prev + 20)}
                      className="px-6 py-2.5 bg-white hover:bg-orange-50 text-orange-800 border border-orange-300 rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer"
                    >
                      さらに表示する（残り {filteredConstructionReports.length - visibleReportCount} 件）
                    </button>
                  </div>
                )}
              </>
            )
          ) : (
            /* ================= 週報リスト表示 ================= */
            filteredReports.length === 0 ? (
            <div className="text-center py-16 bg-white border border-slate-200 rounded-2xl p-8 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                <FileText className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-slate-800">表示できる週報がありません</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                週報は「自分」および「自分の部下（あなたが報告先上長に指定されている部下）」の週報のみ表示されます。
                右上の「週報を作成」ボタンから今週の業務報告を登録・提出できます。
              </p>
              <div className="flex items-center justify-center gap-3 mt-5">
                <button
                  onClick={handleOpenCreateModal}
                  className="px-4 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer"
                >
                  週報を作成する
                </button>
              </div>
            </div>
          ) : (
            <>
            {filteredReports.slice(0, visibleReportCount).map(report => {
              const isAuthor = (report.author?.id || (report as any).authorId) === currentUser.id;
              const isAssignedSupervisor = (report.supervisorId || report.supervisor?.id) === currentUser.id;
              const isPendingMyReview = isAssignedSupervisor && report.status === 'submitted';
              const weeklyFeedback = report.feedbackComment || (report as any).review_feedback || '';
              const isWeeklyRemanded = report.isRemanded || (report.status === 'draft' && weeklyFeedback.startsWith('[差し戻し]'));
              const weeklyRemandApprover = report.remandedBy || (report.supervisor?.name || (report as any).supervisorName) || '上長';
              const rawWeeklyRemandComment = weeklyFeedback.replace(/^\[差し戻し[^\]]*\]\s*/, '').trim();
              const hasSpecificWeeklyComment = rawWeeklyRemandComment.length > 0 && !rawWeeklyRemandComment.includes('※上長からの個別コメントはありません');

              return (
                <div 
                  key={report.id} 
                  className={`bg-white border rounded-2xl overflow-hidden shadow-xs transition-all ${
                    isPendingMyReview 
                      ? 'border-amber-300 ring-2 ring-amber-100 shadow-md' 
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {/* Card Header */}
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80">
                    <div className="flex items-center gap-3">
                      <img 
                        src={getAvatarUrl(report.author?.id === currentUser?.id ? (currentUser?.avatarUrl || report.author?.avatarUrl) : report.author?.avatarUrl)} 
                        alt={report.author?.name || (report as any).authorName} 
                        onError={handleAvatarError}
                        onClick={() => triggerOpenUserModal(report.author || (report as any).authorId || (report as any).authorName)}
                        title="提出者の社員詳細を表示"
                        className="w-10 h-10 rounded-full border border-slate-200 object-cover shadow-xs cursor-pointer hover:ring-2 hover:ring-indigo-400 transition-all" 
                      />
                      <div>
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-900 border border-indigo-300 flex items-center gap-1">
                              <FileText className="w-3 h-3 text-indigo-700" />
                              週報
                            </span>
                            <button
                              type="button"
                              onClick={() => triggerOpenUserModal(report.author || (report as any).authorId || (report as any).authorName)}
                              className="text-sm font-bold text-slate-900 hover:text-indigo-600 hover:underline transition-colors cursor-pointer"
                              title="提出者の社員詳細を表示"
                            >
                              {report.author?.name || (report as any).authorName || '氏名未設定'}
                            </button>
                            
                            {/* Department Badge */}
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                              {report.department || report.author?.department || '全社'}
                            </span>

                            {isAuthor && (
                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                本人
                              </span>
                            )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                          <span>{report.author?.office || ''} {report.author?.position || ''}</span>
                          {(report.supervisor || (report as any).supervisorName) && (
                            <span className="flex items-center gap-1 text-slate-400">
                              <ArrowRight className="w-3 h-3" />
                              上長:{' '}
                              <button
                                type="button"
                                onClick={() => triggerOpenUserModal(report.supervisor || report.supervisorId || (report as any).supervisorName)}
                                className="text-slate-600 hover:text-indigo-600 hover:underline font-semibold transition-colors cursor-pointer"
                                title="上長の社員詳細を表示"
                              >
                                {report.supervisor?.name || (report as any).supervisorName}
                              </button>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Period / Date Badge & Status */}
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-xs">
                        <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                        {report.weekLabel || (report.weekStartDate ? `${report.weekStartDate}週` : '週報')}
                      </div>

                      {/* Status Badge */}
                      {report.status === 'reviewed' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          確認済
                        </span>
                      ) : report.status === 'submitted' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
                          <Clock className="w-3.5 h-3.5 text-amber-500" />
                          {isAuthor ? '提出中' : '確認待ち'}
                        </span>
                      ) : isWeeklyRemanded ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300 animate-pulse">
                          <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                          差し戻し
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200">
                          下書き
                        </span>
                      )}

                      {/* 週報ステータス連動ボタン: 本人提出中は「取り下げ・編集」、上長は「確認・承認」、確認済は「確認・閲覧」、差し戻しは「修正・再提出」、下書きは「開く・編集」 */}
                      {report.status === 'submitted' ? (
                        isAuthor ? (
                          <button
                            onClick={() => {
                              setConfirmModal({
                                isOpen: true,
                                title: '週報の提出取り下げ',
                                message: `提出中の週報（${report.weekLabel || report.weekStartDate || ''}）を取り下げて編集しますか？\n取り下げると下書き状態に戻り、再編集できるようになります。`,
                                confirmText: '取り下げる',
                                cancelText: 'キャンセル',
                                type: 'warning',
                                onConfirm: async () => {
                                  if (onUpdateReport) {
                                    await onUpdateReport(report.id, {
                                      status: 'draft',
                                      reportType: 'weekly',
                                      author: report.author,
                                      authorId: report.author?.id || (report as any).authorId,
                                      author_id: report.author?.id || (report as any).authorId,
                                      isRemanded: false,
                                    });
                                  }
                                  handleOpenEditModal({ ...report, status: 'draft', isRemanded: false });
                                }
                              });
                            }}
                            className="px-3 py-1.5 bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                            title="提出を取り下げて編集します"
                          >
                            <Undo2 className="w-3.5 h-3.5 text-amber-600" />
                            取り下げ・編集
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              if (isPendingMyReview) {
                                setReviewingReport(report);
                                setReviewFeedback('');
                              } else {
                                setViewingReport(report);
                              }
                            }}
                            className="px-3 py-1.5 bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                            確認・承認
                          </button>
                        )
                      ) : report.status === 'reviewed' ? (
                        <button
                          onClick={() => setViewingReport(report)}
                          className="px-3 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          確認・閲覧
                        </button>
                      ) : isWeeklyRemanded ? (
                        <button
                          onClick={() => handleOpenEditModal(report)}
                          className="px-3.5 py-1.5 bg-rose-50 text-rose-900 border border-rose-300 hover:bg-rose-100 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                          title="差し戻された週報を修正して再提出します"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                          修正・再提出
                        </button>
                      ) : (
                        <button
                          onClick={() => handleOpenEditModal(report)}
                          className="px-3 py-1.5 bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          開く・編集
                        </button>
                      )}

                      {/* View details button */}
                      <button
                        onClick={() => setViewingReport(report)}
                        className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                        title="詳細ポップアップを開く"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {isAuthor && (
                        <button
                          onClick={() => handleDuplicateReport(report)}
                          className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                          title="この週報を元にコピーして新規作成"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                      )}
                      {(isAuthor || currentUser.isAdmin) && onDeleteReport && (
                        <button
                          onClick={() => setDeletingReport(report)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="削除する"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 差し戻し時の専用目立つコールアウト（コメント有無に関わらず明示） */}
                  {isWeeklyRemanded && (
                    <div className="mx-5 sm:mx-6 mt-3 bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2.5">
                      <RotateCcw className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div className="text-xs flex-1">
                        <div className="font-bold text-rose-900 flex items-center gap-2">
                          <span>上長（{weeklyRemandApprover}）より差し戻されました</span>
                        </div>
                        {hasSpecificWeeklyComment ? (
                          <p className="text-rose-800 mt-1 font-medium bg-white/90 p-2.5 rounded-lg border border-rose-200 whitespace-pre-wrap">
                            <strong className="block text-[11px] text-rose-700 font-bold mb-0.5">指示コメント:</strong>
                            {rawWeeklyRemandComment}
                          </p>
                        ) : (
                          <p className="text-rose-700/90 mt-1 italic bg-white/60 p-2 rounded border border-rose-100">
                            ※上長からの個別コメントはありません。内容を確認・修正のうえ「修正・再提出」を行ってください。
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Card Content Grid */}
                  <div className="p-5 sm:p-6 space-y-5">
                    {/* 1. 今週の業務内容 */}
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <Briefcase className="w-4 h-4 text-indigo-600" />
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                          今週の業務内容
                        </h4>
                      </div>
                      <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/80 p-4 rounded-xl border border-slate-200/70 font-sans">
                        {report.tasks || '業務内容の記載なし'}
                      </div>
                    </div>

                    {/* 2. 成果・気づき & 課題・問題点 (2カラムグリッド) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <div className="flex items-center gap-2 mb-2">
                          <Lightbulb className="w-4 h-4 text-emerald-600" />
                          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            成果・気づき
                          </h4>
                        </div>
                        <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-emerald-50/40 p-3.5 rounded-xl border border-emerald-200/60 min-h-[72px]">
                          {report.results || '特になし'}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center gap-2 mb-2">
                          <AlertCircle className="w-4 h-4 text-rose-600" />
                          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            課題・問題点
                          </h4>
                        </div>
                        <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-rose-50/40 p-3.5 rounded-xl border border-rose-200/60 min-h-[72px]">
                          {report.issues || '特になし'}
                        </div>
                      </div>
                    </div>

                    {/* 3. 継続案件 & 来週の予定 (2カラムグリッド) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* 継続案件 */}
                      <div>
                        <div className="flex items-center gap-2 mb-2">
                          <Bookmark className="w-4 h-4 text-sky-600" />
                          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            継続案件
                          </h4>
                        </div>
                        <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-sky-50/40 p-3.5 rounded-xl border border-sky-200/60 min-h-[64px]">
                          {report.ongoingProjects || '特になし'}
                        </div>
                      </div>

                      {/* 来週の予定 */}
                      <div>
                        <div className="flex items-center gap-2 mb-2">
                          <TrendingUp className="w-4 h-4 text-violet-600" />
                          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            来週の予定
                          </h4>
                        </div>
                        <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-violet-50/40 p-3.5 rounded-xl border border-violet-200/60 min-h-[64px]">
                          {report.tomorrowPlan || '特になし'}
                        </div>
                      </div>
                    </div>

                    {/* 上長確認・フィードバック欄 */}
                    {report.status === 'reviewed' && report.feedbackComment && (
                      <div className="mt-4 p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl">
                        <div className="flex items-center gap-2 mb-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span className="text-xs font-bold text-emerald-900">
                            上長フィードバック・確認済
                          </span>
                          {report.reviewedAt && (
                            <span className="text-[10px] text-emerald-600 font-medium ml-auto">
                              {new Date(report.reviewedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-emerald-950 whitespace-pre-wrap leading-relaxed">
                          {report.feedbackComment}
                        </div>
                      </div>
                    )}

                    {/* 上長確認アクションボタン (要確認の場合) */}
                    {isPendingMyReview && (
                      <div className="mt-4 p-4 bg-amber-50/80 border border-amber-200 rounded-xl flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2 text-amber-900 text-xs font-medium">
                          <UserCheck className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>部下から提出された週報です。確認とコメントを行ってください。</span>
                        </div>
                        <button
                          onClick={() => {
                            setReviewingReport(report);
                            setReviewFeedback('');
                          }}
                          className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition-colors shadow-xs shrink-0 flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          確認・コメントする
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredReports.length > visibleReportCount && (
              <div className="pt-2 pb-4 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleReportCount(prev => prev + 20)}
                  className="px-6 py-2.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer"
                >
                  さらに表示する（残り {filteredReports.length - visibleReportCount} 件）
                </button>
              </div>
            )}
            </>
          ))}
        </div>
      </div>

      {/* Creation & Edit Modal (週報専用) */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">
                    {editingReportId ? '週報の編集' : '新規 週報の作成'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    今週の業務成果や課題、継続案件をまとめ、上長へ報告・提出します
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setIsModalOpen(false)} 
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <div className="p-6 overflow-y-auto space-y-5">
              {/* Meta Selector Grid (対象週・部署) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                {/* 1. 対象週 */}
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    対象週 <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formWeekStart}
                    onChange={e => setFormWeekStart(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer"
                  >
                    {weekOptions.map(w => (
                      <option key={w.start} value={w.start}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 2. 所属部署 */}
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    部署 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formDepartment}
                    onChange={e => setFormDepartment(e.target.value)}
                    placeholder="例: 総務、営業、保守、工務"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* 報告先上長選択 */}
              <div className="bg-indigo-50/50 p-4 rounded-xl border border-indigo-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <UserCheck className="w-5 h-5 text-indigo-600" />
                  <div>
                    <div className="text-xs font-bold text-indigo-950">報告先上長</div>
                    <div className="text-[11px] text-indigo-600">提出時に選択した上司へ通知が届き、確認・フィードバックが行われます</div>
                  </div>
                </div>
                <select
                  value={formSupervisorId}
                  onChange={e => setFormSupervisorId(e.target.value)}
                  className="px-3 py-2 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 min-w-[200px] cursor-pointer"
                >
                  <option value="">（上長を選択）</option>
                  {supervisorCandidates.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.department || u.division || '所属'} / {u.position || '役職なし'})
                    </option>
                  ))}
                </select>
              </div>

              {/* 1. 今週の業務内容 */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 flex flex-wrap items-center justify-between gap-1">
                  <span className="flex items-center gap-2">
                    <span>今週の業務内容 <span className="text-rose-500">*</span></span>
                    <VoiceInputButton
                      currentValue={formTasks}
                      onValueChange={setFormTasks}
                      size="xs"
                      label="音声入力"
                      variant="subtle"
                      title="今週の業務内容を音声で入力（クリックで開始/停止）"
                    />
                  </span>
                  <span className="text-[11px] text-slate-400 font-normal">箇条書きで実施事項・進捗を記入</span>
                </label>
                <textarea 
                  rows={4} 
                  value={formTasks} 
                  onChange={e => setFormTasks(e.target.value)} 
                  placeholder="・〇〇案件の提案書作成および顧客訪問&#10;・定期点検スケジューラーの確認・調整（3件）&#10;・全社月次報告資料のとりまとめ" 
                  required
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-sm font-sans"
                />
              </div>

              {/* 2. 成果・気づき & 課題・問題点 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>成果・気づき</span>
                    <VoiceInputButton
                      currentValue={formResults}
                      onValueChange={setFormResults}
                      size="xs"
                      variant="ghost"
                      title="成果・気づきを音声入力"
                    />
                  </label>
                  <textarea 
                    rows={3} 
                    value={formResults} 
                    onChange={e => setFormResults(e.target.value)} 
                    placeholder="今週得られた成果、改善点、工夫したポイントなど" 
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>課題・問題点</span>
                    <VoiceInputButton
                      currentValue={formIssues}
                      onValueChange={setFormIssues}
                      size="xs"
                      variant="ghost"
                      title="課題・問題点を音声入力"
                    />
                  </label>
                  <textarea 
                    rows={3} 
                    value={formIssues} 
                    onChange={e => setFormIssues(e.target.value)} 
                    placeholder="直面している課題、上長のサポートが必要な事項など" 
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-sm"
                  />
                </div>
              </div>

              {/* 3. 継続案件 & 来週の予定 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>継続案件</span>
                    <VoiceInputButton
                      currentValue={formOngoingProjects}
                      onValueChange={setFormOngoingProjects}
                      size="xs"
                      variant="ghost"
                      title="継続案件を音声入力"
                    />
                  </label>
                  <textarea 
                    rows={2} 
                    value={formOngoingProjects} 
                    onChange={e => setFormOngoingProjects(e.target.value)} 
                    placeholder="進行中のプロジェクトや来週以降も続く継続タスク" 
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>来週の予定</span>
                    <VoiceInputButton
                      currentValue={formTomorrowPlan}
                      onValueChange={setFormTomorrowPlan}
                      size="xs"
                      variant="ghost"
                      title="来週の予定を音声入力"
                    />
                  </label>
                  <textarea 
                    rows={2} 
                    value={formTomorrowPlan} 
                    onChange={e => setFormTomorrowPlan(e.target.value)} 
                    placeholder="来週予定している主要なタスクや目標" 
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <button 
                type="button" 
                onClick={() => setIsModalOpen(false)} 
                className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs sm:text-sm font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                {editingReportId && (
                  <button 
                    type="button" 
                    onClick={() => handleSaveReport('draft', true)}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg text-xs sm:text-sm font-semibold hover:bg-amber-100 transition-colors shadow-xs cursor-pointer"
                    title="現在の入力内容をもとに、別の新しい下書きとして複製保存します"
                  >
                    <Copy className="w-4 h-4 text-amber-700" />
                    コピーを保存
                  </button>
                )}
                <button 
                  type="button" 
                  onClick={() => handleSaveReport('draft', false)}
                  className="flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg text-xs sm:text-sm font-semibold hover:bg-slate-50 transition-colors shadow-xs cursor-pointer"
                  title={editingReportId ? "現在の週報を上書き保存します" : "下書きとして新規保存します"}
                >
                  <Save className="w-4 h-4 text-slate-500" />
                  下書き保存
                </button>
                <button 
                  type="button" 
                  onClick={() => handleSaveReport('submitted', false)}
                  className="flex items-center gap-1.5 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs sm:text-sm font-bold transition-colors shadow-sm shadow-indigo-200 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  上長に提出
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Weekly Report Detail View Modal */}
      {viewingReport && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
            {/* Header */}
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-xs">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-slate-900 text-base">
                      {viewingReport.weekLabel || (viewingReport.weekStartDate ? `${viewingReport.weekStartDate} 週` : '週報詳細')}
                    </h3>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      viewingReport.status === 'reviewed'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : viewingReport.status === 'submitted'
                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                        : 'bg-slate-100 text-slate-700 border border-slate-200'
                    }`}>
                      {viewingReport.status === 'reviewed' ? '確認済' : viewingReport.status === 'submitted' ? '確認待ち' : '下書き'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    作成者:{' '}
                    <button
                      type="button"
                      onClick={() => triggerOpenUserModal(viewingReport.author || (viewingReport as any).authorId || (viewingReport as any).authorName)}
                      className="text-slate-800 hover:text-indigo-600 hover:underline font-semibold transition-colors cursor-pointer"
                      title="作成者の社員詳細を表示"
                    >
                      {viewingReport.author?.name || (viewingReport as any).authorName || '不明'}
                    </button>
                    {viewingReport.department ? ` (${viewingReport.department})` : ''}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setViewingReport(null)} 
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="p-6 overflow-y-auto space-y-5">
              {/* Meta information bar */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500 block text-[11px]">提出・登録日時:</span>
                  <span className="font-bold text-slate-800">
                    {viewingReport.submittedAt || viewingReport.createdAt ? new Date(viewingReport.submittedAt || viewingReport.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未提出'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">報告先上長:</span>
                  <button
                    type="button"
                    onClick={() => {
                      const sup = viewingReport.supervisor || viewingReport.supervisorId;
                      if (sup) triggerOpenUserModal(sup);
                    }}
                    className="font-bold text-indigo-900 hover:text-indigo-600 hover:underline transition-colors cursor-pointer"
                    title="報告先上長の社員詳細を表示"
                  >
                    {viewingReport.supervisor?.name || (supervisorCandidates.find(u => u.id === viewingReport.supervisorId)?.name) || '指定なし'}
                  </button>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">確認日時:</span>
                  <span className="font-bold text-emerald-800">
                    {viewingReport.reviewedAt ? new Date(viewingReport.reviewedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未確認'}
                  </span>
                </div>
              </div>

              {/* 1. 今週の業務内容 */}
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <Briefcase className="w-4 h-4 text-indigo-600" />
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    今週の業務内容
                  </h4>
                </div>
                <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/80 p-4 rounded-xl border border-slate-200/70 font-sans">
                  {viewingReport.tasks || '業務内容の記載なし'}
                </div>
              </div>

              {/* 2. 成果・気づき & 課題・問題点 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <Lightbulb className="w-4 h-4 text-emerald-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      成果・気づき
                    </h4>
                  </div>
                  <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-emerald-50/40 p-3.5 rounded-xl border border-emerald-200/60 min-h-[72px]">
                    {viewingReport.results || '特になし'}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <AlertCircle className="w-4 h-4 text-rose-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      課題・問題点
                    </h4>
                  </div>
                  <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-rose-50/40 p-3.5 rounded-xl border border-rose-200/60 min-h-[72px]">
                    {viewingReport.issues || '特になし'}
                  </div>
                </div>
              </div>

              {/* 3. 継続案件 & 来週の予定 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <Bookmark className="w-4 h-4 text-sky-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      継続案件
                    </h4>
                  </div>
                  <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-sky-50/40 p-3.5 rounded-xl border border-sky-200/60 min-h-[64px]">
                    {viewingReport.ongoingProjects || '特になし'}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <TrendingUp className="w-4 h-4 text-violet-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      来週の予定
                    </h4>
                  </div>
                  <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-violet-50/40 p-3.5 rounded-xl border border-violet-200/60 min-h-[64px]">
                    {viewingReport.tomorrowPlan || '特になし'}
                  </div>
                </div>
              </div>

              {/* 上長フィードバック */}
              {viewingReport.feedbackComment && (
                <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl">
                  <div className="flex items-center gap-2 mb-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-bold text-emerald-900">
                      上長フィードバック・確認コメント
                    </span>
                    {viewingReport.reviewedAt && (
                      <span className="text-[10px] text-emerald-600 font-medium ml-auto">
                        {new Date(viewingReport.reviewedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-emerald-950 whitespace-pre-wrap leading-relaxed">
                    {viewingReport.feedbackComment}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <button 
                type="button" 
                onClick={() => setViewingReport(null)} 
                className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs sm:text-sm font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
              >
                閉じる
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* 上長確認・承認ボタン */}
                {((viewingReport.supervisorId || viewingReport.supervisor?.id) === currentUser.id || currentUser.isAdmin) && viewingReport.status === 'submitted' && (
                  <button
                    type="button"
                    onClick={() => {
                      const rep = viewingReport;
                      setViewingReport(null);
                      setReviewingReport(rep);
                      setReviewFeedback(rep.feedbackComment || '');
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs sm:text-sm font-bold transition-colors shadow-xs cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    確認・承認する
                  </button>
                )}

                {/* 作成者編集ボタン（下書き時のみ編集可能） */}
                {((viewingReport.author?.id || (viewingReport as any).authorId) === currentUser.id || currentUser.isAdmin) && viewingReport.status === 'draft' && (
                  <button
                    type="button"
                    onClick={() => {
                      const rep = viewingReport;
                      setViewingReport(null);
                      handleOpenEditModal(rep);
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs sm:text-sm font-bold transition-colors shadow-xs cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                    開く・編集
                  </button>
                )}

                {/* コピーして作成ボタン */}
                {((viewingReport.author?.id || (viewingReport as any).authorId) === currentUser.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      const rep = viewingReport;
                      setViewingReport(null);
                      handleDuplicateReport(rep);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-amber-300 text-amber-900 rounded-lg text-xs sm:text-sm font-semibold hover:bg-amber-50 transition-colors shadow-xs cursor-pointer"
                  >
                    <Copy className="w-4 h-4 text-amber-700" />
                    コピーして作成
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Review Modal for Supervisor */}
      {reviewingReport && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-6 py-4 bg-amber-50 border-b border-amber-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <UserCheck className="w-5 h-5 text-amber-600" />
                <h3 className="font-bold text-amber-950 text-base">
                  週報の確認とフィードバック
                </h3>
              </div>
              <button 
                onClick={() => setReviewingReport(null)} 
                className="text-amber-800/60 hover:text-amber-950 p-1 rounded-lg hover:bg-amber-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* レポート概要ヘッダー */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500">提出者:</span>
                    <button
                      type="button"
                      onClick={() => triggerOpenUserModal(reviewingReport.author || (reviewingReport as any).authorId || (reviewingReport as any).authorName)}
                      className="font-bold text-slate-800 hover:text-indigo-600 hover:underline text-sm transition-colors cursor-pointer"
                      title="提出者の社員詳細を表示"
                    >
                      {reviewingReport.author?.name || (reviewingReport as any).authorName || '不明'} 
                      {reviewingReport.department || reviewingReport.author?.department ? ` (${reviewingReport.department || reviewingReport.author?.department})` : ''}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500">対象週:</span>
                    <span className="font-bold text-indigo-900 bg-indigo-50 px-2.5 py-0.5 rounded-md border border-indigo-100">
                      {reviewingReport.weekLabel || reviewingReport.weekStartDate}
                    </span>
                  </div>
                </div>
                {reviewingReport.submittedAt && (
                  <div className="text-[11px] text-slate-500 text-right pt-1 border-t border-slate-200/60">
                    提出日時: {new Date(reviewingReport.submittedAt).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </div>
                )}
              </div>

              {/* 提出内容表示セクション */}
              <div className="space-y-4 border-b border-slate-200 pb-5">
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-slate-400" />
                  提出された週報の内容
                </h4>

                {/* 1. 今週の業務内容 */}
                <div>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <Briefcase className="w-4 h-4 text-indigo-600" />
                    <span className="text-xs font-bold text-slate-800">今週の業務内容</span>
                  </div>
                  <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-200/80 font-sans">
                    {reviewingReport.tasks || '（記載なし）'}
                  </div>
                </div>

                {/* 2. 成果・気づき & 課題・問題点 */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <Lightbulb className="w-4 h-4 text-emerald-600" />
                      <span className="text-xs font-bold text-slate-800">成果・気づき</span>
                    </div>
                    <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-emerald-50/40 p-3 rounded-xl border border-emerald-200/60 min-h-[64px]">
                      {reviewingReport.results || '（特になし）'}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <AlertCircle className="w-4 h-4 text-rose-600" />
                      <span className="text-xs font-bold text-slate-800">課題・問題点</span>
                    </div>
                    <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-rose-50/40 p-3 rounded-xl border border-rose-200/60 min-h-[64px]">
                      {reviewingReport.issues || '（特になし）'}
                    </div>
                  </div>
                </div>

                {/* 3. 継続案件 & 来週の予定 */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <Bookmark className="w-4 h-4 text-sky-600" />
                      <span className="text-xs font-bold text-slate-800">継続案件</span>
                    </div>
                    <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-sky-50/40 p-3 rounded-xl border border-sky-200/60 min-h-[56px]">
                      {reviewingReport.ongoingProjects || '（特になし）'}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <TrendingUp className="w-4 h-4 text-violet-600" />
                      <span className="text-xs font-bold text-slate-800">来週の予定</span>
                    </div>
                    <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-violet-50/40 p-3 rounded-xl border border-violet-200/60 min-h-[56px]">
                      {reviewingReport.tomorrowPlan || '（特になし）'}
                    </div>
                  </div>
                </div>
              </div>

              {/* フィードバックコメント入力 */}
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    上長コメント・指示事項 (任意)
                  </span>
                  <VoiceInputButton
                    currentValue={reviewFeedback}
                    onValueChange={setReviewFeedback}
                    size="xs"
                    label="音声入力"
                    variant="subtle"
                    title="上長コメントを音声で入力（クリックで開始/停止）"
                  />
                </label>
                <textarea
                  rows={4}
                  value={reviewFeedback}
                  onChange={e => setReviewFeedback(e.target.value)}
                  placeholder="労いの言葉や指示事項、アドバイスを入力してください（提出者へ通知されます）"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-sm font-sans"
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                disabled={isSubmittingReview}
                onClick={handleExecuteWeeklyRemand}
                className="flex items-center gap-1.5 px-4 py-2 bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-lg text-xs font-bold transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
                title="週報を作成者に差し戻します（下書きに戻る）"
              >
                <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                <span>差し戻し</span>
              </button>
              <div className="flex items-center gap-2">
                <button 
                  type="button" 
                  onClick={() => setReviewingReport(null)} 
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  キャンセル
                </button>
                <button 
                  type="button" 
                  disabled={isSubmittingReview}
                  onClick={handleExecuteReview}
                  className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {isSubmittingReview ? '送信中...' : '確認済にして返信する'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingReport && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
            <div className="px-6 py-4 bg-rose-50 border-b border-rose-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-rose-600 flex items-center justify-center text-white">
                  <Trash2 className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-rose-950 text-base">
                  週報の削除確認
                </h3>
              </div>
              <button 
                onClick={() => setDeletingReport(null)} 
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-3">
              <p className="text-sm font-semibold text-slate-800">
                この週報を削除してもよろしいですか？
              </p>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 space-y-1">
                <div><span className="font-semibold text-slate-500">対象週:</span> {deletingReport.weekLabel || deletingReport.weekStartDate || '週報'}</div>
                <div><span className="font-semibold text-slate-500">投稿者:</span> {deletingReport.author?.name || (deletingReport as any).authorName || '不明'}</div>
                <div className="line-clamp-2 text-slate-500 mt-1"><span className="font-semibold text-slate-500">内容:</span> {deletingReport.tasks}</div>
              </div>
              <p className="text-xs text-rose-600 font-medium">
                ※この操作は取り消せません。サーバーおよび画面から完全に消去されます。
              </p>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3">
              <button 
                type="button" 
                onClick={() => setDeletingReport(null)} 
                className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button 
                type="button" 
                disabled={isDeleting}
                onClick={async () => {
                  if (!onDeleteReport || !deletingReport) return;
                  setIsDeleting(true);
                  try {
                    await onDeleteReport(deletingReport.id);
                  } catch (err) {
                    console.error('Delete error:', err);
                  } finally {
                    setIsDeleting(false);
                    setDeletingReport(null);
                  }
                }}
                className="flex items-center gap-1.5 px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition-colors shadow-sm shadow-rose-200 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {isDeleting ? '削除中...' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        {...confirmModal}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Award,
  Search,
  Plus,
  RefreshCw,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Paperclip,
  Shield,
  SlidersHorizontal,
  Edit2,
  Users,
  User as UserIcon,
  Layers,
  Building2,
  ArrowUpDown,
  Lock,
  Info,
  X,
  Printer,
} from 'lucide-react';
import { API_BASE_URL } from '../config/api';
import { DivisionMaster, OfficeMaster, User } from '../types';
import {
  QualificationExpiryAlertLevel,
  QualificationMaster,
  QualificationStatus,
  UserQualification,
} from '../types/qualifications';
import {
  formatDateJp,
  isQualificationManager,
  normalizeQualificationMaster,
  normalizeUserQualification,
} from '../utils/qualificationUtils';
import {
  doesUserMatchDivision,
  doesUserMatchOffice,
  getUserDivisionName,
  getUserOfficeName,
} from '../utils/masterResolver';
import { getAvatarUrl, handleAvatarError } from '../utils/avatar';
import {
  QualificationFormModal,
  QualificationFormValues,
} from './qualifications/QualificationFormModal';
import { QualificationDetailModal } from './qualifications/QualificationDetailModal';
import {
  QualificationMasterFormValues,
  QualificationMasterModal,
} from './qualifications/QualificationMasterModal';
import { QualificationCertificatePrintModal } from './qualifications/QualificationCertificatePrintModal';

interface QualificationsProps {
  currentUser: User;
  allUsers: User[];
  offices: OfficeMaster[];
  divisions: DivisionMaster[];
  onAlertsChanged?: (alertCount: number) => void;
}

type ViewTab = 'ledger' | 'mine' | 'masters';
type AlertFilter = 'all' | 'alerts_only' | 'expired' | 'within_30' | 'within_90';
type SortKey = 'expiry_asc' | 'user_asc' | 'qualification_asc' | 'acquired_desc';

export const Qualifications: React.FC<QualificationsProps> = ({
  currentUser,
  allUsers,
  offices,
  divisions,
  onAlertsChanged,
}) => {
  const canManage = useMemo(() => isQualificationManager(currentUser), [currentUser]);
  const [activeView, setActiveView] = useState<ViewTab>(() => (canManage ? 'ledger' : 'mine'));

  const [records, setRecords] = useState<UserQualification[]>([]);
  const [masters, setMasters] = useState<QualificationMaster[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [backendNotReady, setBackendNotReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters (Ledger)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMasterId, setSelectedMasterId] = useState('all');
  const [selectedOfficeId, setSelectedOfficeId] = useState('all');
  const [selectedDivisionId, setSelectedDivisionId] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState<'all' | QualificationStatus>('all');
  const [alertFilter, setAlertFilter] = useState<AlertFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('expiry_asc');

  // Master tab filters
  const [masterSearch, setMasterSearch] = useState('');
  const [showInactiveMasters, setShowInactiveMasters] = useState(false);

  // Modals
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<UserQualification | null>(null);
  const [isFormSubmitting, setIsFormSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [isMasterModalOpen, setIsMasterModalOpen] = useState(false);
  const [editingMaster, setEditingMaster] = useState<QualificationMaster | null>(null);
  const [isMasterSubmitting, setIsMasterSubmitting] = useState(false);
  const [masterFormError, setMasterFormError] = useState<string | null>(null);

  // Certificate PDF Print (single & batch)
  const [selectedPrintIds, setSelectedPrintIds] = useState<string[]>([]);
  const [printTargetRecords, setPrintTargetRecords] = useState<UserQualification[]>([]);

  // If user permission changes from manager to non-manager, enforce personal view
  useEffect(() => {
    if (!canManage && activeView !== 'mine') {
      setActiveView('mine');
    }
  }, [canManage, activeView]);

  const userMap = useMemo(() => {
    const map = new Map<string, User>();
    allUsers.forEach((u) => map.set(String(u.id), u));
    if (currentUser?.id && !map.has(String(currentUser.id))) {
      map.set(String(currentUser.id), currentUser);
    }
    return map;
  }, [allUsers, currentUser]);

  const masterMap = useMemo(() => {
    const map = new Map<string, QualificationMaster>();
    masters.forEach((m) => map.set(String(m.id), m));
    return map;
  }, [masters]);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 4500);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const fetchAllData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    setBackendNotReady(false);
    try {
      const mastersUrl = canManage
        ? `${API_BASE_URL}/qualification-masters?includeInactive=true`
        : `${API_BASE_URL}/qualification-masters`;
      const [recRes, masterRes] = await Promise.all([
        fetch(`${API_BASE_URL}/qualifications`),
        fetch(mastersUrl),
      ]);

      if (recRes.status === 404 || masterRes.status === 404) {
        setBackendNotReady(true);
        setRecords([]);
        setMasters([]);
        onAlertsChanged?.(0);
        return;
      }

      if (!recRes.ok) {
        const err = await recRes.json().catch(() => ({}));
        throw new Error(err.error || `資格台帳の取得に失敗しました (${recRes.status})`);
      }
      if (!masterRes.ok) {
        const err = await masterRes.json().catch(() => ({}));
        throw new Error(err.error || `資格マスタの取得に失敗しました (${masterRes.status})`);
      }

      const recJson = await recRes.json();
      const masterJson = await masterRes.json();

      const rawRecs = Array.isArray(recJson) ? recJson : Array.isArray(recJson?.items) ? recJson.items : [];
      const rawMasters = Array.isArray(masterJson) ? masterJson : Array.isArray(masterJson?.items) ? masterJson.items : [];

      const normalizedRecs = rawRecs.map(normalizeUserQualification);
      const normalizedMasters = rawMasters.map(normalizeQualificationMaster);

      setRecords(normalizedRecs);
      setMasters(normalizedMasters);

      const alertTotal = normalizedRecs.filter(
        (r) =>
          r.status !== 'suspended' &&
          (r.expiryAlertLevel === 'expired' ||
            r.expiryAlertLevel === 'within_30' ||
            r.expiryAlertLevel === 'within_90')
      ).length;
      onAlertsChanged?.(alertTotal);
      window.dispatchEvent(new CustomEvent('qualifications_updated', { detail: { alertCount: alertTotal } }));
    } catch (err: any) {
      setLoadError(err?.message || '資格データの読み込み中にエラーが発生しました。');
    } finally {
      setIsLoading(false);
    }
  }, [canManage, onAlertsChanged]);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  // Enrich records with latest master & holder display info
  const enrichedRecords = useMemo(() => {
    return records.map((r) => {
      const m = masterMap.get(r.qualificationId);
      return {
        ...r,
        qualificationName: r.qualificationName || m?.name || '未設定',
        qualificationCategory: r.qualificationCategory || m?.category || '',
        qualificationIssuer: r.qualificationIssuer || m?.issuer || '',
        hasExpiry: r.hasExpiry !== undefined ? r.hasExpiry : m?.hasExpiry,
        renewalNote: r.renewalNote || m?.renewalNote || '',
      };
    });
  }, [records, masterMap]);

  // Personal records
  const myRecords = useMemo(() => {
    return enrichedRecords
      .filter((r) => String(r.userId) === String(currentUser.id))
      .sort((a, b) => {
        const aDays = a.daysUntilExpiry ?? Number.MAX_SAFE_INTEGER;
        const bDays = b.daysUntilExpiry ?? Number.MAX_SAFE_INTEGER;
        if (aDays !== bDays) return aDays - bDays;
        return (a.qualificationName || '').localeCompare(b.qualificationName || '', 'ja');
      });
  }, [enrichedRecords, currentUser.id]);

  // Alert summaries (current view scope: all for manager ledger, mine for personal view)
  const alertSummarySource = activeView === 'mine' || !canManage ? myRecords : enrichedRecords;
  const alertCounts = useMemo(() => {
    let expired = 0;
    let within30 = 0;
    let within90 = 0;
    for (const r of alertSummarySource) {
      if (r.status === 'suspended') continue;
      if (r.expiryAlertLevel === 'expired') expired += 1;
      else if (r.expiryAlertLevel === 'within_30') within30 += 1;
      else if (r.expiryAlertLevel === 'within_90') within90 += 1;
    }
    return {
      expired,
      within30,
      within90,
      total: expired + within30 + within90,
    };
  }, [alertSummarySource]);

  const filteredLedgerRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = enrichedRecords.filter((r) => {
      const holder = userMap.get(r.userId);
      if (selectedMasterId !== 'all' && r.qualificationId !== selectedMasterId) {
        return false;
      }
      if (selectedOfficeId !== 'all') {
        if (!holder || !doesUserMatchOffice(holder, selectedOfficeId, offices)) return false;
      }
      if (selectedDivisionId !== 'all') {
        if (!holder || !doesUserMatchDivision(holder, selectedDivisionId, divisions)) return false;
      }
      if (selectedStatus !== 'all' && r.status !== selectedStatus) {
        return false;
      }
      if (alertFilter === 'alerts_only') {
        if (
          r.status === 'suspended' ||
          !(
            r.expiryAlertLevel === 'expired' ||
            r.expiryAlertLevel === 'within_30' ||
            r.expiryAlertLevel === 'within_90'
          )
        ) {
          return false;
        }
      } else if (alertFilter === 'expired') {
        if (r.expiryAlertLevel !== 'expired') return false;
      } else if (alertFilter === 'within_30') {
        if (r.expiryAlertLevel !== 'within_30') return false;
      } else if (alertFilter === 'within_90') {
        if (r.expiryAlertLevel !== 'within_90') return false;
      }

      if (q) {
        const holderName = (holder?.name || '').toLowerCase();
        const holderKana = (holder?.kanaName || '').toLowerCase();
        const qualName = (r.qualificationName || '').toLowerCase();
        const qualCat = (r.qualificationCategory || '').toLowerCase();
        const certNum = (r.certificateNumber || '').toLowerCase();
        const notes = (r.notes || '').toLowerCase();
        if (
          !holderName.includes(q) &&
          !holderKana.includes(q) &&
          !qualName.includes(q) &&
          !qualCat.includes(q) &&
          !certNum.includes(q) &&
          !notes.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'expiry_asc') {
        const aScore =
          a.status === 'suspended'
            ? Number.MAX_SAFE_INTEGER
            : a.daysUntilExpiry ?? Number.MAX_SAFE_INTEGER - 1;
        const bScore =
          b.status === 'suspended'
            ? Number.MAX_SAFE_INTEGER
            : b.daysUntilExpiry ?? Number.MAX_SAFE_INTEGER - 1;
        if (aScore !== bScore) return aScore - bScore;
        return (a.qualificationName || '').localeCompare(b.qualificationName || '', 'ja');
      }
      if (sortBy === 'user_asc') {
        const aName = userMap.get(a.userId)?.name || a.userId;
        const bName = userMap.get(b.userId)?.name || b.userId;
        const cmp = aName.localeCompare(bName, 'ja');
        if (cmp !== 0) return cmp;
        return (a.qualificationName || '').localeCompare(b.qualificationName || '', 'ja');
      }
      if (sortBy === 'qualification_asc') {
        const cmp = (a.qualificationName || '').localeCompare(b.qualificationName || '', 'ja');
        if (cmp !== 0) return cmp;
        const aName = userMap.get(a.userId)?.name || a.userId;
        const bName = userMap.get(b.userId)?.name || b.userId;
        return aName.localeCompare(bName, 'ja');
      }
      // acquired_desc
      const aAcq = a.acquiredDate || '';
      const bAcq = b.acquiredDate || '';
      return bAcq.localeCompare(aAcq);
    });
    return sorted;
  }, [
    enrichedRecords,
    userMap,
    selectedMasterId,
    selectedOfficeId,
    selectedDivisionId,
    selectedStatus,
    alertFilter,
    searchQuery,
    sortBy,
    offices,
    divisions,
  ]);

  const selectedPrintIdSet = useMemo(() => new Set(selectedPrintIds), [selectedPrintIds]);

  const selectedLedgerRecords = useMemo(
    () => filteredLedgerRecords.filter((r) => selectedPrintIdSet.has(r.id)),
    [filteredLedgerRecords, selectedPrintIdSet]
  );

  const isAllFilteredSelected =
    filteredLedgerRecords.length > 0 &&
    selectedLedgerRecords.length === filteredLedgerRecords.length;

  const toggleSelectPrintId = (id: string) => {
    setSelectedPrintIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (isAllFilteredSelected) {
      const visibleIds = new Set(filteredLedgerRecords.map((r) => r.id));
      setSelectedPrintIds((prev) => prev.filter((id) => !visibleIds.has(id)));
    } else {
      const merged = new Set(selectedPrintIds);
      filteredLedgerRecords.forEach((r) => merged.add(r.id));
      setSelectedPrintIds(Array.from(merged));
    }
  };

  const handleOpenBatchPrint = () => {
    const targets =
      selectedLedgerRecords.length > 0 ? selectedLedgerRecords : filteredLedgerRecords;
    if (targets.length === 0) return;
    setPrintTargetRecords(targets);
  };

  const filteredMasters = useMemo(() => {
    const q = masterSearch.trim().toLowerCase();
    return [...masters]
      .filter((m) => (showInactiveMasters ? true : m.isActive))
      .filter((m) => {
        if (!q) return true;
        return (
          m.name.toLowerCase().includes(q) ||
          (m.category || '').toLowerCase().includes(q) ||
          (m.issuer || '').toLowerCase().includes(q) ||
          (m.renewalNote || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name, 'ja'));
  }, [masters, masterSearch, showInactiveMasters]);

  const selectedRecord = useMemo(
    () => (selectedRecordId ? enrichedRecords.find((r) => r.id === selectedRecordId) || null : null),
    [selectedRecordId, enrichedRecords]
  );

  // CRUD Handlers
  const handleSaveRecord = async (values: QualificationFormValues, newFiles: File[]) => {
    setIsFormSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        userId: values.userId,
        qualificationId: values.qualificationId,
        certificateNumber: values.certificateNumber || null,
        acquiredDate: values.acquiredDate || null,
        expiryDate: values.expiryDate || null,
        status: values.status,
        storageLocation: values.storageLocation || null,
        notes: values.notes || null,
      };

      const url = editingRecord
        ? `${API_BASE_URL}/qualifications/${encodeURIComponent(editingRecord.id)}`
        : `${API_BASE_URL}/qualifications`;
      const res = await fetch(url, {
        method: editingRecord ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `保存に失敗しました (${res.status})`);
      }
      const savedRaw = await res.json();
      const savedId = String(savedRaw?.id || editingRecord?.id || '');

      if (savedId && newFiles.length > 0) {
        const formData = new FormData();
        newFiles.forEach((f) => formData.append('files', f));
        const uploadRes = await fetch(
          `${API_BASE_URL}/qualifications/${encodeURIComponent(savedId)}/files`,
          {
            method: 'POST',
            body: formData,
          }
        );
        if (!uploadRes.ok) {
          const uErr = await uploadRes.json().catch(() => ({}));
          throw new Error(
            `台帳は保存されましたが、写しのアップロードに失敗しました: ${uErr.error || uploadRes.status}`
          );
        }
      }

      setIsFormOpen(false);
      setEditingRecord(null);
      await fetchAllData();
      showToast('success', editingRecord ? '保有資格レコードを更新しました。' : '保有資格を台帳に登録しました。');
    } catch (err: any) {
      setFormError(err?.message || '保存中にエラーが発生しました。');
    } finally {
      setIsFormSubmitting(false);
    }
  };

  const handleDeleteRecord = async (record: UserQualification) => {
    const res = await fetch(
      `${API_BASE_URL}/qualifications/${encodeURIComponent(record.id)}`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `無効化に失敗しました (${res.status})`);
    }
    setSelectedRecordId(null);
    await fetchAllData();
    showToast('success', '台帳レコードを無効化し、紐づく写しファイルを完全削除しました。');
  };

  const handleUploadFiles = async (recordId: string, files: File[]) => {
    const formData = new FormData();
    files.forEach((f) => formData.append('files', f));
    const res = await fetch(
      `${API_BASE_URL}/qualifications/${encodeURIComponent(recordId)}/files`,
      { method: 'POST', body: formData }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `アップロードに失敗しました (${res.status})`);
    }
    await fetchAllData();
    showToast('success', `${files.length}件の資格証の写しをアップロードしました。`);
  };

  const handleReplaceFile = async (recordId: string, fileId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(
      `${API_BASE_URL}/qualifications/${encodeURIComponent(recordId)}/files/${encodeURIComponent(fileId)}`,
      { method: 'PUT', body: formData }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `差し替えに失敗しました (${res.status})`);
    }
    await fetchAllData();
    showToast('success', '資格証の写しを差し替え、旧ファイルをサーバーから完全削除しました。');
  };

  const handleDeleteFile = async (recordId: string, fileId: string) => {
    const res = await fetch(
      `${API_BASE_URL}/qualifications/${encodeURIComponent(recordId)}/files/${encodeURIComponent(fileId)}`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `削除に失敗しました (${res.status})`);
    }
    await fetchAllData();
    showToast('success', '資格証の写しをサーバーから完全削除しました。');
  };

  const handleSaveMaster = async (values: QualificationMasterFormValues) => {
    setIsMasterSubmitting(true);
    setMasterFormError(null);
    try {
      const url = editingMaster
        ? `${API_BASE_URL}/qualification-masters/${encodeURIComponent(editingMaster.id)}`
        : `${API_BASE_URL}/qualification-masters`;
      const res = await fetch(url, {
        method: editingMaster ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `資格マスタの保存に失敗しました (${res.status})`);
      }
      setIsMasterModalOpen(false);
      setEditingMaster(null);
      await fetchAllData();
      showToast('success', editingMaster ? '資格マスタを更新しました。' : '新しい資格マスタを登録しました。');
    } catch (err: any) {
      setMasterFormError(err?.message || '資格マスタの保存中にエラーが発生しました。');
    } finally {
      setIsMasterSubmitting(false);
    }
  };

  const renderStatusPill = (record: UserQualification) => {
    if (record.status === 'suspended') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-300 whitespace-nowrap">
          停止・失効
        </span>
      );
    }
    const level: QualificationExpiryAlertLevel = record.expiryAlertLevel || 'valid';
    if (level === 'expired') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300 whitespace-nowrap">
          <AlertTriangle className="w-3 h-3" />
          期限切れ
        </span>
      );
    }
    if (level === 'within_30') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-orange-100 text-orange-800 border border-orange-300 whitespace-nowrap">
          <Clock className="w-3 h-3" />
          残{record.daysUntilExpiry}日
        </span>
      );
    }
    if (level === 'within_90') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
          <Clock className="w-3 h-3" />
          残{record.daysUntilExpiry}日
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
        <CheckCircle2 className="w-3 h-3" />
        有効
      </span>
    );
  };

  const getRowHighlightClass = (record: UserQualification) => {
    if (record.status === 'suspended') return 'bg-slate-50/70 text-slate-500';
    if (record.expiryAlertLevel === 'expired') {
      return 'bg-rose-50/60 hover:bg-rose-50 border-l-4 border-l-rose-500';
    }
    if (record.expiryAlertLevel === 'within_30') {
      return 'bg-orange-50/55 hover:bg-orange-50 border-l-4 border-l-orange-500';
    }
    if (record.expiryAlertLevel === 'within_90') {
      return 'bg-amber-50/50 hover:bg-amber-50 border-l-4 border-l-amber-400';
    }
    return 'bg-white hover:bg-slate-50/90 border-l-4 border-l-transparent';
  };

  const hasActiveLedgerFilters =
    searchQuery.trim() !== '' ||
    selectedMasterId !== 'all' ||
    selectedOfficeId !== 'all' ||
    selectedDivisionId !== 'all' ||
    selectedStatus !== 'all' ||
    alertFilter !== 'all';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      {/* Top Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center shrink-0">
              <Award className="w-6 h-6 text-emerald-700" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-extrabold text-slate-900">資格管理</h1>
                {canManage ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200 whitespace-nowrap">
                    <Shield className="w-3 h-3" />
                    資格管理者モード
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                    <Lock className="w-3 h-3" />
                    本人のみ閲覧可能
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {canManage
                  ? '全社員の保有資格台帳・資格証の写し・有効期限アラート・資格マスタを一元管理します'
                  : 'ご自身の保有資格・有効期限・資格証の写しを確認できます（他社員の資格情報は表示されません）'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchAllData}
              disabled={isLoading}
              className="px-3 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>再読込</span>
            </button>

            {canManage && activeView === 'masters' && (
              <button
                type="button"
                onClick={() => {
                  setEditingMaster(null);
                  setMasterFormError(null);
                  setIsMasterModalOpen(true);
                }}
                className="px-4 py-2 text-xs font-extrabold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>資格マスタを追加</span>
              </button>
            )}

            {canManage && activeView !== 'masters' && (
              <button
                type="button"
                onClick={() => {
                  setEditingRecord(null);
                  setFormError(null);
                  setIsFormOpen(true);
                }}
                className="px-4 py-2 text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>保有資格を登録</span>
              </button>
            )}
          </div>
        </div>

        {/* View Switcher (Managers only) */}
        {canManage && (
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl w-fit flex-wrap">
            <button
              type="button"
              onClick={() => setActiveView('ledger')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeView === 'ledger'
                  ? 'bg-white text-emerald-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>資格台帳（全社員）</span>
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-100 text-slate-700">
                {records.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('mine')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeView === 'mine'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>自分の資格</span>
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-100 text-slate-700">
                {myRecords.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('masters')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeView === 'masters'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>資格マスタ管理</span>
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-100 text-slate-700">
                {masters.filter((m) => m.isActive).length}
              </span>
            </button>
          </div>
        )}

        {/* Toast */}
        {toastMessage && (
          <div
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-3 border ${
              toastMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {toastMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{toastMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Backend not ready notice */}
      {backendNotReady && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-start gap-3">
          <Info className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-amber-900">
            <h2 className="font-extrabold text-sm">バックエンド API（/api/qualifications）の準備待ちです</h2>
            <p className="leading-relaxed">
              フロントエンド画面は導入済みです。バックエンド側（Antigravity向け構築指示書に基づく DB テーブル作成・API モジュール追加・サーバー再起動）が完了すると、自動的に資格台帳・写しの管理が利用できるようになります。
            </p>
          </div>
        </div>
      )}

      {/* Generic Error */}
      {loadError && !backendNotReady && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs font-bold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* In-App Expiry Alert Banner (Both General Users & Managers) */}
      {!backendNotReady && activeView !== 'masters' && alertCounts.total > 0 && (
        <div className="bg-white rounded-2xl border border-amber-300 border-l-4 border-l-amber-500 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-amber-700" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                {activeView === 'mine' || !canManage
                  ? `ご自身の資格に有効期限アラートが ${alertCounts.total} 件あります`
                  : `有効期限切れ・90日以内の資格が計 ${alertCounts.total} 件あります`}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                期限切れ {alertCounts.expired}件 ／ 30日以内 {alertCounts.within30}件 ／ 31〜90日以内 {alertCounts.within90}件（日本標準時 JST 基準）
              </p>
            </div>
          </div>

          {activeView === 'ledger' && canManage && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAlertFilter(alertFilter === 'alerts_only' ? 'all' : 'alerts_only')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                  alertFilter === 'alerts_only'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                }`}
              >
                要対応すべて ({alertCounts.total})
              </button>
              {alertCounts.expired > 0 && (
                <button
                  type="button"
                  onClick={() => setAlertFilter(alertFilter === 'expired' ? 'all' : 'expired')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    alertFilter === 'expired'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                  }`}
                >
                  期限切れ ({alertCounts.expired})
                </button>
              )}
              {alertCounts.within30 > 0 && (
                <button
                  type="button"
                  onClick={() => setAlertFilter(alertFilter === 'within_30' ? 'all' : 'within_30')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    alertFilter === 'within_30'
                      ? 'bg-orange-600 text-white border-orange-600'
                      : 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100'
                  }`}
                >
                  30日以内 ({alertCounts.within30})
                </button>
              )}
              {alertCounts.within90 > 0 && (
                <button
                  type="button"
                  onClick={() => setAlertFilter(alertFilter === 'within_90' ? 'all' : 'within_90')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    alertFilter === 'within_90'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  90日以内 ({alertCounts.within90})
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 1: LEDGER (Managers Only) */}
      {canManage && activeView === 'ledger' && !backendNotReady && (
        <div className="space-y-4">
          {/* Search & Filter Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2.5">
              {/* Keyword */}
              <div className="relative xl:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="資格名・社員氏名・資格番号・備考で検索..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white"
                />
              </div>

              {/* Qualification Master */}
              <select
                value={selectedMasterId}
                onChange={(e) => setSelectedMasterId(e.target.value)}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="all">すべての資格（保有者検索）</option>
                {masters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({records.filter((r) => r.qualificationId === m.id).length}名)
                  </option>
                ))}
              </select>

              {/* Office */}
              <select
                value={selectedOfficeId}
                onChange={(e) => setSelectedOfficeId(e.target.value)}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="all">すべての拠点</option>
                {offices.map((o) => (
                  <option key={o.id} value={String(o.id)}>
                    {o.name}
                  </option>
                ))}
              </select>

              {/* Division */}
              <select
                value={selectedDivisionId}
                onChange={(e) => setSelectedDivisionId(e.target.value)}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="all">すべての部署</option>
                {divisions.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value as 'all' | QualificationStatus)}
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                >
                  <option value="all">状態: すべて</option>
                  <option value="valid">有効のみ</option>
                  <option value="expired">期限切れのみ</option>
                  <option value="suspended">停止・失効のみ</option>
                </select>

                <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                  >
                    <option value="expiry_asc">有効期限が近い順</option>
                    <option value="user_asc">氏名順</option>
                    <option value="qualification_asc">資格名順</option>
                    <option value="acquired_desc">取得日が新しい順</option>
                  </select>
                </div>

                {hasActiveLedgerFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedMasterId('all');
                      setSelectedOfficeId('all');
                      setSelectedDivisionId('all');
                      setSelectedStatus('all');
                      setAlertFilter('all');
                    }}
                    className="px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-rose-700 bg-slate-100 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    絞り込みをクリア
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedLedgerRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPrintIds([])}
                    className="px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    選択解除 ({selectedLedgerRecords.length})
                  </button>
                )}
                {filteredLedgerRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenBatchPrint}
                    className="px-3 py-1.5 text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>
                      {selectedLedgerRecords.length > 0
                        ? `選択した ${selectedLedgerRecords.length} 件を確認書PDF出力`
                        : `表示中の ${filteredLedgerRecords.length} 件を一括PDF出力`}
                    </span>
                  </button>
                )}
                <span className="text-xs font-bold text-slate-500 whitespace-nowrap">
                  表示件数: <span className="text-slate-900">{filteredLedgerRecords.length}</span> / {records.length} 件
                </span>
              </div>
            </div>
          </div>

          {/* Ledger Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {isLoading ? (
              <div className="p-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
                <span>資格台帳を読み込み中...</span>
              </div>
            ) : filteredLedgerRecords.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <Award className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-600">
                  {records.length === 0
                    ? '保有資格がまだ登録されていません'
                    : '条件に一致する保有資格が見つかりません'}
                </p>
                <p className="text-xs text-slate-400">
                  {records.length === 0
                    ? '先に「資格マスタ管理」から資格を登録し、「保有資格を登録」から追加してください。'
                    : '検索条件やフィルタを変更して再度お試しください。'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-600">
                    <tr>
                      <th className="py-3 pl-4 pr-2 w-10 text-center whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={isAllFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          title="表示中のレコードをすべて選択 / 解除"
                          className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                        />
                      </th>
                      <th className="py-3 px-4 whitespace-nowrap">保有者</th>
                      <th className="py-3 px-3 whitespace-nowrap">資格名</th>
                      <th className="py-3 px-3 whitespace-nowrap">資格番号</th>
                      <th className="py-3 px-3 whitespace-nowrap">取得日</th>
                      <th className="py-3 px-3 whitespace-nowrap">有効期限</th>
                      <th className="py-3 px-3 whitespace-nowrap text-center">状態</th>
                      <th className="py-3 px-3 whitespace-nowrap text-center">写し</th>
                      <th className="py-3 px-3 whitespace-nowrap text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredLedgerRecords.map((r) => {
                      const holder = userMap.get(r.userId);
                      const offName = holder ? getUserOfficeName(holder, offices) : '';
                      const divName = holder ? getUserDivisionName(holder, divisions) : '';
                      const fileCount = r.files?.length || 0;
                      return (
                        <tr
                          key={r.id}
                          onClick={() => setSelectedRecordId(r.id)}
                          className={`cursor-pointer transition-colors ${getRowHighlightClass(r)}`}
                        >
                          <td
                            className="py-3 pl-4 pr-2 text-center whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={selectedPrintIdSet.has(r.id)}
                              onChange={() => toggleSelectPrintId(r.id)}
                              aria-label={`${holder?.name || r.userId} ${r.qualificationName} を一括出力対象に選択`}
                              className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              {holder ? (
                                <img
                                  src={getAvatarUrl(holder.avatarUrl)}
                                  alt={holder.name}
                                  onError={handleAvatarError}
                                  className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-slate-200 shrink-0" />
                              )}
                              <div>
                                <div className="font-extrabold text-slate-900">
                                  {holder?.name || r.userId}
                                </div>
                                {(offName || divName) && (
                                  <div className="text-[11px] text-slate-500 flex items-center gap-1">
                                    {offName && (
                                      <span className="inline-flex items-center gap-0.5">
                                        <Building2 className="w-2.5 h-2.5" />
                                        {offName}
                                      </span>
                                    )}
                                    {offName && divName && <span>/</span>}
                                    {divName && (
                                      <span className="inline-flex items-center gap-0.5">
                                        <Layers className="w-2.5 h-2.5" />
                                        {divName}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 min-w-[200px]">
                            <div className="font-extrabold text-slate-900">{r.qualificationName}</div>
                            {(r.qualificationCategory || r.qualificationIssuer) && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[260px]">
                                {[r.qualificationCategory, r.qualificationIssuer].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-700 whitespace-nowrap">
                            {r.certificateNumber || '—'}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {formatDateJp(r.acquiredDate)}
                          </td>
                          <td className="py-3 px-3 font-mono whitespace-nowrap">
                            <span
                              className={`font-bold ${
                                r.expiryAlertLevel === 'expired'
                                  ? 'text-rose-700'
                                  : r.expiryAlertLevel === 'within_30'
                                  ? 'text-orange-700'
                                  : r.expiryAlertLevel === 'within_90'
                                  ? 'text-amber-700'
                                  : 'text-slate-700'
                              }`}
                            >
                              {r.expiryDate ? formatDateJp(r.expiryDate) : '期限なし'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {renderStatusPill(r)}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {fileCount > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                <Paperclip className="w-3 h-3" />
                                {fileCount}
                              </span>
                            ) : (
                              <span className="text-slate-300 text-[11px]">なし</span>
                            )}
                          </td>
                          <td
                            className="py-3 px-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPrintTargetRecords([r])}
                                className="px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                title="確認書 PDF を出力"
                              >
                                <Printer className="w-3 h-3" />
                                確認書
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRecord(r);
                                  setFormError(null);
                                  setIsFormOpen(true);
                                }}
                                className="px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:text-indigo-700 bg-slate-100 hover:bg-indigo-50 border border-slate-200 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Edit2 className="w-3 h-3" />
                                編集
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: MY QUALIFICATIONS (General Users + Managers' Personal Tab) */}
      {(activeView === 'mine' || !canManage) && !backendNotReady && (
        <div className="space-y-4">
          {isLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
              <span>保有資格を読み込み中...</span>
            </div>
          ) : myRecords.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
              <Award className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                登録されているご自身の保有資格はありません
              </p>
              <p className="text-xs text-slate-500">
                新しい資格を取得・更新された場合は、総務・資格管理者へご共有ください。
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-slate-200 px-4 py-2.5 shadow-xs">
                <span className="text-xs font-bold text-slate-600">
                  保有資格: <span className="text-slate-900">{myRecords.length}</span> 件
                </span>
                <button
                  type="button"
                  onClick={() => setPrintTargetRecords(myRecords)}
                  className="px-3 py-1.5 text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>自分の資格を一括PDF出力 ({myRecords.length}件)</span>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myRecords.map((r) => {
                const fileCount = r.files?.length || 0;
                const borderAccent =
                  r.expiryAlertLevel === 'expired'
                    ? 'border-l-rose-500 border-rose-200 bg-rose-50/30'
                    : r.expiryAlertLevel === 'within_30'
                    ? 'border-l-orange-500 border-orange-200 bg-orange-50/30'
                    : r.expiryAlertLevel === 'within_90'
                    ? 'border-l-amber-400 border-amber-200 bg-amber-50/25'
                    : 'border-l-emerald-500 border-slate-200 bg-white';
                return (
                  <div
                    key={r.id}
                    onClick={() => setSelectedRecordId(r.id)}
                    className={`rounded-2xl border border-l-4 p-4 shadow-xs hover:shadow-sm transition-all cursor-pointer space-y-3 ${borderAccent}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-slate-900 truncate">
                          {r.qualificationName}
                        </h3>
                        {(r.qualificationCategory || r.qualificationIssuer) && (
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {[r.qualificationCategory, r.qualificationIssuer].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                      {renderStatusPill(r)}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-white/80 rounded-xl p-2.5 border border-slate-200/70">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 block">取得日</span>
                        <span className="font-mono font-bold text-slate-800">
                          {formatDateJp(r.acquiredDate)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 block">有効期限</span>
                        <span className="font-mono font-bold text-slate-800">
                          {r.expiryDate ? formatDateJp(r.expiryDate) : '期限なし'}
                        </span>
                      </div>
                      {r.certificateNumber && (
                        <div className="col-span-2 pt-1 border-t border-slate-100">
                          <span className="text-[10px] font-bold text-slate-400 block">資格番号</span>
                          <span className="font-mono text-slate-700">{r.certificateNumber}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs pt-1">
                      <span className="inline-flex items-center gap-1 font-bold text-indigo-700">
                        <Paperclip className="w-3.5 h-3.5" />
                        写し {fileCount}件
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPrintTargetRecords([r]);
                          }}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Printer className="w-3 h-3" />
                          確認書 PDF
                        </button>
                        <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">
                          詳細 →
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: QUALIFICATION MASTERS (Managers Only) */}
      {canManage && activeView === 'masters' && !backendNotReady && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={masterSearch}
                onChange={(e) => setMasterSearch(e.target.value)}
                placeholder="資格名・分類・発行機関・更新要件で検索..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showInactiveMasters}
                onChange={(e) => setShowInactiveMasters(e.target.checked)}
                className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500 cursor-pointer"
              />
              <span>無効化されたマスタも表示</span>
            </label>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {filteredMasters.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <Award className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-600">資格マスタが登録されていません</p>
                <p className="text-xs text-slate-400">
                  右上の「資格マスタを追加」から自社で管理する資格を登録してください。
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-600">
                    <tr>
                      <th className="py-3 px-4 whitespace-nowrap">資格名</th>
                      <th className="py-3 px-3 whitespace-nowrap">分類</th>
                      <th className="py-3 px-3 whitespace-nowrap">発行機関</th>
                      <th className="py-3 px-3 whitespace-nowrap text-center">有効期限</th>
                      <th className="py-3 px-3 whitespace-nowrap text-center">保有者数</th>
                      <th className="py-3 px-3">更新要件メモ</th>
                      <th className="py-3 px-3 whitespace-nowrap text-center">状態</th>
                      <th className="py-3 px-4 whitespace-nowrap text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredMasters.map((m) => {
                      const holderCount = records.filter((r) => r.qualificationId === m.id).length;
                      return (
                        <tr
                          key={m.id}
                          className={m.isActive ? 'hover:bg-slate-50' : 'bg-slate-50/70 text-slate-400'}
                        >
                          <td className="py-3 px-4 font-extrabold text-slate-900 whitespace-nowrap">
                            {m.name}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {m.category ? (
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">
                                {m.category}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600 max-w-[200px] truncate">
                            {m.issuer || '—'}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {m.hasExpiry ? (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                あり
                              </span>
                            ) : (
                              <span className="text-slate-400">なし</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedMasterId(m.id);
                                setActiveView('ledger');
                              }}
                              className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 cursor-pointer"
                            >
                              {holderCount}名
                            </button>
                          </td>
                          <td className="py-3 px-3 text-slate-600 max-w-[260px] truncate">
                            {m.renewalNote || '—'}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {m.isActive ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                有効
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                無効
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMaster(m);
                                setMasterFormError(null);
                                setIsMasterModalOpen(true);
                              }}
                              className="px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:text-indigo-700 bg-slate-100 hover:bg-indigo-50 border border-slate-200 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              編集
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Detail Modal */}
      <QualificationDetailModal
        record={selectedRecord}
        master={selectedRecord ? masterMap.get(selectedRecord.qualificationId) : null}
        holder={selectedRecord ? userMap.get(selectedRecord.userId) : null}
        allUsers={allUsers}
        offices={offices}
        divisions={divisions}
        canManage={canManage}
        onClose={() => setSelectedRecordId(null)}
        onEdit={(rec) => {
          setSelectedRecordId(null);
          setEditingRecord(rec);
          setFormError(null);
          setIsFormOpen(true);
        }}
        onPrintCertificate={(rec) => setPrintTargetRecords([rec])}
        onDeleteRecord={handleDeleteRecord}
        onUploadFiles={handleUploadFiles}
        onReplaceFile={handleReplaceFile}
        onDeleteFile={handleDeleteFile}
      />

      {/* Register / Edit Modal */}
      {canManage && (
        <QualificationFormModal
          isOpen={isFormOpen}
          editingRecord={editingRecord}
          masters={masters}
          allUsers={allUsers}
          offices={offices}
          divisions={divisions}
          isSubmitting={isFormSubmitting}
          errorMessage={formError}
          onClose={() => {
            setIsFormOpen(false);
            setEditingRecord(null);
          }}
          onSubmit={handleSaveRecord}
        />
      )}

      {/* Master Create / Edit Modal */}
      {canManage && (
        <QualificationMasterModal
          isOpen={isMasterModalOpen}
          editingMaster={editingMaster}
          isSubmitting={isMasterSubmitting}
          errorMessage={masterFormError}
          onClose={() => {
            setIsMasterModalOpen(false);
            setEditingMaster(null);
          }}
          onSubmit={handleSaveMaster}
        />
      )}

      {/* Certificate PDF / Print Modal (Single & Batch) */}
      <QualificationCertificatePrintModal
        isOpen={printTargetRecords.length > 0}
        records={printTargetRecords}
        masters={masters}
        allUsers={allUsers}
        offices={offices}
        divisions={divisions}
        onClose={() => setPrintTargetRecords([])}
      />
    </motion.div>
  );
};

import React, { useState, useEffect, useMemo } from 'react';
import { X, Search, Database, Layers, Calendar, User as UserIcon, Plus, Trash2, CheckCircle2, AlertCircle, RefreshCw, MapPin, Building, FileText, ExternalLink, ChevronDown, ChevronRight, Lock } from 'lucide-react';
import { Site, SiteMainPart, SiteSubPart, ExternalSiteLookupResult } from '../../types/site';
import { User } from '../../types';
import { API_BASE_URL } from '../../config/api';
import { normalizeDrawingPath, validateAndResolveDrawingPath } from './SiteDetailModal';
import {
  expandExternalSitePayload,
  deriveInventoryPartStatus,
  normalizeExternalDate,
  groupSubPartsByFitting,
  normalizeFittingKey,
  getFittingLabel,
  SubPartFittingGroup,
  normalizeSiteCodeList,
  buildScopedFittingKey,
  hasMultipleSourceSiteCodes,
  SITE_CODE_PATTERN,
} from '../../utils/siteUtils';

interface SiteFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newSite: Site) => void;
  currentUser: User;
  allUsers: User[];
}

export const SiteFormModal: React.FC<SiteFormModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  currentUser,
  allUsers
}) => {
  // 検索・外部在庫DB連携ステート
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<ExternalSiteLookupResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // フォームステート
  const [siteCode, setSiteCode] = useState('');
  const [additionalSiteCodes, setAdditionalSiteCodes] = useState<string[]>([]);
  const [newExtraCodeInput, setNewExtraCodeInput] = useState('');
  const [extraCodeError, setExtraCodeError] = useState<string | null>(null);
  const [siteName, setSiteName] = useState('');
  const [egCount, setEgCount] = useState<number>(1);
  const [customerName, setCustomerName] = useState('');
  const [address, setAddress] = useState('');
  const [orderNo, setOrderNo] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [constructionDate, setConstructionDate] = useState('');
  const [primaryWorkerId, setPrimaryWorkerId] = useState<string>(currentUser.id);
  const [notes, setNotes] = useState('');
  const [drawingUrl, setDrawingUrl] = useState('');
  const [drawings, setDrawings] = useState<string[]>([]);
  const [isDragOverDrawing, setIsDragOverDrawing] = useState(false);
  const [drawingErrorModal, setDrawingErrorModal] = useState<string | null>(null);

  // 主要部品リスト (1台ずつ展開)
  const [mainParts, setMainParts] = useState<SiteMainPart[]>([]);

  // 付属部品 (在庫DBから取得・都度参照用プレビュー)
  const [subPartsPreview, setSubPartsPreview] = useState<SiteSubPart[]>([]);
  const [expandedSubPreviewGroups, setExpandedSubPreviewGroups] = useState<Record<string, boolean>>({});
  const allFormSiteCodes = useMemo(
    () => normalizeSiteCodeList([siteCode, ...additionalSiteCodes]),
    [siteCode, additionalSiteCodes]
  );
  const scopeSubByCode = useMemo(
    () => hasMultipleSourceSiteCodes(mainParts, subPartsPreview),
    [mainParts, subPartsPreview]
  );
  const subPartPreviewGroups = useMemo(
    () => groupSubPartsByFitting(subPartsPreview, mainParts),
    [subPartsPreview, mainParts]
  );
  const unmatchedSubPreviewGroups = useMemo(
    () => subPartPreviewGroups.filter((g) => !g.matchedMainPart),
    [subPartPreviewGroups]
  );
  const mainPartSubPreviewByIdx = useMemo(() => {
    const map = new Map<number, SubPartFittingGroup>();
    const byKey = new Map(subPartPreviewGroups.filter((g) => g.matchedMainPart).map((g) => [g.key, g]));
    const assignedKeys = new Set<string>();
    mainParts.forEach((mp, idx) => {
      const rawFit = String(mp.fittingNo || '').trim() || getFittingLabel(mp, idx, mainParts.length);
      const key = buildScopedFittingKey(normalizeFittingKey(rawFit), mp.sourceSiteCode, scopeSubByCode);
      if (key && byKey.has(key) && !assignedKeys.has(key)) {
        assignedKeys.add(key);
        map.set(idx, byKey.get(key)!);
      }
    });
    return map;
  }, [mainParts, subPartPreviewGroups, scopeSubByCode]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // モーダルオープン時の初期化
  useEffect(() => {
    if (isOpen) {
      setSearchQuery('');
      setSearchResults([]);
      setSearchError(null);
      setImportNotice(null);
      setSiteCode('');
      setAdditionalSiteCodes([]);
      setNewExtraCodeInput('');
      setExtraCodeError(null);
      setSiteName('');
      setEgCount(1);
      setCustomerName('');
      setAddress('');
      setOrderNo('');
      setStartDate('');
      setEndDate('');
      setConstructionDate('');
      setPrimaryWorkerId(currentUser.id);
      setNotes('');
      setDrawingUrl('');
      setDrawings([]);
      setMainParts([]);
      setSubPartsPreview([]);
      setSubmitError(null);
    }
  }, [isOpen, currentUser.id]);

  if (!isOpen) return null;

  // 在庫DBから現場を検索 (プロキシ or 直API)
  const handleSearchExternal = async () => {
    if (!searchQuery.trim()) return;
    setIsSearching(true);
    setSearchError(null);

    try {
      // 1. プロキシAPI (/api/sites/lookup/external) 経由で安全に通信
      const res = await fetch(`${API_BASE_URL}/sites/lookup/external?q=${encodeURIComponent(searchQuery.trim())}&limit=10`);
      if (res.ok) {
        const json = await res.json();
        const rawResults = Array.isArray(json.data) ? json.data : (Array.isArray(json.sites) ? json.sites : (Array.isArray(json) ? json : []));
        
        // ★重要: code/siteCode, name/siteName, period/scheduledStartDate の差異を吸収して正規化
        const results: ExternalSiteLookupResult[] = rawResults.map((item: any) => {
          const c = String(item.code || item.siteCode || '').trim();
          const n = String(item.name || item.siteName || '').trim();
          const period = String(item.period || '').trim();
          let sStart = item.scheduledStartDate || '';
          let sEnd = item.scheduledEndDate || '';
          if (period && (!sStart || !sEnd)) {
            const pParts = period.split(/[～~-]/);
            if (pParts[0]) sStart = pParts[0].trim().replace(/\//g, '-');
            if (pParts[1]) sEnd = pParts[1].trim().replace(/\//g, '-');
          }

          return {
            ...item,
            code: c,
            siteCode: c,
            name: n,
            siteName: n,
            egCount: typeof item.egCount === 'number' ? item.egCount : (parseInt(item.egCount, 10) || 0),
            customerName: item.customerName || item.customer || '',
            address: item.address || '',
            orderNo: item.drawingNo || item.orderNo || '',
            period: period,
            scheduledStartDate: sStart,
            scheduledEndDate: sEnd
          };
        });

        setSearchResults(results);
        if (results.length === 0) {
          setSearchError('該当する現場が見つかりませんでした。');
        }
      } else {
        throw new Error(`検索に失敗しました (${res.status})`);
      }
    } catch (err: any) {
      console.warn('External search error, trying direct or fallback:', err);
      setSearchError('在庫DBからの取得に失敗しました。現場名・図面番号のみで先行登録することも可能です。');
    } finally {
      setIsSearching(false);
    }
  };

  // 現場コード指定で詳細・部品を取得してフォームに展開（2件目以降のコードは追加現場コードとして部品を追記）
  const handleSelectExternalSite = async (item: ExternalSiteLookupResult) => {
    setIsSearching(true);
    setSearchError(null);
    setImportNotice(null);

    const targetCode = (item.code || item.siteCode || '').trim().toUpperCase();

    try {
      let detailData: any = item;
      if (targetCode) {
        const res = await fetch(`${API_BASE_URL}/sites/lookup/external?code=${encodeURIComponent(targetCode)}`);
        if (res.ok) {
          const json = await res.json();
          if (json.data) {
            detailData = Array.isArray(json.data) ? json.data[0] : json.data;
          } else if (json.site) {
            detailData = json.site;
          }
          if (json.isFallback && detailData && typeof detailData === 'object') {
            detailData.isFallback = true;
          }
        }
      }

      const expanded = expandExternalSitePayload(detailData, {
        defaultConstructionDate: constructionDate || startDate || '',
        sourceSiteCode: targetCode,
      });

      if (expanded.isFallback) {
        setSearchError(`現場コード「${targetCode}」の在庫データを外部DBから取得できませんでした（通信未接続または未登録）。`);
        return;
      }

      const resolvedCode = (expanded.siteCode || targetCode).trim().toUpperCase();
      const currentPrimary = siteCode.trim().toUpperCase();
      const isAddingSecondOrMore = Boolean(currentPrimary && resolvedCode && currentPrimary !== resolvedCode);
      const isAlreadyInAdditional = additionalSiteCodes.some((c) => c.toLowerCase() === resolvedCode.toLowerCase());

      // 先行入力済みの現場名・図面番号・取引先・住所がある場合は保持し、未入力項目を在庫DBで補完
      if (!currentPrimary && resolvedCode) {
        setSiteCode(resolvedCode);
      } else if (isAddingSecondOrMore && !isAlreadyInAdditional) {
        setAdditionalSiteCodes((prev) => normalizeSiteCodeList([...prev, resolvedCode]).filter((c) => c !== currentPrimary));
      }

      if (expanded.siteName) {
        setSiteName(prev => prev.trim() ? prev : expanded.siteName);
      }
      if (expanded.customerName) {
        setCustomerName(prev => prev.trim() ? prev : expanded.customerName);
      }
      if (expanded.address) {
        setAddress(prev => prev.trim() ? prev : expanded.address);
      }
      if (expanded.orderNo) {
        setOrderNo(prev => prev.trim() ? prev : expanded.orderNo);
      }

      if (expanded.startDate) {
        setStartDate(prev => prev || expanded.startDate);
        setConstructionDate(prev => prev || expanded.startDate);
      }
      if (expanded.endDate) {
        setEndDate(prev => prev || expanded.endDate);
      }
      if (expanded.drawingUrl) {
        setDrawingUrl(prev => prev || expanded.drawingUrl);
      }

      if (!currentPrimary) {
        setMainParts(expanded.mainParts);
        setSubPartsPreview(expanded.subParts);
        setEgCount(expanded.egCount > 0 ? expanded.egCount : Math.max(expanded.mainParts.length, 1));
      } else {
        // 既存コードの再取込または追加コードの追記: 対象コード由来の部品のみ差し替え/末尾追加し、他コードの部品を保持
        const targetLower = resolvedCode.toLowerCase();
        const isPrimaryRefresh = currentPrimary.toLowerCase() === targetLower;
        const belongsToTarget = (src?: string) => {
          const s = (src || '').trim().toLowerCase();
          if (s) return s === targetLower;
          return isPrimaryRefresh;
        };

        const retainedMain = mainParts.filter((mp) => !belongsToTarget(mp.sourceSiteCode));
        const retainedSub = subPartsPreview.filter((sp) => !belongsToTarget(sp.sourceSiteCode));
        const nextMains = [...retainedMain, ...expanded.mainParts];
        const nextSubs = [...retainedSub, ...expanded.subParts];
        setMainParts(nextMains);
        setSubPartsPreview(nextSubs);
        setEgCount(Math.max(nextMains.length, 1));
      }

      setSearchResults([]); // 検索リストを閉じる
      setImportNotice(
        isAddingSecondOrMore && !isAlreadyInAdditional
          ? `追加現場コード「${resolvedCode}」の在庫情報（主要部品 ${expanded.mainParts.length}台 / 付属部品 ${expanded.subParts.length}件）を追加取り込みしました。`
          : `現場コード「${resolvedCode}」の在庫情報（主要部品 ${expanded.mainParts.length}台 / 付属部品 ${expanded.subParts.length}件）を取り込みました。`
      );
    } catch (err: any) {
      console.error('Error fetching site detail:', err);
      setSearchError('現場詳細・部品情報の展開に失敗しました。');
    } finally {
      setIsSearching(false);
    }
  };

  // 入力欄の現場コードから直接在庫情報を取込
  const handleImportByDirectCode = async (overrideCode?: string) => {
    const trimmedCode = (overrideCode ?? siteCode).trim();
    if (!trimmedCode) {
      setSearchError('在庫を取り込む現場コードを入力してください。');
      return;
    }
    await handleSelectExternalSite({ code: trimmedCode, siteCode: trimmedCode });
  };

  // 追加現場コード（2件目以降）の手動追加
  const handleAddExtraSiteCode = () => {
    const raw = newExtraCodeInput.trim().toUpperCase();
    if (!raw) return;
    if (!SITE_CODE_PATTERN.test(raw)) {
      setExtraCodeError('形式エラー: アルファベット3文字＋数字3文字＋アルファベット1文字（例: NHQ136A）で入力してください。');
      return;
    }
    if (allFormSiteCodes.some((c) => c.toLowerCase() === raw.toLowerCase())) {
      setExtraCodeError(`現場コード「${raw}」は既に追加されています。`);
      return;
    }
    setExtraCodeError(null);
    if (!siteCode.trim()) {
      setSiteCode(raw);
    } else {
      setAdditionalSiteCodes((prev) => normalizeSiteCodeList([...prev, raw]));
    }
    setNewExtraCodeInput('');
  };

  // 追加現場コードの削除（該当コード由来の部品も取り消し）
  const handleRemoveExtraSiteCode = (codeToRemove: string) => {
    const targetLower = codeToRemove.trim().toLowerCase();
    setAdditionalSiteCodes((prev) => prev.filter((c) => c.toLowerCase() !== targetLower));
    setMainParts((prev) => {
      const next = prev.filter((mp) => (mp.sourceSiteCode || '').trim().toLowerCase() !== targetLower);
      setEgCount(Math.max(next.length, 1));
      return next;
    });
    setSubPartsPreview((prev) =>
      prev.filter((sp) => (sp.sourceSiteCode || '').trim().toLowerCase() !== targetLower)
    );
  };

  // 追加現場コードを代表コード（1件目）へ昇格
  const handlePromoteExtraSiteCode = (codeToPromote: string) => {
    const promoted = codeToPromote.trim().toUpperCase();
    const prevPrimary = siteCode.trim().toUpperCase();
    const rest = additionalSiteCodes.filter((c) => c.toLowerCase() !== promoted.toLowerCase());
    setSiteCode(promoted);
    setAdditionalSiteCodes(normalizeSiteCodeList([prevPrimary, ...rest]).filter((c) => c !== promoted));
  };

  // 主要部品の手動追加
  const handleAddCustomPart = () => {
    setMainParts(prev => {
      const nextIndex = prev.length + 1;
      const nextTotal = Math.max(egCount, nextIndex);
      const updatedPrev = prev.map((p, i) => ({
        ...p,
        originalQuantity: nextTotal,
        unitIndex: p.unitIndex || (i + 1)
      }));
      const newPart: SiteMainPart = {
        id: `part-custom-${Date.now()}`,
        partCode: '',
        partName: '',
        originalQuantity: nextTotal,
        unitIndex: nextIndex,
        quantity: 1,
        unit: '台',
        status: 'waiting_stock',
        workerId: '',
        workerName: ''
      };
      return [...updatedPrev, newPart];
    });
  };

  // 主要部品の更新（入庫日・出庫日の手動編集時はステータスも連動）
  const handleUpdatePart = (index: number, updates: Partial<SiteMainPart>) => {
    setMainParts(prev => {
      const copy = [...prev];
      const current = copy[index];
      const merged: SiteMainPart = { ...current, ...updates };
      if ((updates.inStockDate !== undefined || updates.outStockDate !== undefined) && updates.status === undefined) {
        if (current.status !== 'constructed' && current.status !== 'inspected') {
          merged.status = deriveInventoryPartStatus(merged.inStockDate, merged.outStockDate);
        }
      }
      copy[index] = merged;
      return copy;
    });
  };

  // 主要部品の削除
  const handleRemovePart = (index: number) => {
    setMainParts(prev => prev.filter((_, i) => i !== index));
  };

  // 現場登録の実行（現場コード未定の先行登録も許可）
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteName.trim()) {
      setSubmitError('現場名は必須です。');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    const primaryUser = allUsers.find(u => u.id === primaryWorkerId) || currentUser;
    const finalSiteCodes = normalizeSiteCodeList([siteCode, ...additionalSiteCodes]);

    const payload = {
      siteCode: finalSiteCodes[0] || '',
      siteCodes: finalSiteCodes,
      siteName: siteName.trim(),
      egCount,
      customerName: customerName.trim(),
      address: address.trim(),
      orderNo: orderNo.trim(),
      status: 'not_started',
      startDate: startDate || null,
      endDate: endDate || null,
      constructionDate: constructionDate || startDate || null,
      primaryWorkerId: primaryUser.id,
      primaryWorkerName: primaryUser.name,
      mainParts,
      subPartsCache: subPartsPreview,
      notes: notes.trim(),
      drawingUrl: drawings.length > 0 ? drawings[0] : (drawingUrl.trim() || null),
      drawings: drawings,
      createdById: currentUser.id,
      createdByName: currentUser.name
    };

    try {
      const res = await fetch(`${API_BASE_URL}/sites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `登録に失敗しました (${res.status})`);
      }

      const json = await res.json();
      if (json.success && json.site) {
        onSuccess(json.site);
        onClose();
      } else {
        throw new Error('登録データの取得に失敗しました。');
      }
    } catch (err: any) {
      console.error('Submit site error:', err);
      setSubmitError(err.message || '登録処理中にエラーが発生しました。');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col my-auto animate-in fade-in zoom-in-95 duration-150">
        {/* ヘッダー */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 rounded-t-2xl">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-lg text-slate-900">現場新規登録</h3>
              <p className="text-xs text-slate-500">
                現場名・図面番号での先行登録 または 在庫DBからの参照・部品展開
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-slate-200/70 text-slate-400 hover:text-slate-600 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* コンテンツ本体 */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* 1. 在庫DB 連携検索セクション */}
          <div className="p-4 bg-indigo-50/60 border border-indigo-100 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-indigo-600" />
                在庫データベースから現場情報を自動取得（任意）
              </label>
              <span className="text-[11px] text-indigo-600">
                ※ 現場コード未定の場合は、下の「現場名・図面番号・住所」のみで先行登録できます
              </span>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSearchExternal();
                    }
                  }}
                  placeholder="現場コード（例: NHQ136A）または現場名を入力..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-indigo-200 rounded-lg text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>
              <button
                type="button"
                onClick={handleSearchExternal}
                disabled={isSearching}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
              >
                {isSearching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                検索して取得
              </button>
            </div>

            {searchError && (
              <p className="text-xs text-rose-600 font-medium">{searchError}</p>
            )}
            {importNotice && (
              <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-700 font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{importNotice}</span>
              </div>
            )}

            {/* 検索候補リスト */}
            {searchResults.length > 0 && (
              <div className="bg-white border border-indigo-200 rounded-lg p-2 max-h-48 overflow-y-auto space-y-1 shadow-sm">
                <div className="text-[11px] font-bold text-slate-500 px-2 py-1">
                  該当現場 ({searchResults.length}件) - {siteCode.trim() ? 'クリックで追加現場コードとして取り込み:' : 'クリックで反映:'}
                </div>
                {searchResults.map((res, i) => {
                  const displayCode = res.code || res.siteCode || '';
                  const displayName = res.name || res.siteName || '（名称未設定）';
                  return (
                    <div
                      key={i}
                      onClick={() => handleSelectExternalSite(res)}
                      className="p-2.5 hover:bg-indigo-50/70 rounded-lg cursor-pointer flex items-center justify-between text-xs transition-colors border border-slate-100 hover:border-indigo-200"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {displayCode ? (
                          <a
                            href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(displayCode.trim())}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 font-bold text-indigo-700 hover:text-indigo-950 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded font-mono transition-all cursor-pointer group/candcode"
                            title={`現場コード「${displayCode}」の外部データを新規ウインドウで開く`}
                          >
                            <span>{displayCode}</span>
                            <ExternalLink className="w-2.5 h-2.5 text-indigo-500 group-hover/candcode:text-indigo-800" />
                          </a>
                        ) : (
                          <span className="font-mono text-slate-400 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded text-xs">
                            (コードなし)
                          </span>
                        )}
                        <strong className="text-slate-800">{displayName}</strong>
                        {res.egCount !== undefined && res.egCount > 0 && (
                          <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold">
                            EG: {res.egCount}台
                          </span>
                        )}
                        {res.customerName && (
                          <span className="text-slate-500">({res.customerName})</span>
                        )}
                        {res.period && (
                          <span className="text-slate-400 text-[11px] font-mono">
                            [{res.period}]
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-indigo-600 font-bold shrink-0 ml-2">選択 →</span>
                    </div>
                  );
                })}
              </div>
            )}

          </div>

          {/* 2. 基本情報フォーム */}
          <div className="space-y-4">
            <h4 className="font-bold text-sm text-slate-800 border-b border-slate-200 pb-1.5">
              現場基本情報
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-600">
                    現場コード（代表） <span className="text-[10px] font-normal text-slate-400">(空欄可)</span>
                  </label>
                  {siteCode.trim() && (
                    <a
                      href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(siteCode.trim())}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                      title={`現場コード「${siteCode}」の外部データを確認`}
                    >
                      <span>外部確認</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={siteCode}
                    onChange={(e) => setSiteCode(e.target.value)}
                    placeholder="未定時は空欄 (例: NHQ136A)"
                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-mono font-bold text-slate-800 focus:bg-white focus:ring-1 focus:ring-indigo-500"
                  />
                  {siteCode.trim() && (
                    <button
                      type="button"
                      onClick={() => handleImportByDirectCode()}
                      disabled={isSearching}
                      className="px-2.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold whitespace-nowrap flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                      title="入力した現場コードから在庫DBの部品情報を直接取り込みます"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSearching ? 'animate-spin' : ''}`} />
                      在庫取込
                    </button>
                  )}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  現場名 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={siteName}
                  onChange={(e) => setSiteName(e.target.value)}
                  placeholder="例: 寺岡オートドア 本社新館新築工事"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-800 focus:bg-white focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              {/* 追加現場コード（2件目以降） */}
              <div className="sm:col-span-3 p-3 bg-slate-50/80 border border-slate-200 rounded-xl space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    追加現場コード（2件目以降・任意）
                  </label>
                  <span className="text-[10px] text-slate-500">
                    ※ 複数コードがある場合に追加できます。自主検査書・Excel／CSVでは1件目（代表）のみ出力されます。
                  </span>
                </div>

                {additionalSiteCodes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {additionalSiteCodes.map((code) => (
                      <div
                        key={code}
                        className="inline-flex items-center gap-1.5 px-2 py-1 bg-white border border-indigo-200 rounded-lg text-xs"
                      >
                        <a
                          href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(code)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono font-bold text-indigo-700 hover:underline inline-flex items-center gap-0.5"
                          title={`現場コード「${code}」の外部データを確認`}
                        >
                          <span>{code}</span>
                          <ExternalLink className="w-2.5 h-2.5 text-indigo-400" />
                        </a>
                        <button
                          type="button"
                          onClick={() => handleImportByDirectCode(code)}
                          disabled={isSearching}
                          className="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                          title="この追加コードの在庫部品を取り込み"
                        >
                          在庫取込
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePromoteExtraSiteCode(code)}
                          className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-amber-50 text-slate-600 hover:text-amber-700 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                          title="このコードを代表現場コード（1件目）にする"
                        >
                          代表にする
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveExtraSiteCode(code)}
                          className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="追加コードを解除"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newExtraCodeInput}
                    onChange={(e) => {
                      setNewExtraCodeInput(e.target.value);
                      if (extraCodeError) setExtraCodeError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddExtraSiteCode();
                      }
                    }}
                    placeholder="2件目以降のコードを入力 (例: NHQ137B)"
                    className="w-56 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddExtraSiteCode}
                    disabled={!newExtraCodeInput.trim()}
                    className="px-2.5 py-1.5 bg-white hover:bg-indigo-50 disabled:opacity-50 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>コード追加</span>
                  </button>
                  {newExtraCodeInput.trim() && SITE_CODE_PATTERN.test(newExtraCodeInput.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        const codeToImport = newExtraCodeInput.trim().toUpperCase();
                        setNewExtraCodeInput('');
                        setExtraCodeError(null);
                        handleImportByDirectCode(codeToImport);
                      }}
                      disabled={isSearching}
                      className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Database className="w-3.5 h-3.5" />
                      <span>追加して在庫取込</span>
                    </button>
                  )}
                </div>
                {extraCodeError && (
                  <p className="text-[11px] text-rose-600 font-semibold">{extraCodeError}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  図面番号
                </label>
                <input
                  type="text"
                  value={orderNo}
                  onChange={(e) => setOrderNo(e.target.value)}
                  placeholder="例: DRW-2026-001 / N-26-158S"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-mono text-slate-800 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  元請 / 取引先名
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="例: 株式会社 寺岡建設"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-800 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  EG台数
                </label>
                <input
                  type="number"
                  min="1"
                  value={egCount}
                  onChange={(e) => setEgCount(parseInt(e.target.value, 10) || 1)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-800 focus:bg-white"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  現場住所・施工場所
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="例: 愛知県名古屋市中区栄1-1"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-800 focus:bg-white"
                />
              </div>
            </div>
          </div>

          {/* 3. 工期・施工者設定 */}
          <div className="space-y-4">
            <h4 className="font-bold text-sm text-slate-800 border-b border-slate-200 pb-1.5">
              工期・入力担当者
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  着工日 (開始)
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-800 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  完工予定日 (終了)
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-800 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  主な施工日
                </label>
                <input
                  type="date"
                  value={constructionDate}
                  onChange={(e) => setConstructionDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-800 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  入力担当者
                </label>
                <select
                  value={primaryWorkerId}
                  onChange={(e) => setPrimaryWorkerId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 focus:bg-white"
                >
                  {allUsers.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.name} {u.department ? `(${u.department})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 4. 主要部品（1台ずつ分割展開） */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <div>
                <h4 className="font-bold text-sm text-slate-800 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-indigo-600" />
                  主要部品リスト（1台ずつ分割管理）
                </h4>
                <p className="text-[11px] text-slate-500">
                  ※ 在庫DBで「型番 2台」等と登録されていた場合、1台ごとに分割展開されています。各台の施工日・施工者を個別に管理できます。
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddCustomPart}
                className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                部品を追加
              </button>
            </div>

            {mainParts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                主要部品がまだ登録されていません。「在庫データベースから現場情報を自動取得」するか、「部品を追加」ボタンで追加してください。
              </div>
            ) : (
              <div className="space-y-2">
                {mainParts.map((part, index) => {
                  const attachedPreviewGroup = mainPartSubPreviewByIdx.get(index);
                  const isAttachedPreviewExpanded = attachedPreviewGroup
                    ? Boolean(expandedSubPreviewGroups[attachedPreviewGroup.key])
                    : false;
                  return (
                  <div
                    key={part.id || index}
                    className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1">
                        <div className="flex flex-col items-stretch gap-1 shrink-0 w-20">
                          <div className="relative">
                            <input
                              type="text"
                              value={part.fittingNo || ''}
                              onChange={(e) => handleUpdatePart(index, { fittingNo: e.target.value })}
                              placeholder={part.fittingNo || `AD1`}
                              title="建具番号 (例: AD1, W-1)"
                              className="w-20 px-2 py-1 bg-white border border-indigo-300 rounded text-xs font-bold text-indigo-700 text-center shadow-2xs focus:border-indigo-600 outline-none"
                            />
                            <span className="text-[8px] font-bold text-indigo-500 absolute -top-2 left-1.5 px-0.5 bg-white scale-90 origin-left pointer-events-none">
                              建具
                            </span>
                          </div>
                          {attachedPreviewGroup && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedSubPreviewGroups((prev) => ({
                                  ...prev,
                                  [attachedPreviewGroup.key]: !prev[attachedPreviewGroup.key],
                                }))
                              }
                              className={`w-full px-1 py-0.5 rounded border text-[10px] font-bold flex items-center justify-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                                isAttachedPreviewExpanded
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-white hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border-slate-200 hover:border-indigo-300'
                              }`}
                            >
                              {isAttachedPreviewExpanded ? (
                                <ChevronDown className="w-3 h-3 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3 h-3 shrink-0" />
                              )}
                              <span>付属 {attachedPreviewGroup.counts.total}</span>
                            </button>
                          )}
                        </div>
                        {allFormSiteCodes.length > 1 && part.sourceSiteCode && (
                          <span
                            className="px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 rounded text-[10px] font-mono font-bold text-indigo-700 shrink-0 whitespace-nowrap"
                            title={`取り込み元の現場コード: ${part.sourceSiteCode}`}
                          >
                            {part.sourceSiteCode}
                          </span>
                        )}
                        <input
                          type="text"
                          value={part.partCode}
                          onChange={(e) => handleUpdatePart(index, { partCode: e.target.value })}
                          placeholder="型番 (例: DR-8000)"
                          className="px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-bold text-slate-800 w-36"
                        />
                        <input
                          type="text"
                          value={part.partName}
                          onChange={(e) => handleUpdatePart(index, { partName: e.target.value })}
                          placeholder="品名 (例: 自動ドア駆動装置)"
                          className="px-2.5 py-1 bg-white border border-slate-300 rounded text-xs text-slate-800 flex-1"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemovePart(index)}
                        className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                        title="削除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                      <div>
                        <label className="text-[10px] text-slate-500 font-semibold block">入庫日</label>
                        <input
                          type="date"
                          value={normalizeExternalDate(part.inStockDate) || ''}
                          onChange={(e) => handleUpdatePart(index, { inStockDate: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded text-[11px]"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-500 font-semibold block">出庫日</label>
                        <input
                          type="date"
                          value={normalizeExternalDate(part.outStockDate) || ''}
                          onChange={(e) => handleUpdatePart(index, { outStockDate: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded text-[11px]"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-500 font-semibold block">施工予定日</label>
                        <input
                          type="date"
                          value={part.constructionDate || ''}
                          onChange={(e) => handleUpdatePart(index, { constructionDate: e.target.value })}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded text-[11px]"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-500 font-semibold block">施工担当者</label>
                        <select
                          value={part.workerId || ''}
                          onChange={(e) => {
                            const u = allUsers.find(x => x.id === e.target.value);
                            handleUpdatePart(index, {
                              workerId: e.target.value,
                              workerName: u?.name || ''
                            });
                          }}
                          className="w-full px-2 py-1 bg-white border border-slate-300 rounded text-[11px]"
                        >
                          <option value="">未割当</option>
                          {allUsers.map(u => (
                            <option key={u.id} value={u.id}>{u.name}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-500 font-semibold flex items-center gap-1">
                          <Lock className="w-2.5 h-2.5 text-slate-400" />
                          資材・施工状況（工務日報連動）
                        </label>
                        {(() => {
                          const invStatus = deriveInventoryPartStatus(part.inStockDate, part.outStockDate);
                          return (
                            <div className="w-full px-2 py-1 bg-slate-100 border border-slate-200 rounded text-[11px] font-semibold text-slate-600 flex items-center justify-between gap-1">
                              <span>
                                {invStatus === 'stock_out'
                                  ? '出庫済'
                                  : invStatus === 'stock_in'
                                  ? '入庫済'
                                  : '入庫待ち'}
                              </span>
                              <span className="text-[9px] text-slate-400 font-normal">施工は日報反映</span>
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    {attachedPreviewGroup && isAttachedPreviewExpanded && (
                      <div className="pt-2 border-t border-indigo-100 space-y-1.5">
                        <div className="text-[10px] font-bold text-indigo-700">
                          建具 {attachedPreviewGroup.label} の付属部品（{attachedPreviewGroup.counts.total}点）
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                          {attachedPreviewGroup.items.map((sub, i) => {
                            const specOrCode = (sub.partSpec || sub.partCode || '').trim();
                            const showSpecOrCode = Boolean(specOrCode && specOrCode !== sub.partName);
                            return (
                              <div key={sub.id || `${attachedPreviewGroup.key}-${i}`} className="bg-white p-2 rounded border border-slate-200 text-xs space-y-0.5">
                                <div className="font-bold text-slate-800 leading-snug break-words">{sub.partName}</div>
                                {showSpecOrCode && (
                                  <div className="text-[10px] font-mono text-slate-500 break-all">{specOrCode}</div>
                                )}
                                <div className="text-[10px] text-slate-400">
                                  <span className="text-slate-600 font-medium mr-2">数量: {sub.quantity}{sub.unit}</span>
                                  入庫: {normalizeExternalDate(sub.inStockDate) || '未定'} / 出庫: {normalizeExternalDate(sub.outStockDate) || '未定'}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 5. その他の付属部品プレビュー（建具符号なし・EG対象外） */}
          {unmatchedSubPreviewGroups.length > 0 && (
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">
                  その他の付属部品プレビュー（建具符号なし・EG対象外）
                </span>
                <span className="text-[10px] text-slate-500">
                  ※ 建具に紐づく付属部品は上の各建具から展開できます
                </span>
              </div>
              <div className="space-y-1.5">
                {unmatchedSubPreviewGroups.map((group) => {
                  const isExpanded = Boolean(expandedSubPreviewGroups[group.key]);
                  return (
                    <div key={group.key} className="bg-white rounded-lg border border-slate-200 overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSubPreviewGroups((prev) => ({
                            ...prev,
                            [group.key]: !prev[group.key],
                          }))
                        }
                        className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span
                            className={`text-[11px] font-bold px-1.5 py-0.5 rounded border shrink-0 whitespace-nowrap ${
                              group.fittingNo
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {group.fittingNo ? `建具 ${group.label}（EGなし）` : group.label}
                          </span>
                          {allFormSiteCodes.length > 1 && group.sourceSiteCode && (
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0 whitespace-nowrap">
                              {group.sourceSiteCode}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded shrink-0 whitespace-nowrap">
                          {group.counts.total}点
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="px-2.5 pb-2.5 pt-2 border-t border-slate-100 bg-slate-50/50 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {group.items.map((sub, i) => {
                            const specOrCode = (sub.partSpec || sub.partCode || '').trim();
                            const showSpecOrCode = Boolean(specOrCode && specOrCode !== sub.partName);
                            return (
                              <div key={sub.id || `${group.key}-${i}`} className="bg-white p-2 rounded border border-slate-200 text-xs space-y-1">
                                <div className="font-bold text-slate-800 leading-snug break-words">{sub.partName}</div>
                                {showSpecOrCode && (
                                  <div className="text-[10px] font-mono text-slate-500 break-all">{specOrCode}</div>
                                )}
                                <div className="text-[10px] text-slate-400 space-y-0.5">
                                  <div className="text-slate-600 font-medium">数量: {sub.quantity}{sub.unit}</div>
                                  <div>入庫: {normalizeExternalDate(sub.inStockDate) || '未定'} / 出庫: {normalizeExternalDate(sub.outStockDate) || '未定'}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 6. 特記事項・図面URL */}
          <div className="space-y-3">
            <h4 className="font-bold text-sm text-slate-800 border-b border-slate-200 pb-1.5">
              申し送り・NAS図面参照
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-600">
                  NAS施工図PDF連携 (02-施工図PDF)
                </label>
                
                {/* 登録済み図面リスト */}
                {drawings.length > 0 && (
                  <div className="space-y-1.5 max-h-[160px] overflow-y-auto pr-1">
                    {drawings.map((dwPath, idx) => {
                      const norm = normalizeDrawingPath(dwPath);
                      const dwFileName = norm.split('/').pop() || norm;
                      return (
                        <div key={`form-dw-${idx}`} className="p-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span className="w-4 h-4 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span className="font-mono text-[11px] font-bold text-slate-800 truncate" title={norm}>
                              {dwFileName}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setDrawings(prev => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer shrink-0"
                            title="削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 複数一括 D&D Area */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setIsDragOverDrawing(true); }}
                  onDragLeave={() => setIsDragOverDrawing(false)}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setIsDragOverDrawing(false);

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
                      setDrawings(prev => Array.from(new Set([...prev, ...newPaths])));
                    }
                  }}
                  className={`p-3 rounded-xl border-2 border-dashed text-center transition-all ${
                    isDragOverDrawing
                      ? 'border-indigo-500 bg-indigo-50/80 ring-2 ring-indigo-500/20 shadow-md'
                      : 'border-slate-300 bg-slate-50 hover:border-slate-400'
                  }`}
                >
                  <div className="py-1">
                    <p className="text-xs text-slate-600 font-bold">
                      施工図PDFをドラッグ＆ドロップ（複数ファイル一括登録対応）
                    </p>
                    <p className="text-[10px] text-slate-400">
                      `\\volume1\Teraoka-Sekkei\share\02-施工図PDF\` 内のPDFファイルのみ登録可能です
                    </p>
                  </div>
                </div>

                <input
                  type="text"
                  placeholder="例: N-26-158S_いすゞ自動車.pdf (Enterキーで検索追加)"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-800 focus:bg-white"
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = (e.target as HTMLInputElement).value.trim();
                      if (!val) return;
                      const check = await validateAndResolveDrawingPath(val);
                      if (check.valid && check.resolvedPath) {
                        setDrawings(prev => Array.from(new Set([...prev, check.resolvedPath!])));
                        (e.target as HTMLInputElement).value = '';
                      } else if (check.error) {
                        setDrawingErrorModal(check.error);
                      }
                    }
                  }}
                  onBlur={async (e) => {
                    const val = e.target.value.trim();
                    if (val) {
                      const check = await validateAndResolveDrawingPath(val);
                      if (check.valid && check.resolvedPath) {
                        setDrawings(prev => Array.from(new Set([...prev, check.resolvedPath!])));
                        e.target.value = '';
                      } else if (check.error) {
                        setDrawingErrorModal(check.error);
                      }
                    }
                  }}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  特記事項・申し送りメモ
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="搬入経路の指定、鍵の受領方法など..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-800 focus:bg-white"
                />
              </div>
            </div>
          </div>

          {submitError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {/* フッターアクション */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-xl text-xs font-bold transition-all shadow-sm hover:shadow cursor-pointer flex items-center gap-1.5"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  登録中...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  現場を登録する
                </>
              )}
            </button>
          </div>
        </form>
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
    </div>
  );
};

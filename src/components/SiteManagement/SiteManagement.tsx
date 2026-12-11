import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Building2, Plus, Search, Filter, Layers, Calendar, 
  User as UserIcon, RefreshCw, BarChart2, CheckCircle2, 
  Clock, AlertCircle, MapPin, ChevronRight, HardHat, FileSpreadsheet, ExternalLink, Lock
} from 'lucide-react';
import { Site, SiteStatus } from '../../types/site';
import { User, CalendarEvent, OfficeMaster, DivisionMaster } from '../../types';
import { API_BASE_URL } from '../../config/api';
import { triggerOpenUserModal } from '../../utils/userModal';
import { RecurrenceActionScope } from '../RecurrenceActionModal';
import { SiteGanttView } from './SiteGanttView';
import { WorkerScheduleView } from './WorkerScheduleView';
import { SiteFormModal } from './SiteFormModal';
import { SiteDetailModal } from './SiteDetailModal';
import { deriveSiteStatusFromSchedules, getSiteLinkedEvents, getSiteCodes } from '../../utils/siteUtils';
import { SiteConstructionProgressSummary } from '../../types/constructionReport';
import {
  CONSTRUCTION_PROGRESS_UPDATED_EVENT,
  fetchAllSitesConstructionProgress,
  fetchConstructionReportMasterConfig,
} from '../../utils/constructionReportApi';

interface SiteManagementProps {
  currentUser: User;
  allUsers: User[];
  offices?: OfficeMaster[];
  divisions?: DivisionMaster[];
  events?: CalendarEvent[];
  initialSiteId?: string;
  onClearInitialSiteId?: () => void;
  onNavigateToCalendar?: (eventId: string, date?: string, targetUser?: User) => void;
  onAddEvent?: (eventData: Omit<CalendarEvent, 'id'>) => Promise<void> | void;
  onUpdateEvent?: (updatedEvent: CalendarEvent, scope?: RecurrenceActionScope, originalInstanceDate?: string) => Promise<void> | void;
  onDeleteEvent?: (eventId: string, scope?: RecurrenceActionScope, instanceDate?: string) => Promise<void> | void;
}

export const SiteManagement: React.FC<SiteManagementProps> = ({ 
  currentUser, 
  allUsers,
  offices = [],
  divisions = [],
  events,
  initialSiteId,
  onClearInitialSiteId,
  onNavigateToCalendar,
  onAddEvent,
  onUpdateEvent,
  onDeleteEvent,
}) => {
  const [sites, setSites] = useState<Site[]>([]);
  const [fetchedEvents, setFetchedEvents] = useState<CalendarEvent[]>([]);
  const [sitesProgressMap, setSitesProgressMap] = useState<Record<string, SiteConstructionProgressSummary>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // アクティブビュー ('list' | 'gantt' | 'worker')
  const [activeView, setActiveView] = useState<'list' | 'gantt' | 'worker'>('list');

  // フィルター
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [workerFilter, setWorkerFilter] = useState<string>('all');

  // モーダルステート
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [selectedSite, setSelectedSite] = useState<Site | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // 現場データ取得
  const fetchSites = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/sites`);
      if (!res.ok) {
        throw new Error(`現場データの取得に失敗しました (${res.status})`);
      }
      const data = await res.json();
      setSites(Array.isArray(data.sites) ? data.sites : []);
    } catch (err: any) {
      console.error('Fetch sites error:', err);
      setError(err.message || 'データ取得に失敗しました。');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSites();
  }, [fetchSites]);

  // 親から events が渡されていない場合は施工スケジュール判定用に自動取得
  useEffect(() => {
    if (events && events.length > 0) return;
    let isMounted = true;
    fetch(`${API_BASE_URL}/events?all=true`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted || !data) return;
        if (Array.isArray(data)) {
          setFetchedEvents(data);
        } else if (Array.isArray(data.events)) {
          setFetchedEvents(data.events);
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [events]);

  const activeEvents = useMemo(
    () => (events && events.length > 0 ? events : fetchedEvents),
    [events, fetchedEvents]
  );

  // 工務日報由来の全現場サマリー（施工ステータス・EG完了数）を一括取得＋リアルタイム更新購読
  useEffect(() => {
    if (sites.length === 0) return;
    let cancelled = false;
    const loadAllProgress = async () => {
      const cfg = await fetchConstructionReportMasterConfig();
      const map = await fetchAllSitesConstructionProgress(sites, cfg);
      if (!cancelled) {
        setSitesProgressMap(map);
      }
    };
    loadAllProgress();
    const handleUpdated = () => {
      loadAllProgress();
    };
    window.addEventListener(CONSTRUCTION_PROGRESS_UPDATED_EVENT, handleUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(CONSTRUCTION_PROGRESS_UPDATED_EVENT, handleUpdated);
    };
  }, [sites]);

  // 工務日報の施工ステータス（自動/手動）を最優先し、未登録現場はスケジュール判定へフォールバック
  const effectiveSites = useMemo(() => {
    const nowMs = Date.now();
    return sites.map((site) => {
      const prog = sitesProgressMap[String(site.id)];
      const hasReportDrivenProgress =
        prog &&
        (prog.statusSource === 'manual' ||
          Object.keys(prog.egProgressMap || {}).length > 0);
      if (hasReportDrivenProgress && prog?.derivedSiteStatus) {
        return prog.derivedSiteStatus === site.status ? site : { ...site, status: prog.derivedSiteStatus };
      }
      const linked = getSiteLinkedEvents(site, activeEvents);
      const derivedStatus = deriveSiteStatusFromSchedules(site, linked, nowMs);
      return derivedStatus === site.status ? site : { ...site, status: derivedStatus };
    });
  }, [sites, activeEvents, sitesProgressMap]);

  // 指定された initialSiteId に基づき自動的に現場詳細モーダルをオープン
  useEffect(() => {
    if (initialSiteId && sites.length > 0) {
      const siteIdNorm = String(initialSiteId).trim().toLowerCase();
      const match = sites.find(
        s => String(s.id) === String(initialSiteId) ||
             getSiteCodes(s).some(c => c.toLowerCase() === siteIdNorm) ||
             s.siteName.trim().toLowerCase().includes(siteIdNorm) ||
             siteIdNorm.includes(s.siteName.trim().toLowerCase())
      );
      if (match) {
        setSelectedSite(match);
        setIsDetailOpen(true);
      }
      if (onClearInitialSiteId) {
        onClearInitialSiteId();
      }
    }
  }, [initialSiteId, sites, onClearInitialSiteId]);

  // 新規登録成功ハンドラ
  const handleSiteCreated = (newSite: Site) => {
    setSites(prev => [newSite, ...prev]);
    setSelectedSite(newSite);
    setIsDetailOpen(true);
  };

  // 更新ハンドラ
  const handleSiteUpdated = (updatedSite: Site) => {
    setSites(prev => prev.map(s => s.id === updatedSite.id ? updatedSite : s));
    if (selectedSite?.id === updatedSite.id) {
      setSelectedSite(updatedSite);
    }
  };

  // 削除ハンドラ
  const handleSiteDeleted = async (siteId: string) => {
    try {
      const res = await fetch(`${API_BASE_URL}/sites/${siteId}`, { method: 'DELETE' });
      if (res.ok) {
        setSites(prev => prev.filter(s => s.id !== siteId));
        if (selectedSite?.id === siteId) {
          setIsDetailOpen(false);
          setSelectedSite(null);
        }
      }
    } catch (err) {
      console.error('Delete site error:', err);
    }
  };

  // 詳細モーダル表示
  const handleOpenDetail = (site: Site) => {
    setSelectedSite(site);
    setIsDetailOpen(true);
  };

  // 絞り込み
  const filteredSites = useMemo(() => {
    return effectiveSites.filter(site => {
      if (statusFilter !== 'all' && site.status !== statusFilter) return false;
      if (workerFilter !== 'all') {
        const matchPrimary = site.primaryWorkerId === workerFilter;
        const matchCo = site.coWorkers?.some(c => c.id === workerFilter);
        const matchParts = site.mainParts.some(p => p.workerId === workerFilter);
        if (!matchPrimary && !matchCo && !matchParts) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchCode = getSiteCodes(site).some(c => c.toLowerCase().includes(q));
        const matchOrderNo = (site.orderNo || '').toLowerCase().includes(q);
        const matchName = site.siteName.toLowerCase().includes(q);
        const matchCust = (site.customerName || '').toLowerCase().includes(q);
        const matchAddr = (site.address || '').toLowerCase().includes(q);
        if (!matchCode && !matchOrderNo && !matchName && !matchCust && !matchAddr) return false;
      }
      return true;
    });
  }, [effectiveSites, statusFilter, workerFilter, searchQuery]);

  // KPI 集計
  const stats = useMemo(() => {
    const total = effectiveSites.length;
    const inProgress = effectiveSites.filter(s => s.status === 'in_progress').length;
    const scheduled = effectiveSites.filter(s => s.status === 'scheduled').length;
    const completed = effectiveSites.filter(s => s.status === 'completed').length;
    const notStarted = effectiveSites.filter(s => s.status === 'not_started').length;
    return { total, inProgress, scheduled, completed, notStarted };
  }, [effectiveSites]);

  return (
    <div className="flex-1 min-w-0 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* ページタイトル & アクションヘッダー */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-600 text-white rounded-xl shadow-xs">
            <HardHat className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">現場管理</h1>
              <span className="px-2 py-0.5 text-[11px] font-bold text-amber-700 bg-amber-100 rounded-full border border-amber-200">
                開発中
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              在庫データベース連動・部品分割展開・ガントチャート工程管理・施工スケジュール
            </p>
          </div>

        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchSites}
            className="p-2 hover:bg-slate-100 text-slate-600 rounded-xl border border-slate-200 transition-colors cursor-pointer"
            title="最新情報に更新"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => setIsFormOpen(true)}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm hover:shadow transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            現場を新規登録
          </button>
        </div>
      </div>

      {/* KPIサマリーカード */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <span className="text-xs font-semibold text-slate-500">登録現場総数</span>
          <div className="text-2xl font-black text-slate-800 mt-1">{stats.total} <span className="text-xs font-normal text-slate-400">現場</span></div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-2xs">
          <span className="text-xs font-semibold text-slate-600">未着手</span>
          <div className="text-2xl font-black text-slate-700 mt-1">{stats.notStarted} <span className="text-xs font-normal text-slate-400">現場</span></div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-amber-200/60 shadow-2xs">
          <span className="text-xs font-semibold text-amber-700">予定済</span>
          <div className="text-2xl font-black text-amber-700 mt-1">{stats.scheduled} <span className="text-xs font-normal text-slate-400">現場</span></div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-blue-200/60 shadow-2xs">
          <span className="text-xs font-semibold text-blue-600">施工中</span>
          <div className="text-2xl font-black text-blue-700 mt-1">{stats.inProgress} <span className="text-xs font-normal text-slate-400">現場</span></div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-emerald-200/60 shadow-2xs">
          <span className="text-xs font-semibold text-emerald-600">完了</span>
          <div className="text-2xl font-black text-emerald-700 mt-1">{stats.completed} <span className="text-xs font-normal text-slate-400">現場</span></div>
        </div>
      </div>

      {/* 表示切替ナビゲーションタブ */}
      <div className="flex border-b border-slate-200 bg-white px-4 rounded-t-xl text-xs font-bold text-slate-600 gap-4 sm:gap-6 shadow-2xs">
        <button
          onClick={() => setActiveView('list')}
          className={`py-3.5 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${
            activeView === 'list'
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent hover:text-slate-900'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>現場一覧 ({filteredSites.length})</span>
        </button>

        <button
          onClick={() => setActiveView('gantt')}
          className={`py-3.5 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${
            activeView === 'gantt'
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent hover:text-slate-900'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>ガントチャート（現場別進捗）</span>
        </button>

        <button
          onClick={() => setActiveView('worker')}
          className={`py-3.5 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${
            activeView === 'worker'
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent hover:text-slate-900'
          }`}
        >
          <UserIcon className="w-4 h-4" />
          <span>施工者スケジュール（乗り込み現場確認）</span>
        </button>
      </div>

      {/* 1. 現場一覧ビュー */}
      {activeView === 'list' && (
        <div className="space-y-4">
          {/* 検索・絞り込みツールバー */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="現場コード、図面番号、現場名、元請名で検索..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>状況:</span>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="bg-white border border-slate-200 text-slate-700 rounded-lg px-2 py-1 text-xs"
                >
                  <option value="all">すべて</option>
                  <option value="not_started">未着手</option>
                  <option value="scheduled">予定済</option>
                  <option value="in_progress">施工中</option>
                  <option value="completed">完了</option>
                  <option value="on_hold">保留</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-slate-600">
                <span>担当者:</span>
                <select
                  value={workerFilter}
                  onChange={(e) => setWorkerFilter(e.target.value)}
                  className="bg-white border border-slate-200 text-slate-700 rounded-lg px-2 py-1 text-xs"
                >
                  <option value="all">全員</option>
                  {allUsers.map(u => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 現場カード一覧 */}
          {filteredSites.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-400 text-sm">
              該当する現場がありません。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredSites.map(site => {
                const siteProg = sitesProgressMap[String(site.id)];
                const hasReportProg = Boolean(
                  siteProg && Object.keys(siteProg.egProgressMap || {}).length > 0
                );
                const constructedCount = hasReportProg
                  ? siteProg!.completedEgCount
                  : site.mainParts.filter(p => p.status === 'constructed' || p.status === 'inspected').length;
                const totalMain = site.mainParts.length;
                const percent = totalMain > 0 ? Math.round((constructedCount / totalMain) * 100) : 0;

                return (
                  <div
                    key={site.id}
                    onClick={() => handleOpenDetail(site)}
                    className="bg-white rounded-xl border border-slate-200 hover:border-indigo-300 p-4 shadow-2xs hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-3 group"
                  >
                    <div>
                      {/* コード・図面番号 & ステータス */}
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          {(() => {
                            const codes = getSiteCodes(site);
                            if (codes.length === 0) {
                              return (
                                <span className="font-extrabold text-xs text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded shadow-2xs">
                                  コード未連携
                                </span>
                              );
                            }
                            return codes.map((code, idx) => (
                              <a
                                key={code}
                                href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(code)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className={`inline-flex items-center gap-1 font-mono font-extrabold text-xs px-2 py-0.5 rounded shadow-2xs transition-all cursor-pointer group/code ${
                                  idx === 0
                                    ? 'text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/90 border border-indigo-200 hover:border-indigo-300'
                                    : 'text-indigo-700 hover:text-indigo-900 bg-white hover:bg-indigo-50 border border-indigo-200'
                                }`}
                                title={`現場コード「${code}」${idx === 0 && codes.length > 1 ? '（代表コード）' : ''}の外部データを新規ウインドウで開く`}
                              >
                                {idx === 0 && codes.length > 1 && (
                                  <span className="text-[9px] font-sans font-bold px-1 rounded bg-indigo-600 text-white whitespace-nowrap">
                                    代表
                                  </span>
                                )}
                                <span>{code}</span>
                                <ExternalLink className="w-3 h-3 text-indigo-500 group-hover/code:text-indigo-800 transition-colors" />
                              </a>
                            ));
                          })()}
                          {site.orderNo && (
                            <span className="text-[11px] font-mono font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded truncate max-w-[180px]" title={`図面番号: ${site.orderNo}`}>
                              図面: {site.orderNo}
                            </span>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                            site.status === 'completed' ? 'bg-emerald-100 text-emerald-800' :
                            site.status === 'in_progress' ? 'bg-blue-100 text-blue-800' :
                            site.status === 'scheduled' ? 'bg-amber-100 text-amber-800' :
                            site.status === 'on_hold' ? 'bg-rose-100 text-rose-800' :
                            'bg-slate-100 text-slate-700'
                          }`}
                          title={
                            siteProg?.statusSource === 'manual'
                              ? '工務日報から手動設定されたステータス（現場管理からは変更不可）'
                              : '工務日報のEG施工進捗から自動反映（現場管理からは変更不可）'
                          }
                        >
                          <Lock className="w-2.5 h-2.5 opacity-70 shrink-0" />
                          {site.status === 'completed' ? '完了' :
                           site.status === 'in_progress' ? '施工中' :
                           site.status === 'scheduled' ? '予定済' :
                           site.status === 'on_hold' ? '保留' : '未着手'}
                        </span>
                      </div>

                      {/* 現場名 */}
                      <h3 className="font-bold text-base text-slate-900 group-hover:text-indigo-600 transition-colors line-clamp-1">
                        {site.siteName}
                      </h3>

                      {/* メタ情報 */}
                      <div className="mt-2 space-y-1 text-xs text-slate-500">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{site.customerName || '元請未定'}</span>
                        </div>
                        {site.address && (
                          <div className="flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{site.address}</span>
                          </div>
                        )}
                        <div className="flex items-center gap-4 text-[11px] pt-1">
                          <span>EG台数: <strong className="text-slate-800">{site.egCount || site.mainParts.length || 1}台</strong></span>
                          <span>
                            担当:{' '}
                            {site.primaryWorkerName || site.primaryWorkerId ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  triggerOpenUserModal(site.primaryWorkerId || site.primaryWorkerName);
                                }}
                                className="font-bold text-slate-800 hover:text-indigo-600 hover:underline transition-colors cursor-pointer"
                                title="担当者の社員詳細を表示"
                              >
                                {site.primaryWorkerName || '担当'}
                              </button>
                            ) : (
                              <strong className="text-slate-800">未定</strong>
                            )}
                          </span>
                          <span>施工日: <strong className="text-indigo-600">{site.constructionDate || site.startDate || '未定'}</strong></span>
                        </div>
                      </div>
                    </div>

                    {/* 主要部品進捗バー */}
                    <div className="pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-500 font-medium">主要部品施工進捗:</span>
                        <span className="font-bold text-indigo-700">{constructedCount}/{totalMain}台 ({percent}%)</span>
                      </div>
                      <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                        <div
                          className="bg-indigo-600 h-full rounded-full transition-all duration-300"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 2. ガントチャートビュー */}
      {activeView === 'gantt' && (
        <SiteGanttView sites={effectiveSites} onSelectSite={handleOpenDetail} />
      )}

      {/* 3. 施工者スケジュールビュー */}
      {activeView === 'worker' && (
        <WorkerScheduleView
          sites={effectiveSites}
          currentUser={currentUser}
          allUsers={allUsers}
          onSelectSite={handleOpenDetail}
          onNavigateToCalendar={onNavigateToCalendar}
        />
      )}

      {/* 新規登録モーダル */}
      {isFormOpen && (
        <SiteFormModal
          isOpen={isFormOpen}
          onClose={() => setIsFormOpen(false)}
          onSuccess={handleSiteCreated}
          currentUser={currentUser}
          allUsers={allUsers}
        />
      )}

      {/* 現場詳細モーダル */}
      {isDetailOpen && selectedSite && (
        <SiteDetailModal
          site={selectedSite}
          sites={effectiveSites}
          isOpen={isDetailOpen}
          onClose={() => {
            setIsDetailOpen(false);
            setSelectedSite(null);
          }}
          onUpdateSite={handleSiteUpdated}
          onDeleteSite={handleSiteDeleted}
          currentUser={currentUser}
          allUsers={allUsers}
          offices={offices}
          divisions={divisions}
          events={activeEvents}
          onNavigateToCalendar={onNavigateToCalendar}
          onAddEvent={onAddEvent}
          onUpdateEvent={onUpdateEvent}
          onDeleteEvent={onDeleteEvent}
        />
      )}
    </div>
  );
};

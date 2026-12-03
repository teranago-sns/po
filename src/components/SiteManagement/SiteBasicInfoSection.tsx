import React, { useState } from 'react';
import {
  AlertTriangle,
  Building,
  CheckCircle2,
  ChevronDown,
  Database,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  Save,
  X,
} from 'lucide-react';
import { Site, SiteStatus } from '../../types/site';
import { User } from '../../types';
import { triggerOpenUserModal } from '../../utils/userModal';
import { SITE_CODE_PATTERN, getSiteCodes, normalizeSiteCodeList } from '../../utils/siteUtils';

export const SITE_STATUS_LABEL: Record<SiteStatus, string> = {
  not_started: '未着手',
  scheduled: '予定済',
  in_progress: '施工中',
  completed: '全施工完了',
  on_hold: '保留',
};

export const SITE_STATUS_COLOR: Record<SiteStatus, string> = {
  not_started: 'text-slate-600',
  scheduled: 'text-amber-700',
  in_progress: 'text-indigo-700',
  completed: 'text-emerald-700',
  on_hold: 'text-rose-700',
};

export interface SiteCodeAutoCheckState {
  status: 'idle' | 'checking' | 'found' | 'not_found';
  code: string;
  matchedSiteName?: string;
  mainPartsCount?: number;
  subPartsCount?: number;
}

export interface SiteBasicInfoSectionProps {
  currentSite: Site;
  allUsers: User[];
  isEditingInfo: boolean;
  infoForm: Partial<Site>;
  setInfoForm: React.Dispatch<React.SetStateAction<Partial<Site>>>;
  isSaving: boolean;
  isInventorySynced?: boolean;
  isSyncingInventory?: boolean;
  siteCodeAutoCheck?: SiteCodeAutoCheckState;
  onStartEditInfo: () => void;
  onSaveInfo: () => void;
  onCancelEditInfo: () => void;
  onSwitchTab: (
    tab: 'parts' | 'timeline' | 'schedule' | 'input' | 'info' | 'export',
    options?: { openInventoryLinker?: boolean }
  ) => void;
  collapsible?: boolean;
  isOpen?: boolean;
  onToggle?: () => void;
  onForceOpen?: () => void;
  sectionRef?: React.RefObject<HTMLDivElement | null>;
}

export const SiteBasicInfoSection: React.FC<SiteBasicInfoSectionProps> = ({
  currentSite,
  allUsers,
  isEditingInfo,
  infoForm,
  setInfoForm,
  isSaving,
  isInventorySynced = false,
  isSyncingInventory = false,
  siteCodeAutoCheck,
  onStartEditInfo,
  onSaveInfo,
  onCancelEditInfo,
  onSwitchTab,
  collapsible = true,
  isOpen = true,
  onToggle,
  onForceOpen,
  sectionRef,
}) => {
  const effectiveOpen = collapsible ? isOpen : true;
  const [extraCodeInput, setExtraCodeInput] = useState('');
  const [extraCodeError, setExtraCodeError] = useState<string | null>(null);

  const siteCodes = getSiteCodes(currentSite);
  const hasMultiCodes = siteCodes.length > 1;
  const editingPrimaryCode = (infoForm.siteCode ?? '').trim();
  const editingPrimaryUpper = editingPrimaryCode.toUpperCase();
  const editingAdditionalCodes = normalizeSiteCodeList(
    infoForm.siteCodes !== undefined ? infoForm.siteCodes : siteCodes
  ).filter((c) => c.toLowerCase() !== editingPrimaryCode.toLowerCase());

  const handleAddEditingExtraCode = () => {
    const raw = extraCodeInput.trim().toUpperCase();
    if (!raw) return;
    if (!SITE_CODE_PATTERN.test(raw)) {
      setExtraCodeError('アルファベット3文字＋数字3文字＋アルファベット1文字（例: NHQ136A）で入力してください。');
      return;
    }
    const existingAll = normalizeSiteCodeList([editingPrimaryUpper, ...editingAdditionalCodes]);
    if (existingAll.some((c) => c.toLowerCase() === raw.toLowerCase())) {
      setExtraCodeError(`現場コード「${raw}」は既に追加されています。`);
      return;
    }
    setExtraCodeError(null);
    if (!editingPrimaryUpper) {
      setInfoForm((prev) => ({
        ...prev,
        siteCode: raw,
        siteCodes: normalizeSiteCodeList([raw, ...editingAdditionalCodes]),
      }));
    } else {
      setInfoForm((prev) => ({
        ...prev,
        siteCodes: normalizeSiteCodeList([editingPrimaryUpper, ...editingAdditionalCodes, raw]),
      }));
    }
    setExtraCodeInput('');
  };

  const handleRemoveEditingExtraCode = (codeToRemove: string) => {
    const targetLower = codeToRemove.toLowerCase();
    const nextExtras = editingAdditionalCodes.filter((c) => c.toLowerCase() !== targetLower);
    setInfoForm((prev) => ({
      ...prev,
      siteCodes: normalizeSiteCodeList([editingPrimaryUpper, ...nextExtras]),
    }));
  };

  const handlePromoteEditingExtraCode = (codeToPromote: string) => {
    const promoted = codeToPromote.toUpperCase();
    const rest = editingAdditionalCodes.filter((c) => c.toLowerCase() !== promoted.toLowerCase());
    const nextAll = normalizeSiteCodeList([promoted, editingPrimaryUpper, ...rest]);
    setInfoForm((prev) => ({
      ...prev,
      siteCode: nextAll[0] || '',
      siteCodes: nextAll,
    }));
  };

  return (
    <div
      ref={sectionRef}
      className={`bg-white rounded-xl border border-l-4 border-l-indigo-500 overflow-hidden transition-shadow ${
        isEditingInfo
          ? 'border-amber-300 ring-1 ring-amber-200/80'
          : 'border-indigo-200/80'
      }`}
    >
      <div className="px-4 py-3 bg-indigo-50/55 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
        {collapsible ? (
          <button
            type="button"
            onClick={onToggle}
            className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer group"
            aria-expanded={effectiveOpen}
          >
            <ChevronDown
              className={`w-4 h-4 text-indigo-400 group-hover:text-indigo-600 transition-transform duration-150 shrink-0 ${
                effectiveOpen ? 'rotate-0' : '-rotate-90'
              }`}
            />
            <Building className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-bold text-sm text-slate-900 whitespace-nowrap">現場詳細情報</span>
            <span className="px-2 py-0.5 rounded-md bg-white/85 border border-indigo-200 text-indigo-700 text-[10px] font-bold whitespace-nowrap">
              現場データ · ダッシュボード連動
            </span>
            {!effectiveOpen && (
              <span className="text-xs text-slate-500 truncate ml-1">
                {[
                  siteCodes.length > 1
                    ? `コード ${siteCodes[0]} 他${siteCodes.length - 1}件`
                    : siteCodes[0]
                      ? `コード ${siteCodes[0]}`
                      : 'コード未連携',
                  currentSite.customerName || '元請未設定',
                  `EG ${currentSite.egCount}台`,
                  SITE_STATUS_LABEL[currentSite.status],
                ].join(' · ')}
              </span>
            )}
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-left min-w-0 flex-1">
            <Building className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-bold text-sm text-slate-900 whitespace-nowrap">現場詳細情報</span>
            <span className="px-2 py-0.5 rounded-md bg-white/85 border border-indigo-200 text-indigo-700 text-[10px] font-bold whitespace-nowrap">
              現場データ · ダッシュボード連動
            </span>
          </div>
        )}

        <div className="flex items-center gap-2 shrink-0">
          {!isEditingInfo ? (
            <button
              type="button"
              onClick={() => {
                onForceOpen?.();
                onStartEditInfo();
              }}
              className="px-2.5 py-1 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>編集</span>
            </button>
          ) : (
            <>
              <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-bold whitespace-nowrap">
                未保存
              </span>
              <button
                type="button"
                onClick={onSaveInfo}
                disabled={isSaving}
                className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存</span>
              </button>
              <button
                type="button"
                onClick={onCancelEditInfo}
                disabled={isSaving}
                className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                キャンセル
              </button>
            </>
          )}
        </div>
      </div>

      {effectiveOpen && (
        <div className="p-4">
          {!isEditingInfo ? (
            <div className="space-y-4 text-xs">
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5">
                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">
                    現場コード{hasMultiCodes ? `（計 ${siteCodes.length}件）` : ''}
                  </dt>
                  <dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    {siteCodes.length > 0 ? (
                      <>
                        {siteCodes.map((code, idx) => (
                          <a
                            key={code}
                            href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(code)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`inline-flex items-center gap-1 font-mono font-bold transition-colors ${
                              idx === 0
                                ? 'text-indigo-700 hover:text-indigo-900 hover:underline'
                                : 'text-[11px] px-1.5 py-0.5 rounded bg-indigo-50/80 border border-indigo-200 text-indigo-700 hover:bg-indigo-100'
                            }`}
                            title={`現場コード「${code}」${idx === 0 && hasMultiCodes ? '（代表コード）' : ''}の外部データを新規ウインドウで開く`}
                          >
                            {idx === 0 && hasMultiCodes && (
                              <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-indigo-600 text-white whitespace-nowrap">
                                代表
                              </span>
                            )}
                            <span>{code}</span>
                            <ExternalLink className="w-3 h-3 text-indigo-500" />
                          </a>
                        ))}
                        {isSyncingInventory ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-bold whitespace-nowrap">
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            <span>在庫照合中</span>
                          </span>
                        ) : isInventorySynced ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold whitespace-nowrap">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>在庫連携済</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold whitespace-nowrap">
                            <Database className="w-2.5 h-2.5" />
                            <span>在庫未同期</span>
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-slate-400">未連携</span>
                    )}
                    <button
                      type="button"
                      onClick={() => onSwitchTab('parts', { openInventoryLinker: siteCodes.length === 0 })}
                      className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      {siteCodes.length > 0 ? '主要部品タブで同期・追加' : '主要部品タブで連携 →'}
                    </button>
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">現場名</dt>
                  <dd className="mt-0.5 font-bold text-slate-900">{currentSite.siteName}</dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">元請 / 取引先</dt>
                  <dd className="mt-0.5 text-slate-800">{currentSite.customerName || '未設定'}</dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">図面番号</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">{currentSite.orderNo || '未設定'}</dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">EG台数</dt>
                  <dd className="mt-0.5 font-bold font-mono tabular-nums text-indigo-700">
                    {currentSite.egCount} 台
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">入力担当者</dt>
                  <dd className="mt-0.5">
                    {currentSite.primaryWorkerName || currentSite.primaryWorkerId ? (
                      <button
                        type="button"
                        onClick={() =>
                          triggerOpenUserModal(currentSite.primaryWorkerId || currentSite.primaryWorkerName)
                        }
                        className="font-bold text-slate-800 hover:text-indigo-600 hover:underline transition-colors cursor-pointer"
                        title="入力担当者の社員詳細を表示"
                      >
                        {currentSite.primaryWorkerName}
                      </button>
                    ) : (
                      <span className="text-slate-400">未設定</span>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">工期（着工〜完工）</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-800">
                    {currentSite.startDate || '未定'} 〜 {currentSite.endDate || '未定'}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">主な施工日</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-800">
                    {currentSite.constructionDate || '未定'}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold text-slate-500">全体進捗</dt>
                  <dd className={`mt-0.5 font-bold ${SITE_STATUS_COLOR[currentSite.status]}`}>
                    {SITE_STATUS_LABEL[currentSite.status]}
                  </dd>
                </div>

                <div className="sm:col-span-2 lg:col-span-3">
                  <dt className="text-[11px] font-semibold text-slate-500">施工場所 / 住所</dt>
                  <dd className="mt-0.5 text-slate-800">{currentSite.address || '未設定'}</dd>
                </div>
              </dl>

              {currentSite.notes && (
                <div className="pt-3 border-t border-slate-100">
                  <div className="text-[11px] font-semibold text-slate-500 mb-1">備考 / 特記事項</div>
                  <p className="text-slate-700 whitespace-pre-wrap leading-relaxed bg-slate-50/70 p-3 rounded-lg border border-slate-100">
                    {currentSite.notes}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-slate-700">現場コード（代表・1件目）</label>
                    {(infoForm.siteCode || currentSite.siteCode) && (
                      <a
                        href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(
                          (infoForm.siteCode || currentSite.siteCode || '').trim()
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                      >
                        <span>外部確認</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                  {(() => {
                    const trimmedCode = (infoForm.siteCode || '').trim();
                    const isSiteCodeInvalid = trimmedCode.length > 0 && !SITE_CODE_PATTERN.test(trimmedCode);
                    return (
                      <>
                        <input
                          type="text"
                          value={infoForm.siteCode || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const valUpper = val.trim().toUpperCase();
                            setInfoForm((prev) => ({
                              ...prev,
                              siteCode: val,
                              siteCodes: normalizeSiteCodeList([valUpper, ...editingAdditionalCodes]),
                            }));
                          }}
                          placeholder="例: NHQ136A（未連携時は空欄可）"
                          aria-invalid={isSiteCodeInvalid}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold focus:outline-none focus:ring-1 transition-colors ${
                            isSiteCodeInvalid
                              ? 'bg-rose-50/50 border border-rose-400 text-rose-900 focus:ring-rose-500'
                              : 'bg-white border border-slate-300 text-indigo-900 focus:ring-indigo-500'
                          }`}
                        />
                        {isSiteCodeInvalid && (
                          <div
                            role="alert"
                            className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] leading-snug flex items-start gap-1.5"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                            <span>
                              現場コードの形式が正しくありません。「アルファベット3文字＋数字3文字＋アルファベット1文字」（例: NHQ136A）で入力してください。
                            </span>
                          </div>
                        )}
                        {!isSiteCodeInvalid && siteCodeAutoCheck && siteCodeAutoCheck.status === 'checking' && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50/70 border border-indigo-200 text-indigo-700 text-[11px] leading-snug flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>在庫データに同じ現場コード「{siteCodeAutoCheck.code}」があるか確認中...</span>
                          </div>
                        )}
                        {!isSiteCodeInvalid && siteCodeAutoCheck && siteCodeAutoCheck.status === 'found' && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] leading-snug flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>
                              在庫データに同じ現場コード「<span className="font-mono font-bold">{siteCodeAutoCheck.code}</span>」
                              {siteCodeAutoCheck.matchedSiteName ? `（${siteCodeAutoCheck.matchedSiteName}）` : ''}
                              を検出しました（主要部品 {siteCodeAutoCheck.mainPartsCount ?? 0}台 / 付属部品 {siteCodeAutoCheck.subPartsCount ?? 0}件）。「保存」すると自動で連携します。
                              {siteCodeAutoCheck.matchedSiteName &&
                                (infoForm.siteName || currentSite.siteName || '').trim() &&
                                siteCodeAutoCheck.matchedSiteName.trim() !== (infoForm.siteName || currentSite.siteName || '').trim() && (
                                  <span className="block mt-0.5 font-bold text-amber-800">
                                    ※現行の現場名と異なるため、保存時にどちらの現場名を使用するか選択できます。
                                  </span>
                                )}
                            </span>
                          </div>
                        )}
                        {!isSiteCodeInvalid && siteCodeAutoCheck && siteCodeAutoCheck.status === 'not_found' && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 text-[11px] leading-snug flex items-start gap-1.5">
                            <Database className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span>
                              在庫データに一致する現場コード「<span className="font-mono font-bold">{siteCodeAutoCheck.code}</span>」は見つかりませんでした（現場コードのみ保存できます）。
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">現場名</label>
                  <input
                    type="text"
                    value={infoForm.siteName || ''}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, siteName: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* 追加現場コード（2件目以降） */}
              <div className="p-2.5 bg-slate-50/90 border border-slate-200 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label className="text-[11px] font-bold text-slate-700">
                    追加現場コード（2件目以降・任意）
                  </label>
                  <span className="text-[10px] text-slate-500">
                    ※ 自主検査書・Excel／CSV出力では代表（1件目）のみ出力されます
                  </span>
                </div>

                {editingAdditionalCodes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {editingAdditionalCodes.map((code) => (
                      <div
                        key={code}
                        className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-indigo-200 rounded-md text-[11px]"
                      >
                        <a
                          href={`https://sql.teranago.synology.me/genba?code=${encodeURIComponent(code)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono font-bold text-indigo-700 hover:underline inline-flex items-center gap-0.5"
                        >
                          <span>{code}</span>
                          <ExternalLink className="w-2.5 h-2.5 text-indigo-400" />
                        </a>
                        <button
                          type="button"
                          onClick={() => handlePromoteEditingExtraCode(code)}
                          className="px-1 py-0.5 rounded bg-slate-100 hover:bg-amber-50 text-slate-600 hover:text-amber-700 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                          title="このコードを代表コード（1件目）にする"
                        >
                          代表にする
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveEditingExtraCode(code)}
                          className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="この追加コードを削除"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={extraCodeInput}
                    onChange={(e) => {
                      setExtraCodeInput(e.target.value);
                      if (extraCodeError) setExtraCodeError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddEditingExtraCode();
                      }
                    }}
                    placeholder="2件目以降のコード (例: NHQ137B)"
                    className="w-48 px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddEditingExtraCode}
                    disabled={!extraCodeInput.trim()}
                    className="px-2.5 py-1 bg-white hover:bg-indigo-50 disabled:opacity-50 text-indigo-700 border border-indigo-200 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>追加</span>
                  </button>
                </div>
                {extraCodeError && (
                  <p className="text-[11px] text-rose-600 font-medium">{extraCodeError}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">元請 / 取引先</label>
                  <input
                    type="text"
                    value={infoForm.customerName || ''}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, customerName: e.target.value }))}
                    placeholder="例: 株式会社〇〇建設"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">図面番号</label>
                  <input
                    type="text"
                    value={infoForm.orderNo || ''}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, orderNo: e.target.value }))}
                    placeholder="例: DRW-2026-001"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">施工場所 / 住所</label>
                <input
                  type="text"
                  value={infoForm.address || ''}
                  onChange={(e) => setInfoForm((prev) => ({ ...prev, address: e.target.value }))}
                  placeholder="例: 東京都千代田区〇〇 1-2-3"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">EG台数</label>
                  <input
                    type="number"
                    min={1}
                    value={infoForm.egCount ?? 1}
                    onChange={(e) =>
                      setInfoForm((prev) => ({
                        ...prev,
                        egCount: Math.max(1, parseInt(e.target.value, 10) || 1),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">着工日</label>
                  <input
                    type="date"
                    value={infoForm.startDate || ''}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, startDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">完工日</label>
                  <input
                    type="date"
                    value={infoForm.endDate || ''}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, endDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">主な施工日</label>
                  <input
                    type="date"
                    value={infoForm.constructionDate || ''}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, constructionDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">入力担当者</label>
                  <select
                    value={infoForm.primaryWorkerId || ''}
                    onChange={(e) => {
                      const u = allUsers.find((x) => x.id === e.target.value);
                      setInfoForm((prev) => ({
                        ...prev,
                        primaryWorkerId: e.target.value,
                        primaryWorkerName: u?.name || '',
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="">未設定</option>
                    {allUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">全体進捗</label>
                  <select
                    value={infoForm.status || 'not_started'}
                    onChange={(e) => setInfoForm((prev) => ({ ...prev, status: e.target.value as SiteStatus }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="not_started">未着手</option>
                    <option value="scheduled">予定済</option>
                    <option value="in_progress">施工中</option>
                    <option value="completed">全施工完了</option>
                    <option value="on_hold">保留</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">備考 / 特記事項</label>
                <textarea
                  rows={2}
                  value={infoForm.notes || ''}
                  onChange={(e) => setInfoForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="特記事項や現場注意点を記入..."
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

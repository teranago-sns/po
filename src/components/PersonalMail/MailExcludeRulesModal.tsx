import React, { useEffect, useMemo, useState } from 'react';
import {
  Filter,
  Plus,
  Edit2,
  Trash2,
  X,
  Building2,
  Globe,
  User as UserIcon,
  CheckCircle2,
  AlertTriangle,
  Info,
  Loader2,
  Play,
  ShieldCheck,
} from 'lucide-react';
import {
  LocalPersonalMailRecord,
  MailExcludeRuleMatchMode,
  PersonalMailExcludeRule,
  PersonalMailExcludeRuleDraft,
} from '../../types/personalMail';
import {
  formatExcludeRuleConditionsSummary,
  getEffectiveExcludeRules,
  hasAnyExcludeCondition,
  matchesExcludeRule,
  sanitizeRuleConditions,
} from '../../utils/personalMailExcludeRules';

interface MailExcludeRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  personalRules: PersonalMailExcludeRule[];
  orgRules: PersonalMailExcludeRule[];
  disabledOrgRuleIds: string[];
  isLocalFallback: boolean;
  /** 現在の通常受信箱メール（既存メール一括適用・ヒット件数プレビュー用） */
  inboxMails: LocalPersonalMailRecord[];
  /** 選択メールからワンクリック起動された際の初期ドラフト */
  initialDraft?: PersonalMailExcludeRuleDraft | null;
  onCreatePersonalRule: (
    draft: PersonalMailExcludeRuleDraft,
    applyToExisting: boolean
  ) => Promise<void>;
  onUpdatePersonalRule: (
    ruleId: string,
    draft: PersonalMailExcludeRuleDraft,
    applyToExisting: boolean
  ) => Promise<void>;
  onDeletePersonalRule: (ruleId: string) => Promise<void>;
  onToggleOrgRuleOverride: (ruleId: string, isDisabled: boolean) => Promise<void>;
  onApplyAllRulesToExisting: () => Promise<number>;
}

const EMPTY_DRAFT: PersonalMailExcludeRuleDraft = {
  scope: 'user',
  name: '',
  conditions: {
    fromAddress: '',
    fromDomain: '',
    subjectContains: '',
    toOrCcContains: '',
  },
  matchMode: 'all',
  isEnabled: true,
};

export const MailExcludeRulesModal: React.FC<MailExcludeRulesModalProps> = ({
  isOpen,
  onClose,
  personalRules,
  orgRules,
  disabledOrgRuleIds,
  isLocalFallback,
  inboxMails,
  initialDraft,
  onCreatePersonalRule,
  onUpdatePersonalRule,
  onDeletePersonalRule,
  onToggleOrgRuleOverride,
  onApplyAllRulesToExisting,
}) => {
  const [activeTab, setActiveTab] = useState<'personal' | 'org'>('personal');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PersonalMailExcludeRuleDraft>(EMPTY_DRAFT);
  const [applyOnSave, setApplyOnSave] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isApplyingAll, setIsApplyingAll] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    if (initialDraft) {
      setActiveTab('personal');
      setEditingRuleId(null);
      setDraft({
        scope: 'user',
        name: initialDraft.name || '',
        conditions: sanitizeRuleConditions(initialDraft.conditions),
        matchMode: initialDraft.matchMode === 'any' ? 'any' : 'all',
        isEnabled: initialDraft.isEnabled !== false,
      });
      setApplyOnSave(true);
      setIsFormOpen(true);
    } else {
      setIsFormOpen(false);
      setEditingRuleId(null);
      setDraft(EMPTY_DRAFT);
    }
  }, [isOpen, initialDraft]);

  const disabledSet = useMemo(
    () => new Set(disabledOrgRuleIds.map(String)),
    [disabledOrgRuleIds]
  );

  const effectiveRules = useMemo(
    () => getEffectiveExcludeRules(personalRules, orgRules, disabledOrgRuleIds),
    [personalRules, orgRules, disabledOrgRuleIds]
  );

  /** 編集中の条件で通常受信箱に何件一致するかリアルタイムプレビュー */
  const draftPreviewMatchCount = useMemo(() => {
    const clean = sanitizeRuleConditions(draft.conditions);
    if (!hasAnyExcludeCondition(clean)) return 0;
    const tempRule: PersonalMailExcludeRule = {
      id: '__preview__',
      scope: 'user',
      name: draft.name || 'preview',
      conditions: clean,
      matchMode: draft.matchMode,
      isEnabled: true,
    };
    return inboxMails.filter((m) => !m.isHiddenLocally && matchesExcludeRule(m, tempRule)).length;
  }, [draft, inboxMails]);

  /** 全有効ルールで通常受信箱に何件一致するか */
  const allActiveMatchCount = useMemo(() => {
    if (effectiveRules.length === 0) return 0;
    return inboxMails.filter(
      (m) => !m.isHiddenLocally && effectiveRules.some((r) => matchesExcludeRule(m, r))
    ).length;
  }, [effectiveRules, inboxMails]);

  if (!isOpen) return null;

  const openNewForm = () => {
    setFormError(null);
    setEditingRuleId(null);
    setDraft(EMPTY_DRAFT);
    setApplyOnSave(true);
    setIsFormOpen(true);
  };

  const openEditForm = (rule: PersonalMailExcludeRule) => {
    setFormError(null);
    setEditingRuleId(rule.id);
    setDraft({
      scope: 'user',
      name: rule.name,
      conditions: sanitizeRuleConditions(rule.conditions),
      matchMode: rule.matchMode,
      isEnabled: rule.isEnabled,
    });
    setApplyOnSave(false);
    setIsFormOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanConditions = sanitizeRuleConditions(draft.conditions);
    if (!hasAnyExcludeCondition(cleanConditions)) {
      setFormError('差出人アドレス・ドメイン・件名・宛先/CC のいずれか 1 つ以上を入力してください。');
      return;
    }

    const fallbackName =
      cleanConditions.fromAddress ||
      (cleanConditions.fromDomain ? `@${cleanConditions.fromDomain.replace(/^@+/, '')}` : '') ||
      cleanConditions.subjectContains ||
      cleanConditions.toOrCcContains ||
      '自動除外ルール';
    const finalDraft: PersonalMailExcludeRuleDraft = {
      ...draft,
      name: draft.name.trim() || `${fallbackName.slice(0, 32)} を除外`,
      conditions: cleanConditions,
    };

    setIsSaving(true);
    try {
      if (editingRuleId) {
        await onUpdatePersonalRule(editingRuleId, finalDraft, applyOnSave && finalDraft.isEnabled);
      } else {
        await onCreatePersonalRule(finalDraft, applyOnSave && finalDraft.isEnabled);
      }
      setIsFormOpen(false);
      setEditingRuleId(null);
      setDraft(EMPTY_DRAFT);
    } catch (err: any) {
      setFormError(err?.message || 'ルールの保存に失敗しました。');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickTogglePersonal = async (rule: PersonalMailExcludeRule) => {
    setTogglingId(rule.id);
    try {
      await onUpdatePersonalRule(
        rule.id,
        {
          scope: 'user',
          name: rule.name,
          conditions: rule.conditions,
          matchMode: rule.matchMode,
          isEnabled: !rule.isEnabled,
        },
        false
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeletePersonal = async (ruleId: string) => {
    setDeletingId(ruleId);
    try {
      await onDeletePersonalRule(ruleId);
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleOrg = async (rule: PersonalMailExcludeRule) => {
    const currentlyDisabled = disabledSet.has(String(rule.id));
    setTogglingId(rule.id);
    try {
      await onToggleOrgRuleOverride(rule.id, !currentlyDisabled);
    } finally {
      setTogglingId(null);
    }
  };

  const handleRunApplyAll = async () => {
    setIsApplyingAll(true);
    try {
      await onApplyAllRulesToExisting();
    } finally {
      setIsApplyingAll(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Filter className="w-4 h-4 text-indigo-600" />
              メール自動除外ルール設定
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              条件に一致した新着メールを未読のまま「除外」タブへ自動移動します（サーバーからは削除されません）。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* タブ & 既存メール一括適用バー */}
        <div className="px-5 pt-3.5 pb-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5 bg-white shrink-0">
          <div className="inline-flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setActiveTab('personal');
              }}
              className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'personal'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>個人ルール ({personalRules.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('org');
                setIsFormOpen(false);
              }}
              className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'org'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>全社・拠点ルール ({orgRules.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRunApplyAll}
              disabled={isApplyingAll || allActiveMatchCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
              title="現在有効なルールを、受信箱の既存メールへ一括適用します（未読状態は維持）"
            >
              {isApplyingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>
                受信箱へ今すぐ適用{allActiveMatchCount > 0 ? ` (${allActiveMatchCount}件)` : ''}
              </span>
            </button>
            {activeTab === 'personal' && !isFormOpen && (
              <button
                type="button"
                onClick={openNewForm}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ルールを追加</span>
              </button>
            )}
          </div>
        </div>

        {/* スクロール本文 */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {isLocalFallback && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-[11px] text-amber-900 flex items-start gap-2">
              <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                現在サーバー側の除外ルール同期API（<code className="px-1 bg-amber-100 rounded">/personal-mail/me/exclude-rules</code>）が未反映のため、個人ルールはこのブラウザに一時保存されます。サーバー反映後は端末間同期と全社・拠点ルールが自動で有効になります。
              </span>
            </div>
          )}

          {/* 個人ルール作成・編集フォーム */}
          {activeTab === 'personal' && isFormOpen && (
            <form
              onSubmit={handleSubmitForm}
              className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h5 className="font-bold text-slate-900 text-xs">
                  {editingRuleId ? '個人ルールを編集' : '新しい個人ルールを作成'}
                </h5>
                <button
                  type="button"
                  onClick={() => {
                    setIsFormOpen(false);
                    setEditingRuleId(null);
                  }}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  閉じる
                </button>
              </div>

              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">ルール名（任意）</label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="例: システム通知メールを除外（未入力時は条件から自動生成）"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    差出人アドレス（含む）
                  </label>
                  <input
                    type="text"
                    value={draft.conditions.fromAddress || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, fromAddress: e.target.value },
                      }))
                    }
                    placeholder="例: noreply@example.com"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    差出人ドメイン（例: example.com）
                  </label>
                  <input
                    type="text"
                    value={draft.conditions.fromDomain || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, fromDomain: e.target.value },
                      }))
                    }
                    placeholder="例: magazine.example.co.jp"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    件名キーワード（含む）
                  </label>
                  <input
                    type="text"
                    value={draft.conditions.subjectContains || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, subjectContains: e.target.value },
                      }))
                    }
                    placeholder="例: [メルマガ], お知らせ"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    宛先（To / CC）に含む
                  </label>
                  <input
                    type="text"
                    value={draft.conditions.toOrCcContains || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, toOrCcContains: e.target.value },
                      }))
                    }
                    placeholder="例: all-staff@example.co.jp"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                ※ 各欄はカンマ（<code className="px-1 bg-white rounded border border-slate-200">,</code>）区切りで複数キーワード指定できます（同一欄内はいずれか一致）。
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-1.5 text-[11px]">
                    <span className="font-bold text-slate-700">複数欄の組み合わせ:</span>
                    <select
                      value={draft.matchMode}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          matchMode: e.target.value as MailExcludeRuleMatchMode,
                        }))
                      }
                      className="px-2 py-1 bg-white border border-slate-200 rounded-lg font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="all">すべて満たす（AND）</option>
                      <option value="any">いずれか満たす（OR）</option>
                    </select>
                  </div>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={applyOnSave}
                      onChange={(e) => setApplyOnSave(e.target.checked)}
                      className="rounded text-indigo-600"
                    />
                    <span className="text-[11px] font-semibold text-slate-700">
                      保存時に現在の受信箱にも適用（該当 {draftPreviewMatchCount}件）
                    </span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsFormOpen(false);
                      setEditingRuleId(null);
                    }}
                    className="px-3 py-1.5 rounded-xl font-bold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  >
                    {isSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>{editingRuleId ? '更新して保存' : 'ルールを保存'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* タブ1: 個人ルール一覧 */}
          {activeTab === 'personal' && (
            <div className="space-y-2.5">
              {personalRules.length === 0 ? (
                <div className="py-10 px-6 text-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 space-y-2">
                  <Filter className="w-7 h-7 mx-auto text-slate-300" />
                  <p className="font-bold text-slate-600">個人ルールはまだ登録されていません</p>
                  <p className="text-[11px] text-slate-500">
                    右上の「ルールを追加」またはメール詳細画面の「自動除外」ボタンから登録できます。
                  </p>
                </div>
              ) : (
                personalRules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`rounded-2xl border p-3.5 flex items-start justify-between gap-3 transition-colors ${
                      rule.isEnabled
                        ? 'bg-white border-slate-200'
                        : 'bg-slate-50/70 border-slate-200/70 opacity-75'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900">{rule.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                            rule.isEnabled
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {rule.isEnabled ? '有効' : '停止中'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 break-all">
                        {formatExcludeRuleConditionsSummary(rule)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleQuickTogglePersonal(rule)}
                        disabled={togglingId === rule.id}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                          rule.isEnabled
                            ? 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        {togglingId === rule.id ? '...' : rule.isEnabled ? 'OFFにする' : 'ONにする'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(rule)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                        title="編集"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePersonal(rule.id)}
                        disabled={deletingId === rule.id}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="削除"
                      >
                        {deletingId === rule.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* タブ2: 全社・拠点ルール一覧（個人優先で個別OFF可能） */}
          {activeTab === 'org' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-[11px] text-indigo-900 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <span>
                  管理者が設定した全社共通および所属拠点のルールです。<strong>個人の設定が優先</strong>されるため、不要なルールは右側のスイッチで自分のメール画面だけ個別に OFF にできます。
                </span>
              </div>

              {orgRules.length === 0 ? (
                <div className="py-10 px-6 text-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 space-y-1.5">
                  <Building2 className="w-7 h-7 mx-auto text-slate-300" />
                  <p className="font-bold text-slate-600">適用されている全社・拠点ルールはありません</p>
                  <p className="text-[11px] text-slate-500">
                    管理画面の「個人メール連携」で全社・拠点ルールが登録されるとここに表示されます。
                  </p>
                </div>
              ) : (
                orgRules.map((rule) => {
                  const isDisabledByMe = disabledSet.has(String(rule.id));
                  const isActiveForMe = rule.isEnabled && !isDisabledByMe;
                  return (
                    <div
                      key={rule.id}
                      className={`rounded-2xl border p-3.5 flex items-start justify-between gap-3 transition-colors ${
                        isActiveForMe
                          ? 'bg-white border-slate-200'
                          : 'bg-slate-50/80 border-slate-200/70'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${
                              rule.scope === 'global'
                                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                : 'bg-sky-50 text-sky-700 border border-sky-200'
                            }`}
                          >
                            {rule.scope === 'global' ? (
                              <>
                                <Globe className="w-3 h-3" />
                                全社共通
                              </>
                            ) : (
                              <>
                                <Building2 className="w-3 h-3" />
                                {rule.officeName || '自拠点'}
                              </>
                            )}
                          </span>
                          <span className="font-bold text-slate-900">{rule.name}</span>
                          {!rule.isEnabled ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-600 whitespace-nowrap">
                              管理者側で停止中
                            </span>
                          ) : isDisabledByMe ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 whitespace-nowrap">
                              個人設定でOFF（優先）
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                              適用中
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 break-all">
                          {formatExcludeRuleConditionsSummary(rule)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleOrg(rule)}
                        disabled={togglingId === rule.id || !rule.isEnabled}
                        className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-45 ${
                          isDisabledByMe
                            ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50 hover:text-amber-900 hover:border-amber-300'
                        }`}
                      >
                        {togglingId === rule.id
                          ? '更新中...'
                          : isDisabledByMe
                          ? '自分用にONに戻す'
                          : '自分だけOFFにする'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* フッター */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-500 shrink-0">
          <span>
            ※ 手動で「除外解除」したメールは次回同期時に再度除外されません。
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};

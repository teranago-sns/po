import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Filter,
  Plus,
  Edit2,
  Trash2,
  Globe,
  Building2,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { OfficeMaster } from '../../types';
import {
  MailExcludeRuleMatchMode,
  PersonalMailExcludeRule,
  PersonalMailExcludeRuleDraft,
} from '../../types/personalMail';
import {
  deleteAdminMailExcludeRule,
  fetchAdminMailExcludeRules,
  formatExcludeRuleConditionsSummary,
  hasAnyExcludeCondition,
  sanitizeRuleConditions,
  saveAdminMailExcludeRule,
} from '../../utils/personalMailExcludeRules';

interface PersonalMailExcludeRulesAdminProps {
  offices: OfficeMaster[];
}

const EMPTY_ADMIN_DRAFT: PersonalMailExcludeRuleDraft = {
  scope: 'global',
  officeId: null,
  officeCode: null,
  officeName: null,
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

function formatJstShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const PersonalMailExcludeRulesAdmin: React.FC<PersonalMailExcludeRulesAdminProps> = ({
  offices,
}) => {
  const [rules, setRules] = useState<PersonalMailExcludeRule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isApiNotReady, setIsApiNotReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'office'>('all');
  const [officeFilterId, setOfficeFilterId] = useState<string>('ALL');

  // 追加・編集モーダル
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PersonalMailExcludeRuleDraft>(EMPTY_ADMIN_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // トグル・削除状態
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeleteRule, setConfirmDeleteRule] = useState<PersonalMailExcludeRule | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const officeMapById = useMemo(() => {
    const map = new Map<string, OfficeMaster>();
    for (const o of offices) {
      map.set(String(o.id), o);
    }
    return map;
  }, [offices]);

  const sortedOffices = useMemo(() => {
    return [...offices];
  }, [offices]);

  const resolveOfficeDisplay = useCallback(
    (rule: PersonalMailExcludeRule): string => {
      if (rule.scope !== 'office') return '全社共通';
      if (rule.officeId && officeMapById.has(String(rule.officeId))) {
        return officeMapById.get(String(rule.officeId))!.name;
      }
      return rule.officeName || rule.officeCode || '拠点未設定';
    },
    [officeMapById]
  );

  const loadRules = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchAdminMailExcludeRules();
      setRules(res.rules);
      setIsApiNotReady(res.notReady);
    } catch (err: any) {
      setErrorMsg(err?.message || '自動除外ルールの読み込みに失敗しました。');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  const filteredRules = useMemo(() => {
    return rules.filter((r) => {
      if (scopeFilter === 'global' && r.scope !== 'global') return false;
      if (scopeFilter === 'office') {
        if (r.scope !== 'office') return false;
        if (officeFilterId !== 'ALL' && String(r.officeId || '') !== officeFilterId) {
          return false;
        }
      }
      return true;
    });
  }, [rules, scopeFilter, officeFilterId]);

  const globalCount = useMemo(() => rules.filter((r) => r.scope === 'global').length, [rules]);
  const officeCount = useMemo(() => rules.filter((r) => r.scope === 'office').length, [rules]);

  const openCreateModal = () => {
    setEditingRuleId(null);
    setDraft({
      ...EMPTY_ADMIN_DRAFT,
      conditions: { ...EMPTY_ADMIN_DRAFT.conditions },
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (rule: PersonalMailExcludeRule) => {
    setEditingRuleId(rule.id);
    const matchedOffice = rule.officeId ? officeMapById.get(String(rule.officeId)) : undefined;
    setDraft({
      scope: rule.scope === 'office' ? 'office' : 'global',
      officeId: rule.scope === 'office' ? rule.officeId || null : null,
      officeCode:
        rule.scope === 'office' ? matchedOffice?.code || rule.officeCode || null : null,
      officeName:
        rule.scope === 'office' ? matchedOffice?.name || rule.officeName || null : null,
      name: rule.name,
      conditions: sanitizeRuleConditions(rule.conditions),
      matchMode: rule.matchMode === 'any' ? 'any' : 'all',
      isEnabled: rule.isEnabled !== false,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSelectOffice = (officeId: string) => {
    const target = officeMapById.get(officeId);
    setDraft((prev) => ({
      ...prev,
      officeId: target ? String(target.id) : null,
      officeCode: target?.code || null,
      officeName: target?.name || null,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMsg(null);

    if (!draft.name.trim()) {
      setFormError('ルール名を入力してください。');
      return;
    }
    if (draft.scope === 'office' && !draft.officeId) {
      setFormError('対象拠点を選択してください。');
      return;
    }
    const cleanCond = sanitizeRuleConditions(draft.conditions);
    if (!hasAnyExcludeCondition(cleanCond)) {
      setFormError('差出人・ドメイン・件名・宛先/CC のいずれか1つ以上の条件を入力してください。');
      return;
    }

    setIsSaving(true);
    try {
      const saved = await saveAdminMailExcludeRule(
        {
          ...draft,
          name: draft.name.trim(),
          conditions: cleanCond,
        },
        editingRuleId
      );
      setRules((prev) => {
        if (editingRuleId) {
          return prev.map((r) => (r.id === saved.id ? saved : r));
        }
        return [saved, ...prev.filter((r) => r.id !== saved.id)];
      });
      setIsModalOpen(false);
      setSuccessMsg(
        editingRuleId
          ? `組織除外ルール「${saved.name}」を更新しました。`
          : `組織除外ルール「${saved.name}」を追加しました。`
      );
    } catch (err: any) {
      setFormError(err?.message || 'ルールの保存に失敗しました。');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleEnabled = async (rule: PersonalMailExcludeRule) => {
    setTogglingId(rule.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const saved = await saveAdminMailExcludeRule(
        {
          scope: rule.scope === 'office' ? 'office' : 'global',
          officeId: rule.officeId ?? null,
          officeCode: rule.officeCode ?? null,
          officeName: rule.officeName ?? null,
          name: rule.name,
          conditions: rule.conditions,
          matchMode: rule.matchMode,
          isEnabled: !rule.isEnabled,
        },
        rule.id
      );
      setRules((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
    } catch (err: any) {
      setErrorMsg(err?.message || 'ルールのON/OFF切替に失敗しました。');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteRule) return;
    setIsDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await deleteAdminMailExcludeRule(confirmDeleteRule.id);
      setRules((prev) => prev.filter((r) => r.id !== confirmDeleteRule.id));
      setSuccessMsg(`組織除外ルール「${confirmDeleteRule.name}」を削除しました。`);
      setConfirmDeleteRule(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'ルールの削除に失敗しました。');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* セクションヘッダー */}
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h4 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
            <Filter className="w-4 h-4 text-indigo-600" />
            メール自動除外ルール管理（全社共通・拠点別）
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            全社共通または拠点マスター単位で自動除外ルールを配布できます。各ユーザーは個人画面で個別に OFF へ切り替え可能です（個人設定優先）。
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadRules}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>再読込</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={isApiNotReady}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>組織ルールを追加</span>
          </button>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {/* 挙動ポリシー案内 */}
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-indigo-900 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5 leading-relaxed">
            <div className="font-bold">自動除外ルールの適用ポリシー</div>
            <p className="text-[11px] text-indigo-800">
              ・ルールは新着メール取得時に評価され、一致したメールは<strong>未読のまま「除外」タブ</strong>へ自動移動します（サーバー上のメールは削除されません）。<br />
              ・拠点別ルールはユーザーの所属拠点マスターID（<code className="font-mono">officeId</code>）に紐付いて自動配信されます。<br />
              ・各ユーザーは自分の「除外ルール」画面から、全社・拠点ルールを<strong>自分だけ OFF</strong> にできます（個人優先）。
            </p>
          </div>
        </div>

        {/* バックエンド未反映案内 */}
        {isApiNotReady && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <div className="font-bold">バックエンドAPI未反映（準備中）</div>
              <p className="mt-0.5 text-[11px] text-amber-800">
                NAS 側へ自動除外ルール API（<code className="font-mono">/api/personal-mail/admin/exclude-rules</code>）が反映されると、ここから全社共通・拠点別ルールを登録・配信できるようになります。
              </p>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-1 hover:bg-rose-100 rounded-lg cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessMsg(null)}
              className="p-1 hover:bg-emerald-100 rounded-lg cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* フィルターバー */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setScopeFilter('all');
                setOfficeFilterId('ALL');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                scopeFilter === 'all'
                  ? 'bg-slate-800 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              すべて ({rules.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setScopeFilter('global');
                setOfficeFilterId('ALL');
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                scopeFilter === 'global'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              全社共通 ({globalCount})
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter('office')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                scopeFilter === 'office'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              拠点別 ({officeCount})
            </button>
          </div>

          {scopeFilter === 'office' && (
            <select
              value={officeFilterId}
              onChange={(e) => setOfficeFilterId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="ALL">すべての拠点</option>
              {sortedOffices.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* ルール一覧テーブル */}
        {isLoading ? (
          <div className="py-10 flex items-center justify-center text-xs text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
            <span>組織除外ルールを読み込み中...</span>
          </div>
        ) : filteredRules.length === 0 ? (
          <div className="py-10 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 space-y-2">
            <Filter className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="text-xs font-bold text-slate-500">
              {rules.length === 0
                ? '登録されている全社・拠点の自動除外ルールはありません'
                : '選択した条件に一致するルールはありません'}
            </div>
            {!isApiNotReady && rules.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                最初の組織ルールを作成
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                  <th className="py-2.5 px-3.5 whitespace-nowrap">適用範囲</th>
                  <th className="py-2.5 px-3.5">ルール名・除外条件</th>
                  <th className="py-2.5 px-3.5 whitespace-nowrap">状態</th>
                  <th className="py-2.5 px-3.5 whitespace-nowrap hidden md:table-cell">更新日時 (JST)</th>
                  <th className="py-2.5 px-3.5 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRules.map((rule) => {
                  const isGlobal = rule.scope === 'global';
                  const isBusy = togglingId === rule.id;
                  return (
                    <tr
                      key={rule.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        !rule.isEnabled ? 'opacity-65' : ''
                      }`}
                    >
                      <td className="py-3 px-3.5 align-top whitespace-nowrap">
                        {isGlobal ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            <Globe className="w-3 h-3" />
                            全社共通
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <Building2 className="w-3 h-3" />
                            {resolveOfficeDisplay(rule)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 align-top min-w-[240px]">
                        <div className="font-bold text-slate-800">{rule.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 break-all">
                          {formatExcludeRuleConditionsSummary(rule)}
                        </div>
                        {rule.createdByName && (
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            作成: {rule.createdByName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3.5 align-top whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleEnabled(rule)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                            rule.isEnabled
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : null}
                          <span>{rule.isEnabled ? '有効 (ON)' : '停止中 (OFF)'}</span>
                        </button>
                      </td>
                      <td className="py-3 px-3.5 align-top whitespace-nowrap text-[11px] text-slate-500 hidden md:table-cell">
                        {formatJstShort(rule.updatedAt || rule.createdAt)}
                      </td>
                      <td className="py-3 px-3.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(rule)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>編集</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRule(rule)}
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer whitespace-nowrap"
                            title="この組織ルールを削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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

      {/* 追加・編集モーダル */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => !isSaving && setIsModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Filter className="w-4 h-4 text-indigo-600" />
                {editingRuleId ? '組織除外ルールを編集' : '組織除外ルールを新規作成'}
              </h4>
              <button
                type="button"
                onClick={() => !isSaving && setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto text-xs">
              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* スコープ選択 */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700">適用範囲 *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        scope: 'global',
                        officeId: null,
                        officeCode: null,
                        officeName: null,
                      }))
                    }
                    className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border font-bold transition-colors cursor-pointer ${
                      draft.scope === 'global'
                        ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Globe className="w-4 h-4" />
                    <span>全社共通</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => {
                        const defaultOffice = sortedOffices[0];
                        return {
                          ...prev,
                          scope: 'office',
                          officeId: prev.officeId || (defaultOffice ? String(defaultOffice.id) : null),
                          officeCode: prev.officeCode || defaultOffice?.code || null,
                          officeName: prev.officeName || defaultOffice?.name || null,
                        };
                      })
                    }
                    className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border font-bold transition-colors cursor-pointer ${
                      draft.scope === 'office'
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    <span>拠点別</span>
                  </button>
                </div>
              </div>

              {/* 拠点選択（拠点別のみ） */}
              {draft.scope === 'office' && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">対象拠点 *</label>
                  <select
                    required
                    value={draft.officeId || ''}
                    onChange={(e) => handleSelectOffice(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">拠点を選択してください</option>
                    {sortedOffices.map((o) => (
                      <option key={o.id} value={String(o.id)}>
                        {o.name} {o.code ? `(${o.code})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* ルール名 */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">ルール名 *</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={draft.name}
                  onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="例: システム自動通知・メルマガ除外"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* 条件入力 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">除外条件（1つ以上入力）</span>
                  <div className="flex items-center gap-1">
                    {(['all', 'any'] as MailExcludeRuleMatchMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, matchMode: mode }))}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          draft.matchMode === mode
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {mode === 'all' ? 'すべて一致 (AND)' : 'いずれか一致 (OR)'}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  各欄はカンマ（,）区切りで複数キーワード指定が可能です（大文字・小文字は区別しません）。
                </p>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">差出人アドレス / 差出人名に含む</label>
                  <input
                    type="text"
                    value={draft.conditions.fromAddress || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, fromAddress: e.target.value },
                      }))
                    }
                    placeholder="例: no-reply@example.com, newsletter@"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">差出人ドメイン（サブドメイン含む）</label>
                  <input
                    type="text"
                    value={draft.conditions.fromDomain || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, fromDomain: e.target.value },
                      }))
                    }
                    placeholder="例: mailmagazine.co.jp, promo.example.com"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">件名に含むキーワード</label>
                  <input
                    type="text"
                    value={draft.conditions.subjectContains || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, subjectContains: e.target.value },
                      }))
                    }
                    placeholder="例: 【広告】, メルマガ, 自動配信"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">宛先 / CC に含む（メーリングリスト等）</label>
                  <input
                    type="text"
                    value={draft.conditions.toOrCcContains || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        conditions: { ...prev.conditions, toOrCcContains: e.target.value },
                      }))
                    }
                    placeholder="例: all-staff@teranago.co.jp"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={draft.isEnabled}
                  onChange={(e) => setDraft((prev) => ({ ...prev, isEnabled: e.target.checked }))}
                  className="rounded text-indigo-600"
                />
                <span>このルールを有効にして配信する</span>
              </label>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingRuleId ? 'ルールを更新' : 'ルールを登録'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 削除確認モーダル */}
      {confirmDeleteRule && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => !isDeleting && setConfirmDeleteRule(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 space-y-3">
              <div className="flex items-center gap-2 text-rose-700 font-bold text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>組織除外ルールを削除しますか？</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                「<span className="font-bold text-slate-800">{confirmDeleteRule.name}</span>」を削除します。削除後、このルールは対象メンバーの新着メールへ適用されなくなります（既に除外タブへ移動済みのメールはそのまま残ります）。
              </p>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setConfirmDeleteRule(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleConfirmDelete}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                >
                  {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>削除する</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

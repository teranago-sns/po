import React, { useEffect, useMemo, useState } from 'react';
import {
  Star,
  Plus,
  Edit2,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  Info,
  Loader2,
  Play,
  Bell,
  Settings,
} from 'lucide-react';
import {
  LocalPersonalMailRecord,
  MailExcludeRuleMatchMode,
  PersonalMailImportantRule,
  PersonalMailImportantRuleDraft,
} from '../../types/personalMail';
import {
  formatExcludeRuleConditionsSummary,
  hasAnyExcludeCondition,
  sanitizeRuleConditions,
} from '../../utils/personalMailExcludeRules';
import {
  getEffectiveImportantRules,
  matchesImportantRule,
} from '../../utils/personalMailImportantRules';

interface MailImportantRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  rules: PersonalMailImportantRule[];
  /** 全ローカルメール（既存メール一括適用・ヒット件数プレビュー用・除外中含む） */
  allMails: LocalPersonalMailRecord[];
  /** 選択メールからワンクリック起動された際の初期ドラフト */
  initialDraft?: PersonalMailImportantRuleDraft | null;
  /** 定期チェックの重要メールWeb Pushが現在ONか */
  isImportantPushEnabled: boolean;
  onOpenMailPrefs: () => void;
  onCreateRule: (
    draft: PersonalMailImportantRuleDraft,
    applyToExisting: boolean
  ) => Promise<void>;
  onUpdateRule: (
    ruleId: string,
    draft: PersonalMailImportantRuleDraft,
    applyToExisting: boolean
  ) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onApplyAllRulesToExisting: () => Promise<number>;
}

const EMPTY_DRAFT: PersonalMailImportantRuleDraft = {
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

export const MailImportantRulesModal: React.FC<MailImportantRulesModalProps> = ({
  isOpen,
  onClose,
  rules,
  allMails,
  initialDraft,
  isImportantPushEnabled,
  onOpenMailPrefs,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
  onApplyAllRulesToExisting,
}) => {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PersonalMailImportantRuleDraft>(EMPTY_DRAFT);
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
      setEditingRuleId(null);
      setDraft({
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

  const effectiveRules = useMemo(() => getEffectiveImportantRules(rules), [rules]);

  /** 編集中の条件で既存メール（未スターまたは除外中）に何件一致するかリアルタイムプレビュー */
  const draftPreviewMatchCount = useMemo(() => {
    const clean = sanitizeRuleConditions(draft.conditions);
    if (!hasAnyExcludeCondition(clean)) return 0;
    const tempRule: PersonalMailImportantRule = {
      id: '__preview__',
      name: draft.name || 'preview',
      conditions: clean,
      matchMode: draft.matchMode,
      isEnabled: true,
    };
    return allMails.filter(
      (m) => (!m.isStarred || m.isHiddenLocally) && matchesImportantRule(m, tempRule)
    ).length;
  }, [draft, allMails]);

  /** 全有効ルールで既存メール（未スターまたは除外中）に何件一致するか */
  const allActiveMatchCount = useMemo(() => {
    if (effectiveRules.length === 0) return 0;
    return allMails.filter(
      (m) =>
        (!m.isStarred || m.isHiddenLocally) &&
        effectiveRules.some((r) => matchesImportantRule(m, r))
    ).length;
  }, [effectiveRules, allMails]);

  if (!isOpen) return null;

  const openNewForm = () => {
    setFormError(null);
    setEditingRuleId(null);
    setDraft(EMPTY_DRAFT);
    setApplyOnSave(true);
    setIsFormOpen(true);
  };

  const openEditForm = (rule: PersonalMailImportantRule) => {
    setFormError(null);
    setEditingRuleId(rule.id);
    setDraft({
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
      setFormError(
        '差出人アドレス・ドメイン・件名・宛先/CC のいずれか 1 つ以上を入力してください。'
      );
      return;
    }

    const fallbackName =
      cleanConditions.fromAddress ||
      (cleanConditions.fromDomain ? `@${cleanConditions.fromDomain.replace(/^@+/, '')}` : '') ||
      cleanConditions.subjectContains ||
      cleanConditions.toOrCcContains ||
      '自動重要ルール';
    const finalDraft: PersonalMailImportantRuleDraft = {
      ...draft,
      name: draft.name.trim() || `${fallbackName.slice(0, 32)} を重要にする`,
      conditions: cleanConditions,
    };

    setIsSaving(true);
    try {
      if (editingRuleId) {
        await onUpdateRule(editingRuleId, finalDraft, applyOnSave && finalDraft.isEnabled);
      } else {
        await onCreateRule(finalDraft, applyOnSave && finalDraft.isEnabled);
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

  const handleQuickToggle = async (rule: PersonalMailImportantRule) => {
    setTogglingId(rule.id);
    try {
      await onUpdateRule(
        rule.id,
        {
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

  const handleDelete = async (ruleId: string) => {
    setDeletingId(ruleId);
    try {
      await onDeleteRule(ruleId);
    } finally {
      setDeletingId(null);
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
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-amber-50/90 via-white to-orange-50/60 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500 fill-amber-400 shrink-0" />
              <span>自動重要メールルール（個人専用）</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              条件に一致した新着メールへ自動で重要（★）を付与します（自動除外より優先・全端末同期）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* コンテンツ */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Web Push 連携ステータス案内 */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0">
              <Bell className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-[11px] text-amber-950 leading-relaxed">
                <div className="font-bold flex items-center gap-1.5 flex-wrap">
                  <span>重要メール（★）のみ Web Push 通知:</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${
                      isImportantPushEnabled
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isImportantPushEnabled ? 'ON（定期チェック連動）' : 'OFF'}
                  </span>
                </div>
                <p className="text-amber-900/80 mt-0.5">
                  自動重要ルールに一致した新着メールは、自動除外ルールよりも優先して受信箱へ残ります。メール設定で定期チェックと重要PushをONにすると、差出人＋件名でWeb Push通知が届きます。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMailPrefs();
              }}
              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>通知設定を開く</span>
            </button>
          </div>

          {/* ツールバー（新規追加 & 既存メール一括適用） */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-700">
                登録済みルール（有効 {effectiveRules.length} / {rules.length}件）
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {effectiveRules.length > 0 && (
                <button
                  type="button"
                  onClick={handleRunApplyAll}
                  disabled={isApplyingAll || allActiveMatchCount === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  title="現在有効な全ルールを端末内の既存メールへ適用します（Web Push通知は送信されません）"
                >
                  {isApplyingAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>
                    既存メールへ適用{allActiveMatchCount > 0 ? ` (${allActiveMatchCount}件)` : ''}
                  </span>
                </button>
              )}
              {!isFormOpen && (
                <button
                  type="button"
                  onClick={openNewForm}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>ルールを追加</span>
                </button>
              )}
            </div>
          </div>

          {/* 作成・編集フォーム */}
          {isFormOpen && (
            <form
              onSubmit={handleSubmitForm}
              className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                  <span>{editingRuleId ? '重要ルールを編集' : '新しい重要ルールを作成'}</span>
                </h4>
                <button
                  type="button"
                  onClick={() => {
                    setIsFormOpen(false);
                    setEditingRuleId(null);
                    setFormError(null);
                  }}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer"
                >
                  キャンセル
                </button>
              </div>

              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  ルール名（任意・未入力なら条件から自動命名）
                </label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="例: 緊急通報・得意先〇〇様"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    差出人アドレス（含む・カンマ区切り可）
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
                    placeholder="例: urgent@example.co.jp"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    差出人ドメイン（カンマ区切り可）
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
                    placeholder="例: client.co.jp"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    件名キーワード（含む・カンマ区切り可）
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
                    placeholder="例: 緊急, 至急, 障害, 故障"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    宛先 (To / CC) に含む（カンマ区切り可）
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
                    placeholder="例: emergency@teranago.co.jp"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600">複数項目の判定:</span>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    {(
                      [
                        { id: 'all', label: 'すべて一致 (AND)' },
                        { id: 'any', label: 'いずれか一致 (OR)' },
                      ] as { id: MailExcludeRuleMatchMode; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, matchMode: opt.id }))}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          draft.matchMode === opt.id
                            ? 'bg-amber-500 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[11px] font-bold text-amber-800 bg-white border border-amber-200 px-2.5 py-1 rounded-lg">
                  既存メール一致プレビュー: {draftPreviewMatchCount}件
                </div>
              </div>

              <div className="pt-2 border-t border-amber-200/70 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={draft.isEnabled}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, isEnabled: e.target.checked }))
                    }
                    className="rounded text-amber-500"
                  />
                  <span>このルールを有効にする</span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer font-medium text-slate-600">
                  <input
                    type="checkbox"
                    checked={applyOnSave}
                    disabled={!draft.isEnabled}
                    onChange={(e) => setApplyOnSave(e.target.checked)}
                    className="rounded text-amber-500 mt-0.5"
                  />
                  <span className="text-[11px] leading-relaxed">
                    保存時に既存のメールへも重要（★）を一括付与する
                    <span className="text-slate-400">
                      （除外タブにある一致メールも受信箱へ戻ります／過去分にはWeb Push通知を送りません）
                    </span>
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsFormOpen(false);
                    setEditingRuleId(null);
                    setFormError(null);
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 disabled:opacity-60 shadow-xs cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>{editingRuleId ? 'ルールを更新' : 'ルールを保存'}</span>
                </button>
              </div>
            </form>
          )}

          {/* ルール一覧 */}
          {rules.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-2">
              <Star className="w-8 h-8 text-amber-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">自動重要ルールはまだ登録されていません</p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto leading-relaxed">
                特定のお客様や緊急キーワード（「緊急」「障害」など）を登録しておくと、新着時に自動で★が付き、定期チェック連動で Web Push 通知だけを受け取れます。
              </p>
              {!isFormOpen && (
                <button
                  type="button"
                  onClick={openNewForm}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 shadow-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>最初の重要ルールを作成</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className={`rounded-xl border p-3.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    rule.isEnabled
                      ? 'bg-white border-amber-200/90 shadow-2xs'
                      : 'bg-slate-50/80 border-slate-200 opacity-70'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Star
                        className={`w-3.5 h-3.5 shrink-0 ${
                          rule.isEnabled ? 'text-amber-500 fill-amber-400' : 'text-slate-400'
                        }`}
                      />
                      <span className="font-bold text-slate-900 truncate">{rule.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                          rule.isEnabled
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {rule.isEnabled ? '有効' : '停止中'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 break-words leading-relaxed">
                      {formatExcludeRuleConditionsSummary(rule)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => handleQuickToggle(rule)}
                      disabled={togglingId === rule.id}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                        rule.isEnabled
                          ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {togglingId === rule.id ? '...' : rule.isEnabled ? 'OFFにする' : 'ONにする'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(rule)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 transition-colors cursor-pointer"
                      title="編集"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(rule.id)}
                      disabled={deletingId === rule.id}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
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
              ))}
            </div>
          )}

          {/* 補足 */}
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 text-[11px] text-slate-500 flex items-start gap-2 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>
              複数のキーワードをカンマ（,）または改行で区切って入力すると、同一項目内はいずれかに一致（OR）で判定されます。ルールはあなたのアカウント設定に保存され、PC・スマホ間で同期されます。
            </span>
          </div>
        </div>

        {/* フッター */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};

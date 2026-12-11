import React, { useState, useEffect, useCallback } from 'react';
import {
  HardHat,
  Layers,
  ListChecks,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Save,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Check,
  Sparkles,
  Settings2,
} from 'lucide-react';
import {
  ConstructionStepColor,
  ConstructionEgStepMaster,
  ConstructionReportFieldMaster,
  ConstructionFieldSection,
  ConstructionFieldType,
  ConstructionReportMasterConfig,
} from '../../types/constructionReport';
import {
  createDefaultConstructionMasterConfig,
  fetchConstructionReportMasterConfig,
  saveConstructionReportMasterConfig,
  getStepBadgeClasses,
} from '../../utils/constructionReportApi';

const COLOR_OPTIONS: { value: ConstructionStepColor; label: string; dot: string }[] = [
  { value: 'slate', label: 'グレー（未着手）', dot: 'bg-slate-400' },
  { value: 'amber', label: '琥珀（一次・着工）', dot: 'bg-amber-500' },
  { value: 'sky', label: '水色（配線・準備）', dot: 'bg-sky-500' },
  { value: 'indigo', label: '藍（吊込・調整）', dot: 'bg-indigo-500' },
  { value: 'emerald', label: '緑（施工完了）', dot: 'bg-emerald-500' },
  { value: 'teal', label: '青緑（検査済）', dot: 'bg-teal-500' },
  { value: 'violet', label: '紫（特殊工程）', dot: 'bg-violet-500' },
  { value: 'rose', label: '赤（保留・要対応）', dot: 'bg-rose-500' },
];

const FIELD_TYPE_LABELS: Record<ConstructionFieldType, string> = {
  text: '短文テキスト',
  textarea: '長文メモ',
  number: '数値',
  select: '選択肢（プルダウン）',
  checkbox: 'チェックボックス',
  time: '時刻',
};

const SECTION_META: {
  id: ConstructionFieldSection;
  label: string;
  description: string;
}[] = [
  {
    id: 'header',
    label: '日報全体（ヘッダー項目）',
    description: '1日の日報全体で1回だけ入力する項目（直行直帰、走行距離、安全確認など）',
  },
  {
    id: 'site',
    label: '現場ごとの入力項目',
    description: '入場した現場ブロックごとに入力する項目（天候、資材状況、引き継ぎ事項など）',
  },
  {
    id: 'eg',
    label: 'EGごとの入力項目',
    description: '各EG（エンジン）の進捗行ごとに入力する補足項目（残作業メモ、不具合メモなど）',
  },
];

interface ConstructionReportConfigAdminProps {
  currentUserName?: string;
}

export function ConstructionReportConfigAdmin({ currentUserName }: ConstructionReportConfigAdminProps) {
  const [config, setConfig] = useState<ConstructionReportMasterConfig>(() =>
    createDefaultConstructionMasterConfig()
  );
  const [activeTab, setActiveTab] = useState<'steps' | 'fields'>('steps');
  const [activeFieldSection, setActiveFieldSection] = useState<ConstructionFieldSection>('header');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);

  const showToast = useCallback((type: 'success' | 'warning' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  useEffect(() => {
    let mounted = true;
    setIsLoading(true);
    fetchConstructionReportMasterConfig()
      .then((loaded) => {
        if (!mounted) return;
        setConfig(loaded);
        setHasUnsavedChanges(false);
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const updateConfig = (updater: (prev: ConstructionReportMasterConfig) => ConstructionReportMasterConfig) => {
    setConfig((prev) => updater(prev));
    setHasUnsavedChanges(true);
  };

  // --- EGステップ操作 ---
  const handleAddStep = () => {
    const existingCodes = new Set(config.egSteps.map((s) => s.code));
    let n = config.egSteps.length + 1;
    while (existingCodes.has(`step_${n}`)) n += 1;
    const newStep: ConstructionEgStepMaster = {
      id: `step-${Date.now()}-${n}`,
      code: `step_${n}`,
      label: `新規工程 ${n}`,
      shortLabel: `工程${n}`,
      order: config.egSteps.length * 10,
      color: 'sky',
      isCompletedStep: false,
      isInspectedStep: false,
      isActive: true,
    };
    updateConfig((prev) => ({
      ...prev,
      egSteps: [...prev.egSteps, newStep].map((s, idx) => ({ ...s, order: idx * 10 })),
    }));
  };

  const handleUpdateStep = (index: number, patch: Partial<ConstructionEgStepMaster>) => {
    updateConfig((prev) => {
      const next = [...prev.egSteps];
      const current = next[index];
      if (!current) return prev;
      const merged = { ...current, ...patch };
      if (patch.isInspectedStep === true) {
        merged.isCompletedStep = true;
      }
      if (patch.isCompletedStep === false) {
        merged.isInspectedStep = false;
      }
      next[index] = merged;
      return { ...prev, egSteps: next };
    });
  };

  const handleMoveStep = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= config.egSteps.length) return;
    updateConfig((prev) => {
      const next = [...prev.egSteps];
      [next[index], next[target]] = [next[target], next[index]];
      return {
        ...prev,
        egSteps: next.map((s, idx) => ({ ...s, order: idx * 10 })),
      };
    });
  };

  const handleDeleteStep = (index: number) => {
    if (config.egSteps.length <= 2) {
      showToast('error', '工程ステップは最低2つ以上残す必要があります。');
      return;
    }
    const target = config.egSteps[index];
    if (target?.code === 'unstarted') {
      showToast('warning', '「未着手」ステップは削除できません（非表示が必要な場合は有効トグルを調整してください）。');
      return;
    }
    updateConfig((prev) => ({
      ...prev,
      egSteps: prev.egSteps.filter((_, i) => i !== index).map((s, idx) => ({ ...s, order: idx * 10 })),
    }));
  };

  // --- 日報入力項目操作 ---
  const sectionFields = config.fields
    .filter((f) => f.section === activeFieldSection)
    .sort((a, b) => a.order - b.order);

  const handleAddField = (section: ConstructionFieldSection) => {
    const existingKeys = new Set(config.fields.map((f) => f.key));
    let n = config.fields.length + 1;
    while (existingKeys.has(`custom_${section}_${n}`)) n += 1;
    const maxOrder = config.fields
      .filter((f) => f.section === section)
      .reduce((acc, f) => Math.max(acc, f.order), 0);

    const newField: ConstructionReportFieldMaster = {
      id: `fld-${Date.now()}-${n}`,
      key: `custom_${section}_${n}`,
      label: '新規入力項目',
      section,
      fieldType: 'text',
      required: false,
      placeholder: '',
      isActive: true,
      order: maxOrder + 10,
      isSystem: false,
    };
    updateConfig((prev) => ({
      ...prev,
      fields: [...prev.fields, newField],
    }));
  };

  const handleUpdateField = (key: string, patch: Partial<ConstructionReportFieldMaster>) => {
    updateConfig((prev) => ({
      ...prev,
      fields: prev.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)),
    }));
  };

  const handleMoveField = (section: ConstructionFieldSection, key: string, dir: -1 | 1) => {
    updateConfig((prev) => {
      const sameSection = prev.fields
        .filter((f) => f.section === section)
        .sort((a, b) => a.order - b.order);
      const idx = sameSection.findIndex((f) => f.key === key);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= sameSection.length) return prev;
      [sameSection[idx], sameSection[target]] = [sameSection[target], sameSection[idx]];
      const reorderedMap = new Map(sameSection.map((f, i) => [f.key, (i + 1) * 10]));
      return {
        ...prev,
        fields: prev.fields.map((f) =>
          f.section === section && reorderedMap.has(f.key)
            ? { ...f, order: reorderedMap.get(f.key)! }
            : f
        ),
      };
    });
  };

  const handleDeleteField = (key: string) => {
    updateConfig((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.key !== key),
    }));
  };

  const handleResetDefaults = () => {
    updateConfig(() => createDefaultConstructionMasterConfig());
    showToast('warning', '初期設定を読み込みました。「設定を保存」を押すと確定します。');
  };

  const handleSave = async () => {
    const activeSteps = config.egSteps.filter((s) => s.isActive);
    if (activeSteps.length < 2) {
      showToast('error', '有効なEG工程ステップは最低2つ以上設定してください。');
      return;
    }
    const emptyLabelStep = config.egSteps.find((s) => !s.label.trim() || !s.code.trim());
    if (emptyLabelStep) {
      showToast('error', '工程ステップのコードまたは名称が空欄の行があります。');
      return;
    }
    const codeSet = new Set<string>();
    for (const s of config.egSteps) {
      const c = s.code.trim();
      if (codeSet.has(c)) {
        showToast('error', `工程ステップコード「${c}」が重複しています。`);
        return;
      }
      codeSet.add(c);
    }
    const emptyField = config.fields.find((f) => !f.label.trim());
    if (emptyField) {
      showToast('error', '日報入力項目のラベル名が空欄の行があります。');
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveConstructionReportMasterConfig({
        ...config,
        updatedBy: currentUserName || '管理者',
      });
      setConfig(result.config);
      setHasUnsavedChanges(false);
      if (result.syncedToServer) {
        showToast('success', '工務日報マスター設定をサーバーへ保存しました。');
      } else {
        showToast(
          'warning',
          'バックエンドAPI未反映のためブラウザ内へ一時保存しました（Antigravity側API反映後に自動同期されます）。'
        );
      }
    } catch (err: any) {
      showToast('error', `保存に失敗しました: ${err?.message || '不明なエラー'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const activeStepsPreview = [...config.egSteps]
    .filter((s) => s.isActive)
    .sort((a, b) => a.order - b.order);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      {/* ヘッダー */}
      <div className="px-6 py-5 border-b border-slate-100 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
            <HardHat className="w-5 h-5 text-amber-600" />
            工務日報・EG工程マスター設定
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            工務日報で選択するEG単位の施工工程ステップと、日報入力項目（ヘッダー／現場別／EG別）を自由にカスタマイズします。
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            初期値に戻す
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || isLoading}
            className={`px-4 py-2 text-xs font-bold text-white rounded-xl flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap disabled:opacity-60 ${
              hasUnsavedChanges
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            設定を保存
            {hasUnsavedChanges && (
              <span className="ml-1 w-2 h-2 rounded-full bg-amber-200 animate-pulse" />
            )}
          </button>
        </div>
      </div>

      {/* トースト通知 */}
      {toast && (
        <div
          className={`mx-6 mt-4 px-4 py-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : toast.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* サブタブ切替 */}
      <div className="px-6 pt-4 border-b border-slate-200 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('steps')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'steps'
              ? 'border-amber-600 text-amber-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Layers className="w-4 h-4" />
          EG施工工程ステップ（{config.egSteps.filter((s) => s.isActive).length}段階）
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('fields')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'fields'
              ? 'border-amber-600 text-amber-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <ListChecks className="w-4 h-4" />
          工務日報 入力項目マスター（{config.fields.filter((f) => f.isActive).length}項目）
        </button>
      </div>

      {isLoading ? (
        <div className="p-12 flex flex-col items-center justify-center text-slate-400 gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-amber-600" />
          <span className="text-xs font-medium">マスター設定を読み込み中...</span>
        </div>
      ) : activeTab === 'steps' ? (
        <div className="p-6 space-y-5">
          {/* ライブプレビュー */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                日報・現場管理での表示プレビュー（左から順に工程が進行します）
              </span>
              <span className="text-[11px] text-slate-500">
                ※「施工完了扱い」以上に全EGが到達すると現場ステータスが自動で「全施工完了」になります
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeStepsPreview.map((step, idx) => (
                <React.Fragment key={step.id || step.code}>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap ${getStepBadgeClasses(step.color)}`}
                  >
                    <span className="text-[10px] opacity-70">{idx + 1}.</span>
                    <span>{step.label}</span>
                    {step.isCompletedStep && <Check className="w-3 h-3 shrink-0" />}
                  </span>
                  {idx < activeStepsPreview.length - 1 && (
                    <span className="text-slate-300 text-xs font-bold">→</span>
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* ステップ編集一覧 */}
          <div className="space-y-2.5">
            {config.egSteps.map((step, idx) => (
              <div
                key={step.id || `${step.code}-${idx}`}
                className={`p-3.5 rounded-xl border transition-all ${
                  step.isActive
                    ? 'bg-white border-slate-200 shadow-2xs'
                    : 'bg-slate-50 border-slate-200/70 opacity-65'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                  {/* 並び替え & 順序番号 */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-bold flex items-center justify-center">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleMoveStep(idx, -1)}
                      disabled={idx === 0}
                      className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                      title="上へ移動"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveStep(idx, 1)}
                      disabled={idx === config.egSteps.length - 1}
                      className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                      title="下へ移動"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* コード・名称・短縮名 */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 flex-1">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        識別コード（英数字）
                      </label>
                      <input
                        type="text"
                        value={step.code}
                        disabled={step.code === 'unstarted'}
                        onChange={(e) =>
                          handleUpdateStep(idx, {
                            code: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-500 focus:ring-1 focus:ring-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        工程表示名
                      </label>
                      <input
                        type="text"
                        value={step.label}
                        onChange={(e) => handleUpdateStep(idx, { label: e.target.value })}
                        placeholder="例: 建具吊込・調整"
                        className="w-full px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white focus:ring-1 focus:ring-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        短縮名（バッジ用）
                      </label>
                      <input
                        type="text"
                        value={step.shortLabel || ''}
                        onChange={(e) => handleUpdateStep(idx, { shortLabel: e.target.value })}
                        placeholder="例: 吊込・調整"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:ring-1 focus:ring-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        表示カラー
                      </label>
                      <select
                        value={step.color}
                        onChange={(e) =>
                          handleUpdateStep(idx, { color: e.target.value as ConstructionStepColor })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white focus:ring-1 focus:ring-amber-500"
                      >
                        {COLOR_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* フラグ & 削除 */}
                  <div className="flex flex-wrap items-center gap-3 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={step.isCompletedStep}
                        disabled={step.code === 'unstarted'}
                        onChange={(e) => handleUpdateStep(idx, { isCompletedStep: e.target.checked })}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      施工完了扱い
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={Boolean(step.isInspectedStep)}
                        disabled={step.code === 'unstarted'}
                        onChange={(e) => handleUpdateStep(idx, { isInspectedStep: e.target.checked })}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      検査済扱い
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={step.isActive}
                        onChange={(e) => handleUpdateStep(idx, { isActive: e.target.checked })}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      有効
                    </label>
                    <button
                      type="button"
                      onClick={() => handleDeleteStep(idx)}
                      disabled={step.code === 'unstarted'}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 transition-colors cursor-pointer"
                      title="このステップを削除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleAddStep}
            className="w-full py-2.5 border-2 border-dashed border-slate-300 hover:border-amber-400 hover:bg-amber-50/40 text-slate-600 hover:text-amber-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            EG工程ステップを追加
          </button>
        </div>
      ) : (
        <div className="p-6 space-y-5">
          {/* 基本勤怠設定 */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-slate-500" />
              <div>
                <p className="text-xs font-bold text-slate-800">日報デフォルト設定</p>
                <p className="text-[11px] text-slate-500">新規作成時に初期入力される標準休憩時間（例: 1:00）</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-600 whitespace-nowrap">標準休憩時間:</label>
              <input
                type="text"
                value={config.defaultBreakHours || '1:00'}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    defaultBreakHours: e.target.value,
                  }))
                }
                placeholder="1:00"
                className="w-24 px-2.5 py-1.5 text-xs font-bold text-center border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* セクション切替 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {SECTION_META.map((sec) => {
              const count = config.fields.filter((f) => f.section === sec.id && f.isActive).length;
              const isSelected = activeFieldSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveFieldSection(sec.id)}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-amber-50 border-amber-400 shadow-2xs'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-bold ${isSelected ? 'text-amber-900' : 'text-slate-800'}`}>
                      {sec.label}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                        isSelected ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      有効 {count}件
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{sec.description}</p>
                </button>
              );
            })}
          </div>

          {/* 選択セクションの項目一覧 */}
          <div className="space-y-3">
            {sectionFields.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                この区分には入力項目が登録されていません。下のボタンから項目を追加できます。
              </div>
            ) : (
              sectionFields.map((field, idx) => (
                <div
                  key={field.id || field.key}
                  className={`p-4 rounded-xl border space-y-3 transition-all ${
                    field.isActive ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200/70 opacity-65'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                    {/* 並び替え */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-bold flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleMoveField(activeFieldSection, field.key, -1)}
                        disabled={idx === 0}
                        className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveField(activeFieldSection, field.key, 1)}
                        disabled={idx === sectionFields.length - 1}
                        className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* 項目編集 */}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 flex-1">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                          項目ラベル名
                        </label>
                        <input
                          type="text"
                          value={field.label}
                          onChange={(e) => handleUpdateField(field.key, { label: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                          入力形式
                        </label>
                        <select
                          value={field.fieldType}
                          onChange={(e) =>
                            handleUpdateField(field.key, {
                              fieldType: e.target.value as ConstructionFieldType,
                              options:
                                e.target.value === 'select' && (!field.options || field.options.length === 0)
                                  ? ['選択肢1', '選択肢2']
                                  : field.options,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          {Object.entries(FIELD_TYPE_LABELS).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                          {field.fieldType === 'number'
                            ? '単位（例: km / 台）'
                            : field.fieldType === 'select'
                            ? '選択肢（カンマ区切り）'
                            : 'プレースホルダー'}
                        </label>
                        {field.fieldType === 'number' ? (
                          <input
                            type="text"
                            value={field.unit || ''}
                            onChange={(e) => handleUpdateField(field.key, { unit: e.target.value })}
                            placeholder="例: km"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        ) : field.fieldType === 'select' ? (
                          <input
                            type="text"
                            value={(field.options || []).join(', ')}
                            onChange={(e) =>
                              handleUpdateField(field.key, {
                                options: e.target.value
                                  .split(/[,、]/)
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="例: 晴れ, 曇り, 雨"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        ) : (
                          <input
                            type="text"
                            value={field.placeholder || ''}
                            onChange={(e) => handleUpdateField(field.key, { placeholder: e.target.value })}
                            placeholder="入力ヒント..."
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        )}
                      </div>
                      <div className="flex items-end gap-3 pb-1">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={field.required}
                            onChange={(e) => handleUpdateField(field.key, { required: e.target.checked })}
                            className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                          />
                          必須
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={field.isActive}
                            onChange={(e) => handleUpdateField(field.key, { isActive: e.target.checked })}
                            className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                          />
                          表示
                        </label>
                        <button
                          type="button"
                          onClick={() => handleDeleteField(field.key)}
                          className="ml-auto p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="この項目を削除"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <button
            type="button"
            onClick={() => handleAddField(activeFieldSection)}
            className="w-full py-2.5 border-2 border-dashed border-slate-300 hover:border-amber-400 hover:bg-amber-50/40 text-slate-600 hover:text-amber-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            「{SECTION_META.find((s) => s.id === activeFieldSection)?.label}」に項目を追加
          </button>
        </div>
      )}

      {/* フッター補足 */}
      <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          ※ 識別コード（stepCode / fieldKey）を主軸に保存されるため、表示名の変更は既存データとも安全に連携されます。
        </span>
        {config.updatedAt && (
          <span>
            最終更新: {new Date(config.updatedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
            {config.updatedBy ? ` (${config.updatedBy})` : ''}
          </span>
        )}
      </div>
    </div>
  );
}

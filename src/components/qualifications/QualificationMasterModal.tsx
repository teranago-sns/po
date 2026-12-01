import React, { useEffect, useState } from 'react';
import { X, Award, AlertCircle, Loader2 } from 'lucide-react';
import { QualificationMaster } from '../../types/qualifications';

export interface QualificationMasterFormValues {
  name: string;
  category: string;
  issuer: string;
  hasExpiry: boolean;
  renewalNote: string;
  sortOrder: number;
  isActive: boolean;
}

interface QualificationMasterModalProps {
  isOpen: boolean;
  editingMaster: QualificationMaster | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (values: QualificationMasterFormValues) => Promise<void>;
}

const SUGGESTED_CATEGORIES = [
  '電気・設備',
  '施工管理',
  '安全衛生・作業主任',
  '運転・重機・高所',
  '業界・メーカー認定',
  'その他',
];

export const QualificationMasterModal: React.FC<QualificationMasterModalProps> = ({
  isOpen,
  editingMaster,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [issuer, setIssuer] = useState('');
  const [hasExpiry, setHasExpiry] = useState(false);
  const [renewalNote, setRenewalNote] = useState('');
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLocalError(null);
    if (editingMaster) {
      setName(editingMaster.name || '');
      setCategory(editingMaster.category || '');
      setIssuer(editingMaster.issuer || '');
      setHasExpiry(Boolean(editingMaster.hasExpiry));
      setRenewalNote(editingMaster.renewalNote || '');
      setSortOrder(editingMaster.sortOrder ?? 0);
      setIsActive(editingMaster.isActive !== false);
    } else {
      setName('');
      setCategory('');
      setIssuer('');
      setHasExpiry(false);
      setRenewalNote('');
      setSortOrder(0);
      setIsActive(true);
    }
  }, [isOpen, editingMaster]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setLocalError('資格名を入力してください。');
      return;
    }
    setLocalError(null);
    await onSubmit({
      name: name.trim(),
      category: category.trim(),
      issuer: issuer.trim(),
      hasExpiry,
      renewalNote: renewalNote.trim(),
      sortOrder: Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 0,
      isActive,
    });
  };

  const displayError = localError || errorMessage;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-100 border border-indigo-200 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5 text-indigo-700" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                {editingMaster ? '資格マスタの編集' : '資格マスタの新規登録'}
              </h2>
              <p className="text-xs text-slate-500">
                台帳で選択する資格の名称・更新要件を管理します
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
          {displayError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              資格名 <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例: 第二種電気工事士 / 全国自動ドア協会 施工技能士"
              required
              className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">分類（任意）</label>
              <input
                type="text"
                list="qualification-category-suggestions"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="例: 電気・設備"
                className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <datalist id="qualification-category-suggestions">
                {SUGGESTED_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">表示順</label>
              <input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">発行機関・団体</label>
            <input
              type="text"
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
              placeholder="例: 一般財団法人電気技術者試験センター"
              className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <span className="text-xs font-extrabold text-slate-800 block">
                  有効期限がある資格
                </span>
                <span className="text-[11px] text-slate-500">
                  ONにすると登録フォームで有効期限の入力が案内されます
                </span>
              </div>
              <input
                type="checkbox"
                checked={hasExpiry}
                onChange={(e) => setHasExpiry(e.target.checked)}
                className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500 cursor-pointer shrink-0"
              />
            </label>

            {editingMaster && (
              <>
                <div className="border-t border-slate-200" />
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-xs font-extrabold text-slate-800 block">
                      マスタを有効にする
                    </span>
                    <span className="text-[11px] text-slate-500">
                      OFFにすると新規登録の選択肢から非表示になります（既存の保有記録は保持）
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer shrink-0"
                  />
                </label>
              </>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              更新・講習の要件メモ
            </label>
            <textarea
              rows={3}
              value={renewalNote}
              onChange={(e) => setRenewalNote(e.target.value)}
              placeholder="例: 5年ごとに更新講習（半日）の受講が必要"
              className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 text-xs font-extrabold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl shadow-sm transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingMaster ? 'マスタを更新' : 'マスタを登録'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
